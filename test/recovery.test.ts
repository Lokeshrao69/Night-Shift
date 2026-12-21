import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('one-shot CLI writes a report in an isolated workspace fixture', t => {
  const cwd = mkdtempSync('.proofshift-test-');
  t.after(() => rmSync(cwd, { recursive: true }));
  cpSync('fixtures', `${cwd}/fixtures`, { recursive: true });
  const child = spawnSync(process.execPath, [resolve('src/main.ts')], {
    cwd, timeout: 30000, encoding: 'utf8', env: { ...process.env, PROOFSHIFT_WATCH: '0' }
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), 'review_required');
  assert.equal(JSON.parse(readFileSync(`${cwd}/.proofshift/report.json`, 'utf8')).status, 'review_required');
});

test('a fresh process resumes the saved superstep without repeating triage', t => {
  const cwd = mkdtempSync('.proofshift-test-');
  t.after(() => rmSync(cwd, { recursive: true }));
  function run(mode: string, expected: number) {
    const child = spawnSync(process.execPath, [resolve('test/crash.ts'), mode], { cwd, timeout: 30000, encoding: 'utf8' });
    assert.equal(child.status, expected, child.stderr || String(child.error));
  }
  run('crash', 42);
  const checkpoint = JSON.parse(readFileSync(`${cwd}/checkpoint.json`, 'utf8')).checkpoint;
  assert.equal(checkpoint.phase, 'after_superstep');
  assert.deepEqual(checkpoint.completedNodeIds, ['triage']);
  run('resume', 0);
  assert.equal(readFileSync(`${cwd}/events`, 'utf8'), 'TRV');
});
