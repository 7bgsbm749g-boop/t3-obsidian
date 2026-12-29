import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeInboxThreads,createNoteThreadIndex,inboxThreadTargets,noteThreadLinks} from '../src/notes/note-inbox-threads';
import {t3Api} from '../src/connection/t3-api';
import {settingsSocket} from './rpc-fixture';
import type {InboxNote} from '../src/notes/note-inbox';
import type {ThreadTarget} from '../src/conversations/thread-target';
import type {ResponseRequest} from '../src/responses/response-model';
import type {NormalizedThread} from '../src/connection/wire-types';
import type {ThreadAccess} from '../src/conversations/thread-stream';
const target=(environmentId='one',threadId='thread'):ThreadTarget=>({environmentId,threadId,projectId:'project'});
function fixture(){
 const calls:any[]=[],threads=new Map<string,NormalizedThread>();let serial=0;
 for(const env of ['one','two'])threads.set(env,{id:'thread',projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}});
 const access=async(env:string):Promise<ThreadAccess>=>({origin:'http://synthetic',api:async(path,body)=>{calls.push({env,path,body});if(body)return {};return {thread:threads.get(env)};}});
 return {calls,threads,run:(targets:ThreadTarget[],settled=true,check=()=>{})=>changeInboxThreads(targets,settled,access,check,()=>`command-${++serial}`),commands:()=>calls.filter(call=>call.body)};
}
test('all stream destinations retain their original machine; duplicate threads settle once',()=>{
 const note={ids:['a','b','c']} as InboxNote,bindings=[{id:'a',threadEnvironmentId:'one',projectId:'project',threadId:'thread'},{id:'b',threadEnvironmentId:'one',projectId:'project',threadId:'thread'}] as ResponseRequest[];
 assert.deepEqual(inboxThreadTargets(note,bindings,[{id:'c',completion:{...target('two'),runId:'run'}} as any]),[target(),target('two')]);
 assert.throws(()=>inboxThreadTargets(note,bindings,[]),/unavailable/);
});
test('settle preflights every exact thread and dispatches stock commands; reopening sends the user reason',async()=>{
 const f=fixture();await f.run([target(),target('two')]);assert.deepEqual(f.calls.map(call=>call.body?.type??'read'),['read','read','thread.settle','thread.settle']);assert.deepEqual(f.calls.map(call=>call.env),['one','two','one','two']);
 assert.deepEqual(f.calls.filter(call=>!call.body).map(call=>call.path),['/api/orchestration/threads/thread?controlOnly=true','/api/orchestration/threads/thread?controlOnly=true']);
 assert.deepEqual(f.commands().map(call=>call.body.threadId),['thread','thread']);await f.run([target()],false);assert.equal(f.commands().at(-1).body.type,'thread.unsettle');assert.equal(f.commands().at(-1).body.reason,'user');
});
test('unreachable, mismatched or busy targets block all commands',async()=>{
 for(const patch of [{projectId:'wrong'},{session:{status:'running',activeTurnId:'run'}},{hasPendingUserInput:true}]){
  const f=fixture();Object.assign(f.threads.get('two')!,patch);await assert.rejects(f.run([target(),target('two')]));assert.equal(f.commands().length,0);
 }
 const f=fixture();f.threads.delete('two');await assert.rejects(f.run([target(),target('two')]));assert.equal(f.commands().length,0);
});
test('parked threads are preserved; an already settled thread is not settled again',async()=>{
 const f=fixture();f.threads.get('one')!.settledOverride='settled';f.threads.get('two')!.archivedAt='today';await f.run([target(),target('two')]);assert.equal(f.commands().length,0);
});
test('a changed note cancels dispatch and a rejected command propagates',async()=>{
 const f=fixture();let checks=0;await assert.rejects(f.run([target()],true,()=>{if(++checks===3)throw Error('note changed');}),/note changed/);assert.equal(f.commands().length,0);
 await assert.rejects(changeInboxThreads([target()],true,async()=>({origin:'http://synthetic',api:async(_path,body)=>{if(body)throw Error('permission denied');return {thread:f.threads.get('one')};}}),()=>{},()=>''),/permission denied/);
});
test('noteThreadLinks collects linked targets without throwing on incomplete streams',()=>{
 const bindings=[{id:'a',threadEnvironmentId:'one',projectId:'project',threadId:'thread'}] as ResponseRequest[];
 assert.deepEqual(noteThreadLinks({path:'Note.md',ids:['a','b']} as InboxNote,bindings,[{id:'b',completion:{...target('two'),runId:'run'}} as any]),{targets:[target(),target('two')],complete:true});
 assert.deepEqual(noteThreadLinks({path:'Note.md',ids:['missing','a']} as InboxNote,bindings,[]),{targets:[target()],complete:false});
});
test('changeInboxThreads returns dispatch sequence as minSnapshotSequence with snapshot fallback',async()=>{
 const thread:NormalizedThread={id:'thread',projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}};
 const runWith=async(dispatchResult:unknown,settledOverride?:string)=>{
  const current={...thread,...(settledOverride?{settledOverride}:{})};
  return changeInboxThreads([target()],true,async()=>({origin:'http://synthetic',api:async(_path,body)=>body?dispatchResult:{snapshotSequence:10,thread:current}}),()=>{},()=>'cmd-1');
 };
 assert.equal((await runWith({sequence:15})).live[0]?.minSnapshotSequence,15);
 assert.equal((await runWith({})).live[0]?.minSnapshotSequence,11);
 assert.equal((await runWith({sequence:15},'settled')).live[0]?.minSnapshotSequence,10);
});
test('preflight skips omitted tool hydration and history while still enforcing background liveness',async()=>{
 const at='2026-09-30T10:00:00.000Z',tools=Array.from({length:40},(_,i)=>({id:`tool-${i}`,type:'command_execution',runId:'run',ordinal:i,status:'completed',outputOmitted:true,updatedAt:at}));
 const makeWire=(extraItems:unknown[]=[])=>({
  snapshotSequence:12,hasMoreHistory:true,historyCursor:'older',
  projection:{
   thread:{id:'thread',projectId:'project',status:'completed',activeRunId:null,latestRunId:'run'},
   messages:[{id:'m1',runId:'run',role:'user',text:'hi',createdBy:'agent',senderThreadId:'2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa'}],
   runs:[{id:'run',status:'completed',ordinal:1}],
   turnItems:[...tools,...extraItems],
   runtimeRequests:[],
  },
 });
 const httpPaths:string[]=[],rpcTags:string[]=[],dispatched:any[]=[];
 const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
  rpcTags.push(tag);
  if(tag==='orchestration.dispatchCommand'){dispatched.push(payload);return {};}
  throw Error(`Unexpected RPC ${tag}`);
 });
 const api=t3Api(async path=>{
  httpPaths.push(path);
  if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
  return makeWire();
 },'https://t3.example',url=>new Socket(url) as any);
 await changeInboxThreads([target()],true,async()=>({origin:'https://t3.example',api}),()=>{},()=>'cmd-1');
 assert.deepEqual(httpPaths,['/api/orchestration/threads/thread/bounded?compactTurnItems=1','/api/auth/websocket-ticket']);
 assert.equal(rpcTags.filter(tag=>tag==='orchestration.getTurnItem').length,0,'preflight must perform zero tool hydration RPCs');
 assert.deepEqual(rpcTags,['orchestration.dispatchCommand']);
 assert.equal(dispatched[0]?.type,'thread.settle');

 const busyRpc:string[]=[];
 const BusySocket=settingsSocket(undefined,undefined,tag=>{busyRpc.push(tag);return {};});
 const busyApi=t3Api(async path=>{
  if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
  return makeWire([{id:'bg-1',type:'background_task',runId:'run',ordinal:41,status:'running',updatedAt:at}]);
 },'https://t3.example',url=>new BusySocket(url) as any);
 await assert.rejects(changeInboxThreads([target()],true,async()=>({origin:'https://t3.example',api:busyApi}),()=>{},()=>'cmd-2'),/Wait for the attached T3 threads/);
 assert.deepEqual(busyRpc,[],'busy background task blocks settlement with zero RPCs');
});
test('multi-thread preflight and dispatch run concurrently and deduplicate machine access',async()=>{
 const targets=[target('env-a','thread-1'),target('env-a','thread-2'),target('env-b','thread-3')];
 const accessCounts=new Map<string,number>();
 const readWaiters:Array<()=>void>=[],dispatchWaiters:Array<()=>void>=[];
 let startedReads=0,startedDispatches=0;
 const access=async(env:string):Promise<ThreadAccess>=>{
  accessCounts.set(env,(accessCounts.get(env)??0)+1);
  return {
   origin:'http://synthetic',
   api:async(path,body)=>{
    if(!body){
     startedReads++;
     const threadId=decodeURIComponent(path.split('/threads/')[1].split('?')[0]);
     await new Promise<void>(resolve=>{readWaiters.push(resolve);});
     return {thread:{id:threadId,projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}}};
    }
    startedDispatches++;
    await new Promise<void>(resolve=>{dispatchWaiters.push(resolve);});
    return {};
   },
  };
 };
 let serial=0;
 const work=changeInboxThreads(targets,true,access,()=>{},()=>`cmd-${++serial}`);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(startedReads,3,'all target preflight reads start concurrently');
 assert.equal(accessCounts.get('env-a'),1,'shared environment access is deduplicated across concurrent targets');
 assert.equal(accessCounts.get('env-b'),1);
 assert.equal(startedDispatches,0,'no dispatch starts before every preflight finishes');
 for(const release of readWaiters)release();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(startedDispatches,3,'all pending thread dispatches start concurrently');
 for(const release of dispatchWaiters)release();
 await work;
});
test('notes with more than 8 threads on one machine settle and reopen within the unary pool limit',async()=>{
 const targets=Array.from({length:12},(_,i)=>target('one',`thread-${i}`));
 const dispatched:Array<{type:string;threadId:string}>=[];
 const Socket=settingsSocket(undefined,undefined,(tag,payload:any)=>{
  if(tag==='orchestration.dispatchCommand'){dispatched.push({type:payload.type,threadId:payload.threadId});return {};}
  throw Error(`Unexpected RPC ${tag}`);
 });
 const api=t3Api(async path=>{
  if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
  const threadId=decodeURIComponent(path.split('/threads/')[1].split('/')[0]);
  return {
   snapshotSequence:1,hasMoreHistory:false,
   projection:{thread:{id:threadId,projectId:'project',status:'completed',activeRunId:null,latestRunId:'run'},messages:[],runs:[{id:'run',status:'completed',ordinal:1}],turnItems:[],runtimeRequests:[]},
  };
 },'https://t3.example',url=>new Socket(url) as any);
 let serial=0;
 await changeInboxThreads(targets,true,async()=>({origin:'https://t3.example',api}),()=>{},()=>`settle-${++serial}`);
 assert.equal(dispatched.filter(item=>item.type==='thread.settle').length,12);
 await changeInboxThreads(targets,false,async()=>({origin:'https://t3.example',api}),()=>{},()=>`unsettle-${++serial}`);
 assert.equal(dispatched.filter(item=>item.type==='thread.unsettle').length,12);
});
test('createNoteThreadIndex matches direct lookup across large sets and enforces conflicting projectId checks',()=>{
 const bindings:ResponseRequest[]=Array.from({length:200},(_,i)=>({
  id:`b-${i}`,threadEnvironmentId:`env-${i%4}`,projectId:`proj-${i%4}`,threadId:`thread-${Math.floor(i/2)}`,
 } as ResponseRequest));
 const responses=[{id:'resp-only',completion:{...target('env-9','thread-9'),runId:'run'}} as any];
 const index=createNoteThreadIndex(bindings,responses);
 const multiNote={path:'Multi.md',ids:['b-0','b-1','b-2','resp-only']} as InboxNote;
 assert.deepEqual(noteThreadLinks(multiNote,bindings,responses,index),noteThreadLinks(multiNote,bindings,responses));
 assert.deepEqual(inboxThreadTargets(multiNote,bindings,responses,index),inboxThreadTargets(multiNote,bindings,responses));
 // Duplicate bindings for the same stream ID keep first-match semantics.
 const dupBindings=[
  {id:'dup',threadEnvironmentId:'one',projectId:'first-proj',threadId:'thread'} as ResponseRequest,
  {id:'dup',threadEnvironmentId:'one',projectId:'second-proj',threadId:'thread'} as ResponseRequest,
 ];
 const dupIndex=createNoteThreadIndex(dupBindings,[]);
 assert.deepEqual(noteThreadLinks({path:'Dup.md',ids:['dup']} as InboxNote,dupBindings,[],dupIndex),{
  targets:[{environmentId:'one',projectId:'first-proj',threadId:'thread'}],
  complete:true,
 });
 // Conflicting projectId for the same (environmentId, threadId) fails closed or throws.
 const conflictBindings=[
  {id:'c1',threadEnvironmentId:'one',projectId:'proj-a',threadId:'same'} as ResponseRequest,
  {id:'c2',threadEnvironmentId:'one',projectId:'proj-b',threadId:'same'} as ResponseRequest,
  {id:'other',threadEnvironmentId:'two',projectId:'proj-c',threadId:'other'} as ResponseRequest,
 ];
 const conflictIndex=createNoteThreadIndex(conflictBindings,[]);
 assert.deepEqual(noteThreadLinks({path:'Conflict1.md',ids:['c1','c2']} as InboxNote,conflictBindings,[],conflictIndex),{
  targets:[{environmentId:'one',projectId:'proj-a',threadId:'same'}],
  complete:false,
 });
 assert.throws(()=>inboxThreadTargets({path:'Conflict1.md',ids:['c1','c2']} as InboxNote,conflictBindings,[],conflictIndex),/conflicting project/);
 assert.deepEqual(noteThreadLinks({path:'Conflict2.md',ids:['c1','other','c2']} as InboxNote,conflictBindings,[],conflictIndex),{
  targets:[
   {environmentId:'one',projectId:'proj-a',threadId:'same'},
   {environmentId:'two',projectId:'proj-c',threadId:'other'},
  ],
  complete:false,
 });
 assert.throws(()=>inboxThreadTargets({path:'Conflict2.md',ids:['c1','other','c2']} as InboxNote,conflictBindings,[],conflictIndex),/conflicting project/);
});
