import test from 'node:test';
import assert from 'node:assert/strict';
import { solveSettlementGame } from '../src/game-theory.mjs';

const base = { cashCents: 20000, debtCents: 13000, retentionValueCents: 11500, recoveryEstimateCents: 8000, restructuringDiscount: 0.2 };

test('settlement game distinguishes non-credible Nash from the backward-induction SPE', () => {
  const game = solveSettlementGame(base);
  assert.equal(game.studioStrategies.length, 4);
  assert.equal(game.prices[1].amountCents, 10400);
  assert.equal(game.pureNash.length, 2);
  assert.equal(game.subgamePerfect.length, 1);
  const threat = game.pureNash.find(item => !item.isSubgamePerfect);
  assert.equal(threat.investorAction, 'FULL');
  assert.equal(threat.studioStrategy, 'SURRENDER_SURRENDER');
  assert.equal(threat.maxDeviationGainCents, 0);
  assert.equal(threat.maxResponseRegretCents, 1100);
  assert.equal(game.selected.investorAction, 'REDUCED');
  assert.equal(game.selected.studioStrategy, 'SURRENDER_PAY');
  assert.equal(game.selected.investorPayoffCents, 10400);
  assert.equal(game.selected.studioPayoffCents, 21100);
  assert.equal(game.selected.maxDeviationGainCents, 0);
  assert.equal(game.selected.maxResponseRegretCents, 0);
});

test('the complete contingent strategy excludes any unaffordable off-path payment', () => {
  const game = solveSettlementGame({ ...base, cashCents: 11000, retentionValueCents: 12000 });
  assert.deepEqual(game.studioStrategies.map(item => item.id), ['SURRENDER_PAY', 'SURRENDER_SURRENDER']);
  assert.equal(game.selected.outcome, 'PAY');
  assert.equal(game.selected.offerCents, 10400);
  const unable = solveSettlementGame({ ...base, cashCents: 9000 });
  assert.deepEqual(unable.studioStrategies.map(item => item.id), ['SURRENDER_SURRENDER']);
  assert.equal(unable.selected.outcome, 'SURRENDER');
  assert.equal(unable.selected.investorAction, 'FULL');
});

test('a better collateral outside option can make refusal to reduce debt sequentially rational', () => {
  const game = solveSettlementGame({ ...base, recoveryEstimateCents: 12000 });
  assert.equal(game.selected.investorAction, 'FULL');
  assert.equal(game.selected.outcome, 'SURRENDER');
  assert.equal(game.selected.studioStrategy, 'SURRENDER_PAY');
  assert.equal(game.selected.investorPayoffCents, 12000);
});

test('ties select PAY and FULL without claiming uniqueness', () => {
  const game = solveSettlementGame({ ...base, retentionValueCents: 13000 });
  assert.equal(game.selected.investorAction, 'FULL');
  assert.equal(game.selected.outcome, 'PAY');
  assert.ok(game.subgamePerfect.length > 1);
  const outsideTie = solveSettlementGame({ ...base, recoveryEstimateCents: 10400 });
  assert.equal(outsideTie.selected.investorAction, 'FULL');
  assert.equal(outsideTie.selected.outcome, 'SURRENDER');
  assert.equal(solveSettlementGame({ ...base, restructuringDiscount: 0 }).selected.investorAction, 'FULL');
  const oneCent = solveSettlementGame({ cashCents: 1, debtCents: 1, retentionValueCents: 1, recoveryEstimateCents: 0, restructuringDiscount: 0.95 });
  assert.equal(oneCent.selected.offerCents, 1);
});

test('equilibrium certificates satisfy economic best-response inequalities across a state grid', () => {
  for (const cashCents of [0, 10000, 10400, 13000, 20000]) {
    for (const retentionValueCents of [0, 10400, 11500, 13000, 20000]) {
      for (const recoveryEstimateCents of [0, 8000, 10400, 18000]) {
        for (const restructuringDiscount of [0, 0.1, 0.2, 0.5, 0.95]) {
          const game = solveSettlementGame({ ...base, cashCents, retentionValueCents, recoveryEstimateCents, restructuringDiscount });
          const selected = game.selected;
          const strategy = game.studioStrategies[selected.studioIndex];
          for (const [index, price] of game.prices.entries()) {
            const shouldPay = cashCents >= price.amountCents && retentionValueCents >= price.amountCents;
            assert.equal(strategy.responses[index], shouldPay ? 'PAY' : 'SURRENDER');
            const alternative = shouldPay ? price.amountCents : recoveryEstimateCents;
            assert.ok(selected.investorPayoffCents >= alternative);
          }
          assert.equal(selected.maxDeviationGainCents, 0);
          assert.equal(selected.maxResponseRegretCents, 0);
          assert.ok(game.subgamePerfect.some(eq => eq.investorIndex === selected.investorIndex && eq.studioIndex === selected.studioIndex));
          for (const eq of game.pureNash) {
            const cell = game.payoffMatrix[eq.investorIndex][eq.studioIndex];
            for (const row of game.payoffMatrix) assert.ok(cell.investorCents >= row[eq.studioIndex].investorCents);
            for (const other of game.payoffMatrix[eq.investorIndex]) assert.ok(cell.studioUtilityCents >= other.studioUtilityCents);
          }
        }
      }
    }
  }
});

test('settlement analysis is pure and rejects invalid monetary or policy inputs', () => {
  const input = { ...base };
  const before = JSON.stringify(input);
  assert.deepEqual(solveSettlementGame(input), solveSettlementGame(input));
  assert.equal(JSON.stringify(input), before);
  for (const bad of [null, [], 'x']) assert.throws(() => solveSettlementGame(bad));
  for (const key of ['cashCents', 'debtCents', 'retentionValueCents', 'recoveryEstimateCents']) {
    for (const value of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '100']) assert.throws(() => solveSettlementGame({ ...base, [key]: value }));
  }
  assert.throws(() => solveSettlementGame({ ...base, debtCents: 0 }));
  assert.throws(() => solveSettlementGame({ ...base, cashCents: Number.MAX_SAFE_INTEGER, retentionValueCents: 1 }));
  for (const value of [-0.1, 1, NaN, Infinity, '0.2']) assert.throws(() => solveSettlementGame({ ...base, restructuringDiscount: value }));
});
