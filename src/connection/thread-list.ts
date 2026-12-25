import {forEachBounded} from '../shared/bounded-work';
import {isRecord,records} from '../shared/values';
import {acquireT3UnaryRpc} from './t3-rpc';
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
/** Rows of exact threads that a recent list can leave out. Unknown ids are absent. */
export async function readThreadRows(access:RowAccess,ids:readonly string[],signal?:AbortSignal):Promise<Record<string,unknown>[]>{
  if(!ids.length)return [];
  const wanted=new Set(ids),found=new Map<string,Record<string,unknown>>();
  if(wanted.size>EXACT_ROWS){
    const shell=await access.api(FULL_THREAD_LIST,undefined,signal?{signal}:undefined);
    if(!isRecord(shell)||!Array.isArray(shell.threads))throw Error('T3 returned an invalid thread list.');
    return records(shell.threads).filter(row=>typeof row.id==='string'&&wanted.has(row.id));
  }
  const rpc=await acquireT3UnaryRpc(access.api,access.origin,undefined,signal);
  try{
    await forEachBounded([...wanted],2,async threadId=>{
      // One family can answer for several requested threads.
      if(found.has(threadId))return;
      const family=await rpc.call('orchestration.getThreadFamily',{threadId});
      if(!isRecord(family)||!Array.isArray(family.threads))throw Error('T3 returned an invalid thread family.');
      for(const row of records(family.threads))if(typeof row.id==='string'&&wanted.has(row.id))found.set(row.id,row);
    });
    return [...found.values()];
  }finally{rpc.close();}
}

/** A thread list that holds one exact thread, whatever its age. */
export async function readListWithThread(access:RowAccess,threadId:string|undefined,signal?:AbortSignal):Promise<unknown>{
  const shell=await access.api(RECENT_THREAD_LIST,undefined,signal?{signal}:undefined);
  if(!threadId||!isRecord(shell)||!omitsThreads(shell)||records(shell.threads).some(thread=>thread.id===threadId))return shell;
  return {...shell,threads:[...records(shell.threads),...await readThreadRows(access,[threadId],signal)]};
}
