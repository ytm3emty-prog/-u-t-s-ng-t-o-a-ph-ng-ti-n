import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  SCENARIOS, summarizeNumbers, summarizeRuns, pairedEffect,
  toCsv, parseArgs, runBatch,
} from '../experiments/batch.mjs';

test('sample uncertainty uses sample variance and finite observations', () => {
  const stats = summarizeNumbers([1, 2, 3, NaN, undefined, null]);
  assert.equal(stats.n, 3);
  assert.equal(stats.mean, 2);
  assert.equal(stats.stddev, 1);
  assert.ok(Math.abs(stats.stderr - 1 / Math.sqrt(3)) < 1e-12);
  assert.ok(Math.abs(stats.ci95Low - (2 - 1.96 / Math.sqrt(3))) < 1e-12);
});

test('zero and one sample do not imply known zero uncertainty', () => {
  assert.equal(summarizeNumbers([]).mean, null);
  assert.equal(summarizeNumbers([7]).mean, 7);
  assert.equal(summarizeNumbers([7]).stderr, null);
  assert.equal(summarizeNumbers([7]).ci95Low, null);
});

test('paired effects match by seed, not input order or unpaired means', () => {
  const runs = [
    { scenario: 'a', seed: 2, metrics: { value: 15 } },
    { scenario: 'b', seed: 1, metrics: { value: 3 } },
    { scenario: 'a', seed: 1, metrics: { value: 10 } },
    { scenario: 'b', seed: 2, metrics: { value: 8 } },
    { scenario: 'a', seed: 3, metrics: { value: 999 } },
  ];
  const effect = pairedEffect(runs, 'a', 'b', 'value');
  assert.equal(effect.n, 2);
  assert.equal(effect.mean, 7);
  assert.equal(effect.stddev, 0);
  assert.equal(effect.ci95High, 7);
  assert.throws(() => pairedEffect([...runs, runs[0]], 'a', 'b', 'value'), /Duplicate seed/);
  assert.equal(summarizeRuns(runs, ['value']).length, 2);
});

test('CSV quotes commas, double quotes and line breaks', () => {
  assert.equal(toCsv([{ a: 'x,y', b: 'a"b' }, { a: 'x\ny', b: null }], ['a', 'b']), 'a,b\r\n"x,y","a""b"\r\n"x\ny",\r\n');
});

test('CLI parses supported options and rejects ambiguous input', () => {
  assert.deepEqual(parseArgs(['--seeds', '5', '--out', 'results/test', '--start-seed', '9']), { seeds: 5, out: 'results/test', startSeed: 9 });
  assert.throws(() => parseArgs(['--out']), /Missing value/);
  assert.throws(() => parseArgs(['--unknown', '2']), /Unknown argument/);
});

test('batch writes six matched scenarios and actual model metrics', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'creatorvault-abm-test-'));
  try {
    const result = await runBatch({ seeds: 2, startSeed: 10, months: 40, out });
    assert.equal(result.runs.length, 2 * SCENARIOS.length);
    for (const scenario of SCENARIOS) {
      assert.deepEqual(result.runs.filter(run => run.scenario === scenario.id).map(run => run.seed), [10, 11]);
    }
    assert.ok(result.runs.every(run => Number.isFinite(run.metrics.fundedLoans)));
    const saved = JSON.parse(await readFile(path.join(out, 'results.json'), 'utf8'));
    assert.equal(saved.design.seeds, 2);
    assert.equal(saved.runs.length, 12);
    assert.match(await readFile(path.join(out, 'raw.csv'), 'utf8'), /scenario,seed/);
    assert.match(await readFile(path.join(out, 'paired-effects.csv'), 'utf8'), /treatment,reference/);
    assert.match(await readFile(path.join(out, 'trajectory.csv'), 'utf8'), /market_shock/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('batch rejects invalid run counts before creating output', async () => {
  await assert.rejects(runBatch({ seeds: 0 }), /seeds must/);
  await assert.rejects(runBatch({ seeds: 501 }), /seeds must/);
  await assert.rejects(runBatch({ startSeed: -1 }), /startSeed/);
});
