import { useId, useState } from 'react';
import { layout, overrunNote, utc } from './timeline.ts';
import type { Shift, Dashboard } from './dashboard.ts';
import type { Activity } from './receipts.ts';

type Props = Readonly<{s:Shift}>;
function Approval({approval:a}:Readonly<{approval:Dashboard['approval']}>) {
  return <section><h2>Current local decision · C1d</h2>{a?<p className={a.quarantine?'bad':''}>{a.quarantine?'Quarantined':'Not quarantined'} · {label(a.reason)} · {a.attempts}/2 attempts</p>:<p>Proof unavailable. Approval and quarantine status unknown.</p>}</section>;
}
export function Repair({s,approval}:Readonly<Props & {approval:Dashboard['approval']}>) {
  const r=s.repair;
  return <><section><div className="row"><h2>ORD-001 / Pagination</h2><span className={s.passing?'ok':'warn'}>{s.status}</span></div>
    <p>Historical C1d repair · last recorded candidate. This shift only observes. No current remote state is asserted.</p>
    {r?<><div className="split"><div><small>Before · independent regression</small><p className="bad">Red · assertion failed</p><code>{r.base}</code></div><div><small>After · independent regression</small><p className="ok">Green · passed locally</p><code>{r.head}</code></div></div>
      <p>{r.pinned?'Revalidated against active proof':'Historical station receipt only · not revalidated'} · Attempts {r.attempts??'unknown'}</p>
      {r.pinned && <><p>Changed files · orders implementation modified / ORD-001 regression added</p><p>Priority · medium / duplicate fulfillment risk</p></>}
      {r.history?.map(h=><p key={h.attempt}>Repair attempt {h.attempt} · regression {h.regression?'passed':'failed'} · suite {h.suite?'passed':'failed'}</p>)}
      {r.expression?<pre>Prior expression unavailable{'\n'}<span className="ok">+ {r.expression}</span></pre>:<p>Arithmetic diff unavailable.</p>}</>:<p>No local proof in this shift. Regression outcomes, changes and diff unavailable.</p>}</section>
    <Approval approval={approval}/>
    <section><h2>Check ledger · historical observations</h2><p>Main checks never establish a verified draft. Select a commit to inspect its local check record.</p>
      {s.rounds.slice().reverse().map(c=><article key={c.cycle}><h3>C{c.cycle} · <time>{utc(c.at,s.start)}</time> / {label(c.outcome??'incomplete')}</h3>
        {c.gateAt && <p>Draft gate <time>{utc(c.gateAt,s.start)}</time> UTC · workflow attempt {c.attempt}</p>}
        {c.snapshots.map(x=>{const anchor=`checks-${c.cycle}-${x.source}`;return <div key={anchor} className="check"><a href={'#'+anchor}>{x.head.slice(0,10)}</a> {x.source} · <time>{utc(x.at,s.start)}</time><div tabIndex={-1} id={anchor}><code>{x.head}</code><p>CI <span className={tone(x.ci)}>{x.ci}</span> / Sonar <span className={tone(x.sonar)}>{x.sonar}</span></p></div></div>;})}
        {c.failures.map(f=><p className="bad" key={f.source}>{f.source} · {label(f.reason)}</p>)}</article>)}
    </section></>;
}
export function Morning({s,download}:Readonly<Props & {download:(format:string)=>Promise<void>}>) {
  const [failed,setFailed]=useState(false);
  return <><section><small>{s.done?'Completed':'Interim'} · {s.minutes===0?'Single check':s.minutes<420?'Short smoke':'Scheduled'}</small><h2><time>{utc(s.start,s.start,true)}</time> – <time>{utc(s.end,s.start,true)} UTC</time></h2><p>{s.summary}</p>
    {s.done?<div className="flex flex-wrap gap-2">{['json','html','md'].map(f=><button key={f} onClick={()=>{setFailed(false);download(f).catch(()=>setFailed(true));}}>Download {f==='md'?'Markdown':f.toUpperCase()}</button>)}</div>:<p>Downloads require the final end event and completed receipts.</p>}
    {failed && <p role="alert">Report unavailable. Check evidence and session.</p>}
    <p>Observed {duration(s.observed)} · longest continuous {duration(s.longest)} · {s.recoveries} resumes</p>
    <h3>Individual read attempts</h3>
    <p>{s.reads.toLocaleString('en-US')} attempts · {s.failedReads.toLocaleString('en-US')} failed · {s.retries.toLocaleString('en-US')} retries</p>
    <h3>Cycle-level failed observations · {s.failures}</h3>
    {s.failureGroups.map(g=><p key={g.source+':'+g.reason}>{g.source} · {label(g.reason)} · {g.count} {g.count===1?'cycle':'cycles'} ({g.range})</p>)}
    {!!s.failures && <p className="warn">Review access, quotas and pagination. Repeat incomplete reads.</p>}
    </section><Timeline s={s}/></>;
}
export function Settings({data}:Readonly<{data:Dashboard}>) {
  return <><section><h2>Observation scope</h2><p>{data.shift?.rounds.some(c=>c.stage!=='input')?'Recorded aliases · platform / target':'No observed targets'}. Current discovery grant is not read.</p>
    <p>Issues, failed workflows and main checks on both aliases. Open Sonar findings on platform only. Unique matching draft required on target.</p>
    <h3>Omega schedule</h3><p>Immediate, then every 5 minutes from actual starts · 420 minutes maximum. Selected duration: {data.shift?data.shift.minutes+' min (0 = check)':'unavailable'}.</p>
    <p>Heartbeat 10 s · gap tolerance 15 s · console refresh 5 s while visible.</p></section>
    <section><h2>Approval & limits</h2><p>Read only · no publication or repair permission. Exact-head CI and Sonar required within 24 hours. Snapshot age limit 315 seconds.</p><p>Shift: 0 model calls · cost unmeasured. Historical C1d policy: 2 repair attempts, $0 additional spend, billing unverified.</p></section><Approval approval={data.approval}/></>;
}
export function duration(ms:number) {
  if (ms<0) return 'Clock reversed';
  return [ms/3600000,ms/60000%60,ms/1000%60].map(n=>String(Math.floor(n)).padStart(2,'0')).join(':');
}
const label = (s:string) => s.replaceAll('_',' ');
const tone = (s:string) => /failure|failed|unsafe|timeout/.test(s)?'bad':/reuse|resume|recovery|Omega/.test(s)?'omega':/gap|stale|missing|pending|ambiguous|unknown|blocked/.test(s)?'warn':'';
function Line({e,start}:Readonly<{e:Activity;start:string}>) {
  return <div className="event"><time>{utc(e.at,start)}</time><div><strong className={tone(e.event)}>{label(e.event)}</strong><small>{e.source ?? `Cycle ${e.cycle}`} {e.attempt && ` / attempt ${e.attempt}`}</small></div></div>;
}
function Timeline({s}:Props) {
  const grid = useId();
  const window = layout(s.start,s.end,s.minutes);
  const {position:x,cells,ticks} = window;
  const first = s.events[0]?.at;
  const note = overrunNote(window,s.done);
  return <section><div className="row"><h2>Observation window</h2><small>{cells} × 5 MIN · UTC</small></div>
    <div className="legend"><span>Observed <b>{duration(s.observed)}</b></span><span className="warn">Breaks {s.gaps.length}</span><span className="omega">Ω Cycle starts {s.rounds.length}</span></div>
    <svg className="strip" viewBox="0 0 1000 48" preserveAspectRatio="none" role="img" aria-label={`${duration(s.observed)} observed, ${s.gaps.length} gaps, ${s.rounds.length} cycle starts`}>
      <rect width="1000" height="35" y="9" fill="#293343"/>
      {s.events.slice(1).map((e,i)=>{
        const from=s.events[i].at, delta=Date.parse(e.at)-Date.parse(from);
        return delta>0 && delta<=15000 && e.event!=='resume'?<rect key={i} x={x(from)} width={x(e.at)-x(from)} y="9" height="35" fill="#8ba9c9"/>:null;
      })}
      <defs><pattern id={grid} width={1000/cells} height="48" patternUnits="userSpaceOnUse">
        <rect width={Math.min(2,200/cells)} height="48" fill="#121923"/>
      </pattern></defs>
      <rect width="1000" height="48" fill={`url(#${grid})`}/>
      {s.gaps.map((g,i)=><rect key={i} x={x(g.from)} width={Math.max(3,x(g.to)-x(g.from))} y="9" height="35" fill="#f6bd70"/>)}
      {s.rounds.map(r=><path key={r.cycle} d={`M${x(r.at)} 0v8`} stroke="#bda6ff" strokeWidth="4"><title>Cycle {r.cycle} · {utc(r.at,s.start)}</title></path>)}
    </svg>
    {!!ticks.length && <svg className="ticks" width="100%" height="24">{ticks.map(t=><text key={t.boundary} x={`${t.percent}%`} y="16" textAnchor="middle">{t.label}</text>)}</svg>}
    {first && <div className="axis"><time>{utc(first,s.start,true)}</time><time>{utc(s.end,s.start,true)}</time></div>}
    <details><summary>Coverage ledger{note && <span className="warn"> · {note}</span>}</summary>
      {first?<p>First event <time>{utc(first,s.start,true)}</time> → last event <time>{utc(s.end,s.start,true)}</time> UTC</p>:<p>No events yet.</p>}
      {s.rounds.map(r=><p key={r.cycle}>C{r.cycle} · <time>{utc(r.at,s.start)}</time> · {r.complete?'complete':`saved through ${r.stage}`} · {label(r.outcome ?? 'pending')}</p>)}
      {s.gaps.map((g,i)=><p className="warn" key={i}>{g.reason} · <time>{utc(g.from,s.start,true)}</time> → <time>{utc(g.to,s.start,true)}</time></p>)}
    </details></section>;
}
export function Overview({s,go}:Readonly<Props & {go:(i:number)=>void}>) {
  const tool = s.events.findLast(e=>!!e.attempt);
  return <><div className="metrics">{[['Human review',s.incidents.length],['Failed observations',s.failures],['Read attempts',s.reads],['Measured cost',s.costUsd===null?'Unknown':`$${s.costUsd}`]].map(([k,v])=><section key={k}><small>{k}</small><strong>{v}</strong></section>)}</div>
    <Timeline s={s}/><div className="row"><span className={s.passing?'ok':'warn'}>ORD-001 · {s.status}</span><button onClick={()=>go(3)}>Inspect repair →</button></div>
    <div className="split"><Queue s={s} open={()=>go(1)}/><Stream s={s} open={()=>go(2)}/></div>
    <section><h2>Last tool activity</h2>{tool?<Line start={s.start} e={tool}/>:<p>No provider requests recorded.</p>}</section></>;
}
type Panel = Readonly<Props & {open?:()=>void}>;
export function Queue({s,open}:Panel) {
  const [query,search]=useState(''),[source,filter]=useState(''),[limit,more]=useState(50);
  const rows = s.incidents.filter(i=>(!source || source===i.source) && `${i.source} ${i.number??''} R${i.index} ${utc(i.last,s.start,true)}`.includes(query.toLowerCase().replace(/^r/,'R')));
  return <section><div className="row"><h2>Incident queue · {rows.length}</h2>{open && <button onClick={open}>View all →</button>}</div>
    {!open && <div className="row"><input type="search" aria-label="Search incidents" placeholder="Source, issue, reference or UTC" value={query} onChange={e=>search(e.target.value)}/>
      <select aria-label="Filter source" value={source} onChange={e=>filter(e.target.value)}><option value="">All sources</option>{[...new Set(s.incidents.map(i=>i.source))].map(x=><option key={x}>{x}</option>)}</select></div>}
    {rows.length?<div className="scroll"><table><thead><tr><th>Source</th><th>Ref</th><th>Last UTC</th>{!open && <><th>First UTC</th><th>Priority</th></>}<th>Review</th></tr></thead>
      <tbody>{rows.slice(0,open?6:limit).map(i=><tr key={i.index}><td>{i.source}</td><td>{i.number?'#'+i.number:'R'+i.index}</td><td>{utc(i.last,s.start,true)}</td>{!open && <><td>{utc(i.first,s.start,true)}</td><td>Unknown</td></>}<td className="warn">{i.cycle===s.rounds.length?'Held':'Earlier'}</td></tr>)}</tbody></table></div>:<p>{query||source?'No matches.':'No incidents recorded. Check source coverage before drawing conclusions.'}</p>}
    {!open && rows.length>limit && <button onClick={()=>more(limit+50)}>Show more</button>}<p>Human review only. Earlier does not mean resolved.</p></section>;
}
export function Stream({s,open}:Panel) {
  if (open) return <section><div className="row"><h2>Event stream</h2><button onClick={open}>Activity →</button></div>{s.events.slice(-6).reverse().map((e,i)=><Line start={s.start} key={i} e={e}/>)}{!s.events.length && <p>No events yet.</p>}</section>;
  const groups:{name:string;rows:Activity[]}[]=[];
  const pulses = s.events.filter(e=>e.event==='heartbeat');
  for (const e of s.events) {
    if (e.event==='heartbeat') continue;
    if (!groups.length || /^(begin_|reuse_|cycle_|resume|start|end)/.test(e.event)) groups.push({name:`C${e.cycle} / ${label(e.event)}`,rows:[]});
    groups.at(-1)!.rows.push(e);
  }
  return <><section><details><summary>Heartbeats · {pulses.length}</summary>{pulses.map((e,i)=><Line start={s.start} key={i} e={e}/>)}</details></section>
    {groups.map((g,i)=>{
      const attempts = new Map<string,Activity[]>();
      for (const e of g.rows) {
        const key = e.attempt ? `${e.source} / attempt ${e.attempt}` : 'Handoff';
        if (!attempts.has(key)) attempts.set(key,[]);
        attempts.get(key)!.push(e);
      }
      return <section key={i}><h2 className="omega">Ω {g.name}</h2>{[...attempts].map(([key,rows])=><div key={key}>
        {key!=='Handoff' && <h3>{key}</h3>}{rows.map((e,j)=><Line start={s.start} key={j} e={e}/>)}</div>)}</section>;
    })}</>;
}
