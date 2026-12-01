import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoServer } from '../server.mjs';

test('game analysis API returns Nash/SPE without resetting or advancing the live simulation', async () => {
  const server = createDemoServer({ months: 40, initialDevelopers: 2, cohortSize: 0, settlementMode: 'nash' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = async (path, body) => {
    const response = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    const before = await json('/api/state');
    const example = await json('/api/game-theory/example');
    assert.equal(example.selected.offerCents, 10400);
    assert.equal(example.pureNash.length, 2);
    assert.equal(example.subgamePerfect.length, 1);
    const highRecovery = await json('/api/game-theory/analyze', { cash: 200, debt: 130, retentionValue: 115, recoveryEstimate: 120, restructuringDiscount: 0.2 });
    assert.equal(highRecovery.selected.investorAction, 'FULL');
    assert.equal(highRecovery.selected.outcome, 'SURRENDER');
    assert.deepEqual(await json('/api/state'), before);
    const smallCash = await json('/api/game-theory/analyze', { cash: 90, debt: 130, retentionValue: 115, recoveryEstimate: 80 });
    assert.equal(smallCash.studioStrategies.length, 1);
    const finished = await json('/api/run', {});
    assert.equal(finished.metrics.gameTheoryDecisions, finished.metrics.maturedLoans);
    assert.equal(finished.accounting.residualCents, 0);
    assert.equal(finished.gameTheory.latest.selected.maxDeviationGainCents, 0);
    for (const bad of [null, [], {}, { cash: -1, debt: 130, retentionValue: 115, recoveryEstimate: 80 }, { cash: 200, debt: 0, retentionValue: 115, recoveryEstimate: 80 }, { cash: 200, debt: 130, retentionValue: 115, recoveryEstimate: 80, restructuringDiscount: 2 }, { cash: 200, debt: 130, retentionValue: 115, recoveryEstimate: 80, unexpected: true }]) {
      const response = await fetch(base + '/api/game-theory/analyze', { method: 'POST', body: JSON.stringify(bad) });
      assert.equal(response.status, 400);
    }
    assert.deepEqual(await json('/api/state'), finished, 'invalid standalone analysis never changes the active model');
    const invalidReset = await fetch(base + '/api/reset', { method: 'POST', body: JSON.stringify({ settlementMode: 'arbitrary' }) });
    assert.equal(invalidReset.status, 400);
    assert.deepEqual(await json('/api/state'), finished);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
