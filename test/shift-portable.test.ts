import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Child-only unit doubles. Keep native filesystem paths and never bind a pipe.
const preload = String.raw`
import 'node:path';
import 'node:os';
import cp from 'node:child_process';
import net from 'node:net';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const unexpected = () => process.exit(47);
cp.spawn = cp.spawnSync = cp.exec = cp.execSync = cp.execFileSync = cp.fork = unexpected;
https.request = globalThis.fetch = unexpected;
net.createServer = () => Object.assign(new EventEmitter(), {
  listen(name, ready) {
    if (name !== '\\\\.\\pipe\\proofshift-overnight-writer') unexpected();
    ready();
  },
  close(done) { done(); }
});
cp.execFile = (exe, args, options, reply) => {
  if (exe !== 'C:\\Program Files\\GitHub CLI\\gh.exe' || options.shell !== false || args.length !== 6 ||
      args.slice(0,5).join(' ') !== 'api --hostname github.com --method GET') unexpected();
  const match = /^\/repos\/(lab\/(public|private))(.*)$/.exec(args[5]);
  if (!match) unexpected();
  const [, name, role, route] = match;
  const id = role === 'public' ? 11 : 12;
  const sha = 'b'.repeat(40);
  const routes = new Map([
    ['', {id, full_name:name, private:id===12, default_branch:'main', archived:false, disabled:false}],
    ['/branches/main', {name:'main', commit:{sha}}],
    ['/commits/'+sha+'/check-runs?filter=all&per_page=100&page=1', {total_count:0, check_runs:[]}],
    ['/actions/runs?status=failure&per_page=100&page=1', {total_count:0, workflow_runs:[]}],
    ['/issues?state=open&per_page=100&page=1', [{id, number:9, state:'open', title:'HiddenTitle',
      html_url:'https://github.com/'+name+'/issues/9'}]]
  ]);
  if (!routes.has(route)) unexpected();
  appendFileSync('reads','G');
  reply(null, JSON.stringify(routes.get(route)));
  return {stdin:new PassThrough()};
};
https.get = (url, options, reply) => {
  if (url !== 'https://sonarcloud.io/api/issues/search?organization=lab&componentKeys=public&resolved=false&statuses=OPEN&ps=100&p=1') unexpected();
  appendFileSync('reads','S');
  const stream = Object.assign(new PassThrough(), {statusCode:200, complete:true});
  reply(stream);
  stream.end(JSON.stringify({paging:{pageIndex:1,total:1},issues:[{project:'public',status:'OPEN',key:'HiddenKey'}]}));
  return new EventEmitter();
};
syncBuiltinESMExports();
if (process.platform !== 'win32') Object.defineProperty(process, 'platform', {value:'win32'});
`;

test('offline supervisor seals a single check and only reopens matching evidence', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'shift-unit-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.git'));
  mkdirSync(join(cwd, '.proofshift-c2'));
  const repo = (project: string, id: number) => ({ project, id, name: `lab/${project}`, organization: 'lab',
    actionsApp: 1, sonarApp: 2, workflowId: 3, workflow: 'ci.yml', workflowBlob: 'c'.repeat(40), job: 'CI', sonarCheck: 'Quality' });
  const approval = join(cwd, '.proofshift-c2', 'approved.json');
  const raw = JSON.stringify({ github: 'api.github.com', sonar: 'sonarcloud.io', platform: repo('public', 11), target: repo('private', 12) });
  writeFileSync(approval, raw);
  writeFileSync(join(cwd, 'offline.mjs'), preload);
  const cli = fileURLToPath(new URL('../src/shift.ts', import.meta.url));
  function run(status: number, ...args: string[]) {
    const result = spawnSync(process.execPath, ['--import', './offline.mjs', cli, ...args],
      { cwd, shell: false, windowsHide: true, timeout: 30000, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    if (status) assert.match(result.stderr, /Shift blocked/);
    assert.doesNotMatch(result.stdout + result.stderr, /Hidden|lab\/private/);
    return result.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  const [{ shift }, summary] = run(0, 'check');
  assert.match(shift, /^[a-f0-9-]{36}$/);
  assert.deepEqual(summary, { shift, cycles: 1, status: 'local_proof_blocked', interrupted: false });
  const dir = join(cwd, '.git', 'proofshift-shifts', 'runs', shift);
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const files = ['execution.jsonl', 'cycle-1/complete.json', 'morning.json', 'morning.md', 'morning.html'];
  const original = files.map(read);
  const [journal, , json, markdown, html] = original;
  const events = journal.trimEnd().split('\n').map(line => JSON.parse(line).entry.event);
  assert.equal(events[0], 'start');
  assert.equal(events.at(-1), 'end');
  assert.equal(events.filter(e => e === 'cycle_complete').length, 1);
  assert.equal(events.filter(e => e === 'observed').length, 7);
  const report = JSON.parse(json);
  assert.equal(report.shift, shift);
  assert.equal(report.mode, 'single check');
  assert.equal(report.humanReview, 3);
  assert.equal(report.reads, 17);
  assert.deepEqual(report.failures, []);
  assert.match(markdown, /local_proof_blocked · 1 checks · 3 human reviews/);
  assert.match(html, /Content-Security-Policy.*default-src 'none'/);
  for (const artifact of [json, markdown, html]) assert.ok(artifact.includes('https://github.com/lab/public/issues/9'));
  assert.doesNotMatch(original.join(''), /Hidden|lab\/private|Bearer|file:/);
  const reads = () => readFileSync(join(cwd, 'reads'), 'utf8');
  const before = reads();
  assert.equal(before.length, report.reads);
  assert.deepEqual(run(0, 'resume', shift)[1], summary);
  assert.deepEqual(files.map(read), original);
  writeFileSync(approval, raw + '\n');
  run(1, 'resume', shift);
  writeFileSync(approval, raw);
  writeFileSync(join(dir, 'execution.jsonl'), journal.replace('"event":"start"', '"event":"resume"'));
  run(1, 'resume', shift);
  assert.equal(reads(), before);
  assert.equal(read('morning.json'), json);
});
