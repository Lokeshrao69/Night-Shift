import { groupFailures } from './timeline.ts';
import { createHmac } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { child, directory, ensure, hash, local, read, sealed, uuid, type Local, type Proof } from './files.ts';
import { checkEvents, hex, journal, loadRound, time, type Activity, type Incident, type Round } from './receipts.ts';

function coverage(events: Activity[]) {
  const gaps: { from: string; to: string; reason: string }[] = [];
  let observed = 0, longest = 0, streak = 0;
  events.slice(1).forEach((e,i) => {
    const from = events[i].at, elapsed = time(e.at)-time(from);
    if (elapsed < 0 || elapsed > 15000 || e.event === 'resume') {
      gaps.push({from,to:e.at,reason:e.event === 'resume' ? 'Restart' : 'Heartbeat gap'});
      streak = 0;
    } else {
      observed += elapsed;
      streak += elapsed;
      longest = Math.max(longest,streak);
    }
  });
  return { gaps,observed,longest };
}
function matches(a?: Proof,b?: Proof) {
  return !!a && !!b && a.head === b.head && a.base === b.base && a.test === b.test &&
    a.evidence === b.evidence && a.ciBlob === b.ciBlob && a.runId === b.runId;
}
export function fresh(r: Round, proof: Proof | undefined, now: number, last: number, gaps: {to:string}[]) {
  const within = (at:number,limit:number) => at <= now && now-at <= limit;
  const gate = r.gateAt && time(r.gateAt);
  return !!gate && r.complete && r.status === 'pr_verified' && matches(r.revision,proof) && !r.failures.length &&
    within(gate,315000) && gate <= last && within(last,15000) && !gaps.some(g => time(g.to) >= gate) &&
    r.checked?.length === 2 && r.checked.every(t => within(t,86400000) && t <= gate) &&
    r.snapshots.some(s => s.source === 'target.main' && s.head === proof?.base && within(time(s.at),315000)) &&
    r.snapshots.some(s => s.source === 'candidate' && s.head === proof?.head && s.ci === 'success' && s.sonar === 'success' && within(time(s.at),315000));
}
export function project(dir:string, shift:string, ord:Local|null, now:number, latest:boolean) {
  const run = sealed(read(dir,'run.json'),shift);
  const start: string = run.start, minutes: number = run.minutes;
  time(start);
  ensure(run.shift === shift && hex(run.config) && Number.isInteger(minutes) && minutes >= 0 && minutes <= 420);
  const binding = hash(run);
  const log = read(dir,'execution.jsonl',16 << 20);
  const inputs = new Map<number,string>();
  const rounds: Round[] = [], queue = new Map<string,Incident>();
  const dirs = readdirSync(dir).filter(n => n.startsWith('cycle-'));
  ensure(dirs.length <= 100);
  for (let cycle=1;cycle<=dirs.length;cycle++) {
    ensure(dirs.includes(`cycle-${cycle}`) && (cycle === 1 || rounds.at(-1)?.complete));
    const r = loadRound(dir,cycle,binding,rounds.at(-1)?.at ?? start,queue,inputs);
    if (r) rounds.push(r); else ensure(cycle === dirs.length);
  }
  const events = journal(log,shift,binding,inputs);
  const end = events.at(-1)?.at ?? start, done = events.at(-1)?.event === 'end';
  if (done) ensure(rounds.length === dirs.length);
  checkEvents(events,rounds);
  ensure(read(dir,'execution.jsonl',16 << 20) === log);
  const timing = coverage(events), last = rounds.at(-1);
  const live = !done && latest && events.length > 0 && now >= time(end) && now-time(end) <= 15000;
  const passing = !!(live && last && time(start) <= now && events.every(e=>time(e.at)<=now) &&
    events.some(e=>e.cycle===last.cycle && e.event==='cycle_complete') &&
    fresh(last,ord?.proof,now,time(end),timing.gaps));
  const expires = passing && last ? Math.min(time(end)+15000,time(last.gateAt!)+315000,
    ...last.checked!.map(t=>t+86400000),...last.snapshots.filter(x=>x.source==='candidate'||x.source==='target.main').map(x=>time(x.at)+315000)) : null;
  const status = passing ? 'Fresh draft snapshot' : !last?.complete ? 'Incomplete · pending' :
    last.status === 'pr_verified' ? 'Historical gate · recheck required' : `Pending · ${last.status!.replaceAll('_',' ')}`;
  const candidate = rounds.findLast(r => r.revision)?.revision;
  const pinned = matches(candidate,ord?.proof);
  const count = (event:string) => events.filter(e => e.event === event).length;
  const failures = rounds.reduce((n,r) => n+r.failures.length,0);
  const summary = `${rounds.filter(r=>r.complete).length} cycles completed. ${queue.size} incidents need human review; absence later does not prove resolution. ` +
    `${failures} cycle-level failed observations. ${timing.gaps.length ? 'Observation interrupted; repeat an uninterrupted window.' : 'No recorded continuity breaks.'} ` +
    `${status}. No repairs or publication by this shift.`;
  return { start,minutes,end,done,live,passing,expires,status,summary,events,...timing,incidents:[...queue.values()],failures,
    failureGroups:groupFailures(rounds),
    reads:count('read')+count('retry'),retries:count('retry'),failedReads:count('read_failed'),recoveries:count('resume'),
    costUsd:null as number|null, modelCalls:0,
    rounds:rounds.map(r => ({cycle:r.cycle,at:r.at,stage:r.stage,complete:r.complete,failures:r.failures,snapshots:r.snapshots,
      gateAt:r.gateAt,attempt:r.attempt,outcome:r.status === 'pr_verified' ? 'Historical gate recorded' : r.status})),
    repair:candidate ? {base:candidate.base,head:candidate.head,pinned,expression:pinned ? ord?.expression : undefined,
      attempts:pinned ? ord?.attempts : undefined, history:pinned ? ord?.history : undefined} : null };
}
export type Shift = ReturnType<typeof project>;
export async function dashboard(root:string,secret:string,selection?:string) {
  const git = child(root,'.git');
  const ord = await local(git);
  const approval = ord ? {quarantine:ord.quarantine,reason:ord.reason,attempts:ord.attempts} : null;
  const runs: {key:string;start:string;dir:string;shift:string}[] = [];
  let blocked = 0;
  try {
    const base = directory(child(child(git,'proofshift-shifts'),'runs'));
    const names = readdirSync(base).filter(uuid);
    ensure(names.length <= 500);
    for (const shift of names) {
      try {
        const dir = directory(child(base,shift));
        const {start} = sealed(read(dir,'run.json',4096),shift);
        time(start);
        runs.push({dir,shift,start,key:createHmac('sha256',secret).update(shift).digest('hex').slice(0,24)});
      } catch { blocked++; }
    }
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') blocked++; }
  runs.sort((a,b)=>time(b.start)-time(a.start));
  const selected = selection ? runs.find(r=>r.key===selection) : runs[0];
  let shift: Shift|null = null;
  if (selected) {
    try { shift = project(selected.dir,selected.shift,ord,Date.now(),!blocked && selected === runs[0]); }
    catch { blocked++; }
  }
  return { runs:runs.map(({key,start})=>({key,start})),key:selected?.key,blocked,shift,approval };
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
