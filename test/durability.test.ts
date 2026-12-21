import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

const first = '2020-01-01T00:00:00Z';
const effects = ['candidate.json', 'verification.json', 'report.json'];
function fixture(t: TestContext) {
  const cwd = mkdtempSync('.proofshift-test-');
  t.after(() => rmSync(cwd, { recursive: true }));
  cpSync('fixtures', `${cwd}/fixtures`, { recursive: true });
  const root = `${cwd}/.proofshift`;
  const read = (name: string) => readFileSync(`${cwd}/${name}`, 'utf8');
  const json = (name: string) => JSON.parse(read(`.proofshift/${name}.json`));
  function run(fault = 'none', time = first, reject = false) {
    const child = spawnSync(process.execPath, [resolve('test/interrupt.ts'), fault, time], { cwd, encoding: 'utf8', timeout: 60000 });
    assert.ifError(child.error);
    if (fault !== 'none') {
      assert.notEqual(child.status, 0);
      assert.equal(read('killed'), fault);
    } else {
      assert.equal(child.status, reject ? 1 : 0, child.stderr);
    }
    return child.stdout.trim();
  }
  return { root, read, json, run };
}

for (const point of [...effects, 'cleanup']) {
  test(`hard kill after ${point} reconciles exactly once`, t => {
    const { root, read, json, run } = fixture(t);
    const start = Date.now();
    run(point);
    if (point === 'report.json') assert.ok(existsSync(`${root}/checkpoint.json`));
    const before = existsSync(`${root}/run.json`) && json('run');
    const published = point === 'report.json' || point === 'cleanup';
    if (published) assert.ok(existsSync(`${root}/report.json`));
    assert.equal(run(), published ? 'not_due' : 'review_required');
    assert.deepEqual(read('writes').trim().split('\n'), effects);
    const pinned = json('run');
    assert.deepEqual(pinned, before);
    assert.ok(!existsSync(`${root}/checkpoint.json`));
    const report = json('report');
    const candidate = read('.proofshift/candidate.json');
    const digest = createHash('sha256').update(candidate).digest('hex');
    assert.equal(report.status, 'review_required');
    assert.equal(report.candidateDigest, digest);
    assert.equal(json('verification').candidateDigest, digest);
    const events = read('.proofshift/events.jsonl').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.map(e => e.status), ['timeout_confirmed', 'candidate_written', 'verified', 'review_required']);
    assert.deepEqual(events.map(e => e.sequence), [1, 2, 3, 4]);
    assert.ok(events.every(e => Date.parse(e.at) >= start && typeof e.recovered === 'boolean'));
    assert.equal(events[0].recovered, false);
    assert.equal(events[3].recovered, point !== 'cleanup');
    assert.equal(new Set(events.map(e => e.operationKey)).size, 4);
    for (const item of [report, JSON.parse(candidate), json('verification'), ...events]) {
      assert.ok(item.operationKey);
      assert.ok(pinned.runId && pinned.incidentId);
      assert.equal(item.runId, pinned.runId);
      assert.equal(item.incidentId, pinned.incidentId);
      assert.equal(item.generation, 1);
    }
    assert.equal(run('none', '2020-01-01T00:01:00Z'), 'not_due');
    assert.deepEqual(read('writes').trim().split('\n'), effects);
    assert.equal(run('none', '2020-01-01T00:15:00Z'), 'review_required');
    assert.notEqual(json('report').runId, pinned.runId);
    assert.equal(json('report').generation, 2);
    assert.deepEqual(read('writes').trim().split('\n'), [...effects, ...effects]);
  });
}

test('a due clock cannot replace the pinned input of an unfinished round', t => {
  const { run, root, read } = fixture(t);
  run('candidate.json');
  const pinned = read('.proofshift/run.json');
  writeFileSync(`${root}/../fixtures/timeout.json`, JSON.stringify({ timeoutMs: 100, observedMs: 251 }));
  run('none', '2020-01-02T00:00:00Z', true);
  assert.equal(read('.proofshift/run.json'), pinned);
  assert.equal(read('writes'), 'candidate.json\n');
});

test('changed verified bytes cannot be published', t => {
  const { run, root, read } = fixture(t);
  run('verification.json');
  writeFileSync(`${root}/candidate.json`, read('.proofshift/candidate.json') + ' ');
  run('none', first, true);
  assert.ok(!existsSync(`${root}/report.json`));
  assert.equal(read('writes'), 'candidate.json\nverification.json\n');
});
