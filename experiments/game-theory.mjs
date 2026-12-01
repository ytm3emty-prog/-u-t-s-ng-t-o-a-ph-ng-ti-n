import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CreativeCreditModel } from '../src/model.mjs';
import { summarizeRuns, pairedEffects, toCsv } from './batch.mjs';

export const GAME_DESIGN = Object.freeze({
  months: 162, originationEndMonth: 120,
  initialDevelopers: 40, investors: 20, investorCapital: 280, buyers: 20,
  buyerInitialCash: 160, buyerRefill: 8, cohortSize: 8, cohortEvery: 6,
  linksPerDeveloper: 3, topology: 'distributed', resaleMode: 'market',
  shockMonth: 60, shockSeverity: 0.65, shockDuration: 18,
  extensionPolicy: 'conditional', extensionMonths: 6, extensionMinProgress: 0.8,
  termMonths: 36, principal: 100, repaymentRatio: 1.3, discountRateAnnual: 0.08,
});

export const GAME_SCENARIOS = Object.freeze([
  { id: 'myopic', label: 'Quy tắc trả nợ ban đầu', config: { settlementMode: 'myopic', restructuringDiscount: 0.2 } },
  { id: 'nash10', label: 'Tái cơ cấu Nash · đề xuất giảm 10%', config: { settlementMode: 'nash', restructuringDiscount: 0.1 } },
  { id: 'nash20', label: 'Tái cơ cấu Nash · đề xuất giảm 20%', config: { settlementMode: 'nash', restructuringDiscount: 0.2 } },
  { id: 'nash30', label: 'Tái cơ cấu Nash · đề xuất giảm 30%', config: { settlementMode: 'nash', restructuringDiscount: 0.3 } },
].map(scenario => Object.freeze({ ...scenario, config: Object.freeze(scenario.config) })));

export const GAME_COMPARISONS = Object.freeze(GAME_SCENARIOS.slice(1).map(scenario => Object.freeze({
  id: `${scenario.id}_vs_myopic`, treatment: scenario.id, reference: 'myopic',
})));

export const GAME_OUTCOMES = Object.freeze([
  'fundedLoans', 'completedProjects', 'fundingRate', 'completionRate', 'defaultRate',
  'strategicDefaults', 'inabilityDefaults', 'repaidLoans', 'defaultedLoans',
  'investorRealizedProfit', 'investorDiscountedCashFlow', 'investorCash',
  'averageFundingWait', 'fundedWithin12MonthsRate', 'unsoldAssets', 'openLoans',
  'gameTheoryDecisions', 'nashReducedOffers', 'restructuredRepaidLoans',
  'contractConcessions', 'nonCredibleNashGames', 'maxEquilibriumDeviationGain',
]);

function validateOptions({ seeds, startSeed, out }) {
  if (!Number.isInteger(seeds) || seeds < 1 || seeds > 500) throw new Error('seeds must be an integer from 1 to 500');
  if (!Number.isSafeInteger(startSeed) || startSeed < 0 || startSeed + seeds - 1 > 0xffffffff) {
    throw new Error('startSeed and final seed must fit unsigned 32 bits');
  }
  if (typeof out !== 'string' || !out.trim()) throw new Error('out must be a nonempty directory path');
}

/** Reject censored, unbalanced, or uncertified local-game observations. */
export function validateGameObservation(result, scenario = 'unknown', seed = 'unknown') {
  const context = `${scenario}, seed ${seed}`;
  if (!result.done || result.month !== GAME_DESIGN.months) throw new Error(`Incomplete observation horizon: ${context}`);
  for (const [key, value] of Object.entries(GAME_DESIGN)) {
    if (result.config?.[key] !== value) throw new Error(`Common configuration mismatch for ${key}: ${context}`);
  }
  const policy = GAME_SCENARIOS.find(item => item.id === scenario);
  if (policy && Object.entries(policy.config).some(([key, value]) => result.config[key] !== value)) {
    throw new Error(`Scenario configuration mismatch: ${context}`);
  }
  if (!['myopic', 'nash'].includes(result.config?.settlementMode)) throw new Error(`Unknown settlement mode: ${context}`);
  if (Number.isInteger(seed) && result.config.seed !== seed) throw new Error(`Seed mismatch: ${context}`);
  for (const key of GAME_OUTCOMES) {
    if (!Number.isFinite(result.metrics[key])) throw new Error(`Missing or invalid core metric ${key}: ${context}`);
  }
  if (result.metrics.openLoans !== 0 || result.metrics.pendingExtensionLoans !== 0
      || result.loans.some(loan => loan.status === 'ACTIVE')) {
    throw new Error(`Unsettled loans remain after the run-off window: ${context}`);
  }
  if (result.loans.some(loan => loan.fundedMonth > GAME_DESIGN.originationEndMonth)
      || result.developers.some(developer => developer.cohortMonth > GAME_DESIGN.originationEndMonth)) {
    throw new Error(`Origination/population cutoff was not respected: ${context}`);
  }
  if (!result.accounting.balanced || result.accounting.residualCents !== 0) {
    throw new Error(`Cash accounting mismatch: ${context}`);
  }
  const games = result.loans.filter(loan => loan.gameTheory !== null);
  const expectedCount = result.config.settlementMode === 'nash' ? result.loans.length : 0;
  if (games.length !== expectedCount || result.metrics.gameTheoryDecisions !== expectedCount) {
    throw new Error(`Local-game decision count mismatch: ${context}`);
  }
  for (const loan of games) {
    const selected = loan.gameTheory?.selected;
    if (!selected?.isSubgamePerfect || selected.maxDeviationGainCents !== 0 || selected.maxResponseRegretCents !== 0) {
      throw new Error(`Uncertified local equilibrium for ${loan.id}: ${context}`);
    }
    if (loan.gameTheory.inputs?.debtCents !== Math.round(loan.debt * 100)) {
      throw new Error(`Original promised debt changed for ${loan.id}: ${context}`);
    }
  }
  if (result.metrics.maxEquilibriumDeviationGain !== 0) throw new Error(`Positive equilibrium deviation gain: ${context}`);
}

export async function runGameBatch({ seeds = 30, startSeed = 42, out = 'results/game-theory', onProgress } = {}) {
  validateOptions({ seeds, startSeed, out });
  const outputDir = path.resolve(out);
  const runs = [], trajectories = [], resolvedScenarios = {};
  for (let offset = 0; offset < seeds; offset += 1) {
    const seed = startSeed + offset;
    for (const scenario of GAME_SCENARIOS) {
      const result = new CreativeCreditModel({ ...GAME_DESIGN, ...scenario.config, seed }).run();
      validateGameObservation(result, scenario.id, seed);
      if (offset === 0) resolvedScenarios[scenario.id] = result.config;
      const games = result.loans.filter(loan => loan.gameTheory !== null);
      runs.push({
        scenario: scenario.id, seed,
        metrics: Object.fromEntries(GAME_OUTCOMES.map(metric => [metric, result.metrics[metric]])),
        diagnostics: {
          developerCount: result.developers.length,
          initialInvestorCapital: result.metrics.initialInvestorCapital,
          accountingResidualCents: result.accounting.residualCents,
          allLoansSettled: true,
          gamesChecked: games.length,
          selectedSPECount: games.filter(loan => loan.gameTheory.selected.isSubgamePerfect).length,
          maximumResponseRegretCents: games.length ? Math.max(...games.map(loan => loan.gameTheory.selected.maxResponseRegretCents)) : 0,
        },
      });
      if (offset === 0) {
        for (const point of result.history) trajectories.push({ scenario: scenario.id, seed, ...point });
      }
      onProgress?.({ scenario: scenario.id, seed, completed: runs.length, total: seeds * GAME_SCENARIOS.length });
    }
  }
  const summary = summarizeRuns(runs, GAME_OUTCOMES);
  const effects = pairedEffects(runs, GAME_OUTCOMES, GAME_COMPARISONS);
  const design = {
    version: 'local-settlement-game-v1',
    question: 'How does strategic debt restructuring affect repayment, project completion and investor cash flows?',
    method: 'Interacting ABM; common initial profiles and keyed exogenous draws; paired seeds across four settlement policies.',
    seeds, startSeed, ...GAME_DESIGN,
    runOffMonths: GAME_DESIGN.months - GAME_DESIGN.originationEndMonth,
    scenarios: GAME_SCENARIOS, resolvedScenarios, comparisons: GAME_COMPARISONS,
    equilibrium: 'Each Nash-mode loan solves a local complete-information sequential game. Backward induction selects one pure subgame-perfect equilibrium (SPE), which is also a pure Nash equilibrium of its normal form. This is not a global Nash equilibrium of the interacting ABM.',
    information: 'Cash, the retention-value proxy V and the current-market recovery forecast R-hat are common knowledge inside the local game. R-hat is a read-only budget-constrained heuristic; it is not cash, not a future realized sale, and not an empirically calibrated expectation.',
    policy: 'The investor chooses the original obligation D or one discounted offer Q. The studio then pays if that response is feasible and utility-maximizing, or surrenders the collateral. A discount changes the proposed settlement covenant; it is not an annual interest rate. Forgiveness creates no cash inflow.',
    ties: 'At equal utility the representative chooses payment; at equal investor payoff it chooses the original obligation. Multiple pure Nash or SPE outcomes may exist; no uniqueness is claimed.',
    extension: 'The same precommitted one-time conditional extension is checked before the local settlement game in every scenario. It adds time but no money or debt. The myopic reference does not solve the local game.',
    observation: 'All scenarios admit cohorts and originate through month 120 inclusive, then run to month 162 = 120 + 36 + 6. The runner rejects open loans, pending extensions, late originations, cash imbalance, or uncertified selected equilibria.',
    confidenceInterval: 'Mean +/- 1.96 times sample standard error: approximate normal 95% intervals. Paired intervals use within-seed treatment-minus-reference differences. Intervals describe simulation variability, not real-world forecast uncertainty; no multiple-comparison adjustment is applied.',
    direction: 'All effects equal Nash-policy treatment minus the myopic reference for the same seed; no effect direction is required.',
    discounting: 'DCF discounts actual investor disbursements, repayments and resale receipts at 8% annually; it excludes initial endowments and terminal valuations of unsold assets.',
    trajectory: `trajectory.csv contains seed ${startSeed} only for each scenario; it is not a confidence band.`,
    units: 'Abstract simulation currency, time in months, and rates as fractions. Nominal investor capital is 20 x 280; heterogeneous cash multipliers are identical across policies of each seed.',
  };
  const raw = runs.map(run => ({ scenario: run.scenario, seed: run.seed, ...run.metrics, ...run.diagnostics }));
  const statistics = ['n', 'mean', 'stddev', 'stderr', 'ci95Low', 'ci95High', 'min', 'max'];
  const diagnostics = ['developerCount', 'initialInvestorCapital', 'accountingResidualCents', 'allLoansSettled', 'gamesChecked', 'selectedSPECount', 'maximumResponseRegretCents'];
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDir, 'results.json'), JSON.stringify({ design, runs, summary, effects }, null, 2), 'utf8'),
    writeFile(path.join(outputDir, 'raw.csv'), toCsv(raw, ['scenario', 'seed', ...GAME_OUTCOMES, ...diagnostics]), 'utf8'),
    writeFile(path.join(outputDir, 'summary.csv'), toCsv(summary, ['scenario', 'metric', ...statistics]), 'utf8'),
    writeFile(path.join(outputDir, 'paired-effects.csv'), toCsv(effects, ['comparison', 'treatment', 'reference', 'metric', ...statistics]), 'utf8'),
    writeFile(path.join(outputDir, 'trajectory.csv'), toCsv(trajectories, ['scenario', 'seed', 'month', ...GAME_OUTCOMES]), 'utf8'),
  ]);
  return { outputDir, design, runs, summary, effects };
}

export function parseGameArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') return { help: true };
    const key = { '--seeds': 'seeds', '--start-seed': 'startSeed', '--out': 'out' }[argument];
    if (!key) throw new Error(`Unknown argument: ${argument}`);
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate argument: ${argument}`);
    const value = args[++index];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${argument}`);
    options[key] = key === 'out' ? value : Number(value);
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseGameArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node experiments/game-theory.mjs [--seeds 30] [--start-seed 42] [--out results/game-theory]');
    } else {
      const result = await runGameBatch(options);
      console.log(`Completed ${result.runs.length} observations (${result.design.seeds} paired seeds x ${GAME_SCENARIOS.length} scenarios).`);
      console.log(`Saved results.json, raw.csv, summary.csv, paired-effects.csv and trajectory.csv to ${result.outputDir}`);
      const selected = new Set(['completedProjects', 'defaultRate', 'restructuredRepaidLoans', 'investorDiscountedCashFlow']);
      for (const row of result.effects.filter(row => selected.has(row.metric))) {
        const interval = row.ci95Low === null ? 'unavailable' : `[${row.ci95Low.toFixed(4)}, ${row.ci95High.toFixed(4)}]`;
        console.log(`${row.comparison} | ${row.metric}: ${row.mean.toFixed(4)}; approx. 95% CI ${interval}; n=${row.n}`);
      }
    }
  } catch (error) {
    console.error(`Game-theory experiment failed: ${error.message}`);
    process.exitCode = 1;
  }
}
