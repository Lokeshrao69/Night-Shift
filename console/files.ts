import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function ensure(ok: unknown): asserts ok { if (!ok) throw Error('Invalid evidence'); }
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const hash = (x: unknown) => digest(JSON.stringify(x));
export const uuid = (s: unknown): s is string => typeof s === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(s);
export function directory(path: string) {
  const st = lstatSync(path);
  ensure(st.isDirectory() && !st.isSymbolicLink() && realpathSync.native(path) === resolve(path));
  return path;
}
export function child(parent: string, name: string) {
  ensure(/^[a-zA-Z0-9_.-]+$/.test(name) && !name.endsWith('.'));
  const path = resolve(parent, name);
  ensure(path.startsWith(directory(parent) + sep));
  return path;
}
export function read(dir: string, name: string, limit = 8 << 20) {
  const path = child(dir, name);
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return undefined;
  ensure(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= limit && realpathSync.native(path) === path);
  const fd = openSync(path, 'r');
  try {
    const same = () => {
      const s = fstatSync(fd);
      ensure(s.dev === st.dev && s.ino === st.ino && s.nlink === 1 && s.size === st.size && s.mtimeMs === st.mtimeMs);
    };
    same();
    const bytes = Buffer.alloc(st.size);
    ensure(readSync(fd, bytes) === bytes.length);
    same();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } finally { closeSync(fd); }
}
export function sealed(raw: string | undefined, key: string) {
  ensure(raw);
  const { body } = JSON.parse(raw);
  ensure(typeof body === 'string' && raw === JSON.stringify({ body, checksum: digest(body) }));
  const item = JSON.parse(body);
  ensure(item.key === key && body === JSON.stringify({ key, data: item.data }));
  return item.data;
}
export type Proof = { runId: string; head: string; base: string; evidence: string; test: string; ciBlob: string };
export type Local = { attempts: number; reason: string; quarantine: boolean; proof?: Proof; expression?: string;
  history?: { attempt:number; regression:boolean; suite:boolean }[] };

// Bound the platform validator's recursive inspection before invoking it.
export function audit(dir: string) {
  auditDirectory(dir, { entries: 30000 }, 0);
}
function auditDirectory(dir: string, budget: { entries: number }, depth: number) {
  ensure(depth < 48);
  for (const name of readdirSync(directory(dir))) {
    ensure(--budget.entries >= 0 && name !== '..');
    const path = resolve(dir, name);
    const st = lstatSync(path);
    ensure(!st.isSymbolicLink() && path.startsWith(dir + sep));
    if (st.isDirectory()) auditDirectory(path, budget, depth + 1);
    else ensure(st.isFile() && st.nlink === 1 && st.size <= 32 << 20);
  }
}
export async function local(git: string): Promise<Local | null> {
  try {
    const ord = child(git, 'proofshift-ord');
    const active = read(ord, 'active.json', 4096)!;
    const p = JSON.parse(active);
    ensure(uuid(p.runId) && Object.keys(p).sort((a,b) => Number(a > b) - Number(a < b)).join() === 'base,ciBlob,runId,trusted' &&
      p.trusted === 'c23a8676590b9ffbfc8684ad3563ec82d514d0fd' && p.base !== p.trusted &&
      [p.base,p.ciBlob].every(s => typeof s === 'string' && /^[a-f\d]{40}$/.test(s)));
    const dir = child(ord, `run-${p.runId}`);
    const raw = read(dir, 'run.json')!;
    const { run, checksum } = JSON.parse(raw);
    ensure(hash(run) === checksum && run.runId === p.runId && run.binding === digest(active) && run.base === p.base &&
      run.incident === 'ORD-001' && read(dir,'binding') === run.binding && [0,1,2].includes(run.attempts));
    const attempts: number = run.attempts;
    if (run.terminal?.disposition === 'quarantined') {
      const reason = ['two_attempts_exhausted','invalid_final_evidence','independent_red_failed','compatibility_failed',
        'independent_candidate_failed','test_policy_rejected','incident_not_authorized','non_actionable_check_failure',
        'baseline_not_matching_red','handshake_failed','invalid_recovery_state'].find(s => s === run.terminal.reason);
      return { attempts, quarantine: true, reason: reason ?? 'Reason withheld' };
    }
    ensure(child(process.cwd(), '.git') === git && read(ord,'proof.json',4096));
    const bundle = lstatSync(child(ord,`${p.runId}.bundle`));
    ensure(bundle.isFile() && bundle.nlink === 1 && bundle.size > 0 && bundle.size <= 32 << 20);
    audit(dir);
    const modulePath = '../src/c2-proof.ts';
    const { localProof } = await import(modulePath);
    const proof = localProof('c1d');
    ensure(proof.format === 'c1d' && proof.disposition === 'local_pass_pending_sonar' && proof.runId === p.runId &&
      proof.head === run.candidate.head && raw === read(dir,'run.json') && active === read(ord,'active.json'));
    const expr = run.candidate.expression;
    const expression = typeof expr === 'string' && /^(?:page|limit|[0-9 ()*+\-]){1,80}$/.test(expr) && !/\*\*|--|\+\+/.test(expr) ? expr : undefined;
    const history = Array.from({length:attempts},(_,i)=>({attempt:i+1,
      regression:run.checks[i+1].results[0].exit === 0, suite:run.checks[i+1].results[1].exit === 0}));
    return { attempts, history, proof, expression, quarantine: false, reason: 'Independent checks passed · local only' };
  } catch { return null; }
}
