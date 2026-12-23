import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeDirectory } from './c1-state.ts';
import { id, valid } from './c2-read.ts';
import { digest, execute, readCheckpoint } from './workflow.ts';
import type { Discovery, Review, Verification } from './shift-sources.ts';

export const interval = 300000;
export const stamp = () => new Date().toISOString();
export function directory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
  safeDirectory(path);
  return path;
}
export function file(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  valid(stat.isFile() && stat.nlink === 1);
  return true;
}
export function put(path: string, text: string) {
  if (file(path)) { valid(readFileSync(path, 'utf8') === text); return; }
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, { mode: 0o600, flag: 'wx', flush: true });
  valid(!file(path));
  renameSync(temp, path);
}
export function seal(path: string, key: string, data: unknown) {
  const body = JSON.stringify({ key, data });
  put(path, JSON.stringify({ body, checksum: digest(body) }));
}
export function load<T>(path: string, key: string): T {
  valid(file(path));
  const raw = readFileSync(path, 'utf8');
  const { body } = JSON.parse(raw);
  const item = JSON.parse(body);
  valid(item.key === key && raw === JSON.stringify({ body, checksum: digest(body) }));
  return item.data;
}
export type Manifest = { shift: string; start: string; minutes: number; config: string };
export type Cycle = { cycle: number; at: string; binding: string };
export type Stations = { triage: Discovery; repair: Review; verify: Verification };
type Stage = keyof Stations;
type Actions = { [S in Stage]: (prior: Partial<Stations>) => Promise<Stations[S]> };
export type Event = (event: string, key: string) => void;
const stages: Stage[] = ['triage', 'repair', 'verify'];
const hash = (data: unknown) => digest(JSON.stringify(data));
export async function graph(dir: string, cycle: Cycle, actions: Actions, log: Event) {
  safeDirectory(dir);
  const input = JSON.stringify(cycle);
  const cp = join(dir, 'omega.json');
  const done = join(dir, 'complete.json');
  const receipts: Partial<Stations> = {};
  const key = (stage: Stage) => hash({ input, stage });
  const path = (stage: Stage) => join(dir, `${stage}.json`);
  function accept<S extends Stage>(stage: S) {
    const receipt = load<{ previous: string; value: Stations[S]; at: string }>(path(stage), key(stage));
    valid(receipt.previous === hash(receipts) && Date.parse(receipt.at) >= Date.parse(cycle.at));
    const value = receipt.value;
    valid(value && typeof value === 'object');
    if (stage === 'triage') {
      const rows = value as Discovery;
      valid(Array.isArray(rows) && rows.map(row => row.source).join() ===
        'platform.issues,platform.actions,platform.main,target.issues,target.actions,target.main,platform.sonar');
      for (const row of rows) {
        valid(new Date(row.at).toISOString() === row.at);
        if (row.failure) valid(row.data === null && ['unsafe_or_incomplete', 'unavailable_or_timeout'].includes(row.failure));
        else if (Array.isArray(row.data)) {
          valid(!row.source.endsWith('.main'));
          for (const item of row.data) valid(item.source === row.source && item.authorization === 'none' &&
            item.disposition === 'human_review' && /^[a-f0-9]{64}$/.test(item.key) &&
            (row.source.endsWith('.sonar') ? typeof item.sourceId === 'string' && /^[a-f0-9]{64}$/.test(item.sourceId) :
              id(item.sourceId) && (!row.source.endsWith('.issues') || id(item.number))));
        } else valid(row.source.endsWith('.main') && row.data && /^[a-f0-9]{40}$/.test(row.data.head));
      }
    }
    if (stage === 'repair') {
      const { held, candidate } = value as Review;
      valid(receipts.triage && hash(held) === hash(receipts.triage.flatMap(row =>
        Array.isArray(row.data) ? row.data.map(item => item.key) : [])));
      if (candidate !== null) valid(candidate.runId && candidate.base !== candidate.head &&
        [candidate.base, candidate.head, candidate.ciBlob].every(s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s)) &&
        [candidate.test, candidate.evidence].every(s => /^[a-f0-9]{64}$/.test(s)) && candidate.regression === 'ORD-001' &&
        candidate.independentBase === 'red' && candidate.independentHead === 'green');
    }
    if (stage === 'verify') {
      const { status, gate, candidate } = value as Verification;
      valid(receipts.repair && typeof status === 'string' && (status === 'pr_verified') === !!gate);
      if (gate) valid(receipts.repair.candidate && gate.sha === receipts.repair.candidate.head &&
        [gate.pr, gate.run, gate.attempt, gate.testCheck, gate.sonarCheck].every(id) &&
        candidate?.data && candidate.data.head === gate.sha && candidate.data.ci.id === gate.testCheck &&
        candidate.data.sonar.id === gate.sonarCheck && candidate.data.ci.state === 'success' &&
        candidate.data.sonar.state === 'success' && new Date(gate.observed).toISOString() === gate.observed);
    }
    receipts[stage] = value;
  }
  for (const stage of stages) if (file(path(stage))) accept(stage);
  if (file(`${cp}.tmp`)) {
    const orphan = join(dir, randomUUID() + '.orphan');
    valid(!file(orphan));
    renameSync(`${cp}.tmp`, orphan);
  }
  if (file(cp)) {
    const saved = readCheckpoint(cp, input);
    const n = saved.completedNodeIds.length;
    valid(saved.phase === 'after_superstep' && (n === 1 || n === 2) && saved.nextNodeIds.join() === stages[n] &&
      saved.completedNodeIds.join() === stages.slice(0, n).join() && n <= Object.keys(receipts).length);
  } else valid(Object.keys(receipts).length <= 1);
  function station(stage: Stage) {
    return async () => {
      const k = key(stage);
      if (receipts[stage]) log('reuse_' + stage, k);
      else {
        valid(Object.keys(receipts).length === stages.indexOf(stage));
        log('begin_' + stage, k);
        const previous = hash(receipts);
        const value = await actions[stage](receipts);
        seal(path(stage), k, { previous, value, at: stamp() });
        accept(stage);
        log('saved_' + stage, k);
      }
      return hash(receipts[stage]);
    };
  }
  const completion = digest(input);
  if (!file(done)) {
    const result = await execute(cp, input, { triage: station('triage'), repair: station('repair'), verify: station('verify') });
    valid(result.status === 'succeeded' && receipts.verify && file(cp));
    seal(done, completion, hash(receipts));
    log('cycle_complete', completion);
  }
  valid(receipts.verify && load(done, completion) === hash(receipts));
  return { ...cycle, ...receipts as Stations };
}
export type Round = Awaited<ReturnType<typeof graph>>;
