// Independent Windows transport review. No network or credentials are used.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { Repo } from '../src/c2-read.ts';

const repo: Repo = { name: 'example/orders', id: 1234, project: 'example_orders', organization: 'example',
  actionsApp: 2, sonarApp: 3, workflow: 'ci.yml', workflowId: 44, workflowBlob: 'a'.repeat(40),
  job: 'baseline', sonarCheck: 'SonarCloud Code Analysis' };
const head = '1234567890abcdef1234567890abcdef12345678';
const ref = 'refs/heads/proofshift/ord-001-1234567890ab';
const root = '/repos/example/orders';
type Call = { file: string; args: string[]; body: string; opts: {
  cwd: string; env: NodeJS.ProcessEnv; shell: boolean; timeout: number; windowsHide: boolean
} };

test('Windows publisher constrains Git and GitHub CLI invocations', { skip: process.platform !== 'win32' }, async t => {
  const calls: Call[] = [];
  let keys = 'core.repositoryformatversion\0core.autocrlf\0core.ignorecase\0';
  let revision = head;
  let error = '';
  const original = childProcess.execFile;
  const intercept = (file: string, args: string[], opts: Call['opts'], cb: (e: Error | null, out: string, err: string) => void) => {
    const stdin = new PassThrough();
    const call = { file, args, opts, body: '' };
    calls.push(call);
    stdin.on('data', chunk => { call.body += chunk.toString(); });
    stdin.on('end', () => {
      const output = args[0] === 'config' ? keys : args[0] === 'rev-parse' ? revision + '\n' : '{}';
      cb(error ? Error(error) : null, output, error);
    });
    return { stdin };
  };
  // Each test file has its own Node process. Restore even if a policy assertion fails.
  t.after(() => { childProcess.execFile = original; syncBuiltinESMExports(); });
  childProcess.execFile = intercept as unknown as typeof original;
  syncBuiltinESMExports();
  const { connect, DraftUnavailable } = await import('../src/c3-provider.ts');
  const api = connect(repo, 'C:\\fixture\\sample', head);
  await api.push();
  assert.equal(calls.length, 3);
  const push = calls[2];
  assert.equal(push.file, 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.equal(push.opts.cwd, 'C:\\fixture\\sample');
  assert.deepEqual(push.args.slice(push.args.indexOf('push')), ['push', '--porcelain', '--no-follow-tags',
    '--recurse-submodules=no', '--force-with-lease=' + ref + ':', 'https://github.com/example/orders.git', head + ':' + ref]);
  assert.ok(push.args.includes('core.hooksPath=NUL') && push.args.includes('http.followRedirects=false'));
  assert.equal(push.opts.env.GIT_ALLOW_PROTOCOL, 'https');
  assert.equal(push.opts.env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(push.opts.env.GIT_CONFIG_GLOBAL, 'NUL');
  assert.equal(push.opts.env.GIT_CONFIG_NOSYSTEM, '1');

  revision = 'f'.repeat(40);
  await assert.rejects(api.push(), /blocked/);
  revision = head;
  keys += 'include.path\0';
  await assert.rejects(api.push(), /blocked/);
  assert.equal(calls.filter(c => c.args.includes('push')).length, 1);
  const prior = calls.length;
  for (const suffix of ['/secrets', '/actions/workflows/45', '/pulls/00', '/../other']) {
    await assert.rejects(api.read(root + suffix));
  }
  await assert.rejects(api.read('/repos/example/other'));
  assert.equal(calls.length, prior);
  await api.read(root + '/actions/workflows/44');
  assert.deepEqual(calls.at(-1)?.args, ['api', '--hostname', 'github.com', '--method', 'GET', root + '/actions/workflows/44']);
  await api.open();
  const post = calls.at(-1)!;
  assert.equal(post.file, 'C:\\Program Files\\GitHub CLI\\gh.exe');
  assert.deepEqual(post.args, ['api','--hostname','github.com','--method','POST','--input','-',root + '/pulls']);
  const body = JSON.parse(post.body);
  assert.equal(body.draft, true);
  assert.equal(body.base, 'main');
  assert.equal(body.head, ref.slice('refs/heads/'.length));
  assert.match(body.body, /pending/i);
  assert.doesNotMatch(post.body, /C:\\|session|token|password/i);

  error = 'Draft pull requests are not supported. simulated-secret';
  await assert.rejects(api.open(), DraftUnavailable);
  error = 'simulated-secret';
  await assert.rejects(api.open(), /^Error: provider unavailable$/);
  assert.equal(calls.filter(c => c.args.includes('POST')).length, 3);
  for (const c of calls) {
    assert.equal(c.opts.shell, false);
    assert.equal(c.opts.windowsHide, true);
    assert.ok(c.opts.timeout > 0 && c.opts.timeout <= 30000);
    assert.ok(!Object.keys(c.opts.env).some(k => /TOKEN|SECRET|API_KEY/.test(k)));
  }
});
