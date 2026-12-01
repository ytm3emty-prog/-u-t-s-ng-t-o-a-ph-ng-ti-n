import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../server.mjs';

test('HTTP extension workflow retains collateral until final maturity and serves both study datasets', async () => {
  const server = createDemoServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async path => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = async (path, body) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    const defaults = await get('/api/defaults');
    assert.equal(defaults.extensionPolicy, 'conditional');
    assert.equal(defaults.originationEndMonth, 120);
    assert.equal(defaults.months, 162);
    const study = await get('/api/extension-experiments');
    assert.equal(study.design.version, 'conditional-extension-v1');
    assert.equal(study.design.scenarios.length, 6);
    assert.ok(study.summary.filter(row => row.metric === 'openLoans').every(row => row.max === 0));
    assert.equal((await get('/api/experiments')).design.scenarios.length, 6);
    const initial = await post('/api/reset', {
      seed: 42, months: 5, initialDevelopers: 1, investors: 1,
      linksPerDeveloper: 1, buyers: 0, cohortSize: 0, termMonths: 1,
      repaymentRatio: 3, originationEndMonth: 0, extensionPolicy: 'conditional',
      extensionMonths: 3, extensionMinProgress: 0, shockSeverity: 0,
    });
    assert.equal(initial.loans.length, 1);
    const extended = await post('/api/step', { count: 1 });
    assert.equal(extended.loans[0].originalDueMonth, 1);
    assert.equal(extended.loans[0].dueMonth, 4);
    assert.equal(extended.loans[0].extensionCount, 1);
    assert.equal(extended.loans[0].status, 'ACTIVE');
    assert.equal(extended.metrics.maturedLoans, 0);
    assert.equal(extended.metrics.pendingExtensionLoans, 1);
    assert.equal(extended.assets[0].status, 'PLEDGED');
    assert.equal(extended.assets[0].ownerId, extended.developers[0].id);
    assert.equal(extended.accounting.residualCents, 0);
    const invalid = await fetch(base + '/api/reset', { method: 'POST', body: JSON.stringify({ extensionPolicy: 'unlimited' }) });
    assert.equal(invalid.status, 400);
    assert.equal((await get('/api/state')).month, 1, 'failed reset preserves the active model');
    const finished = await post('/api/run', {});
    assert.equal(finished.month, 5);
    assert.equal(finished.metrics.pendingExtensionLoans, 0);
    assert.equal(finished.metrics.openLoans, 0);
    assert.equal(finished.loans[0].extensionCount, 1);
    assert.equal(finished.accounting.balanced, true);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
