import test from 'node:test';
import assert from 'node:assert/strict';
import { CreativeCreditModel, DEFAULT_CONFIG, createModel } from '../src/model.mjs';
import { keyedRandom } from '../src/rng.mjs';

const fixture = (extra = {}) => {
  const model = new CreativeCreditModel({
    seed: 42, months: 40, initialDevelopers: 1, investors: 1,
    buyers: 0, cohortSize: 0, linksPerDeveloper: 1,
    investorCapital: 1000, buyerRefill: 0, shockMonth: -1, ...extra,
  });
  assert.equal(model.loans.length, 1, 'fixture must have one funded initial loan');
  return model;
};

function giveCash(model, agent, amountCents) {
  if (agent.cashCents < amountCents) model._inflow(agent, amountCents - agent.cashCents, 'testEndowment');
  else if (agent.cashCents > amountCents) model._outflow(agent, agent.cashCents - amountCents, 'testWithdrawal');
}

function requireInabilityDefault(model) {
  const developer = model.developers[0];
  giveCash(model, developer, 0);
  developer.progress = 0;
  developer.completed = false;
  developer.replacementCostCents = 20000;
  return developer;
}

test('configuration rejects invalid economic/network inputs and permits a shock beyond the horizon', () => {
  for (const config of [
    { months: -1 }, { termMonths: 0 }, { principal: 0 }, { repaymentRatio: 0.9 },
    { investors: 0 }, { buyers: -1 }, { linksPerDeveloper: 9 },
    { shockSeverity: 1.01 }, { topology: 'fake' }, { resaleMode: 'fake' }, { seed: NaN },
  ]) assert.throws(() => createModel(config), RangeError);
  assert.equal(createModel({ months: 40, shockMonth: 60 }).config.shockMonth, 60);
  assert.equal(DEFAULT_CONFIG.termMonths, 36);
  assert.equal(createModel({ months: 0 }).snapshot().done, true);
});

test('keyed randomness is independent of unrelated calls and namespaces', () => {
  const original = keyedRandom(42, 'income', 'D1', 12);
  for (let i = 0; i < 100; i += 1) keyedRandom(42, 'other', i);
  assert.equal(keyedRandom(42, 'income', 'D1', 12), original);
  assert.notEqual(keyedRandom(42, 'network', 'D1', 12), original);
  assert.ok(original >= 0 && original < 1);
});

test('same seed/config produces exactly the same persistent-agent trajectory', () => {
  const config = { months: 72, initialDevelopers: 12, investors: 4, buyers: 6, cohortSize: 2 };
  assert.deepEqual(createModel(config).run(), createModel(config).run());
  assert.notDeepEqual(createModel({ ...config, seed: 1 }).run().metrics, createModel(config).run().metrics);
});

test('treatments preserve agent profiles and equal distinct developer degree', () => {
  const base = { months: 0, initialDevelopers: 40, investorCapital: 3000, shockMonth: -1 };
  const a = createModel(base).snapshot();
  const b = createModel({ ...base, topology: 'hub', resaleMode: 'fixed' }).snapshot();
  const profile = agent => ({
    id: agent.id, quality: agent.quality, skill: agent.skill, monthlyCost: agent.monthlyCost,
    monthlyIncomeBase: agent.monthlyIncomeBase, assetDependence: agent.assetDependence,
    replacementCost: agent.replacementCost,
  });
  assert.deepEqual(a.developers.map(profile), b.developers.map(profile));
  assert.deepEqual(a.investors.map(agent => [agent.id, agent.initialCapital, agent.riskAppetite]),
    b.investors.map(agent => [agent.id, agent.initialCapital, agent.riskAppetite]));
  assert.deepEqual(a.buyers, b.buyers);
  assert.equal(a.network.edges.length, 40 * 3);
  assert.equal(a.network.edges.length, b.network.edges.length);
  for (const snapshot of [a, b]) {
    for (const agent of snapshot.developers) assert.equal(new Set(agent.neighbors).size, 3);
  }
  assert.notDeepEqual(a.network.edges, b.network.edges);
});

test('initial funding is a 100-unit internal transfer with a fixed 130-unit debt due at month 36', () => {
  const model = fixture();
  const loan = model.snapshot().loans[0];
  assert.equal(loan.principal, 100);
  assert.equal(loan.debt, 130);
  assert.equal(loan.fundedMonth, 0);
  assert.equal(loan.dueMonth, 36);
  assert.equal(model.snapshot().accounting.residualCents, 0);
  const investor = model.investors[0];
  assert.equal(investor.cashCents, investor.initialCapitalCents - 10000);
});

test('loans cannot settle or transfer collateral before the maturity month', () => {
  const model = fixture();
  const creatorId = model.assets[0].creatorId;
  const before = model.step(35);
  assert.equal(before.loans[0].status, 'ACTIVE');
  assert.equal(before.metrics.maturedLoans, 0);
  assert.equal(before.metrics.defaultRate, 0);
  assert.equal(before.assets[0].ownerId, creatorId);
  assert.equal(before.assets[0].status, 'PLEDGED');
  const due = model.step();
  assert.notEqual(due.loans[0].status, 'ACTIVE');
  assert.equal(due.loans[0].settledMonth, 36);
});

test('a delayed funding date moves maturity rather than shortening the term', () => {
  const model = createModel({ months: 8, initialDevelopers: 1, investors: 1,
    linksPerDeveloper: 1, investorCapital: 0, buyers: 0, cohortSize: 0, termMonths: 3, shockMonth: -1 });
  assert.equal(model.loans.length, 0);
  model._inflow(model.investors[0], 20000, 'testEndowment');
  assert.equal(model.step().loans[0].fundedMonth, 1);
  assert.equal(model.loans[0].dueMonth, 4);
  assert.equal(model.step(2).loans[0].status, 'ACTIVE');
  assert.equal(model.step().loans[0].settledMonth, 4);
});

test('the same asset cannot secure two active loans', () => {
  const model = fixture();
  const investorCash = model.investors[0].cashCents;
  assert.equal(model._fund(model.developers[0], model.investors[0]), false);
  assert.equal(model.loans.length, 1);
  assert.equal(model.investors[0].cashCents, investorCash);
  assert.equal(model.assets[0].pledgedLoanId, model.loans[0].id);
});

test('affordable debt and sufficiently high incremental retention value cause repayment exactly once', () => {
  const model = fixture({ termMonths: 1 });
  const developer = model.developers[0];
  developer.completed = true;
  developer.progress = 1;
  developer.replacementCostCents = 20000;
  giveCash(model, developer, 30000);
  const investorCash = model.investors[0].cashCents;
  const due = model.step();
  assert.equal(due.loans[0].status, 'REPAID');
  assert.equal(due.assets[0].ownerId, developer.id);
  assert.equal(due.assets[0].pledgedLoanId, null);
  assert.equal(model.investors[0].cashCents - investorCash, 13000);
  assert.equal(due.metrics.investorRealizedProfit, 30);
  model.step(5);
  assert.equal(model.investors[0].cashCents - investorCash, 13000);
  assert.equal(model.investors[0].settledCount, 1);
});

test('lack of cash causes inability default even when retention value exceeds debt', () => {
  const model = fixture({ termMonths: 1 });
  const developer = requireInabilityDefault(model);
  const due = model.step();
  assert.equal(due.loans[0].defaultType, 'DEFAULT_INABILITY');
  assert.ok(due.loans[0].retentionValue > due.loans[0].debt);
  assert.equal(due.assets[0].ownerId, model.investors[0].id);
  assert.equal(due.assets[0].creatorId, developer.id);
  assert.equal(due.metrics.inabilityDefaults, 1);
});

test('a solvent developer strategically defaults only when retaining the resource is worth less than debt', () => {
  const model = fixture({ termMonths: 1 });
  const developer = model.developers[0];
  developer.completed = true;
  developer.progress = 1;
  developer.replacementCostCents = 100;
  developer.switchingMonths = 0;
  giveCash(model, developer, 30000);
  const due = model.step();
  assert.equal(due.loans[0].defaultType, 'DEFAULT_STRATEGIC');
  assert.ok(due.developers[0].cash >= due.loans[0].debt);
  assert.ok(due.loans[0].retentionValue < due.loans[0].debt);
  assert.equal(due.metrics.strategicDefaults, 1);
});

test('foreclosure alone creates neither cash nor recovery, and unsold collateral remains inventory', () => {
  const model = fixture({ termMonths: 1, buyers: 0 });
  const developer = requireInabilityDefault(model);
  const investorCash = model.investors[0].cashCents;
  const originalAuthor = model.assets[0].originalAuthor;
  const snapshot = model.step();
  assert.equal(model.investors[0].cashCents, investorCash);
  assert.equal(snapshot.loans[0].recovery, 0);
  assert.equal(snapshot.metrics.soldAssets, 0);
  assert.equal(snapshot.metrics.unsoldAssets, 1);
  assert.equal(snapshot.metrics.averageSalePrice, 0);
  assert.equal(snapshot.metrics.meanRecoveryRatio, 0);
  assert.equal(snapshot.assets[0].status, 'FORECLOSED');
  assert.equal(snapshot.assets[0].creatorId, developer.id);
  assert.equal(snapshot.assets[0].originalAuthor, originalAuthor);
  assert.equal(snapshot.metrics.investorRealizedProfit, -100);
  assert.equal(snapshot.accounting.balanced, true);
});

test('an actual shared-market sale transfers buyer cash and rights while preserving authorship', () => {
  const model = fixture({ termMonths: 1, buyers: 1, buyerInitialCash: 150 });
  requireInabilityDefault(model);
  const buyer = model.buyers[0];
  const asset = model.assets[0];
  buyer.preferences[asset.type] = 2;
  asset.baseValueCents = 10000;
  const buyerBefore = buyer.cashCents;
  const investorBefore = model.investors[0].cashCents;
  const creatorBefore = asset.creatorId;
  const authorBefore = asset.originalAuthor;
  const snapshot = model.step();
  const price = asset.salePriceCents;
  assert.ok(price > 0 && price <= buyerBefore);
  assert.equal(buyerBefore - buyer.cashCents, price);
  assert.equal(model.investors[0].cashCents - investorBefore, price);
  assert.equal(asset.ownerId, buyer.id);
  assert.equal(asset.creatorId, creatorBefore);
  assert.equal(asset.originalAuthor, authorBefore);
  assert.equal(snapshot.loans[0].recovery, price / 100);
  assert.deepEqual(buyer.purchases, [asset.id]);
  assert.equal(snapshot.accounting.inflows.fixedMarketMakerPurchases, undefined);
  assert.equal(model._sell(asset, buyer, price), false, 'cannot sell the same foreclosure twice');
});

test('fixed-recovery benchmark books market-maker proceeds as an external cash inflow', () => {
  const model = fixture({ termMonths: 1, resaleMode: 'fixed', fixedRecovery: 80 });
  requireInabilityDefault(model);
  const investorBefore = model.investors[0].cashCents;
  const snapshot = model.step();
  assert.equal(model.investors[0].cashCents - investorBefore, 8000);
  assert.equal(snapshot.loans[0].recovery, 80);
  assert.equal(snapshot.assets[0].ownerId, 'MARKET_MAKER');
  assert.equal(snapshot.accounting.inflows.fixedMarketMakerPurchases, 8000);
  assert.equal(snapshot.metrics.investorRealizedProfit, -20);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('liquidity shock changes buyer cash/refills without an early seizure or direct asset-price change', () => {
  const config = { months: 4, initialDevelopers: 1, investors: 1, buyers: 2,
    linksPerDeveloper: 1, cohortSize: 0, termMonths: 36, buyerRefill: 8,
    shockMonth: 2, shockDuration: 1, shockSeverity: 0.5 };
  const shock = createModel(config);
  const base = createModel({ ...config, shockSeverity: 0 });
  shock.step();
  base.step();
  const cashBefore = shock.buyers.map(agent => agent.cashCents);
  const shocked = shock.step();
  const unshocked = base.step();
  for (let i = 0; i < shock.buyers.length; i += 1) {
    const buyer = shock.buyers[i];
    const refill = Math.round(8 * buyer.refillMultiplier * 0.5 * 100);
    assert.equal(buyer.cashCents, cashBefore[i] - Math.round(cashBefore[i] * 0.5) + refill);
  }
  assert.deepEqual(shocked.developers, unshocked.developers);
  assert.deepEqual(shocked.loans, unshocked.loans);
  assert.deepEqual(shocked.assets, unshocked.assets);
  assert.equal(shocked.metrics.defaultedLoans, 0);
  assert.ok(shocked.accounting.outflows.liquidityWithdrawals > 0);
  assert.equal(shocked.accounting.balanced, true);
  assert.equal(shock.step().events.at(-1).type, 'LIQUIDITY_SHOCK_END');
});

test('default rate uses matured loans only; newer loans remain right-censored', () => {
  const model = fixture({ months: 2, termMonths: 2, cohortSize: 1, cohortEvery: 1 });
  requireInabilityDefault(model);
  const snapshot = model.run();
  assert.equal(snapshot.metrics.maturedLoans, 1);
  assert.equal(snapshot.metrics.defaultedLoans, 1);
  assert.ok(snapshot.metrics.openLoans >= 1);
  assert.equal(snapshot.metrics.defaultRate, 1);
  assert.equal(snapshot.metrics.fundedLoans, snapshot.metrics.maturedLoans + snapshot.metrics.openLoans);
});

test('cash conservation and investor profit identities hold through long runs and market treatments', () => {
  for (const topology of ['distributed', 'hub']) {
    for (const resaleMode of ['market', 'fixed']) {
      const model = createModel({ months: 180, initialDevelopers: 24, investors: 6, buyers: 3,
        cohortSize: 6, buyerInitialCash: 40, buyerRefill: 1,
        shockMonth: 60, shockSeverity: 1, shockDuration: 18, topology, resaleMode });
      const snapshot = model.run();
      assert.equal(snapshot.accounting.residualCents, 0);
      assert.equal(snapshot.accounting.actualCashCents,
        snapshot.accounting.initialCashCents + snapshot.accounting.externalInflowsCents - snapshot.accounting.externalOutflowsCents);
      for (const agent of [...model.developers, ...model.investors, ...model.buyers]) {
        assert.ok(Number.isSafeInteger(agent.cashCents));
        assert.ok(agent.cashCents >= 0);
      }
      for (const investor of model.investors) {
        const outstanding = model.loans.filter(loan => loan.investorId === investor.id && loan.status === 'ACTIVE')
          .reduce((total, loan) => total + loan.principalCents, 0);
        assert.equal(investor.cashCents + outstanding - investor.initialCapitalCents, investor.realizedProfitCents);
      }
      assert.equal(snapshot.history.length, 181);
      assert.equal(snapshot.done, true);
      assert.ok(snapshot.metrics.defaultRate >= 0 && snapshot.metrics.defaultRate <= 1);
      assert.ok(snapshot.metrics.capitalGini >= 0 && snapshot.metrics.capitalGini <= 1);
      assert.ok(snapshot.metrics.topInvestorShare >= 0 && snapshot.metrics.topInvestorShare <= 1);
    }
  }
});

test('snapshot mutation cannot rewrite live agents, prior metrics or configuration', () => {
  const model = fixture({ buyers: 1 });
  const snapshot = model.snapshot();
  snapshot.config.months = 999;
  snapshot.developers[0].cash = -10;
  snapshot.developers[0].neighbors.push('FAKE');
  snapshot.buyers[0].preferences.music = -1;
  snapshot.history[0].month = -1;
  snapshot.events[0].message = 'changed';
  assert.equal(model.config.months, 40);
  assert.ok(model.developers[0].cash >= 0);
  assert.equal(model.developers[0].neighbors.includes('FAKE'), false);
  assert.ok(model.buyers[0].preferences.music > 0);
  assert.equal(model.history[0].month, 0);
  assert.notEqual(model.events[0].message, 'changed');
});

test('step is bounded by the horizon and rejects invalid increments', () => {
  const model = fixture({ months: 2 });
  assert.equal(model.step(0).month, 0);
  assert.equal(model.step(99).month, 2);
  assert.equal(model.step().month, 2);
  assert.equal(model.snapshot().history.length, 3);
  assert.throws(() => model.step(-1), RangeError);
  assert.throws(() => model.step(0.5), RangeError);
});
