import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { omegaDurableTaskScheduleDueState } from '@future-agi/omega-core';
import { digest, execute, save } from './workflow.ts';
import { validateEvidence } from './c2-proof.ts';
import { approval, admit } from './c1-policy.ts';
import { implementation, investigate, regression } from './c1-investigator.ts';
import { trial, controlPassed, privatePassed } from './c1-admission.ts';
import { worker } from './c1-worker.ts';
import { audit, checkout, git, installTest, patch, read, runChecks, validateTest } from './c1-verifier.ts';
import { workspace, ref, Refusal, requireState, root, safeDirectory, tools, type Run } from './c1-state.ts';

const command = process.argv[2];
const recover = command === 'recover' || command === 'recover-approved';
const approved = command === 'start-approved' || command === 'recover-approved';
function select() {
  try { return approved ? approval() : undefined; }
  catch {
    console.log(JSON.stringify({ disposition: 'quarantined', reason: 'invalid_operator_manifest' }));
    process.exit(1);
  }
}
const policy = select();
const { base, allPassed, bundle, checkpoint, createRun, file, frozenBytes, input, intent, loadRun, persist,
  publish, repo, report, recordCheck, resumeCheck, requireReady, state, validateCandidate } = workspace(policy);
const reason = (error: unknown, fallback: string) => error instanceof Refusal ? error.message : fallback;

async function confine(run: Run, stage: string) {
  intent(run, `${stage}:loopback`);
  const loopback = await trial(state);
  const receipt: Run['admissions'][number] = { stage, loopback };
  run.admissions.push(receipt);
  persist(run, `${stage}:loopback_recorded`);
  requireState(controlPassed(loopback), 'loopback_control_failed');
  intent(run, `${stage}:network`);
  receipt.network = await trial(state, true);
  persist(run, `${stage}:network_recorded`);
  requireState(privatePassed(receipt.network), 'confinement_not_established');
}

async function generate(run: Run, phase: Parameters<typeof worker>[1], data: unknown) {
  requireState(!recover, 'worker_replay_forbidden');
  intent(run, `worker:${phase}:${run.attempts}`);
  const result = await worker(state, phase, data);
  run.sessions.push(result.evidence);
  persist(run, `${phase}:receipt`);
  requireState(result.evidence.accepted && result.text, `${phase}_worker_failed`);
  return result.text;
}

function check(run: Run, stage: string, tree: string, red: boolean) {
  intent(run, `${stage}:checks:${run.attempts}`);
  const results = runChecks(tree, tools, red);
  recordCheck(run, stage, results);
  return results;
}

async function repair(run: Run) {
  // A stop after the ref/manifest write but before Omega's next snapshot can
  // repeat the handoff, never the generation, commit or attempt allocation.
  if (recover) {
    requireReady(run);
    return 'candidate_ready';
  }
  await confine(run, 'repair');
  requireState(await generate(run, 'trial', {}) === 'C1_READY', 'handshake_failed');
  intent(run, 'red_checkout');
  const red = checkout(repo, 'red', base);
  const source = read(red, implementation);
  const text = await generate(run, 'test', { brief: run.brief, source });
  requireState(validateTest(text), 'test_policy_rejected');
  intent(run, 'red_install');
  const hash = installTest(red, text);
  const preflight = check(run, 'preflight', red, true);
  requireState(allPassed(preflight) && preflight[0].exit === 1 && preflight[0].reason === 'ERR_ASSERTION', 'baseline_not_matching_red');
  run.frozen = hash;
  intent(run, 'freeze_test');
  writeFileSync(file('frozen.txt'), text, { flag: 'wx', flush: true, mode: 0o400 });
  save(file('hash.json'), hash);
  frozenBytes(run);
  persist(run, 'matching_red_frozen');

  for (let attempt = 1; attempt <= 2; attempt++) {
    run.attempts = attempt;
    intent(run, `attempt:${attempt}`);
    writeFileSync(file(`attempt-${attempt}.json`), JSON.stringify({ runId: run.runId, attempt, frozen: hash }),
      { flag: 'wx', mode: 0o600, flush: true });
    const expression = await generate(run, 'repair', { brief: run.brief, source, test: text, attempt, checks: run.checks });
    const candidate = patch(source, expression);
    intent(run, `materialize:${attempt}`);
    const work = checkout(repo, `repair-${attempt}`, base);
    installTest(work, frozenBytes(run));
    writeFileSync(resolve(work, implementation), candidate);
    audit(work, hash, candidate, base);
    const results = check(run, 'repair', work, false);
    if (!allPassed(results)) {
      const failures = results.filter(c => !c.passed);
      requireState(failures.length && failures.every(c => ['regression', 'suite'].includes(c.name) &&
        c.exit === 1 && c.reason === 'ERR_ASSERTION'), 'non_actionable_check_failure');
      persist(run, `attempt_${attempt}_assertion_failed`);
      continue;
    }
    intent(run, `commit:${attempt}`);
    git(work, 'add', '--', implementation, regression);
    git(work, 'commit', '-m', 'Repair ORD-001 pagination');
    const head = git(work, 'rev-parse', 'HEAD');
    run.candidate = { head, tree: git(work, 'rev-parse', 'HEAD^{tree}'), expression, sourceHash: digest(candidate) };
    intent(run, 'anchor_candidate');
    git(repo, 'update-ref', ref, head, '0'.repeat(40));
    validateCandidate(run);
    persist(run, 'candidate_ready');
    return 'candidate_ready';
  }
  throw new Refusal('two_attempts_exhausted');
}

async function verify(run: Run) {
  const { head, source, text } = requireReady(run);
  // A prior process's probe receipts are evidence only, never authority.
  await confine(run, 'verify');
  const index = run.admissions.length;
  const offset = 1 + run.attempts;
  if (!run.checks[offset]) {
    intent(run, `verify:base:${index}`);
    const before = checkout(repo, `base-${index}`, base);
    installTest(before, text);
    audit(before, run.frozen!, read(before, implementation), base);
    check(run, 'independent_base', before, true);
  }
  const red = run.checks[offset].results;
  requireState(allPassed(red) && red[0].exit === 1 && red[0].reason === 'ERR_ASSERTION', 'independent_red_failed');
  if (!run.checks[offset + 1]) {
    intent(run, `verify:head:${index}`);
    const after = checkout(repo, `head-${index}`, head);
    audit(after, run.frozen!, source, base);
    check(run, 'independent_head', after, false);
  }
  const green = run.checks[offset + 1].results;
  requireState(green.find(c => c.name === 'suite')?.passed, 'compatibility_failed');
  requireState(allPassed(green) && green.every(c => c.exit === 0), 'independent_candidate_failed');
  validateCandidate(run);
  persist(run, 'independent_checks_passed');
  return 'local_pass_pending_sonar';
}

async function runWorkflow(run: Run) {
  let failure: string | undefined;
  function guard(stage: string, action: () => Promise<string>) {
    return async () => {
      requireState(!failure, 'failed_operation_replay');
      try { return await action(); }
      catch (error) {
        failure = reason(error, `failed_${run.pending ?? stage}`);
        throw error;
      }
    };
  }
  const result = await execute(checkpoint, input(run), {
    triage: guard('triage', async () => {
      requireState(!recover, 'unexpected_triage_replay');
      persist(run, 'brief_persisted');
      return 'brief_persisted';
    }),
    repair: guard('repair', () => repair(run)),
    verify: guard('verify', () => verify(run))
  });
  requireState(!failure && result.status === 'succeeded' && run.trace.at(-1)?.event === 'independent_checks_passed',
    failure ?? 'incomplete_omega_workflow');
}

function initialize(run: Run) {
  git(state, 'clone', '--branch', 'main', '--single-branch', '--no-checkout', '--config', 'core.autocrlf=false', bundle, repo);
  requireState(git(repo, 'rev-parse', 'HEAD') === base, 'bundle_pin_mismatch');
  git(repo, 'remote', 'remove', 'origin');
  if (policy) admit(repo, policy);
  run.configHash = digest(read(repo, '.git/config'));
  [run.rejected, run.brief] = investigate(JSON.parse(git(repo, 'show', `${base}:fixtures/issues.json`)), base);
  intent(run, 'briefs');
  save(file('ORD-003.json'), run.rejected);
  save(file('ORD-001.json'), run.brief);
  requireState(run.brief.disposition === 'admitted', 'incident_not_authorized');
  persist(run, 'investigated');
}

function validateDecision(run: Run) {
  const { head, text } = requireReady(run);
  const publishing = run.pending === 'publish';
  requireState((publishing ? run.trace.at(-1)?.event === `intent:${run.runId}:publish` : !run.pending) &&
    run.trace.at(publishing ? -2 : -1)?.event === 'independent_checks_passed' && run.terminal?.reason === 'independent_checks_passed' &&
    typeof run.terminal.recovery === 'boolean' && Number.isSafeInteger(run.terminal.runtimeMs) && run.terminal.runtimeMs >= 0,
    'invalid_terminal_history');
  validateEvidence(report(run), { head, tree: run.candidate!.tree, brief: run.brief!, sha256: digest(text) });
}

function decision(run: Run, disposition: NonNullable<Run['terminal']>['disposition'], detail: string) {
  run.terminal = { disposition, reason: detail, recovery: recover, runtimeMs: Date.now() - Date.parse(run.at) };
  if (disposition === 'local_pass_pending_sonar') {
    try {
      validateDecision(run);
    } catch (error) {
      run.terminal.disposition = 'quarantined';
      run.terminal.reason = reason(error, 'invalid_final_evidence');
    }
  }
  intent(run, 'publish');
  publish(run);
}

async function main() {
  requireState(recover || approved || command === 'start', 'expected_start_or_recover');
  safeDirectory(root);
  if (!recover) {
    requireState(!existsSync(state), 'existing_state_use_recover');
    const due = omegaDurableTaskScheduleDueState({ taskId: 'ORD-001', scheduleId: 'c1', cadence: 'interval',
      intervalMs: 900000 }, new Date().toISOString());
    requireState(due.due, 'not_due');
  }
  const run = recover ? loadRun() : createRun();
  if (run.terminal) {
    requireState(run.pending === 'publish', 'missing_publication_intent');
    if (run.terminal.disposition === 'local_pass_pending_sonar') {
      validateDecision(run);
    }
    return publish(run);
  }
  try {
    if (recover) {
      // An interrupted update-ref may already have landed. Accept only the
      // exact validated durable ref; never reconstruct or recommit from a worktree.
      const safe = ['anchor_candidate', 'verify:loopback', `verify:base:${run.admissions.length}`, `verify:head:${run.admissions.length}`];
      requireState(!run.pending || safe.includes(run.pending) || resumeCheck(run), 'ambiguous_inflight_effect');
      requireReady(run);
      persist(run, 'resume');
    } else initialize(run);
    await runWorkflow(run);
  } catch (error) {
    return decision(run, 'quarantined', reason(error, recover ? 'invalid_recovery_state' : 'pilot_operation_failed'));
  }
  decision(run, 'local_pass_pending_sonar', 'independent_checks_passed');
}

try { await main(); }
catch (error) {
  // No writes through an unvalidated state path, including on a broken manifest.
  console.log(JSON.stringify({ disposition: 'quarantined', reason: reason(error, 'unreadable_or_unsafe_state') }));
  process.exitCode = 1;
}
