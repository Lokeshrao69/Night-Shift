import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { digest, save, writeAtomic } from './workflow.ts';

export const root = '.proofshift';
export const checkpoint = `${root}/checkpoint.json`;
const manifest = `${root}/run.json`;
const journal = `${root}/events.jsonl`;
const effects = ['candidate', 'verification', 'report'] as const;
type Effect = typeof effects[number];
const statuses = ['timeout_confirmed', 'candidate_written', 'verified', 'review_required'] as const;
type Incident = { timeoutMs: number; observedMs: number };
type Run = {
  generation: number; runId: string; incidentId: string; incident: Incident; at: string;
  previous: string[];
};

function requireState(ok: unknown): asserts ok {
  if (!ok) throw Error('Inconsistent fixture state');
}

function path(effect: Effect) { return `${root}/${effect}.json`; }
function bytes(file: string) { return readFileSync(file, 'utf8'); }

export function loadRun(): Run | undefined {
  if (!existsSync(manifest)) {
    requireState(![checkpoint, journal, ...effects.map(path)].some(file => existsSync(file)));
    return;
  }
  const { checksum, ...run } = JSON.parse(bytes(manifest));
  requireState(checksum === digest(JSON.stringify(run)) && Number.isSafeInteger(run.generation) && run.generation > 0);
  requireState(run.incidentId === digest(JSON.stringify(run.incident)) && run.previous.length === (run.generation === 1 ? 0 : 3));
  return run as Run;
}

export function begin(incident: Incident, at: string, prior?: Run): Run {
  const run = {
    generation: (prior?.generation ?? 0) + 1, runId: randomUUID(), incidentId: digest(JSON.stringify(incident)),
    incident, at, previous: prior ? effects.map(key => digest(bytes(path(key)))) : []
  };
  save(manifest, { ...run, checksum: digest(JSON.stringify(run)) });
  return run;
}

// A slot must contain either its pinned predecessor or the exact planned bytes.
// A crash between replacing a slot and recording its event needs only the event.
export function openRound(run: Run, recovered: boolean) {
  const { generation, runId, incidentId, incident, at } = run;
  const identity = { generation, runId, incidentId };
  const key = (index: number) => `${runId}:${statuses[index]}`;
  const candidate = { ...identity, operationKey: key(1), timeoutMs: Math.ceil(incident.observedMs * 1.25) };
  const candidateDigest = digest(JSON.stringify(candidate));
  const verification = { ...identity, operationKey: key(2), candidateDigest, policy: 'fixture-timeout-v1' };
  const report = { ...identity, operationKey: key(3), at, incident, candidate, candidateDigest,
    verificationDigest: digest(JSON.stringify(verification)), status: 'review_required' };
  const planned = { candidate, verification, report };

  function present(effect: Effect) {
    const file = path(effect);
    const previous = run.previous[effects.indexOf(effect)];
    if (!existsSync(file)) {
      requireState(!previous);
      return false;
    }
    const content = bytes(file);
    if (content === JSON.stringify(planned[effect])) return true;
    requireState(previous && digest(content) === previous);
    return false;
  }

  let text = existsSync(journal) ? bytes(journal) : '';
  requireState(!text || text.endsWith('\n'));
  const lines = text ? text.slice(0, -1).split('\n') : [];
  const offset = (generation - 1) * statuses.length;
  let completed = lines.length - offset;
  requireState(completed >= 0 && completed <= statuses.length);
  for (const [index, line] of lines.entries()) {
    const event = JSON.parse(line);
    requireState(event.sequence === index + 1 && event.status === statuses[index % statuses.length]);
    requireState(event.generation === Math.floor(index / statuses.length) + 1 &&
      event.operationKey === `${event.runId}:${event.status}` && typeof event.recovered === 'boolean' &&
      Number.isFinite(Date.parse(event.at)));
    if (index >= offset) requireState(event.runId === runId && event.incidentId === incidentId &&
      event.generation === generation && event.operationKey === key(index - offset));
  }
  const slots = effects.map(present);
  const count = slots.filter(Boolean).length;
  requireState(slots.every((filled, index) => filled === (index < count)));
  // Triage has no output slot. At most one subsequent rename may be ahead of its event.
  requireState(count <= completed && completed <= count + 1);
  if (count > 0 && completed < 4) requireState(existsSync(checkpoint));

  function event(index: number) {
    if (completed > index) return statuses[index];
    requireState(completed === index);
    const entry = { ...identity, operationKey: key(index), sequence: offset + index + 1,
      at: new Date().toISOString(), status: statuses[index], recovered };
    text += JSON.stringify(entry) + '\n';
    writeAtomic(journal, text);
    completed++;
    return entry.status;
  }

  function commit(effect: Effect) {
    const index = effects.indexOf(effect) + 1;
    requireState(completed >= index);
    if (index >= 2) requireState(present('candidate'));
    if (index === 3) requireState(present('verification'));
    if (!present(effect)) {
      requireState(completed === index);
      save(path(effect), planned[effect]);
    }
    return event(index);
  }

  return {
    published: slots[2], verified: slots[1], complete: completed === 4,
    triage: () => event(0), repair: () => commit('candidate'),
    verify() {
      requireState(present('candidate') && candidate.timeoutMs > incident.observedMs && candidate.timeoutMs <= 5000);
      return 'verified';
    },
    finish() {
      commit('verification');
      return commit('report');
    }
  };
}
