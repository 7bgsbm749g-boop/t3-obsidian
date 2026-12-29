// IndexedDB is local to this Obsidian installation and can hold image requests
// larger than localStorage's typical 5 MiB limit, plus non-extractable DPoP keys.
// Neither requests nor keys are placed in the synced vault.
import {retireSharedStateDatabase,sharedStateDatabase} from './local-state';

/** The system ended the transaction. The storage itself can be healthy. */
class LostTransaction extends Error {}
const ended=(transaction:IDBTransaction,text:string)=>transaction.error?.name==='QuotaExceededError'?Error(text):new LostTransaction(text);
let queue:Promise<unknown>=Promise.resolve();

/** iOS can cancel a transaction, without an error, or lose the connection while Obsidian
 * is in the background. The same operation works after the return, so it runs once more.
 * The queue keeps a repeated write in front of the newer writes. */
function transact<T>(mode:IDBTransactionMode,run:(transaction:IDBTransaction)=>Promise<T>):Promise<T>{
  const attempt=async()=>{
    const db=await sharedStateDatabase();
    try{
      let transaction:IDBTransaction;
      try{transaction=db.transaction('devices',mode);}
      catch(error){throw new LostTransaction(error instanceof Error?error.message:String(error));}
      return await run(transaction);
    }catch(error){if(error instanceof LostTransaction)retireSharedStateDatabase(db);throw error;}
  };
  const work=queue.then(()=>attempt().catch(error=>{if(error instanceof LostTransaction)return attempt();throw error;}));
  queue=work.catch(()=>{});
  return work;
}

export function deviceState<T=unknown>(key:string):Promise<T|undefined>;
export function deviceState(key:string,value:unknown):Promise<void>;
export async function deviceState(key:string, value?:unknown):Promise<unknown> {
  return transact(value===undefined?'readonly':'readwrite',transaction=>new Promise((resolve,reject)=>{
    const store=transaction.objectStore('devices');
    // A failed request always ends its transaction.
    transaction.onabort=()=>reject(ended(transaction,value===undefined?'Cannot access local request storage.':'Cannot save local requests. Free device storage and retry.'));
    const request=value===undefined?store.get(key):store.put(value,key);
    transaction.oncomplete=()=>resolve(value===undefined?request.result as unknown:undefined);
  }));
}

/** Write compatible replicas atomically without coalescing journal boundaries. */
export async function writeDeviceStates(entries:ReadonlyArray<readonly [string,unknown]>):Promise<void>{
  if(!entries.length)return;
  await transact('readwrite',transaction=>new Promise<void>((resolve,reject)=>{
    const store=transaction.objectStore('devices');
    let failure:Error|undefined;
    transaction.oncomplete=()=>resolve();
    transaction.onabort=()=>reject(failure??ended(transaction,'Cannot save local requests. Free device storage and retry.'));
    try{for(const [key,value] of entries)store.put(value,key);}
    catch(error){failure=error instanceof Error?error:Error(String(error));transaction.abort();}
  }));
}

/** Keep bounded private records and their index in one IndexedDB transaction.
 * Pending edits/ambiguous commands are retained until explicitly resolved. */
export async function retainDeviceState(namespace:string,id:string,value:unknown,limits:{records:number;bytes:number;ttl:number},pending=false):Promise<void>{
  const bytes=new TextEncoder().encode(JSON.stringify(value)).length,now=Date.now(),db=await sharedStateDatabase();
  type Entry={id:string;at:number;bytes:number;pending:boolean};
  await new Promise<void>((resolve,reject)=>{
    const transaction=db.transaction('devices','readwrite'),store=transaction.objectStore('devices'),request=store.get(namespace+':index');
    let failure:Error|undefined;
    request.onsuccess=()=>{
      const entries=(request.result??[]) as Entry[];
      const retained=entries.filter(entry=>entry.id!==id&&(entry.pending||now-entry.at<limits.ttl));
      retained.push({id,at:now,bytes,pending});
      if(retained.length>limits.records||retained.reduce((sum,entry)=>sum+entry.bytes,0)>limits.bytes){failure=Error('Private command storage is full. Resolve pending edits or let completed records expire.');transaction.abort();return;}
      for(const entry of entries)if(!retained.some(item=>item.id===entry.id))store.delete(namespace+':'+entry.id);
      store.put(value,namespace+':'+id);store.put(retained,namespace+':index');
    };
    transaction.oncomplete=()=>resolve();transaction.onabort=transaction.onerror=()=>reject(failure??Error('Cannot retain private command state.'));
  });
}
