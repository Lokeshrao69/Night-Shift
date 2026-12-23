import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from '../src/shift.ts';
import { coverage, report, type Entry } from '../src/shift-report.ts';
import { checkState, incidents, isolate, verify, type Config, type Discovery } from '../src/shift-sources.ts';
import { graph, type Round } from '../src/shift-store.ts';
import type { Repo } from '../src/c2-read.ts';

const at = '2025-01-01T00:00:00.000Z';
const cycle = { cycle: 1, at, binding: 'a'.repeat(64) };
const event = (seconds: number, event: string): Entry => ({ shift: 'unit', cycle: 1, key: 'unit', event,
  at: new Date(Date.parse(at) + seconds * 1000).toISOString() });
const empty = (): Discovery => ['platform.issues', 'platform.actions', 'platform.main', 'target.issues',
  'target.actions', 'target.main', 'platform.sonar'].map(source => ({ source, at, failure: 'unavailable_or_timeout', data: null }));

test('fixed cadence inputs, no clock, provider or path overrides', () => {
  assert.equal(parse(['start']).minutes, 420);
  assert.equal(parse(['start', '--minutes', '1']).minutes, 1);
  assert.equal(parse(['check']).minutes, 0);
  const shift = parse(['start']).shift;
  assert.equal(parse(['resume', shift]).shift, shift);
  for (const args of [['start', '--minutes', '0'], ['check', '--mock'], ['resume', '../' + shift],
    ['resume', shift.toUpperCase()], ['start', '--clock', '0']]) assert.throws(() => parse(args));
});

test('suspend and restart never count as continuous observation', () => {
  const result = coverage([event(0, 'start'), event(10, 'heartbeat'), event(400, 'gap'),
    event(405, 'resume'), event(410, 'end')]);
  assert.equal(result.observedMs, 15000);
  assert.equal(result.longestMs, 10000);
  assert.equal(result.continuousMs, 5000);
  assert.equal(result.gaps.length, 2);
  assert.ok(result.interrupted);
});

test('stale, ambiguous and wrong-head checks cannot look successful', () => {
  const head = 'a'.repeat(40);
  const row = { name: 'job', app: { id: 1 }, id: 2, head_sha: head, status: 'completed', conclusion: 'success', completed_at: at };
  assert.equal(checkState([row], 'job', 1, head).state, 'stale');
  assert.equal(checkState([row, row], 'job', 1, head).state, 'ambiguous');
  assert.equal(checkState([row], 'job', 1, 'b'.repeat(40)).state, 'ambiguous');
  assert.equal(checkState([], 'job', 1, head).state, 'missing');
});

test('provider isolation, duplicate issues and no text, PRs or private URLs', async () => {
  const repo = { name: 'private/secret', id: 7 } as Repo;
  const issue = { id: 1, number: 2, state: 'open', title: 'secret', body: '<script>', html_url: 'https://github.com/private/secret/issues/2' };
  const [failed, ok] = await Promise.all([
    isolate('target.actions', async () => { throw Error('secret'); }),
    isolate('target.issues', () => incidents(async () => [issue, issue, { pull_request: {} }], repo, 'issues', 'target.issues'))
  ]);
  assert.ok(failed.failure);
  assert.equal(ok.data?.length, 1);
  assert.equal(ok.data?.[0].authorization, 'none');
  assert.doesNotMatch(JSON.stringify([failed, ok]), /secret|script|https/);
  const repair = { held: [], candidate: null };
  const result = await verify(repo, repair, () => assert.fail());
  assert.equal(result.status, 'local_proof_blocked');
  const round: Round = { ...cycle, triage: [ok, failed], repair, verify: result };
  const data = report({ shift: 'unit', minutes: 0, start: at, config: '' }, [round, { ...round, cycle: 2 }],
    [event(0, 'start'), event(1, 'end')], { platform: repo } as Config);
  assert.equal(data.humanReview, 1);
  assert.notEqual(data.status, 'pr_verified');
  assert.doesNotMatch(JSON.stringify(data), /secret|script|https/);
});

test('a prior verified snapshot cannot override a gap or a later missing draft', () => {
  const run = { shift: 'unit', minutes: 7, start: at, config: '' };
  const head = 'a'.repeat(40);
  const check = { id: 1, completed: at, state: 'success' };
  const round: Round = { ...cycle, triage: empty(), repair: { held: [], candidate: null }, verify: {
    status: 'pr_verified', gate: { sha: head, pr: 7, run: 3, attempt: 1, testCheck: 1, sonarCheck: 2, observed: at },
    candidate: { source: 'candidate', at, failure: null, data: { head, ci: check, sonar: { ...check, id: 2 } } }
  } };
  const config = {} as Config;
  const events = [event(0, 'start'), event(400, 'resume')];
  assert.equal(report(run, [round], events, config).status, 'stale_recheck_required');
  const later = { ...round, cycle: 2, at: event(401, 'check').at, verify: { status: 'missing_draft' } };
  assert.equal(report(run, [round, later], [...events, event(402, 'end')], config).status, 'missing_draft');
});

test('interruption resumes native graph, reuses durable stations and rejects corruption', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'shift-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls: string[] = [];
  let stopped = false;
  const actions = {
    async triage() { calls.push('T'); return empty(); },
    async repair() { calls.push('R'); return { held: [], candidate: null }; },
    async verify() { calls.push('V'); return { status: 'local_proof_blocked' }; }
  };
  await assert.rejects(graph(dir, cycle, actions, event => {
    if (event === 'saved_repair') stopped = true;
    if (stopped) throw Error('interruption');
  }));
  assert.ok(stopped);
  const resume = () => graph(dir, cycle, actions, () => {});
  const result = await resume();
  assert.deepEqual(await resume(), result);
  assert.equal(calls.join(''), 'TRV');
  await assert.rejects(graph(dir, { ...cycle, cycle: 2 }, actions, () => {}));
  writeFileSync(join(dir, 'repair.json'), '{}');
  await assert.rejects(resume());
});
