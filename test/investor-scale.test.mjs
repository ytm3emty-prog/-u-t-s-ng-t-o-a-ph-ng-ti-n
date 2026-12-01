import test from 'node:test';
import assert from 'node:assert/strict';
import { CreativeCreditModel, DEFAULT_CONFIG } from '../src/model.mjs';
import { createDemoServer, DEMO_CONFIG } from '../server.mjs';

test('community demo uses 20 investors while preserving the legacy model baseline', () => {
  assert.equal(DEMO_CONFIG.investors, 20);
  assert.equal(DEMO_CONFIG.investorCapital, 280);
  assert.equal(DEMO_CONFIG.investors * DEMO_CONFIG.investorCapital, 5600, 'nominal capital remains 5600, before heterogeneous draws');
  assert.equal(DEFAULT_CONFIG.investors, 8);
  assert.equal(DEFAULT_CONFIG.investorCapital, 700);
});

test('100 investors and 100 distinct links per studio complete a full loan horizon with balanced cash', () => {
  const model = new CreativeCreditModel({
    ...DEMO_CONFIG,
    investors: 100,
    linksPerDeveloper: 100,
    initialDevelopers: 12,
    cohortSize: 2,
    originationEndMonth: 24,
    months: 66,
  });
  const initial = model.snapshot();
  assert.equal(initial.investors.length, 100);
  assert.ok(initial.loans.length > 0, 'the scale test must exercise funded loans');
  const result = model.run();
  assert.ok(result.developers.length > initial.developers.length, 'later cohorts are also linked');
  for (const studio of result.developers) {
    assert.equal(studio.neighbors.length, 100);
    assert.equal(new Set(studio.neighbors).size, 100);
  }
  assert.equal(result.network.edges.length, result.developers.length * 100);
  assert.equal(result.metrics.openLoans, 0);
  assert.equal(result.metrics.pendingExtensionLoans, 0);
  assert.equal(result.accounting.balanced, true);
  assert.equal(result.accounting.residualCents, 0);
});

test('HTTP defaults and resets use the community config and retain explicit legacy scenarios safely', async () => {
  const server = createDemoServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async path => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    const defaults = await get('/api/defaults');
    assert.equal(defaults.investors, 20);
    assert.equal(defaults.investorCapital, 280);
    const initial = await get('/api/state');
    assert.equal(initial.investors.length, 20);
    assert.equal(initial.config.investorCapital, 280);

    const defaultResetResponse = await post('/api/reset', { seed: 11 });
    assert.equal(defaultResetResponse.status, 200);
    const defaultReset = await defaultResetResponse.json();
    assert.equal(defaultReset.config.seed, 11);
    assert.equal(defaultReset.investors.length, 20);
    assert.equal(defaultReset.config.investorCapital, 280);

    const legacyResponse = await post('/api/reset', { seed: 42, investors: 8, investorCapital: 700 });
    assert.equal(legacyResponse.status, 200);
    const legacy = await legacyResponse.json();
    assert.equal(legacy.investors.length, 8);
    assert.equal(legacy.config.investorCapital, 700);
    assert.equal(legacy.metrics.fundedLoans, 40);
    assert.equal((await post('/api/step', { count: 12 })).status, 200);

    const beforeInvalid = await get('/api/state');
    const invalid = await post('/api/reset', { investors: 100, linksPerDeveloper: 101 });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await get('/api/state'), beforeInvalid, 'invalid scale reset must not replace the current model');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
