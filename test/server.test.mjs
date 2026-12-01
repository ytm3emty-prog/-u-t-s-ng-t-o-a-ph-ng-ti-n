import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer, historyCSV } from '../server.mjs';

test('CSV quotes commas, quotes and null values', () => {
  assert.equal(historyCSV([{ a: 'x,"y', b: null }]), '\uFEFF"a","b"\r\n"x,""y",""');
});

test('HTTP demo resets, steps, exports and rejects invalid requests', async () => {
  const server = createDemoServer({ seed: 7 });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  try {
    const homepage = await fetch(base + '/');
    assert.equal(homepage.status, 200);
    assert.match(await homepage.text(), /CreatorVault/);
    for (const asset of ['/app.js', '/style.css']) assert.equal((await fetch(base + asset)).status, 200);
    const initial = await (await fetch(base + '/api/state')).json();
    assert.equal(initial.month, 0);
    const stepped = await (await post('/api/step', { count: 12 })).json();
    assert.equal(stepped.month, 12);
    const reset = await (await post('/api/reset', { seed: 23 })).json();
    assert.equal(reset.month, 0);
    assert.equal(reset.config.seed, 23);
    assert.equal((await post('/api/step', { count: -1 })).status, 400);
    assert.equal((await post('/api/reset', { unexpected: true })).status, 400);
    const saved = await fetch(base + '/api/experiments');
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).design.scenarios.length, 6);
    const exported = await fetch(base + '/api/history.csv');
    assert.equal(exported.status, 200);
    assert.match(await exported.text(), /month/);
    assert.equal((await fetch(base + '/server.mjs')).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
