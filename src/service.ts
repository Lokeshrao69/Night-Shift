import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { omegaDurableTaskScheduleDueState } from '@future-agi/omega-core';
import { execute, readCheckpoint } from './workflow.ts';
import { begin, checkpoint, loadRun, openRound, root } from './round.ts';

export function admit(data: Record<string, unknown>) {
  const { timeoutMs, observedMs } = data;
  if (Object.keys(data).length !== 2 || typeof timeoutMs !== 'number' || typeof observedMs !== 'number' ||
      !Number.isSafeInteger(timeoutMs) || !Number.isSafeInteger(observedMs) || timeoutMs <= 0 ||
      observedMs <= timeoutMs || observedMs > 4000) throw Error('Outside fixture policy');
  return { timeoutMs, observedMs };
}

export async function tick(now = new Date().toISOString()) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const incident = admit(JSON.parse(readFileSync('fixtures/timeout.json', 'utf8')));
  let run = loadRun();
  let round = run && openRound(run, true);
  if (run && round && (!round.complete || existsSync(checkpoint))) {
    if (JSON.stringify(run.incident) !== JSON.stringify(incident)) throw Error('Incident changed during recovery');
    if (existsSync(checkpoint)) readCheckpoint(checkpoint, JSON.stringify(run));
  } else {
    const due = omegaDurableTaskScheduleDueState({ taskId: 'fixture', scheduleId: 'rounds',
      cadence: 'interval', intervalMs: 900000, lastRunAt: run?.at }, now);
    if (!due.due) return 'not_due';
    run = begin(incident, now, run);
    round = openRound(run, false);
  }

  if (!round.verified) {
    const result = await execute(checkpoint, JSON.stringify(run), {
      async triage() { return round.triage(); },
      async repair() { return round.repair(); },
      async verify() { return round.verify(); }
    });
    if (result.status !== 'succeeded') throw Error('Workflow did not complete');
  }
  const status = round.finish();
  rmSync(checkpoint, { force: true });
  // Cleanup of an already published report must not request another review.
  return round.published ? 'not_due' : status;
}
