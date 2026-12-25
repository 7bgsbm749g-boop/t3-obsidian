import {readThreadSnapshot} from '../src/connection/wire-types';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DirectInlinePreview,type DirectInlineUpdate,type PreviewClock} from '../src/responses/direct-inline-preview';
import type {ResponseRecord} from '../src/responses/response-record';
import {readInlineSnapshot,type InlineHistoryTargets,type ThreadStreamCallbacks,type watchThread} from '../src/conversations/thread-stream';
import type {ThreadStreamItem} from '../src/connection/thread-events';
import {T3ResponseTooLargeError} from '../src/connection/t3-response-limits';
import {normalizeV2StreamItem,normalizeV2Snapshot} from '../src/connection/orchestration-v2';
import {handoffProjection,handoffSource,handoffRun,handoffMessage,handoffItem} from './fixtures/worktree-handoff';

class TestClock implements PreviewClock {
  time=0;next=0;pending=new Map<number,{at:number;callback:()=>void}>();
  now=()=>this.time;
  later=(callback:()=>void,ms:number)=>{const id=++this.next;this.pending.set(id,{at:this.time+ms,callback});return id;};
  cancel=(id:unknown)=>{this.pending.delete(id as number);};
  advance(ms:number){const end=this.time+ms;for(;;){const entry=[...this.pending].sort((a,b)=>a[1].at-b[1].at)[0];if(!entry||entry[1].at>end)break;this.time=entry[1].at;this.pending.delete(entry[0]);entry[1].callback();}this.time=end;}
}
function fixture(paced=true,verify?:(path:string,payload?:any)=>Promise<any>){
  const request={version:4 as const,nativeProjection:true,id:randomUUID(),vaultId:randomUUID(),host:{environmentId:'host',workspaceRoot:'/vault',directory:'.obsidian/inline'},initialOwner:randomUUID(),notePath:'Note.md',threadId:'thread',messageId:'prompt',projectId:'project',threadEnvironmentId:'host',initialHash:'hash',createdAt:'2026-10-06T03:00:00Z',intermediateMode:'keep' as const};
  const record:ResponseRecord={request,coordinated:true,migrating:true,owner:'host',epoch:1,revision:0,expiresAt:Number.MAX_SAFE_INTEGER};
  const streams:Array<{callbacks:ThreadStreamCallbacks;cursor:()=>number|undefined;targets:()=>InlineHistoryTargets;stopped:boolean}>=[],updates:DirectInlineUpdate[]=[];
  const watch:typeof watchThread=(_id,_access,callbacks,_socket,_targets,replay)=>{const stream={callbacks,cursor:replay!.afterSequence,targets:_targets!,stopped:false};streams.push(stream);return {stop:()=>{stream.stopped=true;}};};
  const clock=new TestClock();
  const preview=new DirectInlinePreview(record,async()=>{if(verify)return {origin:'https://fixture',api:verify};throw Error('No file or writer access in preview fixture');},update=>updates.push(update),watch,clock);
  const snapshot=(sequence=2,text='First paragraph',messageId='prompt',turnId='turn'):ThreadStreamItem=>({kind:'snapshot',snapshot:{snapshotSequence:sequence,thread:{id:'thread',projectId:'project',title:'Test',messages:[{id:messageId,role:'user',text:'Question',turnId,streaming:false},{id:'answer',role:'assistant',text,turnId,streaming:true}],activities:[],latestTurn:{turnId,state:'running',messageId},session:{status:'running',activeTurnId:turnId}}}});
  const item=(item:ThreadStreamItem,index=streams.length-1)=>{if(paced)clock.advance(80);streams[index].callbacks.item(item);};
  return {preview,record,streams,updates,clock,item,snapshot,event:(sequence:number,text:string,aggregateId='thread')=>item({kind:'event',event:{sequence,aggregateId,type:'thread.message-sent',payload:{messageId:'answer',role:'assistant',text,turnId:'turn',streaming:true}}})};
}

const completeV2=(h:ReturnType<typeof fixture>,sequence=2,text='Final reply')=>{
 const value=h.snapshot(sequence,text) as any,thread=value.snapshot.thread;
 thread.protocolVersion=2;Object.assign(thread.messages[1],{streaming:false,itemId:'opaque-item',updatedAt:'2026-10-06T03:01:00.000Z'});
 thread.latestTurn={turnId:'turn',state:'completed',messageId:'prompt',assistantMessageId:'answer',completedAt:'2026-10-06T03:02:00.000Z'};thread.turns={turn:thread.latestTurn};thread.session={status:'ready',activeTurnId:null};return value;
};
const finalItem=(text='Final reply')=>({id:'opaque-item',threadId:'thread',runId:'turn',messageId:'answer',type:'assistant_message',text,streaming:false,status:'completed',updatedAt:'2026-10-06T03:01:00.000Z'});
const importedRun=()=>({thread:{id:'thread',projectId:'project',title:'Selected old run'},runs:[{id:'turn',ordinal:1,userMessageId:'prompt',status:'completed',requestedAt:'2026-10-06T03:00:00Z',completedAt:'2026-10-06T03:02:00Z'}],messages:[{id:'prompt',runId:'turn',role:'user',text:'Selected prompt',streaming:false,createdAt:'2026-10-06T03:00:00Z'},{id:'answer',runId:'turn',role:'assistant',text:'Final reply',streaming:false,createdAt:'2026-10-06T03:01:00Z'}],turnItems:[{...finalItem(),ordinal:2}]});
const stockImported=(hasMoreHistory=false)=>({snapshotSequence:8,hasMoreHistory,projection:importedRun()});

test('a historical import verifies the exact final item when its old run timestamp is outside the bounded run table',async()=>{
 const snapshot=stockImported(),p=snapshot.projection;delete (p.runs[0] as {completedAt?:string}).completedAt;
 p.runs.push({id:'newer',ordinal:2,userMessageId:'later',status:'completed',requestedAt:'2026-10-06T04:00:00Z',completedAt:'2026-10-06T04:01:00Z'});
 p.messages.push({id:'later',runId:'newer',role:'user',text:'Later prompt',streaming:false,createdAt:'2026-10-06T04:00:00Z'});
 let verifications=0;const h=fixture(false,async path=>{if(path.startsWith('/api/orchestration/threads/thread?'))return snapshot;assert.equal(path,'/api/orchestration/turn-item');verifications++;return finalItem();});
 h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 h.preview.tick(true);await settle();assert.equal(verifications,1);assert.equal(h.updates.at(-1)?.completionVerified,true);assert.equal(h.streams.length,0);h.preview.dispose();
});

test('a completed import reads and verifies only the selected canonical run without a later-thread snapshot',async()=>{
 const paths:string[]=[];const h=fixture(false,async path=>{paths.push(path);if(path.startsWith('/api/orchestration/threads/thread?'))return stockImported();assert.equal(path,'/api/orchestration/turn-item');return finalItem();});
 h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed',requestedAt:'2026-10-06T03:00:00Z'};
 h.preview.tick(true);await settle();assert.equal(h.streams.length,0);assert.ok(paths[0].includes('importRuns=true'));assert.equal(h.updates.at(-1)?.completionVerified,true);assert.match(h.updates.at(-1)!.body,/Final reply/);assert.equal(h.updates.at(-1)!.turnId,'turn');h.preview.dispose();
});
test('a completed import displays its complete answer while tool history loads and verifies only after that history arrives',async()=>{
 let release!:(value:unknown)=>void;let verifications=0;const h=fixture(false,async path=>{
  if(path.includes('importRuns=true'))return stockImported(true);
  if(path.includes('importRunId=turn'))return new Promise(resolve=>{release=resolve;});
  assert.equal(path,'/api/orchestration/turn-item');verifications++;return finalItem();
 });h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 h.preview.tick(true);await settle();assert.match(h.updates.at(-1)!.body,/Final reply/);assert.equal(h.updates.at(-1)!.completionVerified,false);assert.equal(verifications,0);
 release(stockImported());await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(verifications,1);assert.equal(h.streams.length,0);h.preview.dispose();
});
test('the registration snapshot displays an exact selected answer without downloading its conversation again',async()=>{
 let release!:(value:unknown)=>void;const paths:string[]=[];const h=fixture(false,async path=>{
  paths.push(path);if(path.includes('importRunId=turn'))return new Promise(resolve=>{release=resolve;});
  assert.equal(path,'/api/orchestration/turn-item');return finalItem();
 });h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 h.preview.seedImport(readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:8,hasMoreHistory:true,projection:importedRun()})));
 h.preview.tick(true);await settle();assert.match(h.updates.at(-1)!.body,/Final reply/);assert.equal(h.updates.at(-1)!.completionVerified,false);assert.equal(paths.length,1);assert.ok(!paths[0].includes('importRuns=true'));
 release(stockImported());await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(h.streams.length,0);h.preview.dispose();
});
test('a registration snapshot from another thread cannot replace the selected import',async()=>{
 const paths:string[]=[];const h=fixture(false,async path=>{paths.push(path);return path.startsWith('/api/orchestration/threads/thread?')?stockImported():finalItem();});
 h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 const snapshot=readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:8,projection:importedRun()}));snapshot.thread.id='other';
 h.preview.seedImport(snapshot);h.preview.tick(true);await settle();assert.ok(paths[0].includes('importRuns=true'));assert.match(h.updates.at(-1)!.body,/Final reply/);h.preview.dispose();
});
test('a failed selected history read retries the selected run without adopting the general thread',async()=>{
 let failures=1;const paths:string[]=[];const h=fixture(false,async path=>{
  paths.push(path);if(path.includes('importRuns=true'))return stockImported(true);
  if(path.includes('importRunId=turn')){if(failures-->0)throw Error('Temporary connection loss');return stockImported();}
  assert.equal(path,'/api/orchestration/turn-item');return finalItem();
 });h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 h.preview.tick(true);await settle();assert.equal(h.updates.at(-1)!.completionVerified,false);
 h.preview.tick(true);await settle();assert.equal(h.streams.length,0);assert.equal(paths.length,2);
 h.clock.advance(1000);h.preview.tick(true);await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(h.streams.length,0);assert.equal(paths.filter(path=>path.includes('importRuns=true')).length,2);h.preview.dispose();
});
test('stopping a completed import ignores a selected-run read that resolves later',async()=>{
 let release!:(value:unknown)=>void;const h=fixture(false,async()=>new Promise(resolve=>{release=resolve;}));h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 h.preview.tick(true);await settle();h.preview.dispose();release(stockImported());await settle();assert.deepEqual(h.updates,[]);assert.equal(h.streams.length,0);
});
const settle=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};

test('live thread renames survive completion and a later stream adopts the current T3 title',async()=>{
 const h=fixture(true,async()=>finalItem());h.record.request.localOnly=true;h.record.request.threadTitle='Original title';h.record.request.intermediateMode='collapse';
 try{
  h.preview.tick(true);h.item(h.snapshot());
  h.item({kind:'event',event:{sequence:3,type:'thread.metadata-updated',payload:{title:'Renamed in T3'}}});
  assert.match(h.updates.at(-1)!.body,/Renamed in T3 · Working/);
  const completed=completeV2(h,4);completed.snapshot!.thread.title='Renamed in T3';h.item(completed);await settle();
  const saved=h.updates.at(-1)!;assert.equal(saved.completionVerified,true);assert.match(saved.body,/Renamed in T3 · Worked for/);assert.doesNotMatch(saved.body,/Original title/);
  h.preview.dispose();
  const count=h.updates.length;
  h.item({kind:'event',event:{sequence:5,type:'thread.metadata-updated',payload:{title:'Later name'}}});assert.equal(h.updates.length,count);
  const next=fixture(true,async()=>finalItem());next.record.request.localOnly=true;next.record.request.threadTitle='Original title';next.record.request.intermediateMode='collapse';
  try{
   next.preview.tick(true);const snapshot=next.snapshot();assert.ok(snapshot.kind==='snapshot');snapshot.snapshot!.thread.title='Later name';next.item(snapshot);
   assert.match(next.updates.at(-1)!.body,/Later name · Working/);
   const completed=completeV2(next,3);completed.snapshot!.thread.title='Later name';next.item(completed);await settle();
   assert.match(next.updates.at(-1)!.body,/Later name · Worked for/);assert.equal(next.updates.at(-1)!.completionVerified,true);
   assert.match(saved.body,/Renamed in T3 · Worked for/);
  }finally{next.preview.dispose();}
 }finally{h.preview.dispose();}
});

const recoverySnapshot=(sequence:number,status='running',withInput=true):ThreadStreamItem=>({kind:'snapshot',snapshot:readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:sequence,projection:{thread:{id:'thread',projectId:'project'},runtimeRequests:[],runs:[
 {id:'turn',ordinal:1,userMessageId:'prompt',status:'failed',requestedAt:'2026-10-06T03:00:00Z',completedAt:'2026-10-06T03:01:00Z'},
 {id:'retry',ordinal:2,userMessageId:'retry-input',status,requestedAt:'2026-10-06T03:02:00Z',...(status==='completed'?{completedAt:'2026-10-06T03:03:00Z'}:{})}],messages:[
 {id:'prompt',runId:'turn',role:'user',text:'Original task',createdBy:'user',creationSource:'web',createdAt:'2026-10-06T03:00:00Z',streaming:false},
 {id:'old',runId:'turn',role:'assistant',text:'Earlier progress.',createdAt:'2026-10-06T03:00:30Z',streaming:false},
 ...(withInput?[{id:'retry-input',runId:'retry',role:'user',text:'Continue from T3.',createdBy:'user',creationSource:'web',createdAt:'2026-10-06T03:02:00Z',streaming:false}]:[]),
 {id:'retry-answer',runId:'retry',role:'assistant',text:'Recovered answer.',createdAt:'2026-10-06T03:02:30Z',streaming:status!=='completed'}],turnItems:[
 {id:'retry-final',runId:'retry',messageId:'retry-answer',type:'assistant_message',status:status==='completed'?'completed':'running',text:'Recovered answer.',streaming:status!=='completed',updatedAt:'2026-10-06T03:02:30Z'}]}}))});

test('a T3 user retry automatically joins the original response and verifies only its exact final item',async()=>{
 const reads:any[]=[],h=fixture(true,async(path,payload)=>{reads.push({path,payload});return {id:'retry-final',threadId:'thread',runId:'retry',messageId:'retry-answer',type:'assistant_message',text:'Recovered answer.',streaming:false,status:'completed',updatedAt:'2026-10-06T03:02:30Z'};});
 h.record.request.localOnly=true;h.record.request.intermediateMode='collapse';h.preview.tick(true);
 h.item(recoverySnapshot(1));let update=h.updates.at(-1)!;
 assert.equal(update.messageId,'prompt');assert.equal(update.turnId,'retry');assert.equal(update.phase,'running');assert.deepEqual(update.turnIds,['turn','retry']);
 assert.match(update.body,/Earlier progress[\s\S]*Continue from T3\.[\s\S]*Recovered answer/);assert.equal(update.displayedInputIds?.filter(id=>id==='retry-input').length,1);
 h.item(recoverySnapshot(2,'completed'));await settle();update=h.updates.at(-1)!;
 assert.equal(update.completionVerified,true);assert.equal(update.turnId,'retry');assert.deepEqual(reads,[{path:'/api/orchestration/turn-item',payload:{threadId:'thread',itemId:'retry-final',revision:'2026-10-06T03:02:30Z'}}]);
 const resume=update.resume;h.preview.dispose();
 const restored=fixture();restored.preview.restore(resume);restored.preview.tick(true);restored.item(recoverySnapshot(3,'completed',false));
 assert.equal(restored.updates.at(-1)!.turnId,'retry');assert.match(restored.updates.at(-1)!.body,/Continue from T3/);restored.preview.dispose();
});

test('a run update without its user input waits; a stopped or removed preview cannot attach',()=>{
 const h=fixture();h.preview.tick(true);h.item(recoverySnapshot(1,'running',false));assert.equal(h.updates.at(-1)!.turnId,'turn');assert.equal(h.updates.at(-1)!.phase,'error');
 h.item(recoverySnapshot(2));assert.equal(h.updates.at(-1)!.turnId,'retry');const count=h.updates.length;
 h.preview.dispose();h.item(recoverySnapshot(3,'completed'));assert.equal(h.updates.length,count);
 const removed=fixture();removed.preview.tick(true);removed.record.responseRemovedAt=Date.parse('2026-10-06T03:01:00Z');removed.preview.update(removed.record);removed.item(recoverySnapshot(1));assert.equal(removed.updates.length,0);
});

test('a live primary input after the failed session keeps earlier output above the continuation prompt',()=>{
 const h=fixture();h.record.request.intermediateMode='collapse';h.preview.tick(true);h.item(recoverySnapshot(1,'running',false));
 h.item(normalizeV2StreamItem({kind:'event',sequence:2,event:{type:'message.updated',payload:{id:'retry-input',runId:'retry',role:'user',text:'Continue from T3.',createdBy:'user',creationSource:'web',createdAt:'2026-10-06T03:02:00Z',streaming:false}}}));
 const body=h.updates.at(-1)!.body;assert.equal(h.updates.at(-1)!.turnId,'retry');assert.ok(body.indexOf('Earlier progress.')<body.indexOf('Continue from T3.'));assert.ok(body.indexOf('Continue from T3.')<body.indexOf('Recovered answer.'));h.preview.dispose();
});
test('displayed input identities are emitted only when their canonical steering quote renders',()=>{
 const h=fixture(),messageId=randomUUID(),input={messageId,text:'Move this steer.',before:[]};
 h.record.state={requestHash:'',accepted:true,notePath:'Note.md',status:'running',hashes:[],updatedAt:'',steering:[input]};h.preview.update(h.record);h.preview.tick(true);
 h.item(h.snapshot());assert.deepEqual(h.updates.at(-1)!.displayedInputIds,[]);
 const snapshot=h.snapshot(3) as any;snapshot.snapshot.thread.messages.splice(1,0,{id:messageId,role:'user',text:input.text,turnId:'turn',streaming:false});h.item(snapshot);
 assert.deepEqual(h.updates.at(-1)!.displayedInputIds,[messageId]);assert.match(h.updates.at(-1)!.body,/\[!t3-steering\] You[\s\S]*Move this steer/);h.preview.dispose();
});
test('the live preview keeps public thoughts from snapshots and updates outside retained assistant prose',()=>{
 const h=fixture();h.record.request.intermediateMode='collapse';h.preview.tick(true);
 const initial=h.snapshot() as any;
 initial.snapshot.thread.messages.push({id:'reasoning:one',role:'reasoning',turnId:'turn',text:'**First public summary**',streaming:false,createdAt:'2026-10-06T03:00:01Z'});
 h.item(initial);assert.match(h.updates.at(-1)!.body,/class="send-to-t3-thought"/);
 h.item(normalizeV2StreamItem({kind:'event',sequence:3,event:{type:'turn-item.updated',payload:{id:'two',runId:'turn',type:'reasoning',ordinal:2,text:'**Second public summary**',streaming:true,startedAt:'2026-10-06T03:00:02Z'}}}));h.clock.advance(80);
 assert.match(h.updates.at(-1)!.body,/Thought \(×2\)/);assert.match(h.updates.at(-1)!.body,/First public summary[\s\S]*Second public summary/);
 h.item(normalizeV2StreamItem({kind:'event',sequence:4,event:{type:'turn-item.updated',payload:{id:'other',runId:'unrelated',type:'reasoning',text:'Unrelated summary',streaming:false}}}));h.clock.advance(80);
 assert.doesNotMatch(h.updates.at(-1)!.body,/Unrelated summary/);assert.equal(h.updates.at(-1)!.phase,'running');assert.equal(h.updates.at(-1)!.completionVerified,false);h.preview.dispose();
});
test('an interrupt arriving before handoff evidence cannot finalize; canonical recovery follows the replacement',async()=>{
 const canonical=readThreadSnapshot(normalizeV2Snapshot({...handoffProjection({runs:[{...handoffSource,id:'turn'},handoffRun],messages:[{id:'prompt',role:'user',runId:'turn',text:'Question',streaming:false},handoffMessage],turnItems:[{...handoffItem,runId:'turn'}]}),snapshotSequence:12}));
 const reads:string[]=[],h=fixture(false,async(path)=>{reads.push(path);return canonical;});
 h.record.request.localOnly=true;h.preview.tick(true);
 const first=readThreadSnapshot(normalizeV2Snapshot(handoffProjection({runs:[{...handoffSource,id:'turn',status:'running',completedAt:null}],messages:[{id:'prompt',role:'user',runId:'turn',text:'Question',streaming:false}],turnItems:[]})));
 h.item({kind:'snapshot',snapshot:first});
 h.item(normalizeV2StreamItem({kind:'event',sequence:11,event:{type:'run.updated',payload:{...handoffSource,id:'turn'}}}));
 assert.ok(h.updates.every(update=>!update.completionVerified));
 await settle();assert.equal(h.updates.at(-1)!.turnId,'resume');assert.equal(h.updates.at(-1)!.phase,'running');assert.ok(h.updates.every(update=>!update.completionVerified));assert.equal(reads.length,1);
 h.preview.dispose();
});

test('a real handoff chain keeps one response and verifies only the final replacement output',async()=>{
 const calls:string[]=[],h=fixture(false,async(path,payload)=>{
  calls.push(path);if(path==='/api/orchestration/turn-item')return {...finalItem('HANDOFF_READY'),id:'handoff-final',runId:'resume',messageId:'handoff-answer'};
  return readThreadSnapshot(normalizeV2Snapshot({...handoffProjection(),snapshotSequence:11}));
 });
 h.record.request.localOnly=true;h.record.request.intermediateMode='collapse';h.preview.tick(true);
 h.item({kind:'snapshot',snapshot:readThreadSnapshot(normalizeV2Snapshot(handoffProjection({runs:[handoffSource],messages:[{id:'prompt',role:'user',runId:'source',text:'Question',streaming:false}],turnItems:[handoffItem]})))});
 assert.equal(h.updates.at(-1)!.completionVerified,false);assert.match(h.updates.at(-1)!.body,/Moving to worktree/);
 await settle();assert.equal(h.updates.at(-1)!.turnId,'resume');assert.equal(h.updates.at(-1)!.phase,'running');
 h.item(normalizeV2StreamItem({kind:'event',sequence:12,event:{type:'turn-item.updated',payload:{...finalItem('HANDOFF_READY'),id:'handoff-final',runId:'resume',messageId:'handoff-answer'}}}));
 h.item(normalizeV2StreamItem({kind:'event',sequence:13,event:{type:'run.updated',payload:{...handoffRun,status:'completed',completedAt:'2026-10-20T20:00:10Z'}}}));
 await settle();const final=h.updates.at(-1)!;
 assert.equal(final.completionVerified,true);assert.equal(final.phase,'complete');assert.deepEqual(final.turnIds,['source','resume']);assert.match(final.body,/HANDOFF_READY/);
 assert.doesNotMatch(final.body,/Moving to worktree|Continue the bounded synthetic task/);assert.equal(calls.filter(path=>path==='/api/orchestration/turn-item').length,1);h.preview.dispose();
});

test('a genuine interruption finalizes after canonical confirmation even when an unrelated run is active',async()=>{
 const canonical=readThreadSnapshot(normalizeV2Snapshot(handoffProjection({runs:[handoffSource,{id:'unrelated',ordinal:2,status:'running',userMessageId:'other'}],messages:[{id:'prompt',role:'user',runId:'source',text:'Question',streaming:false}],turnItems:[]})));
 canonical.thread.title='Renamed before stop';
 const h=fixture(false,async()=>canonical);h.record.request.localOnly=true;h.record.request.threadTitle='Original title';h.preview.tick(true);h.item({kind:'snapshot',snapshot:canonical});
 assert.equal(h.updates.at(-1)!.completionVerified,false);await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(h.updates.at(-1)!.phase,'interrupted');assert.equal(h.updates.at(-1)!.turnId,'source');assert.match(h.updates.at(-1)!.body,/Renamed before stop/);assert.doesNotMatch(h.updates.at(-1)!.body,/Original title/);h.preview.dispose();
});
for(const deliveryState of ['acknowledged','delivered'] as const)test(`a local reply follows two exact ${deliveryState} deliveries and verifies only the last parent result`,async()=>{
 const reads:string[]=[],h=fixture(false,async(_path,payload)=>{reads.push(payload.itemId);return {...finalItem('Combined report'),id:'final-item',runId:'resume-two',messageId:'combined'};});
 h.record.request.localOnly=true;h.record.request.intermediateMode='collapse';h.preview.tick(true);
 const source=completeV2(h,2,'Two agents are running') as any,thread=source.snapshot.thread;
 // Real live status events can complete the parent before its optional
 // delegatedCompletion record is present in the reader's state.
 const child=(id:string)=>({id,runId:'turn',origin:'app_owned',completionWake:'always',status:'running'});
 thread.subagents={one:child('one'),two:child('two')};h.item(source);await settle();
 assert.equal(h.updates.at(-1)!.phase,'running');assert.equal(h.updates.at(-1)!.completionVerified,false);assert.match(h.updates.at(-1)!.body,/Waiting for 2 subagents/);assert.deepEqual(reads,[]);
 let sequence=2;
 const event=(type:string,payload:any)=>h.item(normalizeV2StreamItem({kind:'event',sequence:++sequence,event:{type,payload}}));
 const resume=(id:string,ordinal:number,messageId:string)=>({id,ordinal,userMessageId:messageId,status:'running',requestedAt:'2026-10-06T03:03:00Z',completedAt:null});
 event('subagent.updated',{...child('one'),status:'completed',completionDelivery:{state:'pending'}});h.clock.advance(80);
 assert.equal(h.updates.at(-1)!.completionVerified,false);
 event('run.created',resume('resume-one',2,'delivery-one'));
 event('message.updated',{id:'delivery-one',role:'user',runId:'resume-one',text:'First child finished',streaming:false,delegatedCompletion:{parentRunId:'turn',generation:1,taskIds:['one']}});
 event('subagent.updated',{...child('one'),status:'completed',completionDelivery:{state:deliveryState,observedByRunId:deliveryState==='acknowledged'?'resume-one':null}});
 event('turn-item.updated',{id:'progress-item',messageId:'progress',runId:'resume-one',type:'assistant_message',text:'One report arrived',streaming:false,updatedAt:'2026-10-06T03:03:30Z'});
 event('run.updated',{...resume('resume-one',2,'delivery-one'),status:'completed',completedAt:'2026-10-06T03:04:00Z'});await settle();
 assert.equal(h.updates.at(-1)!.turnId,'resume-one');assert.match(h.updates.at(-1)!.body,/Waiting for 1 subagent</);assert.match(h.updates.at(-1)!.body,/One report arrived/);assert.deepEqual(reads,[]);
 // A new ordinary prompt is not a delegated result and must not enter this block.
 event('run.created',resume('other',3,'other-prompt'));
 event('message.updated',{id:'other-output',runId:'other',role:'assistant',text:'Unrelated answer',streaming:false});h.clock.advance(80);
 assert.equal(h.updates.at(-1)!.turnId,'resume-one');assert.doesNotMatch(h.updates.at(-1)!.body,/Unrelated answer/);
 event('message.updated',{id:'delivery-two',role:'user',runId:'resume-two',text:'Second child finished',streaming:false,delegatedCompletion:{parentRunId:'turn',generation:2,taskIds:['two']}});
 event('run.created',resume('resume-two',4,'delivery-two'));
 event('subagent.updated',{...child('two'),status:'completed',completionDelivery:{state:deliveryState,observedByRunId:deliveryState==='acknowledged'?'resume-two':null}});
 h.clock.advance(80);await settle();assert.equal(h.updates.at(-1)!.completionVerified,false);assert.deepEqual(reads,[]);
 event('turn-item.updated',{id:'final-item',messageId:'combined',threadId:'thread',runId:'resume-two',type:'assistant_message',status:'completed',text:'Combined report',streaming:false,updatedAt:'2026-10-06T03:01:00.000Z'});
 event('run.updated',{...resume('resume-two',4,'delivery-two'),status:'completed',completedAt:'2026-10-06T03:05:00Z'});await settle();
 const update=h.updates.at(-1)!;assert.equal(update.turnId,'resume-two');assert.equal(update.phase,'complete');assert.equal(update.completionVerified,true,JSON.stringify({reads,checkpoint:update.checkpoint,body:update.body}));assert.deepEqual(update.turnIds,['turn','resume-one','resume-two']);assert.deepEqual(reads,['final-item']);assert.match(update.body,/· Worked for/);assert.match(update.body,/Combined report/);assert.doesNotMatch(update.body,/Waiting for subagents|Unrelated answer/);
 h.preview.dispose();
});
test('a local source awaiting final save follows its exact late question answer in the same response',async()=>{
 const h=fixture(false,async()=>finalItem('Source final'));h.record.request.localOnly=true;h.preview.tick(true);h.item(completeV2(h,2,'Source final'));await settle();
 const next=completeV2(h,3,'Source final') as any,thread=next.snapshot.thread;
 thread.messages.push({id:'async-answer:late',role:'user',turnId:'next-run',text:'Yes',streaming:false,createdAt:'2026-10-06T03:03:00Z'},{id:'next-answer',role:'assistant',turnId:'next-run',text:'Follow-up in the original stream',streaming:true,createdAt:'2026-10-06T03:03:01Z'});
 thread.activities=[{id:'asked',kind:'user-input.requested',summary:'Question',turnId:'turn',payload:{requestId:'late',responseMode:'message',questions:[]}},{id:'resolved',kind:'user-input.resolved',summary:'Resolved',turnId:'turn',payload:{requestId:'late',answers:{choice:'Yes'}}}];
 thread.latestTurn={turnId:'next-run',state:'running',messageId:'async-answer:late',requestedAt:'2026-10-06T03:03:00Z'};thread.turns['next-run']=thread.latestTurn;thread.session={status:'running',activeTurnId:'next-run'};
 h.item(next);h.clock.advance(80);await settle();const update=h.updates.at(-1)!;
 assert.equal(update.request.id,h.record.request.id);assert.equal(update.turnId,'next-run');assert.equal(update.phase,'running');assert.match(update.body,/Source final/);assert.match(update.body,/Follow-up in the original stream|data-t3-answer-id/);assert.equal(update.completionVerified,false);h.preview.dispose();
});
test('live native question resolution produces a compact answer row and keeps it through subsequent stream text',()=>{
 const h=fixture();h.preview.tick(true);h.item(h.snapshot(2,'Before input.\n\n'));
 const request=(sequence:number,change:any)=>h.item({kind:'event',event:{sequence,aggregateId:'thread',type:'v2.runtime-request.updated',payload:{id:'request',kind:'user_input',status:'pending',responseCapability:{type:'live'},...change}}});
 h.item({kind:'event',event:{sequence:3,aggregateId:'thread',type:'v2.turn-item.updated',payload:{id:'question',type:'user_input_request',runId:'turn',requestId:'request',ordinal:1,status:'pending',startedAt:'2026-10-06T03:00:10Z',questions:[{id:'device',header:'Device',question:'Which device and vault?',options:[]}]} as any}});
 request(4,{});
 assert.match(h.updates.at(-1)!.body,/t3-question:/);
 request(5,{status:'resolved',resolvedAt:'2026-10-06T03:00:20Z',answers:{device:'laptop QLO2'}});
 h.clock.advance(1000);
 assert.match(h.updates.at(-1)!.body,/data-t3-answer-id="request"/);assert.doesNotMatch(h.updates.at(-1)!.body,/t3-question:/);
 h.event(6,'After input.');h.clock.advance(1000);
 const body=h.updates.at(-1)!.body;
 assert.equal(body.match(/data-t3-answer-id="request"/g)?.length,1);
 assert.ok(body.indexOf('Before input.')<body.indexOf('data-t3-answer-id='));assert.ok(body.indexOf('data-t3-answer-id=')<body.indexOf('After input.'));
 assert.match(body,/Which device and vault\?<\/p><p class="send-to-t3-answer-text">laptop QLO2<\/p>/);
 h.preview.dispose();
});
test('v2 saves from a matching final item without a thread download and unrelated events retain verification',async()=>{
 const calls:any[]=[],h=fixture(false,async(path,payload)=>{calls.push({path,payload});return finalItem();});h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};
 h.preview.tick(true);h.item(completeV2(h));await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.deepEqual(calls.map(c=>c.path),['/api/orchestration/turn-item']);
 h.item({kind:'event',event:{sequence:3,aggregateId:'thread',type:'v2.unknown',payload:{}}});h.clock.advance(1000);h.preview.tick(true);await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(calls.length,1);h.preview.dispose();
});
test('a corrected v2 final reply saves immediately after one authoritative read',async()=>{
 let calls=0;const h=fixture(false,async()=>{calls++;return finalItem('Actual final reply');});h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};
 h.preview.tick(true);h.item(completeV2(h));await settle();assert.match(h.updates.at(-1)!.body,/Actual final reply/);assert.equal(h.updates.at(-1)!.completionVerified,true);
 h.clock.advance(1000);h.preview.tick(true);await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(calls,1);h.preview.dispose();
});
test('run completion immediately retains collapsed intermediate history and adopts a shorter authoritative final',async()=>{
 let calls=0;const h=fixture(false,async()=>{calls++;return finalItem('Final');});h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};h.record.request.intermediateMode='collapse';h.preview.tick(true);
 const live=completeV2(h) as any;live.snapshot.thread.turns.turn.state='running';live.snapshot.thread.latestTurn.state='running';live.snapshot.thread.messages.splice(1,0,{id:'progress',role:'assistant',turnId:'turn',streaming:false,text:'Intermediate history stays'});h.item(live);
 h.item({kind:'event',event:{sequence:3,aggregateId:'thread',type:'thread.run-updated',payload:{id:'turn',status:'completed',userMessageId:'prompt',ordinal:1,completedAt:'2026-10-06T03:02:00.000Z'}}});await settle();
 const update=h.updates.at(-1)!;assert.equal(update.completionVerified,true);assert.equal(calls,1);assert.equal(h.clock.now(),0);assert.match(update.body,/\[!t3-progress\]-/);assert.match(update.body,/Intermediate history stays/);assert.doesNotMatch(update.body,/Final reply/);assert.ok(update.body.indexOf('Intermediate history stays')<update.body.lastIndexOf('Final'));h.preview.dispose();
});
test('oversized final reads show failure and stop repeat downloads while text remains visible',async()=>{
 let calls=0;const h=fixture(false,async()=>{calls++;throw new T3ResponseTooLargeError();});h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};
 h.preview.tick(true);h.item(completeV2(h));await settle();assert.equal(h.updates.at(-1)!.failure?.operation,'final-reply');assert.match(h.updates.at(-1)!.body,/Final reply/);assert.equal(h.updates.at(-1)!.completionVerified,false);
 for(let n=0;n<5;n++){h.clock.advance(5000);h.preview.tick(true);await settle();}assert.equal(calls,1);assert.equal(h.updates.at(-1)!.phase,'error');h.preview.dispose();
});
test('an oversized snapshot does not prevent completion through the small final-item read',async()=>{
 const h=fixture(false,async()=>finalItem());h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};h.preview.tick(true);h.item(h.snapshot());h.streams[0].callbacks.failure?.(new T3ResponseTooLargeError());assert.equal(h.updates.at(-1)!.failure?.operation,'snapshot');
 h.item(completeV2(h,3));h.clock.advance(80);await settle();assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(h.updates.at(-1)!.failure,undefined);h.preview.dispose();
});
test('a v2 item verification arriving after suspension cannot finish the response',async()=>{
 let release!:(value:any)=>void;const h=fixture(false,()=>new Promise(resolve=>{release=resolve;}));h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};h.preview.tick(true);h.item(completeV2(h));await settle();const count=h.updates.length;h.preview.tick(false);release(finalItem());await settle();assert.equal(h.updates.length,count);h.preview.dispose();
});

test('final verification retains slow work and releases access on completion or suspension',async()=>{
 for(const outcome of ['success','failure','slow','suspend','late']){
  const h=fixture(false);h.record.request.localOnly=true;let closes=0,reads=0,finish!:(value:any)=>void,resolveAccess!:(access:any)=>void;
  const access={origin:'https://fixture',api:async()=>{reads++;if(outcome==='failure')throw Error('Synthetic verification failure');if(['slow','suspend'].includes(outcome))return new Promise(resolve=>{finish=resolve;});return finalItem();},close:()=>{closes++;}};
  (h.preview as any).access=()=>outcome==='late'?new Promise(resolve=>{resolveAccess=resolve;}):Promise.resolve(access);
  h.preview.tick(true);h.item(completeV2(h));await settle();
  if(outcome==='slow'){h.clock.advance(80_000);await settle();assert.equal(closes,0);finish(finalItem());await settle();}
  if(outcome==='suspend'||outcome==='late')h.preview.tick(false);
  if(outcome==='late'){resolveAccess(access);await settle();assert.equal(reads,0,'disposed access must not start another read');}
  assert.equal(closes,1,outcome);h.preview.dispose();await settle();assert.equal(closes,1,'cleanup must be idempotent');
 }
});

test('direct completion verifies canonical final prose instead of sealing a session-ready commentary message',async()=>{
 let release!:(value:any)=>void;const pending=new Promise(resolve=>{release=resolve;}),h=fixture(false,()=>pending);
 h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};
 h.preview.tick(true);const initial=h.snapshot() as any;initial.snapshot.thread.messages[1].streaming=false;h.item(initial);
 h.item({kind:'event',event:{sequence:3,aggregateId:'thread',type:'thread.run-updated',payload:{id:'turn',ordinal:1,status:'completed',userMessageId:'prompt'}}});
 assert.equal(h.updates.at(-1)!.phase,'complete');assert.equal(h.updates.at(-1)!.completionVerified,false);
 const canonical=h.snapshot(4,'Actual final response') as any;canonical.snapshot.thread.messages[1].streaming=false;canonical.snapshot.thread.latestTurn.state='completed';canonical.snapshot.thread.latestTurn.assistantMessageId='answer';canonical.snapshot.thread.session={status:'ready',activeTurnId:null};release(canonical.snapshot);
 for(let n=0;n<5;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.updates.at(-1)!.body,/Actual final response/);assert.equal(h.updates.at(-1)!.completionVerified,true);assert.equal(h.updates.at(-1)!.sequence,4);h.preview.dispose();
});

test('a streaming final message cannot be committed on session-ready and stale verification cannot finish after suspension',async()=>{
 let release!:(value:any)=>void;const pending=new Promise(resolve=>{release=resolve;}),h=fixture(false,()=>pending);
 h.record.request.deviceCompletion={version:1,actor:randomUUID(),originalHash:'0'.repeat(64)};
 h.preview.tick(true);h.item(h.snapshot());h.item({kind:'event',event:{sequence:3,aggregateId:'thread',type:'thread.run-updated',payload:{id:'turn',ordinal:1,status:'completed',userMessageId:'prompt'}}});
 assert.equal(h.updates.at(-1)!.phase,'running');assert.equal(h.updates.at(-1)!.completionVerified,false);
 h.item({kind:'event',event:{sequence:4,aggregateId:'thread',type:'thread.message-sent',payload:{messageId:'answer',role:'assistant',turnId:'turn',text:'Final',streaming:false}}});
 const count=h.updates.length;h.preview.tick(false);const canonical=h.snapshot(5,'Late verification') as any;canonical.snapshot.thread.messages[1].streaming=false;canonical.snapshot.thread.latestTurn.state='completed';release(canonical.snapshot);
 for(let n=0;n<5;n++)await new Promise(resolve=>setImmediate(resolve));assert.equal(h.updates.length,count);h.preview.dispose();
});
test('direct text appears while the host is still waiting for Sync and old or duplicate data cannot regress it',()=>{
  const h=fixture();h.preview.tick(true);assert.equal(h.streams[0].cursor(),0);h.item(h.snapshot());
  assert.match(h.updates.at(-1)!.body,/First paragraph/);assert.match(h.updates.at(-1)!.body,/Working/);assert.equal(h.record.migrating,true);
  h.event(3,' continues');h.event(3,' continues');h.item(h.snapshot(1,'Old text'));h.event(4,'wrong','other-thread');
  assert.match(h.updates.at(-1)!.body,/First paragraph continues/);assert.doesNotMatch(h.updates.at(-1)!.body,/continues continues|Old text|wrong/);
  h.preview.dispose();
});
test('exact prompt identity excludes an unrelated latest turn and the wrong project',()=>{
  const h=fixture();h.preview.tick(true);h.item(h.snapshot(2,'Unrelated','other-prompt','other-turn'));assert.equal(h.updates.length,0);
  const wrong=h.snapshot(3) as any;wrong.snapshot.thread.projectId='different';h.item(wrong);assert.equal(h.updates.length,0);
  h.item(h.snapshot(3));assert.match(h.updates.at(-1)!.body,/First paragraph/);h.preview.dispose();
});
test('suspension and resume fence late callbacks and resume from the last applied sequence',()=>{
  const h=fixture();h.preview.tick(true);h.item(h.snapshot());h.preview.tick(false);assert.equal(h.streams[0].stopped,true);
  const count=h.updates.length;h.item(h.snapshot(99,'Late'));assert.equal(h.updates.length,count);
  h.preview.tick(true);assert.equal(h.streams[1].cursor(),2);h.event(3,' after reconnect');assert.match(h.updates.at(-1)!.body,/after reconnect/);
  h.preview.dispose();h.item(h.snapshot(99,'After disposal'));assert.doesNotMatch(h.updates.at(-1)!.body,/After disposal/);
});
test('host checkpoint import preserves newer device prose and cannot advance the replay cursor',()=>{
  const h=fixture();h.preview.tick(true);h.item(h.snapshot());h.event(3,' newer');
  h.preview.update({...h.record,state:{requestHash:'h',accepted:true,notePath:'Note.md',status:'running',hashes:[],updatedAt:'',turnIds:['turn'],prose:[{id:'answer',role:'assistant',turnId:'turn',streaming:true,text:'First paragraph'}],bindingCheckpoint:{sequence:200}}});
  h.preview.tick(false);h.preview.tick(true);assert.equal(h.streams[1].cursor(),3);h.event(4,' newest');assert.match(h.updates.at(-1)!.body,/First paragraph newer newest/);h.preview.dispose();
});
test('an exact delivery receipt binds a null-turn prompt without waiting for the host receipt write',()=>{
  const h=fixture();h.preview.tick(true);const snapshot=h.snapshot() as any;snapshot.snapshot.thread.messages[0].turnId=null;delete snapshot.snapshot.thread.latestTurn.messageId;snapshot.snapshot.thread.latestTurn.requestedAt=h.record.request.createdAt;
  h.item(snapshot);h.preview.accepted('prompt');assert.doesNotMatch(h.updates.at(-1)?.body??'',/First paragraph/);
  h.preview.delivery({messageId:'prompt',requestedAt:h.record.request.createdAt,sequence:1,turnId:'turn'});
  assert.match(h.updates.at(-1)!.body,/First paragraph/);h.preview.dispose();
});
test('stop and completed host records close the direct stream without producing a new save',()=>{
  for(const end of ['stop','complete'] as const){const h=fixture();h.preview.tick(true);h.item(h.snapshot());h.preview.update({...h.record,...(end==='stop'?{stopRequestedAt:1}:{state:{requestHash:'h',accepted:true,notePath:'Note.md',status:'complete',hashes:[],updatedAt:'',cleanupComplete:true}})});h.preview.tick(true);assert.equal(h.streams[0].stopped,true);const n=h.updates.length;h.item(h.snapshot(30,'Late'));assert.equal(h.updates.length,n);h.preview.dispose();}
});

test('a durable conflict suspends direct display work immediately and explicit resume keeps the replay cursor',()=>{
 const h=fixture(false);h.preview.tick(true);h.item(h.snapshot());h.event(3,' queued');
 const state={requestHash:'h',accepted:true,notePath:'Note.md',status:'conflict' as const,hashes:[],updatedAt:''};
 h.preview.update({...h.record,state});assert.equal(h.streams[0].stopped,true);const count=h.updates.length;
 h.clock.advance(1000);h.item(h.snapshot(99,'Late conflict data'));assert.equal(h.updates.length,count);h.preview.tick(true);assert.equal(h.streams.length,1);
 h.preview.update({...h.record,state:{...state,status:'waiting'}});h.preview.tick(true);assert.equal(h.streams.length,2);assert.equal(h.streams[1].cursor(),3);
 h.event(4,' after explicit resume');h.clock.advance(1000);assert.match(h.updates.at(-1)!.body,/First paragraph queued after explicit resume/);h.preview.dispose();
});

test('dense deltas advance the replay cursor immediately but display the full accumulated text at bounded intervals',()=>{
  const h=fixture(false);h.preview.tick(true);h.item(h.snapshot());assert.equal(h.updates.length,1);
  for(let sequence=3;sequence<=102;sequence++){h.event(sequence,'x');h.clock.advance(4);}
  assert.equal(h.streams[0].cursor(),102);assert.equal(h.updates.length,6);
  assert.match(h.updates.at(-1)!.body,new RegExp('First paragraph'+'x'.repeat(100)));
  h.event(103,' pending');assert.equal(h.updates.length,6);
  h.item({kind:'event',event:{sequence:104,type:'thread.run-updated',payload:{id:'turn',ordinal:1,status:'completed',userMessageId:'prompt'}}});
  assert.equal(h.updates.length,7);assert.match(h.updates.at(-1)!.body,/pending/);
  h.clock.advance(1000);assert.equal(h.updates.length,7);h.preview.dispose();
});
test('suspension cancels trailing display work, and an exact delivery still displays immediately',()=>{
  const h=fixture(false);h.preview.tick(true);h.item(h.snapshot());h.event(3,' queued');h.preview.tick(false);h.clock.advance(1000);assert.equal(h.updates.length,1);
  h.preview.tick(true);h.preview.delivery({messageId:'prompt',turnId:'turn',requestedAt:h.record.request.createdAt,sequence:1});assert.match(h.updates.at(-1)!.body,/queued/);
  h.event(4,' disposed');h.preview.dispose();const n=h.updates.length;h.clock.advance(1000);assert.equal(h.updates.length,n);
});


test('removed delivery disposes a direct preview immediately and rejects queued or late events',()=>{
 const h=fixture(false);h.preview.tick(true);h.item(h.snapshot());const n=h.updates.length;
 h.preview.update({...h.record,responseRemovedAt:100,revision:1});
 assert.equal(h.streams[0].stopped,true);h.event(3,' late');h.clock.advance(1000);h.preview.tick(true);
 assert.equal(h.streams.length,1);assert.equal(h.updates.length,n);assert.equal(h.clock.pending.size,0);
});

test('a completed local turn waits without a spinner and restores its pending question from a checkpoint',async()=>{
 const h=fixture(false,async()=>finalItem('Source final'));h.record.request.localOnly=true;h.record.request.intermediateMode='collapse';h.preview.tick(true);
 const item=completeV2(h,2,'Source final') as any;item.snapshot.thread.activities=[{id:'asked',kind:'user-input.requested',turnId:'turn',summary:'Question',createdAt:'2026-10-06T03:00:10Z',payload:{requestId:'pending',responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Continue here?',options:[]}]}}];
 h.item(item);await settle();const waiting=h.updates.at(-1)!;
 assert.equal(waiting.phase,'complete');assert.equal(waiting.completionVerified,true);assert.equal(waiting.questionsPending,true);assert.match(waiting.body,/Waiting for answer/);assert.match(waiting.body,/Source final/);assert.doesNotMatch(waiting.body,/send-to-t3-inline-spinner/);assert.match(waiting.body,/class="send-to-t3-question"/);
 const next=fixture(false,async()=>finalItem('Source final'));next.record.request.localOnly=true;next.record.request.intermediateMode='collapse';next.preview.restore(waiting.resume);next.preview.tick(true);next.item(completeV2(next,3,'Source final'));await settle();
 const restored=next.updates.at(-1)!;assert.equal(restored.questionsPending,true);assert.match(restored.body,/Continue here\?/);assert.match(restored.body,/Waiting for answer/);h.preview.dispose();next.preview.dispose();
});

test('an omitted question control resolves from its explicit runtime request after reload',async()=>{
 const h=fixture(false,async()=>finalItem('Source final'));h.record.request.localOnly=true;h.record.request.intermediateMode='collapse';
 h.preview.restore({prose:[],turnIds:['turn'],questionFollows:[{requestId:'old',turnId:'turn',responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Old question?',options:[],multiSelect:false}]}]});h.preview.tick(true);
 const item=completeV2(h,3,'Source final') as any;item.snapshot.thread.v2Requests={old:{id:'old',status:'dismissed',resolvedAt:'2026-10-06T03:03:00Z'}};h.item(item);await settle();
 const update=h.updates.at(-1)!;assert.equal(update.questionsPending,false);assert.equal(update.completionVerified,true);assert.doesNotMatch(update.body,/Old question|t3-question:/);assert.ok(update.questionActivities?.some(activity=>activity.kind==='user-input.resolved'));h.preview.dispose();
});

test('a completed import hands pending questions to a live watch and observes an answered request',async()=>{
 const h=fixture(false,async path=>path.includes('importRuns=true')?stockImported():finalItem());h.record.request.localOnly=true;h.record.request.importTurn={turnId:'turn',messageId:'prompt',state:'completed'};
 const pending=readThreadSnapshot(normalizeV2Snapshot(stockImported()));pending.thread.activities=[{id:'asked',kind:'user-input.requested',summary:'Question',turnId:'turn',payload:{requestId:'pending-import',responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Continue?',options:[]}]}}];
 h.preview.seedImport(pending);h.preview.tick(true);await settle();assert.equal(h.updates.at(-1)?.questionsPending,true);assert.equal(h.streams.length,1,'A one-shot import is not a live subscription');
 h.preview.tick(true);await settle();assert.equal(h.streams.length,1,'Ticks must not duplicate the shared watcher');
 const resolved=readThreadSnapshot(normalizeV2Snapshot({...stockImported(),snapshotSequence:9}));resolved.thread.v2Requests={'pending-import':{id:'pending-import',kind:'user-input',status:'dismissed',resolvedAt:'2026-10-06T03:03:00Z'}};
 h.item({kind:'snapshot',snapshot:resolved});h.clock.advance(80);await settle();assert.equal(h.updates.at(-1)?.questionsPending,false);assert.equal(h.updates.at(-1)?.completionVerified,true);assert.doesNotMatch(h.updates.at(-1)!.body,/Continue\?|t3-question:/);h.preview.dispose();assert.equal(h.streams[0].stopped,true);
});


test('a proven unsent prompt avoids history while unrelated old targets still recover',async()=>{
 const h=fixture(false),paths:string[]=[];
 h.preview.pendingSend('prompt');h.preview.tick(true);
 const access={origin:'https://synthetic.invalid',api:async(path:string)=>{paths.push(path);return {snapshotSequence:2,page:{hasMore:path.includes('turnLimit=')},thread:{id:'thread',projectId:'project',messages:[],activities:[]}};}};
 await readInlineSnapshot(access,'thread','project',h.streams[0].targets());
 assert.equal(paths.length,1);assert.deepEqual(h.streams[0].targets().messageIds,[]);
 assert.deepEqual(h.updates,[],'Latest unrelated output cannot bind the unsent prompt');
 h.preview.delivery({messageId:'other',requestedAt:'2026-10-06T03:01:00Z',sequence:2});
 assert.deepEqual(h.streams[0].targets().messageIds,[],'A different acknowledgement cannot clear the hint');
 h.record.state={steering:[{messageId:'old-steering',text:'Earlier instruction'}]} as any;h.preview.update(h.record);
 await readInlineSnapshot(access,'thread','project',h.streams[0].targets());
 assert.equal(paths.length,3,'An old steering target still requires canonical history');
 h.preview.delivery({messageId:'prompt',requestedAt:'2026-10-06T03:00:00Z',sequence:3});
 assert.ok(h.streams[0].targets().messageIds.includes('prompt'));
 h.preview.dispose();
});

test('a recovered preview defaults to full recovery and an exact live binding retires the unsent hint',()=>{
 const old=fixture(false);old.preview.tick(true);assert.deepEqual(old.streams[0].targets().messageIds,['prompt']);old.preview.dispose();
 const h=fixture(false);h.preview.pendingSend('prompt');h.preview.tick(true);
 h.item(h.snapshot());assert.equal(h.updates.at(-1)?.turnId,'turn');
 assert.deepEqual(h.streams[0].targets().messageIds,['prompt']);h.preview.dispose();
});


test('fresh unsent proof invalidates a history search started by an earlier recovery reader',()=>{
 const h=fixture(false);h.preview.tick(true);const before=h.streams[0].targets().recoveryVersion;
 h.preview.pendingSend('prompt');assert.notEqual(h.streams[0].targets().recoveryVersion,before);
 assert.deepEqual(h.streams[0].targets().messageIds,[]);
 const reserved=h.streams[0].targets().recoveryVersion;h.preview.pendingSend('prompt');
 assert.equal(h.streams[0].targets().recoveryVersion,reserved,'Repeated adoption must not keep canceling a needed old read');h.preview.dispose();
});

test('pending creation suppresses only an exact missing snapshot; acceptance wakes without clearing real errors',async()=>{
 const {PendingThreadError}=await import('../src/conversations/thread-stream');
 const {SignInRequiredError}=await import('../src/connection/sign-in-state');
 const h=fixture(false);const issues:any[]=[],wakes:number[]=[];let callbacks!:ThreadStreamCallbacks;
 const preview=new DirectInlinePreview(h.record,async()=>{throw Error('No transport');},()=>{},(_id,_access,cb)=>{callbacks=cb;return {stop(){},refresh(){wakes.push(1);}};},h.clock,issue=>issues.push(issue));
 preview.sending(h.record.request.messageId);preview.tick(true);
 callbacks.reconnecting(new PendingThreadError('thread'));assert.equal(issues.length,0);
 callbacks.reconnecting(new PendingThreadError('another-thread'));assert.equal(issues.at(-1).kind,'reconnecting');
 preview.accepted('wrong-message');assert.equal(wakes.length,0);
 preview.delivery({messageId:'prompt',requestedAt:h.record.request.createdAt,sequence:2});assert.equal(wakes.length,1);assert.equal(issues.at(-1).kind,'reconnecting');
 callbacks.item(h.snapshot());assert.equal(issues.at(-1),undefined);
 callbacks.reconnecting(new PendingThreadError('thread'));assert.equal(issues.at(-1).kind,'reconnecting','After exact observation a 404 is no longer pending');
 callbacks.reconnecting(new SignInRequiredError());assert.equal(issues.at(-1).kind,'sign-in-required');preview.accepted('prompt');assert.equal(wakes.length,1);
 preview.dispose();h.preview.dispose();
});


test('locally proven unsent adoption marks pending status before storage-triggered watchers can read',async()=>{
 const {PendingThreadError}=await import('../src/conversations/thread-stream');
 const h=fixture(false),issues:any[]=[],wakes:string[]=[];let callbacks!:ThreadStreamCallbacks;
 const preview=new DirectInlinePreview(h.record,async()=>{throw Error('No transport');},()=>{},(_id,_access,cb)=>{callbacks=cb;return {stop(){},refresh(_read,message){wakes.push(message!);}};},h.clock,issue=>issues.push(issue));
 preview.pendingSend('prompt');preview.tick(true);callbacks.reconnecting(new PendingThreadError('thread'));assert.equal(issues.length,0);
 callbacks.reconnecting(Error('Offline'));assert.equal(issues.at(-1)?.kind,'reconnecting');
 preview.pendingSend();preview.accepted('prompt');assert.deepEqual(wakes,['prompt']);assert.equal(issues.at(-1)?.kind,'reconnecting','acceptance keeps an actual offline error until data arrives');
 callbacks.item(h.snapshot());assert.equal(issues.at(-1),undefined);preview.dispose();h.preview.dispose();
});

test('a settled failed attempt ends exact-missing suppression without inventing acceptance',async()=>{
 const {PendingThreadError}=await import('../src/conversations/thread-stream');
 const h=fixture(false),issues:any[]=[];let callbacks!:ThreadStreamCallbacks;
 const preview=new DirectInlinePreview(h.record,async()=>{throw Error('No transport');},()=>{},(_id,_access,cb)=>{callbacks=cb;return {stop(){}};},h.clock,issue=>issues.push(issue));
 try{
  preview.pendingSend('prompt');preview.tick(true);callbacks.reconnecting(new PendingThreadError('thread'));assert.equal(issues.length,0);
  preview.pendingSend();callbacks.reconnecting(new PendingThreadError('thread'));
  assert.equal(issues.at(-1)?.kind,'reconnecting');
 }finally{preview.dispose();h.preview.dispose();}
});
