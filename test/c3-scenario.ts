import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, linkSync, unlinkSync } from 'node:fs';
import { localProof } from '../src/c2-proof.ts';
import { plan } from '../src/c2.ts';
import { operator } from '../src/c3.ts';
import type { Connect } from '../src/c3-provider.ts';

// Loaded exclusively by the synthetic C2b child, with a new process per operation.
const stage = process.argv[5];
assert.deepEqual(process.argv.slice(3, 5), ['publisher', 'c3']);
assert.ok(['branch', 'draft', 'watch'].includes(stage));
assert.match(readFileSync('synthetic-root', 'utf8'), /^[a-f0-9]{40}$/);
const proof = localProof('c1d');
assert.ok('ciBlob' in proof);
const { base, head, ciBlob } = proof;
const target = { name: 'example/test', id: 1, project: 'sample', organization: 'org', actionsApp: 2, sonarApp: 3,
  workflow: 'ci.yml', workflowId: 4, workflowBlob: ciBlob, job: 'verify', sonarCheck: 'Quality Gate' };
const config = { github: 'api.github.com', sonar: 'sonarcloud.io', target,
  platform: { ...target, id: 5, project: 'platform', name: 'example/platform' } };
const receipt = plan(target, proof);
const { branch } = receipt;
const approved = '.proofshift-c2/approved.json';
const file = `.proofshift-c2/${receipt.intent}.json`;
const root = '.git/proofshift-ord';
const journal = `${root}/c3-1-${head.slice(0, 12)}`;
const now = new Date().toISOString();
const pr = { number: 7, created_at: now, state: 'open', draft: true, merged: false, merge_commit_sha: 'b'.repeat(40),
  head: { repo: target, ref: branch, sha: head }, base: { repo: target, ref: 'main', sha: base } };
const ok = { status: 'completed', conclusion: 'success', head_sha: head, started_at: now, completed_at: now, pull_requests: [pr] };
const ci = { ...ok, name: 'verify', id: 10, app: { id: 2 }, check_suite: { id: 20 },
  details_url: 'https://github.com/example/test/actions/runs/9/job/8' };
const sonar = { ...ok, name: target.sonarCheck, id: 11, app: { id: 3 },
  details_url: 'https://sonarcloud.io/dashboard?id=sample&pullRequest=7' };
const job = { ...ok, id: 8, run_id: 9, run_attempt: 1, name: 'verify', check_run_url: 'https://api.github.com/repos/example/test/check-runs/10',
  steps: [`Assert checkout ${head}`, 'Repository tests', `Cloud gate org/sample ${head}`].map((name, i) => ({ ...ok, name, number: i + 1 })) };
const run = { ...ok, id: 9, workflow_id: 4, path: '.github/workflows/ci.yml', run_attempt: 1, repository: target,
  head_repository: target, event: 'pull_request', head_branch: branch, check_suite_id: 20, run_started_at: now, updated_at: now };
let delayed = true;
let invisible = false;
let conflict = false;
let privateRepo = true;
function accepted(code: string) {
  appendFileSync('sends', code);
  process.kill(process.pid, 'SIGKILL');
}
const provider: Connect = () => ({
  async push() { accepted('B'); }, async open() { accepted('D'); },
  async read(path) {
    const suffix = path.slice('/repos/example/test'.length);
    if (!suffix) return { id: 1, full_name: target.name, private: privateRepo, default_branch: 'main' };
    if (suffix === '/branches/main') return { name: 'main', commit: { sha: base } };
    if (suffix === '/actions/workflows/4') return { id: 4, state: 'active', path: run.path };
    if (suffix.startsWith('/contents/')) return { type: 'file', sha: ciBlob };
    if (suffix.endsWith(`matching-refs/heads/${branch}`)) {
      if (stage === 'branch' || stage === 'draft' && (delayed || invisible)) return [];
      return [{ ref: `refs/heads/${branch}`, object: { sha: head } }];
    }
    if (suffix.startsWith('/pulls?')) {
      const visible = stage === 'watch' && !delayed && !invisible;
      delayed = false;
      return conflict ? [pr, pr] : visible ? [pr] : [];
    }
    if (suffix === '/pulls/7') return pr;
    if (suffix.startsWith(`/commits/${head}/check-runs?`)) return { total_count: 2, check_runs: [ci, sonar] };
    if (suffix === '/actions/jobs/8') return job;
    if (suffix === '/actions/runs/9') return run;
    if (suffix.startsWith('/actions/runs/9/attempts/1/jobs?')) return { total_count: 1, jobs: [job] };
    throw Error('synthetic-secret');
  }
});
if (stage === 'branch') {
  mkdirSync('.proofshift-c2');
  writeFileSync(approved, JSON.stringify(config));
  writeFileSync(file, JSON.stringify(receipt));
  const preview = await operator(['preview'], provider);
  assert.ok('operations' in preview && preview.operations);
  const grants = preview.operations.map(e => e.grant);
  writeFileSync('grants', JSON.stringify(grants));
  for (const args of [[], ['publish'], ['preview', ...grants], ['publish', '0'.repeat(64)], ['publish', grants[1]]]) {
    assert.equal((await operator(args, provider)).disposition, 'blocked');
  }
  const publish = () => operator(['publish', ...grants], provider);
  writeFileSync(approved, JSON.stringify(config) + '\n');
  assert.equal((await publish()).disposition, 'blocked');
  writeFileSync(approved, JSON.stringify(config));
  privateRepo = false;
  assert.equal((await publish()).disposition, 'blocked');
  privateRepo = true;
  const error = await operator(['publish', ...grants], () => { throw Error('synthetic-secret'); });
  assert.equal(error.disposition, 'blocked');
  assert.doesNotMatch(JSON.stringify(error), /synthetic-secret/);
}
const args = ['publish', ...JSON.parse(readFileSync('grants', 'utf8'))];
if (stage !== 'branch') {
  invisible = true;
  assert.equal((await operator(args, provider)).disposition, 'blocked');
  invisible = false;
  delayed = true;
}
if (stage !== 'watch') assert.fail(JSON.stringify(await operator(args, provider)));
assert.equal((await operator(args, provider)).disposition, 'local_pass_pending_sonar');
conflict = true;
assert.equal((await operator(args, provider)).disposition, 'blocked');
conflict = false;
pr.state = 'closed';
assert.equal((await operator(args, provider)).disposition, 'blocked');
pr.state = 'open';
linkSync(`${journal}/open_draft.json`, 'alias');
try { assert.equal((await operator(args, provider)).disposition, 'blocked'); }
finally { unlinkSync('alias'); }
const watch = () => operator(['watch'], provider);
for (const bad of [{ started_at: '2000-01-01' }, { conclusion: 'failure' }, { head_sha: base }]) {
  Object.assign(sonar, ok, bad);
  assert.equal((await watch()).disposition, 'blocked');
}
assert.ok(!readdirSync(root).some(n => n.startsWith('c3-verified-')));
Object.assign(sonar, ok);
const result = await watch();
assert.equal(result.disposition, 'verified');
assert.equal(readFileSync(file, 'utf8'), JSON.stringify(receipt));
console.log(JSON.stringify(result));
