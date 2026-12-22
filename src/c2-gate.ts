import { pilot, type Revision } from './c2-proof.ts';
import { id, identity, pages, valid, type Read, type Repo } from './c2-read.ts';

export const branchFor = (revision: Revision) => `proofshift/ord-001-${revision.head.slice(0, 12)}`;
export const branch = branchFor(pilot);
export function targetRevision(repo: Repo, revision: Revision) {
  if (revision.runId) valid(repo.workflow === 'ci.yml' && repo.workflowBlob === revision.ciBlob);
  return { base: revision.base, candidate: revision.head, branch: branchFor(revision) };
}
function one(rows: any[], predicate: (row: any) => boolean) {
  const matches = rows.filter(predicate);
  valid(matches.length === 1);
  return matches[0];
}
function success(row: any) {
  valid(row.status === 'completed' && row.conclusion === 'success');
}
function fresh(time: string, since: number) {
  const stamp = Date.parse(time);
  valid(typeof time === 'string' && stamp >= Math.max(since, Date.now() - 86400000) && stamp <= Date.now());
  return stamp;
}
function context(rows: any[], revision: Revision, pr?: number) {
  const { head: candidate, base } = revision;
  valid(Array.isArray(rows) && rows.length === (pr ? 1 : 0));
  if (pr) valid(rows[0].number === pr && rows[0].head.sha === candidate && rows[0].base.sha === base);
}
export function draft(p: any, repo: Repo, pr: number, revision = pilot) {
  const { base, candidate, branch } = targetRevision(repo, revision);
  valid(p.number === pr && p.state === 'open' && p.draft === true && p.merged === false &&
    p.head.repo.id === repo.id && p.base.repo.id === repo.id && p.head.ref === branch && p.base.ref === 'main' &&
    p.head.sha === candidate && p.base.sha === base);
}

// Single bounded snapshot, not a poll that can drift to a different head.
export async function gate(read: Read, repo: Repo, scope: { pr: number } | { main: string }, revision = pilot) {
  const { candidate, branch } = targetRevision(repo, revision);
  const pr = 'pr' in scope ? scope.pr : undefined;
  const sha = 'main' in scope ? scope.main : candidate;
  valid(/^[a-f0-9]{40}$/.test(sha) && (!('pr' in scope) || id(pr)));
  const root = `/repos/${repo.name}`;
  await identity(read, repo);
  async function snapshot() {
    if (!pr) {
      const main = await read(`${root}/branches/main`);
      valid(main.name === 'main' && main.commit.sha === sha);
      return { since: 0, workflowRef: sha };
    }
    const p = await read(`${root}/pulls/${pr}`);
    draft(p, repo, pr, revision);
    valid(typeof p.merge_commit_sha === 'string' && /^[a-f0-9]{40}$/.test(p.merge_commit_sha));
    return { since: Date.parse(p.created_at), workflowRef: p.merge_commit_sha };
  }
  const start = await snapshot();
  const path = `.github/workflows/${repo.workflow}`;
  // pull_request loads workflow code from the merge ref, not necessarily the head.
  for (const ref of new Set([sha, start.workflowRef])) {
    const file = await read(`${root}/contents/${path}?ref=${ref}`);
    valid(file.type === 'file' && file.sha === repo.workflowBlob);
  }
  const checks = await pages(read, `${root}/commits/${sha}/check-runs?filter=all`, 'check_runs');
  function checked(name: string, app: number) {
    const check = one(checks, c => c.name === name);
    valid(check.app.id === app && check.head_sha === sha && id(check.id));
    success(check);
    context(check.pull_requests, revision, pr);
    fresh(check.completed_at, fresh(check.started_at, start.since));
    return check;
  }
  const ci = checked(repo.job, repo.actionsApp);
  const sonar = checked(repo.sonarCheck, repo.sonarApp);
  const link = new URL(sonar.details_url);
  const query = new URLSearchParams({ id: repo.project, ...(pr ? { pullRequest: String(pr) } : { branch: 'main' }) });
  link.searchParams.sort();
  query.sort();
  valid(link.href === `https://sonarcloud.io/dashboard?${query}` && ci.id !== sonar.id);

  const jobId = Number(String(ci.details_url).split('/').at(-1));
  valid(id(jobId));
  const job = await read(`${root}/actions/jobs/${jobId}`);
  success(job);
  valid(ci.details_url === `https://github.com/${repo.name}/actions/runs/${job.run_id}/job/${jobId}` &&
    job.id === jobId && job.name === repo.job && job.head_sha === sha && id(job.run_id) && id(job.run_attempt) &&
    job.check_run_url === `https://api.github.com${root}/check-runs/${ci.id}`);
  const runPath = `${root}/actions/runs/${job.run_id}`;
  async function currentRun() {
    const run = await read(runPath);
    success(run);
    valid(run.id === job.run_id && run.run_attempt === job.run_attempt && run.workflow_id === repo.workflowId &&
      run.path === path && run.repository.id === repo.id && run.head_repository.id === repo.id && run.head_sha === sha &&
      run.event === (pr ? 'pull_request' : 'push') && run.head_branch === (pr ? branch : 'main') &&
      id(run.check_suite_id) && run.check_suite_id === ci.check_suite.id);
    context(run.pull_requests, revision, pr);
    const attemptStart = fresh(run.run_started_at, start.since);
    fresh(run.updated_at, attemptStart);
    fresh(ci.started_at, attemptStart);
    fresh(sonar.started_at, attemptStart);
  }
  await currentRun();
  const jobs = await pages(read, `${runPath}/attempts/${job.run_attempt}/jobs`, 'jobs');
  valid(one(jobs, j => j.name === repo.job).id === jobId);
  // These exact steps are a contract with the operator-reviewed, blob-pinned workflow.
  let last = 0;
  for (const name of [`Assert checkout ${sha}`, 'Repository tests', `Cloud gate ${repo.organization}/${repo.project} ${sha}`]) {
    const step = one(job.steps, s => s.name === name);
    success(step);
    valid(id(step.number) && step.number > last);
    last = step.number;
  }
  await currentRun();
  const end = await snapshot();
  valid(end.since === start.since && end.workflowRef === start.workflowRef);
  return { disposition: 'verified', repoId: repo.id, sha, pr, run: job.run_id, attempt: job.run_attempt,
    testCheck: ci.id, sonarCheck: sonar.id, link: link.href, observed: new Date().toISOString() };
}
