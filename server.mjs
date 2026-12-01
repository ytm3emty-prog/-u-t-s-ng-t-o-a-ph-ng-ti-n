import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { CreativeCreditModel, DEFAULT_CONFIG } from './src/model.mjs';
import { solveSettlementGame } from './src/game-theory.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
export const DEMO_CONFIG = Object.freeze({
  ...DEFAULT_CONFIG,
  investors: 20,
  investorCapital: 280,
  months: 162,
  originationEndMonth: 120,
  extensionPolicy: 'conditional',
  extensionMonths: 6,
});
const publicFiles = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
};

export function historyCSV(history) {
  if (!history.length) return '';
  const columns = Object.keys(history[0]);
  const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return '\uFEFF' + [columns, ...history.map(row => columns.map(key => row[key]))]
    .map(row => row.map(quote).join(',')).join('\r\n');
}

async function readJSON(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error('Yêu cầu vượt quá giới hạn 16 KB.');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function analyzeSettlement(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Dữ liệu trò chơi phải là một đối tượng JSON.');
  const moneyKeys = ['cash', 'debt', 'retentionValue', 'recoveryEstimate'];
  const allowed = [...moneyKeys, 'restructuringDiscount'];
  const unknown = Object.keys(input).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error('Tham số trò chơi không hợp lệ: ' + unknown.join(', '));
  const values = {};
  for (const key of moneyKeys) {
    const value = input[key];
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw new Error(`${key} phải là số từ 0 đến 1.000.000.`);
    values[key + 'Cents'] = Math.round(value * 100);
  }
  return solveSettlementGame({
    ...values,
    restructuringDiscount: Object.hasOwn(input, 'restructuringDiscount') ? input.restructuringDiscount : 0.2,
  });
}

export function createDemoServer(initialConfig = {}) {
  let model = new CreativeCreditModel({ ...DEMO_CONFIG, ...initialConfig });
  const send = (response, status, data, type = 'application/json; charset=utf-8', headers = {}) => {
    response.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    });
    response.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
  };
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/api/defaults') {
        send(response, 200, DEMO_CONFIG);
      } else if (request.method === 'GET' && url.pathname === '/api/game-theory/example') {
        send(response, 200, analyzeSettlement({ cash: 200, debt: 130, retentionValue: 115, recoveryEstimate: 80, restructuringDiscount: 0.2 }));
      } else if (request.method === 'POST' && url.pathname === '/api/game-theory/analyze') {
        send(response, 200, analyzeSettlement(await readJSON(request)));
      } else if (request.method === 'GET' && url.pathname === '/api/state') {
        send(response, 200, model.snapshot());
      } else if (request.method === 'POST' && url.pathname === '/api/reset') {
        const input = await readJSON(request);
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Cấu hình phải là một đối tượng JSON.');
        const unknown = Object.keys(input).filter(key => !Object.hasOwn(DEFAULT_CONFIG, key));
        if (unknown.length) throw new Error('Tham số không hợp lệ: ' + unknown.join(', '));
        const next = new CreativeCreditModel({ ...DEMO_CONFIG, ...input });
        model = next;
        send(response, 200, model.snapshot());
      } else if (request.method === 'POST' && url.pathname === '/api/step') {
        const { count = 1 } = await readJSON(request);
        if (!Number.isInteger(count) || count < 1 || count > 1200) throw new Error('Số tháng cần là số nguyên từ 1 đến 1200.');
        model.step(count);
        send(response, 200, model.snapshot());
      } else if (request.method === 'POST' && url.pathname === '/api/run') {
        await readJSON(request);
        model.run();
        send(response, 200, model.snapshot());
      } else if (request.method === 'GET' && url.pathname === '/api/export.json') {
        send(response, 200, model.snapshot(), undefined, { 'Content-Disposition': 'attachment; filename="creatorvault-state.json"' });
      } else if (request.method === 'GET' && ['/api/experiments', '/api/extension-experiments', '/api/game-theory-experiments'].includes(url.pathname)) {
        const study = url.pathname === '/api/game-theory-experiments' ? 'game-theory' : url.pathname === '/api/extension-experiments' ? 'extensions' : 'legacy';
        const filename = study === 'legacy' ? 'results/results.json' : `results/${study}/results.json`;
        try {
          const results = JSON.parse(await readFile(resolve(root, filename), 'utf8'));
          send(response, 200, { design: results.design, summary: results.summary, effects: results.effects });
        } catch (error) {
          if (error.code === 'ENOENT') send(response, 404, { error: study === 'game-theory' ? 'Chưa có kết quả tái cơ cấu. Chạy node experiments/game-theory.mjs trước.' : study === 'extensions' ? 'Chưa có kết quả gia hạn. Chạy node experiments/extensions.mjs trước.' : 'Chưa có kết quả gốc. Chạy node experiments/batch.mjs trước.' });
          else throw error;
        }
      } else if (request.method === 'GET' && url.pathname === '/api/history.csv') {
        send(response, 200, historyCSV(model.snapshot().history), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="creatorvault-history.csv"' });
      } else if (request.method === 'GET' && publicFiles[url.pathname]) {
        const [filename, type] = publicFiles[url.pathname];
        send(response, 200, await readFile(resolve(root, filename)), type);
      } else {
        send(response, 404, { error: 'Không tìm thấy tài nguyên.' });
      }
    } catch (error) {
      send(response, 400, { error: error.message });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4317);
  const server = createDemoServer();
  server.on('error', error => {
    console.error('Không khởi động được demo:', error.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`CreatorVault ABM: http://127.0.0.1:${port}`);
    console.log('Đơn vị tiền giả lập; không kết nối blockchain hay ví tiền thật.');
  });
}
