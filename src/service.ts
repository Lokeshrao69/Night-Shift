import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { omegaDurableTaskScheduleDueState } from '@future-agi/omega-core';
import { execute, save } from './workflow.ts';

function record(path: string) {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

export function admit(data: Record<string, unknown>) {
  const { timeoutMs, observedMs } = data;
  if (Object.keys(data).length !== 2 || typeof timeoutMs !== 'number' || typeof observedMs !== 'number' ||
      !Number.isSafeInteger(timeoutMs) || !Number.isSafeInteger(observedMs) || timeoutMs <= 0 ||
      observedMs <= timeoutMs || observedMs > 4000) throw Error('Outside fixture policy');
  return { timeoutMs, observedMs };
}

export async function tick(now = new Date().toISOString()) {
  const root = '.proofshift';
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const report = `${root}/report.json`;
  const checkpoint = `${root}/checkpoint.json`;
  const candidate = `${root}/candidate.json`;
  const previous = existsSync(report) ? record(report).at : undefined;
  const due = omegaDurableTaskScheduleDueState({ taskId: 'fixture', scheduleId: 'rounds',
    cadence: 'interval', intervalMs: 900000, lastRunAt: typeof previous === 'string' ? previous : undefined }, now);
  function log(status: string) {
    appendFileSync(`${root}/events.jsonl`, JSON.stringify({ at: now, status }) + '\n', { mode: 0o600 });
    return status;
  }
  if (!due.due) return log('not_due');
  try {
    const incident = admit(record('fixtures/timeout.json'));
    const result = await execute(checkpoint, JSON.stringify(incident), {
      async triage() { return log('timeout_confirmed'); },
      async repair() {
        save(candidate, { timeoutMs: Math.ceil(incident.observedMs * 1.25) });
        return log('candidate_written');
      },
      async verify() {
        const value = record(candidate).timeoutMs;
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= incident.observedMs || value > 5000) {
          throw Error('Candidate rejected');
        }
        return log('verified');
      }
    });
    if (result.status !== 'succeeded') throw Error('Workflow did not complete');
    rmSync(checkpoint, { force: true });
    save(report, { at: now, incident, candidate: record(candidate), runId: result.id, status: 'review_required' });
    return log('review_required');
  } catch {
    log('failed');
    throw Error('Fixture run failed; inspect private state');
  }
}
