import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeInboxThreads,inboxThreadTargets,noteThreadLinks} from '../src/notes/note-inbox-threads';
import {displayInboxId,type InboxNote} from '../src/notes/note-inbox';
import type {ThreadTarget} from '../src/conversations/thread-target';
import type {ThreadDisplay} from '../src/conversations/thread-display';
import type {ResponseRequest} from '../src/responses/response-model';
import type {NormalizedThread} from '../src/connection/wire-types';
import type {ThreadAccess} from '../src/conversations/thread-stream';
const target=(environmentId='one'):ThreadTarget=>({environmentId,threadId:'thread',projectId:'project'});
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
test('active ThreadDisplay subscriptions resolve and deduplicate linked thread targets',()=>{
 const display:ThreadDisplay={id:'sub',scope:'thread',enabled:true,createdAt:'2026-01-01T00:00:00Z',boundary:[],environmentId:'one',projectId:'project',threadId:'thread',destinations:[{id:'dest',path:'Note.md'}],bindings:[]};
 const second:ThreadDisplay={...display,id:'sub-2',environmentId:'two',threadId:'thread-2'};
 const note={path:'Note.md',ids:[displayInboxId('sub','dest'),'a']} as InboxNote;
 const bindings=[{id:'a',threadEnvironmentId:'one',projectId:'project',threadId:'thread'}] as ResponseRequest[];
 assert.deepEqual(inboxThreadTargets(note,bindings,[],[display,second]),[target(),{environmentId:'two',projectId:'project',threadId:'thread-2'}]);
 assert.deepEqual(noteThreadLinks({path:'Note.md',ids:['missing',displayInboxId('sub','dest')]} as InboxNote,[],[],[display]),{targets:[target()],complete:false});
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
