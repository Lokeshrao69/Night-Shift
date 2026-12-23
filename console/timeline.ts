const cellMs = 300_000;

// Receipt timestamps are canonical UTC ISO strings.
export function utc(at:string,start:string,endpoint=false) {
  const day = at.slice(0,10);
  const date = endpoint || day !== start.slice(0,10) ? day+' ' : '';
  return date+at.slice(11,endpoint?23:19);
}

export function layout(start:string,end:string,minutes:number) {
  const origin = Date.parse(start), elapsed = Date.parse(end)-origin;
  const schedule = minutes*60_000;
  const overrun = minutes ? Math.max(0,elapsed-schedule) : 0;
  const extra = Math.floor(overrun/cellMs);
  const cells = minutes ? Math.ceil(schedule/cellMs)+extra : Math.max(1,Math.ceil(elapsed/cellMs));
  const span = cells*cellMs;
  const position = (at:string) => Math.max(0,Math.min(1000,(Date.parse(at)-origin)*1000/span));
  const ticks: {boundary:number;percent:number;label:string}[] = [];
  for (let i=1;i<4;i++) {
    const boundary = Math.round(i*cells/4);
    const instant = origin+boundary*cellMs;
    if (boundary>0 && boundary<cells && instant<Date.parse(end) && ticks.at(-1)?.boundary!==boundary) {
      ticks.push({boundary,percent:100*boundary/cells,label:utc(new Date(instant).toISOString(),start)});
    }
  }
  return {cells,overrun,extra,position,ticks};
}

export function overrunNote(window:ReturnType<typeof layout>,done:boolean) {
  const {overrun,extra} = window;
  if (!overrun) return '';
  return `${done?'Ended':'Last event'} ${overrun} ms after schedule` +
    (extra ? ` · extended by ${extra} ${extra===1?'cell':'cells'}` : '');
}

type FailedRound = {cycle:number; failures:{source:string;reason:string}[]};
export function groupFailures(rounds:FailedRound[]) {
  const groups = new Map<string,{source:string;reason:string;cycles:number[]}>();
  for (const {cycle,failures} of rounds) {
    for (const {source,reason} of failures) {
      const key = JSON.stringify([source,reason]);
      const group = groups.get(key) ?? {source,reason,cycles:[] as number[]};
      if (group.cycles.at(-1)!==cycle) group.cycles.push(cycle);
      groups.set(key,group);
    }
  }
  return [...groups.values()].map(({source,reason,cycles})=>({source,reason,count:cycles.length,
    range:cycles.length===1 ? `C${cycles[0]}` : `C${cycles[0]}–C${cycles.at(-1)}`}));
}
