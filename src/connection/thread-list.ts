import {forEachBounded} from '../shared/bounded-work';
import {isRecord,records} from '../shared/values';
import {T3RequestTimeoutError,acquireT3UnaryRpc} from './t3-rpc';
import {withDeadline} from './t3-api';
import {normalizeV2ShellThread} from './orchestration-v2';
import type {WireThread} from './wire-types';
import type {ThreadAccess} from '../conversations/thread-stream';

export const FULL_THREAD_LIST='/api/orchestration/shell';
/** Every project, and the threads that are live or settled most recently.
 * Servers without this form receive a request for the full list instead. */
export const RECENT_THREAD_LIST=FULL_THREAD_LIST+'?omitIdleSubagents=1&omitOlderSettled=1';
export function supportsRecentThreads(descriptor:unknown):boolean {
  const capabilities=isRecord(descriptor)?descriptor.capabilities:undefined;
  return isRecord(capabilities)&&capabilities.shellThreadFamilies===true&&capabilities.shellOlderSettled===true;
}
/** Only a recent list carries this summary of the threads it leaves out. */
export const omitsThreads=(shell:unknown)=>isRecord(shell)&&isRecord(shell.olderSettled);

type RowAccess=Pick<ThreadAccess,'api'|'origin'>;
/** Above this number, one full list costs less than exact reads. */
const EXACT_ROWS=64;
/** A machine can stop answering without closing the connection. */
const EXACT_READ_MS=15_000;
const FAMILY='orchestration.getThreadFamily';
const normalized=(row:Record<string,unknown>)=>normalizeV2ShellThread(row as unknown as WireThread) as unknown as Record<string,unknown>;
/** Rows of exact threads that a recent list can leave out. Unknown and archived
 * ids are absent. With `refused`, a thread that T3 does not answer for does not
 * end the read of the others. After a time limit, no more threads are asked for. */
export async function readThreadRows(access:RowAccess,ids:readonly string[],signal?:AbortSignal,refused?:(id:string)=>void,exact=true):Promise<Record<string,unknown>[]>{
  if(!ids.length)return [];
  const wanted=new Set(ids),found=new Map<string,Record<string,unknown>>(),failed:string[]=[];let silent=false;
  const limited=<T>(run:(signal:AbortSignal)=>Promise<T>)=>withDeadline(EXACT_READ_MS,()=>new T3RequestTimeoutError(FAMILY,EXACT_READ_MS),run,signal);
  if(!exact||wanted.size>EXACT_ROWS){
    const shell=await access.api(FULL_THREAD_LIST,undefined,signal?{signal}:undefined);
    if(!isRecord(shell)||!Array.isArray(shell.threads))throw Error('T3 returned an invalid thread list.');
    return records(shell.threads).filter(row=>typeof row.id==='string'&&wanted.has(row.id)).map(normalized);
  }
  const rpc=await limited(opening=>acquireT3UnaryRpc(access.api,access.origin,undefined,opening));
  try{
    await forEachBounded([...wanted],2,async threadId=>{
      // One family can answer for several requested threads.
      if(found.has(threadId))return;
      if(silent){failed.push(threadId);return;}
      let family:unknown;
      try{
        family=await limited(()=>rpc.call(FAMILY,{threadId}));
        if(!isRecord(family)||!Array.isArray(family.threads))throw Error('T3 returned an invalid thread family.');
      }catch(error){
        // Only a failure that leaves the connection open belongs to one thread.
        if(!refused||rpc.closed||signal?.aborted)throw error;
        silent||=error instanceof T3RequestTimeoutError;failed.push(threadId);return;
      }
      for(const row of records(family.threads))if(typeof row.id==='string'&&wanted.has(row.id))found.set(row.id,normalized(row));
    });
    for(const id of failed)if(!found.has(id))refused!(id);
    return [...found.values()];
  }finally{rpc.close();}
}

/** A thread list that holds one exact thread, whatever its age. */
export async function readListWithThread(access:RowAccess,threadId:string|undefined,signal?:AbortSignal):Promise<unknown>{
  const shell=await access.api(RECENT_THREAD_LIST,undefined,signal?{signal}:undefined);
  if(!threadId||!isRecord(shell)||!omitsThreads(shell)||records(shell.threads).some(thread=>thread.id===threadId))return shell;
  return {...shell,threads:[...records(shell.threads),...await readThreadRows(access,[threadId],signal)]};
}
