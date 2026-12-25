import {expectRecord} from './wire-fixture';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FULL_THREAD_LIST,RECENT_THREAD_LIST} from '../src/connection/thread-list';
import {codebaseTransport} from '../src/projects/codebase-transport';
import {CodebaseBrowseCache} from '../src/projects/codebase-cache';
import {CodebaseDocument} from '../src/projects/codebase-core';
import {filesystemReference} from '../src/projects/codebase-links';
const scope={environmentId:'env',projectId:'project',root:'/outside',title:'Project'};
test('machine file RPCs need authentication and filesystem access but no registered project',async()=>{
 let catalogs=0,remote='original';const calls:Array<{tag:string;payload:any}>=[];
 const io=codebaseTransport(async environmentId=>{assert.equal(environmentId,'env');return {origin:'https://t3.example',api:async()=>{catalogs++;throw Error('No catalog');}};},{connect:async()=>({closed:false,close(){},call:async(tag,payload:any)=>{
  calls.push({tag,payload});
  if(tag==='projects.readFile')return {contents:remote,byteLength:remote.length,truncated:false};
  if(tag==='projects.writeFile'){remote=payload.contents;return {};}
  if(tag==='assets.createUrl')return {relativeUrl:'/api/assets/file?key=signed',expiresAt:Date.now()+300000};
  throw Error('Unexpected RPC');
 }})});
 try{
  for(const path of ['/srv/reports/report.md','/srv/a%23b%3Fc%25d/report.md','C:/Reports/report.md','/report.md','C:/report.md']){
   const reference=filesystemReference(path,'env')!,doc=new CodebaseDocument(reference.scope,reference.path,io,()=>{});
   await doc.read();await doc.save('edited '+path);assert.equal(remote,'edited '+path);
   assert.equal(calls.at(-1)!.payload.cwd,reference.scope.root);assert.equal(calls.at(-1)!.payload.relativePath,reference.path);
   const resource=await io.resource(reference.scope,'chart.png');assert.match(resource.url,/^https:\/\/t3.example\/api\/assets\//);assert.equal(calls.at(-1)!.payload.resource.cwd,reference.scope.root);
  }
  assert.equal(catalogs,0);
  const file=filesystemReference('/srv/reports/report.md','env')!.scope,before=calls.length;
  for(const root of ['relative','/srv/../etc','//host/share','/srv\n'])await assert.rejects(io.read({...file,root},'file.md'),/Invalid/);
  for(const path of ['../secret','/etc/passwd','a//b','a\\b'])await assert.rejects(io.read(file,path),/Invalid/);
  await assert.rejects(io.read({...file,projectId:'project'},'file.md'),/Invalid/);
  await assert.rejects(io.deleteProject!(file),/project root/);assert.equal(calls.length,before);
 }finally{io.dispose!();}
});

test('machine file access propagates connection permission errors before any file RPC',async()=>{
 let calls=0;const io=codebaseTransport(async()=>{throw Error('Filesystem access denied');},{connect:async()=>{calls++;throw Error('Must not connect');}});
 try{const reference=filesystemReference('/srv/reports/report.md','env')!;await assert.rejects(io.read(reference.scope,reference.path),/Filesystem access denied/);assert.equal(calls,0);}finally{io.dispose!();}
});
function fixture(){let connects=0,catalogs=0,accesses=0,closes=0,remote='original',root='/outside',time=0;const calls:string[]=[];let closed=false;const io=codebaseTransport(async()=>{accesses++;return {origin:'http://localhost',api:async path=>{assert.equal(path,RECENT_THREAD_LIST);catalogs++;return {projects:[{id:'project',workspaceRoot:root}],threads:[]};},close:()=>{closes++;}};},{now:()=>time,connect:async()=>{connects++;closed=false;return {get closed(){return closed;},close(){closed=true;},call:async(tag,payload:any)=>{calls.push(tag);if(tag==='projects.readFile')return {contents:remote,byteLength:remote.length,truncated:false};if(tag==='projects.writeFile'){remote=String(expectRecord(payload).contents);return {};}return {entries:[],truncated:false};}};}});return {io,calls,get connects(){return connects;},get catalogs(){return catalogs;},get accesses(){return accesses;},get closes(){return closes;},setRoot(value:string){root=value;},closeSocket(){closed=true;},advance(ms:number){time+=ms;}};}
test('100 concurrent folders share one credential, catalog fetch, and socket; closed sockets reconnect',async()=>{const f=fixture();await Promise.all(Array.from({length:100},(_,i)=>f.io.list(scope,`folder${i}`)));assert.equal(f.connects,1);assert.equal(f.catalogs,1);assert.equal(f.accesses,1);assert.equal(f.calls.length,100);f.closeSocket();await f.io.list(scope,'');assert.equal(f.connects,2);assert.equal(f.catalogs,1);f.io.dispose!();await Promise.resolve();assert.equal(f.closes,1);await assert.rejects(f.io.list(scope,''),/stopped/);});
test('warm reads reuse memory but every save checks fresh bytes and verifies current project root',async()=>{const f=fixture(),doc=new CodebaseDocument(scope,'file.md',f.io,()=>{});await Promise.all([doc.read(),doc.read()]);await doc.read();assert.equal(f.calls.filter(t=>t==='projects.readFile').length,1);await doc.save('edited');assert.deepEqual(f.calls.slice(1),['projects.readFile','projects.writeFile','projects.readFile']);assert.equal(f.catalogs,2);f.setRoot('/moved');await assert.rejects(doc.save('new edit'),/workspace changed/);assert.equal(f.calls.filter(t=>t==='projects.writeFile').length,1);f.io.dispose!();});
test('a slow connection remains pending and disposal closes its late socket',async()=>{
 let resolve!:(value:any)=>void,closes=0;
 const io=codebaseTransport(async()=>({origin:'http://localhost',api:async()=>({projects:[{id:'project',workspaceRoot:'/outside'}]})}),{connect:()=>new Promise(r=>{resolve=r;})});
 const pending=io.list(scope,'');for(let i=0;i<30;i++)await Promise.resolve();
 const rejected=assert.rejects(pending,/stopped/);io.dispose!();resolve({closed:false,call:async()=>({}),close:()=>{closes++;}});await rejected;assert.equal(closes,1);
});
test('project rename and delete send one exact command and reconcile a lost reply from a fresh catalog',async()=>{
 let title='Project',deleted=false,lost=false,root='/outside';const commands:any[]=[];
 const io=codebaseTransport(async()=>({origin:'http://localhost',api:async(path,payload)=>{
  if(path===RECENT_THREAD_LIST)return {projects:deleted?[]:[{id:'project',title,workspaceRoot:root}],threads:[]};
  assert.equal(path,'/api/orchestration/dispatch');commands.push(payload);
  if(expectRecord(payload).type==='project.meta.update')title=String(expectRecord(payload).title);else deleted=true;
  if(lost)throw Error('Lost reply');return {sequence:1};
 }}));
 await io.renameProject!(scope,' New name ');assert.equal(title,'New name');assert.equal(commands.length,1);assert.equal(commands[0].projectId,'project');assert.equal(commands[0].type,'project.meta.update');assert.match(commands[0].commandId,/^[0-9a-f-]{36}$/);assert.equal('workspaceRoot' in commands[0],false);
 root='/moved';await assert.rejects(io.renameProject!(scope,'Wrong root'),/workspace changed/);assert.equal(commands.length,1);root='/outside';lost=true;
 await io.deleteProject!(scope);assert.equal(commands.length,2);assert.equal(commands[1].type,'project.delete');assert.equal(commands[1].force,true);assert.equal(deleted,true);await io.deleteProject!(scope);assert.equal(commands.length,2,'An already deleted project only needs its local link removed');
 await assert.rejects(io.deleteProject!({...scope,threadId:'thread'}),/project root/);assert.equal(commands.length,2);io.dispose!();
});

test('catalog access needs no folder link, preserves the thread cwd, and rejects forged or moved roots before file RPC',async()=>{
 let root='/scratch/thread-a';const calls:Array<{tag:string;payload:any}>=[];
 const io=codebaseTransport(async environmentId=>{assert.equal(environmentId,'env');return {origin:'https://t3.example',api:async()=>({projects:[{id:'scratch',title:'No project',workspaceRoot:'/scratch'}],threads:[{id:'thread',projectId:'scratch',worktreePath:root}]})};},{connect:async()=>({closed:false,close(){},call:async(tag,payload)=>{calls.push({tag,payload});return {relativeUrl:'/api/assets/preview?key=signed',expiresAt:Date.now()+300000};}})});
 try{
  const scopes=await io.catalog!('env'),thread=scopes.find(value=>value.threadId==='thread')!;
  assert.equal(thread.root,'/scratch/thread-a');assert.equal(scopes.length,2);
  const resource=await io.resource(thread,'evidence/chart.png');assert.match(resource.url,/^https:\/\/t3\.example\/api\/assets\//);
  assert.equal(calls[0].payload.resource.cwd,'/scratch/thread-a');assert.equal(calls[0].payload.resource.path,'evidence/chart.png');
  await assert.rejects(io.resource({...thread,root:'/etc'},'passwd'),/workspace changed/);assert.equal(calls.length,1);
  root='/scratch/thread-b';await assert.rejects(io.write(thread,'report.md','stale edit'),/workspace changed/);assert.equal(calls.length,1,'Fresh save verification must reject a moved thread before sending bytes');
 }finally{io.dispose!();}
});

function settledFixture(){
 let time=0,archived=false,moved=false,offline=false,dispatched=()=>{},finished:unknown[]=[],duration=(_path:string)=>0;const paths:string[]=[],families:string[]=[],files:string[]=[];
 const recent={projects:[{id:'project',title:'Project',workspaceRoot:'/project'}],threads:[{id:'live',projectId:'project',title:'Live',worktreePath:'/trees/live'}],olderSettled:{counts:[{projectId:'project',count:3}]}};
 const child={id:'child',projectId:'project',title:'Child',worktreePath:'/trees/child'};
 const settled=()=>({id:'settled',projectId:'project',title:'Settled',worktreePath:moved?'/trees/other':'/trees/settled',preview:'Do not retain'});
 const io=codebaseTransport(async()=>({origin:'https://synthetic',api:Object.assign(async(path:string)=>{
  if(offline)throw Error('offline');if(path==='/api/orchestration/dispatch'){dispatched();return {sequence:1};}
  paths.push(path);time+=duration(path);if(path===RECENT_THREAD_LIST)return structuredClone(recent);
  assert.equal(path,FULL_THREAD_LIST);return {...recent,threads:[...recent.threads.map(thread=>({...thread,title:'Earlier title'})),settled(),...finished,{id:'plain',projectId:'project',title:'No worktree'}]};
 },{acquireUnaryRpc:async()=>({closed:false,close(){},call:async(tag:string,payload:any)=>{assert.equal(tag,'orchestration.getThreadFamily');families.push(payload.threadId);return {threads:payload.threadId==='settled'&&!archived?[settled()]:[]};}})})}),
 {now:()=>time,connect:async()=>({closed:false,close(){},call:async(tag,payload:any)=>{files.push(tag+' '+payload.cwd);return tag==='projects.listEntries'?{entries:[],truncated:false}:{};}})});
 return {io,recent,child,paths,families,files,now:()=>time,advance:(ms:number)=>{time+=ms;},duration:(read:(path:string)=>number)=>{duration=read;},finish:(...threads:unknown[])=>{finished=threads;},offline:(value:boolean)=>{offline=value;},dispatched:(run:()=>void)=>{dispatched=run;},archive:()=>{archived=true;},move:()=>{moved=true;}};
}
test('the project catalog keeps settled worktrees while repeated reads fetch only recent threads',async()=>{
 const h=settledFixture();
 try{
  const [first,joined]=await Promise.all([h.io.catalog!('env'),h.io.catalog!('env')]);assert.deepEqual(joined,first);
  assert.deepEqual(first.map(value=>[value.threadId,value.title,value.root]),[[undefined,'Project','/project'],['live','Live','/trees/live'],['settled','Settled','/trees/settled']]);
  assert.deepEqual(h.paths,[RECENT_THREAD_LIST,FULL_THREAD_LIST]);
  for(let index=0;index<4;index++){h.advance(15_000);assert.deepEqual(await h.io.catalog!('env'),first);}
  assert.equal(h.paths.filter(path=>path===FULL_THREAD_LIST).length,1);assert.equal(h.paths.filter(path=>path===RECENT_THREAD_LIST).length,5);
  h.advance(300_000);await h.io.catalog!('env');assert.equal(h.paths.filter(path=>path===FULL_THREAD_LIST).length,2);
 }finally{h.io.dispose!();}
});
test('a worktree stays in the catalog with its last location when its thread leaves the recent list',async()=>{
 const h=settledFixture(),roots=async()=>(await h.io.catalog!('env')).filter(value=>value.threadId==='child').map(value=>value.root);
 try{
  assert.deepEqual(await roots(),[]);h.recent.threads.push({...h.child,worktreePath:'/trees/first'});h.advance(15_000);assert.deepEqual(await roots(),['/trees/first']);
  h.recent.threads[1]=h.child;h.advance(15_000);assert.deepEqual(await roots(),['/trees/child']);
  h.recent.threads.pop();for(let index=0;index<3;index++){h.advance(15_000);assert.deepEqual(await Promise.all([roots(),roots()]),[['/trees/child'],['/trees/child']]);}
  assert.equal(h.paths.filter(path=>path===FULL_THREAD_LIST).length,1);assert.deepEqual(h.families,[]);
 }finally{h.io.dispose!();}
});
test('a worktree of a thread that ran unseen is found after a pause and by an explicit refresh',async()=>{
 const h=settledFixture(),project={environmentId:'env',projectId:'project',root:'/project',title:'Project'},full=()=>h.paths.filter(path=>path===FULL_THREAD_LIST).length;
 const has=async(since?:number)=>(await h.io.workspaces!(project,since)).some(value=>value.threadId==='child');
 try{
  assert.equal(await has(),false);h.finish(h.child);h.advance(15_000);assert.equal(await has(),false);assert.equal(full(),1);
  h.advance(1);const requested=h.now();assert.deepEqual(await Promise.all(Array.from({length:4},()=>has(requested))),[true,true,true,true]);
  h.advance(20_000);assert.equal(await has(requested),true);assert.equal(full(),2,'One refresh of many projects reads one full list, however long the refresh takes');
  h.finish();h.advance(76_000);assert.deepEqual(await Promise.all([has(),has()]),[false,false],'A pause reads the full list again');assert.equal(full(),3);
 }finally{h.io.dispose!();}
});
test('an explicit refresh removes the worktree of a thread that was archived a moment ago',async()=>{
 const h=settledFixture(),project={environmentId:'env',projectId:'project',root:'/project',title:'Project'},has=async(since?:number)=>(await h.io.workspaces!(project,since)).some(value=>value.threadId==='child');
 h.duration(()=>400);
 try{
  h.recent.threads.push(h.child);assert.equal(await has(),true);
  h.recent.threads.pop();assert.equal(await has(h.now()),false,'A full list that ended just before the request does not count');
  h.advance(1_000);assert.equal(await has(),false,'The short list from before the refresh does not bring it back');
  h.advance(15_000);assert.equal(await has(),false);assert.equal(h.paths.filter(path=>path===FULL_THREAD_LIST).length,2);
 }finally{h.io.dispose!();}
});
test('an explicit refresh of a machine without the recent form reads its list again',async()=>{
 let archived=false,time=0,lists=0;const project={environmentId:'env',projectId:'project',root:'/project',title:'Project'};
 const io=codebaseTransport(async()=>({origin:'https://synthetic',api:async()=>{lists++;time+=400;return {projects:[{id:'project',title:'Project',workspaceRoot:'/project'}],threads:archived?[]:[{id:'child',projectId:'project',title:'Child',worktreePath:'/trees/child'}]};}}),{now:()=>time});
 try{
  assert.equal((await io.workspaces!(project)).length,1);archived=true;assert.equal((await io.workspaces!(project)).length,1);assert.equal(lists,1);
  const requested=time;assert.deepEqual(await Promise.all([io.workspaces!(project,requested),io.workspaces!(project,requested)]),[[],[]]);assert.equal(lists,2);
 }finally{io.dispose!();}
});
test('files that are saved together share one check that starts after their requests',async()=>{
 const h=settledFixture(),project={environmentId:'env',projectId:'project',root:'/project',title:'Project'},recent=()=>h.paths.filter(path=>path===RECENT_THREAD_LIST).length;
 try{
  await h.io.list(project,'');assert.equal(recent(),1);
  await Promise.all(Array.from({length:8},(_,index)=>h.io.write(project,`file${index}.md`,'edit')));assert.equal(recent(),3,'The first save reads at once, the others wait for one later read');
  await h.io.write(project,'file.md','edit');assert.equal(recent(),4,'Each later save reads again');
 }finally{h.io.dispose!();}
});
for(const [name,tick] of [['an open',15_000],['a throttled background',60_000]] as const)test(`${name} Codebase view reads the full list only when it is five minutes old`,async()=>{
 const h=settledFixture(),project={environmentId:'env',projectId:'project',root:'/project',title:'Project'};let reads=0;
 h.duration(path=>path===FULL_THREAD_LIST?6_000:400+reads++%3*250);
 const browse=new CodebaseBrowseCache(h.io,()=>{},()=>{},h.now);
 try{
  for(let at=0;at<20*60_000;at+=tick){h.advance(Math.max(0,at-h.now()));await browse.loadWorkspaces(project);}
  assert.equal(browse.workspaces(project).length,2);
  const full=h.paths.filter(path=>path===FULL_THREAD_LIST).length;assert.ok(full>=3&&full<=4,`${full} full lists in 20 minutes`);
 }finally{browse.dispose();h.io.dispose!();}
});
test('a failed confirmation of a project change does not leave the earlier catalog in use',async()=>{
 const h=settledFixture(),project={environmentId:'env',projectId:'project',root:'/project',title:'Project'};
 try{
  await h.io.list(project,'');h.dispatched(()=>h.offline(true));await assert.rejects(h.io.renameProject!(project,'Renamed'),/offline/);
  await assert.rejects(h.io.list(project,''),/offline/);h.offline(false);await h.io.list(project,'');
 }finally{h.io.dispose!();}
});
test('a settled thread workspace is checked with its own row, and again before each save',async()=>{
 const h=settledFixture(),settled={environmentId:'env',projectId:'project',threadId:'settled',root:'/trees/settled',title:'Settled'},live={...settled,threadId:'live',root:'/trees/live'};
 try{
  await Promise.all(Array.from({length:20},(_,index)=>h.io.list(settled,`folder${index}`)));await h.io.list(live,'');
  assert.deepEqual(h.families,['settled']);assert.deepEqual(h.paths,[RECENT_THREAD_LIST],'No file access needs the full list');
  await h.io.write(settled,'file.md','edit');assert.deepEqual(h.families,['settled','settled']);
  const calls=h.files.length;h.move();await assert.rejects(h.io.write(settled,'file.md','edit'),/workspace changed/);
  h.archive();await assert.rejects(h.io.write(settled,'file.md','edit'),/workspace changed/);assert.equal(h.files.length,calls,'A moved or archived thread is refused before any file request');
  assert.ok(!h.paths.includes(FULL_THREAD_LIST));
 }finally{h.io.dispose!();}
});
