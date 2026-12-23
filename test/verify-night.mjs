// Independent audit of the December 22–23 read-only run. No network, Git, or package install.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const shift = '99e920a1-98fc-4e40-9ce7-9b9ac29445e4';
const digest = x => createHash('sha256').update(x).digest('hex');
const pin = '6e8e9716462efa04bdc40872815a1b49f82bcacc25420ae67587fc60d4e4766f';
const log = readFileSync(join(import.meta.dirname, '..', 'runs', 'shift-' + shift + '.jsonl'));
const sources = ['platform.issues','platform.actions','platform.main','target.issues','target.actions','target.main','platform.sonar'];
const events = ['cycle_start','begin_triage','saved_triage','begin_repair','saved_repair','begin_verify','saved_verify',
  'cycle_complete','missing_draft','idle_until_due_or_end'];
function check(bytes) {
  const lines = bytes.toString('utf8').split('\n');
  assert.equal(lines.pop(), '');
  const records = lines.map(line => JSON.parse(line));
  const start = records[0].entry, end = records.at(-1).entry;
  assert.equal(start.event, 'start');
  assert.equal(end.event, 'end');
  let prior = start.key;
  let last = Date.parse(start.at), maxGap = 0;
  const groups = new Map();
  for (const { entry: e, checksum } of records) {
    assert.equal(e.shift, shift);
    assert.equal(digest(prior + JSON.stringify(e)), checksum, 'journal checksum');
    prior = checksum;
    const at = Date.parse(e.at);
    assert.equal(new Date(at).toISOString(), e.at);
    assert(at >= last && at - last <= 15_000);
    maxGap = Math.max(maxGap, at - last);
    last = at;
    assert(!['resume', 'gap', 'cycle_resume'].includes(e.event));
    if (e.cycle > 0) {
      if (!groups.has(e.cycle)) groups.set(e.cycle, []);
      groups.get(e.cycle).push(e);
    }
  }
  assert.equal(groups.size, 84);
  let lastStart = null, activeMs = 0;
  for (let i = 1; i <= groups.size; i++) {
    const group = groups.get(i);
    const steps = group.filter(e => events.includes(e.event));
    assert.deepEqual(steps.map(e => e.event), events);
    const at = Date.parse(steps[0].at);
    if (lastStart !== null) assert(at-lastStart >= 299_000 && at-lastStart <= 315_000);
    lastStart = at;
    activeMs += Date.parse(steps[7].at) - at;
    for (const index of [1,3,5]) assert.equal(steps[index].key, steps[index+1].key);
    assert.deepEqual(group.filter(e => e.event === 'observed').map(e => e.key).sort(), [...sources].sort());
    assert.deepEqual(group.filter(e => e.event === 'read_failed').map(e => [e.key,e.attempt]),
      [['candidate',1],['candidate',2],['candidate',3]]);
    assert.deepEqual(group.filter(e => e.event === 'retry').map(e => [e.key,e.attempt]), [['candidate',2],['candidate',3]]);
  }
  const count = name => records.filter(r => r.entry.event === name).length;
  assert.equal(count('start'), 1);
  assert.equal(count('end'), 1);
  const spanMs = last - Date.parse(start.at);
  assert(spanMs >= 6 * 3600_000);
  assert.equal(digest(bytes), pin);
  return { shift, first: start.at, last: end.at, spanMs, maxGap, activeMs, cycles: groups.size, events: records.length,
    reads: count('read') + count('retry'), retries: count('retry'), failed: count('read_failed'), observations: count('observed'),
    missingDraft: count('missing_draft'), sha256: digest(bytes) };
}

test('published log has one continuous span and all 84 review cycles', () => {
  const result = check(log);
  console.log(JSON.stringify(result));
  assert.equal(result.events, 6215);
});
test('altering a decision or deleting a record breaks the audit', () => {
  const raw = log.toString('utf8');
  assert.throws(() => check(Buffer.from(raw.replace('missing_draft','pr_verified'))), /journal checksum/);
  const lines = raw.split('\n');
  lines.splice(303, 1);
  assert.throws(() => check(Buffer.from(lines.join('\n'))), /journal checksum/);
});
