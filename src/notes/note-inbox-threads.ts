import type {ResponseRequest} from '../responses/response-model';
import type {ExplorerResponse} from '../responses/explorer-responses';
import {PendingThreadError,type ThreadAccess} from '../conversations/thread-stream';
import type {ThreadTarget} from '../conversations/thread-target';
import {normalizeV2Snapshot} from '../connection/orchestration-v2';
import {readMetadataSnapshot} from '../connection/wire-readers';
import {forEachBounded} from '../shared/bounded-work';
import {T3HttpError} from '../conversations/thread-access-cache';
import type {InboxNote} from './note-inbox';

const INBOX_THREAD_CONCURRENCY=4;

/** Historical bindings retain the original machine and thread, even after Stop. */
export function inboxThreadTargets(note:InboxNote,bindings:readonly ResponseRequest[],responses:readonly ExplorerResponse[]):ThreadTarget[]{
  const targets=new Map<string,ThreadTarget>();
  for(const id of note.ids){
    const binding=bindings.find(binding=>binding.id===id),completion=responses.find(response=>response.id===id)?.completion;
    const target=binding?{environmentId:binding.threadEnvironmentId,projectId:binding.projectId,threadId:binding.threadId}:completion;
    if(!target?.environmentId||!target.projectId||!target.threadId)throw Error('The T3 thread for a stream in this note is unavailable. Reattach that stream before settling the note.');
    const key=JSON.stringify([target.environmentId,target.threadId]),previous=targets.get(key);
    if(previous&&previous.projectId!==target.projectId)throw Error('The linked T3 thread has conflicting project details.');
    targets.set(key,{environmentId:target.environmentId,projectId:target.projectId,threadId:target.threadId});
  }
  if(!targets.size)throw Error('This note no longer has a T3 stream.');
  return [...targets.values()];
}
async function readInboxThread(connection:ThreadAccess,target:ThreadTarget){
  const raw=await connection.api(`/api/orchestration/threads/${encodeURIComponent(target.threadId)}?controlOnly=true`).catch((error:unknown)=>{
    if(error instanceof T3HttpError&&error.status===404)throw new PendingThreadError(target.threadId);
    throw error;
  });
  const {thread}=readMetadataSnapshot(normalizeV2Snapshot(raw));
  if(thread.id!==target.threadId||target.projectId&&thread.projectId!==target.projectId)throw Error('Waiting for the requested T3 thread.');
  return thread;
}
/** Check every destination first. A failed command never reports a local success.
 * T3 owns actual settlement, permissions, worktree cleanup and reopened state. */
export async function changeInboxThreads(targets:ThreadTarget[],settled:boolean,access:(environmentId:string)=>Promise<ThreadAccess>,check:()=>void,uuid:()=>string,onDispatchStart?:()=>void){
  const connections=new Map<string,Promise<ThreadAccess>>();
  const connectionFor=(environmentId:string)=>{
    let pending=connections.get(environmentId);
    if(!pending){pending=access(environmentId);connections.set(environmentId,pending);}
    return pending;
  };
  const checked:Array<{target:ThreadTarget;connection:ThreadAccess}|undefined>=Array.from({length:targets.length});
  await forEachBounded(targets.map((target,index)=>({target,index})),INBOX_THREAD_CONCURRENCY,async({target,index})=>{
    check();
    const connection=await connectionFor(target.environmentId);
    const thread=await readInboxThread(connection,target);
    check();
    if(thread.deletedAt||thread.archivedAt)return;
    if(settled&&(thread.session?.activeTurnId||thread.latestTurn?.state==='running'||thread.hasPendingApprovals||thread.hasPendingUserInput||thread.backgroundLiveness))throw Error('Wait for the attached T3 threads to finish before settling this note.');
    if(!settled||thread.settledOverride!=='settled')checked[index]={target,connection};
  });
  const commands=checked.filter((entry):entry is {target:ThreadTarget;connection:ThreadAccess}=>entry!==undefined);
  if(!commands.length)return;
  check();
  onDispatchStart?.();
  let firstError:unknown,failed=false;
  await forEachBounded(commands,INBOX_THREAD_CONCURRENCY,async({target,connection})=>{
    if(failed)return;
    try{
      await connection.api('/api/orchestration/dispatch',{type:settled?'thread.settle':'thread.unsettle',commandId:uuid(),threadId:target.threadId,...(!settled?{reason:'user'}:{})});
    }catch(error){
      if(!failed){failed=true;firstError=error;}
    }
  });
  if(failed)throw firstError;
}
