import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { git } from '../src/c1-verifier.ts';
import { digest } from '../src/workflow.ts';

function history(t: TestContext, extra = false) {
  const cwd = mkdtempSync(resolve('.proofshift-test-'));
  const owner = lstatSync(cwd, { bigint: true });
  t.after(() => {
    const root = lstatSync(cwd, { bigint: true });
    assert.ok(root.isDirectory() && root.dev === owner.dev && root.ino === owner.ino);
    function walk(dir: string, visit: (path: string, mode: number) => void) {
      for (const entry of readdirSync(dir)) {
        const path = resolve(dir, entry);
        const info = lstatSync(path);
        if (info.isSymbolicLink()) {
          assert.equal(path, state); // never descend through the junction fixture
          continue;
        }
        if (info.isDirectory()) walk(path, visit);
        else {
          assert.ok(info.isFile() && info.nlink === 1, path);
          visit(path, info.mode & 0o777);
        }
      }
    }
    try {
      // Windows Git objects and the exclusive binding/frozen files can be read-only.
      walk(cwd, (path, mode) => {
        if (process.platform === 'win32' && !(mode & 0o200)) chmodSync(path, 0o600);
      });
      rmSync(cwd, { recursive: true, force: true });
    } catch (error) {
      if (existsSync(cwd)) walk(cwd, (path, mode) => console.error('remaining fixture', path, mode.toString(8)));
      throw error;
    }
  });
  const source = resolve(cwd, 'history');
  const operator = resolve(cwd, '.git/proofshift-ord');
  const runId = randomUUID();
  const state = resolve(operator, `run-${runId}`);
  for (const dir of [operator, resolve(cwd, '.proofshift-c1'), ...['src', 'fixtures', 'test', '.github/workflows'].map(d => resolve(source, d))]) {
    mkdirSync(dir, { recursive: true });
  }
  git(source, 'init', '-b', 'main');
  function commit() {
    git(source, 'add', '.');
    git(source, '-c', 'user.name=Synthetic', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
    return git(source, 'rev-parse', 'HEAD');
  }
  const ci = '.github/workflows/ci.yml';
  writeFileSync(resolve(source, ci), 'old');
  writeFileSync(resolve(source, 'src/orders.ts'), '  : page;');
  writeFileSync(resolve(source, 'test/orders.test.ts'), 'synthetic');
  writeFileSync(resolve(source, 'fixtures/issues.json'), JSON.stringify([{ id: 'ORD-001', controlledSample: true,
    source: 'Synthetic warehouse support',
    description: 'A picker receives the same order on consecutive batches. GET /orders?page=1&limit=3 then /orders?page=2&limit=3.',
    expected: '1001 through 1003, then 1004 through 1006, with no repeated IDs.', observed: 'Page two returns ORD-1003, ORD-1004 and ORD-1005.' }]));
  const trusted = commit();
  writeFileSync(resolve(cwd, 'synthetic-root'), trusted);
  writeFileSync(resolve(source, ci), 'reviewed');
  if (extra) writeFileSync(resolve(source, 'package.json'), '{}');
  const base = commit();
  const policy = { trusted, base, ciBlob: git(source, 'rev-parse', `HEAD:${ci}`), runId };
  git(source, 'bundle', 'create', resolve(operator, `${runId}.bundle`), 'main');
  const manifest = (value: unknown) => writeFileSync(resolve(operator, 'active.json'), JSON.stringify(value));
  manifest(policy);
  writeFileSync(resolve(cwd, 'test'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from '../src/orders.ts';
test('ORD-001', () => {
  const result = request('/orders?page=2&limit=3');
  assert.deepEqual(result.body.items!.map(item => item.id), ['ORD-1004', 'ORD-1005', 'ORD-1006']);
});`);
  writeFileSync(resolve(cwd, 'repair'), 'page * limit');
  const text = (name: string) => readFileSync(resolve(state, name), 'utf8');
  function run(mode: string, expected = 0) {
    const child = spawnSync(process.execPath, [resolve('test/c1-interrupt.ts'), mode, 'synthetic'], { cwd, encoding: 'utf8', timeout: 60000 });
    assert.ifError(child.error);
    if (mode.startsWith('independent_')) {
      assert.notEqual(child.status, 0);
      assert.equal(readFileSync(resolve(cwd, 'killed'), 'utf8'), `${mode}:checks_recorded`);
      assert.deepEqual(JSON.parse(text('checkpoint.json')).checkpoint.nextNodeIds, ['verify']);
      return;
    }
    if (mode === 'repair') {
      assert.notEqual(child.status, 0);
      assert.ok(existsSync(resolve(cwd, 'killed')), child.stderr || child.stdout);
      assert.deepEqual(JSON.parse(text('checkpoint.json')).checkpoint.nextNodeIds, ['verify']);
      return;
    }
    assert.equal(child.status, expected, child.stderr || child.stdout);
    return JSON.parse(child.stdout);
  }
  return { run, manifest, policy, text, state, cwd, operator };
}

test('fresh run restarts after repair; proof needs separate, matching operator pins', t => {
  const { run, policy, manifest, text, cwd, operator } = history(t);
  run('repair');
  const head = JSON.parse(text('run.json')).run.candidate.head;
  manifest({ ...policy, ciBlob: policy.trusted });
  assert.equal(run('resume', 1).reason, 'policy_mismatch');
  manifest(policy);
  assert.equal(run('resume').head, head);
  assert.equal(readFileSync(resolve(cwd, 'calls'), 'utf8'), 'trial\ntest\nrepair\n');
  assert.equal(readFileSync(resolve(cwd, 'probes'), 'utf8'), 'LPLP');
  run('proof', 1);
  const e = JSON.parse(text('evidence.json'));
  const pins = { runId: policy.runId, binding: digest(JSON.stringify(policy)), base: policy.base, head, tree: e.tree,
    test: e.test.sha256, evidence: digest(text('evidence.json')), run: digest(text('run.json')), checkpoint: digest(text('checkpoint.json')) };
  const pin = (value: unknown) => writeFileSync(resolve(operator, 'proof.json'), JSON.stringify(value));
  pin(pins);
  assert.equal(run('proof').disposition, 'local_pass_pending_sonar');
  pin({ ...pins, extra: true });
  run('proof', 1);
  pin(Object.fromEntries(Object.entries(pins).reverse()));
  assert.equal(run('proof').disposition, 'local_pass_pending_sonar');
  for (const bad of [{ runId: randomUUID() }, { head: policy.base }, { base: policy.trusted }, { evidence: digest('stale') }]) {
    pin({ ...pins, ...bad });
    run('proof', 1);
  }
});

for (const stage of ['independent_base', 'independent_head']) {
  test(`restart after ${stage} yields one provable decision`, t => {
    const { run, policy, text, cwd, operator } = history(t);
    run(stage);
    const original = JSON.parse(text('run.json')).run;
    const head = original.candidate.head;
    const result = run('resume');
    assert.equal(result.head, head);
    assert.equal(result.disposition, 'local_pass_pending_sonar');
    const e = JSON.parse(text('evidence.json'));
    assert.deepEqual(e.checks.slice(0, original.checks.length), original.checks);
    assert.equal(e.gate, 'not_run');
    writeFileSync(resolve(operator, 'proof.json'), JSON.stringify({ runId: policy.runId, binding: digest(JSON.stringify(policy)),
      base: policy.base, head, tree: e.tree, test: e.test.sha256, evidence: digest(text('evidence.json')),
      run: digest(text('run.json')), checkpoint: digest(text('checkpoint.json')) }));
    assert.equal(run('proof').disposition, 'local_pass_pending_sonar');
    if (stage === 'independent_head') assert.equal(run('publisher').intents, 2);
    assert.deepEqual(e.checks.map((c: {stage: string}) => c.stage), ['preflight', 'repair', 'independent_base', 'independent_head']);
    assert.equal(run('resume').head, head);
    for (const [name, expected] of Object.entries({ calls: 'trial\ntest\nrepair\n', probes: 'LPLPLP', commits: 'C', published: 'P', checks: 'RGRG' })) {
      assert.equal(readFileSync(resolve(cwd, name), 'utf8'), expected);
    }
  });
}

test('C3 survives process death after each accepted operation; watch requires fresh exact checks', t => {
  const { run, policy, text, cwd, operator } = history(t);
  run('repair');
  const { head } = run('resume');
  const before = text('evidence.json');
  const e = JSON.parse(before);
  writeFileSync(resolve(operator, 'proof.json'), JSON.stringify({ runId: policy.runId, binding: digest(JSON.stringify(policy)),
    base: policy.base, head, tree: e.tree, test: e.test.sha256, evidence: digest(before),
    run: digest(text('run.json')), checkpoint: digest(text('checkpoint.json')) }));
  for (const stage of ['branch', 'draft', 'watch']) {
    const child = spawnSync(process.execPath, [resolve('test/c1-interrupt.ts'), 'publisher', 'synthetic', 'c3', stage],
      { cwd, encoding: 'utf8', timeout: 180000 });
    assert.ifError(child.error);
    if (stage === 'watch') {
      assert.equal(child.status, 0, child.stderr);
      assert.equal(JSON.parse(child.stdout).sha, head);
    } else assert.notEqual(child.status, 0);
    assert.equal(readFileSync(resolve(cwd, 'sends'), 'utf8'), stage === 'branch' ? 'B' : 'BD', child.stderr);
    assert.equal(text('evidence.json'), before);
  }
});

test('tampered independent receipt cannot become green', t => {
  const { run, text, state } = history(t);
  run('independent_head');
  const saved = JSON.parse(text('run.json')).run;
  saved.checks.at(-1).results[1].hash = digest('substituted');
  writeFileSync(resolve(state, 'run.json'), JSON.stringify({ run: saved, checksum: digest(JSON.stringify(saved)) }));
  assert.equal(run('resume', 1).disposition, 'quarantined');
});

test('fresh recovery quarantines failed re-admission without another worker', t => {
  const { run, cwd } = history(t);
  run('repair');
  assert.equal(run('deny', 1).reason, 'confinement_not_established');
  assert.equal(readFileSync(resolve(cwd, 'calls'), 'utf8'), 'trial\ntest\nrepair\n');
});

test('redirected state fails closed on hosts supporting junctions', t => {
  const { run, state, cwd } = history(t);
  try { symlinkSync(resolve(cwd, 'history'), state, 'junction'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return t.skip('host denied junction creation');
    throw error;
  }
  assert.equal(run('resume', 1).reason, 'unsafe_directory');
});

test('missing authority and wrong workflow blob fail closed', t => {
  const { run, manifest, policy, operator, cwd } = history(t);
  rmSync(resolve(operator, 'active.json'));
  assert.equal(run('start', 1).reason, 'invalid_operator_manifest');
  manifest({ ...policy, ciBlob: policy.trusted });
  assert.equal(run('start', 1).disposition, 'quarantined');
  assert.equal(existsSync(resolve(cwd, 'calls')), false);
});

test('traversal and extra dependency changes cannot reach probes or workers', t => {
  const { run, manifest, policy, cwd } = history(t, true);
  manifest({ ...policy, extra: true });
  assert.equal(run('start', 1).reason, 'invalid_operator_manifest');
  manifest({ ...policy, runId: '../other' });
  assert.equal(run('start', 1).reason, 'invalid_operator_manifest');
  manifest(policy);
  assert.equal(run('start', 1).disposition, 'quarantined');
  for (const name of ['calls', 'probes']) assert.equal(existsSync(resolve(cwd, name)), false);
});
