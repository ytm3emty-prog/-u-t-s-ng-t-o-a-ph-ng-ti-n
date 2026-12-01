import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { CreativeCreditModel } from '../src/model.mjs';
import {
  GAME_DESIGN, GAME_SCENARIOS, GAME_COMPARISONS, GAME_OUTCOMES,
  parseGameArgs, runGameBatch, validateGameObservation,
} from '../experiments/game-theory.mjs';

test('game-theory scenarios change only settlement policy and use a complete common horizon', () => {
  assert.equal(GAME_DESIGN.months, GAME_DESIGN.originationEndMonth + GAME_DESIGN.termMonths + GAME_DESIGN.extensionMonths);
  assert.equal(GAME_DESIGN.investors, 20);
  assert.equal(GAME_DESIGN.investorCapital, 280);
  assert.equal(GAME_SCENARIOS.length, 4);
  assert.equal(GAME_COMPARISONS.length, 3);
  assert.equal(new Set(GAME_SCENARIOS.map(scenario => scenario.id)).size, 4);
  assert.deepEqual(GAME_SCENARIOS.map(scenario => scenario.config.restructuringDiscount), [0.2, 0.1, 0.2, 0.3]);
  for (const scenario of GAME_SCENARIOS) assert.deepEqual(Object.keys(scenario.config).sort(), ['restructuringDiscount', 'settlementMode']);
  for (const comparison of GAME_COMPARISONS) {
    assert.equal(comparison.reference, 'myopic');
    assert.equal(GAME_SCENARIOS.find(scenario => scenario.id === comparison.treatment).config.settlementMode, 'nash');
  }
});

test('game-theory CLI supports seeds and output while refusing custom censored horizons', () => {
  assert.deepEqual(parseGameArgs(['--seeds', '2', '--start-seed', '7', '--out', 'results/test-game']), { seeds: 2, startSeed: 7, out: 'results/test-game' });
  assert.deepEqual(parseGameArgs(['--help']), { help: true });
  assert.throws(() => parseGameArgs(['--months', '120']), /Unknown argument/);
  assert.throws(() => parseGameArgs(['--out']), /Missing value/);
  assert.throws(() => parseGameArgs(['--seeds', '--out', 'x']), /Missing value/);
  assert.throws(() => parseGameArgs(['--seeds', '2', '--seeds', '3']), /Duplicate argument/);
});

test('game-theory runner rejects malformed options before writing', async () => {
  for (const seeds of [0, 501, 1.5, NaN]) await assert.rejects(runGameBatch({ seeds }), /seeds must/);
  for (const startSeed of [-1, 1.5, NaN]) await assert.rejects(runGameBatch({ startSeed }), /startSeed/);
  await assert.rejects(runGameBatch({ seeds: 2, startSeed: 0xffffffff }), /startSeed/);
  for (const out of ['', ' ', null]) await assert.rejects(runGameBatch({ out }), /out must/);
});

test('observation validation rejects censoring, wrong common configuration and late origination', () => {
  const fixture = () => ({
    config: { ...GAME_DESIGN, ...GAME_SCENARIOS[0].config },
    done: true, month: 162,
    metrics: { ...Object.fromEntries(GAME_OUTCOMES.map(key => [key, 0])), pendingExtensionLoans: 0 },
    loans: [], developers: [], accounting: { balanced: true, residualCents: 0 },
  });
  assert.doesNotThrow(() => validateGameObservation(fixture(), 'myopic'));
  const short = fixture(); short.month = 120;
  assert.throws(() => validateGameObservation(short), /Incomplete observation/);
  const wrongConfig = fixture(); wrongConfig.config.investors = 8;
  assert.throws(() => validateGameObservation(wrongConfig), /Common configuration/);
  const wrongPolicy = fixture(); wrongPolicy.config.restructuringDiscount = 0.3;
  assert.throws(() => validateGameObservation(wrongPolicy, 'myopic'), /Scenario configuration/);
  const open = fixture(); open.metrics.openLoans = 1;
  assert.throws(() => validateGameObservation(open), /Unsettled loans/);
  const active = fixture(); active.loans.push({ status: 'ACTIVE', fundedMonth: 100 });
  assert.throws(() => validateGameObservation(active), /Unsettled loans/);
  const pending = fixture(); pending.metrics.pendingExtensionLoans = 1;
  assert.throws(() => validateGameObservation(pending), /Unsettled loans/);
  const late = fixture(); late.developers.push({ cohortMonth: 126 });
  assert.throws(() => validateGameObservation(late), /cutoff/);
  const lateLoan = fixture(); lateLoan.loans.push({ fundedMonth: 121 });
  assert.throws(() => validateGameObservation(lateLoan), /cutoff/);
  const broken = fixture(); broken.accounting.residualCents = 1;
  assert.throws(() => validateGameObservation(broken), /Cash accounting/);
  const missing = fixture(); delete missing.metrics.contractConcessions;
  assert.throws(() => validateGameObservation(missing), /Missing or invalid core metric/);
});

test('observation validation certifies every actual local game and preserves original debt', () => {
  const source = new CreativeCreditModel({ ...GAME_DESIGN, ...GAME_SCENARIOS[2].config, seed: 42 }).run();
  assert.doesNotThrow(() => validateGameObservation(source, 'nash20', 42));
  const badRegret = structuredClone(source);
  badRegret.loans[0].gameTheory.selected.maxDeviationGainCents = 1;
  assert.throws(() => validateGameObservation(badRegret, 'nash20', 42), /Uncertified local equilibrium/);
  const badResponse = structuredClone(source);
  badResponse.loans[0].gameTheory.selected.maxResponseRegretCents = 1;
  assert.throws(() => validateGameObservation(badResponse, 'nash20', 42), /Uncertified local equilibrium/);
  const notSPE = structuredClone(source);
  notSPE.loans[0].gameTheory.selected.isSubgamePerfect = false;
  assert.throws(() => validateGameObservation(notSPE, 'nash20', 42), /Uncertified local equilibrium/);
  const missing = structuredClone(source);
  missing.loans[0].gameTheory = null;
  assert.throws(() => validateGameObservation(missing, 'nash20', 42), /decision count/);
  const debt = structuredClone(source);
  debt.loans[0].debt = 1;
  assert.throws(() => validateGameObservation(debt, 'nash20', 42), /Original promised debt changed/);
  assert.throws(() => validateGameObservation(source, 'nash20', 43), /Seed mismatch/);
});

test('one-seed batch writes four matched full-life scenarios and three comparison families', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'creatorvault-game-test-'));
  try {
    const progress = [];
    const result = await runGameBatch({ seeds: 1, startSeed: 42, out, onProgress: point => progress.push(point) });
    assert.equal(result.runs.length, 4);
    assert.equal(progress.at(-1).completed, 4);
    assert.equal(result.design.months, 162);
    assert.equal(result.design.runOffMonths, 42);
    assert.equal(result.summary.length, 4 * GAME_OUTCOMES.length);
    assert.equal(result.effects.length, 3 * GAME_OUTCOMES.length);
    assert.ok(result.effects.every(row => row.n === 1 && row.stderr === null && row.ci95Low === null));
    assert.match(result.design.equilibrium, /not a global Nash equilibrium/);
    assert.match(result.design.information, /not cash/);
    assert.match(result.design.policy, /not an annual interest rate/);
    for (const scenario of GAME_SCENARIOS) {
      const run = result.runs.find(item => item.scenario === scenario.id);
      assert.equal(run.seed, 42);
      assert.equal(run.metrics.openLoans, 0);
      assert.equal(run.diagnostics.developerCount, 200);
      assert.equal(run.diagnostics.accountingResidualCents, 0);
      assert.equal(run.diagnostics.allLoansSettled, true);
      assert.equal(run.diagnostics.gamesChecked, run.metrics.gameTheoryDecisions);
      assert.equal(run.diagnostics.selectedSPECount, run.diagnostics.gamesChecked);
      assert.equal(run.diagnostics.maximumResponseRegretCents, 0);
    }
    assert.equal(new Set(result.runs.map(run => run.diagnostics.initialInvestorCapital)).size, 1);
    const baseline = new CreativeCreditModel(result.design.resolvedScenarios.myopic).run();
    assert.deepEqual(result.runs[0].metrics, Object.fromEntries(GAME_OUTCOMES.map(key => [key, baseline.metrics[key]])));
    const saved = JSON.parse(await readFile(path.join(out, 'results.json'), 'utf8'));
    assert.deepEqual(saved.runs, result.runs);
    assert.match(await readFile(path.join(out, 'raw.csv'), 'utf8'), /gamesChecked,selectedSPECount,maximumResponseRegretCents/);
    assert.match(await readFile(path.join(out, 'summary.csv'), 'utf8'), /restructuredRepaidLoans/);
    assert.match(await readFile(path.join(out, 'paired-effects.csv'), 'utf8'), /nash30_vs_myopic/);
    const trajectory = await readFile(path.join(out, 'trajectory.csv'), 'utf8');
    assert.equal(trajectory.trim().split('\r\n').length, 1 + 4 * 163);
    assert.ok(trajectory.trim().split('\r\n').slice(1).every(line => line.split(',')[1] === '42'));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('multiple-seed batches preserve paired sample counts and treatment-minus-reference arithmetic', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'creatorvault-game-paired-test-'));
  try {
    const result = await runGameBatch({ seeds: 2, startSeed: 7, out });
    for (const scenario of GAME_SCENARIOS) assert.deepEqual(result.runs.filter(run => run.scenario === scenario.id).map(run => run.seed), [7, 8]);
    assert.ok(result.effects.every(row => row.n === 2));
    const effect = result.effects.find(row => row.comparison === 'nash20_vs_myopic' && row.metric === 'repaidLoans');
    const differences = [7, 8].map(seed => result.runs.find(run => run.scenario === 'nash20' && run.seed === seed).metrics.repaidLoans
      - result.runs.find(run => run.scenario === 'myopic' && run.seed === seed).metrics.repaidLoans);
    assert.equal(effect.mean, (differences[0] + differences[1]) / 2);
    assert.ok(Number.isFinite(effect.stderr));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
