import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Dashboard, Shift } from './dashboard.ts';
import { Overview, Queue, Stream, Repair, Morning, Settings, duration } from './views.tsx';
import { utc } from './timeline.ts';
import { reportPath, snapshotPath } from './routes.ts';
import './style.css';

const token = location.hash.slice(1);
history.replaceState(null,'','/');
const pages = ['Overview','Incidents','Activity','Repair detail','Morning Report','Settings'];
const icons = [
  'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  'M12 3 22 20H2Z M12 9v4m0 3v.5',
  'M2 12h5l3-8 4 16 3-8h5',
  'M7 5v14 M17 5v4q0 4-5 4H7 M4 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M14 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M4 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  'M5 2h10l5 5v15H5Z M14 2v6h6 M9 12h7m-7 5h5',
  'M3 7h7m5 0h6M3 17h3m5 0h10 M10 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M6 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  'M20 12a9 9 0 1 1-6-8.5 M8 11l4 4L22 4',
  'M5 10h14v11H5Z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3'
];
function Icon({n}:Readonly<{n:number}>) {
  return <svg width={n===6?28:18} height={n===6?28:18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={n===6?2:1.45} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[n]}/></svg>;
}
async function fetchSnapshot(path:string,signal?:AbortSignal) {
  const url = new URL(path,location.origin);
  if (url.origin !== location.origin) throw Error('Invalid snapshot origin');
  const res = await fetch(url,{signal,cache:'no-store',redirect:'error',credentials:'omit',headers:{Authorization:'Bearer '+token}});
  if (!res.ok) throw Error();
  return res;
}
async function download(key:string,format:string) {
  const res = await fetchSnapshot(reportPath(key,format));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = `morning.${format}`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function Empty({blocked}:Readonly<{blocked:boolean}>) {
  return <section><h2>{blocked?'Evidence unavailable':'Waiting for a shift'}</h2>
    <p>{blocked?'Preserve the receipts. A partial write may clear on the next poll. Do not edit evidence.':'Use a configured Windows operator checkout. Run from its root in another terminal.'}</p>
    <pre>node src/shift.ts check{'\n'}node src/shift.ts start --minutes 10{'\n'}node src/shift.ts start</pre>
    <p>One check, a ten-minute smoke test, or seven hours. See docs/shift.md for approvals and prerequisites.</p></section>;
}
function App() {
  const [page,go] = useState(0), [selection,select] = useState('');
  const [data,set] = useState<Dashboard>(), [error,fail] = useState(false), [updated,stamp] = useState('');
  useEffect(()=>{
    let timer:number, active:AbortController|undefined;
    async function poll() {
      clearTimeout(timer);
      active?.abort();
      if (document.hidden || !token) { set(undefined); return; }
      const controller = active = new AbortController();
      try {
        const response = await fetchSnapshot(snapshotPath(selection === '' ? undefined : selection),AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]));
        const next:Dashboard = await response.json();
        if (!controller.signal.aborted) { set(next); fail(false); stamp(new Date().toISOString()); }
      } catch { if (!controller.signal.aborted) { fail(true); set(undefined); } }
      if (!controller.signal.aborted) timer = window.setTimeout(poll,5000);
    }
    void poll();
    document.addEventListener('visibilitychange',poll);
    return ()=>{ clearTimeout(timer); active?.abort(); document.removeEventListener('visibilitychange',poll); };
  },[selection]);
  const [now,tick] = useState(Date.now);
  useEffect(()=>{
    const timer = window.setInterval(()=>tick(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[]);
  const raw = data?.shift;
  const stale = raw?.expires != null && now >= raw.expires;
  const s = raw && {...raw,live:raw.live && now-Date.parse(raw.end)<15000,
    ...(stale ? {passing:false,status:'Historical gate · recheck required',summary:'Snapshot expired. Recheck required.'} : {})};
  function view(s:Shift) {
    switch(page) {
      case 1:return <Queue s={s}/>;
      case 2:return <Stream s={s}/>;
      case 3:return <Repair s={s} approval={data!.approval}/>;
      case 4:return <Morning s={s} download={format=>download(data!.key!,format)}/>;
      default:return <Overview s={s} go={go}/>;
    }
  }
  return <div className="shell"><aside><div className="brand"><Icon n={6}/>ProofShift</div>
    <nav aria-label="Workspace">{pages.map((name,i)=><button key={name} aria-current={page===i?'page':undefined} onClick={()=>go(i)}><Icon n={i}/>{name}</button>)}</nav>
    <small>LOCAL CONSOLE<br/>127.0.0.1</small></aside>
    <div className="min-w-0"><header>
      <select aria-label="Shift (UTC)" value={selection} onChange={e=>{select(e.target.value);set(undefined);}}>
        <option value="">Latest shift</option>{data?.runs.map((r,i)=><option key={r.key} value={r.key}>{utc(r.start,r.start,true)} UTC / {i+1}</option>)}
      </select>
      <span>Elapsed <b>{s?duration(Date.parse(s.end)-Date.parse(s.start)):'—'}</b></span>
      <span className="refresh">{data?'Polled '+utc(updated,s?.start??updated)+' UTC':'Not synced'}</span><span><Icon n={7}/>Read-only</span></header>
      <main><div className="heading"><h1>{pages[page]}</h1>{s && <small>{s.live?'Observing':s.done?'Completed · history':'No recent heartbeat'} / {s.start.slice(0,10)} UTC</small>}</div>
        {!token || error ? <section role="alert">Session unavailable. Reopen the launch link printed by the local server.</section> : !data ? <p>Reading local evidence…</p> : <div key={data.key} className="stack">
          {!!data.blocked && <p className="warn" role="status">Some evidence was rejected. Latest coverage cannot be confirmed.</p>}
          {page===5?<Settings data={data}/>:s?view(s):<Empty blocked={!!data.blocked}/>}
        </div>}
      </main></div></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
