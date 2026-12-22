import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { base, implementation, regression } from '../src/c1-investigator.ts';
import { git } from '../src/c1-verifier.ts';
import { digest } from '../src/workflow.ts';

const slot = `ORD-001-${base}-appcontainer`;
const candidate = '29d32dc17e4cfe354d7bede894df1fa51feaa2ff';
const bundle = resolve('.proofshift-c1', slot, 'ORD-001-29d32dc.bundle');
const options = { skip: !existsSync(bundle) && 'requires the private C1 candidate fixture' };
function fixture(t: TestContext) {
  const cwd = mkdtempSync(resolve('.proofshift-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = resolve(cwd, '.proofshift-c1');
  mkdirSync(root);
  copyFileSync('.proofshift-c1/orders.bundle', resolve(root, 'orders.bundle'));
  git(cwd, 'clone', '--no-checkout', bundle, 'fixture');
  const repo = resolve(cwd, 'fixture');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), candidate);
  assert.equal(git(repo, 'rev-parse', 'HEAD^'), base);
  const frozen = git(repo, 'show', `${candidate}:${regression}`);
  const expression = git(repo, 'show', `${candidate}:${implementation}`).match(/^ +: ([^;]+);$/m)![1];
  writeFileSync(resolve(cwd, 'test'), frozen);
  writeFileSync(resolve(cwd, 'repair'), expression);
  const state = resolve(root, 'c1d');
  const text = (file: string) => readFileSync(resolve(cwd, file), 'utf8');
  const json = (file: string) => JSON.parse(text(resolve(state, file)));
  function run(mode: string, expected: number) {
    // verify-real runs two complete check sets, including four compiler invocations.
    const timeout = mode === 'verify-real' ? 180000 : 60000;
    const child = spawnSync(process.execPath, [resolve('test/c1-interrupt.ts'), mode], { cwd, encoding: 'utf8', timeout });
    if ((child.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') assert.fail(`C1d recovery stage ${mode} timed out after ${timeout} ms`);
    assert.ifError(child.error);
    if (mode === 'repair' || mode === 'publish') {
      assert.notEqual(child.status, 0);
      assert.ok(existsSync(resolve(cwd, 'killed')), child.stderr || child.stdout);
      assert.equal(text('killed'), mode === 'repair' ? 'checkpoint.json' : 'evidence.json');
    } else if (child.status !== expected) {
      const checks = existsSync(resolve(state, 'evidence.json')) ? json('evidence.json').checks : [];
      assert.fail(`${child.stderr || child.stdout} ${JSON.stringify(checks.slice(-2))}`);
    }
    return child.stdout;
  }
  return { run, text, json, state, frozen };
}

test('hard stop after repair resumes the same candidate without a second worker or publication', options, t => {
  const { run, text, json, state, frozen } = fixture(t);
  run('repair', 1);
  const checkpoint = json('checkpoint.json').checkpoint;
  assert.deepEqual(checkpoint.completedNodeIds, ['triage', 'repair']);
  assert.deepEqual(checkpoint.nextNodeIds, ['verify']);
  assert.equal(text('calls'), 'trial\ntest\nrepair\n');
  const saved = json('run.json').run;
  const repo = resolve(state, 'sample');
  const head = git(repo, 'rev-parse', 'refs/proofshift/candidate');
  assert.equal(head, saved.candidate.head);
  assert.equal(git(repo, 'rev-parse', `${head}^`), base);
  assert.equal(git(repo, 'show', `${head}:${regression}`), frozen);
  run('verify-real', 0);
  const report = json('evidence.json');
  assert.equal(report.runId, saved.runId);
  assert.equal(report.brief.key, saved.brief.key);
  assert.equal(report.head, head);
  assert.equal(report.tree, saved.candidate.tree);
  assert.deepEqual(report.sessions, saved.sessions);
  assert.deepEqual(report.checks.slice(-2).map((c: { results: { exit: number }[] }) => c.results.map(r => r.exit)),
    [[1, 0, 0, 0], [0, 0, 0, 0]]);
  assert.equal(git(repo, 'rev-list', '--all', '--count', `^${base}`), '1');
  assert.equal(report.disposition, 'local_pass_pending_sonar');
  assert.equal(report.recovery, true);
  assert.equal(report.attempts, 1);
  assert.equal(report.test.sha256, digest(frozen));
  assert.equal(text('probes'), 'LPLP');
  run('resume', 0);
  assert.equal(text('calls'), 'trial\ntest\nrepair\n');
  assert.equal(text('published'), 'P');
});

for (const [mode, reason] of [['deny', 'confinement_not_established'], ['compatibility', 'compatibility_failed']]) {
  test(`restart fails closed: ${reason}`, options, t => {
    const { run, text, json } = fixture(t);
    run('repair', 1);
    run(mode, 1);
    const report = json('evidence.json');
    assert.equal(report.disposition, 'quarantined');
    assert.equal(report.reason, reason);
    assert.equal(report.attempts, 1);
    assert.equal(text('calls'), 'trial\ntest\nrepair\n');
    assert.equal(text('probes'), 'LPLP');
    if (mode === 'compatibility') assert.equal(report.checks.at(-1).results[1].passed, false);
  });
}

test('mutated candidate ref cannot be reused or recreated', options, t => {
  const { state, run, text, json } = fixture(t);
  run('repair', 1);
  git(resolve(state, 'sample'), 'update-ref', 'refs/proofshift/candidate', base);
  run('resume', 1);
  assert.equal(json('evidence.json').reason, 'candidate_identity_mismatch');
  assert.equal(text('probes'), 'LP');
  assert.equal(text('calls'), 'trial\ntest\nrepair\n');
});

test('changed manifest, missing frozen bytes and unsafe replay are rejected', options, t => {
  const { state, run, text, json } = fixture(t);
  run('repair', 1);
  const original = json('run.json');
  writeFileSync(resolve(state, 'run.json'), JSON.stringify({ ...original, run: { ...original.run, attempts: 0 } }));
  assert.equal(JSON.parse(run('resume', 1)).reason, 'manifest_checksum_mismatch');
  writeFileSync(resolve(state, 'run.json'), JSON.stringify(original));
  rmSync(resolve(state, 'frozen.txt'), { force: true });
  run('resume', 1);
  assert.equal(json('evidence.json').reason, 'missing_frozen_test');
  assert.equal(text('calls'), 'trial\ntest\nrepair\n');
});

test('two total failed repairs retain both suite failure receipts', options, t => {
  const { run, text, json } = fixture(t);
  run('exhaust', 1);
  run('resume', 1);
  const report = json('evidence.json');
  assert.equal(report.reason, 'two_attempts_exhausted');
  assert.equal(report.attempts, 2);
  assert.equal(report.cost, null);
  assert.equal(report.policy.maxAdditionalSpendUsd, 0);
  assert.equal(report.policy.billingVerified, false);
  assert.equal(report.checks[1].results[1].passed, false);
  assert.equal(report.checks[2].results[1].passed, false);
  assert.equal(text('calls'), 'trial\ntest\nrepair\nrepair\n');
  assert.equal(text('published'), 'P');
});

test('a stop after the JSON rename fills only missing Markdown receipts', options, t => {
  const { run, text, state } = fixture(t);
  run('publish', 1);
  const original = text(resolve(state, 'evidence.json'));
  run('resume', 0);
  assert.equal(text(resolve(state, 'evidence.json')), original);
  assert.equal(text('published'), 'P');
  assert.ok(existsSync(resolve(state, 'proof-card.md')) && existsSync(resolve(state, 'morning.md')));
});
