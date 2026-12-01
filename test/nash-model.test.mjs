import test from 'node:test';
import assert from 'node:assert/strict';
import { CreativeCreditModel, DEFAULT_CONFIG } from '../src/model.mjs';

function fixture(extra = {}) {
  const model = new CreativeCreditModel({
    seed: 42, months: 8, initialDevelopers: 1, investors: 1, buyers: 0,
    linksPerDeveloper: 1, cohortSize: 0, investorCapital: 1000,
    shockMonth: -1, buyerRefill: 0, termMonths: 1,
    extensionPolicy: 'none', settlementMode: 'nash',
    restructuringDiscount: 0.2, resaleMode: 'fixed', fixedRecovery: 80,
    ...extra,
  });
  assert.equal(model.loans.length, 1);
  return model;
}

function setCash(model, agent, amountCents) {
  const delta = amountCents - agent.cashCents;
  if (delta >= 0) model._inflow(agent, delta, 'testEndowment');
  else model._outflow(agent, -delta, 'testWithdrawal');
}

function setStudio(model, { cash = 20000, value = 11500, progress = 1 } = {}) {
  const developer = model.developers[0];
  setCash(model, developer, cash);
  developer.replacementCostCents = value;
  developer.switchingMonths = 0;
  developer.progress = progress;
  developer.completed = progress >= 1;
  developer.monthlyIncomeBaseCents = 0;
  return developer;
}

function settle(model, month = 1) {
  model.month = month;
  model._settleDueLoans();
  model._collect();
  return model.snapshot();
}

test('settlement game is opt-in and validates the new policy inputs', () => {
  assert.equal(DEFAULT_CONFIG.settlementMode, 'myopic');
  assert.equal(DEFAULT_CONFIG.restructuringDiscount, 0.2);
  for (const config of [
    { settlementMode: 'mixed' }, { settlementMode: null },
    { restructuringDiscount: -0.01 }, { restructuringDiscount: 0.951 },
    { restructuringDiscount: NaN }, { restructuringDiscount: Infinity },
  ]) assert.throws(() => fixture(config), RangeError);
  assert.equal(fixture({ restructuringDiscount: 0 }).config.restructuringDiscount, 0);
  assert.equal(fixture({ restructuringDiscount: 0.95 }).config.restructuringDiscount, 0.95);
});

test('SPE reduction pays exactly the accepted offer and forgiveness never credits cash', () => {
  const model = fixture();
  const developer = setStudio(model);
  const investor = model.investors[0];
  const before = { studio: developer.cashCents, investor: investor.cashCents,
    total: model._totalCashCents(), inflows: model.ledger.externalInflowsCents };
  const snapshot = settle(model);
  const loan = snapshot.loans[0];
  assert.equal(loan.status, 'REPAID');
  assert.equal(loan.debt, 130, 'original promised debt remains in the record');
  assert.equal(loan.settlementAmount, 104);
  assert.equal(loan.concession, 26);
  assert.equal(loan.recovery, 0, 'resale recovery is distinct from repayment');
  assert.equal(developer.cashCents, before.studio - 10400);
  assert.equal(investor.cashCents, before.investor + 10400);
  assert.equal(model._totalCashCents(), before.total);
  assert.equal(model.ledger.externalInflowsCents, before.inflows);
  assert.equal(snapshot.metrics.investorRealizedProfit, 4);
  assert.ok(Math.abs(snapshot.metrics.investorDiscountedCashFlow - (-100 + 104 / 1.08 ** (1 / 12))) < 1e-10);
  assert.equal(snapshot.metrics.gameTheoryDecisions, 1);
  assert.equal(snapshot.metrics.nashReducedOffers, 1);
  assert.equal(snapshot.metrics.restructuredRepaidLoans, 1);
  assert.equal(snapshot.metrics.contractConcessions, 26);
  assert.equal(snapshot.metrics.nonCredibleNashGames, 1);
  assert.equal(snapshot.metrics.maxEquilibriumDeviationGain, 0);
  assert.equal(loan.gameTheory.selected.investorAction, 'REDUCED');
  assert.equal(loan.gameTheory.selected.outcome, 'PAY');
  assert.equal(loan.gameTheory.selected.maxDeviationGainCents, 0);
  assert.equal(loan.gameTheory.selected.maxResponseRegretCents, 0);
  assert.equal(loan.gameTheory.selected.isSubgamePerfect, true);
  assert.equal(snapshot.gameTheory.latest.loanId, loan.id);
  assert.equal(snapshot.gameTheory.latest.month, 1);
  assert.equal(snapshot.assets[0].ownerId, developer.id);
  assert.equal(snapshot.assets[0].status, 'RELEASED');
  assert.equal(snapshot.assets[0].pledgedLoanId, null);
  assert.equal(snapshot.events.at(-1).settlementAmount, 104);
  assert.equal(snapshot.events.at(-1).concession, 26);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('a borrower unable to pay the original amount can accept an affordable reduction', () => {
  const model = fixture();
  setStudio(model, { cash: 11000, value: 12000, progress: 0.5 });
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].status, 'REPAID');
  assert.equal(snapshot.loans[0].settlementAmount, 104);
  assert.equal(snapshot.loans[0].gameTheory.studioStrategies.length, 2);
  assert.ok(snapshot.loans[0].gameTheory.studioStrategies.every(strategy => strategy.responses[0] === 'SURRENDER'));
  assert.equal(snapshot.metrics.inabilityDefaults, 0);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('an eligible extension precedes the game, which runs only at the revised maturity', () => {
  const model = fixture({ extensionPolicy: 'conditional', extensionMonths: 3 });
  const developer = setStudio(model, { cash: 11000, value: 12000, progress: 0.9 });
  const investorCash = model.investors[0].cashCents;
  const first = settle(model);
  assert.equal(first.loans[0].status, 'ACTIVE');
  assert.equal(first.loans[0].dueMonth, 4);
  assert.equal(first.loans[0].gameTheory, null);
  assert.equal(first.metrics.gameTheoryDecisions, 0);
  assert.equal(first.gameTheory.latest, null);
  assert.equal(developer.cashCents, 11000);
  assert.equal(model.investors[0].cashCents, investorCash);
  const final = settle(model, 4);
  assert.equal(final.loans[0].extensionCount, 1);
  assert.equal(final.loans[0].status, 'REPAID');
  assert.equal(final.loans[0].gameTheory.month, 4);
  assert.equal(final.metrics.extendedRepaidLoans, 1);
  assert.equal(final.metrics.gameTheoryDecisions, 1);
  assert.equal(final.accounting.residualCents, 0);
});

test('a borrower lacking cash even for the reduction still hands over the collateral', () => {
  const model = fixture();
  setStudio(model, { cash: 9000, value: 20000 });
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].status, 'DEFAULTED');
  assert.equal(snapshot.loans[0].defaultType, 'DEFAULT_INABILITY');
  assert.equal(snapshot.loans[0].settlementAmount, null);
  assert.equal(snapshot.loans[0].concession, 0);
  assert.equal(snapshot.loans[0].gameTheory.studioStrategies.length, 1);
  assert.equal(snapshot.loans[0].gameTheory.selected.investorAction, 'FULL');
  assert.equal(snapshot.loans[0].gameTheory.selected.outcome, 'SURRENDER');
  assert.equal(snapshot.metrics.contractConcessions, 0);
  assert.equal(snapshot.assets[0].status, 'FORECLOSED');
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('a stronger collateral outside option can rationally preserve the original contract; the estimate is never minted', () => {
  const model = fixture({ fixedRecovery: 120 });
  setStudio(model);
  const investor = model.investors[0];
  const before = { cash: investor.cashCents, inflows: model.ledger.externalInflowsCents };
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].gameTheory.inputs.recoveryEstimateCents, 12000);
  assert.equal(snapshot.loans[0].gameTheory.selected.investorAction, 'FULL');
  assert.equal(snapshot.loans[0].defaultType, 'DEFAULT_STRATEGIC');
  assert.equal(snapshot.loans[0].recovery, 0);
  assert.equal(snapshot.metrics.investorRealizedProfit, -100);
  assert.equal(investor.cashCents, before.cash);
  assert.equal(model.ledger.externalInflowsCents, before.inflows);
  model._resaleMarket();
  model._collect();
  const sold = model.snapshot();
  assert.equal(sold.loans[0].recovery, 120);
  assert.equal(investor.cashCents, before.cash + 12000);
  assert.equal(sold.metrics.investorRealizedProfit, 20);
  assert.equal(sold.accounting.inflows.fixedMarketMakerPurchases, 12000);
  assert.equal(sold.accounting.residualCents, 0);
});

test('current-market quotes are budget constrained and read-only, including a zero-liquidity market', () => {
  const model = fixture({ buyers: 1, resaleMode: 'market', buyerInitialCash: 1000 });
  setStudio(model);
  const buyer = model.buyers[0];
  const asset = model.assets[0];
  buyer.preferences[asset.type] = 2;
  const cashBeforeQuote = buyer.cashCents;
  const beforeTotal = model._totalCashCents();
  const quote = model._quoteAsset(asset, 0);
  assert.ok(quote.winningBid > 0);
  assert.ok(quote.winningBid <= cashBeforeQuote);
  assert.equal(buyer.cashCents, cashBeforeQuote);
  assert.equal(model._totalCashCents(), beforeTotal);
  assert.deepEqual(buyer.purchases, []);
  setCash(model, buyer, 0);
  assert.equal(model._quoteAsset(asset, 0).winningBid, 0);
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].gameTheory.inputs.recoveryEstimateCents, 0);
  assert.equal(snapshot.loans[0].settlementAmount, 104);
  assert.equal(buyer.cashCents, 0);
  assert.equal(snapshot.metrics.soldAssets, 0);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('full repayment remains optimal when the studio values the collateral enough', () => {
  const model = fixture();
  setStudio(model, { value: 20000 });
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].status, 'REPAID');
  assert.equal(snapshot.loans[0].settlementAmount, 130);
  assert.equal(snapshot.loans[0].concession, 0);
  assert.equal(snapshot.loans[0].gameTheory.selected.investorAction, 'FULL');
  assert.equal(snapshot.metrics.investorRealizedProfit, 30);
  assert.equal(snapshot.metrics.restructuredRepaidLoans, 0);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('legacy myopic settlement keeps its original behavior and does not invoke a game', () => {
  const model = fixture({ settlementMode: 'myopic' });
  setStudio(model);
  const snapshot = settle(model);
  assert.equal(snapshot.loans[0].defaultType, 'DEFAULT_STRATEGIC');
  assert.equal(snapshot.loans[0].gameTheory, null);
  assert.equal(snapshot.metrics.gameTheoryDecisions, 0);
  assert.equal(snapshot.gameTheory.latest, null);
  assert.equal(snapshot.accounting.residualCents, 0);
});

test('zero discount preserves the old economic path, while Nash metadata remains isolated in snapshots', () => {
  const config = { months: 50, initialDevelopers: 10, investors: 4, buyers: 6,
    linksPerDeveloper: 3, investorCapital: 280, cohortSize: 2, cohortEvery: 6,
    originationEndMonth: 12, termMonths: 12, extensionPolicy: 'conditional', extensionMonths: 3 };
  const myopic = new CreativeCreditModel({ ...config, settlementMode: 'myopic' }).run();
  const model = new CreativeCreditModel({ ...config, settlementMode: 'nash', restructuringDiscount: 0 });
  const nash = model.run();
  for (const key of Object.keys(myopic.metrics).filter(key => ![
    'gameTheoryDecisions', 'nashReducedOffers', 'restructuredRepaidLoans', 'contractConcessions',
    'nonCredibleNashGames', 'maxEquilibriumDeviationGain',
  ].includes(key))) assert.equal(nash.metrics[key], myopic.metrics[key], key);
  assert.deepEqual(nash.accounting, myopic.accounting);
  assert.ok(nash.gameTheory.latest);
  const originalOffer = nash.gameTheory.latest.selected.offerCents;
  nash.gameTheory.latest.selected.offerCents = -1;
  const gameLoan = nash.loans.find(loan => loan.gameTheory);
  gameLoan.gameTheory.selected.offerCents = -2;
  assert.equal(model.snapshot().gameTheory.latest.selected.offerCents, originalOffer);
  assert.ok(model.snapshot().loans.find(loan => loan.id === gameLoan.id).gameTheory.selected.offerCents >= 0);
});

test('Nash-mode persistent-agent runs are reproducible and cash balanced through final observation', () => {
  const config = { settlementMode: 'nash', restructuringDiscount: 0.2, months: 162,
    originationEndMonth: 120, investors: 20, investorCapital: 280,
    extensionPolicy: 'conditional', extensionMonths: 6 };
  const first = new CreativeCreditModel(config).run();
  const second = new CreativeCreditModel(config).run();
  assert.deepEqual(first, second);
  assert.equal(first.metrics.openLoans, 0);
  assert.equal(first.metrics.pendingExtensionLoans, 0);
  assert.equal(first.metrics.gameTheoryDecisions, first.metrics.maturedLoans);
  assert.equal(first.metrics.maxEquilibriumDeviationGain, 0);
  assert.equal(first.accounting.residualCents, 0);
  for (const loan of first.loans) {
    assert.ok(loan.gameTheory.selected.isSubgamePerfect);
    assert.equal(loan.gameTheory.selected.maxDeviationGainCents, 0);
    assert.equal(loan.gameTheory.selected.maxResponseRegretCents, 0);
    if (loan.status === 'REPAID') {
      assert.ok(loan.settlementAmount > 0 && loan.settlementAmount <= loan.debt);
      assert.ok(Math.abs(loan.settlementAmount + loan.concession - loan.debt) < 1e-9);
    }
  }
});
