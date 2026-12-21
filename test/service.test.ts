import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { admit, tick } from '../src/service.ts';

test('refuses healthy, oversized, nonnumeric and unexpected inputs', () => {
  for (const observedMs of [100, 4001, '200', null, 123.5]) {
    assert.throws(() => admit({ timeoutMs: 100, observedMs }));
  }
  assert.throws(() => admit({ timeoutMs: 100, observedMs: 200, command: 'unknown' }));
});

test('writes a bounded proposal only when due and preserves input', async t => {
  const cwd = process.cwd();
  const temp = mkdtempSync('.proofshift-test-');
  t.after(() => { process.chdir(cwd); rmSync(temp, { recursive: true }); });
  cpSync('fixtures', `${temp}/fixtures`, { recursive: true });
  process.chdir(temp);
  assert.equal(await tick('2026-12-20T00:00:00Z'), 'review_required');
  assert.equal(await tick('2026-12-20T00:01:00Z'), 'not_due');
  assert.equal(await tick('2026-12-20T00:15:00Z'), 'review_required');
  assert.equal(JSON.parse(readFileSync('.proofshift/report.json', 'utf8')).candidate.timeoutMs, 313);
  assert.equal(JSON.parse(readFileSync('fixtures/timeout.json', 'utf8')).timeoutMs, 100);
});
