import { keyedRandom, keyedUniform, keyedInteger, keyedOrder } from './rng.mjs';
import { solveSettlementGame } from './game-theory.mjs';

/** All monetary inputs/outputs use abstract currency units, not token prices. */
export const DEFAULT_CONFIG = Object.freeze({
  seed: 42,
  months: 120,
  initialDevelopers: 40,
  investors: 8,
  buyers: 20,
  cohortSize: 8,
  cohortEvery: 6,
  termMonths: 36,
  principal: 100,
  repaymentRatio: 1.3,
  linksPerDeveloper: 3,
  topology: 'distributed',
  resaleMode: 'market',
  fixedRecovery: 80,
  shockMonth: 60,
  shockSeverity: 0.65,
  shockDuration: 18,
  buyerRefill: 8,
  investorCapital: 700,
  buyerInitialCash: 160,
  extensionPolicy: 'none',
  extensionMonths: 6,
  extensionMinProgress: 0.8,
  originationEndMonth: -1,
  discountRateAnnual: 0.08,
  settlementMode: 'myopic',
  restructuringDiscount: 0.2,
});

const TYPES = ['background', 'music', 'character', 'story'];
const TYPE_TITLES = { background: 'Bối cảnh', music: 'Nhạc nền', character: 'Nhân vật', story: 'Cốt truyện' };
const cents = value => Math.round(value * 100);
const units = value => value / 100;
const sum = (items, select) => items.reduce((total, item) => total + select(item), 0);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const identifier = (prefix, number) => `${prefix}${String(number).padStart(4, '0')}`;

function validateConfig(input) {
  const config = { ...DEFAULT_CONFIG, ...input };
  const integer = (key, minimum, maximum = 100000) => {
    if (!Number.isSafeInteger(config[key]) || config[key] < minimum || config[key] > maximum) {
      throw new RangeError(`${key} must be an integer in [${minimum}, ${maximum}].`);
    }
  };
  const number = (key, minimum, maximum = 1000000) => {
    if (!Number.isFinite(config[key]) || config[key] < minimum || config[key] > maximum) {
      throw new RangeError(`${key} must be a number in [${minimum}, ${maximum}].`);
    }
  };
  integer('seed', 0, 4294967295);
  integer('months', 0, 1200);
  integer('initialDevelopers', 0, 10000);
  integer('investors', 1, 1000);
  integer('buyers', 0, 10000);
  integer('cohortSize', 0, 10000);
  integer('cohortEvery', 1, 1200);
  integer('termMonths', 1, 1200);
  integer('linksPerDeveloper', 1, 1000);
  integer('shockMonth', -1, 100000);
  integer('shockDuration', 0, 1200);
  integer('extensionMonths', 1, 24);
  integer('originationEndMonth', -1, 1200);
  number('principal', 0.01);
  number('repaymentRatio', 1, 10);
  number('fixedRecovery', 0);
  number('shockSeverity', 0, 1);
  number('buyerRefill', 0);
  number('investorCapital', 0);
  number('buyerInitialCash', 0);
  number('extensionMinProgress', 0, 1);
  number('discountRateAnnual', 0, 1);
  number('restructuringDiscount', 0, 0.95);
  if (config.linksPerDeveloper > config.investors) {
    throw new RangeError('linksPerDeveloper cannot exceed investors.');
  }
  if (!['distributed', 'hub'].includes(config.topology)) throw new RangeError('Unknown topology.');
  if (!['market', 'fixed'].includes(config.resaleMode)) throw new RangeError('Unknown resaleMode.');
  if (!['none', 'conditional'].includes(config.extensionPolicy)) throw new RangeError('Unknown extensionPolicy.');
  if (!['myopic', 'nash'].includes(config.settlementMode)) throw new RangeError('Unknown settlementMode.');
  const intakeMonths = config.originationEndMonth < 0 ? config.months : Math.min(config.months, config.originationEndMonth);
  if (config.initialDevelopers + Math.floor(intakeMonths / config.cohortEvery) * config.cohortSize > 20000) {
    throw new RangeError('This teaching demo supports at most 20000 developer agents.');
  }
  return Object.freeze(config);
}

class CashAgent {
  get cash() { return units(this.cashCents); }
}

class DeveloperAgent extends CashAgent {
  constructor(id, cohortMonth, config) {
    super();
    const draw = key => keyedRandom(config.seed, 'developer-profile', id, key);
    this.id = id;
    this.name = `Studio ${id.slice(1)}`;
    this.cohortMonth = cohortMonth;
    this.cashCents = cents(20 + 40 * draw('cash'));
    this.progress = 0.2 + 0.2 * draw('progress');
    this.skill = 0.025 + 0.024 * draw('skill');
    this.quality = 0.65 + 0.7 * draw('quality');
    this.assetDependence = 0.4 + 1.2 * draw('dependence');
    this.monthlyCostCents = cents(4 + 2.5 * draw('cost'));
    this.monthlyIncomeBaseCents = cents((5 + 9 * draw('income')) * this.quality);
    this.replacementCostCents = cents(35 + 65 * this.assetDependence);
    this.switchingMonths = 1 + 2.5 * draw('switching-time');
    this.completed = false;
    this.completedMonth = null;
    this.needsReplacement = false;
    this.replacementPurchased = false;
    this.loanId = null;
    this.assetId = identifier('A', Number(id.slice(1)));
    this.neighbors = [];
    this.status = 'WAITING';
  }

  // Incremental replacement expense + lost project income during a switch.
  // This is NOT the cash balance or the value of the entire game/film.
  retentionValueCents() {
    return this.replacementCostCents + Math.round(this.switchingMonths * this.monthlyIncomeBaseCents * this.progress);
  }
}

class InvestorAgent extends CashAgent {
  constructor(id, config) {
    super();
    this.id = id;
    this.name = `Nhà đầu tư ${id.slice(1)}`;
    this.cashCents = cents(config.investorCapital * keyedUniform(config.seed, 0.85, 1.15, 'investor-profile', id, 'capital'));
    this.initialCapitalCents = this.cashCents;
    this.riskAppetite = keyedUniform(config.seed, 0.5, 0.95, 'investor-profile', id, 'risk');
    this.fundedCount = 0;
    this.settledCount = 0;
    this.defaultCount = 0;
    this.realizedProfitCents = 0;
    // Observed discounted lending cash flows; no mark-to-market terminal value.
    this.discountedCashFlow = 0;
  }
}

class BuyerAgent extends CashAgent {
  constructor(id, config) {
    super();
    this.id = id;
    this.name = `Bên mua ${id.slice(1)}`;
    this.cashCents = cents(config.buyerInitialCash * keyedUniform(config.seed, 0.7, 1.3, 'buyer-profile', id, 'cash'));
    this.refillMultiplier = keyedUniform(config.seed, 0.75, 1.25, 'buyer-profile', id, 'refill');
    this.preferences = Object.fromEntries(TYPES.map(type => [type, keyedUniform(config.seed, 0.55, 1.5, 'buyer-profile', id, type)]));
    this.purchases = [];
  }
}

export class CreativeCreditModel {
  constructor(input = {}) {
    this.config = validateConfig(input);
    this.month = 0;
    this.developers = [];
    this.investors = Array.from({ length: this.config.investors }, (_, i) => new InvestorAgent(identifier('I', i + 1), this.config));
    this.buyers = Array.from({ length: this.config.buyers }, (_, i) => new BuyerAgent(identifier('B', i + 1), this.config));
    this.assets = [];
    this.loans = [];
    this.assetById = new Map();
    this.loanById = new Map();
    this.investorById = new Map(this.investors.map(agent => [agent.id, agent]));
    this.developerById = new Map();
    this.events = [];
    this.history = [];
    this.ledger = { initialCashCents: 0, externalInflowsCents: 0, externalOutflowsCents: 0, inflows: {}, outflows: {} };
    this._addCohort(this.config.initialDevelopers, true);
    this.ledger.initialCashCents = this._totalCashCents();
    // Month zero creates the initial population and funds it; production starts at month one.
    this._environment(false);
    this._finance();
    this._collect();
  }

  _event(type, message, details = {}) {
    this.events.push({ id: this.events.length + 1, month: this.month, type, message, ...details });
  }

  _totalCashCents() {
    return sum(this.developers, agent => agent.cashCents)
      + sum(this.investors, agent => agent.cashCents)
      + sum(this.buyers, agent => agent.cashCents);
  }

  _inflow(agent, amount, category) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid cash inflow.');
    agent.cashCents += amount;
    this.ledger.externalInflowsCents += amount;
    this.ledger.inflows[category] = (this.ledger.inflows[category] || 0) + amount;
  }

  _outflow(agent, amount, category) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > agent.cashCents) throw new Error('Invalid cash outflow.');
    agent.cashCents -= amount;
    this.ledger.externalOutflowsCents += amount;
    this.ledger.outflows[category] = (this.ledger.outflows[category] || 0) + amount;
  }

  _transfer(from, to, amount) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > from.cashCents) throw new Error('Invalid internal transfer.');
    from.cashCents -= amount;
    to.cashCents += amount;
  }

  _addCohort(count, initial = false) {
    for (let index = 0; index < count; index += 1) {
      const developer = new DeveloperAgent(identifier('D', this.developers.length + 1), this.month, this.config);
      const candidateScores = this.investors.map((investor, rank) => {
        // Weighted sampling without replacement preserves the SAME developer degree.
        const weight = this.config.topology === 'hub' && rank < Math.max(1, Math.floor(this.investors.length / 4)) ? 9 : 1;
        const random = Math.max(Number.EPSILON, keyedRandom(this.config.seed, 'network', developer.id, investor.id));
        return { investor, score: -Math.log(random) / weight };
      });
      developer.neighbors = candidateScores.sort((a, b) => a.score - b.score)
        .slice(0, this.config.linksPerDeveloper).map(item => item.investor.id);
      const type = TYPES[keyedInteger(this.config.seed, 0, TYPES.length - 1, 'asset-profile', developer.assetId, 'type')];
      const asset = {
        id: developer.assetId,
        title: `${TYPE_TITLES[type]} — ${developer.name}`,
        type,
        creatorId: developer.id,
        originalAuthor: developer.name,
        ownerId: developer.id,
        status: 'AVAILABLE',
        pledgedLoanId: null,
        baseValueCents: cents((65 + 55 * keyedRandom(this.config.seed, 'asset-profile', developer.assetId, 'value')) * developer.quality),
        foreclosedMonth: null,
        soldMonth: null,
        salePriceCents: null,
      };
      if (!initial) {
        const endowment = developer.cashCents;
        developer.cashCents = 0;
        this._inflow(developer, endowment, 'cohortEndowments');
      }
      this.developers.push(developer);
      this.developerById.set(developer.id, developer);
      this.assets.push(asset);
      this.assetById.set(asset.id, asset);
    }
    if (count) this._event('COHORT_ADDED', `Thêm ${count} nhà phát triển.`, { count });
  }

  isShockActive(month = this.month) {
    const c = this.config;
    return c.shockMonth >= 0 && c.shockDuration > 0 && c.shockSeverity > 0
      && month >= c.shockMonth && month < c.shockMonth + c.shockDuration;
  }

  _environment(refill = true) {
    const c = this.config;
    if (this.month === c.shockMonth && this.isShockActive()) {
      let removed = 0;
      for (const buyer of this.buyers) {
        const withdrawal = Math.round(buyer.cashCents * c.shockSeverity);
        this._outflow(buyer, withdrawal, 'liquidityWithdrawals');
        removed += withdrawal;
      }
      this._event('LIQUIDITY_SHOCK_START', 'Rút bớt tiền của bên mua và giảm tiền bổ sung trong thời gian cú sốc.', { amount: units(removed) });
    }
    if (c.shockMonth >= 0 && c.shockDuration > 0 && this.month === c.shockMonth + c.shockDuration && c.shockSeverity > 0) {
      this._event('LIQUIDITY_SHOCK_END', 'Dòng tiền bổ sung cho bên mua trở lại mức cơ sở.');
    }
    if (refill) {
      const multiplier = this.isShockActive() ? 1 - c.shockSeverity : 1;
      for (const buyer of this.buyers) {
        const income = cents(c.buyerRefill * buyer.refillMultiplier * multiplier);
        this._inflow(buyer, income, 'buyerRefills');
      }
    }
  }

  _finance() {
    if (!this._originationOpen()) return;
    const principal = cents(this.config.principal);
    for (const developer of keyedOrder(this.developers.filter(agent => agent.loanId === null), this.config.seed, 'funding-order', this.month)) {
      const score = 0.35 + 0.3 * ((developer.skill - 0.025) / 0.024)
        + 0.2 * ((developer.quality - 0.65) / 0.7) + 0.15 * ((developer.assetDependence - 0.4) / 1.2);
      const candidates = developer.neighbors.map(id => this.investorById.get(id)).filter(investor => {
        const historicalDefault = investor.settledCount ? investor.defaultCount / investor.settledCount : 0;
        const threshold = 0.28 + 0.2 * (1 - investor.riskAppetite) + 0.25 * historicalDefault;
        return investor.cashCents >= principal && score >= threshold;
      });
      candidates.sort((a, b) => b.cashCents - a.cashCents || a.id.localeCompare(b.id));
      if (candidates.length) this._fund(developer, candidates[0]);
    }
  }

  _fund(developer, investor) {
    const asset = this.assetById.get(developer.assetId);
    const principal = cents(this.config.principal);
    if (!this._originationOpen() || developer.loanId !== null || asset.pledgedLoanId !== null || asset.ownerId !== developer.id || investor.cashCents < principal) return false;
    const loan = {
      id: identifier('L', this.loans.length + 1),
      developerId: developer.id,
      investorId: investor.id,
      assetId: asset.id,
      principalCents: principal,
      debtCents: cents(this.config.principal * this.config.repaymentRatio),
      fundedMonth: this.month,
      dueMonth: this.month + this.config.termMonths,
      originalDueMonth: this.month + this.config.termMonths,
      extensionCount: 0,
      extendedMonth: null,
      extensionAssessment: null,
      status: 'ACTIVE',
      settledMonth: null,
      defaultType: null,
      retentionValueCents: null,
      recoveryCents: 0,
      soldMonth: null,
      settlementAmountCents: null,
      concessionCents: 0,
      gameTheory: null,
    };
    this._transfer(investor, developer, principal);
    this._recordInvestorCashFlow(investor, -principal);
    this.loans.push(loan);
    this.loanById.set(loan.id, loan);
    developer.loanId = loan.id;
    developer.status = 'FINANCED';
    asset.status = 'PLEDGED';
    asset.pledgedLoanId = loan.id;
    investor.fundedCount += 1;
    this._event('LOAN_FUNDED', `${developer.name} nhận vốn; tài nguyên được khóa thế chấp.`, {
      loanId: loan.id, developerId: developer.id, investorId: investor.id, assetId: asset.id,
      amount: units(principal), debt: units(loan.debtCents), dueMonth: loan.dueMonth,
    });
    return true;
  }

  _originationOpen() {
    return this.config.originationEndMonth < 0 || this.month <= this.config.originationEndMonth;
  }

  _recordInvestorCashFlow(investor, amountCents) {
    // Analytics only: adding this value never credits a cash wallet or ledger.
    const discountFactor = (1 + this.config.discountRateAnnual) ** (-this.month / 12);
    investor.discountedCashFlow += units(amountCents) * discountFactor;
  }

  _develop() {
    for (const developer of this.developers) {
      if (developer.loanId === null) continue;
      if (developer.needsReplacement) {
        if (developer.cashCents < developer.replacementCostCents) continue;
        this._outflow(developer, developer.replacementCostCents, 'resourceReplacement');
        developer.needsReplacement = false;
        developer.replacementPurchased = true;
        this._event('RESOURCE_REPLACED', `${developer.name} trả chi phí thay thế tài nguyên đã mất.`, {
          developerId: developer.id, assetId: developer.assetId, amount: units(developer.replacementCostCents),
        });
      }
      if (!developer.completed) {
        const spent = Math.min(developer.cashCents, developer.monthlyCostCents);
        this._outflow(developer, spent, 'productionCosts');
        developer.progress = Math.min(1, developer.progress + developer.skill * spent / developer.monthlyCostCents);
        if (developer.progress >= 1) {
          developer.completed = true;
          developer.completedMonth = this.month;
          this._event('PROJECT_COMPLETED', `${developer.name} hoàn thành sản phẩm.`, { developerId: developer.id });
        }
      }
      if (developer.completed) {
        const demand = keyedUniform(this.config.seed, 0.55, 1.45, 'project-income', developer.id, this.month);
        this._inflow(developer, Math.round(developer.monthlyIncomeBaseCents * demand), 'projectIncome');
      }
    }
  }

  _settleDueLoans() {
    for (const loan of this.loans) {
      if (loan.status !== 'ACTIVE' || loan.dueMonth > this.month) continue;
      const developer = this.developerById.get(loan.developerId);
      const investor = this.investorById.get(loan.investorId);
      const asset = this.assetById.get(loan.assetId);
      // A precommitted one-time policy, not an endogenous bargaining equilibrium.
      // Extension does not settle the loan, pay cash, change debt, or release rights.
      if (this.config.extensionPolicy === 'conditional' && loan.extensionCount === 0
        && developer.cashCents < loan.debtCents && developer.progress >= this.config.extensionMinProgress) {
        loan.extensionCount = 1;
        loan.extendedMonth = this.month;
        loan.extensionAssessment = {
          month: this.month, cash: developer.cash, progress: developer.progress,
          retentionValue: units(developer.retentionValueCents()),
        };
        loan.dueMonth += this.config.extensionMonths;
        developer.status = 'EXTENDED';
        this._event('LOAN_EXTENDED', `${developer.name} được gia hạn một lần do thiếu tiền và đạt ngưỡng tiến độ.`, {
          loanId: loan.id, developerId: developer.id, investorId: investor.id, assetId: asset.id,
          originalDueMonth: loan.originalDueMonth, dueMonth: loan.dueMonth,
          extensionMonths: this.config.extensionMonths, cash: developer.cash,
          progress: developer.progress, debt: units(loan.debtCents), reason: 'CASH_SHORTFALL_PROGRESS_ELIGIBLE',
        });
        continue;
      }
      loan.retentionValueCents = developer.retentionValueCents();
      loan.settledMonth = this.month;
      investor.settledCount += 1;
      let repayment = developer.cashCents >= loan.debtCents && loan.retentionValueCents >= loan.debtCents;
      let settlementAmount = loan.debtCents;
      if (this.config.settlementMode === 'nash') {
        // A complete-information local game with an announced recovery estimate.
        // Neither the estimate nor the forgiven debt is cash or a realized return.
        const recoveryEstimate = this.config.resaleMode === 'fixed'
          ? cents(this.config.fixedRecovery) : this._quoteAsset(asset, 0).winningBid;
        const game = solveSettlementGame({
          cashCents: developer.cashCents,
          debtCents: loan.debtCents,
          retentionValueCents: loan.retentionValueCents,
          recoveryEstimateCents: recoveryEstimate,
          restructuringDiscount: this.config.restructuringDiscount,
        });
        loan.gameTheory = { ...game, month: this.month };
        repayment = game.selected.outcome === 'PAY';
        settlementAmount = game.selected.offerCents;
        this._event('SETTLEMENT_GAME', `${developer.name} và nhà đầu tư xử lý nghĩa vụ theo trò chơi tái cơ cấu.`, {
          loanId: loan.id, developerId: developer.id, investorId: investor.id, assetId: asset.id,
          investorAction: game.selected.investorAction, studioStrategy: game.selected.studioStrategy,
          outcome: game.selected.outcome, offer: units(settlementAmount),
          recoveryEstimate: units(recoveryEstimate), pureNashCount: game.pureNash.length,
          subgamePerfectCount: game.subgamePerfect.length,
          maxDeviationGain: units(game.selected.maxDeviationGainCents),
        });
      }
      // The legacy mode remains a local affordability/retention-value rule.
      if (repayment) {
        this._transfer(developer, investor, settlementAmount);
        this._recordInvestorCashFlow(investor, settlementAmount);
        loan.settlementAmountCents = settlementAmount;
        loan.concessionCents = loan.debtCents - settlementAmount;
        loan.status = 'REPAID';
        investor.realizedProfitCents += settlementAmount - loan.principalCents;
        developer.status = 'REPAID';
        asset.status = 'RELEASED';
        asset.pledgedLoanId = null;
        this._event('LOAN_REPAID', loan.concessionCents > 0
          ? `${developer.name} thanh toán theo thỏa thuận giảm nợ, giữ quyền tài nguyên.`
          : `${developer.name} trả đủ gốc và lãi, giữ quyền tài nguyên.`, {
          loanId: loan.id, developerId: developer.id, investorId: investor.id, assetId: asset.id,
          amount: units(settlementAmount), settlementAmount: units(settlementAmount), concession: units(loan.concessionCents),
        });
      } else {
        loan.status = 'DEFAULTED';
        loan.defaultType = developer.cashCents < loan.debtCents ? 'DEFAULT_INABILITY' : 'DEFAULT_STRATEGIC';
        investor.defaultCount += 1;
        investor.realizedProfitCents -= loan.principalCents;
        developer.status = loan.defaultType;
        developer.needsReplacement = true;
        asset.status = 'FORECLOSED';
        asset.ownerId = investor.id;
        asset.foreclosedMonth = this.month;
        // Transferring collateral rights NEVER creates cash or a recovery payment.
        this._event(loan.defaultType, `${developer.name} không thanh toán; quyền tài nguyên chuyển sang nhà đầu tư.`, {
          loanId: loan.id, developerId: developer.id, investorId: investor.id, assetId: asset.id,
          retentionValue: units(loan.retentionValueCents), debt: units(loan.debtCents), cash: developer.cash,
        });
      }
    }
  }

  _sell(asset, buyer, price, external = false) {
    if (asset.status !== 'FORECLOSED') return false;
    const investor = this.investorById.get(asset.ownerId);
    const loan = this.loanById.get(asset.pledgedLoanId);
    if (external) this._inflow(investor, price, 'fixedMarketMakerPurchases');
    else {
      this._transfer(buyer, investor, price);
      buyer.purchases.push(asset.id);
    }
    asset.ownerId = external ? 'MARKET_MAKER' : buyer.id;
    asset.status = 'SOLD';
    asset.soldMonth = this.month;
    asset.salePriceCents = price;
    loan.recoveryCents += price;
    this._recordInvestorCashFlow(investor, price);
    loan.soldMonth = this.month;
    investor.realizedProfitCents += price;
    this._event('ASSET_SOLD', 'Tài nguyên được bán và tiền thực nhận chuyển cho nhà đầu tư.', {
      assetId: asset.id, loanId: loan.id, investorId: investor.id, buyerId: asset.ownerId,
      amount: units(price), external,
    });
    return true;
  }

  _quoteAsset(asset, age) {
    const reserve = Math.round(asset.baseValueCents * Math.max(0.1, 0.65 * Math.exp(-0.04 * age)));
    let winner = null;
    let winningBid = 0;
    // Read-only current-market quote; it does not spend buyer cash or reserve it.
    for (const buyer of this.buyers) {
      const taste = keyedUniform(this.config.seed, 0.85, 1.15, 'buyer-valuation', buyer.id, asset.id);
      const valuation = asset.baseValueCents * buyer.preferences[asset.type] * taste;
      const shading = keyedUniform(this.config.seed, 0.65, 0.9, 'buyer-bid', buyer.id, asset.id, this.month);
      const bid = Math.min(buyer.cashCents, Math.round(valuation * shading));
      if (bid >= reserve && (winner === null || bid > winningBid)) {
        winner = buyer;
        winningBid = bid;
      }
    }
    return { winner, winningBid, reserve };
  }

  _resaleMarket() {
    const inventory = keyedOrder(this.assets.filter(asset => asset.status === 'FORECLOSED'), this.config.seed, 'sale-order', this.month);
    for (const asset of inventory) {
      if (this.config.resaleMode === 'fixed') {
        // Explicit mechanism-ablation benchmark, NOT a shared secondary market.
        this._sell(asset, null, cents(this.config.fixedRecovery), true);
        continue;
      }
      const age = this.month - asset.foreclosedMonth;
      // Sequential public first-price heuristic; not an auction equilibrium solver.
      const { winner, winningBid } = this._quoteAsset(asset, age);
      if (winner) this._sell(asset, winner, winningBid);
    }
  }

  _investorCapital(investor) {
    // Liquid cash + cost basis of active loans, never unsold collateral marked as cash.
    return investor.cashCents + sum(this.loans.filter(loan => loan.investorId === investor.id && loan.status === 'ACTIVE'), loan => loan.principalCents);
  }

  _collect() {
    const settled = this.loans.filter(loan => loan.status !== 'ACTIVE');
    const defaults = settled.filter(loan => loan.status === 'DEFAULTED');
    const sold = this.assets.filter(asset => asset.status === 'SOLD');
    const capital = this.investors.map(investor => this._investorCapital(investor)).sort((a, b) => a - b);
    const capitalTotal = sum(capital, value => value);
    const weighted = capital.reduce((total, value, index) => total + (2 * (index + 1) - capital.length - 1) * value, 0);
    const initialInvestorCapital = units(sum(this.investors, investor => investor.initialCapitalCents));
    const completedProjects = this.developers.filter(agent => agent.completed).length;
    const extended = this.loans.filter(loan => loan.extensionCount > 0);
    const gameLoans = this.loans.filter(loan => loan.gameTheory !== null);
    const fundingWindowEligible = this.developers.filter(agent => agent.cohortMonth + 12 <= this.month);
    const fundedWithin12Months = fundingWindowEligible.filter(agent => {
      const loan = this.loanById.get(agent.loanId);
      return loan && loan.fundedMonth <= agent.cohortMonth + 12;
    }).length;
    const metrics = {
      month: this.month,
      developerCount: this.developers.length,
      fundedLoans: this.loans.length,
      openLoans: this.loans.length - settled.length,
      maturedLoans: settled.length,
      repaidLoans: settled.length - defaults.length,
      defaultedLoans: defaults.length,
      inabilityDefaults: defaults.filter(loan => loan.defaultType === 'DEFAULT_INABILITY').length,
      strategicDefaults: defaults.filter(loan => loan.defaultType === 'DEFAULT_STRATEGIC').length,
      fundingRate: this.developers.length ? this.loans.length / this.developers.length : 0,
      completionRate: this.loans.length ? this.developers.filter(agent => agent.completed).length / this.loans.length : 0,
      initialInvestorCapital,
      completedProjects,
      completedPer100Capital: initialInvestorCapital ? completedProjects / initialInvestorCapital * 100 : 0,
      waitingDevelopers: this.developers.filter(agent => agent.loanId === null).length,
      averageFundingWait: this.loans.length ? sum(this.loans, loan => loan.fundedMonth - this.developerById.get(loan.developerId).cohortMonth) / this.loans.length : 0,
      fundingWindowEligible: fundingWindowEligible.length,
      fundedWithin12Months,
      fundedWithin12MonthsRate: fundingWindowEligible.length ? fundedWithin12Months / fundingWindowEligible.length : 0,
      extendedLoans: extended.length,
      pendingExtensionLoans: extended.filter(loan => loan.status === 'ACTIVE').length,
      extendedRepaidLoans: extended.filter(loan => loan.status === 'REPAID').length,
      extendedDefaultedLoans: extended.filter(loan => loan.status === 'DEFAULTED').length,
      completedAfterExtension: extended.filter(loan => {
        const developer = this.developerById.get(loan.developerId);
        return developer.completedMonth !== null && developer.completedMonth > loan.extendedMonth;
      }).length,
      // Immature loans are right-censored, excluded from the default denominator.
      defaultRate: settled.length ? defaults.length / settled.length : 0,
      investorCash: units(sum(this.investors, investor => investor.cashCents)),
      investorRealizedProfit: units(sum(this.investors, investor => investor.realizedProfitCents)),
      investorCapitalLocked: units(sum(this.loans.filter(loan => loan.status === 'ACTIVE'), loan => loan.principalCents)),
      // Excludes initial endowments and any terminal valuation of open loans.
      investorDiscountedCashFlow: sum(this.investors, investor => investor.discountedCashFlow),
      soldAssets: sold.length,
      unsoldAssets: this.assets.filter(asset => asset.status === 'FORECLOSED').length,
      averageSalePrice: sold.length ? units(sum(sold, asset => asset.salePriceCents) / sold.length) : 0,
      // Realized recoveries / principal across ALL defaults, including zero for unsold assets.
      meanRecoveryRatio: defaults.length ? sum(defaults, loan => loan.recoveryCents / loan.principalCents) / defaults.length : 0,
      capitalGini: capitalTotal ? weighted / (capital.length * capitalTotal) : 0,
      topInvestorShare: capitalTotal ? capital.at(-1) / capitalTotal : 0,
      gameTheoryDecisions: gameLoans.length,
      nashReducedOffers: gameLoans.filter(loan => loan.gameTheory.selected.investorAction === 'REDUCED').length,
      restructuredRepaidLoans: settled.filter(loan => loan.status === 'REPAID' && loan.concessionCents > 0).length,
      contractConcessions: units(sum(settled, loan => loan.concessionCents)),
      nonCredibleNashGames: gameLoans.filter(loan => loan.gameTheory.pureNash.some(equilibrium => !equilibrium.isSubgamePerfect)).length,
      maxEquilibriumDeviationGain: gameLoans.length
        ? units(Math.max(...gameLoans.map(loan => loan.gameTheory.selected.maxDeviationGainCents))) : 0,
    };
    this.history.push(metrics);
    const accounting = this._accounting();
    if (!accounting.balanced) throw new Error(`Cash accounting invariant failed by ${accounting.residualCents} cents.`);
    return metrics;
  }

  _accounting() {
    const actualCashCents = this._totalCashCents();
    const expectedCashCents = this.ledger.initialCashCents + this.ledger.externalInflowsCents - this.ledger.externalOutflowsCents;
    return {
      ...this.ledger,
      inflows: { ...this.ledger.inflows },
      outflows: { ...this.ledger.outflows },
      actualCashCents,
      expectedCashCents,
      residualCents: actualCashCents - expectedCashCents,
      initialCash: units(this.ledger.initialCashCents),
      externalInflows: units(this.ledger.externalInflowsCents),
      externalOutflows: units(this.ledger.externalOutflowsCents),
      actualCash: units(actualCashCents),
      expectedCash: units(expectedCashCents),
      residual: units(actualCashCents - expectedCashCents),
      balanced: actualCashCents === expectedCashCents,
    };
  }

  step(count = 1) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('step(count) requires a nonnegative integer.');
    const target = Math.min(this.config.months, this.month + count);
    while (this.month < target) {
      this.month += 1;
      // Phases: environment → cohort → finance → production → maturity → resale → observation.
      this._environment();
      if (this.config.originationEndMonth >= 0 && this.month === this.config.originationEndMonth + 1) {
        this._event('ORIGINATION_CLOSED', 'Ngừng nhận studio mới và cấp khoản vay mới; tiếp tục theo dõi các khoản hiện hữu.');
      }
      if (this._originationOpen() && this.month % this.config.cohortEvery === 0) this._addCohort(this.config.cohortSize);
      this._finance();
      this._develop();
      this._settleDueLoans();
      this._resaleMarket();
      this._collect();
    }
    return this.snapshot();
  }

  run() { return this.step(this.config.months - this.month); }

  snapshot() {
    const latestGameLoan = this.loans.filter(loan => loan.gameTheory !== null)
      .reduce((latest, loan) => !latest || loan.gameTheory.month >= latest.gameTheory.month ? loan : latest, null);
    return {
      config: { ...this.config },
      month: this.month,
      done: this.month >= this.config.months,
      metrics: { ...this.history.at(-1) },
      history: this.history.map(point => ({ ...point })),
      developers: this.developers.map(agent => ({
        id: agent.id, name: agent.name, cohortMonth: agent.cohortMonth, cash: agent.cash,
        progress: agent.progress, quality: agent.quality, skill: agent.skill, assetDependence: agent.assetDependence,
        completed: agent.completed, completedMonth: agent.completedMonth, loanId: agent.loanId, assetId: agent.assetId,
        status: agent.status, neighbors: [...agent.neighbors], monthlyCost: units(agent.monthlyCostCents),
        monthlyIncomeBase: units(agent.monthlyIncomeBaseCents), replacementCost: units(agent.replacementCostCents),
        retentionValue: units(agent.retentionValueCents()), needsReplacement: agent.needsReplacement,
        replacementPurchased: agent.replacementPurchased,
      })),
      investors: this.investors.map(agent => ({
        id: agent.id, name: agent.name, cash: agent.cash, initialCapital: units(agent.initialCapitalCents),
        riskAppetite: agent.riskAppetite, fundedCount: agent.fundedCount, settledCount: agent.settledCount,
        defaultCount: agent.defaultCount, realizedProfit: units(agent.realizedProfitCents),
        economicCapital: units(this._investorCapital(agent)),
        discountedCashFlow: agent.discountedCashFlow,
      })),
      buyers: this.buyers.map(agent => ({
        id: agent.id, name: agent.name, cash: agent.cash, preferences: { ...agent.preferences },
        refillMultiplier: agent.refillMultiplier, purchases: [...agent.purchases],
      })),
      loans: this.loans.map(loan => ({
        id: loan.id, developerId: loan.developerId, investorId: loan.investorId, assetId: loan.assetId,
        principal: units(loan.principalCents), debt: units(loan.debtCents), fundedMonth: loan.fundedMonth,
        dueMonth: loan.dueMonth, status: loan.status, settledMonth: loan.settledMonth,
        originalDueMonth: loan.originalDueMonth, extensionCount: loan.extensionCount,
        extendedMonth: loan.extendedMonth,
        extensionAssessment: loan.extensionAssessment ? { ...loan.extensionAssessment } : null,
        defaultType: loan.defaultType, retentionValue: loan.retentionValueCents === null ? null : units(loan.retentionValueCents),
        recovery: units(loan.recoveryCents), soldMonth: loan.soldMonth,
        settlementAmount: loan.settlementAmountCents === null ? null : units(loan.settlementAmountCents),
        concession: units(loan.concessionCents),
        gameTheory: loan.gameTheory === null ? null : structuredClone(loan.gameTheory),
      })),
      assets: this.assets.map(asset => ({
        id: asset.id, title: asset.title, type: asset.type, creatorId: asset.creatorId, originalAuthor: asset.originalAuthor,
        originalOwnerId: asset.creatorId, ownerId: asset.ownerId, status: asset.status, pledgedLoanId: asset.pledgedLoanId,
        baseValue: units(asset.baseValueCents), foreclosedMonth: asset.foreclosedMonth, soldMonth: asset.soldMonth,
        salePrice: asset.salePriceCents === null ? null : units(asset.salePriceCents),
      })),
      network: {
        nodes: [
          ...this.investors.map(agent => ({ id: agent.id, type: 'investor', kind: 'investor', label: agent.name })),
          ...this.developers.map(agent => ({ id: agent.id, type: 'developer', kind: 'developer', label: agent.name })),
        ],
        edges: this.developers.flatMap(agent => agent.neighbors.map(id => ({ source: agent.id, target: id }))),
      },
      events: this.events.map(event => ({ ...event })),
      gameTheory: {
        mode: this.config.settlementMode,
        scope: 'LOCAL_COMPLETE_INFORMATION_SETTLEMENT',
        latest: latestGameLoan ? { loanId: latestGameLoan.id, ...structuredClone(latestGameLoan.gameTheory) } : null,
      },
      accounting: this._accounting(),
    };
  }
}

export function createModel(config = {}) { return new CreativeCreditModel(config); }
