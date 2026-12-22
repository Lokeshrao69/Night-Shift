import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { base, implementation, investigate, regression } from './c1-investigator.ts';
import { blob, git, patch, validateTest } from './c1-verifier.ts';
import { approval, proofPins } from './c1-policy.ts';
import { workspace } from './c1-state.ts';
import { controlPassed, privatePassed } from './c1-admission.ts';
import { digest } from './workflow.ts';

export const candidate = '29d32dc17e4cfe354d7bede894df1fa51feaa2ff';
const pilotHash = 'cd4496749919838380f8f88d0621fe91fc2a67735ffeae30a4410cc77097c8fe';
export const pending = 'local_pass_pending_sonar';
export type Revision = { base: string; head: string; runId?: string; ciBlob?: string };
export const pilot: Revision = { base, head: candidate };

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw Error('invalid local proof');
}

// Read Git objects only. Never check out or execute candidate files.
export function inspectBundle(bundle: string, head: string, parent: string) {
  const tmp = mkdtempSync(resolve('.proofshift-proof-'));
  try {
    requireProof(git(tmp, 'bundle', 'list-heads', bundle, 'HEAD') === `${head} HEAD`);
    git(tmp, 'clone', '--no-checkout', bundle, 'objects');
    const repo = resolve(tmp, 'objects');
    requireProof(git(repo, 'rev-list', '--parents', '-1', 'HEAD') === `${head} ${parent}`);
    requireProof(git(repo, 'diff', '--no-renames', '--name-status', parent, head) === `M\t${implementation}\nA\t${regression}`);
    for (const path of [implementation, regression]) requireProof(git(repo, 'ls-tree', head, path).startsWith('100644 blob '));
    const source = blob(repo, head, implementation).toString();
    const expression = source.match(/^ +: ([^;]+);$/m)?.[1];
    requireProof(expression && patch(blob(repo, parent, implementation).toString(), expression) === source);
    const text = blob(repo, head, regression).toString();
    requireProof(validateTest(text));
    const [, brief] = investigate(JSON.parse(git(repo, 'show', `${parent}:fixtures/issues.json`)), parent);
    requireProof(brief.disposition === 'admitted');
    return { head, tree: git(repo, 'rev-parse', 'HEAD^{tree}'), brief, sha256: digest(text) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

type Result = { name: string; passed: boolean; exit: number; reason: string | null; hash: string };
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function check(results: Result[], red: boolean, success = true) {
  requireProof(Array.isArray(results) && results.length === 4);
  const passed = results.map((r, i) => {
    requireProof(r.name === ['regression', 'suite', 'typecheck', 'build'][i] && hash(r.hash));
    if (!success) requireProof(r.passed === true ? r.exit === 0 :
      r.passed === false && i < 2 && r.exit === 1 && r.reason === 'ERR_ASSERTION');
    return r.passed === true && (red && !i ? r.exit === 1 && r.reason === 'ERR_ASSERTION' : r.exit === 0);
  });
  requireProof(passed.every(Boolean) === success);
}

// Both formats are private operator inputs, not an authority to launch workers.
export function validateEvidence(e: Record<string, any>, proof: ReturnType<typeof inspectBundle>) {
  requireProof(e.base === proof.brief.base && e.head === proof.head && isDeepStrictEqual(e.brief, proof.brief) &&
    e.test.id === 'ORD-001' && e.test.sha256 === proof.sha256 && e.disposition === pending && e.gate === 'not_run');
  requireProof([1, 2].includes(e.attempts) && Array.isArray(e.sessions) && e.sessions.length === 2 + e.attempts);
  const ids = new Set<string>();
  for (const [i, s] of e.sessions.entries()) {
    requireProof(s.phase === (['trial', 'test'][i] ?? 'repair') && s.accepted === true && s.exit === 0 &&
      s.status === 'succeeded' && hash(s.resultHash) && typeof s.session === 'string' && s.session &&
      typeof s.sessionId === 'string' && s.sessionId && !ids.has(s.sessionId));
    ids.add(s.sessionId);
  }
  const c = e.checks;
  requireProof(Array.isArray(c) && c[0].stage === 'preflight');
  const modern = 'runId' in e;
  if (modern) {
    requireProof(e.incident === 'ORD-001' && e.tree === proof.tree && typeof e.runId === 'string' && e.runId &&
      e.policy.maxAdditionalSpendUsd === 0 && c[0].attempt === 0 && Array.isArray(e.admissions) && e.admissions.length >= 2);
    const sessions = new Set<string>();
    function unique(id: unknown) {
      requireProof(typeof id === 'string' && id.trim() && !sessions.has(id));
      sessions.add(id);
    }
    for (const s of e.sessions) {
      unique(s.session);
      requireProof(/^[\w-]{1,128}$/.test(s.sessionId));
    }
    for (const [i, { stage, loopback, network }] of e.admissions.entries()) {
      requireProof(stage === (i ? 'verify' : 'repair') && controlPassed(loopback) && privatePassed(network));
      unique(loopback.session);
      unique(network.session);
    }
  } else requireProof(e.admission.passed === true && !('tree' in e));
  check(modern ? c[0].results : c[0].before, true);
  for (let n = 1; n <= e.attempts; n++) {
    requireProof(c[n].attempt === n && (!modern || c[n].stage === 'repair'));
    check(modern ? c[n].results : c[n].next, false, n === e.attempts);
  }
  requireProof(c.length === e.attempts + (modern ? 3 : 2));
  if (modern) {
    requireProof(c.at(-2).attempt === e.attempts && c.at(-1).attempt === e.attempts);
    requireProof(c.at(-2).stage === 'independent_base' && c.at(-1).stage === 'independent_head');
    check(c.at(-2).results, true);
    check(c.at(-1).results, false);
  } else {
    requireProof(c.at(-1).stage === 'independent');
    check(c.at(-1).before, true);
    check(c.at(-1).after, false);
  }
}

function freshProof() {
  const p = approval();
  const pins = proofPins(p);
  const w = workspace(p);
  const run = w.loadRun();
  const raw = readFileSync(w.file('evidence.json'), 'utf8');
  requireProof(digest(raw) === pins.evidence && digest(readFileSync(w.file('run.json'), 'utf8')) === pins.run &&
    digest(readFileSync(w.checkpoint, 'utf8')) === pins.checkpoint && run.pending === 'publish' &&
    run.terminal?.disposition === pending && run.terminal.reason === 'independent_checks_passed' &&
    run.trace.at(-2)?.event === 'independent_checks_passed' && run.trace.at(-1)?.event === `intent:${p.runId}:publish` &&
    run.candidate?.head === pins.head && pins.head !== candidate && run.candidate?.tree === pins.tree &&
    run.frozen === pins.test && raw === JSON.stringify(w.report(run)));
  const saved = JSON.parse(readFileSync(w.checkpoint, 'utf8')).checkpoint;
  requireProof(saved.completedNodeIds.join() === 'triage,repair' && saved.nextNodeIds.join() === 'verify' &&
    typeof run.terminal.recovery === 'boolean' && Number.isSafeInteger(run.terminal.runtimeMs) && run.terminal.runtimeMs >= 0);
  const { head, text } = w.requireReady(run);
  // requireReady reconstructs the incident from Git and checks the ref, sole parent, tree and both blobs.
  validateEvidence(JSON.parse(raw), { head, tree: run.candidate!.tree, brief: run.brief!, sha256: digest(text) });
  return { format: 'c1d', runId: p.runId, ciBlob: p.ciBlob, base: p.base, head, test: digest(text),
    evidence: digest(raw), disposition: pending };
}

export function localProof(format: 'pilot' | 'c1d' = 'pilot') {
  if (format === 'c1d') return freshProof();
  const dir = resolve('.proofshift-c1', `ORD-001-${base}-appcontainer`);
  const proof = inspectBundle(resolve(dir, 'ORD-001-29d32dc.bundle'), candidate, base);
  const state = dir;
  const raw = readFileSync(resolve(state, 'evidence.json'), 'utf8');
  const evidence = JSON.parse(raw);
  requireProof(digest(raw) === pilotHash);
  requireProof(digest(readFileSync(resolve(state, 'frozen.txt'), 'utf8')) === proof.sha256);
  validateEvidence(evidence, proof);
  return { format, base, head: candidate, test: proof.sha256, evidence: digest(raw), disposition: pending };
}
