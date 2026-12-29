import type {TurnStartCommand} from '../connection/send-contracts';
import type {WireThread} from '../connection/wire-types';
import {isRecord} from '../shared/values';

export interface ThreadTarget {threadId:string;projectId:string;environmentId:string}
export const threadTargetKey=(target:ThreadTarget)=>JSON.stringify([target.environmentId,target.projectId,target.threadId]);
export interface ThreadChoice {id:string;projectId:string;title:string;updatedAt:string;status:'Active'|'Idle';branch?:string;lineage?:{relationshipToParent?:string;sideChat?:boolean}}
export interface ThreadSummary {
  id:string;projectId:string;title?:string;updatedAt?:string;archivedAt?:string|null;deletedAt?:string|null;
  branch?:string;runtimeMode?:string;interactionMode?:string;hasPendingApprovals?:boolean;hasPendingUserInput?:boolean;
  session?:{activeTurnId?:string|null;status?:string;runtimeMode?:string};
  latestTurn?:{turnId?:string;state?:string};
  lineage?:{relationshipToParent?:string;sideChat?:boolean};
}
function threadSummary(value:unknown):Partial<ThreadSummary>{
  // Read-only state checks accept absent metadata. Mutation callers verify the
  // exact thread/project identity before they use this contract.
  return isRecord(value)?value:{};
}
const v2ActiveStatus=(status:string)=>status==='preparing'||status==='starting'||status==='running'||status==='waiting';
export const compareUpdatedAtDesc=(a:string,b:string)=>a<b?1:a>b?-1:0;
export function projectThreads(value:unknown,projectId:string):ThreadChoice[]{
  if(!isRecord(value)||!Array.isArray(value.threads))throw Error('T3 returned an invalid thread list.');
  const candidates:unknown[]=value.threads,result:ThreadChoice[]=[];
  for(let i=0;i<candidates.length;i++){
    const candidate=candidates[i];
    if(!isRecord(candidate))continue;
    const thread=candidate as Partial<ThreadSummary>;
    if(thread.projectId!==projectId||thread.archivedAt||thread.deletedAt||typeof thread.id!=='string'||typeof thread.title!=='string')continue;
    result.push({...thread,id:thread.id,projectId:thread.projectId,title:thread.title,updatedAt:typeof thread.updatedAt==='string'?thread.updatedAt:'',status:threadIsActive(thread)?'Active':'Idle'});
  }
  result.sort((a,b)=>compareUpdatedAtDesc(a.updatedAt,b.updatedAt));
  return result;
}
export function threadIsActive(value:unknown):boolean {
  const thread=threadSummary(value);
  const sessionStatus=thread.session?.status,turnState=thread.latestTurn?.state;
  if(Boolean(thread.session?.activeTurnId)
    || sessionStatus==='running'||sessionStatus==='starting'
    || turnState==='running'||turnState==='starting'
    || thread.hasPendingApprovals===true||thread.hasPendingUserInput===true)return true;
  if(thread.session===undefined&&thread.latestTurn===undefined&&thread.hasPendingApprovals===undefined&&thread.hasPendingUserInput===undefined&&Object.hasOwn(thread,'activeRunId')){
    const wire=thread as Partial<WireThread>;
    if(wire.activeRunId&&v2ActiveStatus(wire.activityRunStatus??wire.status??''))return true;
    if(wire.latestRunId&&v2ActiveStatus(wire.status??''))return true;
    if(wire.pendingRuntimeRequest)return true;
  }
  return false;
}

/** Only exact retained run bindings permit extending the selected response. */
export function responseOwnsActiveTurn(value:unknown,response:{turnId?:string;turnIds?:string[]}|undefined):boolean{
  const thread=threadSummary(value);
  const latestState=thread.latestTurn?.state;
  const active=thread.session?.activeTurnId??(latestState==='running'||latestState==='starting'?thread.latestTurn?.turnId:undefined);
  return typeof active==='string'&&!!response&&(response.turnId===active||response.turnIds?.includes(active)===true);
}

/** Existing conversations keep their model, permissions, and interaction mode. */
export function existingThreadTurn<M>(value:unknown,target:{threadId:string;projectId:string},commandId:string,message:M):TurnStartCommand<M>{
  const thread=threadSummary(value);
  if(thread.id!==target.threadId||thread.projectId!==target.projectId||thread.archivedAt||thread.deletedAt)throw Error('The selected thread is no longer available in the linked project. Choose a thread again.');
  if(thread.hasPendingApprovals||thread.hasPendingUserInput)throw Error('This thread is waiting for approval or input. Resolve an approval in T3, or answer its question in the composer, before sending the note.');
  return {type:'thread.turn.start',commandId,threadId:thread.id,message,runtimeMode:thread.session?.runtimeMode??thread.runtimeMode??'approval-required',interactionMode:thread.interactionMode??'default',createdAt:new Date().toISOString()};
}
