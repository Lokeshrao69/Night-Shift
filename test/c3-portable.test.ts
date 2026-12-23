import assert from 'node:assert/strict';
import cp from 'node:child_process';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { connect, DraftUnavailable } from '../src/c3-provider.ts';

const head = 'abc12345'.repeat(5);
const repo = { name: 'lab/fixture', id: 12, organization: 'lab', project: 'fixture', job: 'tests', sonarCheck: 'quality',
  actionsApp: 1, sonarApp: 2, workflowId: 3, workflow: 'ci.yml', workflowBlob: head };
const root = '/repos/lab/fixture';
const branch = 'proofshift/ord-001-abc12345abc1';
const dest = 'refs/heads/' + branch;
const sample = 'C:\\unit\\fixture';
const git = 'C:\\Program Files\\Git\\cmd\\git.exe';
const gh = 'C:\\Program Files\\GitHub CLI\\gh.exe';
type Options = { cwd: string; shell: boolean; windowsHide: boolean; timeout: number; env: NodeJS.ProcessEnv };
type Response = { args: string[]; output?: string; error?: string; brokenPipe?: boolean };

test('offline publisher pins Git transfer and never retries a refused draft as a normal PR', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const { execFile } = cp;
  const { get, request } = https;
  const queue: Response[] = [];
  const posts: string[] = [];
  const escapes: string[] = [];
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    cp.execFile = execFile;
    https.get = get;
    https.request = request;
    syncBuiltinESMExports();
    assert.deepEqual(escapes, []);
    assert.deepEqual(queue, []);
  });
  function unexpected(): never {
    escapes.push('unexpected transport');
    throw Error('unexpected transport');
  }
  https.get = unexpected;
  https.request = unexpected;
  cp.execFile = ((file: string, args: string[], opts: Options, reply: (err: Error | null, out: string, stderr: string) => void) => {
    const response = queue.shift();
    if (!response) return unexpected();
    assert.deepEqual(args, response.args);
    assert.equal(file, args[0] === 'api' ? gh : git);
    assert.equal(opts.shell, false);
    assert.equal(opts.windowsHide, true);
    assert.ok(opts.timeout > 0 && opts.timeout <= 30000);
    assert.equal(opts.env.GH_PROMPT_DISABLED, '1');
    assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(opts.env.GCM_INTERACTIVE, 'never');
    assert.ok(!Object.keys(opts.env).some(k => /TOKEN|SECRET|API_KEY/.test(k)));
    if (file === git) {
      assert.equal(opts.cwd, sample);
      assert.equal(opts.env.GIT_NO_REPLACE_OBJECTS, '1');
      assert.equal(opts.env.GIT_CONFIG_GLOBAL, 'NUL');
      assert.equal(opts.env.GIT_CONFIG_NOSYSTEM, '1');
      assert.equal(opts.env.GIT_ALLOW_PROTOCOL, 'https');
    }
    const stdin = new PassThrough();
    let payload = '';
    stdin.on('data', chunk => { payload += chunk.toString(); });
    stdin.once('end', () => {
      if (args.includes('POST')) posts.push(payload);
      else if (payload) escapes.push('unexpected stdin');
      if (response.brokenPipe) stdin.emit('error', Error('HiddenPipe'));
      else reply(response.error ? Error('HiddenError') : null, response.output ?? '', response.error ?? '');
    });
    return { stdin };
  }) as unknown as typeof execFile;
  syncBuiltinESMExports();
  if (process.platform !== 'win32') Object.defineProperty(process, 'platform', { value: 'win32' });
  assert.throws(() => connect(repo, sample, head + ':main'), /blocked/);
  const provider = connect(repo, sample, head);
  const config = ['config', '--local', '--no-includes', '--name-only', '--null', '--list'];
  const safe = { args: config, output: 'core.bare\0core.filemode\0' };
  const revision = { args: ['rev-parse', '--verify', 'refs/proofshift/candidate'], output: head + '\n' };
  for (const key of ['remote.origin.pushurl', 'credential.helper', 'url.alternate.insteadof', 'core.hookspath', 'push.pushoption']) {
    queue.push({ args: config, output: safe.output + key + '\0' });
    await assert.rejects(provider.push(), /blocked/);
  }
  queue.push({ args: config, output: 'core.bare' });
  await assert.rejects(provider.push(), /blocked/);
  queue.push(safe, { ...revision, output: 'd'.repeat(40) });
  await assert.rejects(provider.push(), /blocked/);
  const push = ['-c', 'credential.helper=manager', '-c', 'http.followRedirects=false', '-c', 'core.hooksPath=NUL',
    'push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${dest}:`,
    'https://github.com/lab/fixture.git', `${head}:${dest}`];
  queue.push(safe, revision, { args: push, error: 'HiddenLease' });
  await assert.rejects(provider.push(), { message: 'provider unavailable' });
  queue.push(safe, revision, { args: push });
  await provider.push();

  for (const route of ['/repos/lab/other', root + '/pulls/01', root + '/actions/workflows/4',
    root + '/branches/main?ref=other', root + '/git/matching-refs/heads/main']) {
    await assert.rejects(provider.read(route), /blocked/);
  }
  const api = ['api', '--hostname', 'github.com', '--method'];
  for (const path of [root + '/actions/workflows/3', root + '/pulls/8']) {
    queue.push({ args: [...api, 'GET', path], output: '{"id":42}' });
    assert.deepEqual(await provider.read(path), { id: 42 });
  }
  queue.push({ args: [...api, 'GET', root], output: '{' });
  await assert.rejects(provider.read(root), SyntaxError);
  const post = [...api, 'POST', '--input', '-', root + '/pulls'];
  queue.push({ args: post });
  await provider.open();
  queue.push({ args: post, output: 'Draft pull request is not enabled', error: 'Hidden' });
  await assert.rejects(provider.open(), DraftUnavailable);
  queue.push({ args: post, error: 'HiddenDenied' });
  await assert.rejects(provider.open(), { message: 'provider unavailable' });
  queue.push({ args: post, brokenPipe: true });
  await assert.rejects(provider.open(), { message: 'input failed' });
  assert.equal(posts.length, 4);
  assert.equal(new Set(posts).size, 1);
  const body = JSON.parse(posts[0]);
  assert.equal(body.head, branch);
  assert.equal(body.base, 'main');
  assert.equal(body.draft, true);
  assert.match(body.title, /^ORD-001:/);
  assert.match(body.body, /verification pending/);
  assert.doesNotMatch(posts[0], /Hidden|token|password|C:\\/i);
});
