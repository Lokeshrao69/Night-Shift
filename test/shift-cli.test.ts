import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

function temporaryOperator(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(),'proofshift-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd,'.git'));
  mkdirSync(join(cwd,'.proofshift-c2'));
  const repo = (id: number) => ({ name:'unit/project'+id, id, project:'project'+id, organization:'unit',
    actionsApp: 5, sonarApp: 6, workflow:'ci.yml', workflowId: 7, workflowBlob:'a'.repeat(40), job:'tests', sonarCheck:'analysis' });
  writeFileSync(join(cwd,'.proofshift-c2','approved.json'),JSON.stringify({
    github:'api.github.com',sonar:'sonarcloud.io',platform:repo(1),target:repo(2)
  }));
  const setup=join(cwd,'offline.mjs');
  writeFileSync(setup, [
    "import net from 'node:net';",
    "const listen = net.Server.prototype.listen;",
    "net.Server.prototype.listen = function(path, ...rest) {",
    " if(typeof path!=='string' || !path.endsWith('proofshift-overnight-writer')) process.exit(43);",
    " return listen.call(this, path+'-test-'+process.pid, ...rest); };",
    "import cp from 'node:child_process'; import https from 'node:https'; import {syncBuiltinESMExports} from 'node:module';",
    "import {appendFileSync} from 'node:fs';",
    "cp.execFile = (exe, args, opts, callback) => {",
    " if(!exe.endsWith('gh.exe') || args.slice(0,5).join(' ')!=='api --hostname github.com --method GET' || opts.shell!==false) process.exit(42);",
    " const path=args[5]; const id=path.includes('project2') ? 2 : 1;",
    " const root='unit/project'+id; const data=path.endsWith(root) ? {id,full_name:root,private:id===2,default_branch:'main',archived:false,disabled:false} :",
    " path.endsWith('branches/main') ? {name:'main',commit:{sha:'a'.repeat(40)}} :",
    " path.includes('check-runs') ? {total_count:0,check_runs:[]} : path.includes('actions/runs') ? {total_count:0,workflow_runs:[]} :",
    " [{id,number:5,title:'InvisibleTitle',state:'open',html_url:'https://github.com/'+root+'/issues/5'}];",
    " appendFileSync('reads','g'); callback(null,JSON.stringify(data)); return {}; };",
    "https.get=()=>{appendFileSync('reads','s');throw Error('InvisibleFailure')};syncBuiltinESMExports();"
  ].join('\n'));
  const call = (...args: string[]) => spawnSync(process.execPath,['--import','./offline.mjs',resolve('src/shift.ts'),...args],
    {cwd, windowsHide:true, encoding:'utf8',timeout:args[0]==='resume' ? 90000 : 45000});
  return {cwd,call};
}

test('offline Windows shift CLI seals, reopens and rejects edited evidence', { skip: process.platform !== 'win32' }, t => {
  const {cwd,call}=temporaryOperator(t);
  const once=call('check');
  assert.equal(once.status,0,once.stderr);
  const {shift}=JSON.parse(once.stdout.split('\n')[0]);
  const dir=join(cwd,'.git','proofshift-shifts','runs',shift);
  const read=(file:string)=>readFileSync(join(dir,file),'utf8');
  const data=JSON.parse(read('morning.json'));
  assert.equal(data.humanReview,2);
  assert.equal(data.cycles,1);
  assert.equal(data.status,'local_proof_blocked');
  assert.equal(data.retries,2);
  assert.equal(data.failedReads,3);
  assert.equal(data.failures.length,1);
  const events=read('execution.jsonl');
  const reads=()=>readFileSync(join(cwd,'reads'),'utf8');
  const prior=reads();
  for(const file of ['morning.md','morning.json','morning.html','execution.jsonl'])
    assert.doesNotMatch(read(file),/Invisible|project2|file:|Bearer|ghp_/);
  assert.equal(call('resume',shift).status,0);
  assert.equal(reads(),prior);
  assert.equal(events,read('execution.jsonl'));
  appendFileSync(join(dir,'execution.jsonl'),'{}\n');
  assert.equal(call('resume',shift).status,1);
  assert.equal(reads(),prior);
});

test('offline Windows shift resumes after process termination without repeating reads', { skip: process.platform !== 'win32' }, async t => {
  const {cwd,call}=temporaryOperator(t);
  const child=spawn(process.execPath,['--import','./offline.mjs',resolve('src/shift.ts'),'start','--minutes','1'], {cwd, windowsHide:true,stdio:['ignore','pipe','pipe']});
  const done=new Promise<void>(ok=>child.once('exit',()=>ok()));
  let out='';
  child.stdout.on('data',buf=>out+=buf.toString());
  let id = '',dir='';
  let reached=false;
  try {
    for(let i=0;i<360;i++) {
      await new Promise(ok=>setTimeout(ok,100));
      if(out.includes('\n')) {
        id=JSON.parse(out.split('\n')[0]).shift;
        dir=join(cwd,'.git','proofshift-shifts','runs',id);
        if(readFileSync(join(dir,'execution.jsonl'),'utf8').includes('idle_until_due_or_end')) {reached=true;break;}
      }
    }
    assert.ok(reached);
    assert.ok(child.kill('SIGKILL'));
    await done;
  }finally{if(child.exitCode===null && !child.signalCode)child.kill('SIGKILL');}
  const read=(f:string)=>readFileSync(join(dir,f),'utf8');
  const prior=read('execution.jsonl');
  const reads=readFileSync(join(cwd,'reads'),'utf8');
  const receipt=read('cycle-1/complete.json');
  const result=call('resume',id);
  assert.equal(result.status,0,result.stderr);
  assert.equal(read('cycle-1/complete.json'),receipt);
  assert.equal(readFileSync(join(cwd,'reads'),'utf8'),reads);
  const journal=read('execution.jsonl');
  assert.ok(journal.startsWith(prior));
  const data=JSON.parse(read('morning.json'));
  assert.equal(data.shift,id);
  assert.equal(data.cycles,1);
  assert.equal(data.recoveries,1);
  assert.equal(data.interrupted,true);
  assert.equal(data.requestedMinutes,1);
  assert.ok(data.wallMs>=60000);
  assert.equal(data.status,'stale_recheck_required');
});
