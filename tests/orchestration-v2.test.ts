import {expectSnapshot,expectRecord} from './wire-fixture';
import {readThreadSnapshot} from '../src/connection/wire-types';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {restoreCompactSnapshot,normalizeV2Snapshot as normalizeUnknownSnapshot,normalizeV2StreamItem,v2Command} from '../src/connection/orchestration-v2';
const normalizeV2Snapshot=(value:unknown)=>readThreadSnapshot(normalizeUnknownSnapshot(value));
import {applyThreadItem,restoreInlineBindings,inlineBindingCheckpoint,turnForMessage,turnPhase} from '../src/conversations/inline-thread';
import {pendingQuestions} from '../src/interaction/questions';
import {pendingApprovals} from '../src/interaction/approvals';
import {t3Api,prefetchTurnItems} from '../src/connection/t3-api';
import {T3UnaryRpcOwner} from '../src/connection/t3-rpc';
import {environmentApi} from '../src/connection/direct';
import {settingsSocket} from './rpc-fixture';
import {incomingLabel} from '../src/conversations/inline-steering';

const at='2026-10-09T12:00:00.000Z';
const run={id:'app-run',ordinal:1,userMessageId:'prompt',status:'running',requestedAt:at,completedAt:null};
const message={id:'prompt',role:'user',runId:run.id,text:'Hello',streaming:false,createdAt:at};
function snapshot(overrides:any={}){return {snapshotSequence:10,hasMoreHistory:false,projection:{thread:{id:'thread',projectId:'project',title:'Test',runtimeMode:'approval-required'},messages:[message],runs:[run],turnItems:[],runtimeRequests:[],...overrides}};}
const initial=()=>applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(snapshot())}).state;
const event=(state:any,sequence:number,type:string,payload:any)=>applyThreadItem(state,normalizeV2StreamItem({kind:'event',sequence,event:{type,payload}})).state;

test('a run keeps whether it still waits for its worktree, and whether it was cancelled before its start',()=>{
 const turn=(value:object)=>{const {awaitsWorktree,skipped}=normalizeV2Snapshot(snapshot({runs:[{...run,...value}]})).thread.turns![run.id];return [awaitsWorktree,skipped];},workspacePreparation={type:'worktree'};
 for(const status of ['preparing','failed','interrupted'])assert.deepEqual(turn({status,workspacePreparation}),[true,undefined],status);
 assert.deepEqual(turn({status:'failed',workspacePreparation,startedAt:at}),[false,undefined]);assert.deepEqual(turn({status:'failed'}),[undefined,undefined]);
 assert.deepEqual(turn({status:'cancelled',workspacePreparation}),[false,true]);assert.deepEqual(turn({status:'cancelled',startedAt:at}),[undefined,undefined]);
});

test('normal compact reads restore local reasoning, tools, controls and final identity without inherited duplicates',async()=>{
 const assistant={id:'item-answer',type:'assistant_message',messageId:'answer',threadId:'thread',runId:run.id,text:'Reply',streaming:false,status:'completed',updatedAt:at};
 const reasoning={id:'reason',type:'reasoning',runId:run.id,text:'Thinking',streaming:false,updatedAt:at};
 const tool={id:'tool',type:'command_execution',runId:run.id,input:'pwd',output:'/vault',status:'completed',updatedAt:at};
 const control={id:'control',type:'user_input_request',runId:run.id,requestId:'question',questions:[],status:'running',updatedAt:at};
 const local=[assistant,reasoning,tool,control],wire={...snapshot({messages:[message,{id:'answer',role:'assistant',runId:run.id,text:'Reply',streaming:false}],turnItems:[],visibleTurnItems:[...local.map(item=>({visibility:'local',sourceThreadId:'thread',item})),{visibility:'inherited',sourceThreadId:'parent',item:{...tool,id:'inherited'}}],runtimeRequests:[{id:'question',status:'pending',kind:'user_input',responseCapability:{type:'message'}}]}),turnItemsOmitLocalVisible:true};
 const restored=restoreCompactSnapshot(wire);assert.deepEqual(restored.projection.turnItems,local);assert.equal(wire.projection.turnItems.length,0);assert.equal(restored.projection.turnItems[0],assistant);
 const paths:string[]=[],api=t3Api(async path=>{paths.push(path);return wire;},'https://fixture');const normalized=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));
 assert.deepEqual(paths,['/api/orchestration/threads/thread/bounded?compactTurnItems=1']);assert.equal(normalized.thread.messages.find((m:any)=>m.id==='answer')?.itemId,'item-answer');assert.ok(normalized.thread.messages.some((m:any)=>m.role==='reasoning'&&m.text==='Thinking'));assert.equal(normalized.thread.activities.filter((a:any)=>a.kind==='tool.completed').length,1);assert.equal(normalized.thread.hasPendingUserInput,true);
});
test('assistant item events carry their exact item identity without duplicating message text',()=>{
 let current=event(initial(),11,'message.updated',{id:'answer',role:'assistant',runId:run.id,text:'Reply',streaming:false,createdAt:at,updatedAt:at});
 current=event(current,12,'turn-item.updated',{id:'opaque-item',type:'assistant_message',messageId:'answer',runId:run.id,text:'Reply',streaming:false,status:'completed',updatedAt:at});
 assert.equal(current.messages.filter((m:any)=>m.role==='assistant').length,1);assert.equal(current.messages.at(-1)!.text,'Reply');assert.equal(current.messages.at(-1)!.itemId,'opaque-item');
});
test('final-item adapter uses the existing authenticated unary RPC',async()=>{
 const calls:any[]=[],raw:string[]=[],Socket=settingsSocket(undefined,undefined,(tag,payload)=>{calls.push({tag,payload});return {item:{id:'opaque-item',text:'Reply'}};});
 const api=t3Api(async path=>{raw.push(path);assert.equal(path,'/api/auth/websocket-ticket');return {ticket:'ticket'};},'https://fixture',url=>new Socket(url) as any);
 assert.equal((expectRecord(await api('/api/orchestration/turn-item',{threadId:'thread',itemId:'opaque-item'}))).text,'Reply');assert.deepEqual(calls,[{tag:'orchestration.getTurnItem',payload:{threadId:'thread',itemId:'opaque-item'}}]);assert.equal(raw.length,1);
});

test('HTML attachment URLs use the existing authenticated asset RPC',async()=>{
 const calls:any[]=[],Socket=settingsSocket(undefined,undefined,(tag,payload)=>{calls.push({tag,payload});return {relativeUrl:'/api/assets/page',expiresAt:123};});
 const api=t3Api(async path=>{assert.equal(path,'/api/auth/websocket-ticket');return {ticket:'ticket'};},'https://fixture',url=>new Socket(url) as any);
 const payload={resource:{_tag:'attachment',attachmentId:'page-html',mimeType:'text/html',disposition:'inline'}};
 assert.deepEqual(await api('/api/assets/create-url',payload),{relativeUrl:'/api/assets/page',expiresAt:123});assert.deepEqual(calls,[{tag:'assets.createUrl',payload}]);
});

test('native v2 sender identity survives snapshots and live absolute message replacements',()=>{
 const senderThreadId='2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa';
 const input={...message,createdBy:'agent',senderThreadId,senderThreadTitle:'Orchestrator v2 upgrade'};
 let state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(snapshot({messages:[input]}))}).state;
 state=event(state,11,'message.updated',{...input,senderThreadTitle:undefined,text:'Changed'});
 assert.equal(state.messages[0].senderThreadId,senderThreadId);
 assert.equal(incomingLabel(state.messages[0]),'Agent · Orchestrator v2 upgrade');
 const unknown=event(initial(),11,'message.updated',{...input,senderThreadTitle:undefined}).messages[0];
 assert.equal(incomingLabel(unknown),'Agent · 2c9cb7b6');
 assert.equal(incomingLabel({...unknown,createdBy:'user'}),'User');
 assert.equal(incomingLabel({...unknown,senderThreadId:'invalid'}),'Agent');
});

test('sender titles use only exact same-environment shell IDs and survive paged history',async()=>{
 const senderThreadId='2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa',calls:string[]=[];
 const older={id:'older',type:'user_message',messageId:'older-input',text:'Coordination',runId:run.id,createdBy:'agent',senderThreadId,startedAt:at,ordinal:1};
 const api=t3Api(async path=>{calls.push(path);if(path.endsWith('/bounded?compactTurnItems=1'))return {...snapshot(),hasMoreHistory:true,historyCursor:'older'};if(path.includes('/history?'))return {items:[{sourceThreadId:'thread',item:older}],hasMoreHistory:false};if(path==='/api/orchestration/shell')return {threads:[{id:'wrong-id',title:'Wrong source'}],archivedThreads:[{id:senderThreadId,title:'Source thread'}]};throw Error('Unexpected source body read');},'https://t3.example');
 const result=expectSnapshot(await api('/api/orchestration/threads/thread'));
 assert.equal(incomingLabel(result.thread.messages.find((m:any)=>m.id==='older-input')!),'Agent · Source thread');
 expectSnapshot(await api('/api/orchestration/threads/thread'));assert.equal(calls.filter(path=>path==='/api/orchestration/shell').length,1);
});

test('sender titles come from exact rows when the machine can leave threads out of its list',async()=>{
 const senderThreadId='2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa',calls:string[]=[],families:string[]=[];
 const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{assert.equal(tag,'orchestration.getThreadFamily');families.push(payload.threadId);return {threads:[{id:'parent',title:'Wrong source'},{id:senderThreadId,title:'Source thread'}]};});
 const api=t3Api(async path=>{calls.push(path);if(path==='/api/auth/websocket-ticket')return {ticket:'synthetic'};return snapshot({messages:[{...message,createdBy:'agent',senderThreadId}]});},'https://t3.example',url=>new Socket(url) as any,Infinity,undefined,true);
 try{
  for(let index=0;index<2;index++)assert.equal(incomingLabel(expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=1')).thread.messages[0]),'Agent · Source thread');
  assert.deepEqual(families,[senderThreadId]);assert.ok(!calls.some(path=>path.startsWith('/api/orchestration/shell')));
 }finally{api.disposeUnaryRpc!();}
});

test('an archived or refused sender costs few reads and leaves the other titles current',async context=>{
 context.mock.timers.enable({apis:['Date'],now:1_000_000});
 const [archived,refused,active]=[1,2,3].map(n=>`2c9cb7b6-a4c9-5746-b9b7-bc463c5024f${n}`),families:string[]=[];let title='First title',refuse=false;
 const Socket=settingsSocket(undefined,undefined,(_tag,{threadId})=>{families.push(threadId);if(threadId===refused&&refuse)throw Object.assign(Error('refused'),{kind:'OrchestrationV2GetShellSnapshotError'});return {threads:threadId===archived?[]:[{id:threadId,title}]};});
 const api=t3Api(async path=>path==='/api/auth/websocket-ticket'?{ticket:'synthetic'}:snapshot({messages:[archived,refused,active].map((senderThreadId,index)=>({...message,id:'m'+index,createdBy:'agent',senderThreadId}))}),'https://t3.example',url=>new Socket(url) as any,Infinity,undefined,true);
 const labels=async()=>{families.length=0;return expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=1')).thread.messages.map((item:any)=>item.senderThreadTitle);};
 try{
  assert.deepEqual(await labels(),[undefined,'First title','First title']);assert.deepEqual([...families].sort(),[archived,refused,active]);
  title='Renamed';refuse=true;context.mock.timers.tick(30_000);
  assert.deepEqual(await labels(),[undefined,'First title','Renamed']);assert.deepEqual([...families].sort(),[refused,active],'An archived sender is not read again at each interval');
  refuse=false;context.mock.timers.tick(270_000);assert.deepEqual(await labels(),[undefined,'Renamed','Renamed']);assert.deepEqual([...families].sort(),[archived,refused,active]);
 }finally{api.disposeUnaryRpc!();}
});
test('unavailable or deleted sender metadata preserves canonical input and uses a source ID label',async()=>{
 const senderThreadId='2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa';
 for(const unavailable of [true,false]){
  const api=t3Api(async path=>{if(path==='/api/orchestration/shell'){if(unavailable)throw Error('offline');return {threads:[]};}return snapshot({messages:[{...message,createdBy:'agent',senderThreadId}]});},'https://t3.example');
  const result=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=1'));
  assert.equal(result.thread.messages[0].text,'Hello');assert.equal(result.snapshotSequence,10);
  assert.equal(incomingLabel(result.thread.messages[0]),'Agent · 2c9cb7b6');
 }
});

test('v2 flat snapshots and absolute message updates bind app runs and preserve the event cursor',()=>{
  let state=initial();assert.equal(turnForMessage(state,'prompt'),run.id);
  const reply={id:'reply',role:'assistant',runId:run.id,text:'Hel',streaming:true,createdAt:at};
  state=event(state,11,'message.updated',reply);
  state=event(state,12,'message.updated',{...reply,text:'Hello'});
  state=event(state,12,'message.updated',{...reply,text:'duplicate'});
  assert.equal(state.messages.at(-1)?.text,'Hello');
  state=event(state,13,'provider-turn.updated',{id:'native-turn',status:'completed'});
  state=event(state,14,'node.updated',{id:'child',status:'completed'});
  assert.equal(turnPhase(state,run.id),'running','Native and child completion cannot settle the app run');
  state=event(state,15,'run.updated',{...run,status:'completed',completedAt:at});
  state=event(state,16,'message.updated',{...reply,text:'Final answer',streaming:false});
  assert.equal(turnPhase(state,run.id),'complete');assert.equal(state.latestTurn?.assistantMessageId,'reply');
  state=applyThreadItem(state,normalizeV2StreamItem({kind:'unknown-event',sequence:20})).state;
  assert.equal(state.sequence,20);assert.equal(state.messages.at(-1)?.text,'Final answer');
});

test('queued runs do not replace the active run; canonical failure and cancellation stay terminal',()=>{
  let state=initial();state=event(state,11,'run.created',{...run,id:'queued',ordinal:2,status:'queued',userMessageId:'later'});
  assert.equal(state.latestTurn?.turnId,run.id);assert.equal(state.session?.activeTurnId,run.id);
  state=event(state,12,'run.updated',{...run,id:'queued',ordinal:2,status:'cancelled',userMessageId:'later'});
  assert.equal(state.session?.activeTurnId,run.id,'Cancelling a queued message cannot stop the running response');
  state=event(state,13,'run.updated',{...run,status:'failed',completedAt:at});assert.equal(turnPhase(state,run.id),'error');
  assert.equal(turnPhase(state,'queued'),'interrupted');
  state=event(state,14,'thread.metadata-updated',{title:'Canonical new title'});assert.equal(state.title,'Canonical new title');
});

test('questions and approvals require runtime capabilities and never reopen after resolution',()=>{
  for(const type of ['user_input_request','approval_request']){
    const item={id:'control',runId:run.id,ordinal:2,type,status:'waiting',requestId:'request',startedAt:at,updatedAt:at,questions:[{id:'q',header:'Choice',question:'Choose',options:[]}],prompt:'Run test',requestKind:'command'};
    const request={id:'request',kind:type==='user_input_request'?'user_input':'command',status:'pending',responseCapability:{type:'live'},createdAt:at};
    for(const requestFirst of [false,true]){
      let state=initial();
      state=event(state,11,requestFirst?'runtime-request.updated':'turn-item.updated',requestFirst?request:item);
      assert.equal(state.activities.length,0,'Half a control record cannot offer a response');
      state=event(state,12,requestFirst?'turn-item.updated':'runtime-request.updated',requestFirst?item:request);
      const pending=type==='user_input_request'?pendingQuestions(state.activities):pendingApprovals(state.activities);
      assert.equal(pending.length,1);
      state=event(state,13,'runtime-request.updated',{...request,status:'resolved',resolvedAt:at,answers:{q:['answer']}});
      state=event(state,14,'turn-item.updated',item);
      assert.equal((type==='user_input_request'?pendingQuestions(state.activities):pendingApprovals(state.activities)).length,0);
    }
    const unavailable=normalizeV2Snapshot(snapshot({turnItems:[item],runtimeRequests:[{...request,responseCapability:{type:'not_resumable',reason:'Imported'}}]}));
    assert.equal(unavailable.thread.hasPendingApprovals,false);assert.equal(unavailable.thread.hasPendingUserInput,false);
  }
});

test('v1 saved cursors cannot suppress a v2 snapshot or revive a migrated provider run',()=>{
  const saved:any={sequence:999999,bindings:{prompt:{turnId:'old-provider',kind:'start'}},turns:{'old-provider':{turnId:'old-provider',messageId:'prompt',requestedAt:at,state:'running'}}};
  const wire=snapshot({thread:{id:'thread',projectId:'project',historyOrigin:'v1_import'},messages:[{...message,runId:null}],runs:[]});
  const current=applyThreadItem({...saved,messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(wire)}).state;
  const recovered=restoreInlineBindings(current,saved);
  assert.equal(recovered.sequence,10);assert.equal(turnPhase(recovered,'old-provider'),'interrupted');assert.equal(recovered.session?.status,'ready');
  const checkpoint=inlineBindingCheckpoint(recovered);assert.equal(checkpoint.protocolVersion,2);
  const newer=restoreInlineBindings(initial(),{...checkpoint,sequence:100});assert.equal(newer.sequence,100,'Same-protocol cursor protection remains intact');
});

test('v1 completed responses retain their exact saved final message and completion after migration',()=>{
  const saved:any={sequence:999999,bindings:{prompt:{turnId:'old-provider',kind:'explicit'}},turns:{'old-provider':{turnId:'old-provider',messageId:'prompt',assistantMessageId:'old-answer',requestedAt:at,state:'completed'}}};
  const wire=snapshot({thread:{id:'thread',projectId:'project',historyOrigin:'v1_import'},messages:[{...message,runId:null},{...message,id:'old-answer',runId:null,role:'assistant',text:'Saved final answer'}],runs:[]});
  const current=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:normalizeV2Snapshot(wire)}).state;
  const recovered=restoreInlineBindings(current,saved);
  assert.equal(turnPhase(recovered,'old-provider'),'complete');assert.equal(recovered.messages.find(m=>m.id==='old-answer')?.turnId,'old-provider');
  const refreshed=applyThreadItem(recovered,{kind:'snapshot',snapshot:normalizeV2Snapshot({...wire,snapshotSequence:11})}).state;
  assert.equal(turnPhase(refreshed,'old-provider'),'complete');assert.equal(refreshed.messages.at(-1)?.text,'Saved final answer');
});

test('v2 mutations use RPC, server delivery policy, runtime IDs, and the separate project API',async()=>{
  const calls:any[]=[],wire:any[]=[];
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{wire.push({tag,payload});return {sequence:42};});
  const api=t3Api(async(path,payload)=>{calls.push({path,payload});return {ticket:'ticket'};},'https://t3.example',url=>new Socket(url) as any);
  await api('/api/orchestration/dispatch',{type:'thread.turn.start',commandId:'command',threadId:'thread',createdAt:at,runtimeMode:'full-access',interactionMode:'default',message:{messageId:'prompt',text:'Hello',attachments:[]}});
  assert.equal(wire[0].tag,'orchestration.dispatchCommand');
  assert.deepEqual(wire[0].payload,{type:'message.dispatch',commandId:'command',threadId:'thread',messageId:'prompt',text:'Hello',attachments:[],createdBy:'user',creationSource:'web',deliveryIntent:'auto',dispatchMode:{type:'start_immediately'}});
  await api('/api/orchestration/dispatch',{type:'thread.turn.interrupt',commandId:'stop',threadId:'thread',turnId:run.id,createdAt:at});
  assert.deepEqual(wire[1].payload,{type:'run.interrupt',commandId:'stop',threadId:'thread',runId:run.id,holdQueue:true});
  await api('/api/orchestration/dispatch',{type:'thread.user-input.respond',commandId:'answer',threadId:'thread',requestId:'request',answers:{q:['A']},createdAt:at});
  assert.equal(wire[2].payload.type,'runtime-request.respond');
  await api('/api/orchestration/dispatch',{type:'project.meta.update',commandId:'rename',projectId:'project',title:'New',createdAt:at});
  assert.equal(calls.at(-1).path,'/api/projects/mutate');assert.equal(calls.at(-1).payload.type,'project.update');
  assert.ok(calls.every(c=>c.path!=='/api/orchestration/dispatch'));
  assert.deepEqual(v2Command({type:'thread.create',createdAt:at}),{type:'thread.create',createdBy:'user',creationSource:'web'});
});

test('v2 attachment uploads remap context asset IDs and retain the saved request for an identical retry',async()=>{
  const wire:any[]=[],Socket=settingsSocket(undefined,undefined,(_tag,payload)=>{wire.push(payload);return {};});
  const api=t3Api(async()=>({ticket:'ticket'}),'https://t3.example',url=>new Socket(url) as any);
  const command={type:'thread.turn.start',commandId:'command',threadId:'thread',message:{messageId:'prompt',text:'[image](t3-context://context)',attachments:[{type:'image',id:'local-image',name:'a.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='}],context:{version:1,records:[{contextId:'context',attachmentId:'local-image'}]}}};
  const before=structuredClone(command);await api('/api/orchestration/dispatch',command);await api('/api/orchestration/dispatch',command);
  assert.deepEqual(command,before);assert.deepEqual(wire[0],wire[1]);
  assert.equal(wire[0].context.records[0].attachmentId,wire[0].attachments[0].id);assert.equal(wire[0].context.records[0].contextId,'context');
  assert.ok(!('dataUrl' in wire[0].attachments[0]));
});

test('automatic-title launch uploads images and remaps references without changing its durable first message',async()=>{
 const calls:any[]=[],Socket=settingsSocket(undefined,undefined,(tag,payload)=>{calls.push({tag,payload});return {threadId:payload.threadId};});
 const api=t3Api(async path=>{assert.equal(path,'/api/auth/websocket-ticket');return {ticket:'ticket'};},'https://t3.example',url=>new Socket(url) as any);
 const launch={commandId:'create',threadId:'thread',projectId:'project',title:'New thread',generateTitle:true,workspaceStrategy:{type:'root'},initialMessage:{messageId:'prompt',text:'Plan [image](t3-context://image)',attachments:[{type:'image',id:'local',name:'garden.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='}],context:{version:1,records:[{contextId:'image',attachmentId:'local'}]}}};
 const before=structuredClone(launch);
 for(let i=0;i<2;i++)assert.equal((expectRecord(await api('/api/orchestration/launch',launch))).threadId,'thread');
 assert.deepEqual(launch,before);assert.equal(calls.length,2);assert.equal(calls[0].tag,'orchestration.launchThread');
 assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].payload.initialMessage.messageId,'prompt');
 assert.equal(calls[0].payload.initialMessage.context.records[0].attachmentId,'stored-prompt-0');
 assert.equal(calls[0].payload.initialMessage.attachments[0].id,'stored-prompt-0');
 assert.equal(calls[0].payload.initialMessage.attachments[0].dataUrl,undefined);
});

test('full recovery follows opaque history cursors without advancing past concurrent live events',async()=>{
  const paths:string[]=[],older={id:'old-item',type:'user_message',messageId:'old-prompt',runId:'old-run',text:'Older',ordinal:0,startedAt:at};
  const api=t3Api(async path=>{paths.push(path);return path.endsWith('/bounded?compactTurnItems=1')?{...snapshot(),hasMoreHistory:true,historyCursor:'opaque / cursor'}:{snapshotSequence:50,items:[{sourceThreadId:'thread',item:older}],nextCursor:null,hasMoreHistory:false};},'https://t3.example');
  const bounded=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));assert.equal(bounded.page.hasMore,true);assert.equal(paths.length,1);
  const full=expectSnapshot(await api('/api/orchestration/threads/thread'));assert.equal(full.page.hasMore,false);assert.equal(full.snapshotSequence,10);
  assert.equal(full.thread.messages[0].id,'old-prompt');assert.ok(paths.at(-1)?.endsWith('cursor=opaque%20%2F%20cursor'));
});

test('canonical recovery completes more than one hundred healthy pages and rejects a repeated cursor',async()=>{
 let pages=0;const api=t3Api(async path=>path.includes('/bounded?')?{...snapshot(),hasMoreHistory:true,historyCursor:'page-0'}:{snapshotSequence:10,items:[],hasMoreHistory:++pages<101,nextCursor:pages<101?'page-'+pages:null},'https://fixture');
 const result=expectSnapshot(await api('/api/orchestration/threads/thread?importRuns=true'));assert.equal(pages,101);assert.equal(result.page.hasMore,false);
 let reads=0;const broken=t3Api(async path=>{reads++;return path.includes('/bounded?')?{...snapshot(),hasMoreHistory:true,historyCursor:'same'}:{snapshotSequence:10,items:[],hasMoreHistory:true,nextCursor:'same'};},'https://fixture');
 await assert.rejects(broken('/api/orchestration/threads/thread?importRuns=true'),/repeated history cursor/);assert.equal(reads,2);
});

test('deduplicated message bodies restore exactly and cannot be replaced by an absent source',()=>{
 const text='Complete canonical answer 🧠',item={id:'deduped-answer',type:'assistant_message',messageId:message.id,runId:run.id,text:'',textOmitted:true,ordinal:2,status:'completed'};
 const raw=snapshot({messages:[{...message,text}],turnItems:[item]});
 const restored=restoreCompactSnapshot(raw);assert.equal(restored.projection.turnItems?.[0].text,text);assert.equal((restored.projection.turnItems?.[0] as unknown as Record<string,unknown>).textOmitted,undefined);
 assert.equal(item.text,'','the received object is not overwritten');
 assert.throws(()=>restoreCompactSnapshot(snapshot({messages:[],turnItems:[item]})),/without its source record/);
});

test('import metadata uses regular bounded reads and never requests the full projection',async()=>{
 const calls:string[]=[],runs=Array.from({length:19},(_,n)=>({...run,id:'run-'+n,ordinal:n+1,userMessageId:'input-'+n,status:'completed',completedAt:at}));
 const messages=runs.map(r=>({...message,id:r.userMessageId,runId:r.id,text:'Prompt '+r.ordinal}));
 const api=t3Api(async path=>{calls.push(path);assert.equal(path,'/api/orchestration/threads/thread/bounded?compactTurnItems=1&deferWork=1&dedupeBodies=1');return snapshot({runs,messages,turnItems:[{id:'huge-tool',type:'command_execution',outputOmitted:true}]});},'https://t3.example',()=>{throw Error('Import metadata must not hydrate tool output');});
 const result=expectSnapshot(await api('/api/orchestration/threads/thread?importRuns=true'));
 assert.equal(Object.keys(result.thread.turns).length,19);assert.equal(result.page.hasMore,false);assert.equal(result.thread.activities.length,0);
 const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:result}).state;
 for(const r of runs)assert.equal(turnForMessage(state,r.userMessageId),r.id);
 assert.deepEqual(calls,['/api/orchestration/threads/thread/bounded?compactTurnItems=1&deferWork=1&dedupeBodies=1']);
});

test('selected imports reconstruct compact display items and hydrate only the exact run',async()=>{
 const calls:any[]=[],selected={id:'selected-tool',type:'command_execution',runId:run.id,ordinal:2,status:'completed',outputOmitted:true,updatedAt:at},unrelated={...selected,id:'unrelated-tool',runId:'other-run'};
 const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{calls.push({tag,payload});assert.equal(payload.itemId,selected.id);return {item:{...selected,output:'SELECTED OUTPUT',outputOmitted:false}};});
 const api=t3Api(async path=>{if(path.endsWith('/bounded?compactTurnItems=1'))return snapshot({turnItems:undefined,visibleTurnItems:[{sourceThreadId:'thread',item:selected},{sourceThreadId:'thread',item:unrelated}]});if(path.endsWith('/websocket-ticket'))return {ticket:'ticket'};throw Error('Unexpected full-thread read');},'https://t3.example',url=>new Socket(url) as any);
 const result=expectSnapshot(await api('/api/orchestration/threads/thread?importRunId='+encodeURIComponent(run.id)));
 assert.equal(result.snapshotSequence,10);assert.equal(result.page.hasMore,false);assert.equal(calls.length,1);assert.equal(result.thread.activities.length,1);assert.equal(expectRecord(expectRecord(result.thread.activities[0].payload).data).output,'SELECTED OUTPUT');
 const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:result}).state;assert.equal(turnForMessage(state,'prompt'),run.id);
});
test('import previews retain HTML references without retaining huge tool inputs or hydrating unrelated output',async()=>{
 const htmlRender={attachmentId:'attachment',title:'Five-app fixture',height:900};
 const item={id:'html',threadId:'thread',runId:run.id,type:'dynamic_tool',toolName:'t3-code.html_render',status:'completed',updatedAt:at,input:{html:'x'.repeat(1_000_000)},output:{htmlRender}};
 const api=t3Api(async()=>snapshot({turnItems:[item,{id:'huge',type:'command_execution',outputOmitted:true}]}),'https://fixture',()=>{throw Error('No hydration');});
 const result=expectSnapshot(await api('/api/orchestration/threads/thread?importRuns=true'));
 assert.equal(result.thread.activities.length,1);assert.equal(result.thread.activities[0].kind,'response.html');assert.equal(expectRecord(expectRecord(result.thread.activities[0].payload).htmlRender).attachmentId,'attachment');
 assert.ok(JSON.stringify(result).length<5000);assert.equal(expectRecord(result.thread.activities[0].payload).itemId,'html');
});

test('omitted tool output is fetched by exact revision and cached without changing reply state',async()=>{
  const item={id:'tool',type:'command_execution',runId:run.id,ordinal:2,status:'completed',input:'echo test',outputOmitted:true,updatedAt:at};let reads=0;
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{assert.equal(tag,'orchestration.getTurnItem');assert.deepEqual(payload,{threadId:'thread',itemId:'tool',revision:at});reads++;return {item:{...item,output:'test',outputOmitted:false}};});
  const api=t3Api(async path=>path.endsWith('/bounded?compactTurnItems=1')?snapshot({turnItems:[item]}):{ticket:'ticket'},'https://t3.example',url=>new Socket(url) as any);
  const first=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));
  assert.equal(expectRecord(expectRecord(first.thread.activities[0].payload).data).output,'test');assert.equal(reads,1);assert.equal(first.snapshotSequence,10);
});

test('tool detail cache evicts by retained text size without losing the current reply',async()=>{
 const items=Array.from({length:3},(_,i)=>({id:'large-'+i,type:'command_execution',runId:run.id,ordinal:i,status:'completed',outputOmitted:true,updatedAt:at}));let reads=0;
 const output='x'.repeat(800_000),Socket=settingsSocket(undefined,undefined,(tag,payload)=>{assert.equal(tag,'orchestration.getTurnItem');reads++;return {item:{...items.find(item=>item.id===payload.itemId),output,outputOmitted:false}};});
 const api=t3Api(async path=>path.endsWith('/bounded?compactTurnItems=1')?snapshot({turnItems:items}):{ticket:'ticket'},'https://t3.example',url=>new Socket(url) as any);
 const first=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));assert.equal(reads,3);assert.deepEqual(first.thread.activities.map((a:any)=>a.payload.data.output.length),[800_000,800_000,800_000]);
 const next=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));assert.equal(reads,4,'The oldest detail is fetched again after exceeding the 2M character budget');assert.deepEqual(next.thread.activities.map((a:any)=>a.payload.data.output.length),[800_000,800_000,800_000]);
});

test('one detail larger than the cache budget remains available but is not retained between reads',async()=>{
 const item={id:'oversize',type:'command_execution',runId:run.id,ordinal:1,status:'completed',outputOmitted:true,updatedAt:at};let reads=0;const output='x'.repeat(2_000_001);
 const Socket=settingsSocket(undefined,undefined,()=>{reads++;return {item:{...item,output,outputOmitted:false}};});
 const api=t3Api(async path=>path.endsWith('/bounded?compactTurnItems=1')?snapshot({turnItems:[item]}):{ticket:'ticket'},'https://t3.example',url=>new Socket(url) as any);
 for(let i=0;i<2;i++){const state=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));assert.equal(expectRecord(expectRecord(state.thread.activities[0].payload).data).output,output);}assert.equal(reads,2);
});

test('control reads skip forty omitted tools, sender metadata and history but keep exact run and pending controls',async()=>{
 const calls:string[]=[],tools=Array.from({length:40},(_,i)=>({id:'tool-'+i,type:'command_execution',runId:run.id,ordinal:i,status:'completed',outputOmitted:true,updatedAt:at}));
 const control={id:'approval',type:'approval_request',runId:run.id,ordinal:41,status:'waiting',requestId:'request',updatedAt:at};
 const wire=snapshot({turnItems:undefined,visibleTurnItems:[...tools,control].map(item=>({sourceThreadId:'thread',item})),messages:[{...message,createdBy:'agent',senderThreadId:'2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa'}],runtimeRequests:[{id:'request',status:'pending',responseCapability:{type:'message'}}]});
 const api=t3Api(async path=>{calls.push(path);assert.equal(path,'/api/orchestration/threads/thread/bounded?compactTurnItems=1');return {...wire,hasMoreHistory:true,historyCursor:'older'};},'https://t3.example',()=>{throw Error('Control lookup must not open a tool socket');});
 const result=expectSnapshot(await api('/api/orchestration/threads/thread?controlOnly=true'));
 assert.deepEqual(calls,['/api/orchestration/threads/thread/bounded?compactTurnItems=1']);assert.equal(result.thread.session.activeTurnId,run.id);assert.equal(result.thread.hasPendingApprovals,true);assert.equal(result.thread.messages.length,0);assert.equal(result.thread.activities.length,1);
 const liveBg=snapshot({turnItems:[...tools,{id:'bg',type:'background_task',runId:run.id,ordinal:42,status:'running',updatedAt:at}],runtimeRequests:[]});
 const bgApi=t3Api(async()=>liveBg,'https://t3.example',()=>{throw Error('Control lookup must not open a tool socket');});
 const bgResult=expectSnapshot(await bgApi('/api/orchestration/threads/thread?controlOnly=true'));
 assert.equal(bgResult.thread.backgroundLiveness,true);assert.equal(bgResult.thread.activities.length,0);
});

test('control read forwards cancellation and refuses a late snapshot after abort',async()=>{
 const controller=new AbortController();let release!:(value:any)=>void,observed:AbortSignal|undefined;
 const api=t3Api(async(_path,_payload,options)=>{observed=options?.signal;return new Promise(resolve=>{release=resolve;});},'https://t3.example');
 const work=api('/api/orchestration/threads/thread?controlOnly=true',undefined,{signal:controller.signal});
 controller.abort(Error('obsolete lookup'));release(snapshot());await assert.rejects(work,/obsolete lookup/);assert.equal(observed,controller.signal);
});

test('v2 direct access sends the protocol HTTP header and refuses a v1 machine before authorization',async()=>{
  const connection:any={url:'https://t3.example',environmentId:'environment'},session:any={...connection,token:'test',expiresAt:Date.now()+600000};let authorized=0;
  const fetcher:any=async(url:string,options:any)=>{if(url.endsWith('/environment'))return new Response(JSON.stringify({environmentId:'environment',label:'Test',orchestrationProtocolVersion:2}));authorized++;assert.equal(options.headers['x-t3-orchestration-protocol'],'2');assert.ok(url.endsWith('/thread/bounded?compactTurnItems=1'));return new Response(JSON.stringify(snapshot()));};
  const api=await environmentApi(connection,session,fetcher);expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));assert.equal(authorized,1);
  await assert.rejects(environmentApi(connection,session,(async()=>new Response(JSON.stringify({environmentId:'environment',label:'Old',orchestrationProtocolVersion:1}))) as any),/Orchestrator v2/);assert.equal(authorized,1);
});

test('history recovery stops between pages on newer exact evidence and retains its partial watermark',async()=>{
 for(const resolveLive of [true,false]){
  let pages=0,needed=true;
  const api=t3Api(async path=>{
   if(path.includes('/bounded?'))return {...snapshot(),hasMoreHistory:true,historyCursor:'older-0'};
   assert.ok(path.includes('/history?'));pages++;
   if(resolveLive)needed=false;
   return {items:[],hasMoreHistory:pages<3,nextCursor:'older-'+pages};
  },'https://synthetic.invalid');
  const result=expectSnapshot(await api('/api/orchestration/threads/thread',undefined,{continueHistory:()=>needed}));
  assert.equal(pages,resolveLive?1:3);assert.equal(result.page?.hasMore,resolveLive);
  assert.equal(result.snapshotSequence,10,'Partial recovery must not advance the live replay cursor');
 }
});

test('omitted tool output hydration uses bounded concurrency instead of serializing one RPC per roundtrip',async()=>{
  const items=Array.from({length:12},(_,i)=>({id:`tool-${i}`,type:'command_execution',runId:run.id,ordinal:i+1,status:'completed',outputOmitted:true,updatedAt:at}));
  let inFlight=0,maxInFlight=0,batches=0;
  const waiters:Array<()=>void>=[];
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    assert.equal(tag,'orchestration.getTurnItem');
    inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
    return new Promise(resolve=>{
      waiters.push(()=>{inFlight--;resolve({item:{...items.find(item=>item.id===payload.itemId),output:`out-${payload.itemId}`,outputOmitted:false}});});
      if(waiters.length===4){batches++;const ready=waiters.splice(0);for(const done of ready)done();}
    });
  });
  const api=t3Api(async path=>path.endsWith('/bounded?compactTurnItems=1')?snapshot({turnItems:items}):{ticket:'ticket'},'https://t3.example',url=>new Socket(url) as any);
  try{
    const result=expectSnapshot(await api('/api/orchestration/threads/thread?turnLimit=20'));
    assert.equal(maxInFlight,4,'Hydration must overlap up to 4 concurrent RPCs');
    assert.equal(batches,3,'12 omitted items should complete in 3 concurrent batches instead of 12 serial roundtrips');
    assert.equal(result.thread.activities.length,12);
    assert.equal(expectRecord(expectRecord(result.thread.activities[11].payload).data).output,'out-tool-11');
  }finally{api.disposeUnaryRpc?.();}
});

test('concurrent thread hydration shares a pool-wide concurrency limit and leaves slots for dispatch',async()=>{
  const owner=new T3UnaryRpcOwner();
  const makeItems=(prefix:string)=>Array.from({length:12},(_,i)=>({id:`${prefix}-${i}`,type:'command_execution',runId:run.id,ordinal:i+1,status:'completed',outputOmitted:true,updatedAt:at}));
  const itemsA=makeItems('a'),itemsB=makeItems('b');
  const allItems=new Map([...itemsA,...itemsB].map(item=>[item.id,item]));
  let inFlight=0,maxInFlight=0,dispatches=0,saturated!:()=>void;
  const reachedCap=new Promise<void>(resolve=>{saturated=resolve;});
  const pending:Array<()=>void>=[];
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    if(tag==='orchestration.dispatchCommand'){
      assert.equal(payload.type,'run.interrupt');
      dispatches++;
      return {sequence:99};
    }
    assert.equal(tag,'orchestration.getTurnItem');
    inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
    return new Promise(resolve=>{
      pending.push(()=>{
        inFlight--;
        const item=allItems.get(payload.itemId)!;
        resolve({item:{...item,output:`hydrated-${item.id}`,outputOmitted:false}});
      });
      if(pending.length===4)saturated();
    });
  });
  const makeApi=(threadId:string,items:typeof itemsA)=>t3Api(async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
    return snapshot({thread:{id:threadId,projectId:'project',title:threadId,runtimeMode:'approval-required'},turnItems:items});
  },'https://t3.example',url=>new Socket(url) as any,Infinity,owner);
  const apiA=makeApi('thread-a',itemsA),apiB=makeApi('thread-b',itemsB);
  try{
    const readA=apiA('/api/orchestration/threads/thread-a?turnLimit=20');
    const readB=apiB('/api/orchestration/threads/thread-b?turnLimit=20');
    await reachedCap;
    for(let i=0;i<10;i++)await Promise.resolve();
    assert.equal(maxInFlight,4,'Shared pool must cap hydration across concurrent snapshots at 4');
    // Interrupt/dispatch must succeed immediately while hydration is at its concurrency cap.
    const interrupted=await apiA('/api/orchestration/dispatch',{type:'thread.turn.interrupt',commandId:'stop-1',threadId:'thread-a',turnId:run.id,createdAt:at});
    assert.deepEqual(interrupted,{sequence:99});
    assert.equal(dispatches,1);
    while(pending.length){
      const batch=pending.splice(0);
      for(const done of batch)done();
      for(let i=0;i<10;i++)await Promise.resolve();
    }
    const [resA,resB]=[expectSnapshot(await readA),expectSnapshot(await readB)];
    assert.equal(maxInFlight,4,'Hydration concurrency across shared pool must never exceed 4');
    assert.equal(resA.thread.activities.length,12);
    assert.equal(resB.thread.activities.length,12);
    for(let i=0;i<12;i++){
      assert.equal(expectRecord(expectRecord(resA.thread.activities[i].payload).data).output,`hydrated-a-${i}`);
      assert.equal(expectRecord(expectRecord(resB.thread.activities[i].payload).data).output,`hydrated-b-${i}`);
    }
  }finally{owner.dispose();}
});

for(const query of ['','?controlOnly=true','?turnLimit=20','?importRuns=true'])test('a thread answer with an empty projection returns its metadata'+(query&&' for '+query),async()=>{
  const body={snapshotSequence:7,projection:null,thread:{id:'thread',projectId:'project',messages:[],activities:[]}};
  const api=t3Api(async()=>structuredClone(body),'https://t3.example');
  assert.deepEqual(await api('/api/orchestration/threads/thread'+query),body);
});

test('seven concurrent non-hydration reads succeed alongside a hydrating snapshot with twelve omitted items',async()=>{
  const owner=new T3UnaryRpcOwner();
  const items=Array.from({length:12},(_,i)=>({id:`item-${i}`,type:'command_execution',runId:run.id,ordinal:i+1,status:'completed',outputOmitted:true,updatedAt:at}));
  const byId=new Map(items.map(item=>[item.id,item]));
  let hydrateInFlight=0,maxHydrate=0,assetInFlight=0,maxTotal=0;
  let hydrateSaturated!:()=>void,assetsSaturated!:()=>void;
  const hydrateReady=new Promise<void>(resolve=>{hydrateSaturated=resolve;});
  const assetsReady=new Promise<void>(resolve=>{assetsSaturated=resolve;});
  const hydratePending:Array<()=>void>=[],assetPending:Array<()=>void>=[];
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    if(tag==='assets.createUrl'){
      assetInFlight++;maxTotal=Math.max(maxTotal,hydrateInFlight+assetInFlight);
      return new Promise(resolve=>{
        assetPending.push(()=>{assetInFlight--;resolve({relativeUrl:`/api/assets/${payload.resource.attachmentId}`,expiresAt:999});});
        if(assetPending.length===7)assetsSaturated();
      });
    }
    assert.equal(tag,'orchestration.getTurnItem');
    hydrateInFlight++;maxHydrate=Math.max(maxHydrate,hydrateInFlight);maxTotal=Math.max(maxTotal,hydrateInFlight+assetInFlight);
    return new Promise(resolve=>{
      hydratePending.push(()=>{
        hydrateInFlight--;
        const item=byId.get(payload.itemId)!;
        resolve({item:{...item,output:`hydrated-${item.id}`,outputOmitted:false}});
      });
      if(hydratePending.length===4)hydrateSaturated();
    });
  });
  const api=t3Api(async path=>path==='/api/auth/websocket-ticket'?{ticket:'ticket'}:snapshot({turnItems:items}),'https://t3.example',url=>new Socket(url) as any,Infinity,owner);
  try{
    const hydrating=api('/api/orchestration/threads/thread?turnLimit=20');
    await hydrateReady;
    const reads=Array.from({length:7},(_,i)=>api('/api/assets/create-url',{resource:{_tag:'attachment',attachmentId:`chart-${i}`,mimeType:'text/html',disposition:'inline'}}));
    const allReads=Promise.all(reads);
    await Promise.race([assetsReady,allReads]);
    assert.equal(maxHydrate,4,'Hydration must stay capped at 4 concurrent RPCs');
    assert.equal(maxTotal,11,'All 4 hydration RPCs and 7 non-hydration reads must overlap without refusing any slot');
    for(const done of assetPending.splice(0))done();
    const urls=await allReads;
    assert.deepEqual(urls.map((u:any)=>u.relativeUrl),Array.from({length:7},(_,i)=>`/api/assets/chart-${i}`));
    while(hydratePending.length){
      for(const done of hydratePending.splice(0))done();
      for(let i=0;i<10;i++)await Promise.resolve();
    }
    const result=expectSnapshot(await hydrating);
    assert.equal(result.thread.activities.length,12);
    for(let i=0;i<12;i++)assert.equal(expectRecord(expectRecord(result.thread.activities[i].payload).data).output,`hydrated-item-${i}`);
  }finally{owner.dispose();}
});

test('pre-indexed normalization restores omitted checkpoints and subagents and matches responseRun across large threads',()=>{
  const count=200;
  const atSec=(s:number)=>new Date(Date.UTC(2026,9,9,12,0,s)).toISOString();
  const runs=Array.from({length:count},(_,i)=>({
    id:`run-${i+1}`,ordinal:i+1,userMessageId:`prompt-${i+1}`,status:'completed',
    requestedAt:atSec(i*10),completedAt:atSec(i*10+5),
  }));
  const messages=runs.flatMap((r,i)=>[
    {id:r.userMessageId,role:'user',runId:r.id,text:`Prompt ${i+1}`,streaming:false,createdAt:r.requestedAt,...(i>0&&i%25===0?{delegatedCompletion:{parentRunId:`run-${i}`,generation:1,taskIds:[`sub-${i}`]}}:{})},
    {id:`prog-${i+1}`,role:'assistant',runId:r.id,text:`Progress ${i+1}`,streaming:false,createdAt:atSec(i*10+2)},
    {id:`ans-${i+1}`,role:'assistant',runId:r.id,text:`Final ${i+1}`,streaming:false,createdAt:r.completedAt},
  ]);
  const checkpoints=runs.map((r,i)=>({id:`cp-${i+1}`,files:[`a-${i+1}.ts`]}));
  // Duplicate checkpoint ID after the first must not override first-match restoration.
  checkpoints.push({id:'cp-1',files:['duplicate-must-lose.ts']});
  const subagents=runs.filter((_,i)=>i%10===0).map((r,idx)=>({id:`sub-${idx}`,runId:r.id,title:`Worker ${idx}`,status:'completed',prompt:`Subprompt ${idx}`,result:`Subresult ${idx}`}));
  const turnItems:any[]=runs.flatMap((r,i)=>[
    {id:`u-${i+1}`,type:'user_message',messageId:r.userMessageId,runId:r.id,text:'',textOmitted:true,ordinal:i*5+1,status:'completed',updatedAt:r.requestedAt},
    {id:`a-${i+1}`,type:'assistant_message',messageId:`ans-${i+1}`,runId:r.id,text:'',textOmitted:true,ordinal:i*5+2,status:'completed',updatedAt:r.completedAt},
    {id:`cp-item-${i+1}`,type:'checkpoint',checkpointId:`cp-${i+1}`,runId:r.id,filesOmitted:true,ordinal:i*5+3,status:'completed',updatedAt:r.completedAt},
    ...(i%10===0?[{id:`sub-item-${i/10}`,type:'subagent',subagentId:`sub-${i/10}`,runId:r.id,title:`Worker ${i/10}`,promptOmitted:true,resultOmitted:true,ordinal:i*5+4,status:'completed',updatedAt:r.completedAt}]:[]),
  ]);
  // Include a pending control and a resolved control to verify single-pass itemActivities handling.
  turnItems.push(
    {id:'ctrl-pending',type:'user_input_request',runId:'run-200',requestId:'req-pending',ordinal:count*5+1,status:'waiting',updatedAt:atSec(count*10),questions:[]},
    {id:'ctrl-closed',type:'approval_request',runId:'run-200',requestId:'req-closed',ordinal:count*5+2,status:'completed',updatedAt:atSec(count*10+1)},
  );
  const runtimeRequests=[
    {id:'req-pending',kind:'user_input',status:'pending',responseCapability:{type:'message'}},
    {id:'req-closed',kind:'command',status:'resolved',resolvedAt:atSec(count*10+1),responseCapability:{type:'live'}},
  ];
  const raw=snapshot({runs,messages,turnItems,runtimeRequests,checkpoints,subagents});
  const restored=restoreCompactSnapshot(raw);
  const cp1=restored.projection.turnItems!.find(i=>i.id==='cp-item-1') as unknown as Record<string,unknown>;
  assert.deepEqual(cp1.files,['a-1.ts'],'first-match checkpoint files must be restored');
  assert.equal(cp1.filesOmitted,undefined);
  const sub0=restored.projection.turnItems!.find(i=>i.id==='sub-item-0') as unknown as Record<string,unknown>;
  assert.equal(sub0.prompt,'Subprompt 0');assert.equal(sub0.result,'Subresult 0');
  const norm=normalizeV2Snapshot(raw);
  assert.equal(Object.keys(norm.thread.turns!).length,count);
  assert.equal(norm.thread.turns!['run-1'].assistantMessageId,'ans-1');
  assert.equal(norm.thread.turns!['run-26'].delegatedParentRunId,'run-25');
  assert.equal(norm.thread.latestTurn?.turnId,'run-200');
  assert.notEqual(norm.thread.latestTurn,norm.thread.turns!['run-200'],'latestTurn must remain a distinct object');
  assert.equal(norm.thread.hasPendingUserInput,true);
  assert.equal(norm.thread.hasPendingApprovals,false);
  assert.equal(norm.thread.messages.find(m=>m.id==='ans-200')?.itemId,'a-200');
});

test('prefetchTurnItems overlaps authoritative turn-item RPCs, consumes once, never caches failures, and cleans up on dispose',async()=>{
  const owner=new T3UnaryRpcOwner();
  let inFlight=0,maxInFlight=0,calls=0,failItem2=true;
  const pending:Array<()=>void>=[];
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    assert.equal(tag,'orchestration.getTurnItem');
    calls++;inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
    return new Promise((resolve,reject)=>{
      pending.push(()=>{
        inFlight--;
        if(payload.itemId==='item-2'&&failItem2){reject(Object.assign(Error('Transient item error'),{kind:'RpcError'}));return;}
        resolve({item:{id:payload.itemId,threadId:payload.threadId,text:`verified-${payload.itemId}-${calls}`}});
      });
    });
  });
  const api=t3Api(async path=>{assert.equal(path,'/api/auth/websocket-ticket');return {ticket:'ticket'};},'https://t3.example',url=>new Socket(url) as any,Infinity,owner);
  try{
    const targets=Array.from({length:10},(_,i)=>({threadId:'thread',itemId:`item-${i+1}`,revision:`rev-${i+1}`}));
    const stop=prefetchTurnItems(api,targets);
    // Wait until the bounded prefetch worker pool fills to 6 concurrent RPCs.
    for(let i=0;i<20&&pending.length<6;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(maxInFlight,6,'prefetchTurnItems must overlap up to 6 concurrent RPCs');
    // Release the first 6 RPCs so items 1..6 settle (item-2 fails and is evicted) and items 7..10 start.
    for(const release of pending.splice(0))release();
    for(let i=0;i<20&&pending.length<4;i++)await new Promise(resolve=>setTimeout(resolve,5));
    // Consume item-1 (prefetched without a new RPC).
    const callsBeforeConsume=calls;
    const first=expectRecord(await api('/api/orchestration/turn-item',{threadId:'thread',itemId:'item-1',revision:'rev-1'}));
    assert.match(String(first.text),/^verified-item-1-/);
    assert.equal(calls,callsBeforeConsume,'consuming a prefetched item must not issue a duplicate RPC');
    // Failed item-2 prefetch was evicted so reading it now hits the server fresh.
    failItem2=false;
    const item2Read=api('/api/orchestration/turn-item',{threadId:'thread',itemId:'item-2',revision:'rev-2'});
    for(let i=0;i<20&&pending.length<5;i++)await new Promise(resolve=>setTimeout(resolve,5));
    // Dispose cancels remaining unconsumed prefetches (items 3..10).
    stop();
    for(const release of pending.splice(0))release();
    assert.equal(expectRecord(await item2Read).id,'item-2','evicted failed prefetch recovers immediately on read');
    const callsAfterDispose=calls;
    // Re-reading item-1 (already consumed) and item-3 (disposed) must hit the server fresh.
    const retries=[
      api('/api/orchestration/turn-item',{threadId:'thread',itemId:'item-1',revision:'rev-1'}),
      api('/api/orchestration/turn-item',{threadId:'thread',itemId:'item-3',revision:'rev-3'}),
    ];
    for(let i=0;i<20&&pending.length<2;i++)await new Promise(resolve=>setTimeout(resolve,5));
    for(const release of pending.splice(0))release();
    const fresh=await Promise.all(retries);
    assert.equal(calls,callsAfterDispose+2,'consumed and disposed entries must never be served from cache');
    assert.equal(expectRecord(fresh[1]).id,'item-3');
  }finally{owner.dispose();}
});
