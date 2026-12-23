import { execFile } from 'node:child_process';
import { get } from 'node:https';
import { setTimeout as wait } from 'node:timers/promises';
import { githubUrl, id, identity, pages, valid, type Read, type Repo, type approve } from './c2-read.ts';
import { draft, gate, targetRevision } from './c2-gate.ts';
import { localProof, pending } from './c2-proof.ts';
import { digest } from './workflow.ts';

export type Config = ReturnType<typeof approve>;
export type Audit = (event: string, source: string, attempt?: number) => void;
const limit = 8 * 1024 * 1024;
const utc = () => new Date().toISOString();
const sha = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
export function github(repo: Repo): Read {
  return async path => {
    valid(process.platform === 'win32');
    const url = githubUrl(repo, path);
    const { SystemRoot, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP } = process.env;
    const out = await new Promise<string>((ok, fail) => {
      const child = execFile('C:\\Program Files\\GitHub CLI\\gh.exe',
        ['api', '--hostname', 'github.com', '--method', 'GET', url.pathname + url.search], {
          shell: false, windowsHide: true, encoding: 'utf8', timeout: 10000, maxBuffer: limit,
          env: { SystemRoot, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP,
            PATH: 'C:\\Windows\\System32;C:\\Windows', GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1',
            GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' }
        }, (error, stdout) => error ? fail(Error()) : ok(stdout));
      child.stdin?.on('error', () => fail(Error())).end();
    });
    return JSON.parse(out);
  };
}

function cloud(repo: Repo, page: number) {
  const query = new URLSearchParams({ organization: repo.organization, componentKeys: repo.project,
    resolved: 'false', statuses: 'OPEN', ps: '100', p: String(page) });
  return new Promise<any>((ok, fail) => {
    const req = get(`https://sonarcloud.io/api/issues/search?${query}`, {
      agent: false, signal: AbortSignal.timeout(10000), headers: { Accept: 'application/json' }
    }, res => {
      res.on('error', fail);
      if (res.statusCode !== 200) { res.destroy(); fail(Error()); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) res.destroy(Error()); else chunks.push(chunk);
      });
      res.on('end', () => {
        try { valid(res.complete); ok(JSON.parse(Buffer.concat(chunks).toString())); } catch { fail(Error()); }
      });
    });
    req.on('error', fail);
  });
}

class Unavailable extends Error {}
function bounded(source: string, audit: Audit, transport: Read): Read {
  const until = performance.now() + 75000;
  return async path => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (performance.now() >= until) break;
      audit(attempt === 1 ? 'read' : 'retry', source, attempt);
      try { return await transport(path); } catch {
        audit('read_failed', source, attempt);
        if (attempt < 3) await wait(250 * 2 ** (attempt - 1));
      }
    }
    throw new Unavailable();
  };
}
function scoped(repo: Repo, privateRepo: boolean, read: Read): Read {
  return async path => {
    const row = await read(path);
    if (path === `/repos/${repo.name}`) valid(row.private === privateRepo && row.default_branch === 'main' &&
      row.archived === false && row.disabled === false);
    return row;
  };
}
export function checkState(rows: any[], name: string, app: number, head: string) {
  const matches = rows.filter(c => c.name === name);
  if (!matches.length) return { state: 'missing' };
  const [c] = matches;
  if (matches.length !== 1 || c.app?.id !== app || c.head_sha !== head || !id(c.id)) return { state: 'ambiguous' };
  const time = typeof c.completed_at === 'string' ? Date.parse(c.completed_at) : Number.NaN;
  const state = c.status !== 'completed' ? 'pending' : !(time <= Date.now()) ? 'unknown' :
    time < Date.now() - 86400000 ? 'stale' : c.conclusion === 'success' ? 'success' :
    c.conclusion === 'failure' ? 'failure' : 'unknown';
  return { id: c.id as number, state, completed: Number.isFinite(time) ? new Date(time).toISOString() : null };
}
async function checks(read: Read, repo: Repo, head: string) {
  valid(sha(head));
  const rows = await pages(read, `/repos/${repo.name}/commits/${head}/check-runs?filter=all`, 'check_runs');
  return { head, ci: checkState(rows, repo.job, repo.actionsApp, head),
    sonar: checkState(rows, repo.sonarCheck, repo.sonarApp, head) };
}

type Incident = { key: string; source: string; sourceId: string | number; number?: number; disposition: 'human_review'; authorization: 'none' };
export async function incidents(read: Read, repo: Repo, kind: 'issues' | 'actions', source: string) {
  const issues = kind === 'issues';
  const root = `/repos/${repo.name}`;
  const rows = issues ? await pages(read, `${root}/issues?state=open`) :
    await pages(read, `${root}/actions/runs?status=failure`, 'workflow_runs');
  const found = new Map<string, Incident>();
  for (const row of rows) {
    if (issues && Object.hasOwn(row, 'pull_request')) continue;
    valid(id(row.id));
    if (issues) valid(id(row.number) && row.state === 'open' && row.html_url === `https://github.com/${repo.name}/issues/${row.number}`);
    else valid(row.repository.id === repo.id && row.status === 'completed' && row.conclusion === 'failure' &&
      row.html_url === `https://github.com/${repo.name}/actions/runs/${row.id}`);
    const key = digest(`${repo.id}:${kind}:${row.id}`);
    found.set(key, { key, source, sourceId: row.id, ...(issues ? { number: row.number } : {}), disposition: 'human_review', authorization: 'none' });
  }
  return [...found.values()];
}

async function findings(repo: Repo, audit: Audit) {
  const source = 'platform.sonar';
  const read = bounded(source, audit, async p => cloud(repo, Number(p)));
  const found = new Map<string, Incident>();
  let total: number | undefined;
  for (let p = 1; p <= 10; p++) {
    const data = await read(String(p));
    total ??= data.paging.total;
    valid(Number.isSafeInteger(total) && data.paging.total === total && data.paging.pageIndex === p &&
      Array.isArray(data.issues) && data.issues.length <= 100);
    for (const row of data.issues) {
      valid(row.project === repo.project && row.status === 'OPEN' && !row.resolution &&
        typeof row.key === 'string' && /^[\w-]{1,128}$/.test(row.key));
      const sourceId = digest(row.key);
      const key = digest(`${repo.id}:sonar:${sourceId}`);
      found.set(key, { key, sourceId, source, disposition: 'human_review', authorization: 'none' });
    }
    if (found.size === total) return [...found.values()];
    valid(data.issues.length === 100);
  }
  throw Error();
}

export async function isolate<T>(source: string, work: () => Promise<T>) {
  try { return { source, data: await work(), at: utc(), failure: null }; }
  catch (e) { return { source, data: null, at: utc(), failure: e instanceof Unavailable ? 'unavailable_or_timeout' : 'unsafe_or_incomplete' }; }
}
async function observe<T>(source: string, work: () => Promise<T>, audit: Audit) {
  const result = await isolate(source, work);
  audit(result.failure ?? 'observed', source);
  return result;
}
export type Discovery = Array<{ source: string; at: string; failure: string | null;
  data: Incident[] | Awaited<ReturnType<typeof checks>> | null }>;
export async function discover(config: Config, audit: Audit): Promise<Discovery> {
  const tasks = (['platform', 'target'] as const).flatMap(role => {
    const repo = config[role];
    return (['issues', 'actions', 'main'] as const).map(kind => {
      const source = `${role}.${kind}`;
      return observe(source, async () => {
        const read = scoped(repo, role === 'target', bounded(source, audit, github(repo)));
        await identity(read, repo);
        if (kind !== 'main') return incidents(read, repo, kind, source);
        async function main() {
          const row = await read(`/repos/${repo.name}/branches/main`);
          valid(row.name === 'main' && sha(row.commit.sha));
          return row.commit.sha as string;
        }
        const snapshot = await checks(read, repo, await main());
        valid(await main() === snapshot.head);
        return snapshot;
      }, audit);
    });
  });
  return Promise.all([...tasks, observe('platform.sonar', () => findings(config.platform, audit), audit)]);
}

export function review(rows: Discovery) {
  const held = rows.flatMap(r => Array.isArray(r.data) ? r.data.map(i => i.key) : []);
  try {
    const proof = localProof('c1d');
    valid('runId' in proof && proof.runId && proof.format === 'c1d' && proof.disposition === pending);
    const { base, head, test, evidence, ciBlob } = proof;
    return { held, candidate: { base, head, test, evidence, ciBlob, runId: proof.runId,
      regression: 'ORD-001', independentBase: 'red', independentHead: 'green', disposition: proof.disposition } };
  } catch { return { held, candidate: null }; }
}
export type Review = ReturnType<typeof review>;
export type Verification = {
  status: string;
  candidate?: { source: string; data: Awaited<ReturnType<typeof checks>> | null; at: string; failure: string | null };
  gate?: { pr: number; run: number; attempt: number; testCheck: number; sonarCheck: number; sha: string; observed: string };
};
export async function verify(repo: Repo, repair: Review, audit: Audit): Promise<Verification> {
  const revision = repair.candidate;
  if (!revision) return { status: 'local_proof_blocked' };
  function pinned() {
    const proof = localProof('c1d');
    valid('runId' in proof && proof.runId === revision!.runId && proof.base === revision!.base &&
      proof.head === revision!.head && proof.evidence === revision!.evidence && proof.test === revision!.test &&
      proof.ciBlob === revision!.ciBlob && proof.disposition === pending);
  }
  try { pinned(); } catch { return { status: 'local_proof_changed' }; }
  const make = (source: string) => scoped(repo, true, bounded(source, audit, github(repo)));
  const observation = isolate('candidate', async () => {
    const read = make('candidate');
    await identity(read, repo);
    return checks(read, repo, revision.head);
  });
  const read = make('draft');
  const root = `/repos/${repo.name}`;
  let reason = 'scope_or_revision_conflict';
  async function current() {
    const { branch } = targetRevision(repo, revision!);
    await identity(read, repo);
    const main = await read(`${root}/branches/main`);
    valid(main.name === 'main' && main.commit.sha === revision!.base);
    const pulls = await pages(read, `${root}/pulls?state=all&head=${repo.name.split('/')[0]}:${branch}`);
    reason = pulls.length ? 'ambiguous_or_not_matching_draft' : 'missing_draft';
    valid(pulls.length === 1 && id(pulls[0].number));
    const pr: number = pulls[0].number;
    const p = pulls[0];
    valid(p.state === 'open' && p.draft === true && p.head.sha === revision!.head && p.base.sha === revision!.base &&
      p.head.ref === branch && p.base.ref === 'main' && p.head.repo.id === repo.id && p.base.repo.id === repo.id);
    draft(await read(`${root}/pulls/${pr}`), repo, pr, revision!);
    const refs = await read(`${root}/git/matching-refs/heads/${branch}`);
    valid(Array.isArray(refs) && refs.length === 1 && refs[0].ref === `refs/heads/${branch}` &&
      refs[0].object.sha === revision!.head);
    return pr;
  }
  try {
    const pr = await current();
    reason = 'exact_gate_incomplete_or_stale';
    const { run, attempt, testCheck, sonarCheck, sha, observed } = await gate(read, repo, { pr }, revision);
    const candidate = await observation;
    reason = 'snapshot_changed';
    valid(await current() === pr);
    reason = 'snapshot_changed';
    valid(sha === revision.head && candidate.data && candidate.data.ci.id === testCheck &&
      candidate.data.sonar.id === sonarCheck && candidate.data.ci.state === 'success' && candidate.data.sonar.state === 'success');
    reason = 'local_proof_changed';
    pinned();
    return { status: 'pr_verified', candidate, gate: { pr, run, attempt, testCheck, sonarCheck, sha, observed } };
  } catch (e) {
    return { status: e instanceof Unavailable ? 'draft_read_unavailable' : reason, candidate: await observation };
  }
}

