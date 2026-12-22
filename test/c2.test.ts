import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { base, implementation, regression } from '../src/c1-investigator.ts';
import { git } from '../src/c1-verifier.ts';
import { candidate, inspectBundle, localProof, pending, validateEvidence } from '../src/c2-proof.ts';
import { approve, reader } from '../src/c2-read.ts';
import { branch, gate } from '../src/c2-gate.ts';
import { plan, reconcile } from '../src/c2.ts';
import { discover } from '../src/c2-discovery.ts';

// Synthetic provider data only. No real repository or external credentials.
const target = { name: 'example/test', id: 1, project: 'sample', organization: 'org', actionsApp: 2, sonarApp: 3,
  workflow: 'ci.yml', workflowId: 4, workflowBlob: 'a'.repeat(40), job: 'verify', sonarCheck: 'Quality Gate' };
const config = { github: 'api.github.com', sonar: 'sonarcloud.io', target,
  platform: { ...target, id: 5, project: 'platform', name: 'example/platform' } };

test('explicit independent allowlist only; failures never echo provider errors', async () => {
  assert.deepEqual(approve(config), config);
  for (const bad of [{}, { ...config, target: config.platform }, { ...config, github: 'example.invalid' },
    { ...config, target: { ...target, project: undefined } }, { ...config, extra: true }]) assert.throws(() => approve(bad));
  let calls = 0;
  const read = reader('api.github.com', target, 'synthetic-secret', async () => ++calls === 1 ? new Response('', { status: 503 }) : Response.json({ ok: true }));
  assert.deepEqual(await read('/repos/example/test'), { ok: true });
  assert.equal(calls, 2);
  for (const send of [async () => { throw Error('synthetic-secret'); }, async () => Response.json({ value: 'synthetic-secret' })]) {
    await assert.rejects(reader('api.github.com', target, 'synthetic-secret', send)('/repos/example/test'), /^Error: provider read blocked$/);
  }
});

test('reject unapproved resources before transport', async () => {
  let calls = 0;
  const send = async () => { calls++; return Response.json({}); };
  const gh = reader('api.github.com', target, 'synthetic-gh', send);
  const cloud = reader('sonarcloud.io', target, 'synthetic-cloud', send);
  const root = '/repos/example/test';
  for (const path of ['/repos/example/platform', '/repos/Example/test', '/repos/other/test', `${root}/secrets`,
    `${root}/pulls/01`, `${root}/pulls/9007199254740992`, `${root}/pulls/7#x`, `${root}/pulls/7\n`,
    `${root}/%2e%2e/test`, `${root}\\issues`, `${root}/branches/main?x=1`, '/api/issues/search?p=1',
    `${root}/issues?state=open&per_page=100&page=11`, `${root}/actions/runs/1/attempts/0/jobs?per_page=100&page=1`,
    `${root}/contents/.github/workflows/other.yml?ref=${candidate}`, `${root}/commits/main/check-runs?filter=all&per_page=100&page=1`,
    `${root}/pulls?state=all&head=other:${branch}&per_page=100&page=1`, 'https://api.github.com/repos/example/test']) {
    await assert.rejects(gh(path), /^Error: blocked$/);
  }
  const search = '/api/issues/search?organization=org&componentKeys=sample&resolved=false&statuses=OPEN&ps=100&p=1';
  for (const path of [root, search.replace('sample', 'platform'), search.replace('org&', 'bad&'), search + '&p=2',
    search + '&extra=true', search + '#', search.replace('OPEN', 'CLOSED'), search.replace('sample', '%73ample')]) {
    await assert.rejects(cloud(path), /^Error: blocked$/);
  }
  assert.equal(calls, 0);
});

test('approval requires exact own keys regardless of order', () => {
  const reordered = Object.fromEntries(Object.entries(target).reverse());
  assert.deepEqual(approve({ target: reordered, platform: config.platform, sonar: config.sonar, github: config.github }), config);
  const { project, ...rest } = target;
  for (const bad of [rest, { ...rest, Project: project }, { ...target, extra: true },
    Object.assign(Object.create({ project }), rest), { ...rest, 'project sonarApp': project }]) {
    assert.throws(() => approve({ ...config, target: bad }), /^Error: blocked$/);
  }
  const combined = Object.assign(Object.create(config), { 'github platform': true, sonar: config.sonar, target });
  assert.throws(() => approve(combined), /^Error: blocked$/);
});

test('approved provider routes encode queries and isolate bearers', async () => {
  const repo = approve({ ...config, target: { ...target, project: 'example:test' } }).target;
  const sent: string[] = [];
  const send: typeof fetch = async (url, init) => {
    const auth = new Headers(init?.headers).get('Authorization');
    sent.push(`${auth} ${url}`);
    assert.equal(init?.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal && !init.signal.aborted);
    return Response.json({ ok: true });
  };
  const gh = reader('api.github.com', repo, 'synthetic-gh', send);
  const cloud = reader('sonarcloud.io', repo, 'synthetic-cloud', send);
  const root = '/repos/example/test';
  const page = 'per_page=100&page=10';
  for (const route of ['', '/branches/main', `/git/matching-refs/heads/${branch}`, '/pulls/7',
    `/contents/.github/workflows/ci.yml?ref=${candidate}`, `/commits/${candidate}/check-runs?filter=all&${page}`,
    '/actions/jobs/8', '/actions/runs/9', `/actions/runs/9/attempts/1/jobs?${page}`,
    `/issues?state=open&${page}`, `/actions/runs?status=failure&${page}`]) {
    await gh(root + route);
    assert.equal(sent.pop(), `Bearer synthetic-gh https://api.github.com${root}${route}`);
  }
  await gh(`${root}/pulls?state=all&head=example:${branch}&${page}`);
  assert.equal(sent.pop(), `Bearer synthetic-gh https://api.github.com${root}/pulls?state=all&head=example%3A${encodeURIComponent(branch)}&${page}`);
  const search = '/api/issues/search?organization=org&componentKeys=example%3Atest&resolved=false&statuses=OPEN&ps=100&p=2';
  await cloud(search);
  assert.equal(sent.pop(), `Bearer synthetic-cloud https://sonarcloud.io${search}`);
});

test('timeouts retry only three times and redact provider errors', async () => {
  let calls = 0;
  const read = reader('api.github.com', target, 'synthetic-gh', async () => {
    calls++;
    throw new DOMException('synthetic-gh', 'TimeoutError');
  });
  await assert.rejects(read('/repos/example/test'), /^Error: provider read blocked$/);
  assert.equal(calls, 3);
});

function snapshot(main = false, revision = { base, head: candidate }) {
  const { base: parent, head } = revision;
  return revisionSnapshot(main, parent, head, `proofshift/ord-001-${head.slice(0, 12)}`);
}
function revisionSnapshot(main: boolean, base: string, candidate: string, branch: string) {
  const now = new Date().toISOString();
  const ref = (sha: string, ref: string) => ({ sha, ref, repo: { id: 1 } });
  const pr = { number: 7, created_at: now, state: 'open', draft: true, merged: false, merge_commit_sha: 'b'.repeat(40),
    head: ref(candidate, branch), base: ref(base, 'main') };
  const ok = { status: 'completed', conclusion: 'success', head_sha: candidate, started_at: now, completed_at: now,
    pull_requests: main ? [] : [pr] };
  const ci = { ...ok, name: 'verify', id: 10, app: { id: 2 }, check_suite: { id: 20 },
    details_url: 'https://github.com/example/test/actions/runs/9/job/8' };
  const sonar = { ...ok, id: 11, name: target.sonarCheck, app: { id: 3 },
    details_url: `https://sonarcloud.io/dashboard?id=sample&${main ? 'branch=main' : 'pullRequest=7'}` };
  const job = { ...ok, id: 8, run_id: 9, run_attempt: 1, name: 'verify', check_run_url: 'https://api.github.com/repos/example/test/check-runs/10',
    steps: [`Assert checkout ${candidate}`, 'Repository tests', `Cloud gate org/sample ${candidate}`].map((name, i) => ({ ...ok, name, number: i + 1 })) };
  const run = { ...ok, id: 9, workflow_id: 4, path: '.github/workflows/ci.yml', run_attempt: 1, repository: { id: 1 },
    head_repository: { id: 1 }, event: main ? 'push' : 'pull_request', head_branch: main ? 'main' : branch,
    check_suite_id: 20, run_started_at: now, updated_at: now };
  let reads = 0;
  const rows = [ci, sonar];
  async function read(path: string) {
    const suffix = path.slice('/repos/example/test'.length);
    if (!suffix) return { id: 1, full_name: target.name };
    if (suffix === '/pulls/7') return ++reads === 1 ? pr : final;
    if (suffix === '/branches/main') return { name: 'main', commit: { sha: candidate } };
    if (suffix.startsWith('/contents/')) return { type: 'file', sha: target.workflowBlob };
    if (suffix.startsWith(`/commits/${candidate}/check-runs?`)) return { total_count: rows.length, check_runs: rows };
    if (suffix === '/actions/jobs/8') return job;
    if (suffix === '/actions/runs/9') return run;
    if (suffix.startsWith('/actions/runs/9/attempts/1/jobs?')) return { total_count: 1, jobs: [job] };
    throw Error('unexpected path');
  }
  const final = structuredClone(pr);
  return { read, ci, sonar, job, run, final, rows };
}

test('draft and main require exact trusted completed evidence', async () => {
  assert.equal((await gate(snapshot().read, target, { pr: 7 })).sonarCheck, 11);
  assert.equal((await gate(snapshot(true).read, target, { main: candidate })).testCheck, 10);
  const corrupt: ((s: ReturnType<typeof snapshot>) => unknown)[] = [s => s.ci.head_sha = base, s => s.sonar.app.id++,
    s => s.job.steps[2].conclusion = 'skipped', s => s.job.steps[0].name = `Assert checkout ${base}`,
    s => s.final.head.sha = base, s => s.run.run_attempt++, s => s.run.workflow_id++, s => s.rows.push(s.ci),
    s => s.rows.pop(), s => s.sonar.status = 'pending', s => s.sonar.completed_at = '2000-01-01',
    s => s.sonar.details_url += '&pullRequest=8', s => s.ci.conclusion = 'timed_out', s => s.sonar.conclusion = 'cancelled'];
  for (const mutate of corrupt) {
    const s = snapshot();
    mutate(s);
    await assert.rejects(gate(s.read, target, { pr: 7 }));
  }
});

test('fresh plan, reconciliation and PR checks share the new base and head', async () => {
  const rev = { base: 'c'.repeat(40), head: 'd'.repeat(40), runId: 'fresh', ciBlob: target.workflowBlob };
  const intent = plan(target, rev);
  assert.equal(intent.branch, 'proofshift/ord-001-dddddddddddd');
  assert.equal(intent.authorized, false);
  assert.throws(() => plan(target, { ...rev, ciBlob: base }));
  const s = snapshot(false, rev);
  const read = async (path: string) => {
    if (path.endsWith('/branches/main')) return { commit: { sha: rev.base } };
    if (path.endsWith(`matching-refs/heads/${intent.branch}`)) return [{ ref: `refs/heads/${intent.branch}`, object: { sha: rev.head } }];
    if (path.includes(`:${intent.branch}&`)) return [{ number: 7 }];
    return s.read(path);
  };
  assert.equal((await reconcile(read, target, rev)).observed, 'matching_draft');
  assert.equal((await gate(read, target, { pr: 7 }, rev)).sha, rev.head);
  await assert.rejects(gate(snapshot().read, target, { pr: 7 }, rev));
  const bad = snapshot(false, rev);
  bad.final.base.sha = base;
  await assert.rejects(gate(bad.read, target, { pr: 7 }, rev));
});

test('private immutable pilot', { skip: !existsSync(`.proofshift-c1/ORD-001-${base}-appcontainer/ORD-001-29d32dc.bundle`) && 'private bundle unavailable' }, () => {
  assert.equal(localProof().disposition, pending);
});

test('synthetic temporary Git bundle, both evidence layouts and tampering without private state', t => {
  const cwd = mkdtempSync(resolve('.proofshift-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, 'init');
  for (const dir of ['src', 'test', 'fixtures']) mkdirSync(resolve(cwd, dir));
  function commit() {
    git(cwd, 'add', '.');
    git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
    return git(cwd, 'rev-parse', 'HEAD');
  }
  const issue = { id: 'ORD-001', controlledSample: true, source: 'Synthetic warehouse support',
    description: 'A picker receives the same order on consecutive batches. GET /orders?page=1&limit=3 then /orders?page=2&limit=3.',
    expected: '1001 through 1003, then 1004 through 1006, with no repeated IDs.', observed: 'Page two returns ORD-1003, ORD-1004 and ORD-1005.' };
  writeFileSync(resolve(cwd, 'fixtures/issues.json'), JSON.stringify([issue]));
  writeFileSync(resolve(cwd, implementation), '  : page;');
  const parent = commit();
  writeFileSync(resolve(cwd, implementation), '  : page * limit;');
  writeFileSync(resolve(cwd, regression), `import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from '../src/orders.ts';
test('ORD-001', () => {
  const result = request('/orders?page=2&limit=3');
  assert.deepEqual(result.body.items!.map(item => item.id), ['ORD-1004', 'ORD-1005', 'ORD-1006']);
});`);
  const head = commit();
  const bundle = resolve(cwd, 'test.bundle');
  git(cwd, 'bundle', 'create', bundle, 'HEAD');
  const proof = inspectBundle(bundle, head, parent);
  assert.throws(() => inspectBundle(bundle, head, base));
  const results = (red: boolean) => ['regression', 'suite', 'typecheck', 'build'].map((name, i) => ({ name, passed: true,
    exit: red && !i ? 1 : 0, reason: red && !i ? 'ERR_ASSERTION' : null, hash: 'a'.repeat(64) }));
  const common = { base: parent, head, brief: proof.brief, attempts: 1, disposition: pending, gate: 'not_run',
    test: { id: 'ORD-001', sha256: proof.sha256 }, sessions: ['trial', 'test', 'repair'].map(phase => ({ phase,
      session: phase, sessionId: phase, status: 'succeeded', exit: 0, accepted: true, resultHash: 'b'.repeat(64) })) };
  validateEvidence({ ...common, admission: { passed: true }, checks: [{ stage: 'preflight', before: results(true) },
    { attempt: 1, next: results(false) }, { stage: 'independent', before: results(true), after: results(false) }] }, proof);
  const probe = (session: string, passed: boolean) => ({ session, passed, hostControls: 2, reached: false, intact: true,
    native: { winsock: 10060, status: 0, cause: passed ? 2 : 0 }, checks: { network: 'ETIMEDOUT', control: 'allowed',
      read: 'ERR_ACCESS_DENIED', write: 'ERR_ACCESS_DENIED', protected: 'ERR_ACCESS_DENIED' } });
  const modern = { ...common, tree: proof.tree, runId: 'synthetic', incident: 'ORD-001', policy: { maxAdditionalSpendUsd: 0 },
    admissions: ['repair', 'verify'].map(stage => ({ stage, network: probe(`private-${stage}`, true), loopback: probe(`local-${stage}`, false) })),
    checks: ['preflight', 'repair', 'independent_base', 'independent_head'].map((stage, i) => ({ stage, attempt: i ? 1 : 0, results: results(i % 2 === 0) })) };
  validateEvidence(modern, proof);
  for (const bad of [{ ...modern, sessions: [] }, { ...modern, test: {} }, { ...modern, disposition: 'quarantined' }]) {
    assert.throws(() => validateEvidence(bad, proof));
  }
  for (const change of [{ native: { status: 0, winsock: 10060 } }, { reached: true }, { intact: false },
    { hostControls: 1 }, { checks: { ...modern.admissions[0].network.checks, network: 'allowed' } }]) {
    const copy = structuredClone(modern);
    Object.assign(copy.admissions[1].network, change);
    assert.throws(() => validateEvidence(copy, proof));
  }
  for (const mutation of [{ base }, { head: candidate }, { tree: base }, { incident: 'ORD-003' }]) {
    assert.throws(() => validateEvidence({ ...modern, ...mutation }, proof));
  }
  modern.admissions[0].loopback.hostControls = 0;
  assert.throws(() => validateEvidence(modern, proof));
  modern.admissions[0].loopback.hostControls = 2;
  modern.checks[3].results[1].passed = false;
  assert.throws(() => validateEvidence(modern, proof));
});

test('interrupted planning keeps intent; duplicate or closed PR quarantines', async () => {
  const intent = plan(target);
  const rows: { number: number }[] = [];
  const read = async (path: string) => {
    if (path.endsWith('/branches/main')) return { commit: { sha: base } };
    if (path.includes('matching-refs')) return [{ ref: `refs/heads/${branch}`, object: { sha: candidate } }];
    if (path.includes('/pulls?')) return rows;
    if (path.endsWith('/pulls/7')) return { state: 'closed' };
    return { id: 1, full_name: target.name };
  };
  await assert.rejects(reconcile(async () => { throw Error('timeout'); }, target));
  assert.deepEqual(await reconcile(read, target), { ...intent, observed: 'matching_branch' });
  rows.push({ number: 7 });
  await assert.rejects(reconcile(read, target));
  rows.push({ number: 8 });
  await assert.rejects(reconcile(read, target));
});

test('discovery deduplicates, drops inbound text and cannot admit a repair', async () => {
  const issue = { id: 8, number: 2, state: 'open', html_url: 'https://github.com/example/test/issues/2', title: 'untrusted text' };
  const queue = await discover(async path => {
    if (path.includes('/issues?')) return [issue, issue, { pull_request: {} }];
    if (path.includes('/actions/')) return { total_count: 0, workflow_runs: [] };
    return { id: 1, full_name: target.name };
  }, async () => ({ paging: { total: 1, pageIndex: 1 }, issues: [{ project: 'sample', status: 'OPEN', key: 'xyz' }] }), target);
  assert.equal(queue.length, 2);
  assert.ok(queue.every(row => 'authorization' in row && row.authorization === 'none'));
  assert.ok(!JSON.stringify(queue).includes('untrusted text'));
});
