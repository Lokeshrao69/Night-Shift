import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { base, implementation, regression, type investigate } from './c1-investigator.ts';
import { blob, git, patch, read, validateTest, type runChecks } from './c1-verifier.ts';
import type { trial } from './c1-admission.ts';
import type { worker } from './c1-worker.ts';
import { digest, readCheckpoint, save, writeAtomic } from './workflow.ts';

export const root = resolve('.proofshift-c1');
export const state = resolve(root, 'c1d');
export const file = (name: string) => resolve(state, name);
export const repo = file('sample');
export const checkpoint = file('checkpoint.json');
export const ref = 'refs/proofshift/candidate';
export const bundle = resolve(root, 'orders.bundle');
export const tools = resolve(root, 'toolchain/node_modules');
const paths = [regression, implementation];
type Brief = ReturnType<typeof investigate>[number];
type Probe = Awaited<ReturnType<typeof trial>>;
type Receipt = Awaited<ReturnType<typeof worker>>['evidence'];
type Checks = ReturnType<typeof runChecks>;
export type Run = {
  runId: string; at: string; base: string; paths: string[]; incident: string;
  brief?: Brief; rejected?: Brief; configHash?: string;
  admissions: { stage: string; loopback: Probe; network?: Probe }[];
  sessions: Receipt[]; attempts: number; frozen?: string;
  checks: { stage: string; attempt: number; results: Checks }[];
  candidate?: { head: string; tree: string; sourceHash: string; expression: string };
  trace: { event: string; at: string }[]; pending?: string;
  terminal?: { disposition: 'local_pass_pending_sonar' | 'quarantined'; reason: string; runtimeMs: number; recovery: boolean };
};
export class Refusal extends Error {}
export function requireState(value: unknown, reason: string): asserts value {
  if (!value) throw new Refusal(reason);
}

// Reject redirection before opening a private receipt, traversing Git metadata,
// or letting a tool write through a pre-existing link. One trusted local writer.
export function safeDirectory(path: string, recursive = false) {
  const info = lstatSync(path);
  requireState(info.isDirectory() && !info.isSymbolicLink(), 'unsafe_directory');
  if (!recursive) return;
  for (const name of readdirSync(path)) {
    const child = resolve(path, name);
    const stat = lstatSync(child);
    if (stat.isDirectory()) safeDirectory(child, true);
    else requireState(stat.isFile() && stat.nlink === 1, 'unsafe_link_or_special_file');
  }
}
export function persist(run: Run, event: string, pending?: string) {
  run.pending = pending;
  run.trace.push({ event, at: new Date().toISOString() });
  save(file('run.json'), { run, checksum: digest(JSON.stringify(run)) });
}
export function intent(run: Run, key: string) {
  persist(run, `intent:${run.runId}:${key}`, key);
}
export function createRun(): Run {
  mkdirSync(state, { mode: 0o700 });
  const run: Run = { runId: randomUUID(), at: new Date().toISOString(), base, paths,
    incident: 'ORD-001', admissions: [], sessions: [], attempts: 0, checks: [], trace: [] };
  intent(run, 'clone');
  return run;
}
export function loadRun(): Run {
  requireState(existsSync(state), 'missing_recovery_directory');
  safeDirectory(state, true);
  requireState(existsSync(file('run.json')), 'missing_run_manifest');
  const { run, checksum } = JSON.parse(read(state, 'run.json'));
  requireState(run && checksum === digest(JSON.stringify(run)), 'manifest_checksum_mismatch');
  requireState(run.base === base && run.incident === 'ORD-001' && JSON.stringify(run.paths) === JSON.stringify(paths) &&
    /^[a-f0-9-]{36}$/.test(run.runId) && Number.isFinite(Date.parse(run.at)) &&
    Number.isInteger(run.attempts) && run.attempts >= 0 && run.attempts <= 2, 'invalid_run_identity');
  return run;
}
export function input(run: Run) {
  return JSON.stringify({ runId: run.runId, base, brief: run.brief });
}
export function frozenBytes(run: Run) {
  requireState(existsSync(file('frozen.txt')) && existsSync(file('hash.json')), 'missing_frozen_test');
  const bytes = readFileSync(file('frozen.txt'));
  const text = bytes.toString('utf8');
  requireState(bytes.equals(Buffer.from(text)) && validateTest(text) && digest(text) === run.frozen &&
    read(state, 'hash.json') === JSON.stringify(run.frozen), 'frozen_test_mismatch');
  return text;
}
export function allPassed(results: Checks) {
  return results.map(r => r.name).join() === 'regression,suite,typecheck,build' && results.every(r => r.passed);
}
export function validateCandidate(run: Run) {
  const candidate = run.candidate;
  requireState(candidate && /^[a-f0-9]{40}$/.test(candidate.head) && /^[a-f0-9]{40}$/.test(candidate.tree), 'missing_candidate');
  const { head, tree, sourceHash, expression } = candidate;
  requireState(existsSync(resolve(repo, '.git/config')) && digest(read(repo, '.git/config')) === run.configHash, 'clone_config_mismatch');
  requireState(git(repo, 'rev-parse', '--verify', ref) === head && git(repo, 'rev-list', '--parents', '-1', head) === `${head} ${base}` &&
    git(repo, 'rev-parse', `${head}^{tree}`) === tree, 'candidate_identity_mismatch');
  requireState(git(repo, 'diff', '--no-renames', '--name-status', base, head) === `M\t${implementation}\nA\t${regression}` &&
    git(repo, 'ls-tree', head, '--', ...paths).split('\n').every(row => row.startsWith('100644 blob ')), 'candidate_diff_mismatch');
  const text = frozenBytes(run);
  const source = patch(blob(repo, base, implementation).toString('utf8'), expression);
  requireState(digest(source) === sourceHash && blob(repo, head, implementation).equals(Buffer.from(source)) &&
    blob(repo, head, regression).equals(Buffer.from(text)), 'candidate_bytes_mismatch');
  return { source, text, head };
}

export function requireReady(run: Run) {
  requireState(run.brief?.disposition === 'admitted' && run.brief.id === run.incident && run.brief.base === base &&
    JSON.stringify(run.brief.files) === JSON.stringify(paths) && read(state, 'ORD-001.json') === JSON.stringify(run.brief) &&
    read(state, 'ORD-003.json') === JSON.stringify(run.rejected), 'brief_mismatch');
  requireState(existsSync(checkpoint), 'missing_checkpoint');
  let saved;
  try { saved = readCheckpoint(checkpoint, input(run)); }
  catch { throw new Refusal('checkpoint_identity_or_checksum_mismatch'); }
  const progress = `${saved.completedNodeIds.join()}:${saved.nextNodeIds.join()}`;
  requireState(saved.phase === 'after_superstep' && ['triage:repair', 'triage,repair:verify'].includes(progress), 'unexpected_checkpoint');
  requireState(run.attempts >= 1 && run.sessions.map(s => s.phase).join() === ['trial', 'test', ...Array(run.attempts).fill('repair')].join() &&
    run.sessions.every(s => s.accepted && s.session && s.sessionId && s.exit === 0 && s.status === 'succeeded' && s.resultHash) &&
    run.admissions[0]?.stage === 'repair' && run.admissions[0]?.network?.session, 'incomplete_receipts');
  for (let n = 1; n <= run.attempts; n++) {
    requireState(read(state, `attempt-${n}.json`) === JSON.stringify({ runId: run.runId, attempt: n, frozen: run.frozen }), 'attempt_mismatch');
  }
  const preflight = run.checks[0];
  const repairs = run.checks.filter(c => c.stage === 'repair');
  requireState(preflight?.stage === 'preflight' && allPassed(preflight.results) && preflight.results[0].exit === 1 &&
    preflight.results[0].reason === 'ERR_ASSERTION' && repairs.length === run.attempts &&
    repairs.every((c, i) => c.attempt === i + 1 && allPassed(c.results) === (c.attempt === run.attempts)), 'check_receipts_mismatch');
  for (const check of run.checks) {
    if (check.stage === 'independent_base' || check.stage === 'independent_head') {
      requireState(allPassed(check.results), 'previous_independent_check_failed');
    }
  }
  return validateCandidate(run);
}

// The immutable terminal decision is written before the first report rename.
// A crash between renames can only fill missing files, not replace a receipt.
export function publish(run: Run) {
  requireState(run.terminal, 'missing_decision');
  const { terminal, candidate, frozen, ...history } = run;
  const evidence = { ...history, ...terminal, head: candidate?.head ?? null, tree: candidate?.tree ?? null,
    test: { id: run.incident, sha256: frozen ?? null }, gate: 'not_run', links: [], cost: null,
    policy: { providerProfile: 'chatgpt', maxAdditionalSpendUsd: 0, billingVerified: false, maxRepairAttempts: 2 } };
  const summary = `# ${run.incident} — ${terminal.disposition}\n\n${terminal.reason}\n\n` +
    `Run ${run.runId}; base ${base}; head ${evidence.head ?? 'none'}; attempts ${run.attempts}.\n\n` +
    `Risk: ${run.brief?.risk ?? 'unknown'}. ${run.brief?.reproduction.join(' then ') ?? ''}\n\n` +
    `Frozen test: ${frozen ?? 'none'}. Recovery: ${terminal.recovery}. Runtime: ${terminal.runtimeMs} ms. Gate not run; cost unknown.\n`;
  const outputs = [['evidence.json', JSON.stringify(evidence)],
    ['proof-card.md', summary + '\n```json\n' + JSON.stringify(evidence, null, 2) + '\n```\n'],
    ['morning.md', summary + `\nORD-003: ${run.rejected?.disposition ?? 'unknown'}. [Proof Card](proof-card.md) · [Evidence](evidence.json)\n`]];
  for (const [name, bytes] of outputs) {
    if (existsSync(file(name))) requireState(read(state, name) === bytes, 'publication_mismatch');
  }
  for (const [name, bytes] of outputs) if (!existsSync(file(name))) writeAtomic(file(name), bytes);
  console.log(JSON.stringify({ runId: run.runId, ...terminal, head: evidence.head }));
  if (terminal.disposition !== 'local_pass_pending_sonar') process.exitCode = 1;
}
