import test from 'node:test';
import assert from 'node:assert/strict';
import { CreativeCreditModel, DEFAULT_CONFIG } from '../src/model.mjs';

function fixture(extra = {}) {
  const model = new CreativeCreditModel({
    seed: 42, months: 18, initialDevelopers: 1, investors: 1, buyers: 0,
    linksPerDeveloper: 1, cohortSize: 0, investorCapital: 1000,
    shockMonth: -1, buyerRefill: 0, termMonths: 1,
    extensionPolicy: 'conditional', extensionMonths: 3,
    extensionMinProgress: 0.8, ...extra,
  });
  assert.equal(model.loans.length, 1);
  return model;
}

function setCash(model, agent, amountCents) {
  const delta = amountCents - agent.cashCents;
  if (delta >= 0) model._inflow(agent, delta, 'testEndowment');
  else model._outflow(agent, -delta, 'testWithdrawal');
}

function distressed(model, progress = 0.8) {
  const developer = model.developers[0];
  setCash(model, developer, 0);
  developer.progress = progress;
  developer.completed = false;
  developer.replacementCostCents = 20000;
  return developer;
}

test('extension configuration validates policy, duration, progress, cutoff and discount bounds', () => {
  assert.equal(DEFAULT_CONFIG.extensionPolicy, 'none');
  assert.equal(DEFAULT_CONFIG.originationEndMonth, -1);
  for (const config of [
    { extensionPolicy: 'automatic' }, { extensionMonths: 0 }, { extensionMonths: 25 },
    { extensionMonths: 1.5 }, { extensionMinProgress: -0.1 }, { extensionMinProgress: 1.01 },
    { originationEndMonth: -2 }, { originationEndMonth: 0.5 }, { originationEndMonth: 1201 },
    { discountRateAnnual: -0.01 }, { discountRateAnnual: 1.01 },
  ]) assert.throws(() => new CreativeCreditModel(config), RangeError);
});

test('eligible cash shortfall is extended once at the exact progress boundary without settling or transferring cash/rights', () => {
  const model = fixture();
  const developer = distressed(model);
  const investor = model.investors[0];
  const cash = investor.cashCents;
  const discounted = investor.discountedCashFlow;
  const beforeDue = model.snapshot();
  assert.equal(beforeDue.loans[0].extensionCount, 0);
  const snapshot = model.step();
  const loan = snapshot.loans[0];
  assert.equal(loan.originalDueMonth, 1);
  assert.equal(loan.dueMonth, 4);
  assert.equal(loan.extensionCount, 1);
  assert.equal(loan.extendedMonth, 1);
  assert.deepEqual(loan.extensionAssessment, { month: 1, cash: 0, progress: 0.8, retentionValue: developer.retentionValueCents() / 100 });
  assert.equal(loan.debt, 130);
  assert.equal(loan.status, 'ACTIVE');
  assert.equal(loan.settledMonth, null);
  assert.equal(loan.defaultType, null);
  assert.equal(loan.retentionValue, null);
  assert.equal(investor.cashCents, cash);
  assert.equal(investor.discountedCashFlow, discounted);
  assert.equal(investor.settledCount, 0);
  assert.equal(investor.defaultCount, 0);
  assert.equal(investor.realizedProfitCents, 0);
  assert.equal(snapshot.assets[0].ownerId, developer.id);
  assert.equal(snapshot.assets[0].status, 'PLEDGED');
  assert.equal(snapshot.assets[0].pledgedLoanId, loan.id);
  assert.equal(snapshot.metrics.maturedLoans, 0);
  assert.equal(snapshot.metrics.defaultedLoans, 0);
  assert.equal(snapshot.metrics.extendedLoans, 1);
  assert.equal(snapshot.metrics.pendingExtensionLoans, 1);
  assert.equal(snapshot.metrics.investorCapitalLocked, 100);
  assert.equal(snapshot.accounting.residualCents, 0);
  assert.equal(snapshot.events.at(-1).type, 'LOAN_EXTENDED');
  assert.equal(model.step(2).loans[0].status, 'ACTIVE');
  const final = model.step();
  assert.equal(final.loans[0].status, 'DEFAULTED');
  assert.equal(final.loans[0].settledMonth, 4);
  assert.equal(final.loans[0].extensionCount, 1);
  assert.equal(final.metrics.extendedLoans, 1);
  assert.equal(final.metrics.extendedDefaultedLoans, 1);
  assert.equal(final.metrics.pendingExtensionLoans, 0);
  assert.equal(final.events.filter(event => event.type === 'LOAN_EXTENDED').length, 1);
});

test('extension cannot happen early or below the progress threshold', () => {
  const model = fixture({ termMonths: 3 });
  distressed(model, 0.799);
  assert.equal(model.step(2).metrics.extendedLoans, 0);
  const due = model.step();
  assert.equal(due.loans[0].status, 'DEFAULTED');
  assert.equal(due.loans[0].extensionCount, 0);
  assert.equal(due.metrics.inabilityDefaults, 1);
});

test('solvent strategic default does not qualify for an extension', () => {
  const model = fixture();
  const developer = model.developers[0];
  setCash(model, developer, 30000);
  developer.completed = true;
  developer.progress = 1;
  developer.replacementCostCents = 100;
  developer.switchingMonths = 0;
  const snapshot = model.step();
  assert.equal(snapshot.loans[0].defaultType, 'DEFAULT_STRATEGIC');
  assert.equal(snapshot.metrics.extendedLoans, 0);
});

test('an extended borrower can repay at the revised due date with unchanged debt', () => {
  const model = fixture();
  const developer = distressed(model);
  model.step();
  setCash(model, developer, 20000);
  developer.completed = true;
  developer.progress = 1;
  developer.monthlyIncomeBaseCents = 0;
  const snapshot = model.step(3);
  assert.equal(snapshot.loans[0].status, 'REPAID');
  assert.equal(snapshot.loans[0].debt, 130);
  assert.equal(snapshot.loans[0].settledMonth, 4);
  assert.equal(snapshot.metrics.extendedRepaidLoans, 1);
  assert.equal(snapshot.metrics.extendedDefaultedLoans, 0);
  assert.equal(snapshot.metrics.defaultRate, 0);
  assert.equal(snapshot.metrics.investorRealizedProfit, 30);
  assert.equal(snapshot.assets[0].ownerId, developer.id);
  assert.equal(snapshot.assets[0].status, 'RELEASED');
  assert.equal(snapshot.accounting.balanced, true);
});

test('origination cutoff zero preserves month-zero loans but stops new arrivals and later funding', () => {
  const model = fixture({ months: 8, originationEndMonth: 0, cohortSize: 1, cohortEvery: 1 });
  const snapshot = model.run();
  assert.equal(snapshot.developers.length, 1);
  assert.equal(snapshot.loans.length, 1);
  assert.equal(snapshot.events.filter(event => event.type === 'ORIGINATION_CLOSED').length, 1);
  const unfunded = new CreativeCreditModel({
    months: 4, initialDevelopers: 1, investors: 1, buyers: 0,
    linksPerDeveloper: 1, investorCapital: 0, cohortSize: 0,
    originationEndMonth: 0, shockMonth: -1,
  });
  unfunded._inflow(unfunded.investors[0], 20000, 'testEndowment');
  assert.equal(unfunded.run().loans.length, 0);
  assert.equal(unfunded.snapshot().metrics.waitingDevelopers, 1);
});

test('inclusive last origination settles by cutoff plus term plus one extension during wind-down', () => {
  const model = new CreativeCreditModel({
    months: 8, initialDevelopers: 0, investors: 1, buyers: 0, linksPerDeveloper: 1,
    cohortSize: 1, cohortEvery: 3, investorCapital: 1000, shockMonth: -1,
    originationEndMonth: 3, termMonths: 2, extensionPolicy: 'conditional',
    extensionMonths: 3, extensionMinProgress: 0.8,
  });
  const funded = model.step(3);
  assert.equal(funded.loans.length, 1);
  assert.equal(funded.loans[0].fundedMonth, 3);
  assert.equal(funded.loans[0].originalDueMonth, 5);
  distressed(model, 0.9);
  const extended = model.step(2);
  assert.equal(extended.loans[0].dueMonth, 8);
  const final = model.run();
  assert.equal(final.developers.length, 1);
  assert.equal(final.metrics.openLoans, 0);
  assert.equal(final.metrics.maturedLoans, 1);
  assert.equal(final.loans[0].settledMonth, 8);
});

test('discounted investor cash flow counts disbursement and final repayment at their actual months', () => {
  const model = fixture({ months: 18, termMonths: 12, extensionMonths: 6, discountRateAnnual: 0.12 });
  const developer = distressed(model, 0.9);
  model.step(12);
  assert.equal(model.loans[0].dueMonth, 18);
  assert.equal(model.snapshot().metrics.investorDiscountedCashFlow, -100);
  setCash(model, developer, 20000);
  developer.completed = true;
  developer.progress = 1;
  developer.monthlyIncomeBaseCents = 0;
  const snapshot = model.run();
  const expected = -100 + 130 / 1.12 ** (18 / 12);
  assert.ok(Math.abs(snapshot.metrics.investorDiscountedCashFlow - expected) < 1e-10);
  assert.ok(Math.abs(snapshot.investors[0].discountedCashFlow - expected) < 1e-10);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('discounted resale counts only actual recovery and excludes initial endowments', () => {
  const model = fixture({ months: 12, termMonths: 12, extensionPolicy: 'none',
    resaleMode: 'fixed', fixedRecovery: 80, discountRateAnnual: 0.12 });
  distressed(model, 0);
  const snapshot = model.run();
  assert.ok(Math.abs(snapshot.metrics.investorDiscountedCashFlow - (-100 + 80 / 1.12)) < 1e-10);
  assert.equal(snapshot.metrics.investorRealizedProfit, -20);
  assert.equal(snapshot.accounting.inflows.fixedMarketMakerPurchases, 8000);
});

test('discounted disbursement uses the actual delayed funding month', () => {
  const model = new CreativeCreditModel({
    seed: 42, months: 3, initialDevelopers: 1, investors: 1, buyers: 0,
    linksPerDeveloper: 1, cohortSize: 0, investorCapital: 0, shockMonth: -1,
    originationEndMonth: 2, termMonths: 1, discountRateAnnual: 0.12,
  });
  model.step();
  model._inflow(model.investors[0], 20000, 'testEndowment');
  assert.equal(model.step().loans[0].fundedMonth, 2);
  const developer = model.developers[0];
  setCash(model, developer, 20000);
  developer.completed = true;
  developer.progress = 1;
  developer.replacementCostCents = 20000;
  developer.monthlyIncomeBaseCents = 0;
  const snapshot = model.run();
  const expected = -100 / 1.12 ** (2 / 12) + 130 / 1.12 ** (3 / 12);
  assert.equal(snapshot.loans[0].status, 'REPAID');
  assert.ok(Math.abs(snapshot.metrics.investorDiscountedCashFlow - expected) < 1e-10);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('completion after extension is a timing count rather than an automatic rescue claim', () => {
  const model = fixture();
  const developer = distressed(model, 0.8);
  assert.equal(model.step().metrics.completedAfterExtension, 0);
  setCash(model, developer, 12000);
  developer.progress = 0.95;
  developer.skill = 0.1;
  developer.monthlyIncomeBaseCents = 0;
  const completed = model.step();
  assert.equal(completed.metrics.completedProjects, 1);
  assert.equal(completed.metrics.completedAfterExtension, 1);
  assert.equal(completed.developers[0].completedMonth, 2);
  assert.equal(completed.metrics.pendingExtensionLoans, 1);
  assert.equal(completed.metrics.extendedRepaidLoans, 0);
  assert.equal(model.run().metrics.extendedDefaultedLoans, 1);
});

test('twelve-month funding rate excludes young cohorts and records unfunded eligible studios', () => {
  const model = new CreativeCreditModel({
    months: 12, initialDevelopers: 2, investors: 1, buyers: 0, linksPerDeveloper: 1,
    cohortSize: 1, cohortEvery: 12, investorCapital: 110, shockMonth: -1,
  });
  assert.equal(model.loans.length, 1);
  assert.equal(model.snapshot().metrics.fundingWindowEligible, 0);
  const final = model.run();
  assert.equal(final.metrics.fundingWindowEligible, 2);
  assert.equal(final.metrics.fundedWithin12Months, 1);
  assert.equal(final.metrics.fundedWithin12MonthsRate, 0.5);
  assert.equal(final.metrics.waitingDevelopers, 2);
  assert.equal(final.metrics.averageFundingWait, 0);
});

test('none policy reproduces saved legacy seed-42 outcomes while adding analytics', () => {
  const snapshot = new CreativeCreditModel().run();
  assert.deepEqual(Object.fromEntries(['fundedLoans', 'maturedLoans', 'repaidLoans', 'defaultedLoans',
    'inabilityDefaults', 'strategicDefaults', 'investorCash', 'investorRealizedProfit', 'soldAssets', 'unsoldAssets']
    .map(key => [key, snapshot.metrics[key]])), {
    fundedLoans: 193, maturedLoans: 147, repaidLoans: 43, defaultedLoans: 104,
    inabilityDefaults: 36, strategicDefaults: 68, investorCash: 2417.8,
    investorRealizedProfit: 1225.71, soldAssets: 104, unsoldAssets: 0,
  });
  assert.equal(snapshot.metrics.extendedLoans, 0);
  assert.equal(snapshot.metrics.completedProjects, 149);
  assert.equal(snapshot.metrics.investorCapitalLocked, 4600);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('extension snapshots cannot mutate live assessment state', () => {
  const model = fixture();
  distressed(model);
  const snapshot = model.step();
  snapshot.loans[0].extensionAssessment.cash = 999999;
  assert.equal(model.snapshot().loans[0].extensionAssessment.cash, 0);
});

test('wind-down trials retain exact cash and principal profit identities across both extension durations', () => {
  for (const extensionMonths of [3, 6]) {
    const model = new CreativeCreditModel({ months: 72, originationEndMonth: 30,
      initialDevelopers: 20, investors: 4, buyers: 3, cohortSize: 4, cohortEvery: 6,
      investorCapital: 300, buyerRefill: 1, extensionPolicy: 'conditional', extensionMonths });
    const snapshot = model.run();
    assert.equal(snapshot.metrics.openLoans, 0);
    assert.equal(snapshot.metrics.fundedLoans, snapshot.metrics.maturedLoans);
    assert.equal(snapshot.metrics.pendingExtensionLoans, 0);
    assert.equal(snapshot.accounting.residualCents, 0);
    for (const investor of model.investors) {
      assert.equal(investor.cashCents - investor.initialCapitalCents, investor.realizedProfitCents);
    }
  }
});
