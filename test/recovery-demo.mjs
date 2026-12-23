// Independent process-level experiment. Uses the real timeout fixture service unchanged.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const app = join(import.meta.dirname,'..');
const root = mkdtempSync(join(app,'.proofshift-timeout-recovery-'));
const state = join(root,'.proofshift');
const file = name => join(state,name);
const read = name => readFileSync(file(name),'utf8');
const rows = () => read('events.jsonl').trim().split('\n').map(line => JSON.parse(line));
const digest = data => createHash('sha256').update(data).digest('hex');
const record = (event,details) => {
  const row = {at:new Date().toISOString(),event,...details};
  appendFileSync(join(root,'observer.jsonl'),JSON.stringify(row)+'\n',{flush:true});
  console.log(JSON.stringify(row));
};
const entry = join(app,'src','main.ts');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(SystemRoot|windir|SystemDrive|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|Path|PATHEXT|ComSpec)$/i.test(k)));
function launch() {
  const child = spawn(process.execPath,[entry],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:90000});
  let out = '';
  child.stdout.setEncoding('utf8').on('data',chunk=>{out+=chunk;});
  child.stderr.resume();
  return {child,output:()=>out.trim(),done:once(child,'close')};
}
mkdirSync(state);
mkdirSync(join(root,'fixtures'));
copyFileSync(join(app,'fixtures','timeout.json'),join(root,'fixtures','timeout.json'));
console.log('Controlled timeout fixture only. Private capture:',root);
record('experiment_started',{node:process.version,files:Object.fromEntries(['main.ts','service.ts','round.ts','workflow.ts'].map(n=>[n,digest(readFileSync(join(app,'src',n)))]))});
let sent=false;
const watcher=watch(state,(_event,name)=>{
  if(sent || name!=='checkpoint.json')return;
  let cp;
  try { cp=JSON.parse(read(name)).checkpoint; } catch { return; }
  if(cp?.completedNodeIds?.join()!=='triage,repair'||cp.nextNodeIds?.join()!=='verify')return;
  sent=first.child.kill('SIGKILL');
  record('termination_requested',{pid:first.child.pid,sent});
});
const first=launch();
record('service_started',{pid:first.child.pid});
const [code,signal]=await first.done;
watcher.close();
record('service_stopped',{code,signal});
assert(sent && (code!==0 || signal==='SIGKILL'),'No interruption observed. This capture is inconclusive.');
assert(!existsSync(file('report.json')) && !existsSync(file('verification.json')),'Too late to prove verifier resume.');
const snapshot=JSON.parse(read('checkpoint.json'));
const {input,checkpoint}=snapshot;
assert.equal(snapshot.checksum,digest(JSON.stringify({input,checkpoint})));
assert.deepEqual(checkpoint.completedNodeIds,['triage','repair']);
assert.deepEqual(checkpoint.nextNodeIds,['verify']);
const {runId}=JSON.parse(input);
const initial=rows();
assert.deepEqual(initial.map(x=>x.status),['timeout_confirmed','candidate_written']);
assert(initial.every(x=>x.recovered===false && x.runId===runId));
const hash=digest(read('candidate.json'));
const identity=()=>{ const s=statSync(file('candidate.json'),{bigint:true});return [s.ino,s.mtimeNs,s.size].join(':'); };
const before=identity();
copyFileSync(file('checkpoint.json'),join(root,'checkpoint-before-restart.json'));
copyFileSync(file('events.jsonl'),join(root,'events-before-restart.jsonl'));
record('checkpoint_verified',{runId,completed:checkpoint.completedNodeIds,next:checkpoint.nextNodeIds,candidateSha256:hash});
const second=launch();
record('service_restarted',{pid:second.child.pid});
assert.equal((await second.done)[0],0);
assert.equal(second.output(),'review_required');
const final=rows();
assert.deepEqual(final.slice(0,2),initial);
assert.deepEqual(final.map(x=>x.status),['timeout_confirmed','candidate_written','verified','review_required']);
assert.deepEqual(final.map(x=>x.recovered),[false,false,true,true]);
assert(final.every(x=>x.runId===runId && x.incidentId===initial[0].incidentId));
assert.equal(new Set(final.map(x=>x.operationKey)).size,4);
assert.equal(identity(),before);
assert.equal(digest(read('candidate.json')),hash);
assert(!existsSync(file('checkpoint.json')));
const report=JSON.parse(read('report.json'));
assert.equal(report.runId,runId);
assert.equal(report.candidateDigest,hash);
assert.equal(report.verificationDigest,digest(read('verification.json')));
assert.equal(report.status,'review_required');
record('recovery_verified',{runId,candidateUnchanged:true,uniqueOperations:4,disposition:report.status});
writeFileSync(join(root,'capture-complete.json'),JSON.stringify({runId,fixture:true,qualifyingShift:false,events:final},null,2),{flag:'wx'});
