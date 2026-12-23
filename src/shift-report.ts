import { join } from 'node:path';
import { interval, put, type Manifest, type Round } from './shift-store.ts';
import type { Config } from './shift-sources.ts';

export type Entry = { at: string; event: string; cycle: number; shift: string; key: string; attempt?: number };
export function coverage(events: Entry[]) {
  let continuousMs = 0, longestMs = 0, observedMs = 0;
  const gaps = [];
  for (let i = 1; i < events.length; i++) {
    const from = events[i - 1].at, to = events[i].at;
    const elapsed = Date.parse(to) - Date.parse(from);
    if (elapsed > 15000 || elapsed < 0 || events[i].event === 'resume') {
      gaps.push({ from, to, elapsed, reason: events[i].event === 'resume' ? 'restart' : 'heartbeat_gap' });
      continuousMs = 0;
    } else {
      observedMs += elapsed;
      continuousMs += elapsed;
      longestMs = Math.max(longestMs, continuousMs);
    }
  }
  return { observedMs, continuousMs, longestMs, interrupted: gaps.length > 0, gaps };
}
export function report(run: Manifest, rounds: Round[], events: Entry[], config: Config) {
  const last = rounds.at(-1)!;
  const end = events.at(-1)!.at;
  const timing = coverage(events);
  const incidents = new Map<string, { source: string; sourceId: string | number; number?: number; first: string; last: string;
    disposition: string; link?: string; cycle: number }>();
  const proofs = new Map<string, object>();
  const failures = [];
  const history = [];
  const unexpected: { source: string; cycle: number; before: string | null; state: string }[] = [];
  const previousStates = new Map<string, string>();
  function track(source: string, cycle: number, state: string, normal: boolean) {
    const before = previousStates.get(source);
    if (state !== before && (!normal || before)) unexpected.push({ source, cycle, before: before ?? null, state });
    previousStates.set(source, state);
  }
  let previous = run.start;
  for (const round of rounds) {
    const { cycle, at, triage, repair, verify } = round;
    const betweenChecksMs = Date.parse(at) - Date.parse(previous);
    previous = at;
    const main = [];
    for (const row of triage) {
      if (row.failure) failures.push({ cycle, source: row.source, at: row.at, failure: row.failure });
      track(row.source, cycle, row.failure ?? 'available', !row.failure);
      if (!Array.isArray(row.data)) {
        if (row.data) {
          const { head, ci, sonar } = row.data;
          const ok = ci.state === 'success' && sonar.state === 'success';
          track(row.source + '.checks', cycle, `${head}:${ci.state}:${sonar.state}`, ok);
          main.push({ source: row.source, at: row.at, ...row.data, disposition: ok ? 'observed_only' : 'human_review' });
        }
        continue;
      }
      for (const item of row.data) {
        const { key, source, sourceId, number, disposition } = item;
        const root = `https://github.com/${config.platform.name}`;
        const link = source === 'platform.issues' ? `${root}/issues/${number}` :
          source === 'platform.actions' ? `${root}/actions/runs/${sourceId}` : undefined;
        incidents.set(key, { source, sourceId, number, disposition, link, cycle,
          first: incidents.get(key)?.first ?? row.at, last: row.at });
      }
    }
    if (repair.candidate) {
      const { base, head, test, regression, evidence, independentBase, independentHead } = repair.candidate;
      proofs.set(head, { base, head, test, regression, evidence, independentBase, independentHead });
    }
    track('draft', cycle, verify.status, verify.status === 'pr_verified');
    history.push({ cycle, at, betweenChecksMs, late: betweenChecksMs > interval + 15000, main,
      local: repair.candidate?.head ?? null, verification: verify });
  }
  const gate = last.verify.gate;
  const age = Date.parse(end) - Date.parse(gate?.observed ?? last.at);
  const snapshot = last.verify.candidate?.data;
  const expired = !!gate && (!snapshot || [snapshot.ci, snapshot.sonar].some(check =>
    !check.completed || Date.parse(end) - Date.parse(check.completed) > 86400000));
  const stale = expired || !(age >= 0 && age <= interval + 15000) ||
    timing.gaps.some(g => Date.parse(g.to) >= Date.parse(gate?.observed ?? last.at));
  const status = stale ? 'stale_recheck_required' : last.verify.status;
  const next = ['Read-only observation. No repair generated or published. Historical C1d evidence only.',
    'Require human review for all incidents; absence on a later poll does not establish resolution.'];
  if (status !== 'pr_verified') next.push('Keep ORD-001 pending. Check pinned proof, base, unique open draft and fresh exact-head CI and Sonar.');
  if (failures.length) next.push('Check access, quotas, source identity and pagination; repeat incomplete reads.');
  if (timing.interrupted || history.some(h => h.late)) next.push('Observation was discontinuous. Inspect gaps and start a new uninterrupted window.');
  const count = (event: string) => events.filter(e => e.event === event).length;
  return { title: 'Morning Report', shift: run.shift, mode: !run.minutes ? 'single check' : run.minutes < 420 ? 'short smoke' : 'scheduled',
    start: run.start, end, requestedMinutes: run.minutes, wallMs: Date.parse(end) - Date.parse(run.start), ...timing,
    cycles: rounds.length, status, stale, next, measuredCostUsd: null, modelCalls: 0,
    reads: count('read') + count('retry'), retries: count('retry'), failedReads: count('read_failed'),
    recoveries: count('resume'), reusedStations: events.filter(e => e.event.startsWith('reuse_')).length,
    humanReview: incidents.size, incidents: [...incidents.values()].map(i => ({ ...i, seenInLatest: i.cycle === last.cycle })),
    historicalProofs: [...proofs.values()], failures, unexpected, history };
}
export function render(dir: string, data: ReturnType<typeof report>) {
  const json = JSON.stringify(data, null, 2);
  const summary = `${data.status} · ${data.cycles} checks · ${data.humanReview} human reviews · ${data.failures.length} incomplete sources`;
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  put(join(dir, 'morning.json'), json);
  put(join(dir, 'morning.md'), `# Morning Report\n\n${summary}\n\n${data.next.map(n => '- ' + n).join('\n')}\n\n` +
    '```json\n' + json.replaceAll('`', '\\u0060') + '\n```\n');
  put(join(dir, 'morning.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Morning Report</title>
<style>body{background:#111827;color:#f9fafb;font:1rem/1.6 system-ui;margin:auto;padding:2rem;max-width:75rem}h1,h2{color:#93e6de}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<main><h1>Morning Report</h1><p>${escape(summary)}</p><h2>Next actions</h2><ul>${data.next.map(n => `<li>${escape(n)}</li>`).join('')}</ul>
<h2>Evidence and coverage</h2><pre>${escape(json)}</pre></main></html>`);
}
