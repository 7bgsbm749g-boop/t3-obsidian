import type {ResponseRequest} from '../responses/response-model';
import type {ExplorerResponse} from '../responses/explorer-responses';
import {PendingThreadError,type ThreadAccess} from '../conversations/thread-stream';
import type {ThreadTarget} from '../conversations/thread-target';
import {isRecord} from '../shared/values';
import {normalizeV2Snapshot} from '../connection/orchestration-v2';
import {readMetadataSnapshot} from '../connection/wire-readers';
import {forEachBounded} from '../shared/bounded-work';
import {T3HttpError} from '../conversations/thread-access-cache';
import type {InboxNote} from './note-inbox';

const INBOX_THREAD_CONCURRENCY=4;

export interface NoteThreadLinks {targets:ThreadTarget[];complete:boolean}
export interface NoteThreadIndex {
  bindings:Map<string,ResponseRequest>;
  responses:Map<string,ExplorerResponse>;
}
export interface InboxThreadChangeResult {
  live:Array<ThreadTarget&{minSnapshotSequence?:number}>;
  parked:ThreadTarget[];
}

export const dispatchSequence=(result:unknown):number|undefined=>
  isRecord(result)&&typeof result.sequence==='number'&&Number.isSafeInteger(result.sequence)&&result.sequence>=0?result.sequence:undefined;

/** Pre-index bindings and responses by stream ID for O(1) lookups across many notes. */
export function createNoteThreadIndex(
  bindings:readonly ResponseRequest[],
  responses:readonly ExplorerResponse[],
):NoteThreadIndex {
  const byBinding=new Map<string,ResponseRequest>();
  for(const binding of bindings)if(!byBinding.has(binding.id))byBinding.set(binding.id,binding);
  const byResponse=new Map<string,ExplorerResponse>();
  for(const response of responses)if(!byResponse.has(response.id))byResponse.set(response.id,response);
  return {bindings:byBinding,responses:byResponse};
}

function collectThreadTargets(
  note:InboxNote,
  index:NoteThreadIndex,
  strict:boolean,
):NoteThreadLinks {
  let first:ThreadTarget|undefined;
  let targets:Map<string,ThreadTarget>|undefined;
  let complete=true;
  const record=(target:Partial<ThreadTarget>|undefined)=>{
    if(!target?.environmentId||!target.projectId||!target.threadId){
      if(strict)throw Error('The T3 thread for a stream in this note is unavailable. Reattach that stream before settling the note.');
      complete=false;return;
    }
    if(!first){
      first={environmentId:target.environmentId,projectId:target.projectId,threadId:target.threadId};
      return;
    }
    if(!targets){
      if(first.environmentId===target.environmentId&&first.threadId===target.threadId){
        if(first.projectId!==target.projectId){
          if(strict)throw Error('The linked T3 thread has conflicting project details.');
          complete=false;
        }
        return;
      }
      targets=new Map<string,ThreadTarget>();
      targets.set(JSON.stringify([first.environmentId,first.threadId]),first);
    }
    const key=JSON.stringify([target.environmentId,target.threadId]),previous=targets.get(key);
    if(previous&&previous.projectId!==target.projectId){
      if(strict)throw Error('The linked T3 thread has conflicting project details.');
      complete=false;return;
    }
    targets.set(key,{environmentId:target.environmentId,projectId:target.projectId,threadId:target.threadId});
  };
  for(const id of note.ids){
    const binding=index.bindings.get(id),completion=index.responses.get(id)?.completion;
    const target=binding?{environmentId:binding.threadEnvironmentId,projectId:binding.projectId,threadId:binding.threadId}:completion;
    record(target);
  }
  const list=targets?[...targets.values()]:first?[first]:[];
  return {targets:list,complete:complete&&list.length>0};
}

/** Collect linked threads for reconciliation without throwing on incomplete streams. */
export function noteThreadLinks(
  note:InboxNote,
  bindings:readonly ResponseRequest[],
  responses:readonly ExplorerResponse[],
  index?:NoteThreadIndex,
):NoteThreadLinks{
  return collectThreadTargets(note,index??createNoteThreadIndex(bindings,responses),false);
}

/** Historical bindings retain the original machine and thread, even after Stop. */
export function inboxThreadTargets(
  note:InboxNote,
  bindings:readonly ResponseRequest[],
  responses:readonly ExplorerResponse[],
  index?:NoteThreadIndex,
):ThreadTarget[]{
  const {targets}=collectThreadTargets(note,index??createNoteThreadIndex(bindings,responses),true);
  if(!targets.length)throw Error('This note no longer has a T3 stream.');
  return targets;
}
async function readInboxThread(connection:ThreadAccess,target:ThreadTarget){
  const raw=await connection.api(`/api/orchestration/threads/${encodeURIComponent(target.threadId)}?controlOnly=true`).catch((error:unknown)=>{
    if(error instanceof T3HttpError&&error.status===404)throw new PendingThreadError(target.threadId);
    throw error;
  });
  const snapshot=readMetadataSnapshot(normalizeV2Snapshot(raw)),{thread}=snapshot;
  if(thread.id!==target.threadId||target.projectId&&thread.projectId!==target.projectId)throw Error('Waiting for the requested T3 thread.');
  return snapshot;
}
/** Check every destination first. A failed command never reports a local success.
 * T3 owns actual settlement, permissions, worktree cleanup and reopened state. */
export async function changeInboxThreads(targets:ThreadTarget[],settled:boolean,access:(environmentId:string)=>Promise<ThreadAccess>,check:()=>void,uuid:()=>string,onDispatchStart?:()=>void):Promise<InboxThreadChangeResult>{
  const connections=new Map<string,Promise<ThreadAccess>>();
  const connectionFor=(environmentId:string)=>{
    let pending=connections.get(environmentId);
    if(!pending){pending=access(environmentId);connections.set(environmentId,pending);}
    return pending;
  };
  type CheckedTarget={target:ThreadTarget;connection:ThreadAccess;parked:boolean;entry?:ThreadTarget&{minSnapshotSequence?:number};needsDispatch:boolean};
  const checked:Array<CheckedTarget|undefined>=Array.from({length:targets.length});
  await forEachBounded(targets.map((target,index)=>({target,index})),INBOX_THREAD_CONCURRENCY,async({target,index})=>{
    check();
    const connection=await connectionFor(target.environmentId);
    const snapshot=await readInboxThread(connection,target),{thread}=snapshot;
    check();
    if(thread.deletedAt||thread.archivedAt){checked[index]={target,connection,parked:true,needsDispatch:false};return;}
    if(settled&&(thread.session?.activeTurnId||thread.latestTurn?.state==='running'||thread.hasPendingApprovals||thread.hasPendingUserInput||thread.backgroundLiveness))throw Error('Wait for the attached T3 threads to finish before settling this note.');
    const entry:ThreadTarget&{minSnapshotSequence?:number}={...target,...(snapshot.snapshotSequence!==undefined?{minSnapshotSequence:snapshot.snapshotSequence}:{})};
    checked[index]={target,connection,parked:false,entry,needsDispatch:!settled||thread.settledOverride!=='settled'};
  });
  const live:Array<ThreadTarget&{minSnapshotSequence?:number}>=[],parked:ThreadTarget[]=[];
  const commands:Array<{target:ThreadTarget;connection:ThreadAccess;entry:ThreadTarget&{minSnapshotSequence?:number}}>=[];
  for(const item of checked){
    if(!item)continue;
    if(item.parked){parked.push(item.target);continue;}
    if(item.entry){
      live.push(item.entry);
      if(item.needsDispatch)commands.push({target:item.target,connection:item.connection,entry:item.entry});
    }
  }
  if(!commands.length)return {live,parked};
  check();
  onDispatchStart?.();
  let firstError:unknown,failed=false;
  await forEachBounded(commands,INBOX_THREAD_CONCURRENCY,async({target,connection,entry})=>{
    if(failed)return;
    try{
      const result:unknown=await connection.api('/api/orchestration/dispatch',{type:settled?'thread.settle':'thread.unsettle',commandId:uuid(),threadId:target.threadId,...(!settled?{reason:'user'}:{})});
      const sequence=dispatchSequence(result);
      if(sequence!==undefined)entry.minSnapshotSequence=sequence;
      else if(entry.minSnapshotSequence!==undefined)entry.minSnapshotSequence+=1;
    }catch(error){
      if(!failed){failed=true;firstError=error;}
    }
  });
  if(failed)throw firstError;
  return {live,parked};
}
