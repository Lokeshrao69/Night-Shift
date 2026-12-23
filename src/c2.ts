import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { safeDirectory } from './c1-state.ts';
import { pilot, localProof, pending, type Revision } from './c2-proof.ts';
import { approve, id, identity, pages, reader, valid, type Read, type Repo } from './c2-read.ts';
import { targetRevision, draft, gate } from './c2-gate.ts';
import { discover } from './c2-discovery.ts';
import { digest, save } from './workflow.ts';

const root = resolve('.proofshift-c2');
export function plan(repo: Repo, revision = pilot) {
  const { base, candidate, branch } = targetRevision(repo, revision);
  const scope = { repo: repo.name, repoId: repo.id, base, baseRef: 'main', branch, candidate, draft: true,
    ...(revision.runId ? { runId: revision.runId, ciBlob: revision.ciBlob } : {}) };
  return { ...scope, intent: digest(JSON.stringify(scope)), disposition: pending, authorized: false };
}

// Read-only conflict check. This module deliberately has no write transport.
export async function reconcile(read: Read, repo: Repo, revision = pilot) {
  const { base, candidate, branch } = targetRevision(repo, revision);
  await identity(read, repo);
  const path = `/repos/${repo.name}`;
  valid((await read(`${path}/branches/main`)).commit.sha === base);
  const refs = await read(`${path}/git/matching-refs/heads/${branch}`);
  const pulls = await pages(read, `${path}/pulls?state=all&head=${repo.name.split('/')[0]}:${branch}`);
  valid(Array.isArray(refs) && refs.length <= 1 && pulls.length <= 1);
  if (refs.length) valid(refs[0].ref === `refs/heads/${branch}` && refs[0].object.sha === candidate);
  if (pulls.length) {
    valid(refs.length && id(pulls[0].number));
    const p = await read(`${path}/pulls/${pulls[0].number}`);
    draft(p, repo, pulls[0].number, revision);
  }
  return { ...plan(repo, revision), observed: pulls.length ? 'matching_draft' : refs.length ? 'matching_branch' : 'absent' };
}

// Offline only. The caller must retain the returned journal BEFORE handing off
// an intent. A lost response is indistinguishable from success until reconciled.
type Operation = 'create_bot_branch' | 'open_draft';
type DraftGrant = { repoId: number; base: string; branch: string; head: string; evidence: string; operation: Operation };
export function operationKey(intent: string, grant: DraftGrant) {
  const { repoId, base, branch, head, evidence, operation } = grant;
  return digest(JSON.stringify({ plan: intent, repoId, base, branch, head, evidence, operation }));
}
export async function draftStep(read: Read, config: unknown, journal: readonly string[], grant?: DraftGrant) {
  const repo = approve(config).target;
  const proof = localProof('c1d');
  valid(proof.format === 'c1d' && 'runId' in proof && proof.runId && proof.head !== proof.base && proof.disposition === pending);
  const snapshot = await reconcile(read, repo, proof);
  const scope = { repoId: repo.id, base: proof.base, branch: snapshot.branch, head: proof.head, evidence: proof.evidence };
  const key = (operation: Operation) => operationKey(snapshot.intent, { ...scope, operation });
  const branch = key('create_bot_branch');
  const draft = key('open_draft');
  valid(Array.isArray(journal) && [[], [branch], [draft], [branch, draft]].some(history =>
    history.length === journal.length && history.every((intent, i) => intent === journal[i])));
  if (snapshot.observed === 'matching_draft') return { state: 'reconciled', journal } as const;
  if (journal.includes(draft) || (snapshot.observed === 'absent' && journal.includes(branch))) {
    return { state: 'ambiguous', journal } as const;
  }
  const operation: Operation = snapshot.observed === 'absent' ? 'create_bot_branch' : 'open_draft';
  const intent = key(operation);
  if (!grant) return { state: 'awaiting_approval', operation, intent, journal } as const;
  valid(grant.operation === operation && grant.repoId === scope.repoId && grant.base === scope.base &&
    grant.branch === scope.branch && grant.head === scope.head && grant.evidence === scope.evidence);
  return { state: 'intent_recorded', operation, intent, journal: [...journal, intent] } as const;
}

export async function operator(args: string[]) {
  const fresh = args.at(-1) === 'c1d';
  if (fresh) args = args.slice(0, -1);
  const [command, arg] = args;
  let reason = 'expected status [c1d], preflight, plan, read-state, discover, verify PR_NUMBER or main SHA';
  let disposition = 'blocked';
  try {
    valid(!fresh || ['status', 'plan', 'read-state', 'verify'].includes(command));
    const format = fresh ? 'c1d' : 'pilot';
    if (command === 'status' && args.length === 1) {
      reason = 'missing or invalid local evidence';
      return localProof(format);
    }
    valid(args.length === 1 && ['preflight', 'plan', 'read-state', 'discover'].includes(command) ||
      args.length === 2 && (command === 'verify' && /^[1-9]\d*$/.test(arg) && id(Number(arg)) || command === 'main' && /^[a-f0-9]{40}$/.test(arg)));
    reason = 'missing or unapproved .proofshift-c2/approved.json; check both repository, host, workflow and Cloud allowlists';
    if (fresh) safeDirectory(root, true);
    const config = approve(JSON.parse(readFileSync(resolve(root, 'approved.json'), 'utf8')));
    if (command === 'preflight') return { disposition: 'configured_offline' };
    const repo = command === 'main' ? config.platform : config.target;
    let revision: Revision = pilot;
    if (command !== 'main' && command !== 'discover') {
      reason = 'invalid pinned proof or target workflow';
      revision = localProof(format);
      targetRevision(repo, revision);
      disposition = pending;
    }
    if (command === 'plan') {
      const receipt = plan(repo, revision);
      const path = resolve(root, `${receipt.intent}.json`);
      reason = 'intent conflict or receipt unavailable';
      if (existsSync(path)) valid(readFileSync(path, 'utf8') === JSON.stringify(receipt));
      else save(path, receipt);
      return receipt;
    }
    reason = 'operator read credentials unavailable';
    const gh = reader('api.github.com', repo, process.env.C2_GITHUB_READ!);
    if (command === 'discover') {
      const cloud = reader('sonarcloud.io', repo, process.env.C2_CLOUD_READ!);
      reason = 'incomplete discovery';
      const queue = await discover(gh, cloud, repo);
      save(resolve(root, `review-${repo.id}.json`), queue);
      return { disposition: 'human_review', count: queue.length };
    }
    if (command === 'read-state') {
      reason = 'remote state ambiguous or conflicting; quarantine';
      return await reconcile(gh, repo, revision);
    }
    reason = 'incomplete or conflicting exact-revision gate evidence';
    const result = await gate(gh, repo, command === 'verify' ? { pr: Number(arg) } : { main: arg }, revision);
    save(resolve(root, `gate-${repo.id}-${result.sha}-${result.sonarCheck}.json`), result);
    return result;
  } catch { return { disposition, reason }; }
}

if (import.meta.main) {
  const result = await operator(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if ('reason' in result) process.exitCode = 1;
}
