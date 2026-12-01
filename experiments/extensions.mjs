import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CreativeCreditModel } from '../src/model.mjs';
import { summarizeRuns, pairedEffects, toCsv } from './batch.mjs';

export const EXTENSION_DESIGN = Object.freeze({
  originationEndMonth: 120,
  termMonths: 36,
  maxExtensionMonths: 6,
  months: 162,
  repaymentRatio: 1.3,
  extensionMinProgress: 0.8,
  discountRateAnnual: 0.08,
});

export const EXTENSION_SCENARIOS = Object.freeze([700, 300].flatMap(investorCapital => [
  { id: `capital${investorCapital}_none`, label: `Vốn cơ sở ${investorCapital} · không gia hạn`, config: { investorCapital, extensionPolicy: 'none', extensionMonths: 6 } },
  { id: `capital${investorCapital}_extension3`, label: `Vốn cơ sở ${investorCapital} · gia hạn 3 tháng`, config: { investorCapital, extensionPolicy: 'conditional', extensionMonths: 3 } },
  { id: `capital${investorCapital}_extension6`, label: `Vốn cơ sở ${investorCapital} · gia hạn 6 tháng`, config: { investorCapital, extensionPolicy: 'conditional', extensionMonths: 6 } },
].map(scenario => Object.freeze({ ...scenario, config: Object.freeze(scenario.config) }))));

export const EXTENSION_COMPARISONS = Object.freeze([700, 300].flatMap(capital => [3, 6].map(duration => Object.freeze({
  id: `capital${capital}_extension${duration}_vs_none`,
  treatment: `capital${capital}_extension${duration}`,
  reference: `capital${capital}_none`,
}))));

export const EXTENSION_OUTCOMES = Object.freeze([
  'fundedLoans', 'completedProjects', 'completedPer100Capital', 'fundingRate',
  'fundedWithin12MonthsRate', 'averageFundingWait', 'defaultRate', 'repaidLoans',
  'defaultedLoans', 'extendedLoans', 'pendingExtensionLoans', 'extendedRepaidLoans',
  'extendedDefaultedLoans', 'completedAfterExtension', 'investorRealizedProfit',
  'investorDiscountedCashFlow', 'investorCash', 'unsoldAssets', 'openLoans',
]);

function validateOptions({ seeds, startSeed, out }) {
  if (!Number.isInteger(seeds) || seeds < 1 || seeds > 500) throw new Error('seeds must be an integer from 1 to 500');
  if (!Number.isSafeInteger(startSeed) || startSeed < 0 || startSeed + seeds - 1 > 0xffffffff) {
    throw new Error('startSeed and final seed must fit unsigned 32 bits');
  }
  if (typeof out !== 'string' || !out.trim()) throw new Error('out must be a nonempty directory path');
}

/** Reject censored observations rather than reporting them as policy success. */
export function validateExtensionObservation(result, scenario = 'unknown', seed = 'unknown') {
  const context = `${scenario}, seed ${seed}`;
  if (!result.done || result.month !== EXTENSION_DESIGN.months) throw new Error(`Incomplete observation horizon: ${context}`);
  for (const key of EXTENSION_OUTCOMES) {
    if (!Number.isFinite(result.metrics[key])) throw new Error(`Missing or invalid core metric ${key}: ${context}`);
  }
  if (result.metrics.openLoans !== 0 || result.metrics.pendingExtensionLoans !== 0
      || result.loans.some(loan => loan.status === 'ACTIVE')) {
    throw new Error(`Unsettled loans remain after the run-off window: ${context}`);
  }
  if (result.loans.some(loan => loan.fundedMonth > EXTENSION_DESIGN.originationEndMonth)
      || result.developers.some(developer => developer.cohortMonth > EXTENSION_DESIGN.originationEndMonth)) {
    throw new Error(`Origination/population cutoff was not respected: ${context}`);
  }
  if (!result.accounting.balanced || result.accounting.residualCents !== 0) {
    throw new Error(`Cash accounting mismatch: ${context}`);
  }
}

export async function runExtensionBatch({ seeds = 30, startSeed = 42, out = 'results/extensions', onProgress } = {}) {
  validateOptions({ seeds, startSeed, out });
  const outputDir = path.resolve(out);
  const runs = [];
  const trajectories = [];
  const resolvedScenarios = {};
  for (let offset = 0; offset < seeds; offset += 1) {
    const seed = startSeed + offset;
    for (const scenario of EXTENSION_SCENARIOS) {
      const config = {
        months: EXTENSION_DESIGN.months,
        originationEndMonth: EXTENSION_DESIGN.originationEndMonth,
        termMonths: EXTENSION_DESIGN.termMonths,
        repaymentRatio: EXTENSION_DESIGN.repaymentRatio,
        extensionMinProgress: EXTENSION_DESIGN.extensionMinProgress,
        discountRateAnnual: EXTENSION_DESIGN.discountRateAnnual,
        resaleMode: 'market', topology: 'distributed',
        shockMonth: 60, shockDuration: 18, shockSeverity: 0.65,
        ...scenario.config, seed,
      };
      const result = new CreativeCreditModel(config).run();
      validateExtensionObservation(result, scenario.id, seed);
      if (offset === 0) resolvedScenarios[scenario.id] = result.config;
      runs.push({
        scenario: scenario.id, seed,
        metrics: Object.fromEntries(EXTENSION_OUTCOMES.map(metric => [metric, result.metrics[metric]])),
        diagnostics: {
          developerCount: result.developers.length,
          initialInvestorCapital: result.metrics.initialInvestorCapital,
          accountingResidualCents: result.accounting.residualCents,
          allLoansSettled: true,
        },
      });
      // Only one sample path per policy is exported for visualization.
      if (offset === 0) {
        for (const point of result.history) trajectories.push({ scenario: scenario.id, seed, ...point });
      }
      onProgress?.({ scenario: scenario.id, seed, completed: runs.length, total: seeds * EXTENSION_SCENARIOS.length });
    }
  }
  const summary = summarizeRuns(runs, EXTENSION_OUTCOMES);
  const effects = pairedEffects(runs, EXTENSION_OUTCOMES, EXTENSION_COMPARISONS);
  const design = {
    version: 'conditional-extension-v1',
    question: 'Does conditional extension improve completed projects while tying up capital needed by later cohorts?',
    method: 'Interacting ABM with within-capital-level paired seeds and a common run-off horizon',
    seeds, startSeed, months: EXTENSION_DESIGN.months,
    originationEndMonth: EXTENSION_DESIGN.originationEndMonth,
    runOffMonths: EXTENSION_DESIGN.months - EXTENSION_DESIGN.originationEndMonth,
    termMonths: EXTENSION_DESIGN.termMonths,
    maxExtensionMonths: EXTENSION_DESIGN.maxExtensionMonths,
    extensionMinProgress: EXTENSION_DESIGN.extensionMinProgress,
    repaymentRatio: EXTENSION_DESIGN.repaymentRatio,
    discountRateAnnual: EXTENSION_DESIGN.discountRateAnnual,
    scenarios: EXTENSION_SCENARIOS, resolvedScenarios, comparisons: EXTENSION_COMPARISONS,
    eligibility: 'At most one extension, only if cash < debt and progress >= 0.8 at the original due date. Debt stays unchanged; no extension fee or new loan is added.',
    observation: 'All policies admit cohorts and originate loans through month 120 inclusive. No new cohorts or loans after that month. All run to month 162 = 120 + 36 + 6; every originated loan must settle, including an extension.',
    censoring: 'Runner rejects any observation with ACTIVE loans or pending extensions at the common final horizon. Unsold collateral may remain and is not counted as recovered cash.',
    confidenceInterval: 'Mean +/- 1.96 times sample standard error; approximate normal 95% interval. Paired effects use within-seed differences; this interval describes simulation variability, not real-world forecast uncertainty.',
    direction: 'Every effect is treatment minus no-extension reference at the SAME capital level. No effect direction is assumed or required.',
    capitalLevels: '700 and 300 are separate sensitivity strata; the paired policy estimates never compare one capital level with the other.',
    completion: 'completedAfterExtension records timing only and is NOT the causal number of projects saved. Policy effects on completedProjects use paired whole-population comparisons.',
    discounting: 'investorDiscountedCashFlow discounts actual investor loan disbursements, repayments and resale receipts by (1 + 0.08)^(-month/12). Initial investor endowments are excluded; no terminal value is assigned to collateral still unsold.',
    fundingWindow: 'fundedWithin12MonthsRate uses studios with at least 12 months of elapsed observation. By month 162 all admitted cohorts meet that condition, but the shared origination cutoff at month 120 limits the funding opportunities of late cohorts; interpret this as access within the finite origination program, not 12 unrestricted lending months for every cohort.',
    trajectory: `trajectory.csv contains seed ${startSeed} only for each scenario; it is not a confidence band.`,
    units: 'Abstract simulation currency; rates are fractions, waiting times are months; completedPer100Capital is projects per 100 units of initial investor capital.',
  };
  const raw = runs.map(run => ({
    scenario: run.scenario, seed: run.seed, ...run.metrics,
    accountingResidualCents: run.diagnostics.accountingResidualCents,
    allLoansSettled: run.diagnostics.allLoansSettled,
  }));
  const statistics = ['n', 'mean', 'stddev', 'stderr', 'ci95Low', 'ci95High', 'min', 'max'];
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDir, 'results.json'), JSON.stringify({ design, runs, summary, effects }, null, 2), 'utf8'),
    writeFile(path.join(outputDir, 'raw.csv'), toCsv(raw, ['scenario', 'seed', ...EXTENSION_OUTCOMES, 'accountingResidualCents', 'allLoansSettled']), 'utf8'),
    writeFile(path.join(outputDir, 'summary.csv'), toCsv(summary, ['scenario', 'metric', ...statistics]), 'utf8'),
    writeFile(path.join(outputDir, 'paired-effects.csv'), toCsv(effects, ['comparison', 'treatment', 'reference', 'metric', ...statistics]), 'utf8'),
    writeFile(path.join(outputDir, 'trajectory.csv'), toCsv(trajectories, ['scenario', 'seed', 'month', ...EXTENSION_OUTCOMES]), 'utf8'),
  ]);
  return { outputDir, design, runs, summary, effects };
}

export function parseExtensionArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const argument = args[i];
    if (argument === '--help' || argument === '-h') return { help: true };
    const key = { '--seeds': 'seeds', '--start-seed': 'startSeed', '--out': 'out' }[argument];
    if (!key) throw new Error(`Unknown argument: ${argument}`);
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate argument: ${argument}`);
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${argument}`);
    options[key] = key === 'out' ? value : Number(value);
  }
  return options;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const options = parseExtensionArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node experiments/extensions.mjs [--seeds 30] [--start-seed 42] [--out results/extensions]');
    } else {
      const result = await runExtensionBatch(options);
      console.log(`Completed ${result.runs.length} observations (${result.design.seeds} seeds x ${EXTENSION_SCENARIOS.length} scenarios).`);
      console.log(`Origination stops at month ${result.design.originationEndMonth}; observation ends at month ${result.design.months}; all originated loans settled.`);
      console.log(`Saved results.json, raw.csv, summary.csv, paired-effects.csv and trajectory.csv to ${result.outputDir}`);
      const selected = new Set(['completedProjects', 'fundedWithin12MonthsRate', 'defaultRate', 'investorDiscountedCashFlow']);
      for (const row of result.effects.filter(row => selected.has(row.metric))) {
        const interval = row.ci95Low === null ? 'unavailable' : `[${row.ci95Low.toFixed(4)}, ${row.ci95High.toFixed(4)}]`;
        console.log(`${row.comparison} | ${row.metric}: ${row.mean.toFixed(4)}; approx. 95% CI ${interval}; n=${row.n}`);
      }
    }
  } catch (error) {
    console.error(`Extension experiment failed: ${error.message}`);
    process.exitCode = 1;
  }
}
