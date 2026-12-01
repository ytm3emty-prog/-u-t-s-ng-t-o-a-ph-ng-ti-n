import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { CreativeCreditModel } from '../src/model.mjs';
import {
  EXTENSION_DESIGN, EXTENSION_SCENARIOS, EXTENSION_COMPARISONS,
  EXTENSION_OUTCOMES, parseExtensionArgs, runExtensionBatch, validateExtensionObservation,
} from '../experiments/extensions.mjs';

test('extension design compares policies within matched capital levels and one common horizon', () => {
  assert.equal(EXTENSION_DESIGN.months, EXTENSION_DESIGN.originationEndMonth + EXTENSION_DESIGN.termMonths + EXTENSION_DESIGN.maxExtensionMonths);
  assert.equal(EXTENSION_SCENARIOS.length, 6);
  assert.equal(new Set(EXTENSION_SCENARIOS.map(scenario => scenario.id)).size, 6);
  assert.equal(EXTENSION_COMPARISONS.length, 4);
  for (const comparison of EXTENSION_COMPARISONS) {
    const treatment = EXTENSION_SCENARIOS.find(scenario => scenario.id === comparison.treatment);
    const reference = EXTENSION_SCENARIOS.find(scenario => scenario.id === comparison.reference);
    assert.equal(treatment.config.investorCapital, reference.config.investorCapital);
    assert.equal(reference.config.extensionPolicy, 'none');
    assert.equal(treatment.config.extensionPolicy, 'conditional');
  }
});

test('extension CLI supports seed/output options without allowing an accidentally censored horizon', () => {
  assert.deepEqual(parseExtensionArgs(['--seeds', '2', '--start-seed', '10', '--out', 'results/extensions-test']), { seeds: 2, startSeed: 10, out: 'results/extensions-test' });
  assert.deepEqual(parseExtensionArgs(['--help']), { help: true });
  assert.throws(() => parseExtensionArgs(['--months', '120']), /Unknown argument/);
  assert.throws(() => parseExtensionArgs(['--out']), /Missing value/);
  assert.throws(() => parseExtensionArgs(['--seeds', '2', '--seeds', '3']), /Duplicate argument/);
});

test('extension runner rejects invalid options before any model/output work', async () => {
  await assert.rejects(runExtensionBatch({ seeds: 0 }), /seeds must/);
  await assert.rejects(runExtensionBatch({ seeds: 501 }), /seeds must/);
  await assert.rejects(runExtensionBatch({ startSeed: -1 }), /startSeed/);
  await assert.rejects(runExtensionBatch({ seeds: 2, startSeed: 0xffffffff }), /startSeed/);
  await assert.rejects(runExtensionBatch({ out: '' }), /out must/);
});

test('observation validator rejects unresolved loans, late cohorts and cash mismatches', () => {
  const fixture = () => ({
    done: true, month: 162,
    metrics: Object.fromEntries(EXTENSION_OUTCOMES.map(key => [key, 0])),
    loans: [], developers: [], accounting: { balanced: true, residualCents: 0 },
  });
  assert.doesNotThrow(() => validateExtensionObservation(fixture()));
  const open = fixture(); open.metrics.openLoans = 1;
  assert.throws(() => validateExtensionObservation(open), /Unsettled loans/);
  const pending = fixture(); pending.metrics.pendingExtensionLoans = 1;
  assert.throws(() => validateExtensionObservation(pending), /Unsettled loans/);
  const active = fixture(); active.loans.push({ status: 'ACTIVE', fundedMonth: 100 });
  assert.throws(() => validateExtensionObservation(active), /Unsettled loans/);
  const late = fixture(); late.developers.push({ cohortMonth: 126 });
  assert.throws(() => validateExtensionObservation(late), /cutoff/);
  const broken = fixture(); broken.accounting.residualCents = 1;
  assert.throws(() => validateExtensionObservation(broken), /Cash accounting/);
  const missing = fixture(); delete missing.metrics.completedProjects;
  assert.throws(() => validateExtensionObservation(missing), /Missing or invalid core metric/);
});

test('extension batch writes matched full-life observations with paired uncertainty and reproducible metrics', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'creatorvault-extension-test-'));
  try {
    const progress = [];
    const result = await runExtensionBatch({ seeds: 2, startSeed: 42, out, onProgress: point => progress.push(point) });
    assert.equal(result.runs.length, 12);
    assert.equal(progress.at(-1).completed, 12);
    assert.equal(result.design.months, 162);
    assert.equal(result.design.originationEndMonth, 120);
    assert.equal(result.design.runOffMonths, 42);
    assert.equal(result.summary.length, EXTENSION_SCENARIOS.length * EXTENSION_OUTCOMES.length);
    assert.equal(result.effects.length, EXTENSION_COMPARISONS.length * EXTENSION_OUTCOMES.length);
    for (const scenario of EXTENSION_SCENARIOS) {
      assert.deepEqual(result.runs.filter(run => run.scenario === scenario.id).map(run => run.seed), [42, 43]);
      assert.equal(result.design.resolvedScenarios[scenario.id].repaymentRatio, 1.3);
    }
    for (const run of result.runs) {
      assert.equal(run.metrics.openLoans, 0);
      assert.equal(run.metrics.pendingExtensionLoans, 0);
      assert.equal(run.metrics.extendedLoans, run.metrics.extendedRepaidLoans + run.metrics.extendedDefaultedLoans);
      assert.equal(run.diagnostics.allLoansSettled, true);
      assert.equal(run.diagnostics.accountingResidualCents, 0);
      assert.equal(run.diagnostics.developerCount, 200);
      assert.ok(EXTENSION_OUTCOMES.every(key => Number.isFinite(run.metrics[key])));
    }
    assert.ok(result.effects.every(effect => effect.n === 2));
    const baseline = new CreativeCreditModel(result.design.resolvedScenarios.capital700_none).run();
    assert.deepEqual(result.runs[0].metrics, Object.fromEntries(EXTENSION_OUTCOMES.map(key => [key, baseline.metrics[key]])));
    const saved = JSON.parse(await readFile(path.join(out, 'results.json'), 'utf8'));
    assert.equal(saved.runs.length, 12);
    assert.match(saved.design.completion, /NOT the causal/);
    assert.match(await readFile(path.join(out, 'raw.csv'), 'utf8'), /accountingResidualCents,allLoansSettled/);
    assert.match(await readFile(path.join(out, 'summary.csv'), 'utf8'), /completedPer100Capital/);
    assert.match(await readFile(path.join(out, 'paired-effects.csv'), 'utf8'), /capital300_extension6_vs_none/);
    assert.match(await readFile(path.join(out, 'trajectory.csv'), 'utf8'), /capital700_extension3/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
