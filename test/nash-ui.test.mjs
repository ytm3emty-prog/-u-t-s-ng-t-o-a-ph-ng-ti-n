import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_CONFIG } from '../src/model.mjs';
import { solveSettlementGame } from '../src/game-theory.mjs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const exampleInput = { cashCents: 20000, debtCents: 13000, retentionValueCents: 11500, recoveryEstimateCents: 8000, restructuringDiscount: 0.2 };
const example = () => solveSettlementGame(exampleInput);
const decode = text => text.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
const attributes = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], decode(match[2])]));

function harness() {
  const elements = new Map();
  for (const match of html.matchAll(/<([\w-]+)\b([^>]*\bid="[^"]+"[^>]*)>/g)) {
    const attrs = attributes(match[2]);
    const element = {
      id: attrs.id, tagName: match[1].toUpperCase(), attributes: attrs, value: attrs.value || '', textContent: '',
      hidden: /\bhidden\b/.test(match[2]), disabled: false, readOnly: false, dataset: {}, options: [], listeners: {},
      addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
      setAttribute(key, value) { this.attributes[key] = value; },
      getAttribute(key) { return this.attributes[key]; },
      matches() { return ['INPUT', 'SELECT'].includes(this.tagName); },
      querySelectorAll() { return []; },
      focus() {},
    };
    for (const [key, value] of Object.entries(attrs)) if (key.startsWith('data-')) element.dataset[key.slice(5)] = value;
    Object.defineProperty(element, 'innerHTML', {
      get() { return this.html || ''; },
      set(value) {
        this.html = value;
        if (this.tagName === 'SELECT') {
          this.options = [...value.matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)].map(match => ({ ...attributes(match[1]), text: decode(match[2]) }));
          if (!this.options.some(option => option.value === this.value)) this.value = this.options[0]?.value || '';
        }
      },
    });
    elements.set(element.id, element);
  }
  for (const match of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const element = elements.get(attributes(match[1]).id);
    if (element) element.innerHTML = match[2];
  }
  const formFields = new Map([...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].map(match => [
    attributes(match[1]).id,
    [...match[2].matchAll(/<(?:input|select)\b([^>]*)>/g)].map(field => attributes(field[1])).filter(field => field.name),
  ]));
  const requests = [];
  const context = vm.createContext({
    Intl, console, setTimeout, clearTimeout,
    document: {
      getElementById(id) { return elements.get(id) || null; },
      querySelectorAll(selector) { return selector === '[role="tab"]' ? [...elements.values()].filter(item => item.attributes.role === 'tab') : []; },
    },
    FormData: class {
      constructor(form) { this.entries = formFields.get(form.id).map(field => [field.name, elements.get(field.id).value]); }
      [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
    },
    async fetch(url, options = {}) {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, body });
      if (url.endsWith('experiments')) return { ok: true, async json() { return {
        design: { seeds: 30, months: 162, originationEndMonth: 120, scenarios: [{ id: 'rule', label: 'Quy tắc trả nợ' }] },
        summary: [{ scenario: 'rule', metric: 'completedProjects', mean: 174, ci95Low: 172, ci95High: 176, n: 30 }], effects: [],
      }; } };
      let game = example();
      if (body) game = solveSettlementGame({
        cashCents: Math.round(body.cash * 100), debtCents: Math.round(body.debt * 100),
        retentionValueCents: Math.round(body.retentionValue * 100), recoveryEstimateCents: Math.round(body.recoveryEstimate * 100),
        restructuringDiscount: body.restructuringDiscount,
      });
      return { ok: true, async json() { return game; } };
    },
  });
  const withoutInit = source.replace(/\ninit\(\);\s*$/, '\n');
  assert.notEqual(withoutInit, source, 'Test suppresses only the real initialization call.');
  vm.runInContext(withoutInit + '\nglobalThis.gameUI = { renderGameTheory, presetConfig, applyConfig, readConfig, loadGameExample, loadExperiments, configure: (d,s,g) => { defaults=d; state=s; gameExample=g; } };', context);
  const current = { config: { ...DEFAULT_CONFIG, settlementMode: 'myopic' }, metrics: {}, loans: [] };
  context.gameUI.configure({ ...DEFAULT_CONFIG, investors: 20, investorCapital: 280, months: 162, originationEndMonth: 120, extensionPolicy: 'conditional' }, current, example());
  return { context, elements, requests, current, forms: formFields, ui: context.gameUI };
}

test('frontend has unique targets and every backend configuration field', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const match of source.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.includes(match[1]), `Missing DOM target ${match[1]}`);
  for (const match of html.matchAll(/\baria-controls="([^"]+)"/g)) assert.ok(ids.includes(match[1]));
  const { forms } = harness();
  assert.deepEqual(forms.get('config-form').map(field => field.name).sort(), Object.keys(DEFAULT_CONFIG).sort());
});

test('strategy preset enables Nash while every previous preset preserves the legacy rule', () => {
  const { ui, elements } = harness();
  for (const option of elements.get('preset').options.filter(option => option.value !== 'custom')) {
    const config = ui.presetConfig(option.value);
    assert.equal(config.settlementMode, option.value === 'nash' ? 'nash' : 'myopic');
    ui.applyConfig(config);
    assert.deepEqual(JSON.parse(JSON.stringify(ui.readConfig())), JSON.parse(JSON.stringify(config)));
  }
  const nash = ui.presetConfig('nash');
  assert.equal(nash.investors, 20);
  assert.equal(nash.investorCapital, 280);
  assert.equal(nash.months, 162);
  assert.equal(nash.originationEndMonth, 120);
  assert.equal(nash.extensionPolicy, 'conditional');
  assert.equal(nash.extensionMonths, 6);
  assert.equal(nash.restructuringDiscount, 0.2);
});

test('strategy view distinguishes Nash from SPE and renders the actual reduced payment', () => {
  const { ui, elements, current } = harness();
  ui.renderGameTheory();
  assert.match(elements.get('game-equilibrium-count').textContent, /2 Nash.*1 SPE/);
  assert.match(elements.get('game-selected').textContent, /104/);
  assert.match(elements.get('game-matrix').innerHTML, /SPE được chọn/);
  assert.match(elements.get('game-equilibria').innerHTML, /Chưa tối ưu ở mọi nhánh/);
  assert.doesNotMatch(elements.get('game-equilibria').innerHTML, /SURRENDER|PAY_|FULL|REDUCED/);
  const game = { ...example(), month: 36 };
  current.loans.push({ id: 'L0001', developerId: 'D0001', debt: 130, status: 'REPAID', settlementAmount: 104, concession: 26, gameTheory: game });
  ui.renderGameTheory();
  elements.get('game-source').value = 'L0001';
  ui.renderGameTheory();
  assert.equal(elements.get('game-example-form').hidden, true);
  assert.match(elements.get('game-source-note').textContent, /thanh toán 104.*giảm 26/);
  current.loans.length = 0;
  ui.renderGameTheory();
  assert.equal(elements.get('game-source').value, 'example');
  assert.equal(elements.get('game-example-form').hidden, false);
});

test('interactive example sends monetary units and updates the game without changing simulation state', async () => {
  const { ui, elements, requests, current } = harness();
  await ui.loadGameExample();
  assert.equal(requests[0].url, '/api/game-theory/example');
  const before = JSON.stringify(current);
  elements.get('game-recovery').value = '120';
  const submit = elements.get('game-example-form').listeners.submit[0];
  await submit({ preventDefault() {} });
  assert.equal(requests.at(-1).url, '/api/game-theory/analyze');
  assert.equal(requests.at(-1).body.recoveryEstimate, 120);
  assert.equal(requests.at(-1).body.cash, 200);
  assert.match(elements.get('game-selected').textContent, /Giữ nghĩa vụ gốc.*130.*giao tài nguyên/);
  assert.equal(elements.get('game-analyze').disabled, false);
  assert.equal(JSON.stringify(current), before);
});

test('saved comparison uses the proper endpoint and population for all three studies', async () => {
  const { ui, elements, requests } = harness();
  for (const [study, endpoint, investors] of [
    ['extensions', '/api/extension-experiments', 8],
    ['legacy', '/api/experiments', 8],
    ['nash', '/api/game-theory-experiments', 20],
  ]) {
    elements.get('experiment-set').value = study;
    await ui.loadExperiments();
    assert.equal(requests.at(-1).url, endpoint);
    assert.match(elements.get('experiment-population-note').textContent, new RegExp(`${investors} nhà đầu tư`));
    assert.match(elements.get('experiment-table').innerHTML, /174/);
    assert.equal(elements.get('experiment-metric').disabled, false);
  }
});
