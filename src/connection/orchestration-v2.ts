import {readThreadStreamItem,type ThreadStreamItem} from './thread-events';
import {outgoingMessage} from './send-contracts';
import {isRecord} from '../shared/values';
import type {WireMessage,WireRun,WireRuntimeRequest,WireTurnItem,WireThread,WireSnapshot,ThreadSnapshot,V2ControlEvent} from './wire-types';
import type {InlineActivity,InlineMessage,InlineThreadState,InlineTurn,InlineSubagent} from '../conversations/inline-thread';
import {toolImageSources,withoutToolImageData,replacesToolImages} from '../responses/image-results';
import {htmlRenderFromToolItem} from '../responses/html-results';
import {worktreeHandoff,mergeWorktreeHandoffs} from '../conversations/inline-worktree';
import {workspacePreparation} from '../projects/worktree-setup';
import {subagentDisplayFields} from '../responses/response-subagents';

export const T3_PROTOCOL_VERSION=2;
export const T3_PROTOCOL_HEADER='x-t3-orchestration-protocol';
export function socketUrl(origin:string,ticket:string):string{
  const url=new URL('/ws',origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';
  url.searchParams.set('wsTicket',ticket);url.searchParams.set('orchestrationProtocol',String(T3_PROTOCOL_VERSION));return url.href;
}
const array=<T>(value:readonly T[]|null|undefined):T[]=>Array.isArray(value)?value as T[]:[];
function hasOmittedBody(item:WireTurnItem):boolean {
 const value=item as WireTurnItem&Record<string,unknown>;
 return value.textOmitted===true||value.filesOmitted===true||value.promptOmitted===true||value.resultOmitted===true;
}
/** Restore the public dedupeBodies wire format before reducers see it. Only
 * equal bodies are omitted by T3; missing source records remain an error. */
function restoreSnapshotBodies(snapshot:WireSnapshot):WireSnapshot {
 const p=snapshot.projection;
 const turnItems=array(p.turnItems),visibleTurnItems=array(p.visibleTurnItems);
 let needsRestore=false;
 for(const item of turnItems)if(hasOmittedBody(item)){needsRestore=true;break;}
 if(!needsRestore)for(const row of visibleTurnItems)if((row.visibility==='local'||row.sourceThreadId===p.thread.id)&&hasOmittedBody(row.item)){needsRestore=true;break;}
 if(!needsRestore)return snapshot;
 const extra=p as typeof p&Record<string,unknown>;
 let messages:Map<string,string>|undefined;
 let checkpoints:Map<unknown,Record<string,unknown>>|undefined;
 let subagents:Map<unknown,InlineSubagent>|undefined;
 const getMessages=()=>messages??=new Map(p.messages.map(message=>[message.id,message.text]));
 const getCheckpoints=()=>{
  if(!checkpoints){
   checkpoints=new Map();
   if(Array.isArray(extra.checkpoints))for(const entry of extra.checkpoints)if(isRecord(entry)&&!checkpoints.has(entry.id))checkpoints.set(entry.id,entry);
  }
  return checkpoints;
 };
 const getSubagents=()=>{
  if(!subagents){
   subagents=new Map();
   for(const entry of array(p.subagents))if(!subagents.has(entry.id))subagents.set(entry.id,entry);
  }
  return subagents;
 };
 const mapped=turnItems.length&&visibleTurnItems.length?new Map<WireTurnItem,WireTurnItem>():undefined;
 const restore=(item:WireTurnItem)=>{
  const cached=mapped?.get(item);if(cached)return cached;
  const value=item as WireTurnItem&Record<string,unknown>;
  let next:(WireTurnItem&Record<string,unknown>)|undefined;
  const copy=(marker:string,field:string,body:unknown)=>{
   if(value[marker]!==true)return;
   if(body===undefined)throw Error('T3 omitted a response body without its source record.');
   next??={...value};
   next[field]=body;delete next[marker];
  };
  if(item.type==='user_message'||item.type==='assistant_message'){
   if(value.textOmitted===true)copy('textOmitted','text',getMessages().get(item.messageId??''));
  }else if(item.type==='checkpoint'){
   if(value.filesOmitted===true){
    const source=getCheckpoints().get(value.checkpointId);
    copy('filesOmitted','files',source?source.files:undefined);
   }
  }else if(item.type==='subagent'){
   if(value.promptOmitted===true||value.resultOmitted===true){
    const source=getSubagents().get(value.subagentId);
    copy('promptOmitted','prompt',isRecord(source)&&source.promptOmitted!==true?source.prompt:undefined);
    copy('resultOmitted','result',isRecord(source)&&source.resultOmitted!==true?source.result:undefined);
   }
  }
  const result=next??item;mapped?.set(item,result);return result;
 };
 return {...snapshot,projection:{...p,turnItems:turnItems.map(restore),visibleTurnItems:visibleTurnItems.map(row=>row.visibility==='local'||row.sourceThreadId===p.thread.id?{...row,item:restore(row.item)}:row)}};
}
/** Compact snapshots omit duplicate local entries, not their contents. Restore
 * the same item references before hydration, reducers or display consume them. */
export function restoreCompactSnapshot(snapshot:WireSnapshot):WireSnapshot {
 snapshot=restoreSnapshotBodies(snapshot);
  if(snapshot.turnItemsOmitLocalVisible!==true)return snapshot;
  const p=snapshot.projection,items=new Map<string,WireTurnItem>();
  for(const row of array(p.visibleTurnItems))if(row.visibility==='local'||row.sourceThreadId===p.thread.id)items.set(row.item.id,row.item);
  for(const item of array(p.turnItems))items.set(item.id,item);
  return {...snapshot,turnItemsOmitLocalVisible:undefined,projection:{...p,turnItems:[...items.values()]}};
}
const active=(status:string)=>status==='preparing'||status==='starting'||status==='running'||status==='waiting';
export const terminal=(status:string)=>status==='completed'||status==='failed'||status==='interrupted'||status==='cancelled'||status==='rolled_back'||status==='expired';
const runState=(status:string)=>status==='failed'?'error':status==='cancelled'||status==='rolled_back'?'interrupted':active(status)?'running':status;

function buildResponseRun(run:WireRun,parent:string|undefined,assistantMessageId:string|undefined):InlineTurn {
  return {turnId:run.id,state:runState(run.status),messageId:run.userMessageId,
    requestedAt:run.requestedAt,startedAt:run.startedAt,completedAt:run.completedAt,ordinal:run.ordinal,
    ...(run.workspacePreparation?.type==='worktree'?{awaitsWorktree:!run.startedAt&&['preparing','failed','interrupted'].includes(run.status)}:{}),...(run.status==='cancelled'&&!run.startedAt?{skipped:true}:{}),
    ...(parent?{delegatedParentRunId:parent}:{}),...(Object.hasOwn(run,'delegatedCompletion')?{delegatedCompletion:run.delegatedCompletion}:{}),
    assistantMessageId};
}

/** The response model's `turnId` field holds a T3 app run ID.
 * Provider turns and child nodes must never settle an app run. */
export function responseRun(run:WireRun,messages:InlineMessage[]=[]):InlineTurn {
  const parent=messages.find(m=>m.id===run.userMessageId)?.delegatedCompletion?.parentRunId;
  let assistantMessageId:string|undefined;
  for(let i=messages.length-1;i>=0;i--){const m=messages[i];if(m.role==='assistant'&&m.turnId===run.id){assistantMessageId=m.id;break;}}
  return buildResponseRun(run,parent,assistantMessageId);
}
/** Retain lifecycle evidence without copying child prompts or results. */
function responseSubagent(item:InlineSubagent):InlineSubagent {
  return {id:item.id,runId:item.runId,title:item.title,status:item.status,origin:item.origin,completionWake:item.completionWake,childThreadId:item.childThreadId,remoteChild:item.remoteChild,...subagentDisplayFields(item),
    ...(item.completionDelivery?{completionDelivery:{state:item.completionDelivery.state,observedByRunId:item.completionDelivery.observedByRunId}}:{})};
}
const itemSubagent=(item:WireTurnItem)=>responseSubagent({...item,id:item.subagentId??item.id,runId:item.runId??''});
const reasoningMessage=(item:WireTurnItem):InlineMessage=>({id:`reasoning:${item.id}`,role:'reasoning',turnId:item.runId??null,text:item.text??'',streaming:item.streaming===true,sequence:item.ordinal,createdAt:item.startedAt??item.updatedAt});
function sessionFor(run:Pick<WireRun,'id'|'status'>|null|undefined,runtimeMode?:string,lastError?:string){
  const isActive=!!run&&active(run.status);
  return {status:!run?'ready':isActive?'running':run.status==='failed'?'error':run.status==='interrupted'||run.status==='cancelled'||run.status==='rolled_back'?'stopped':'ready',
    activeTurnId:isActive?run.id:null,runtimeMode,lastError:lastError??null};
}
export function normalizeV2ShellThread(thread:WireThread){
  if(!Object.hasOwn(thread,'activeRunId'))return thread; // Internal fixtures / persisted display data.
  const request=thread.pendingRuntimeRequest;
  return {...thread,session:sessionFor(thread.activeRunId?{id:thread.activeRunId,status:thread.activityRunStatus??thread.status??''}:null,thread.runtimeMode,thread.lastError),
    latestTurn:thread.latestRunId?{turnId:thread.latestRunId,state:runState(thread.status??''),requestedAt:thread.latestRunRequestedAt,completedAt:thread.latestRunCompletedAt}:undefined,
    hasPendingApprovals:!!request&&request.kind!=='user_input',
    hasPendingUserInput:!!request&&request.kind==='user_input',backgroundLiveness:array(thread.pendingBackgroundTasks).length>0};
}

export function itemActivities(item:WireTurnItem,requests:Record<string,WireRuntimeRequest>={}):InlineActivity[]{
  if(item.type==='user_message'||item.type==='assistant_message'||item.type==='reasoning'||item.type==='checkpoint')return [];
  const at=item.startedAt??item.updatedAt,base={turnId:item.runId??null,createdAt:at,sequence:item.ordinal};
  if(item.type==='subagent')return [{...base,id:`v2:${item.id}`,kind:'response.subagent',summary:item.title??'Subagent',payload:{subagent:itemSubagent(item)}}];
  if(workspacePreparation(item))return [{...base,id:`v2:${item.id}`,kind:'response.worktree-setup',summary:'Worktree setup',payload:{status:terminal(item.status)?item.status==='completed'?'completed':item.status==='failed'?'failed':'stopped':'inProgress',completedAt:item.completedAt,output:item.output}}];
  const htmlRender=htmlRenderFromToolItem(item);
  if(htmlRender)return [{...base,id:`v2:${item.id}`,kind:'response.html',summary:htmlRender.title,payload:{itemId:item.id,revision:item.updatedAt,htmlRender}}];
  if(item.type==='user_input_request'||item.type==='approval_request'){
    const request=item.requestId?requests[item.requestId]:undefined,question=item.type==='user_input_request';
    if(!request)return []; // Controls need an authoritative response capability.
    const mode=item.responseMode==='message'||request.responseCapability?.type==='message'?'message':undefined;
    const resumable=request.responseCapability?.type!=='not_resumable';
    const pending=resumable&&request.status==='pending';
    const kind=question?'user-input':'approval';
    const payload={requestId:item.requestId,questions:item.questions??[],requestKind:item.requestKind,
      responseMode:mode,detail:item.prompt,options:item.options,appName:item.appName,answers:item.questionAnswer?.answers??request.answers};
    const result:InlineActivity[]=[{...base,id:`v2:${item.id}:requested`,kind:`${kind}.requested`,summary:question?'Answer needed':'Approval needed',payload}];
    if(!pending)result.push({...base,createdAt:request.resolvedAt??item.completedAt??item.updatedAt,id:`v2:${item.id}:resolved`,kind:`${kind}.resolved`,summary:'Request closed',payload});
    return result;
  }
  const status=terminal(item.status)?item.status==='failed'?'failed':item.status==='interrupted'||item.status==='cancelled'?'stopped':'completed':'inProgress';
  if(['compaction','proposed_plan','todo_list','notification','error'].includes(item.type))return [{...base,id:`v2:${item.id}`,
    kind:item.type==='compaction'?'context-compaction':item.type==='proposed_plan'?'response.proposed-plan':item.type==='todo_list'?'response.plan':'response.notification',
    summary:item.title??item.type.replace(/_/g,' '),payload:{status,completedAt:item.completedAt,beforeTokenCount:item.beforeTokenCount,afterTokenCount:item.afterTokenCount,text:item.text??item.summary??item.failure?.message,source:item.source,outcome:item.outcome,markdown:item.markdown,planId:item.planId,streaming:item.streaming,steps:item.steps,error:item.type==='error'}}];
  const images=toolImageSources(item);
  const output=item.type==='dynamic_tool'?withoutToolImageData(item.output):item.output;
  const imageActivity:InlineActivity={...base,sequence:item.ordinal+0.5,id:`v2:${item.id}:images`,kind:'response.image',summary:'Image',payload:{itemId:item.id,revision:item.updatedAt,imageSources:images}};
  return [...(images.length?[imageActivity]:[]),{...base,id:`v2:${item.id}`,kind:terminal(item.status)?'tool.completed':'tool.updated',summary:item.title??item.toolName??item.type.replace(/_/g,' '),
    payload:{toolCallId:item.id,itemType:item.type,status,replacesImages:replacesToolImages(item),title:item.title??item.toolName,
      data:{toolSource:item.toolSource,toolIcon:item.toolIcon,toolName:item.toolName??item.type,
        input:item.type==='command_execution'?{command:item.input}:item.input,
        output:output??(item.outputOmitted?'Output details are not available yet.':undefined),exitCode:item.exitCode,path:item.fileName??item.viewedImagePath}}}];
}

export function normalizeV2Snapshot(snapshot:WireSnapshot):ThreadSnapshot;
export function normalizeV2Snapshot(snapshot:unknown):unknown;
export function normalizeV2Snapshot(snapshot:unknown):unknown{
  if(!isRecord(snapshot))return snapshot;
  if(!snapshot.projection){
    return Array.isArray(snapshot.threads)?{...snapshot,threads:snapshot.threads.map((thread:unknown)=>{if(!isRecord(thread))throw Error('Invalid T3 thread catalog.');return normalizeV2ShellThread(thread as unknown as WireThread);})}:snapshot;
  }
  if(!isRecord(snapshot.projection)||!isRecord(snapshot.projection.thread)||typeof snapshot.projection.thread.id!=='string'||!Array.isArray(snapshot.projection.messages)||!Array.isArray(snapshot.projection.runs))throw Error('T3 returned an invalid v2 thread projection.');
  const p=restoreCompactSnapshot(snapshot as unknown as WireSnapshot).projection;
  const items=array(p.turnItems);
  const messageItems=new Map<string,WireTurnItem>();
  const reasoningItems:WireTurnItem[]=[];
  for(const item of items){
    if(item.type==='assistant_message')messageItems.set(item.messageId!,item);
    else if(item.type==='reasoning')reasoningItems.push(item);
  }
  const messages:InlineMessage[]=p.messages.map(m=>{const item=messageItems.get(m.id);return {...m,turnId:m.runId??null,...(item?{itemId:item.id,updatedAt:item.updatedAt}:{})};});
  for(const item of reasoningItems)messages.push(reasoningMessage(item));
  const parentByMessageId=new Map<string,string>(),seenMessageIds=new Set<string>(),lastAssistantByTurnId=new Map<string,string>();
  for(const m of messages){
    if(!seenMessageIds.has(m.id)){
      seenMessageIds.add(m.id);
      if(m.delegatedCompletion?.parentRunId)parentByMessageId.set(m.id,m.delegatedCompletion.parentRunId);
    }
    if(m.role==='assistant'&&m.turnId!==null)lastAssistantByTurnId.set(m.turnId,m.id);
  }
  const runs=[...p.runs].sort((a,b)=>a.ordinal-b.ordinal);
  let current:WireRun|undefined,running:WireRun|undefined;
  for(const r of runs){
    if(r.status!=='queued')current=r;
    if(active(r.status))running=r;
  }
  current??=runs.at(-1);
  const turns:Record<string,InlineTurn>={};
  for(const r of runs)turns[r.id]=buildResponseRun(r,r.userMessageId!==undefined?parentByMessageId.get(r.userMessageId):undefined,lastAssistantByTurnId.get(r.id));
  const latestTurn=current?buildResponseRun(current,current.userMessageId!==undefined?parentByMessageId.get(current.userMessageId):undefined,lastAssistantByTurnId.get(current.id)):undefined;
  const requests:Record<string,WireRuntimeRequest>={};
  for(const r of array(p.runtimeRequests))requests[r.id]=r;
  const subagents:Record<string,InlineSubagent>={};
  for(const item of array(p.subagents))subagents[item.id]=responseSubagent(item);
  const rolledBackRuns=new Set(runs.filter(r=>r.status==='rolled_back').map(r=>r.id));
  const timestamp=(value:string|undefined)=>{const ms=value?Date.parse(value):NaN;return Number.isFinite(ms)?ms:undefined;};
  const isIdleCompaction=(m:WireMessage)=>m.idleCompaction!=null||(m.createdBy==='agent'&&m.creationSource==='server'&&m.text?.trim()==='/compact');
  const idleCompactionMessages=new Set(p.messages.filter(isIdleCompaction).map(m=>m.id));
  const failedCompactionRuns=new Set(items.filter(item=>item.type==='compaction'&&item.status==='failed'&&item.runId).map(item=>item.runId!));
  let movedPastLinkAt:number|undefined;
  for(const m of p.messages)if(m.role==='user'&&m.createdBy==='user'&&m.scheduledTaskId==null&&!idleCompactionMessages.has(m.id)){const at=timestamp(m.updatedAt??m.createdAt);if(at!==undefined&&(movedPastLinkAt===undefined||at>movedPastLinkAt))movedPastLinkAt=at;}
  for(const r of runs)if(r.status==='completed'&&!(r.userMessageId&&idleCompactionMessages.has(r.userMessageId)&&!failedCompactionRuns.has(r.id))){const at=timestamp(r.requestedAt);if(at!==undefined&&(movedPastLinkAt===undefined||at>movedPastLinkAt))movedPastLinkAt=at;}
  const activities:InlineActivity[]=[],v2Controls:Record<string,WireTurnItem>={},worktreeHandoffs:Record<string,NonNullable<ReturnType<typeof worktreeHandoff>>>={};
  let hasPendingApprovals=false,hasPendingUserInput=false,backgroundLiveness=false,sidebarBackgroundWork=false;
  let failure:WireTurnItem['failure'];
  for(const item of items){
    const produced=itemActivities(item,requests);
    for(const activity of produced)activities.push(activity);
    if(item.type==='user_input_request'||item.type==='approval_request'){
      v2Controls[item.id]=item;
      if(produced.length===1){
        if(item.type==='approval_request')hasPendingApprovals=true;
        else hasPendingUserInput=true;
      }
    }else if(item.type==='error'&&item.runId===current?.id){
      failure=item.failure;
    }else if(item.type==='subagent'){
      const id=item.subagentId??item.id;
      if(!subagents[id])subagents[id]=itemSubagent(item);
    }
    if(!backgroundLiveness&&(item.type==='subagent'||item.type==='background_task'||item.type==='background_command'||item.type==='monitor')&&!terminal(item.status))backgroundLiveness=true;
    if(!sidebarBackgroundWork&&(
      ((item.type==='command_execution'||item.type==='dynamic_tool'&&!(isRecord(item.input)&&item.input.persistent===true))&&!terminal(item.status)&&!(item.runId&&rolledBackRuns.has(item.runId)))
      ||item.type==='secret_request'&&item.secretStatus==='pending'
      ||(item.type==='link_request'&&item.linkStatus==='pending'&&(()=>{const at=timestamp(item.startedAt??item.updatedAt);return movedPastLinkAt===undefined||at===undefined||movedPastLinkAt<=at;})())
    ))sidebarBackgroundWork=true;
    if(item.type==='dynamic_tool'){
      const handoff=worktreeHandoff(item);
      if(handoff)worktreeHandoffs[handoff.id]=handoff;
    }
  }
  if(!backgroundLiveness)backgroundLiveness=Object.values(subagents).some(i=>i.completionWake==='always'&&(!terminal(i.status)||i.completionDelivery?.state==='pending'));
  if(!sidebarBackgroundWork){
    const activeId=p.thread.activeProviderThreadId;
    const providerThreads=array(p.providerThreads).filter(t=>activeId==null||t.id===activeId);
    const rollbackEnded=current?.status==='rolled_back'&&!providerThreads.some(t=>t.rollbackKeptBackgroundWork===true);
    if(!rollbackEnded&&providerThreads.some(t=>array(t.pendingBackgroundTasks).length>0))sidebarBackgroundWork=true;
    else if(array(p.thread.pullRequests).some(pr=>pr.watch!==undefined&&pr.source!=='stack-dismissed'))sidebarBackgroundWork=true;
  }
  return {snapshotSequence:snapshot.snapshotSequence,page:{hasMore:snapshot.hasMoreHistory===true},
    thread:{...p.thread,protocolVersion:2,messages,activities,
      turns,subagents,
      worktreeHandoffs,latestTurn,
      session:sessionFor(running??current,p.thread.runtimeMode,failure?.message),
      hasPendingApprovals,hasPendingUserInput,backgroundLiveness,sidebarBackgroundWork,
      v2Requests:requests,v2Controls,
      legacyMessageIds:p.thread.historyOrigin==='v1_import'?p.messages.filter(m=>m.runId===null).map(m=>m.id):[]}};
}

/** Normalize only wire envelopes and full-value events. Keep server sequence
 * numbers for unknown events, too, so reconnect never replays a stale cursor. */
export function normalizeV2StreamItem(item:unknown):ThreadStreamItem {
  if(!isRecord(item))throw Error('T3 returned an invalid stream item.');
  if(item.kind==='snapshot'&&item.projection)return readThreadStreamItem({kind:'snapshot',snapshot:normalizeV2Snapshot(item)});
  if(item.kind==='unknown-event')return readThreadStreamItem({kind:'event',event:{sequence:item.sequence,type:'v2.unknown',payload:{}}});
  if(item.kind!=='event'||item.sequence===undefined)return readThreadStreamItem(item);
  if(!isRecord(item.event))throw Error('T3 returned an invalid thread event.');
  const event:Record<string,unknown>={...item.event,sequence:item.sequence},p=isRecord(item.event.payload)?item.event.payload:{};
  if(event.type==='message.updated')return readThreadStreamItem({kind:'event',event:{...event,type:'thread.message-sent',payload:{...p,messageId:p.id,turnId:p.runId??null,replace:true}}});
  if(event.type==='run.created'||event.type==='run.updated')return readThreadStreamItem({kind:'event',event:{...event,type:'thread.run-updated'}});
  if(event.type==='turn-item.updated'&&p.type==='assistant_message')return readThreadStreamItem({kind:'event',event:{...event,type:'thread.message-sent',payload:{...p,id:p.messageId,messageId:p.messageId,itemId:p.id,role:'assistant',turnId:p.runId??null,createdAt:p.startedAt??p.updatedAt,replace:true}}});
  if(event.type==='turn-item.updated'||event.type==='runtime-request.updated'||event.type==='subagent.updated')return readThreadStreamItem({kind:'event',event:{...event,type:`v2.${event.type}`}});
  return readThreadStreamItem({kind:'event',event});
}

/** Updates requiring both a turn item and its runtime capability are joined by
 * app IDs. Either event may arrive first; closed requests stay closed. */
export function applyV2ControlEvent(state:InlineThreadState,input:unknown):InlineThreadState {
  if(!isRecord(input)||!isRecord(input.payload)||typeof input.payload.id!=='string'||typeof input.type!=='string'||!['v2.subagent.updated','v2.runtime-request.updated','v2.turn-item.updated'].includes(input.type))return state;
  const event=input as unknown as V2ControlEvent;
  if(event.type==='v2.subagent.updated')return {...state,subagents:{...state.subagents,[event.payload.id]:responseSubagent(event.payload)}};
  const requests={...state.v2Requests},controls={...state.v2Controls};
  let items:WireTurnItem[];
  if(event.type==='v2.runtime-request.updated'){
    const request=event.payload;requests[request.id]=request;items=Object.values(controls).filter(item=>item.requestId===request.id);
  }else{
    const item=event.payload,handoff=worktreeHandoff(item);
    if(item.type==='subagent'){
      const child=itemSubagent(item);
      state={...state,subagents:{...state.subagents,[child.id]:{...state.subagents?.[child.id],...Object.fromEntries(Object.entries(child).filter(([,value])=>value!==undefined)),id:child.id,runId:child.runId,status:child.status}}};
    }
    if(handoff)state={...state,worktreeHandoffs:mergeWorktreeHandoffs(state.worktreeHandoffs,{[handoff.id]:handoff})};
    if(['user_input_request','approval_request'].includes(item.type))controls[item.id]=item;
    if(item.type==='reasoning'){
      const message=reasoningMessage(item);
      return {...state,messages:state.messages.some(m=>m.id===message.id)?state.messages.map(m=>m.id===message.id?message:m):[...state.messages,message]};
    }
    items=[item];
  }
  // Omitted output is not evidence that a previously displayed image vanished.
  // A full replacement or unsuccessful terminal status can retire that image.
  const preservedImages=new Set(items.filter(item=>!replacesToolImages(item)).map(item=>`v2:${item.id}:images`));
  const knownActivityIds=new Set(state.activities.map(known=>known.id));
  const updates=items.flatMap(item=>itemActivities(item,requests)).filter(activity=>!preservedImages.has(activity.id)||!knownActivityIds.has(activity.id)),ids=new Set(updates.map(item=>item.id));
  const replacedImages=new Set(items.map(item=>`v2:${item.id}:images`).filter(id=>!preservedImages.has(id)));
  return {...state,v2Requests:requests,v2Controls:controls,activities:[...state.activities.filter(activity=>!ids.has(activity.id)&&!replacedImages.has(activity.id)),...updates]};
}

/** Convert saved v1 command vocabulary at the transport boundary. No provider
 * ID lookup or permission override is inferred during this conversion. */
export function v2Command(command:unknown):Record<string,unknown>&{type:string} {
  if(!isRecord(command)||typeof command.type!=='string')throw Error('Invalid saved T3 command.');
  const {createdAt:_createdAt,...saved}=command;const c:Record<string,unknown>&{type:string}={...saved,type:command.type};
  if(c.type==='thread.create')return {...c,createdBy:'user',creationSource:'web'};
  if(c.type==='thread.turn.start'){
    const {message:input,runtimeMode:_runtimeMode,interactionMode:_interactionMode,...rest}=c;const message=outgoingMessage(input);
    return {...rest,type:'message.dispatch',messageId:message.messageId,text:message.text,attachments:message.attachments,
      ...(message.context?{context:message.context}:{}),createdBy:'user',creationSource:'web',deliveryIntent:'auto',dispatchMode:{type:'start_immediately'}};
  }
  if(c.type==='thread.turn.interrupt'){
    const {turnId,...rest}=c;return {...rest,type:'run.interrupt',runId:turnId,holdQueue:true};
  }
  if(c.type==='thread.approval.respond'||c.type==='thread.user-input.respond')return {...c,type:'runtime-request.respond'};
  if(c.type==='project.meta.update')return {...c,type:'project.update'};
  return c;
}
