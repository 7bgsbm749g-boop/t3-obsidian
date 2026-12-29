import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachAllImportRuns,availableImportRun,importPreviewText,IMPORT_PREVIEW_TEXT_LIMIT,importRunPreview,importRuns,importBindingId,importFollowId} from '../src/conversations/run-import';
import {applyThreadItem,restoreInlineBindings,type InlineThreadState} from '../src/conversations/inline-thread';
import {normalizeV2Snapshot,normalizeV2StreamItem} from '../src/connection/orchestration-v2';
const old='2026-10-06T10:00:00Z',recent='2026-10-06T11:00:00Z';
function history():InlineThreadState{return applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[
  {id:'old',role:'user',text:'Old prompt',createdAt:old,turnId:null,streaming:false},
  {id:'old-answer',role:'assistant',text:'Old answer',createdAt:old,turnId:'old-turn',streaming:false},
  {id:'new',role:'user',text:'New prompt',createdAt:recent,turnId:null,streaming:false},
  {id:'new-answer',role:'assistant',text:'Live answer',createdAt:recent,turnId:'new-turn',streaming:true}],activities:[],latestTurn:{turnId:'new-turn',requestedAt:recent,state:'running'},session:{status:'running',activeTurnId:'new-turn'}}}}).state;}
test('system and provider notices never become import choices, even with completed run associations',()=>{
  const text='Background command completed (exit 1): /bin/bash -lc synthetic-command';
  const messages=[
    {id:'system',createdBy:'system',creationSource:'server'},
    {id:'provider',creationSource:'provider'},
    {id:'user',createdBy:'user',creationSource:'mobile'},
    {id:'agent',createdBy:'agent',creationSource:'mcp'},
    {id:'legacy'},
  ].map(message=>({...message,role:'user',runId:message.id,text,createdAt:recent,streaming:false}));
  const snapshot={snapshotSequence:1,projection:{thread:{id:'thread',projectId:'project'},messages,runs:messages.map((message,ordinal)=>({id:message.id,userMessageId:message.id,ordinal,status:'completed',requestedAt:recent,completedAt:recent})),turnItems:[]}};
  let state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(snapshot)}).state;
  assert.deepEqual(importRuns(state).map(run=>run.messageId),['legacy','agent','user']);
  for(const run of importRuns(state))assert.equal(run.status,'Completed');
  state=applyThreadItem(state,normalizeV2StreamItem({kind:'event',sequence:2,event:{type:'message.updated',payload:{...messages[0],id:'live-notice',runId:'user'}}})).state;
  assert.deepEqual(importRuns(state).map(run=>run.messageId),['legacy','agent','user']);
});
test('an excluded notice cannot take ownership of a real prompt in the same run',()=>{
  const state=history();state.messages.unshift({id:'notice',role:'user',createdBy:'system',creationSource:'provider',text:'Background command completed (exit 0)',createdAt:recent,turnId:'new-turn',streaming:false});
  assert.equal(importRuns(state).find(run=>run.messageId==='notice'),undefined);
  assert.equal(importRuns(state).find(run=>run.messageId==='new')!.status,'Running');
});
test('complete transcript exposes missing old associations while the exact active run is importable',()=>{
  const runs=importRuns(history());assert.equal(runs[0].messageId,'new');assert.equal(runs[0].status,'Running');assert.equal(runs[0].turn?.messageId,'new');assert.equal(runs[1].status,'Unavailable');assert.match(runs[1].unavailable!,/prompt-to-run/);
});
test('saved exact bindings recover a completed old response without adopting the newer run',()=>{
  const state=restoreInlineBindings(history(),{bindings:{old:{turnId:'old-turn',kind:'explicit'}},turns:{'old-turn':{turnId:'old-turn',messageId:'old',requestedAt:old,state:'completed'}}});
  const run=importRuns(state).find(run=>run.messageId==='old')!;assert.equal(run.status,'Completed');assert.equal(run.turn?.turnId,'old-turn');assert.equal(run.unavailable,undefined);
});
test('same-turn steering is not offered as a second imported response',()=>{
  const state=history();state.messages.push({id:'steer',role:'user',text:'Steering',createdAt:recent,turnId:'new-turn',streaming:false});
  assert.match(importRuns(state).find(run=>run.messageId==='steer')!.unavailable!,/first prompt/);
});
test('partial snapshots and unverifiable old completion states cannot create an import',()=>{
  const state=history();state.historyComplete=false;assert.ok(importRuns(state).every(run=>run.unavailable));
  state.historyComplete=true;state.bindings={old:{turnId:'old-turn',kind:'explicit'}};state.messages[1].streaming=true;
  assert.match(importRuns(state).find(run=>run.messageId==='old')!.unavailable!,/completion record/);
});
test('completed, failed, and interrupted latest runs keep their exact lifecycle',()=>{
  for(const [status,label] of [['completed','Completed'],['error','Failed'],['interrupted','Interrupted']] as const){
    const state=history();state.latestTurn!.state=status;state.session={status:'ready',activeTurnId:null};state.messages.at(-1)!.streaming=false;
    assert.equal(importRuns(state)[0].status,label);assert.equal(importRuns(state)[0].turn!.state,status);
  }
});
test('repeated imports use one identity; machines, source runs and destination notes stay independent',()=>{
  const source={environmentId:'machine',projectId:'project',threadId:'thread'};
  const first=importBindingId(source,'message','A.md');assert.equal(importBindingId(source,'message','A.md'),first);
  assert.notEqual(importBindingId({...source,environmentId:'other'},'message','A.md'),first);
  assert.notEqual(importBindingId(source,'other','A.md'),first);assert.notEqual(importBindingId(source,'message','B.md'),first);
  assert.notEqual(importFollowId(source,'A.md'),first);
});
test('the picker excludes all unavailable reasons and inconsistent availability flags',()=>{
 const good=importRuns(history())[0];assert.equal(availableImportRun(good),true);
 for(const reason of ['a future reason','']){
  assert.equal(availableImportRun({...good,unavailable:reason}),false);
 }
 assert.equal(availableImportRun({...good,status:'Unavailable'}),false);
 assert.equal(availableImportRun({...good,turn:undefined}),false);
});
test('previews select only this run’s final prose, excluding other runs and tool history',()=>{
 const state=history(),run=importRuns(state)[0];
 state.messages.push({id:'other',role:'assistant',text:'Unrelated reply',turnId:'elsewhere',streaming:false});
 state.activities.push({id:'tool',kind:'tool.completed',turnId:run.turnId!,summary:'Huge output'});
 const preview=importRunPreview(state,run,'machine','thread');assert.equal(preview.body,'Live answer');assert.deepEqual(preview.html,[]);
});
test('huge final prose is bounded only in its preview, with a paragraph boundary when possible',()=>{
 const state=history(),body=('A paragraph of final prose.\n\n').repeat(100_000);state.messages.at(-1)!.text=body;
 const preview=importRunPreview(state,importRuns(state)[0],'machine','thread');
 assert.ok(preview.body.length<=IMPORT_PREVIEW_TEXT_LIMIT);assert.ok(body.startsWith(preview.body));assert.equal(state.messages.at(-1)!.text,body);
 assert.equal(importPreviewText('short'),'short');assert.equal(importPreviewText('x'.repeat(1_000_000)).length,IMPORT_PREVIEW_TEXT_LIMIT);
});

test('all runs is a finite oldest-first snapshot and follows only after the last run',async()=>{
 const state=restoreInlineBindings(history(),{bindings:{old:{turnId:'old-turn',kind:'explicit'}},turns:{'old-turn':{turnId:'old-turn',messageId:'old',requestedAt:old,state:'completed'}}});
 const runs=importRuns(state),calls:Array<[string,boolean]>=[];
 const result=await attachAllImportRuns(runs,true,async(run,follow)=>{calls.push([run.messageId,follow]);return {duplicate:false,following:follow,saveState:run.status==='Running'?'streaming':'saved'};});
 assert.deepEqual(calls,[['old',false],['new',true]]);assert.equal(result.saveState,'streaming');assert.equal(result.following,true);
 calls.length=0;await attachAllImportRuns(runs,false,async(run,follow)=>{calls.push([run.messageId,follow]);return {duplicate:true,following:follow,saveState:'saved'};});assert.deepEqual(calls,[['old',false],['new',false]]);
 let attempts=0;
 await assert.rejects(attachAllImportRuns(runs,true,async()=>{attempts++;return {duplicate:false,following:false,saveState:'pending',pendingReason:'note-unavailable'};}),/1 of 2 runs processed.*not saved yet/);assert.equal(attempts,1);
 await assert.rejects(attachAllImportRuns(runs,false,async()=>{throw Error('Disconnected');}),/0 of 2.*Disconnected.*without duplicates/);
 await assert.rejects(attachAllImportRuns([],false,async()=>{throw Error('Must not attach');}),/No available runs/);

 // Two consecutive slow (>5s) verification waits stop the batch; an isolated slow wait continues.
 const threeState=restoreInlineBindings(history(),{
   bindings:{old:{turnId:'old-turn',kind:'explicit'}},
   turns:{'old-turn':{turnId:'old-turn',messageId:'old',requestedAt:old,state:'completed'},'mid-turn':{turnId:'mid-turn',messageId:'mid',requestedAt:old,state:'completed'}},
 });
 threeState.messages.splice(2,0,{id:'mid',role:'user',text:'Mid prompt',createdAt:old,turnId:'mid-turn',streaming:false},{id:'mid-answer',role:'assistant',text:'Mid answer',createdAt:old,turnId:'mid-turn',streaming:false});
 const threeRuns=importRuns(threeState);
 let clock=0;
 const isolated=await attachAllImportRuns(threeRuns,true,async(run,follow)=>{
   if(run.messageId==='mid'){clock+=6_000;return {duplicate:false,following:false,saveState:'pending',pendingReason:'verification'};}
   clock+=50;return {duplicate:false,following:follow,saveState:'saved'};
 },()=>clock);
 assert.deepEqual(isolated,{duplicate:false,following:true,saveState:'streaming'});
 clock=0;let slowCalls=0;
 await assert.rejects(attachAllImportRuns(threeRuns,true,async()=>{
   slowCalls++;clock+=6_000;return {duplicate:false,following:false,saveState:'pending',pendingReason:'verification'};
 },()=>clock),/2 of 3 runs processed.*Waiting to verify/);
 assert.equal(slowCalls,2);
});

test('importRuns groups linked delegated runs once for All runs without dropping self-referencing runs',async()=>{
 const t1='2026-10-06T10:00:00Z',t2='2026-10-06T10:01:00Z',t3='2026-10-06T10:02:00Z';
 const snapshot={snapshotSequence:5,projection:{
   thread:{id:'thread',projectId:'project'},
   runs:[
     {id:'self-run',ordinal:1,userMessageId:'self-msg',status:'completed',requestedAt:t1,completedAt:t1},
     {id:'parent-run',ordinal:2,userMessageId:'parent-msg',status:'completed',requestedAt:t2,completedAt:t2,delegatedCompletion:{disposition:'open',delivery:{messageId:'child-msg',generation:1,taskIds:['sub-1']}}},
     {id:'child-run',ordinal:3,userMessageId:'child-msg',status:'completed',requestedAt:t3,completedAt:t3},
   ],
   messages:[
     {id:'self-msg',role:'user',runId:'self-run',text:'Self prompt',createdAt:t1,streaming:false,createdBy:'agent',creationSource:'mcp',delegatedCompletion:{parentRunId:'self-run',generation:1,taskIds:['sub-0']}},
     {id:'self-ans',role:'assistant',runId:'self-run',text:'Self answer',createdAt:t1,streaming:false},
     {id:'parent-msg',role:'user',runId:'parent-run',text:'Parent prompt',createdAt:t2,streaming:false,createdBy:'user',creationSource:'web'},
     {id:'parent-ans',role:'assistant',runId:'parent-run',text:'Parent answer',createdAt:t2,streaming:false},
     {id:'child-msg',role:'user',runId:'child-run',text:'Delivery prompt',createdAt:t3,streaming:false,createdBy:'agent',creationSource:'mcp',delegatedCompletion:{parentRunId:'parent-run',generation:1,taskIds:['sub-1']}},
     {id:'child-ans',role:'assistant',runId:'child-run',text:'Delivery answer',createdAt:t3,streaming:false},
   ],
   turnItems:[],
 }};
 const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(snapshot)}).state;
 const runs=importRuns(state);
 assert.deepEqual(runs.map(run=>run.turnId),['child-run','parent-run','self-run'],'full catalog retains every run');
 const attached:string[]=[];let followAfterSeen:string|undefined,followStarted=false;
 await attachAllImportRuns(runs,true,async(run,follow,followAfter,followOnly)=>{if(!followOnly)attached.push(run.turnId!);if(follow){followStarted=true;followAfterSeen=followAfter;}return {duplicate:false,following:follow,saveState:'saved'};});
 assert.deepEqual(attached,['self-run','parent-run'],'self-referencing run stays imported while linked delivery is deduplicated');
 assert.equal(followStarted,true);
 assert.equal(followAfterSeen,'child-msg','follow boundary stays at newest available run');
});

test('indexed establishBindings and importRuns handle large multi-run threads with explicit, timestamp, duplicate, and delegated runs',()=>{
 const count=200;
 const atSec=(s:number)=>new Date(Date.UTC(2026,9,6,10,0,s)).toISOString();
 // Mix explicit v2 runs, timestamp-matched runs (turnId: null), an ambiguous duplicate timestamp pair, and a delegated parent->child pair.
 const turns:Record<string,any>={};
 const messages:any[]=[];
 for(let i=1;i<=count;i++){
  const t=atSec(i*10),tAns=atSec(i*10+5),turnId=`run-${i}`,msgId=`prompt-${i}`;
  const isTimestampOnly=i>=50&&i<100;
  const isDelegatedParent=i===150,isDelegatedChild=i===151;
  turns[turnId]={
   turnId,ordinal:i,state:'completed',requestedAt:t,completedAt:tAns,
   ...(isTimestampOnly?{}:{messageId:msgId}),
   ...(isDelegatedParent?{delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-151',generation:1,taskIds:['sub-1']}}}:{}),
  };
  messages.push(
   {id:msgId,role:'user',turnId:isTimestampOnly?null:turnId,text:`Prompt ${i}`,createdAt:t,streaming:false,...(isDelegatedChild?{createdBy:'agent',creationSource:'mcp',delegatedCompletion:{parentRunId:'run-150',generation:1,taskIds:['sub-1']}}:{})},
   {id:`ans-${i}`,role:'assistant',turnId,text:`Answer ${i}`,createdAt:tAns,streaming:false},
  );
 }
 // Add two user messages sharing one timestamp with an unbound turn: must remain ambiguous/unavailable.
 const dupAt=atSec(9999);
 turns['dup-turn']={turnId:'dup-turn',ordinal:count+1,state:'completed',requestedAt:dupAt,completedAt:atSec(10005)};
 messages.push(
  {id:'dup-a',role:'user',turnId:null,text:'Dup A',createdAt:dupAt,streaming:false},
  {id:'dup-b',role:'user',turnId:null,text:'Dup B',createdAt:dupAt,streaming:false},
 );
 const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{snapshotSequence:10,thread:{messages,activities:[],turns,latestTurn:turns['run-200'],session:{status:'ready',activeTurnId:null}}}}).state;
 assert.equal(state.bindings?.['prompt-75']?.turnId,'run-75','timestamp-inferred binding must resolve uniquely');
 assert.equal(state.bindings?.['prompt-75']?.kind,'timestamp');
 assert.equal(state.bindings?.['dup-a'],undefined,'duplicate user timestamps must remain unbound');
 assert.equal(state.bindings?.['dup-b'],undefined);
 const runs=importRuns(state);
 assert.equal(runs.length,count+2);
 assert.equal(runs.filter(availableImportRun).length,count);
 assert.equal(runs.find(r=>r.messageId==='prompt-75')?.turnId,'run-75');
 assert.equal(runs.find(r=>r.messageId==='prompt-75')?.status,'Completed');
 assert.match(runs.find(r=>r.messageId==='dup-a')?.unavailable??'',/prompt-to-run/);
 // Verify delegated pair 150 -> 151 deduplicates during attachAllImportRuns.
 const attached:string[]=[];
 return attachAllImportRuns(runs,false,async run=>{attached.push(run.turnId!);return {duplicate:false,following:false,saveState:'saved'};}).then(()=>{
  assert.equal(attached.length,count-1,'delegated child run-151 must be covered by parent run-150');
  assert.ok(attached.includes('run-150')&&!attached.includes('run-151'));
 });
});
