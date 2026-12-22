import { randomUUID } from 'node:crypto';
import { writeFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { admit, type Approval } from './c1-policy.ts';
import { base as pilot, implementation, regression, investigate } from './c1-investigator.ts';
import { blob, git, patch, read, validateTest, type runChecks } from './c1-verifier.ts';
import { controlPassed, privatePassed, type trial } from './c1-admission.ts';
import type { worker } from './c1-worker.ts';
import { digest, readCheckpoint, save, writeAtomic } from './workflow.ts';

export const root = resolve('.proofshift-c1');
export const ref = 'refs/proofshift/candidate';
export const tools = resolve(root, 'toolchain/node_modules');
const paths = [regression, implementation];
type Brief = ReturnType<typeof investigate>[number];
type Probe = Awaited<ReturnType<typeof trial>>;
type Receipt = Awaited<ReturnType<typeof worker>>['evidence'];
type Checks = ReturnType<typeof runChecks>;
export type Run = {
  binding?: string; runId: string; at: string; base: string; paths: string[]; incident: string;
  brief?: Brief; rejected?: Brief; configHash?: string;
  admissions: { stage: string; loopback: Probe; network?: Probe }[];
  sessions: Receipt[]; attempts: number; frozen?: string;
  checks: { stage: string; attempt: number; results: Checks; step: string; admission: number }[];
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
export function workspace(policy?: Approval) {
const base = policy?.base ?? pilot;
const state = policy?.state ?? resolve(root, 'c1d');
const file = (name: string) => resolve(state, name);
const repo = file('sample');
const checkpoint = file('checkpoint.json');
const bundle = policy?.bundle ?? resolve(root, 'orders.bundle');

function persist(run: Run, event: string, pending?: string) {
  run.pending = pending;
  run.trace.push({ event, at: new Date().toISOString() });
  save(file('run.json'), { run, checksum: digest(JSON.stringify(run)) });
}
function intent(run: Run, key: string) {
  persist(run, `intent:${run.runId}:${key}`, key);
}
function createRun(): Run {
  mkdirSync(state, { mode: 0o700 });
  if (policy) writeFileSync(file('binding'), policy.binding, { flag: 'wx', mode: 0o400, flush: true });
  const run: Run = { binding: policy?.binding, runId: policy?.runId ?? randomUUID(), at: new Date().toISOString(), base, paths,
    incident: 'ORD-001', admissions: [], sessions: [], attempts: 0, checks: [], trace: [] };
  intent(run, 'clone');
  return run;
}
function loadRun(): Run {
  requireState(existsSync(state), 'missing_recovery_directory');
  safeDirectory(state, true);
  requireState(existsSync(file('run.json')), 'missing_run_manifest');
  const { run, checksum } = JSON.parse(read(state, 'run.json'));
  requireState(run && checksum === digest(JSON.stringify(run)), 'manifest_checksum_mismatch');
  requireState(run.binding === policy?.binding && (!policy || run.runId === policy.runId && read(state, 'binding') === policy.binding), 'policy_mismatch');
  requireState(run.base === base && run.incident === 'ORD-001' && JSON.stringify(run.paths) === JSON.stringify(paths) &&
    /^[a-f0-9-]{36}$/.test(run.runId) && Number.isFinite(Date.parse(run.at)) &&
    Number.isInteger(run.attempts) && run.attempts >= 0 && run.attempts <= 2, 'invalid_run_identity');
  return run;
}
function input(run: Run) {
  return JSON.stringify({ binding: policy?.binding, runId: run.runId, base, brief: run.brief });
}
function frozenBytes(run: Run) {
  requireState(existsSync(file('frozen.txt')) && existsSync(file('hash.json')), 'missing_frozen_test');
  const bytes = readFileSync(file('frozen.txt'));
  const text = bytes.toString('utf8');
  requireState(bytes.equals(Buffer.from(text)) && validateTest(text) && digest(text) === run.frozen &&
    read(state, 'hash.json') === JSON.stringify(run.frozen), 'frozen_test_mismatch');
  return text;
}
function allPassed(results: Checks) {
  return results.map(r => r.name).join() === 'regression,suite,typecheck,build' && results.every(r => r.passed);
}
function validateCandidate(run: Run) {
  const candidate = run.candidate;
  requireState(candidate && /^[a-f0-9]{40}$/.test(candidate.head) && /^[a-f0-9]{40}$/.test(candidate.tree), 'missing_candidate');
  const { head, tree, sourceHash, expression } = candidate;
  requireState(typeof head === 'string' && typeof tree === 'string' && typeof expression === 'string', 'invalid_candidate');
  requireState(existsSync(resolve(repo, '.git/config')) && digest(read(repo, '.git/config')) === run.configHash, 'clone_config_mismatch');
  if (policy) {
    admit(repo, policy);
    const briefs = investigate(JSON.parse(git(repo, 'show', `${base}:fixtures/issues.json`)), base);
    requireState(JSON.stringify(briefs) === JSON.stringify([run.rejected, run.brief]), 'incident_mismatch');
  }
  requireState(git(repo, 'rev-parse', '--verify', ref) === head && git(repo, 'rev-list', '--parents', '-1', head) === `${head} ${base}` &&
    git(repo, 'rev-parse', `${head}^{tree}`) === tree, 'candidate_identity_mismatch');
  requireState(git(repo, 'diff-tree', '-r', '--no-commit-id', '--no-renames', '--name-status', base, head) === `M\t${implementation}\nA\t${regression}` &&
    git(repo, 'ls-tree', head, '--', ...paths).split('\n').every(row => row.startsWith('100644 blob ')), 'candidate_diff_mismatch');
  if (policy) {
    const untouched = (sha: string) => git(repo, 'ls-tree', '-r', '-t', '-z', sha).split('\0')
      .filter(row => !['src', 'test', implementation, regression].includes(row.slice(row.indexOf('\t') + 1))).join('\0');
    requireState(untouched(base) === untouched(head), 'unexpected_tree_change');
  }
  const text = frozenBytes(run);
  const source = patch(blob(repo, base, implementation).toString('utf8'), expression);
  requireState(digest(source) === sourceHash && blob(repo, head, implementation).equals(Buffer.from(source)) &&
    blob(repo, head, regression).equals(Buffer.from(text)), 'candidate_bytes_mismatch');
  return { source, text, head };
}

const independent = ['independent_base', 'independent_head'];
function step(run: Run, stage: string, attempt: number) {
  return digest(JSON.stringify({ version: 'ord-checks-v1', binding: policy?.binding, runId: run.runId,
    base, stage, attempt, frozen: stage === 'preflight' ? undefined : run.frozen,
    candidate: independent.includes(stage) ? run.candidate : undefined }));
}
function receipt(run: Run, check: Run['checks'][number]) {
  const count = check.stage === 'preflight' ? 2 : 2 + check.attempt;
  const body = { check, sessions: run.sessions.slice(0, count), admissions: run.admissions.slice(0, check.admission) };
  return JSON.stringify({ check, checksum: digest(JSON.stringify(body)) });
}
function recordCheck(run: Run, stage: string, results: Checks) {
  const attempt = run.attempts;
  const check = { stage, attempt, results, step: step(run, stage, attempt), admission: run.admissions.length };
  // Exclusive journal first: a stop before run.json must not lose even a failed result.
  writeFileSync(file(`check-${stage}-${attempt}.json`), receipt(run, check), { flag: 'wx', mode: 0o600, flush: true });
  run.checks.push(check);
  persist(run, `${stage}:checks_recorded`);
}
function resumeCheck(run: Run) {
  const stage = independent.find(s => run.pending === `${s}:checks:${run.attempts}`);
  if (!stage) return false;
  requireState(run.checks.length === 1 + run.attempts + independent.indexOf(stage) &&
    run.trace.at(-1)?.event === `intent:${run.runId}:${run.pending}`, 'unexpected_check_intent');
  const name = `check-${stage}-${run.attempts}.json`;
  if (existsSync(file(name))) {
    const { check } = JSON.parse(read(state, name));
    requireState(check.stage === stage && check.attempt === run.attempts && check.admission === run.admissions.length &&
      check.step === step(run, stage, run.attempts) && read(state, name) === receipt(run, check), 'unexpected_check_receipt');
    run.checks.push(check);
    persist(run, `${stage}:checks_recorded`);
  }
  return true;
}
function requireReady(run: Run) {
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
  const sessions = new Set(run.sessions.map(s => s.session));
  requireState(sessions.size === run.sessions.length && new Set(run.sessions.map(s => s.sessionId)).size === run.sessions.length &&
    run.sessions.every(s => s.accepted === true && typeof s.session === 'string' && s.session.trim() &&
      typeof s.sessionId === 'string' && /^[\w-]{1,128}$/.test(s.sessionId) && typeof s.resultHash === 'string' && /^[a-f0-9]{64}$/.test(s.resultHash)), 'invalid_worker_receipts');
  for (const [i, a] of run.admissions.entries()) {
    requireState(a.stage === (i ? 'verify' : 'repair') && controlPassed(a.loopback) && a.network && privatePassed(a.network), 'invalid_admission');
    for (const id of [a.loopback.session, a.network.session]) {
      requireState(typeof id === 'string' && id.trim() && !sessions.has(id), 'invalid_admission_session');
      sessions.add(id);
    }
  }
  const stages = ['preflight', ...Array<string>(run.attempts).fill('repair'), ...independent];
  const recorded = run.trace.filter(t => t.event.endsWith(':checks_recorded'));
  const networks = run.trace.filter(t => t.event.endsWith(':network_recorded'));
  requireState(networks.length === run.admissions.length && networks.every((t, i) =>
    t.event === `${run.admissions[i].stage}:network_recorded`), 'incomplete_admission_history');
  const files = readdirSync(state).filter(n => n.startsWith('check-'));
  requireState(run.checks.length >= 1 + run.attempts && run.checks.length <= stages.length &&
    recorded.length === run.checks.length && files.length === run.checks.length &&
    (run.checks.length === 1 + run.attempts || progress === 'triage,repair:verify'), 'unexpected_check_history');
  for (const [i, c] of run.checks.entries()) {
    const stage = stages[i];
    const attempt = Math.min(i, run.attempts);
    const name = `check-${stage}-${attempt}.json`;
    const red = stage === 'preflight' || stage === 'independent_base';
    const retry = stage === 'repair' && attempt < run.attempts;
    const position = run.trace.indexOf(recorded[i]);
    requireState(run.trace[position - 1]?.event === `intent:${run.runId}:${stage}:checks:${attempt}` &&
      c.admission === run.trace.slice(0, position).filter(t => t.event.endsWith(':network_recorded')).length &&
      c.stage === stage && c.attempt === attempt && c.step === step(run, stage, attempt) &&
      recorded[i].event === `${stage}:checks_recorded` && files.includes(name) && read(state, name) === receipt(run, c) &&
      Number.isInteger(c.admission) && c.admission <= run.admissions.length &&
      (independent.includes(stage) ? c.admission >= 2 && c.admission >= run.checks[i - 1].admission : c.admission === 1), 'check_receipts_mismatch');
    requireState(c.results.length === 4 && c.results.every((r, j) => {
      if (r.name !== ['regression', 'suite', 'typecheck', 'build'][j] || typeof r.hash !== 'string' || !/^[a-f0-9]{64}$/.test(r.hash)) return false;
      if (red && !j) return r.passed === true && r.exit === 1 && r.reason === 'ERR_ASSERTION';
      return r.passed === true ? r.exit === 0 && r.reason === null :
        retry && j < 2 && r.passed === false && r.exit === 1 && r.reason === 'ERR_ASSERTION';
    }) && (!retry || !allPassed(c.results)), 'invalid_check_results');
  }
  return validateCandidate(run);
}

// The immutable terminal decision is written before the first report rename.
// A crash between renames can only fill missing files, not replace a receipt.
function report(run: Run) {
  requireState(run.terminal, 'missing_decision');
  const { terminal, candidate, frozen, ...history } = run;
  const evidence = { ...history, ...terminal, head: candidate?.head ?? null, tree: candidate?.tree ?? null,
    test: { id: run.incident, sha256: frozen ?? null }, gate: 'not_run', links: [], cost: null,
    policy: { providerProfile: 'chatgpt', maxAdditionalSpendUsd: 0, billingVerified: false, maxRepairAttempts: 2 } };
  return evidence;
}
function publish(run: Run) {
  const evidence = report(run);
  const { terminal, frozen } = run;
  requireState(terminal, 'missing_decision');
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
return { base, state, repo, checkpoint, file, bundle, persist, intent, createRun, loadRun, input,
  frozenBytes, allPassed, validateCandidate, requireReady, recordCheck, resumeCheck, report, publish };
}
