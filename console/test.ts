import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, linkSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { once } from 'node:events';
import { audit, child, digest, hash, local, read, sealed } from './files.ts';
import { dashboard, fresh, project } from './dashboard.ts';
import { report, server } from './server.ts';
import { reportFormats, reportPath, snapshotPath } from './routes.ts';
import type { Round } from './receipts.ts';
import { groupFailures, layout, overrunNote, utc } from './timeline.ts';

const shift = '00000000-0000-4000-8000-000000000000', at = '2026-01-01T00:00:00.000Z';
const now = Date.parse(at), head = 'a'.repeat(40), base = 'b'.repeat(40);
const proof = {runId:shift,head,base,evidence:hash(1),test:hash(2),ciBlob:base};
function temp(t:TestContext) {
  const path = mkdtempSync(join(tmpdir(),'console-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}
function seal(key:string,data:unknown) {
  const body = JSON.stringify({key,data});
  return JSON.stringify({body,checksum:digest(body)});
}
function fixture(t:TestContext,status='local_proof_blocked') {
  const root = temp(t), dir = join(root,'.git','proofshift-shifts','runs',shift), folder = join(dir,'cycle-1');
  mkdirSync(folder,{recursive:true});
  const run = {shift,start:at,minutes:0,config:hash('private')};
  const binding = hash(run), key = digest(binding+':1'), pinned = {cycle:1,at,binding}, input = JSON.stringify(pinned);
  writeFileSync(join(dir,'run.json'),seal(shift,run));
  writeFileSync(join(folder,'input.json'),seal(key,pinned));
  const item = {source:'platform.issues',sourceId:987654321,number:7,key:hash('issue'),authorization:'none',disposition:'human_review',payload:'SECRET<script>'};
  const triage = ['platform.issues','platform.actions','platform.main','target.issues','target.actions','target.main','platform.sonar'].map((source,i)=>({source,at,
    failure:i?'unsafe_or_incomplete':null,data:i?null:[item,item]}));
  const receipts:Record<string,unknown> = {};
  for (const [stage,value] of Object.entries({triage,repair:{held:[item.key,item.key],candidate:null},verify:{status}})) {
    writeFileSync(join(folder,stage+'.json'),seal(hash({input,stage}),{previous:hash(receipts),value,at}));
    receipts[stage]=value;
  }
  const checkpoint = {phase:'after_superstep',completedNodeIds:['triage','repair'],nextNodeIds:['verify']};
  writeFileSync(join(folder,'omega.json'),JSON.stringify({input,checkpoint,checksum:hash({input,checkpoint})}));
  writeFileSync(join(folder,'complete.json'),seal(digest(input),hash(receipts)));
  let previous = binding;
  const lines = ['start','cycle_start','cycle_complete',status,'end'].map((event,i)=>{
    const entry = {event,shift,at,cycle:i?1:0,key:[binding,key,digest(input),key,binding][i]};
    previous = digest(previous+JSON.stringify(entry));
    return JSON.stringify({entry,checksum:previous})+'\n';
  });
  const log = join(dir,'execution.jsonl');
  writeFileSync(log,lines.join(''));
  return {root,dir,folder,log,lines};
}
const routeKey = '0123456789abcdef01234567';
test('snapshot and report paths match the server routes',()=>{
  assert.equal(snapshotPath(),'/api/snapshot');
  assert.equal(snapshotPath(routeKey),`/api/snapshot/${routeKey}`);
  assert.deepEqual(reportFormats,['json','html','md']);
  for (const format of reportFormats) {
    assert.equal(reportPath(routeKey,format),`/api/snapshot/${routeKey}/report.${format}`);
  }
});
test('snapshot and report paths reject invalid run keys',()=>{
  const short = routeKey.slice(1);
  for (const key of ['',routeKey.toUpperCase(),short,routeKey+'0','g'+short,'../x','%2e%2e','a/b','a?b','a#b',
    ' '+routeKey,routeKey+' ',routeKey+'\n','\t'+short]) {
    assert.throws(()=>snapshotPath(key));
    assert.throws(()=>reportPath(key,'json'));
  }
});
test('report paths reject formats outside the allowlist',()=>{
  for (const format of ['','exe','JSON','html/../x','md ','%6dd']) assert.throws(()=>reportPath(routeKey,format));
});
test('seven hours retain 84 cells and the true next-day endpoint',()=>{
  const start='2026-12-22T17:14:44.521Z', end='2026-12-23T00:14:44.534Z';
  const window=layout(start,end,420);
  assert.equal(window.cells,84);
  assert.equal(window.position(end),1000);
  assert.equal(window.position('2026-12-22T20:44:44.521Z'),500);
  assert.equal(overrunNote(window,true),'Ended 13 ms after schedule');
  assert.equal(utc(end,start,true),'2026-12-23 00:14:44.534');
  assert.deepEqual(window.ticks.map(t=>t.boundary),[21,42,63]);
});
test('smoke and single checks have a cell; full overruns extend the strip',()=>{
  const later=(ms:number)=>new Date(now+ms).toISOString();
  assert.equal(layout(at,later(60000),1).cells,1);
  assert.equal(layout(at,at,0).cells,1);
  assert.equal(layout(at,later(599999),5).cells,1);
  const window=layout(at,later(600000),5);
  assert.equal(window.cells,2);
  assert.equal(overrunNote(window,true),'Ended 300000 ms after schedule · extended by 1 cell');
  assert.match(overrunNote(window,false),/^Last event/);
});
test('UTC dates are explicit on endpoints and after midnight',()=>{
  const start='2026-01-01T23:59:59.000Z';
  assert.equal(utc(start,start),'23:59:59');
  assert.equal(utc(start,start,true),'2026-01-01 23:59:59.000');
  assert.equal(utc('2026-01-02T00:00:00.000Z',start),'2026-01-02 00:00:00');
});
test('failed observations group by source and reason across cycles',()=>{
  const failure={source:'candidate',reason:'unavailable_or_timeout'};
  const rounds=Array.from({length:84},(_,i)=>({cycle:i+1,failures:[failure]}));
  assert.deepEqual(groupFailures(rounds),[{...failure,count:84,range:'C1–C84'}]);
  rounds.push({cycle:85,failures:[{...failure,reason:'unsafe_or_incomplete'},{...failure,source:'target.main'}]});
  assert.deepEqual(groupFailures(rounds).map(g=>g.count),[84,1,1]);
});
test('failure groups remain redacted in completed reports',t=>{
  const s=project(fixture(t).dir,shift,null,now,true);
  assert.equal(s.failureGroups.length,6);
  assert.deepEqual(JSON.parse(report(s,'json')[1]).failureGroups,s.failureGroups);
  assert.doesNotMatch(JSON.stringify(s.failureGroups),/SECRET|987654321|00000000-0000|<script>|operator|payload/);
});
test('deduplicated projection and all report formats omit private fields',async t=>{
  const {root} = fixture(t);
  const data = await dashboard(root,'operator');
  assert.equal(data.shift?.incidents.length,1);
  assert.equal(data.shift?.failures,6);
  assert.equal(data.shift?.passing,false);
  for (const text of [JSON.stringify(data),...['json','html','md'].map(f=>report(data.shift!,f)[1])]) {
    assert.doesNotMatch(text,/SECRET|987654321|00000000-0000|<script>|operator|payload/);
  }
});
test('wrong status, missing gate, bad seals, torn and altered journal fail closed',t=>{
  for (const status of ['success','pr_verified']) assert.throws(()=>project(fixture(t,status).dir,shift,null,now,true));
  assert.throws(()=>sealed(seal('a',{}),'b'));
  const {dir,log,lines,folder} = fixture(t);
  const get=()=>project(dir,shift,null,now,true);
  writeFileSync(log,lines.slice(0,-1).join(''));
  assert.equal(get().done,false);
  assert.throws(()=>report(get(),'json'));
  for (const raw of [lines.join('').trim(),lines.join('').replace('start','resume')]) {
    writeFileSync(log,raw); assert.throws(get);
  }
  writeFileSync(log,lines.join(''));
  writeFileSync(join(folder,'complete.json'),seal('wrong',{})); assert.throws(get);
});
test('stale, incomplete, interrupted and wrong-head snapshots never pass',()=>{
  const r:Round={cycle:1,at,complete:true,stage:'verify',status:'pr_verified',gateAt:at,revision:proof,checked:[now,now],failures:[],
    snapshots:['target.main','candidate'].map((source,i)=>({source,at,head:i?head:base,ci:'success',sonar:'success'}))};
  assert.ok(fresh(r,proof,now,now,[]));
  assert.ok(!fresh(r,proof,now+315001,now+315001,[]));
  assert.ok(!fresh(r,{...proof,head:base},now,now,[]));
  assert.ok(!fresh(r,proof,now,now,[{to:at}]));
  assert.ok(!fresh({...r,checked:[now-86400001,now]},proof,now,now,[]));
  assert.ok(!fresh({...r,complete:false},proof,now,now,[]));
});
test('audit accepts nested regular files',t=>{
  const root = realpathSync.native(temp(t)), folder = join(root,'a','b');
  mkdirSync(folder,{recursive:true});
  writeFileSync(join(root,'run.json'),'{}');
  writeFileSync(join(folder,'result'),'ok');
  assert.doesNotThrow(()=>audit(root));
});
test('audit accepts 47 nested directories and rejects 49',t=>{
  const root = realpathSync.native(temp(t));
  const deep = join(root,...Array<string>(47).fill('d'));
  mkdirSync(deep,{recursive:true});
  assert.doesNotThrow(()=>audit(root));
  mkdirSync(join(deep,'d','d'),{recursive:true});
  assert.throws(()=>audit(root),/Invalid evidence/);
});
test('audit rejects hard-linked regular files',t=>{
  const root = realpathSync.native(temp(t)), file = join(root,'file');
  writeFileSync(file,'ok');
  linkSync(file,join(root,'alias'));
  assert.throws(()=>audit(root),/Invalid evidence/);
});
test('audit rejects symbolic links',t=>{
  const root = realpathSync.native(temp(t)), file = join(root,'file');
  writeFileSync(file,'ok');
  try {
    symlinkSync(file,join(root,'alias'),'file');
  } catch (error) {
    if (process.platform==='win32' && error instanceof Error && 'code' in error && error.code==='EPERM') {
      t.skip('Windows denied permission to create a symbolic link (EPERM)');
      return;
    }
    throw error;
  }
  assert.throws(()=>audit(root),/Invalid evidence/);
});
test('ORD-001 accepts reordered exact keys but rejects extra or missing keys',async t=>{
  const git = temp(t), ord = join(git,'proofshift-ord'), dir = join(ord,`run-${shift}`);
  mkdirSync(dir,{recursive:true});
  const required = {trusted:'c23a8676590b9ffbfc8684ad3563ec82d514d0fd',runId:shift,base};
  const exact = {...required,ciBlob:head};
  async function check(active:object) {
    const raw = JSON.stringify(active), binding = digest(raw);
    const run = {runId:shift,base,binding,incident:'ORD-001',attempts:2,
      terminal:{disposition:'quarantined',reason:'two_attempts_exhausted'}};
    writeFileSync(join(ord,'active.json'),raw);
    writeFileSync(join(dir,'binding'),binding);
    writeFileSync(join(dir,'run.json'),JSON.stringify({run,checksum:hash(run)}));
    return local(git);
  }
  assert.deepEqual(await check(exact),{attempts:2,quarantine:true,reason:'two_attempts_exhausted'});
  assert.equal(await check({extra:true,...exact}),null);
  assert.equal(await check(required),null);
});
test('confined assets, exact authority, origin, method and bearer',async t=>{
  const root = temp(t), dist = join(root,'console','dist'), assets = join(dist,'assets');
  mkdirSync(assets,{recursive:true});
  writeFileSync(join(dist,'index.html'),'"/assets/index-abcdef.js" "/assets/index-abcdef.css"');
  for (const ext of ['js','css']) writeFileSync(join(assets,'index-abcdef.'+ext),'ok');
  assert.throws(()=>child(root,'../secret'));
  assert.throws(()=>read(dist,'index.html',2));
  linkSync(join(dist,'index.html'),join(root,'alias'));
  assert.throws(()=>read(root,'alias'));
  rmSync(join(root,'alias'));
  const app = server(root,'key');
  app.listen(0,'127.0.0.1'); await once(app,'listening');
  t.after(()=>{ app.close(); });
  const address = app.address(); assert.ok(address && typeof address==='object');
  const port = address.port;
  function get(path:string,headers:Record<string,string>={},method='GET') {
    return new Promise<number|undefined>((ok,no)=>request({host:'127.0.0.1',port,path,headers,method},res=>{
      res.resume(); ok(res.statusCode);
    }).on('error',no).end());
  }
  const path='/api/snapshot';
  assert.equal(await get(path),401);
  assert.equal(await get(path,{authorization:'Bearer key'}),200);
  const origin = `http://127.0.0.1:${port}`;
  assert.equal(await get('/',{origin}),200);
  assert.equal(await get('/',{origin,host:`localhost:${port}`}),403);
  for (const other of [`http://127.0.0.1:${port===65535?65534:port+1}`,`http://localhost:${port}`,
    `https://127.0.0.1:${port}`,`http://127.0.0.2:${port}`]) {
    assert.equal(await get('/',{origin:other}),403,other);
  }
  assert.equal(await get(path,{origin:'null'}),403);
  assert.equal(await get('/',{host:'localhost'}),403);
  assert.equal(await get('/',{},'POST'),405);
  for (const url of ['/../secret','/assets/%2e%2e/secret','/?path=x',path+'?x']) assert.equal(await get(url),404);
});
