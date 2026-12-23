import { omegaDurableTaskScheduleDueState } from '@future-agi/omega-core';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { safeDirectory } from './c1-state.ts';
import { approve, valid } from './c2-read.ts';
import { digest } from './workflow.ts';
import { discover, review, verify } from './shift-sources.ts';
import { directory, file, graph, interval, load, seal, stamp, type Cycle, type Manifest, type Round } from './shift-store.ts';
import { render, report, type Entry } from './shift-report.ts';

export function parse(args: string[]) {
  const [mode, option, value] = args;
  if (mode === 'resume') {
    valid(args.length === 2 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(option));
    return { shift: option, resume: true, minutes: 0 };
  }
  if (mode === 'check') valid(args.length === 1);
  else valid(mode === 'start' && (args.length === 1 || args.length === 3 && option === '--minutes' &&
    /^[1-9]\d{0,2}$/.test(value) && Number(value) <= 420));
  return { shift: randomUUID(), resume: false, minutes: mode === 'check' ? 0 : Number(value ?? 420) };
}

function journal(path: string, shift: string, binding: string, resume: boolean) {
  const events: Entry[] = [];
  let previous = binding;
  if (file(path)) {
    valid(resume);
    const lines = readFileSync(path, 'utf8').split('\n');
    valid(lines.pop() === '');
    for (const line of lines) {
      const { entry, checksum } = JSON.parse(line);
      valid(entry.shift === shift && new Date(entry.at).toISOString() === entry.at &&
        checksum === digest(previous + JSON.stringify(entry)));
      events.push(entry);
      previous = checksum;
    }
  }
  let failed = false;
  function append(entry: Entry) {
    valid(!failed);
    const checksum = digest(previous + JSON.stringify(entry));
    failed = true;
    const present = file(path);
    valid(present === !!events.length);
    appendFileSync(path, JSON.stringify({ entry, checksum }) + '\n', { flag: present ? 'a' : 'wx', mode: 0o600, flush: true });
    previous = checksum;
    events.push(entry);
    failed = false;
  }
  function log(cycle: number, event: string, key: string, attempt?: number) {
    const at = stamp();
    const prior = events.at(-1);
    if (prior && event !== 'resume' && Date.parse(at) - Date.parse(prior.at) > 15000)
      append({ at, shift, cycle, event: 'gap', key: binding });
    append({ at, shift, cycle, event, key, attempt });
  }
  return { events, log };
}

async function supervise(request: ReturnType<typeof parse>) {
  const { shift, resume, minutes } = request;
  const approval = resolve('.proofshift-c2/approved.json');
  safeDirectory(resolve('.proofshift-c2'));
  valid(file(approval));
  const raw = readFileSync(approval, 'utf8');
  const config = approve(JSON.parse(raw));
  safeDirectory(resolve('.git'));
  const root = directory(resolve('.git/proofshift-shifts'));
  const dir = join(directory(join(root, 'runs')), shift);
  if (!resume) mkdirSync(dir, { mode: 0o700 });
  safeDirectory(dir, true);
  const manifest = join(dir, 'run.json');
  if (!resume) seal(manifest, shift, { shift, minutes, start: stamp(), config: digest(raw) });
  const run = load<Manifest>(manifest, shift);
  valid(run.shift === shift && run.config === digest(raw) && Number.isInteger(run.minutes) && run.minutes >= 0 &&
    run.minutes <= 420 && new Date(run.start).toISOString() === run.start);
  const binding = digest(JSON.stringify(run));
  const deadline = Date.parse(run.start) + run.minutes * 60000;
  const { events, log } = journal(join(dir, 'execution.jsonl'), shift, binding, resume);
  const finished = events.at(-1)?.event === 'end';
  const rounds: Round[] = [];
  let cycle = events.at(-1)?.cycle ?? 0;
  if (!finished) log(cycle, resume ? 'resume' : 'start', binding);
  console.log(JSON.stringify({ shift }));
  const heartbeat = finished ? undefined : setInterval(() => {
    try { log(cycle, 'heartbeat', binding); } catch { process.exit(1); }
  }, 10000);
  try {
    for (;;) {
      const next = rounds.length + 1;
      const folder = join(dir, `cycle-${next}`);
      const input = join(folder, 'input.json');
      const key = digest(`${binding}:${next}`);
      const previous = rounds.at(-1)?.at;
      if (!file(input)) {
        if (finished) break;
        valid(!events.some(e => e.cycle >= next && e.event === 'cycle_start'));
        const now = stamp();
        if (previous && Date.parse(now) >= deadline) break;
        const due = omegaDurableTaskScheduleDueState({ taskId: shift, scheduleId: 'discovery', cadence: 'interval',
          intervalMs: interval, lastRunAt: previous }, now);
        if (!due.due) {
          valid(previous);
          const delay = Math.min(deadline, Date.parse(previous) + interval) - Date.now();
          if (delay > 0) {
            log(rounds.length, 'idle_until_due_or_end', key);
            await wait(delay);
          }
          continue;
        }
        directory(folder);
        seal(input, key, { cycle: next, at: stamp(), binding });
      }
      const pinned = load<Cycle>(input, key);
      valid(pinned.binding === binding && pinned.cycle === next && new Date(pinned.at).toISOString() === pinned.at &&
        Date.parse(pinned.at) >= Date.parse(previous ?? run.start));
      const complete = file(join(folder, 'complete.json'));
      valid(complete || !finished && !events.some(e => e.cycle === next && e.event === 'cycle_complete'));
      if (!complete) {
        cycle = next;
        log(next, events.some(e => e.cycle === next && e.event === 'cycle_start') ? 'cycle_resume' : 'cycle_start', key);
      }
      const audit = (event: string, source: string, attempt?: number) => log(next, event, source, attempt);
      const round = await graph(folder, pinned, {
        triage: () => discover(config, audit),
        repair: async prior => review(prior.triage!),
        verify: prior => verify(config.target, prior.repair!, audit)
      }, audit);
      rounds.push(round);
      if (!complete) audit(round.verify.status, key);
    }
    valid(rounds.length > 0 && rounds.length === cycle);
    if (!finished) log(cycle, 'end', binding);
    const data = report(run, rounds, events, config);
    render(dir, data);
    console.log(JSON.stringify({ shift, cycles: data.cycles, status: data.status, interrupted: data.interrupted }));
  } finally { clearInterval(heartbeat); }
}

if (import.meta.main) {
  try {
    const request = parse(process.argv.slice(2));
    valid(process.platform === 'win32');
    const lock = createServer(socket => socket.destroy());
    await new Promise<void>((ok, fail) => {
      lock.once('error', fail);
      lock.listen('\\\\.\\pipe\\proofshift-overnight-writer', ok);
    });
    try { await supervise(request); }
    finally { await new Promise<void>(done => lock.close(() => done())); }
  } catch {
    console.error('Shift blocked: check arguments, operator setup, exclusive lock and durable evidence.');
    process.exitCode = 1;
  }
}
