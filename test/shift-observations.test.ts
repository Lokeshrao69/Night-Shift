import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { approve } from '../src/c2-read.ts';
import { checkState, discover } from '../src/shift-sources.ts';
import { report } from '../src/shift-report.ts';

const head = 'd'.repeat(40);
const repo = (id: number) => ({ name: `unit/site${id}`, id, organization: 'unit', project: `site${id}`,
  actionsApp: 21, sonarApp: 22, workflow: 'ci.yml', workflowId: 31, workflowBlob: head, job: 'build', sonarCheck: 'quality' });
const config = approve({ github: 'api.github.com', sonar: 'sonarcloud.io', platform: repo(1), target: repo(2) });
const build = { id: 10, head_sha: head, app: { id: 21 }, name: 'build', status: 'completed', conclusion: 'success' };

test('completed checks require a usable non-future timestamp even for success', () => {
  const state = (completed_at: unknown, conclusion = 'success') =>
    checkState([{ ...build, completed_at, conclusion }], 'build', 21, head);
  for (const value of [undefined, null, Date.now(), 'not-a-date']) {
    assert.deepEqual(state(value), { id: 10, state: 'unknown', completed: null });
  }
  const future = new Date(Date.now() + 3600000).toISOString();
  assert.deepEqual(state(future), { id: 10, state: 'unknown', completed: future });
  assert.equal(state(new Date().toISOString(), 'cancelled').state, 'unknown');
});

type Scenario = 'retry' | 'privacy' | 'drift' | 'outage';
async function observe(t: TestContext, scenario: Scenario) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const { execFile } = cp;
  const { get } = https;
  const unexpected: string[] = [];
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    cp.execFile = execFile;
    https.get = get;
    syncBuiltinESMExports();
    assert.deepEqual(unexpected, []);
  });
  const at = new Date().toISOString();
  let targetHeads = 0, sonarCalls = 0, actionCalls = 0;
  function github(path: string) {
    for (const r of [config.platform, config.target]) {
      const root = `/repos/${r.name}`;
      const target = r === config.target;
      if (path === root) return { id: r.id, full_name: r.name, private: scenario === 'privacy' ? !target : target,
        default_branch: 'main', archived: false, disabled: false };
      if (path === root + '/branches/main') {
        const changed = target && ++targetHeads === 2 && scenario === 'drift';
        return { name: 'main', commit: { sha: changed ? 'e'.repeat(40) : head } };
      }
      if (path === root + `/commits/${head}/check-runs?filter=all&per_page=100&page=1`) {
        return { total_count: 2, check_runs: [
          { ...build, completed_at: at, conclusion: target ? 'failure' : 'success' },
          { ...build, name: 'quality', id: 11, app: { id: 22 }, status: target ? 'queued' : 'completed', completed_at: target ? null : at }
        ] };
      }
      if (path === root + '/issues?state=open&per_page=100&page=1') return [];
      if (path === root + '/actions/runs?status=failure&per_page=100&page=1') {
        if (target && scenario === 'outage') return null;
        if (target && scenario === 'retry' && ++actionCalls === 1) return null;
        const id = 60 + r.id;
        return { total_count: 1, workflow_runs: [{ id, repository: { id: r.id }, status: 'completed', conclusion: 'failure',
          name: 'HiddenAction', html_url: `https://github.com/${r.name}/actions/runs/${id}` }] };
      }
    }
    unexpected.push(path);
    return null;
  }
  cp.execFile = ((exe: string, args: string[], opts: { shell: boolean; env: NodeJS.ProcessEnv },
    callback: (error: Error | null, output: string) => void) => {
    if (exe !== 'C:\\Program Files\\GitHub CLI\\gh.exe' || args.length !== 6 || opts.shell !== false ||
      args.slice(0, 5).join(' ') !== 'api --hostname github.com --method GET' || opts.env.GH_PROMPT_DISABLED !== '1' ||
      Object.keys(opts.env).some(k => /TOKEN|SECRET/.test(k))) unexpected.push('unsafe invocation');
    const data = github(args[5]);
    const stdin = new PassThrough();
    stdin.once('finish', () => callback(data ? null : Error('HiddenError'), JSON.stringify(data)));
    return { stdin };
  }) as unknown as typeof execFile;
  https.get = ((url: string, opts: { headers: object; agent: boolean }, reply: (res: PassThrough) => void) => {
    if (url !== 'https://sonarcloud.io/api/issues/search?organization=unit&componentKeys=site1&resolved=false&statuses=OPEN&ps=100&p=1' ||
      opts.agent !== false || JSON.stringify(opts.headers) !== '{"Accept":"application/json"}') unexpected.push('unsafe HTTPS');
    const req = new EventEmitter();
    const attempt = ++sonarCalls;
    queueMicrotask(() => {
      if (scenario === 'retry' && attempt === 1) return req.emit('error', Error('HiddenError'));
      const res = Object.assign(new PassThrough(), { statusCode: scenario === 'retry' && attempt === 2 ? 503 : 200, complete: true });
      reply(res);
      if (res.destroyed) return;
      res.write('{"paging":{"total":1,"pageIndex":1},"issues":');
      res.end(JSON.stringify([{ project: scenario === 'drift' ? 'site2' : 'site1', key: 'HiddenKey', status: 'OPEN', message: 'HiddenText' }]) + '}');
    });
    return req;
  }) as unknown as typeof get;
  syncBuiltinESMExports();
  if (process.platform !== 'win32') Object.defineProperty(process, 'platform', { value: 'win32' });
  const events: string[] = [];
  const rows = await discover(config, (event, source, attempt) => events.push(`${source}:${event}:${attempt ?? '-'}`));
  assert.equal(rows.length, 7);
  assert.doesNotMatch(JSON.stringify([rows, events]), /Hidden|site2|https:/);
  const row = (source: string) => rows.find(r => r.source === source)!;
  return { rows, row, at, events, sonarCalls };
}

test('transient reads recover without granting write authority or exporting private links', async t => {
  const { rows, row, at, events, sonarCalls } = await observe(t, 'retry');
  assert.equal(sonarCalls, 3);
  assert.equal(events.filter(e => e.endsWith(':observed:-')).length, 7);
  assert.equal(events.filter(e => e.includes(':read:')).length, 17);
  assert.equal(events.filter(e => e.includes(':read_failed:')).length, 3);
  assert.deepEqual(events.filter(e => e.includes(':retry:')).sort(),
    ['platform.sonar:retry:2', 'platform.sonar:retry:3', 'target.actions:retry:2']);
  const items = rows.flatMap(r => Array.isArray(r.data) ? r.data : []);
  assert.equal(items.length, 3);
  for (const item of items) {
    assert.equal(item.authorization, 'none');
    assert.equal(item.disposition, 'human_review');
  }
  assert.equal(items.find(i => i.source === 'platform.sonar')?.sourceId,
    createHash('sha256').update('HiddenKey').digest('hex'));
  assert.deepEqual(row('target.main').data, { head, ci: { id: 10, state: 'failure', completed: at },
    sonar: { id: 11, state: 'pending', completed: null } });
  const run = { shift: 'unit', minutes: 0, start: at, config: '' };
  const data = report(run, [{ at, cycle: 1, binding: '', triage: rows, repair: { candidate: null, held: items.map(i => i.key) },
    verify: { status: 'local_proof_blocked' } }], [{ shift: run.shift, event: 'end', cycle: 1, at, key: '' }], config);
  assert.deepEqual(data.history[0].main.map(m => m.disposition), ['observed_only', 'human_review']);
  assert.deepEqual(data.incidents.map(i => i.link), ['https://github.com/unit/site1/actions/runs/61', undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(data), /Hidden|site2/);
});

test('inverted repository privacy stops all GitHub reads at identity', async t => {
  const { rows, events, row } = await observe(t, 'privacy');
  assert.equal(events.filter(e => e.includes(':read:')).length, 7);
  assert.equal(rows.filter(r => r.failure === 'unsafe_or_incomplete' && r.data === null).length, 6);
  assert.equal(row('platform.sonar').failure, null);
});

test('head drift and cross-project findings invalidate only those snapshots', async t => {
  const { rows } = await observe(t, 'drift');
  assert.deepEqual(rows.filter(r => r.failure).map(r => [r.source, r.failure, r.data]), [
    ['target.main', 'unsafe_or_incomplete', null], ['platform.sonar', 'unsafe_or_incomplete', null]
  ]);
});

test('exhausted Actions transport leaves the other six observations intact', async t => {
  const { rows, row, events } = await observe(t, 'outage');
  assert.equal(row('target.actions').failure, 'unavailable_or_timeout');
  assert.equal(row('target.actions').data, null);
  assert.equal(rows.filter(r => !r.failure).length, 6);
  assert.deepEqual(events.filter(e => e.startsWith('target.actions:')), [
    'target.actions:read:1', 'target.actions:read:1', 'target.actions:read_failed:1',
    'target.actions:retry:2', 'target.actions:read_failed:2', 'target.actions:retry:3',
    'target.actions:read_failed:3', 'target.actions:unavailable_or_timeout:-'
  ]);
});
