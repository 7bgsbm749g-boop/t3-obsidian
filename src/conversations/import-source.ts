import {readThreadList} from '../connection/wire-readers';
import {abortableRead,prefetchTurnItems,requestAborted,type TurnItemPrefetchTarget} from '../connection/t3-api';
import {snapshotState,inlineTurnMessages,type InlineActivity,type InlineMessage,type InlineThreadState,type InlineTurn} from './inline-thread';
import {delegatedTurnIds,turnsFor} from './inline-delegation';
import {followInlineQuestions} from '../interaction/inline-questions';
import {failedContinuations} from '../responses/failed-continuation';
import {readInlineSnapshot,type ThreadAccess} from './thread-stream';
import type {ThreadSnapshot} from '../connection/wire-types';
import {availableImportRun,importRuns,importRunPreview,type ImportRun} from './run-import';
import {projectThreads,type ThreadChoice} from './thread-target';
import {ImportIndexCache} from './import-index-cache';
import {isRecord} from '../shared/values';
import {T3HttpError} from './thread-access-cache';
import {T3RpcError} from '../connection/t3-rpc';

const compareCreatedAt=(a?:string,b?:string)=>{const left=a??'',right=b??'';return left<right?-1:left>right?1:0;};

const IMPORT_RUN_HISTORY=Symbol.for('t3-obsidian.importRunHistory');
interface ImportRunHistory {snapshot:ThreadSnapshot;state:InlineThreadState}
const getRunHistory=(run?:ImportRun):ImportRunHistory|undefined=>run?(run as unknown as Record<symbol,ImportRunHistory|undefined>)[IMPORT_RUN_HISTORY]:undefined;
const setRunHistory=(run:ImportRun,value:ImportRunHistory)=>{Object.defineProperty(run,IMPORT_RUN_HISTORY,{value,configurable:true,writable:true});};
const indexes=new ImportIndexCache();
async function readHistory(access:ThreadAccess,threadId:string,projectId:string,signal?:AbortSignal,conversation=false,runId?:string,onImportSnapshot?:(snapshot:ThreadSnapshot)=>void){
 requestAborted(signal);
 const api=Object.assign((path:string,payload?:unknown)=>access.api(path,payload,{signal,onImportSnapshot}),access.api);
 return abortableRead(readInlineSnapshot({...access,api},threadId,projectId,undefined,true,conversation,runId),signal);
}

/** Use the same public shell, bounded snapshot and opaque history cursors as
 * a regular T3 client. */
export async function readImportThreads(access:ThreadAccess,projectId:string,signal?:AbortSignal):Promise<ThreadChoice[]>{
 requestAborted(signal);
 const cached=access.api.cachedImportThreads?.(projectId);if(cached)return cached;
 const prepare=access.api.prepareRecentCatalog??access.api.prepareImportCatalog;
 if(prepare){
  // Reference-counted catalog reads share one fetch across concurrent callers
  // and abort only when the last waiter cancels.
  await abortableRead(prepare(signal),signal);requestAborted(signal);
  const prepared=access.api.cachedImportThreads?.(projectId);if(prepared)return prepared;
 }
 const shell=await abortableRead(access.api('/api/orchestration/shell',undefined,{signal}),signal);
 return projectThreads({threads:readThreadList(shell)},projectId);
}

export async function readImportRuns(access:ThreadAccess,threadId:string,projectId:string,signal?:AbortSignal,progress?:(runs:ImportRun[])=>void):Promise<ImportRun[]>{
 requestAborted(signal);
 let identity=access.api.importCacheIdentity;let head:unknown;
 if(identity){
  try{head=await abortableRead(access.api('/api/orchestration/import-head/'+encodeURIComponent(threadId),undefined,{signal}),signal);}
  catch(error){
   indexes.delete(identity,threadId);requestAborted(signal);
   if(error instanceof T3HttpError&&(error.status===401||error.status===403)||error instanceof T3RpcError&&error.kind==='EnvironmentAuthorizationError')throw error;
   // Older servers or an unavailable revision reader can still perform the
   // ordinary canonical read.
  }
  if(access.api.importCacheIdentity!==identity){indexes.delete(identity,threadId);identity=access.api.importCacheIdentity;}
 }
 const revision=isRecord(head)&&typeof head.revision==='string'?head.revision:undefined;
 if(identity&&revision&&isRecord(head)){
  if(head.threadId!==threadId||head.projectId!==projectId)throw Error('Waiting for the requested T3 thread.');
  const cached=indexes.read(identity,threadId,projectId,revision);if(cached){requestAborted(signal);return cached;}
 }
 let lastProgress='';
 const publish=progress?(snapshot:ThreadSnapshot)=>{
  requestAborted(signal);
  if(snapshot.thread.id!==threadId||snapshot.thread.projectId!==projectId)throw Error('Waiting for the requested T3 thread.');
  const state=snapshotState(snapshot);
  const turnsWithAssistant=new Set<string>();
  for(const message of state.messages)if(message.role==='assistant'&&message.turnId!==null)turnsWithAssistant.add(message.turnId);
  // The partial tail may expose exact recent roots whose persisted run state
  // is known. Missing older lifecycle evidence must wait for complete history.
  const runs=importRuns({...state,historyComplete:true}).filter(run=>availableImportRun(run)&&state.turns?.[run.turnId!]?.messageId===run.messageId&&(run.status==='Running'||turnsWithAssistant.has(run.turnId!)));
  const signature=JSON.stringify(runs.map(run=>[run.messageId,run.turnId,run.status]));if(signature===lastProgress)return;lastProgress=signature;
  for(const run of runs)setRunHistory(run,{snapshot,state});
  progress(runs);
 }:undefined;
 const snapshot=await readHistory(access,threadId,projectId,signal,true,undefined,publish);
 const state=snapshotState(snapshot);
 const runs=importRuns(state).filter(availableImportRun).map(run=>{setRunHistory(run,{snapshot,state});return run;});
 if(identity&&revision&&access.api.importCacheIdentity===identity)indexes.remember(identity,threadId,projectId,revision,runs,snapshot);
 return runs;
}

export async function readImportRun(access:ThreadAccess,threadId:string,projectId:string,runId:string,options:{preview?:boolean;signal?:AbortSignal;firstPageOnly?:boolean;selected?:ImportRun}={}){
 const {preview=false,signal,firstPageOnly=false,selected}=options;
 requestAborted(signal);
 const cached=selected?getRunHistory(selected):undefined;
 // Paint the canonical answer read for this exact selection. Checked saving
 // still waits for a fresh authoritative read of the incomplete registration.
 const reusable=selected&&cached&&firstPageOnly&&selected.turnId===runId&&cached.snapshot.thread.id===threadId&&cached.snapshot.thread.projectId===projectId
  ? {selected,cached,answerIds:new Set(inlineTurnMessages(cached.state,runId).map(message=>message.id))}
  : undefined;
 let snapshot=reusable
  ? {...reusable.cached.snapshot,page:{hasMore:true},thread:{...reusable.cached.snapshot.thread,
    // Initial presentation needs the exact selected root and final prose.
    // Earlier progress arrives with the fresh selected history; it must not
    // make the native editor parse hundreds of paragraphs before first paint.
    messages:reusable.cached.snapshot.thread.messages.filter(message=>message.id===reusable.selected.messageId||reusable.answerIds.has(message.id)),
    activities:reusable.cached.snapshot.thread.activities.filter(activity=>activity.turnId===runId)}}
  : await readHistory(access,threadId,projectId,signal,preview||firstPageOnly,preview||firstPageOnly?undefined:runId);
 let state=snapshotState(snapshot);
 // Older pages carry exact message/run bindings but may omit the recent-run
 // table entry. Preserve the lifecycle proved by the complete conversation;
 // the deliberately partial registration still cannot authorize a save.
 if(!state.turns?.[runId]){
  const proof=importRuns(reusable?reusable.cached.state:state).find(run=>run.turnId===runId&&availableImportRun(run));
  if(proof?.turn){state={...state,turns:{...state.turns,[runId]:proof.turn}};snapshot={...snapshot,thread:{...snapshot.thread,turns:state.turns}};}
 }
 if(!state.messages.some(message=>message.turnId===runId)&&!state.turns?.[runId])throw Error('T3 did not return the selected response.');
 return {snapshot,state};
}

export async function readImportPreview(access:ThreadAccess,threadId:string,projectId:string,run:ImportRun,environmentId:string,signal?:AbortSignal){
 const state=getRunHistory(run)?.state??(await readImportRun(access,threadId,projectId,run.turnId!,{preview:true,signal})).state;
 requestAborted(signal);
 return importRunPreview(state,run,environmentId,threadId);
}

export interface ImportRunBatch {
  readonly loaded:boolean;
  noteRemembered:boolean;
  readRun(access:ThreadAccess,threadId:string,projectId:string,runId:string,options?:{signal?:AbortSignal;upcomingRunIds?:readonly string[]}):Promise<{snapshot:ThreadSnapshot;state:InlineThreadState}>;
  dispose():void;
}

interface BatchHistoryIndex {
  fullSnapshot:ThreadSnapshot;
  fullState:InlineThreadState;
  provedTurns:Map<string,InlineTurn>;
  userMessages:InlineMessage[];
  userByTurnId:Map<string,InlineMessage[]>;
  nonUserByTurnId:Map<string,InlineMessage[]>;
  activitiesByTurnId:Map<string|null,InlineActivity[]>;
  linkedTurns:Set<string>;
  hasGlobalQuestion:boolean;
  latestTurnBoundaryUser?:InlineMessage;
  messageOrder:Map<string,number>;
}

function buildBatchHistoryIndex(fullSnapshot:ThreadSnapshot):BatchHistoryIndex {
  const fullState=snapshotState(fullSnapshot);
  const provedTurns=new Map<string,InlineTurn>();
  for(const run of importRuns(fullState))if(availableImportRun(run)&&run.turnId&&run.turn)provedTurns.set(run.turnId,run.turn);
  const userMessages:InlineMessage[]=[];
  const userByTurnId=new Map<string,InlineMessage[]>();
  const nonUserByTurnId=new Map<string,InlineMessage[]>();
  const messageOrder=new Map<string,number>();
  const latest=fullSnapshot.thread.latestTurn;
  let latestTurnBoundaryUser:InlineMessage|undefined;
  for(let i=0;i<fullSnapshot.thread.messages.length;i++){
    const message=fullSnapshot.thread.messages[i];
    messageOrder.set(message.id,i);
    if(message.role==='user'){
      userMessages.push(message);
      if(message.turnId!==null){
        const list=userByTurnId.get(message.turnId);
        if(list)list.push(message);else userByTurnId.set(message.turnId,[message]);
      }
      if(!latestTurnBoundaryUser&&latest&&message.turnId===latest.turnId&&message.createdAt===latest.requestedAt)latestTurnBoundaryUser=message;
    }else if(message.turnId!==null){
      const list=nonUserByTurnId.get(message.turnId);
      if(list)list.push(message);else nonUserByTurnId.set(message.turnId,[message]);
    }
  }
  const activitiesByTurnId=new Map<string|null,InlineActivity[]>();
  const linkedTurns=new Set<string>();
  let hasGlobalQuestion=false;
  for(const activity of fullSnapshot.thread.activities){
    const list=activitiesByTurnId.get(activity.turnId);
    if(list)list.push(activity);else activitiesByTurnId.set(activity.turnId,[activity]);
    if(activity.kind==='user-input.requested'){
      if(activity.turnId===null)hasGlobalQuestion=true;
      else linkedTurns.add(activity.turnId);
    }
  }
  const turns=turnsFor(fullState),turnList=Object.values(turns);
  const turnByMessageId=new Map<string,InlineTurn>();
  for(const turn of turnList)if(turn.messageId&&!turnByMessageId.has(turn.messageId))turnByMessageId.set(turn.messageId,turn);
  for(const turn of turnList){
    if(turn.state==='error')linkedTurns.add(turn.turnId);
    if(turn.delegatedParentRunId){linkedTurns.add(turn.turnId);linkedTurns.add(turn.delegatedParentRunId);}
    const deliveryId=turn.delegatedCompletion?.delivery?.messageId;
    const target=deliveryId?turnByMessageId.get(deliveryId):undefined;
    if(target){linkedTurns.add(turn.turnId);linkedTurns.add(target.turnId);}
  }
  for(const handoff of Object.values(fullState.worktreeHandoffs??{})){
    linkedTurns.add(handoff.sourceTurnId);
    if(handoff.turnId)linkedTurns.add(handoff.turnId);
  }
  for(const child of Object.values(fullState.subagents??{}))if(child.origin==='app_owned'&&child.completionWake==='always'){
    linkedTurns.add(child.runId);
    if(child.completionDelivery?.observedByRunId)linkedTurns.add(child.completionDelivery.observedByRunId);
  }
  return {fullSnapshot,fullState,provedTurns,userMessages,userByTurnId,nonUserByTurnId,activitiesByTurnId,linkedTurns,hasGlobalQuestion,latestTurnBoundaryUser,messageOrder};
}

function finalAssistantForTurn(index:BatchHistoryIndex,turnId:string):InlineMessage|undefined {
  const nonUser=index.nonUserByTurnId.get(turnId);
  if(!nonUser?.length)return;
  const assistants=nonUser.filter(message=>message.role==='assistant');
  if(!assistants.length)return;
  const turn=index.fullSnapshot.thread.latestTurn?.turnId===turnId?index.fullSnapshot.thread.latestTurn:index.fullSnapshot.thread.turns?.[turnId]??index.provedTurns.get(turnId);
  const finalId=turn?.assistantMessageId;
  let final=assistants.find(message=>message.id===finalId)??assistants.at(-1);
  const completed=Date.parse(turn?.completedAt??'');
  let latest=Date.parse(final?.createdAt??'');
  if(Number.isFinite(completed)&&Number.isFinite(latest))for(const message of assistants){
    const created=Date.parse(message.createdAt??'');
    if(!message.streaming&&created>latest&&created<=completed){final=message;latest=created;}
  }
  return final;
}

function sliceBatchRun(index:BatchHistoryIndex,runId:string):{snapshot:ThreadSnapshot;state:InlineThreadState} {
  const baseThread=index.fullSnapshot.thread;
  const existingTurn=baseThread.turns?.[runId];
  const proofTurn=existingTurn??index.provedTurns.get(runId);
  const hasMessages=index.userByTurnId.has(runId)||index.nonUserByTurnId.has(runId);
  if(!hasMessages&&!proofTurn)throw Error('T3 did not return the selected response.');
  const simpleCompleted=baseThread.protocolVersion===2&&proofTurn?.state==='completed'&&!index.linkedTurns.has(runId)&&!index.hasGlobalQuestion&&!!proofTurn.messageId&&(index.userByTurnId.get(runId)?.some(message=>message.id===proofTurn.messageId)??false);
  let messages:InlineMessage[],activities:InlineActivity[],turns:Record<string,InlineTurn>;
  if(simpleCompleted){
    messages=[...index.userByTurnId.get(runId)??[],...index.nonUserByTurnId.get(runId)??[]];
    if(index.latestTurnBoundaryUser&&index.latestTurnBoundaryUser.turnId!==runId)messages.push(index.latestTurnBoundaryUser);
    messages.sort((a,b)=>(index.messageOrder.get(a.id)??0)-(index.messageOrder.get(b.id)??0));
    const globalActivities=index.activitiesByTurnId.get(null);
    const runActivities=index.activitiesByTurnId.get(runId);
    activities=globalActivities?.length&&runActivities?.length
      ? baseThread.activities.filter(activity=>activity.turnId===null||activity.turnId===runId)
      : runActivities??globalActivities??[];
    turns={[runId]:proofTurn,...(baseThread.latestTurn?{[baseThread.latestTurn.turnId]:baseThread.latestTurn}:{})};
  }else{
    const relevant=new Set<string>(delegatedTurnIds(index.fullState,[runId]));
    for(const id of followInlineQuestions(index.fullState,[...relevant]).turnIds)relevant.add(id);
    for(const id of failedContinuations(index.fullState,[...relevant]).turnIds)relevant.add(id);
    for(const id of delegatedTurnIds(index.fullState,[...relevant]))relevant.add(id);
    messages=[...index.userMessages];
    for(const id of relevant){
      const list=index.nonUserByTurnId.get(id);
      if(list)for(const message of list)messages.push(message);
    }
    messages.sort((a,b)=>(index.messageOrder.get(a.id)??0)-(index.messageOrder.get(b.id)??0));
    const questionRequestIds=new Set<string>();
    for(const activity of baseThread.activities){
      if(activity.kind==='user-input.requested'&&(activity.turnId===null||relevant.has(activity.turnId))&&typeof activity.payload?.requestId==='string'){
        questionRequestIds.add(activity.payload.requestId);
      }
    }
    activities=baseThread.activities.filter(activity=>activity.turnId===null||relevant.has(activity.turnId)||activity.kind==='user-input.resolved'&&typeof activity.payload?.requestId==='string'&&questionRequestIds.has(activity.payload.requestId));
    turns={...baseThread.turns};
    for(const id of relevant)if(!turns[id]){
      const proved=index.provedTurns.get(id);
      if(proved)turns[id]=proved;
    }
  }
  const snapshot:ThreadSnapshot={...index.fullSnapshot,thread:{...baseThread,messages,activities,turns}};
  const state=snapshotState(snapshot);
  if(!state.messages.some(message=>message.turnId===runId)&&!state.turns?.[runId])throw Error('T3 did not return the selected response.');
  return {snapshot,state};
}

/** Share one fresh authoritative full-history read across a multi-run import
 * batch (All runs / Catch up), slicing per-run snapshots with complete history
 * so each run verifies directly via `/api/orchestration/turn-item` instead of
 * re-downloading the entire thread history N times. */
export function createImportBatch():ImportRunBatch {
  let loadPromise:Promise<BatchHistoryIndex>|undefined;
  let loadedKey:string|undefined;
  let loaded=false;
  let disposed=false;
  let stopPrefetch:(()=>void)|undefined;
  const batch:ImportRunBatch={
    get loaded(){return loaded;},
    noteRemembered:false,
    async readRun(access,threadId,projectId,runId,options={}){
      const {signal,upcomingRunIds}=options;
      requestAborted(signal);
      const key=JSON.stringify([threadId,projectId]);
      if(loadedKey!==undefined&&loadedKey!==key)throw Error('Import batch cannot span multiple threads.');
      if(!loadPromise){
        loadedKey=key;
        loadPromise=readHistory(access,threadId,projectId,signal,false,undefined).then(fullSnapshot=>{
          const index=buildBatchHistoryIndex(fullSnapshot);
          loaded=true;
          if(!disposed&&!signal?.aborted&&fullSnapshot.thread.protocolVersion===2){
            const targets:TurnItemPrefetchTarget[]=[];
            for(const candidateId of upcomingRunIds??[runId]){
              const finalTurnId=index.linkedTurns.has(candidateId)?(delegatedTurnIds(index.fullState,[candidateId]).at(-1)??candidateId):candidateId;
              const turn=fullSnapshot.thread.turns?.[finalTurnId]??index.provedTurns.get(finalTurnId);
              if(turn?.state!=='completed')continue;
              const finalMessage=finalAssistantForTurn(index,finalTurnId);
              if(!finalMessage||finalMessage.streaming||!finalMessage.itemId)continue;
              targets.push({threadId,itemId:finalMessage.itemId,...(finalMessage.updatedAt?{revision:finalMessage.updatedAt}:{})});
            }
            if(targets.length)stopPrefetch=prefetchTurnItems(access.api,targets,signal);
          }
          return index;
        });
        loadPromise.catch(()=>{loadPromise=undefined;loadedKey=undefined;loaded=false;});
      }
      const index=await abortableRead(loadPromise,signal);
      return sliceBatchRun(index,runId);
    },
    dispose(){
      disposed=true;
      stopPrefetch?.();
      stopPrefetch=undefined;
    },
  };
  return batch;
}

/** Retain exact catalog roots while selected history loads. Partial state
 * does not authorize a final checked save. */
export function importHistoryState(index:ImportRun[],selected:InlineThreadState,messageId:string){
  const turns:NonNullable<InlineThreadState['turns']>={...selected.turns};
  for(const run of index)if(run.turnId&&run.turn)turns[run.turnId]??=run.turn;
  const present=new Set(selected.messages.map(message=>message.id));
  const rootOrdinals=new Map(index.map(run=>[run.messageId,run.turn?.ordinal]));
  const messages:InlineThreadState['messages']=[...index.filter(run=>!present.has(run.messageId)).map(run=>({id:run.messageId,role:'user' as const,text:run.prompt,turnId:run.turnId??null,streaming:false,createdAt:run.createdAt})),...selected.messages];
  messages.sort((a,b)=>{
    const left=rootOrdinals.get(a.id)??(a.turnId?turns[a.turnId]?.ordinal:undefined),right=rootOrdinals.get(b.id)??(b.turnId?turns[b.turnId]?.ordinal:undefined);
    return (typeof left==='number'&&typeof right==='number'?left-right:0)||compareCreatedAt(a.createdAt,b.createdAt);
  });
  // Availability needs the exact root and lifecycle, not every tool detail.
  // Keep the returned state's incomplete-history flag intact for recovery.
  const run=importRuns({...selected,turns,historyComplete:true,messages:selected.messages.filter(message=>message.role!=='user'||message.id===messageId)}).find(run=>run.messageId===messageId);
  return {state:{...selected,turns,messages},run};
}
