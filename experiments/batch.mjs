import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CreativeCreditModel } from '../src/model.mjs';

// Each comparison changes one mechanism relative to market_shock. Identical
// seed values preserve the counter-based exogenous draws in the core model.
export const SCENARIOS = Object.freeze([
  { id: 'market_no_shock', label: 'Thị trường, không sốc', config: { resaleMode: 'market', topology: 'distributed', shockSeverity: 0, repaymentRatio: 1.3 } },
  { id: 'market_shock', label: 'Thị trường, có sốc', config: { resaleMode: 'market', topology: 'distributed', shockSeverity: 0.65, repaymentRatio: 1.3 } },
  { id: 'fixed_shock', label: 'Thu hồi cố định, có sốc', config: { resaleMode: 'fixed', topology: 'distributed', shockSeverity: 0.65, repaymentRatio: 1.3 } },
  { id: 'hub_shock', label: 'Mạng tập trung, có sốc', config: { resaleMode: 'market', topology: 'hub', shockSeverity: 0.65, repaymentRatio: 1.3 } },
  { id: 'low_debt_shock', label: 'Nợ phải trả 1,10 lần, có sốc', config: { resaleMode: 'market', topology: 'distributed', shockSeverity: 0.65, repaymentRatio: 1.1 } },
  { id: 'high_debt_shock', label: 'Nợ phải trả 1,50 lần, có sốc', config: { resaleMode: 'market', topology: 'distributed', shockSeverity: 0.65, repaymentRatio: 1.5 } },
]);

export const COMPARISONS = Object.freeze([
  { id: 'liquidity_shock', treatment: 'market_shock', reference: 'market_no_shock' },
  { id: 'fixed_recovery_benchmark', treatment: 'fixed_shock', reference: 'market_shock' },
  { id: 'hub_network', treatment: 'hub_shock', reference: 'market_shock' },
  { id: 'lower_debt', treatment: 'low_debt_shock', reference: 'market_shock' },
  { id: 'higher_debt', treatment: 'high_debt_shock', reference: 'market_shock' },
]);

export const OUTCOMES = Object.freeze([
  'developerCount', 'fundedLoans', 'openLoans', 'maturedLoans', 'repaidLoans',
  'defaultedLoans', 'inabilityDefaults', 'strategicDefaults', 'fundingRate',
  'completionRate', 'defaultRate', 'investorCash', 'investorRealizedProfit',
  'soldAssets', 'unsoldAssets', 'averageSalePrice', 'meanRecoveryRatio',
  'capitalGini', 'topInvestorShare',
]);

/** Descriptive sample statistics, with an approximate normal 95% interval. */
export function summarizeNumbers(values) {
  const sample = values.filter(value => typeof value === 'number' && Number.isFinite(value));
  const n = sample.length;
  if (!n) return { n: 0, mean: null, stddev: null, stderr: null, ci95Low: null, ci95High: null, min: null, max: null };
  const mean = sample.reduce((sum, value) => sum + value, 0) / n;
  const stddev = n > 1 ? Math.sqrt(sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)) : null;
  const stderr = stddev === null ? null : stddev / Math.sqrt(n);
  return {
    n, mean, stddev, stderr,
    ci95Low: stderr === null ? null : mean - 1.96 * stderr,
    ci95High: stderr === null ? null : mean + 1.96 * stderr,
    min: Math.min(...sample), max: Math.max(...sample),
  };
}

export function summarizeRuns(runs, outcomes = OUTCOMES) {
  const ids = [...new Set(runs.map(run => run.scenario))];
  return ids.flatMap(scenario => outcomes.map(metric => ({
    scenario, metric,
    ...summarizeNumbers(runs.filter(run => run.scenario === scenario).map(run => run.metrics[metric])),
  })));
}

/** Differences are treatment minus reference for the SAME seed. */
export function pairedEffect(runs, treatment, reference, metric) {
  const bySeed = scenario => {
    const map = new Map();
    for (const run of runs.filter(item => item.scenario === scenario)) {
      if (map.has(run.seed)) throw new Error(`Duplicate seed ${run.seed} in scenario ${scenario}`);
      map.set(run.seed, run.metrics[metric]);
    }
    return map;
  };
  const treatmentValues = bySeed(treatment);
  const referenceValues = bySeed(reference);
  const differences = [];
  for (const [seed, value] of treatmentValues) {
    const baseline = referenceValues.get(seed);
    if (Number.isFinite(value) && Number.isFinite(baseline)) differences.push(value - baseline);
  }
  return { treatment, reference, metric, ...summarizeNumbers(differences) };
}

export function pairedEffects(runs, outcomes = OUTCOMES, comparisons = COMPARISONS) {
  return comparisons.flatMap(comparison => outcomes.map(metric => ({
    comparison: comparison.id,
    ...pairedEffect(runs, comparison.treatment, comparison.reference, metric),
  })));
}

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows, columns) {
  return `${[columns.map(csvCell).join(','), ...rows.map(row => columns.map(column => csvCell(row[column])).join(','))].join('\r\n')}\r\n`;
}

export async function runBatch({ seeds = 30, startSeed = 42, out = 'results', months = 120, onProgress } = {}) {
  if (!Number.isInteger(seeds) || seeds < 1 || seeds > 500) throw new Error('seeds must be an integer from 1 to 500');
  if (!Number.isSafeInteger(startSeed) || startSeed < 0 || startSeed + seeds - 1 > 0xffffffff) throw new Error('startSeed and final seed must fit unsigned 32 bits');
  if (!Number.isInteger(months) || months < 1 || months > 600) throw new Error('months must be an integer from 1 to 600');
  const outputDir = path.resolve(out);
  const runs = [];
  const trajectories = [];
  const resolvedScenarios = {};
  for (let offset = 0; offset < seeds; offset += 1) {
    const seed = startSeed + offset;
    for (const scenario of SCENARIOS) {
      const config = { months, shockMonth: 60, shockDuration: 18, ...scenario.config, seed };
      const result = new CreativeCreditModel(config).run();
      if (offset === 0) resolvedScenarios[scenario.id] = result.config;
      const metrics = Object.fromEntries(OUTCOMES.map(metric => [metric, result.metrics[metric]]));
      runs.push({ scenario: scenario.id, seed, metrics });
      // One representative path per scenario is for visual explanation only;
      // statistical statements must use the independent-seed summaries.
      if (offset === 0) {
        for (const point of result.history) trajectories.push({ scenario: scenario.id, seed, ...point });
      }
      onProgress?.({ scenario: scenario.id, seed, completed: runs.length, total: seeds * SCENARIOS.length });
    }
  }
  const summary = summarizeRuns(runs);
  const effects = pairedEffects(runs);
  const design = {
    method: 'Interacting agent-based model; paired exogenous seeds across scenarios',
    seeds, startSeed, months, scenarios: SCENARIOS, resolvedScenarios, comparisons: COMPARISONS,
    confidenceInterval: 'Mean ± 1.96 × sample standard error; approximate normal 95% interval, not a calibrated real-world forecast. For paired effects, the standard error uses within-seed differences.',
    direction: 'Every effect equals treatment minus reference. No direction is imposed by the experiment runner.',
    censoring: 'Final defaultRate uses only matured loans; open loans are right-censored, not repaid or defaulted.',
    benchmark: 'Fixed recovery includes explicitly recorded outside-market-maker cash; it is a counterfactual benchmark, not a cash-conserving closed-market policy.',
    trajectory: `trajectory.csv contains only seed ${startSeed} per scenario; not a confidence interval.`,
    units: 'Cash/prices are arbitrary simulation units; rates, shares and Gini are fractions.',
  };
  const raw = runs.map(run => ({ scenario: run.scenario, seed: run.seed, ...run.metrics }));
  const stats = ['n', 'mean', 'stddev', 'stderr', 'ci95Low', 'ci95High', 'min', 'max'];
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDir, 'results.json'), JSON.stringify({ design, runs, summary, effects }, null, 2), 'utf8'),
    writeFile(path.join(outputDir, 'raw.csv'), toCsv(raw, ['scenario', 'seed', ...OUTCOMES]), 'utf8'),
    writeFile(path.join(outputDir, 'summary.csv'), toCsv(summary, ['scenario', 'metric', ...stats]), 'utf8'),
    writeFile(path.join(outputDir, 'paired-effects.csv'), toCsv(effects, ['comparison', 'treatment', 'reference', 'metric', ...stats]), 'utf8'),
    writeFile(path.join(outputDir, 'trajectory.csv'), toCsv(trajectories, ['scenario', 'seed', 'month', ...OUTCOMES]), 'utf8'),
  ]);
  return { outputDir, design, runs, summary, effects };
}

export function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    const key = { '--seeds': 'seeds', '--start-seed': 'startSeed', '--out': 'out', '--months': 'months' }[arg];
    if (!key) throw new Error(`Unknown argument: ${arg}`);
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    options[key] = key === 'out' ? value : Number(value);
  }
  return options;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node experiments/batch.mjs [--seeds 30] [--start-seed 42] [--months 120] [--out results]');
    } else {
      const result = await runBatch(options);
      console.log(`Completed ${result.runs.length} runs (${result.design.seeds} paired seeds × ${SCENARIOS.length} scenarios).`);
      console.log(`Saved results.json, raw.csv, summary.csv, paired-effects.csv and trajectory.csv to ${result.outputDir}`);
      const selected = new Set(['fundingRate', 'defaultRate', 'investorRealizedProfit', 'averageSalePrice']);
      for (const row of result.effects.filter(row => selected.has(row.metric))) {
        const interval = row.ci95Low === null ? 'interval unavailable' : `[${row.ci95Low.toFixed(4)}, ${row.ci95High.toFixed(4)}]`;
        console.log(`${row.comparison} | ${row.metric}: ${row.mean?.toFixed(4)}; approx. 95% CI ${interval}; n=${row.n}`);
      }
    }
  } catch (error) {
    console.error(`Experiment failed: ${error.message}`);
    process.exitCode = 1;
  }
}
