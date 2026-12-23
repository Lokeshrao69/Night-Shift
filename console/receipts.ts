import { child, digest, ensure, hash, read, sealed, uuid, type Proof } from './files.ts';

const sources = ['platform.issues','platform.actions','platform.main','target.issues','target.actions','target.main','platform.sonar'];
const failures = ['unsafe_or_incomplete','unavailable_or_timeout'];
const states = ['missing','ambiguous','pending','unknown','stale','failure','success'];
const statuses = ['local_proof_blocked','local_proof_changed','scope_or_revision_conflict','ambiguous_or_not_matching_draft',
  'missing_draft','exact_gate_incomplete_or_stale','snapshot_changed','draft_read_unavailable','pr_verified'];
const stages = ['triage','repair','verify'];
const actions = ['start','resume','heartbeat','gap','idle_until_due_or_end','cycle_start','cycle_resume','cycle_complete','end',
  ...stages.flatMap(s => ['begin_','saved_','reuse_'].map(prefix => prefix + s)), ...statuses];
const reads = ['read','retry','read_failed','observed',...failures];
const id = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;
const sha = (s: unknown) => typeof s === 'string' && /^[a-f\d]{40}$/.test(s);
export const hex = (s: unknown) => typeof s === 'string' && /^[a-f\d]{64}$/.test(s);
export function time(s: unknown): number {
  ensure(typeof s === 'string' && s.length === 24 && new Date(s).toISOString() === s);
  return Date.parse(s);
}
export type Activity = { at: string; cycle: number; event: string; source?: string; attempt?: number };
export function journal(raw: string | undefined, shift: string, binding: string, inputs = new Map<number,string>()) {
  const events: Activity[] = [];
  if (raw === undefined) return events;
  const lines = raw.split('\n');
  ensure(lines.pop() === '' && lines.length <= 40000);
  let previous = binding;
  for (const line of lines) {
    const { entry, checksum } = JSON.parse(line);
    const { at, cycle, event, key, attempt } = entry;
    time(at);
    ensure(entry.shift === shift && checksum === digest(previous + JSON.stringify(entry)) && line === JSON.stringify({entry,checksum}) &&
      Number.isInteger(cycle) && cycle >= 0 && cycle <= 100 && events.at(-1)?.event !== 'end');
    ensure(events.length ? event !== 'start' : cycle === 0 && ['start','resume'].includes(event));
    const tool = reads.includes(event);
    ensure(tool ? [...sources,'candidate','draft'].includes(key) : actions.includes(event) && hex(key));
    if (tool) ensure(cycle > 0);
    else if (['start','resume','heartbeat','gap','end'].includes(event)) ensure(key === binding);
    else if (event === 'idle_until_due_or_end') ensure(key === digest(`${binding}:${cycle+1}`));
    else {
      const input = inputs.get(cycle);
      ensure(input);
      if (event === 'cycle_complete') ensure(key === digest(input));
      else if (/^(begin|saved|reuse)_/.test(event)) ensure(key === hash({input,stage:event.split('_')[1]}));
      else ensure(key === digest(`${binding}:${cycle}`));
    }
    if (['read','retry','read_failed'].includes(event)) ensure([1,2,3].includes(attempt) &&
      (event !== 'read' || attempt === 1) && (event !== 'retry' || attempt > 1));
    else ensure(attempt === undefined);
    events.push({ at, cycle, event, source: tool ? key : undefined, attempt });
    previous = checksum;
  }
  return events;
}
export type Incident = { source: string; number?: number; first: string; last: string; cycle: number; index: number };
export type Snapshot = { source: string; at: string; head: string; ci: string; sonar: string };
export type Round = { at: string; cycle: number; stage: string; complete: boolean; status?: string; revision?: Proof;
  snapshots: Snapshot[]; failures: { source: string; reason: string }[]; gateAt?: string; checked?: number[]; attempt?: number };
function snapshot(row: any, round: Round) {
  const { source, at, data } = row;
  ensure(sha(data.head));
  const checked: number[] = [];
  for (const c of [data.ci,data.sonar]) {
    ensure(states.includes(c.state));
    if (!['missing','ambiguous'].includes(c.state)) ensure(id(c.id));
    if (c.completed != null) time(c.completed);
    if (c.state === 'success') {
      const age = time(at) - time(c.completed);
      ensure(age >= 0 && age <= 86400000);
      checked.push(time(c.completed));
    }
  }
  round.snapshots.push({source,at,head:data.head,ci:data.ci.state,sonar:data.sonar.state});
  return checked;
}
function failed(row: any, round: Round) {
  time(row.at);
  if (row.failure === null) return false;
  ensure(failures.includes(row.failure) && row.data === null);
  round.failures.push({source:row.source,reason:row.failure});
  return true;
}
function triage(rows: any, round: Round, incidents: Map<string,Incident>) {
  ensure(Array.isArray(rows) && rows.length === sources.length);
  const held: string[] = [];
  rows.forEach((row,i) => {
    const source = sources[i];
    ensure(row.source === source);
    if (failed(row,round)) return;
    if (source.endsWith('.main')) { snapshot(row,round); return; }
    ensure(Array.isArray(row.data) && row.data.length <= 1000);
    for (const item of row.data) {
      ensure(item.source === source && item.authorization === 'none' && item.disposition === 'human_review' && hex(item.key) &&
        (source.endsWith('.sonar') ? hex(item.sourceId) : id(item.sourceId)));
      const number = source.endsWith('.issues') ? item.number : undefined;
      if (source.endsWith('.issues')) ensure(id(number));
      held.push(item.key);
      const prior = incidents.get(item.key);
      ensure(!prior || prior.source === source && prior.number === number);
      incidents.set(item.key,{source,number,first:prior?.first ?? row.at,last:row.at,cycle:round.cycle,index:prior?.index ?? incidents.size+1});
      ensure(incidents.size <= 10000);
    }
  });
  return held;
}
function verify(v: any, r: Round) {
  const { status, gate, candidate } = v;
  ensure(statuses.includes(status) && (status === 'pr_verified') === !!gate && (status === 'local_proof_blocked') === !r.revision);
  if (candidate) {
    ensure(candidate.source === 'candidate' && r.revision);
    if (!failed(candidate,r)) {
      ensure(candidate.data.head === r.revision.head);
      r.checked = snapshot(candidate,r);
    }
  }
  if (gate) {
    const data = candidate.data;
    ensure(gate.sha === r.revision?.head && [gate.pr,gate.run,gate.attempt,gate.testCheck,gate.sonarCheck].every(id) &&
      gate.testCheck !== gate.sonarCheck && data.ci.id === gate.testCheck && data.sonar.id === gate.sonarCheck &&
      data.ci.state === 'success' && data.sonar.state === 'success' && time(gate.observed) >= time(r.at));
    r.gateAt = gate.observed;
    r.attempt = gate.attempt;
  }
  r.status = status;
}

export function loadRound(root: string, cycle: number, binding: string, prior: string, incidents: Map<string,Incident>, inputs: Map<number,string>) {
  const dir = child(root, `cycle-${cycle}`);
  const raw = read(dir,'input.json');
  if (raw === undefined) return null;
  const pinned = sealed(raw,digest(`${binding}:${cycle}`));
  ensure(pinned.cycle === cycle && pinned.binding === binding && time(pinned.at) >= time(prior));
  const input = JSON.stringify(pinned);
  inputs.set(cycle,input);
  const round: Round = {cycle,at:pinned.at,stage:'input',complete:false,snapshots:[],failures:[]};
  const receipts: Record<string,unknown> = {};
  let held: string[] = [];
  for (const [i,stage] of stages.entries()) {
    const bytes = read(dir,stage+'.json');
    if (bytes === undefined) continue;
    const {previous,at,value} = sealed(bytes, hash({input,stage}));
    ensure(Object.keys(receipts).length === i && previous === hash(receipts) && time(at) >= time(round.at) && value && typeof value === 'object');
    if (stage === 'triage') held = triage(value,round,incidents);
    if (stage === 'repair') {
      ensure(hash(value.held) === hash(held));
      const c = value.candidate;
      if (c !== null) {
        ensure(uuid(c.runId) && c.base !== c.head && [c.head,c.base,c.ciBlob].every(sha) && [c.test,c.evidence].every(hex) &&
          c.regression === 'ORD-001' && c.independentBase === 'red' && c.independentHead === 'green' && c.disposition === 'local_pass_pending_sonar');
        round.revision = c;
      }
    }
    if (stage === 'verify') {
      verify(value,round);
      if (round.gateAt) ensure(time(round.gateAt) <= time(at));
    }
    receipts[stage] = value;
    round.stage = stage;
  }
  const saved = read(dir,'omega.json');
  const count = Object.keys(receipts).length;
  if (saved !== undefined) {
    const {input:original,checkpoint,checksum} = JSON.parse(saved);
    const n = checkpoint.completedNodeIds.length;
    ensure(original === input && checksum === hash({input,checkpoint}) && checkpoint.phase === 'after_superstep' &&
      (n === 1 || n === 2) && n <= count && JSON.stringify(checkpoint.completedNodeIds) === JSON.stringify(stages.slice(0,n)) &&
      JSON.stringify(checkpoint.nextNodeIds) === JSON.stringify([stages[n]]));
  } else ensure(count <= 1);
  const marker = read(dir,'complete.json');
  if (marker !== undefined) {
    ensure(count === 3 && sealed(marker,digest(input)) === hash(receipts));
    round.complete = true;
  }
  return round;
}
export function checkEvents(events: Activity[], rounds: Round[]) {
  for (const e of events) {
    ensure(e.cycle <= rounds.length);
    const r = rounds[e.cycle-1];
    if (e.event === 'cycle_complete') ensure(r?.complete);
    if (statuses.includes(e.event)) ensure(r?.complete && e.event === r.status);
    if (/^(saved|reuse)_/.test(e.event)) ensure(r && stages.indexOf(r.stage) >= stages.indexOf(e.event.split('_')[1]));
  }
  if (events.at(-1)?.event === 'end') ensure(rounds.length && events.at(-1)?.cycle === rounds.length && rounds.every(r => r.complete));
  for (const r of rounds) {
    if (r.complete) ensure(events.some(e => e.cycle === r.cycle && (e.event === 'cycle_start' || e.event === 'cycle_resume')));
  }
}
