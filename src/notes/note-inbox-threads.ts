import type {ResponseRequest} from '../responses/response-model';
import type {ExplorerResponse} from '../responses/explorer-responses';
import {readInlineSnapshot,type ThreadAccess} from '../conversations/thread-stream';
import type {ThreadTarget} from '../conversations/thread-target';
import type {ThreadDisplay} from '../conversations/thread-display';
import {isRecord} from '../shared/values';
import {displayInboxId,type InboxNote} from './note-inbox';

export interface NoteThreadLinks {targets:ThreadTarget[];complete:boolean}
export interface InboxThreadChangeResult {
  live:Array<ThreadTarget&{minSnapshotSequence?:number}>;
  parked:ThreadTarget[];
}

export const dispatchSequence=(result:unknown):number|undefined=>
  isRecord(result)&&typeof result.sequence==='number'&&Number.isSafeInteger(result.sequence)&&result.sequence>=0?result.sequence:undefined;

function collectThreadTargets(
  note:InboxNote,
  bindings:readonly ResponseRequest[],
  responses:readonly ExplorerResponse[],
  displays:readonly ThreadDisplay[],
  strict:boolean,
):NoteThreadLinks {
  const targets=new Map<string,ThreadTarget>();
  const displayTargets=new Map<string,ThreadTarget>();
  const pathDisplays:ThreadTarget[]=[];
  for(const display of displays){
    if(!display.enabled||display.cancelled)continue;
    const target:ThreadTarget={environmentId:display.environmentId,projectId:display.projectId,threadId:display.threadId};
    for(const destination of display.destinations){
      if(destination.removed)continue;
      displayTargets.set(displayInboxId(display.id,destination.id),target);
      if(note.path&&destination.path===note.path)pathDisplays.push(target);
    }
  }
  let complete=true;
  const record=(target:Partial<ThreadTarget>|undefined)=>{
    if(!target?.environmentId||!target.projectId||!target.threadId){
      if(strict)throw Error('The T3 thread for a stream in this note is unavailable. Reattach that stream before settling the note.');
      complete=false;return;
    }
    const key=JSON.stringify([target.environmentId,target.threadId]),previous=targets.get(key);
    if(previous&&previous.projectId!==target.projectId){
      if(strict)throw Error('The linked T3 thread has conflicting project details.');
      complete=false;return;
    }
    targets.set(key,{environmentId:target.environmentId,projectId:target.projectId,threadId:target.threadId});
  };
  for(const id of note.ids){
    const binding=bindings.find(binding=>binding.id===id),completion=responses.find(response=>response.id===id)?.completion;
    const target=binding?{environmentId:binding.threadEnvironmentId,projectId:binding.projectId,threadId:binding.threadId}:completion??displayTargets.get(id);
    record(target);
  }
  for(const target of pathDisplays)record(target);
  return {targets:[...targets.values()],complete:complete&&targets.size>0};
}

/** Collect linked threads for reconciliation without throwing on incomplete streams. */
export function noteThreadLinks(note:InboxNote,bindings:readonly ResponseRequest[],responses:readonly ExplorerResponse[],displays:readonly ThreadDisplay[]=[]):NoteThreadLinks{
  return collectThreadTargets(note,bindings,responses,displays,false);
}

/** Historical bindings and active stream subscriptions retain their original machine and thread. */
export function inboxThreadTargets(note:InboxNote,bindings:readonly ResponseRequest[],responses:readonly ExplorerResponse[],displays:readonly ThreadDisplay[]=[]):ThreadTarget[]{
  const {targets}=collectThreadTargets(note,bindings,responses,displays,true);
  if(!targets.length)throw Error('This note no longer has a T3 stream.');
  return targets;
}
/** Check every destination first. A failed command never reports a local success.
 * T3 owns actual settlement, permissions, worktree cleanup and reopened state. */
export async function changeInboxThreads(targets:ThreadTarget[],settled:boolean,access:(environmentId:string)=>Promise<ThreadAccess>,check:()=>void,uuid:()=>string):Promise<InboxThreadChangeResult>{
  const connections=new Map<string,ThreadAccess>(),commands:Array<{target:ThreadTarget;entry:ThreadTarget&{minSnapshotSequence?:number}}>=[];
  const live:Array<ThreadTarget&{minSnapshotSequence?:number}>=[],parked:ThreadTarget[]=[];
  for(const target of targets){
    check();let connection=connections.get(target.environmentId);
    if(!connection){connection=await access(target.environmentId);connections.set(target.environmentId,connection);}
    const snapshot=await readInlineSnapshot(connection,target.threadId,target.projectId),{thread}=snapshot;
    check();
    if(thread.deletedAt||thread.archivedAt){parked.push(target);continue;}
    if(settled&&(thread.session?.activeTurnId||thread.latestTurn?.state==='running'||thread.hasPendingApprovals||thread.hasPendingUserInput||thread.backgroundLiveness))throw Error('Wait for the attached T3 threads to finish before settling this note.');
    const entry:ThreadTarget&{minSnapshotSequence?:number}={...target,...(snapshot.snapshotSequence!==undefined?{minSnapshotSequence:snapshot.snapshotSequence}:{})};
    live.push(entry);
    if(!settled||thread.settledOverride!=='settled')commands.push({target,entry});
  }
  for(const {target,entry} of commands){
    check();
    const result:unknown=await connections.get(target.environmentId)!.api('/api/orchestration/dispatch',{type:settled?'thread.settle':'thread.unsettle',commandId:uuid(),threadId:target.threadId,...(!settled?{reason:'user'}:{})});
    const sequence=dispatchSequence(result);
    if(sequence!==undefined)entry.minSnapshotSequence=sequence;
    else if(entry.minSnapshotSequence!==undefined)entry.minSnapshotSequence+=1;
  }
  return {live,parked};
}
