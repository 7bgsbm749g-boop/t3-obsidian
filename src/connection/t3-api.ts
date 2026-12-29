import {outgoingMessage,type OutgoingAttachment,type OutgoingMessage} from './send-contracts';
import {readRawSnapshot,readHistory,readThreadList} from './wire-readers';
import type {WireSnapshot,WireMessage,WireTurnItem} from './wire-types';
import {toError,isRecord,isUuid} from '../shared/values';
import {HYDRATE_CONCURRENCY,T3UnaryRpcPool,type T3UnaryRpcOwner,connectT3Rpc,type T3Api,type T3RpcConnection,type SocketFactory} from './t3-rpc';
import {normalizeV2Snapshot,restoreCompactSnapshot,terminal,v2Command} from './orchestration-v2';
import {htmlRenderFromToolItem} from '../responses/html-results';
import {trackWait} from './open-waits';
import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';
import {uploadNoteFiles} from './note-attachment';
import {FULL_THREAD_LIST,readThreadRows} from './thread-list';

const SEND_ACKNOWLEDGEMENT_MS=120_000;
const TURN_ITEM_PREFETCH_CONCURRENCY=6;
const IMPORT_PROGRESS_INTERVAL_MS=100;
const RELEVANT_IMPORT_TYPES=new Set(['user_message','assistant_message','error','approval_request','user_input_request','run_interrupt_request']);
export {SEND_ACKNOWLEDGEMENT_MS};
export interface TurnItemPrefetchTarget {threadId:string;itemId:string;revision?:string}
type TurnItemPrefetcher=(targets:readonly TurnItemPrefetchTarget[],signal?:AbortSignal)=>()=>void;
const TURN_ITEM_PREFETCH=Symbol.for('t3-obsidian.prefetchTurnItems');
type PrefetchableT3Api=T3Api&{[TURN_ITEM_PREFETCH]?:TurnItemPrefetcher};
/** Start a batch-scoped, single-consume prefetch of authoritative turn-item
 * reads over the existing unary RPC pool. Call the returned disposer when the
 * batch ends so unconsumed entries are aborted and removed immediately. */
export function prefetchTurnItems(api:T3Api,targets:readonly TurnItemPrefetchTarget[],signal?:AbortSignal):()=>void {
  return (api as PrefetchableT3Api)[TURN_ITEM_PREFETCH]?.(targets,signal)??(()=>{});
}
const compareCreatedAt=(a?:string,b?:string)=>{const left=a??'',right=b??'';return left<right?-1:left>right?1:0;};
export interface SendTransmission {onMessageSent:()=>void;onThreadCreateSent:()=>void}
export interface T3RequestOptions {beforeThreadCreate?:()=>void|Promise<void>;/** Runs just before a command leaves, and must end first. */beforeCommand?:()=>Promise<void>;beforeSendTransmission?:()=>void;sendPreparationSignal?:AbortSignal;sendTransmission?:SendTransmission;signal?:AbortSignal;compactImport?:boolean;deferHistoricalDetails?:{messageIds:string[];turnIds:string[]};continueHistory?:()=>boolean;onImportSnapshot?:(snapshot:import('./wire-types').ThreadSnapshot)=>void}
export type AbortableT3Api=(path:string,payload?:unknown,options?:T3RequestOptions)=>Promise<unknown>;

export function cancelledRequest(message='Request cancelled.'):Error{return new DOMException(message,'AbortError');}
export function requestAborted(signal?:AbortSignal){if(signal?.aborted)throw toError(signal.reason??cancelledRequest());}
/** Cancellation of a read never authorizes another mutation. */
export function abortableRead<T>(work:Promise<T>,signal?:AbortSignal):Promise<T>{
  if(!signal)return work;
  return new Promise((resolve,reject)=>{
    const cancel=()=>{cleanup();reject(toError(signal.reason??cancelledRequest()));};
    const cleanup=()=>signal.removeEventListener('abort',cancel);
    work.then(value=>{cleanup();signal.aborted?cancel():resolve(value);},error=>{cleanup();reject(toError(error));});
    if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
  });
}

/** Run work with a time limit. Work that ignores its signal is left behind. */
export async function withDeadline<T>(milliseconds:number,expired:()=>Error,run:(signal:AbortSignal)=>Promise<T>,parent?:AbortSignal):Promise<T>{
  const controller=new AbortController(),cancel=()=>controller.abort(parent?.reason);
  if(parent?.aborted)cancel();else parent?.addEventListener('abort',cancel,{once:true});
  const timer=scheduleTimeout(()=>controller.abort(expired()),milliseconds);
  try{requestAborted(controller.signal);return await abortableRead(Promise.resolve().then(()=>{requestAborted(controller.signal);return run(controller.signal);}),controller.signal);}
  finally{cancelTimeout(timer);parent?.removeEventListener('abort',cancel);}
}

/** All wire mutations use v2 RPC (projects have their own HTTP API). The old
 * path is an internal routing key for durable plugin commands, never sent. */
export function t3Api(raw:AbortableT3Api,origin:string,makeSocket?:SocketFactory,validUntil=Infinity,sharedUnary?:T3UnaryRpcOwner,exactThreads=false):T3Api {
  const unary=sharedUnary?.connection(raw,origin,makeSocket,validUntil)??new T3UnaryRpcPool(raw,origin,makeSocket,undefined,validUntil);
  const rowAccess={origin,api:Object.assign((path:string,payload?:unknown,options?:T3RequestOptions)=>raw(path,payload,options),{acquireUnaryRpc:(signal?:AbortSignal)=>unary.acquire(signal)})};
  const unaryCall=async(tag:string,input:unknown,signal?:AbortSignal)=>{const rpc=await unary.acquire(signal);try{return await rpc.call(tag,input);}finally{rpc.close();}};
  const outputs=new Map<string,WireTurnItem>();
  const outputSizes=new Map<string,number>();let outputCharacters=0;
  const senderTitles=new Map<string,{title?:string;absentUntil?:number}>();let senderRefresh=-Infinity;
  const prefetchedTurnItems=new Map<string,Promise<unknown>>();
  const turnItemKey=(threadId:string,itemId:string,revision?:string)=>JSON.stringify([threadId,itemId,revision??null]);
  const startTurnItemPrefetch:TurnItemPrefetcher=(targets,signal)=>{
    if(!targets.length||signal?.aborted)return ()=>{};
    const controller=new AbortController();
    const cancel=()=>controller.abort(signal?.reason??cancelledRequest());
    signal?.addEventListener('abort',cancel,{once:true});
    const owned=new Map<string,Promise<unknown>>();
    const queued:Array<{key:string;promise:Promise<unknown>;payload:{threadId:string;itemId:string;revision?:string};resolve:(value:unknown)=>void;reject:(error:unknown)=>void}>=[];
    for(const target of targets){
      const key=turnItemKey(target.threadId,target.itemId,target.revision);
      if(prefetchedTurnItems.has(key))continue;
      let resolve!:(value:unknown)=>void,reject!:(error:unknown)=>void;
      const promise=new Promise<unknown>((res,rej)=>{resolve=res;reject=rej;});
      promise.catch(()=>{});
      prefetchedTurnItems.set(key,promise);
      owned.set(key,promise);
      queued.push({key,promise,payload:{threadId:target.threadId,itemId:target.itemId,...(target.revision?{revision:target.revision}:{})},resolve,reject});
    }
    let cursor=0;
    const worker=async()=>{
      while(!controller.signal.aborted){
        const entry=queued[cursor++];if(!entry)return;
        try{
          const result=await unaryCall('orchestration.getTurnItem',entry.payload,controller.signal);
          entry.resolve(isRecord(result)?result.item:undefined);
        }catch(error){
          // Evict failed prefetches immediately so a transient socket error
          // never fails bystander runs; any live waiter still sees the error.
          if(prefetchedTurnItems.get(entry.key)===entry.promise)prefetchedTurnItems.delete(entry.key);
          entry.reject(error);
        }
      }
    };
    const count=Math.min(TURN_ITEM_PREFETCH_CONCURRENCY,queued.length);
    for(let i=0;i<count;i++)void worker();
    return ()=>{
      signal?.removeEventListener('abort',cancel);
      controller.abort(cancelledRequest());
      for(const [key,promise] of owned)if(prefetchedTurnItems.get(key)===promise)prefetchedTurnItems.delete(key);
      for(let i=cursor;i<queued.length;i++)queued[i].reject(cancelledRequest());
    };
  };
  async function mutate(options:T3RequestOptions|undefined,run:(rpc:T3RpcConnection,submit:T3RpcConnection['call'])=>Promise<unknown>){
    const signal=options?.signal;
    if(!options?.sendTransmission){
      const rpc=await unary.acquire(signal);
      try{return await run(rpc,(tag,payload)=>{requestAborted(signal);return rpc.call(tag,payload);});}finally{rpc.close();}
    }
    // An explicit send owns its connection. Background verification or
    // credential renewal can retire the read pool while this call is active.
    const isolated=new T3UnaryRpcPool(raw,origin,makeSocket);
    const controller=new AbortController(),authority=options.sendPreparationSignal;
    const cancelRequest=()=>controller.abort(signal?.reason);
    const cancelPreparation=()=>controller.abort(authority?.reason);
    const expired=()=>Error('The T3 pairing session expired before sending.');
    let expiry:TimerHandle|undefined,acknowledgement:TimerHandle|undefined,wait:ReturnType<typeof trackWait>|undefined;
    const expire=()=>{
      const remaining=validUntil-Date.now();
      if(remaining<=0)controller.abort(expired());
      else expiry=scheduleTimeout(expire,Math.min(remaining,2_147_483_647));
    };
    const finishPreparation=()=>{cancelTimeout(expiry);expiry=undefined;authority?.removeEventListener('abort',cancelPreparation);};
    const checkTransmission=()=>{
      requestAborted(controller.signal);
      if(Date.now()>=validUntil)throw expired();
      options.beforeSendTransmission?.();
    };
    try{
      if(signal?.aborted)cancelRequest();else signal?.addEventListener('abort',cancelRequest,{once:true});
      if(authority?.aborted)cancelPreparation();else authority?.addEventListener('abort',cancelPreparation,{once:true});
      if(Number.isFinite(validUntil))expire();
      checkTransmission();
      const rpc=await isolated.acquire(controller.signal);
      try{
        checkTransmission();
        return await abortableRead(run(rpc,(tag,payload,onSent)=>{
          checkTransmission();
          // Bound the confirmation wait separately from credential lifetime.
          // The caller can recover a transmitted command without replaying it.
          return rpc.call(tag,payload,()=>{
            finishPreparation();
            acknowledgement=scheduleTimeout(()=>controller.abort(Error('Timed out waiting for the T3 acknowledgement.')),SEND_ACKNOWLEDGEMENT_MS);
            wait=trackWait(reason=>controller.abort(reason));
            onSent?.();
          });
        }),controller.signal);
      }finally{rpc.close();}
    }finally{
      finishPreparation();
      cancelTimeout(acknowledgement);wait?.done();
      signal?.removeEventListener('abort',cancelRequest);
      isolated.dispose();
    }
  }
  async function persistAttachments<T extends OutgoingMessage>(rpc:T3RpcConnection,threadId:string,sent:T){
    // Note files first, on their own connection: a failed note upload leaves
    // the note out, never the message or the send connection.
    const createUrl=(input:unknown)=>unaryCall('attachments.createUploadUrl',input);
    const message=await uploadNoteFiles(sent,createUrl,origin);
    const uploads=message.attachments.filter(a=>typeof a.dataUrl==='string');
    if(!uploads.length)return message;
    const result=await rpc.call('assets.persistChatAttachments',{threadId,messageId:message.messageId,attachments:uploads});
    if(!isRecord(result)||!Array.isArray(result.attachments)||result.attachments.length!==uploads.length)throw Error('T3 did not confirm the image upload.');
    const stored:unknown[]=result.attachments;
    const attachments=stored.map(value=>{if(!isRecord(value)||typeof value.id!=='string')throw Error('T3 did not confirm an image upload identity.');return value as unknown as OutgoingAttachment;});
    const ids=new Map(uploads.map((a,i)=>[a.id,attachments[i].id]));let index=0;
    return {...message,attachments:message.attachments.map(a=>typeof a.dataUrl==='string'?attachments[index++]:a),
      ...(message.context?.records?{context:{...message.context,records:message.context.records.map(r=>({...r,...(typeof r.attachmentId==='string'&&ids.has(r.attachmentId)?{attachmentId:ids.get(r.attachmentId)}:{})}))}}:{})};
  }
  async function senderMessages(snapshot:WireSnapshot,refresh:boolean,signal?:AbortSignal){
    const messages=snapshot.projection.messages;
    const ids=[...new Set<string>(messages.filter(m=>m.createdBy==='agent'&&isUuid(m.senderThreadId)).map(m=>m.senderThreadId!))].slice(-256);
    // Each read of an archived sender costs one request for its whole family.
    const now=Date.now(),age=now-senderRefresh,asked=ids.filter(id=>(senderTitles.get(id)?.absentUntil??0)<=now);
    if(refresh&&asked.length&&(age>=30_000||age>=1000&&asked.some(id=>!senderTitles.has(id)))){
      senderRefresh=now;const refused=new Set<string>();
      try{
        // Exact rows resolve sender IDs without reading other conversations.
        // Servers without them resolve the same IDs from the whole list.
        const shell:unknown=await abortableRead(exactThreads?readThreadRows(rowAccess,asked,signal,id=>refused.add(id)).then(threads=>({threads})):raw(FULL_THREAD_LIST,undefined,{signal}),signal);
        if(isRecord(shell)&&Array.isArray(shell.threads)){
          const threads=readThreadList({threads:[...(shell.threads as unknown[]),...(Array.isArray(shell.archivedThreads)?shell.archivedThreads as unknown[]:[])]});
          const threadsById=new Map<string,(typeof threads)[number]>();
          for(const thread of threads)if(!threadsById.has(thread.id))threadsById.set(thread.id,thread);
          for(const id of asked){
            const known=senderTitles.get(id),sender=threadsById.get(id),title=sender?.title;
            senderTitles.delete(id);
            senderTitles.set(id,refused.has(id)?known??{}:!sender?{absentUntil:now+300_000}:typeof title==='string'&&title.trim()&&title.length<=160?{title}:{});
          }
          while(senderTitles.size>256)senderTitles.delete(senderTitles.keys().next().value!);
        }
      }catch{requestAborted(signal);/* Missing sender metadata must not block reply recovery. */}
    }
    return messages.map(m=>m.createdBy==='agent'&&isUuid(m.senderThreadId)?{...m,senderThreadTitle:senderTitles.get(m.senderThreadId)?.title??m.senderThreadTitle}:m);
  }
  async function hydrate(snapshot:WireSnapshot,deferred?:T3RequestOptions['deferHistoricalDetails'],signal?:AbortSignal){
    const messages=await senderMessages(snapshot,!deferred,signal);requestAborted(signal);
    const items=snapshot.projection.turnItems??[];
    const omitted=items.filter(i=>i.outputOmitted===true);
    // Handoff results can precede a long resumed run. Retain their lifecycle
    // proof independently of the recent tool-detail window.
    // Only known terminal historical runs have optional display output. Keep
    // current/queued/unknown runs and exact response targets authoritative,
    // including an old binding recovered beyond the bounded polling window.
    const p=snapshot.projection,runs=[...p.runs].sort((a,b)=>a.ordinal-b.ordinal);
    const current=runs.filter(run=>run.status!=='queued').at(-1)??runs.at(-1);
    const required=new Set([current?.id,p.thread.activeRunId,p.thread.latestRunId,...deferred?.turnIds??[]]);
    const deferredMessageIds=deferred?.messageIds.length?new Set(deferred.messageIds):undefined;
    if(deferredMessageIds){
      for(const run of runs)if(run.userMessageId&&deferredMessageIds.has(run.userMessageId))required.add(run.id);
      for(const message of p.messages)if(deferredMessageIds.has(message.id)&&message.runId)required.add(message.runId);
    }
    const historical=new Set(deferred?runs.filter(run=>!required.has(run.id)&&terminal(run.status)).map(run=>run.id):[]);
    // HTML references contribute to saved replies. Handoff output supplies
    // continuation ownership. Neither is optional historical display detail.
    const needed=[...new Map([...omitted.slice(-40).filter(item=>!historical.has(item.runId??'')||/^(?:(?:mcp__t3[-_]code__|t3[-_]code[.]))?html_render$/.test(item.toolName??'')),...omitted.filter(item=>/(?:^|[._])t3_worktree_handoff$/.test(item.toolName??'')).slice(-32)].map(item=>[item.id,item])).values()];
    const hydrated=new Map<string,WireTurnItem>();
    const uncached:Array<{item:WireTurnItem;key:string}>=[];
    for(const item of needed){
      const key=JSON.stringify([snapshot.projection.thread.id,item.id,item.updatedAt]);
      const cached=outputs.get(key);
      if(cached)hydrated.set(key,cached);
      else uncached.push({item,key});
    }
    try{
      if(uncached.length){
        let cursor=0,stop=false;
        const worker=async()=>{
          while(!stop){
            requestAborted(signal);
            const entry=uncached[cursor++];if(!entry)return;
            const result=await unary.hydrate(rpc=>rpc.call('orchestration.getTurnItem',{threadId:snapshot.projection.thread.id,itemId:entry.item.id,revision:entry.item.updatedAt}),signal);
            requestAborted(signal);
            if(stop)return;
            if(isRecord(result)&&isRecord(result.item)&&result.item.id===entry.item.id&&result.item.updatedAt===entry.item.updatedAt){
              const full=result.item as unknown as WireTurnItem;hydrated.set(entry.key,full);const characters=JSON.stringify(full).length;
              if(characters<=2_000_000){outputCharacters+=characters-(outputSizes.get(entry.key)??0);outputs.set(entry.key,full);outputSizes.set(entry.key,characters);}
            }
          }
        };
        await Promise.all(Array.from({length:Math.min(HYDRATE_CONCURRENCY,uncached.length)},()=>worker().catch(error=>{stop=true;throw error;})));
      }
    }catch{requestAborted(signal);/* A missing tool detail must not block canonical reply recovery. */}
    finally{
      // Cancellation must leave the shared cache bounded too.
      while(outputs.size>256||outputCharacters>2_000_000){const key=outputs.keys().next().value!;outputs.delete(key);outputCharacters-=outputSizes.get(key)??0;outputSizes.delete(key);}
    }
    const threadId=snapshot.projection.thread.id;
    const turnItems=!hydrated.size&&!outputs.size?items:items.map(i=>{
      const key=JSON.stringify([threadId,i.id,i.updatedAt]);
      return hydrated.get(key)??outputs.get(key)??i;
    });
    return {...snapshot,projection:{...snapshot.projection,messages,turnItems}};
  }
  const api:T3Api=async(path,payload,options)=>{
    requestAborted(options?.signal);
    const request:T3Api=(target,body)=>raw(target,body,options);
    // Internal read key, fulfilled by the authenticated RPC.
    if(path.startsWith('/api/orchestration/import-head/')){
      const threadId=decodeURIComponent(path.slice('/api/orchestration/import-head/'.length)),signal=options?.signal;
      let socket:WebSocket|undefined,rpc:T3RpcConnection|undefined,closed=false;
      const close=()=>{if(closed)return;closed=true;if(rpc)rpc.close();else try{socket?.close();}catch{/* The read owns only this socket. */}};
      signal?.addEventListener('abort',close,{once:true});
      try{
        rpc=await abortableRead(connectT3Rpc(request,origin,url=>{requestAborted(signal);socket=makeSocket?makeSocket(url):new WebSocket(url);return socket;}),signal);
        const result=await abortableRead(rpc.call('orchestration.getThreadFamily',{threadId}),signal);
        const thread=readThreadList(result).find(thread=>thread.id===threadId);
        if(!thread||typeof thread.projectId!=='string'||typeof thread.updatedAt!=='string'||!Number.isFinite(Date.parse(thread.updatedAt)))throw Error('T3 did not return the requested thread revision.');
        const row=thread as typeof thread&{itemCount?:number;visibleItemCount?:number;latestVisibleMessage?:unknown};
        return {threadId,projectId:thread.projectId,revision:JSON.stringify([thread.updatedAt,row.itemCount,row.visibleItemCount,thread.latestRunId,thread.activeRunId,thread.status,thread.pendingRuntimeRequest,thread.pendingBackgroundTasks,row.latestVisibleMessage])};
      }finally{signal?.removeEventListener('abort',close);close();}
    }
    if(path==='/api/orchestration/no-project')return unaryCall('projects.ensureScratch',{},options?.signal);
    if(path==='/api/attachments/create-upload-url')return unaryCall('attachments.createUploadUrl',payload,options?.signal);
    if(path==='/api/attachments/delete')return unaryCall('attachments.delete',payload,options?.signal);
    if(path==='/api/assets/create-url')return unaryCall('assets.createUrl',payload,options?.signal);
    // Internal adapter route: the server provides this read over RPC only.
    if(path==='/api/orchestration/turn-item'){
      if(isRecord(payload)&&typeof payload.threadId==='string'&&typeof payload.itemId==='string'&&(payload.revision===undefined||typeof payload.revision==='string')){
        const key=turnItemKey(payload.threadId,payload.itemId,payload.revision);
        const prefetched=prefetchedTurnItems.get(key);
        if(prefetched){
          prefetchedTurnItems.delete(key);
          return abortableRead(prefetched,options?.signal);
        }
      }
      const result=await unaryCall('orchestration.getTurnItem',payload,options?.signal);
      return isRecord(result)?result.item:undefined;
    }
    // Internal route for a new auto-titled thread and its immutable first send.
    if(path==='/api/orchestration/launch'){
      return mutate(options,async (rpc,submit)=>{
        if(!isRecord(payload)||typeof payload.threadId!=='string')throw Error('Invalid T3 launch identity.');
        const initialMessage=await persistAttachments(rpc,payload.threadId,outgoingMessage(payload.initialMessage));
        // Reservation follows uploads but precedes the creation RPC: failed uploads
        // leave no orphan, while an uncertain creation retains its retry record.
        await options?.beforeThreadCreate?.();
        await options?.beforeCommand?.();
        return submit('orchestration.launchThread',{...payload,initialMessage},options?.sendTransmission?.onMessageSent);
      });
    }
    if(path==='/api/orchestration/dispatch'){
      let command=v2Command(payload);
      if(command.type.startsWith('project.'))return raw('/api/projects/mutate',command);
      return mutate(options,async (rpc,submit)=>{
        if(command.type==='message.dispatch'){if(typeof command.threadId!=='string')throw Error('Invalid saved T3 thread identity.');command={...command,...await persistAttachments(rpc,command.threadId,outgoingMessage(command))};}
        if(command.type==='thread.create')await options?.beforeThreadCreate?.();
        const sent=command.type==='message.dispatch'?options?.sendTransmission?.onMessageSent:command.type==='thread.create'?options?.sendTransmission?.onThreadCreateSent:undefined;
        await options?.beforeCommand?.();
        return submit('orchestration.dispatchCommand',command,sent);
      });
    }
    // V2 full reads are authoritative; bounded and history endpoints use
    // opaque paging cursors.
    if(/^\/api\/orchestration\/threads\/[^/?]+(?:\?|$)/.test(path)){
      const root=path.split('?')[0],query=new URLSearchParams(path.split('?')[1]),controlOnly=query.get('controlOnly')==='true',importOnly=query.get('importRuns')==='true',importRunId=query.get('importRunId'),skipHydration=query.get('skipHydration')==='true',findSubagent=query.get('subagentId')??undefined;
      let rawSnapshot=readRawSnapshot(await raw(root+'/bounded?compactTurnItems=1'+(importOnly?'&deferWork=1&dedupeBodies=1':''),payload,{...options,...(importOnly?{compactImport:true}:{})}));
      if(!('projection' in rawSnapshot)||!rawSnapshot.projection)return normalizeV2Snapshot(rawSnapshot);
      const relevant=(item:WireTurnItem)=>RELEVANT_IMPORT_TYPES.has(item.type)||item.type==='dynamic_tool'&&!!htmlRenderFromToolItem(item);
      if(importOnly){
        const p=rawSnapshot.projection;
        rawSnapshot={...rawSnapshot,projection:{...p,turnItems:p.turnItems?.filter(relevant),visibleTurnItems:p.visibleTurnItems?.filter(row=>relevant(row.item))}};
      }
      const snapshot=restoreCompactSnapshot(rawSnapshot);
      requestAborted(options?.signal);
      if(controlOnly){
        const p=snapshot.projection,localItems=[...new Map([...p.turnItems??[],...p.visibleTurnItems?.filter(row=>row.sourceThreadId===p.thread.id).map(row=>row.item)??[]].map(item=>[item.id,item])).values()];
        const controls=localItems.filter(item=>['approval_request','user_input_request'].includes(item.type));
        const normalized=normalizeV2Snapshot({...snapshot,projection:{...p,messages:[],turnItems:controls}});
        const pending=(p.runtimeRequests??[]).filter(item=>item.status==='pending'&&item.responseCapability?.type!=='not_resumable');
        normalized.thread.hasPendingUserInput||=pending.some(item=>item.kind==='user_input');
        normalized.thread.hasPendingApprovals||=pending.some(item=>item.kind!=='user_input');
        normalized.thread.backgroundLiveness||=localItems.some(item=>['subagent','background_task','background_command','monitor'].includes(item.type)&&!terminal(item.status));
        return normalized;
      }
      if(findSubagent){
        const p=snapshot.projection;
        const hasSubagent=Boolean(p.subagents?.some(item=>item.id===findSubagent))||(p.turnItems??[]).some(item=>item.type==='subagent'&&(item.subagentId??item.id)===findSubagent);
        if(p.thread.deletedAt||hasSubagent||snapshot.hasMoreHistory!==true)return normalizeV2Snapshot(snapshot);
      }
      if(path.includes('turnLimit=')&&!importRunId)return normalizeV2Snapshot(skipHydration?snapshot:await hydrate(snapshot,options?.deferHistoricalDetails,options?.signal));
      // Full recovery follows opaque cursors rather than asking for one
      // unbounded HTTP body. Keep the initial control-plane watermark so live
      // events committed during pagination still replay after this snapshot.
      const conversation=(item:WireTurnItem)=>item.type==='user_message'||item.type==='assistant_message';
      const needed=(item:WireTurnItem)=>importOnly?relevant(item):!importRunId||conversation(item)||item.runId===importRunId;
      const p=snapshot.projection,threadId=p.thread.id;
      const pages:Array<NonNullable<typeof p.visibleTurnItems>>=[p.visibleTurnItems??[]];
      let cursor=snapshot.historyCursor,more=snapshot.hasMoreHistory===true;const cursors=new Set<string>();
      const recoveredSnapshot=()=>{
        const items=new Map<string,WireTurnItem>(),messages=new Map<string,WireMessage>();
        for(let pageIndex=pages.length-1;pageIndex>=0;pageIndex--){
          for(const row of pages[pageIndex])if(row.sourceThreadId===threadId&&needed(row.item))items.set(row.item.id,row.item);
        }
        for(const item of p.turnItems??[])if(needed(item))items.set(item.id,item);
        for(const item of items.values()){
          if(importOnly&&item.type==='dynamic_tool'&&htmlRenderFromToolItem(item))items.set(item.id,{...item,input:undefined});
          if((item.type==='user_message'||item.type==='assistant_message')&&typeof item.messageId==='string'&&typeof item.text==='string'){
            messages.set(item.messageId,{id:item.messageId,threadId,runId:item.runId??null,nodeId:item.nodeId,role:item.type==='user_message'?'user':'assistant',text:item.text,streaming:item.streaming===true,createdAt:item.startedAt??item.updatedAt,context:item.context,attachments:item.attachments??[],createdBy:item.createdBy,creationSource:item.creationSource,senderThreadId:item.senderThreadId,delegatedCompletion:item.delegatedCompletion});
          }
        }
        for(const message of p.messages)messages.set(message.id,message);
        return {...snapshot,hasMoreHistory:more,projection:{...p,turnItems:[...items.values()].sort((a,b)=>a.ordinal-b.ordinal),messages:[...messages.values()].sort((a,b)=>compareCreatedAt(a.createdAt,b.createdAt)),...(importOnly?{visibleTurnItems:[]}:{})}};
      };
      const importedSnapshot=()=>normalizeV2Snapshot(recoveredSnapshot());
      let lastImportEmit=-Infinity;
      if(importOnly&&options?.onImportSnapshot){lastImportEmit=Date.now();options.onImportSnapshot(importedSnapshot());}
      while(more&&options?.continueHistory?.()!==false){
        if(!cursor||cursors.has(cursor))throw Error('T3 returned an invalid or repeated history cursor.');
        cursors.add(cursor);
        const page=readHistory(await raw(root+'/history?cursor='+encodeURIComponent(cursor)+(importOnly?'&view=conversation&deferWork=1':''),undefined,{...options,...(importOnly?{compactImport:true}:{})}));
        pages.push(page.items);
        let hasUserMessage=false,foundSubagent=false;
        for(const row of page.items){
          const item=row.item;
          if(item.type==='user_message')hasUserMessage=true;
          if(findSubagent&&row.sourceThreadId===threadId&&item.type==='subagent'&&(item.subagentId??item.id)===findSubagent)foundSubagent=true;
        }
        cursor=page.nextCursor;more=page.hasMoreHistory===true;
        if(foundSubagent)break;
        // New roots make more runs usable. Tool-only pages and rapid bursts do
        // not need to rebuild and normalize the full conversation on every chunk.
        if(importOnly&&options?.onImportSnapshot&&more&&hasUserMessage&&Date.now()-lastImportEmit>=IMPORT_PROGRESS_INTERVAL_MS){
          lastImportEmit=Date.now();
          options.onImportSnapshot(importedSnapshot());
        }
      }
      if(importOnly)return importedSnapshot();
      return normalizeV2Snapshot(skipHydration?recoveredSnapshot():await hydrate(recoveredSnapshot(),options?.deferHistoricalDetails,options?.signal));
    }
    return normalizeV2Snapshot(await request(path,payload));
  };
  api.acquireUnaryRpc=signal=>unary.acquire(signal);
  api.disposeUnaryRpc=()=>unary.dispose();
  (api as PrefetchableT3Api)[TURN_ITEM_PREFETCH]=startTurnItemPrefetch;
  return api;
}
