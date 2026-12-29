import {isRecord,parseJson,toError,records} from '../shared/values';
import {scheduleTimeout as setTimeout,cancelTimeout as clearTimeout} from '../shared/clock';
import {socketUrl} from './orchestration-v2';
import type {RouteConnection} from './route-status';
import {abortableRead,requestAborted} from './t3-api';

export type T3Api=((path:string,payload?:unknown,options?:import('./t3-api').T3RequestOptions)=>Promise<unknown>)&{acquireUnaryRpc?:(signal?:AbortSignal)=>Promise<T3RpcConnection>;disposeUnaryRpc?:()=>void;trackConnection?:(connection:RouteConnection)=>void;cachedImportThreads?:(projectId:string)=>import('../conversations/thread-target').ThreadChoice[]|undefined;importCacheIdentity?:object;/** What the T3 version on the machine says that it can do. */capabilities?:Readonly<Record<string,unknown>>;prepareRecentCatalog?:(signal?:AbortSignal)=>Promise<void>;prepareImportCatalog?:(signal?:AbortSignal)=>Promise<void>;importCatalogAge?:()=>number|undefined;watchImportThreads?:(projectId:string,changed:()=>void)=>()=>void;/** Cached choices exist, but threads can be missing from them. */missingImportThreads?:()=>boolean};
export interface T3RpcConnection extends RouteConnection {call(tag:string,payload:unknown,onSent?:()=>void):Promise<unknown>;close():void}
export type SocketFactory=(url:string)=>WebSocket;
export interface RpcClock {timer(callback:()=>void,milliseconds:number):ReturnType<typeof setTimeout>;clear(timer:ReturnType<typeof setTimeout>):void}
const clock:RpcClock={timer:(callback,milliseconds)=>{const timer=setTimeout(callback,milliseconds);if(typeof timer!=='number')timer.unref?.();return timer;},clear:timer=>clearTimeout(timer)};
export class T3RequestTimeoutError extends Error {
  readonly name='T3RequestTimeoutError';readonly kind='RpcTimeout';
  constructor(readonly rpcMethod:string,readonly elapsedMs:number){super('The selected machine took too long to complete this request. Its connection is responding.');}
}
export class T3RpcError extends Error {
  constructor(public kind:string,public requiredPermission?:string,public rpcMethod?:string,readonly launchRefused=false){super(kind==='EnvironmentAuthorizationError'&&['settings:write','providers:manage'].includes(requiredPermission??'')?'This T3 connection does not permit MCP setup. Reconnect it with agent configuration access or use your T3 account.':kind==='EnvironmentAuthorizationError'&&['filesystem:read','filesystem:write'].includes(requiredPermission??'')?'The T3 connection does not permit note access. Reconnect this machine in T3 Code settings with filesystem read and write access.':kind==='ProjectReadFileError'?'Cannot read the synced vault settings in this folder.':kind==='FilesystemBrowseError'?'Cannot open this folder on the selected machine.':'The selected machine could not complete the T3 request.');}
}

/** Unary requests over T3's authenticated Effect RPC protocol. */
export async function connectT3Rpc(api:T3Api,origin:string,makeSocket:SocketFactory=url=>new WebSocket(url),signal?:AbortSignal,maxPending=Infinity):Promise<T3RpcConnection>{
  requestAborted(signal);
  const ticket=api('/api/auth/websocket-ticket',{},signal?{signal}:undefined);
  const issued=await abortableRead(ticket,signal);
  requestAborted(signal);
  if(!isRecord(issued)||typeof issued.ticket!=='string'||!issued.ticket)throw Error('T3 did not issue a connection ticket.');
  const socket=makeSocket(socketUrl(origin,issued.ticket));let closed=false,failure:Error|undefined,nextId=0;
  const pending=new Map<string,{resolve:(value:unknown)=>void;reject:(error:Error)=>void;method:string;disabledProviderFailure?:string}>();
  const fail=(error:Error)=>{
    if(closed)return;closed=true;failure=error;signal?.removeEventListener('abort',cancel);rejectOpen(error);
    for(const task of pending.values())task.reject(error);pending.clear();
    try{socket.close();}catch{/* The closed socket cannot prevent cleanup. */}
  };
  let resolveOpen!:()=>void,rejectOpen!:(e:Error)=>void;
  const ready=new Promise<void>((resolve,reject)=>{resolveOpen=resolve;rejectOpen=reject;});
  const cancel=()=>fail(toError(signal?.reason??Error('Request cancelled.')));
  signal?.addEventListener('abort',cancel,{once:true});
  socket.onopen=()=>resolveOpen();
  socket.onerror=()=>fail(Error('Cannot reach the selected machine. Your message is still in Obsidian.'));
  socket.onclose=()=>fail(Error('The connection to the selected machine closed. Try again.'));
  socket.onmessage=event=>{
    try{
      if(typeof event.data!=='string')throw Error('T3 returned an incompatible response.');
      const decoded=parseJson(event.data);const frames:unknown[]=Array.isArray(decoded)?decoded:[decoded];
      for(const frame of frames){
        if(closed)return;
        if(!isRecord(frame))throw Error('Invalid RPC frame.');
        if(frame._tag==='Ping'){socket.send(JSON.stringify({_tag:'Pong'}));continue;}
        if(frame._tag==='Defect')throw Error('This T3 version could not process the request.');
        const id=String(frame.requestId),task=pending.get(id);if(!task||frame._tag!=='Exit')continue;
        pending.delete(id);
        if(isRecord(frame.exit)&&frame.exit._tag==='Success')task.resolve(frame.exit.value);
        else {const causes=isRecord(frame.exit)?frame.exit.cause:undefined;const cause=records(causes).find(x=>x._tag==='Fail')?.error,failure=isRecord(cause)?cause:undefined;const required=failure?.requiredPermission;const permission=typeof required==='string'&&['filesystem:read','filesystem:write','orchestration:read','orchestration:operate','settings:write','providers:manage'].includes(required)?required:undefined;task.reject(new T3RpcError(typeof failure?._tag==='string'?failure._tag:'RpcError',permission,task.method,failure?._tag==='OrchestrationV2ThreadLaunchError'&&task.disabledProviderFailure!==undefined&&failure.message===task.disabledProviderFailure));}
      }
    }catch{fail(Error('T3 returned an incompatible response.'));}
  };
  await ready;
  const rpc=(tag:string,payload:unknown,onSent?:()=>void)=>new Promise<unknown>((resolve,reject)=>{
    if(closed){reject(Error('The machine connection closed. Choose the machine again.'));return;}
    if(pending.size>=maxPending){reject(Error('Too many pending unary requests. Retry when the current work finishes.'));return;}
    const id=String(++nextId);
    // This exact launch rejection comes from the provider check before T3
    // creates the thread. Other launch errors can follow message acceptance.
    const model=tag==='orchestration.launchThread'&&isRecord(payload)&&isRecord(payload.modelSelection)?payload.modelSelection:undefined;
    const disabledProviderFailure=model&&typeof model.instanceId==='string'&&isRecord(payload)&&typeof payload.projectId==='string'?`Provider instance "${model.instanceId}" is disabled for project ${payload.projectId}.`:undefined;
    pending.set(id,{resolve,reject,method:tag,disabledProviderFailure});
    try{
      const frame=JSON.stringify({_tag:'Request',id,tag,payload,headers:[]});
      // Browsers silently drop sends after the socket starts closing.
      if(typeof socket.readyState==='number'&&socket.readyState!==1){fail(Error('The connection to the selected machine closed. Try again.'));return;}
      socket.send(frame);
    }catch{fail(Error('Cannot send the request to this machine.'));}
    if(!closed)onSent?.();
  });
  const connection={call:rpc,get closed(){return closed;},get error(){return failure;},close(){if(closed)return;fail(Error('T3 connection closed.'));failure=undefined;}};
  api.trackConnection?.(connection);
  return connection;
}

/** Credential-scoped ownership survives short-lived API authorization adapters. */
export class T3UnaryRpcOwner {
  private pool?:T3UnaryRpcPool;
  private disposed=false;
  connection(api:T3Api,origin:string,makeSocket:SocketFactory|undefined,validUntil:number){
    if(this.disposed)throw Error('The unary connection owner stopped.');
    return this.pool??=new T3UnaryRpcPool(api,origin,makeSocket,undefined,validUntil);
  }
  dispose(){this.disposed=true;this.pool?.dispose();}
}

export const HYDRATE_CONCURRENCY=4;
/** One authenticated unary socket per API/credential owner. A lease releases
 * only its own reader; streams and command-file hosts never borrow this pool.
 * There is no retry here: a lost mutation result remains uncertain. */
export class T3UnaryRpcPool {
  private entry?:{controller:AbortController;work:Promise<T3RpcConnection>;rpc?:T3RpcConnection;users:Set<()=>void>};
  private idle?:ReturnType<typeof setTimeout>;
  private disposed=false;
  private expiry?:ReturnType<typeof setTimeout>;
  private hydrating=0;
  private hydrationWaiters:Array<()=>void>=[];
  constructor(private api:T3Api,private origin:string,private makeSocket?:SocketFactory,private time:RpcClock=clock,private validUntil=Infinity){}
  private releaseHydration(){
    const next=this.hydrationWaiters.shift();
    if(next)next();
    else this.hydrating--;
  }
  async hydrate<T>(work:(rpc:T3RpcConnection)=>Promise<T>,signal?:AbortSignal):Promise<T>{
    if(Date.now()>=this.validUntil)this.dispose();
    if(this.disposed)throw Error('The unary connection owner stopped.');
    requestAborted(signal);
    if(this.hydrating<HYDRATE_CONCURRENCY&&!this.hydrationWaiters.length){
      this.hydrating++;
    }else{
      await new Promise<void>((resolve,reject)=>{
        const wake=()=>{signal?.removeEventListener('abort',cancel);if(this.disposed)reject(Error('The unary connection owner stopped.'));else resolve();};
        const cancel=()=>{const i=this.hydrationWaiters.indexOf(wake);if(i>=0)this.hydrationWaiters.splice(i,1);reject(toError(signal?.reason??Error('Request cancelled.')));};
        this.hydrationWaiters.push(wake);
        signal?.addEventListener('abort',cancel,{once:true});
      });
    }
    try{
      requestAborted(signal);
      const rpc=await this.acquire(signal);
      try{return await work(rpc);}finally{rpc.close();}
    }finally{
      this.releaseHydration();
    }
  }
  async acquire(signal?:AbortSignal):Promise<T3RpcConnection>{
    if(Date.now()>=this.validUntil)this.dispose();
    if(this.disposed)throw Error('The unary connection owner stopped.');
    requestAborted(signal);
    if(this.idle!==undefined){this.time.clear(this.idle);this.idle=undefined;}
    if(this.entry?.rpc?.closed)this.entry=undefined;
    if(!this.entry){
      const controller=new AbortController();
      const entry={controller,users:new Set<()=>void>(),work:undefined! as Promise<T3RpcConnection>,rpc:undefined as T3RpcConnection|undefined};
      this.entry=entry;
      if(this.expiry===undefined&&Number.isFinite(this.validUntil))this.expiry=this.time.timer(()=>this.dispose(),Math.min(2_147_483_647,Math.max(0,this.validUntil-Date.now())));
      const opening=this.time.timer(()=>controller.abort(Error('The unary connection did not open in time.')),15_000);
      entry.work=connectT3Rpc(this.api,this.origin,this.makeSocket,controller.signal,8+HYDRATE_CONCURRENCY).then(rpc=>{entry.rpc=rpc;return rpc;}).finally(()=>this.time.clear(opening));
      void entry.work.catch(()=>{if(this.entry===entry)this.entry=undefined;});
    }
    const entry=this.entry;
    if(entry.users.size>=8+HYDRATE_CONCURRENCY)throw Error('Too many concurrent unary operations. Retry when the current work finishes.');
    const reader=new AbortController();let released=false;
    const release=()=>{
      if(released)return;released=true;signal?.removeEventListener('abort',release);reader.abort(signal?.reason??Error('Unary reader released.'));entry.users.delete(release);
      if(entry.users.size||this.entry!==entry)return;
      if(!entry.rpc){entry.controller.abort(Error('Unary connection opening cancelled.'));this.entry=undefined;}
      else this.idle=this.time.timer(()=>{this.idle=undefined;if(this.entry===entry){this.entry=undefined;entry.rpc?.close();if(this.expiry!==undefined)this.time.clear(this.expiry);this.expiry=undefined;}},5_000);
    };
    entry.users.add(release);signal?.addEventListener('abort',release,{once:true});
    try{
      const rpc=await abortableRead(entry.work,reader.signal);
      return {get closed(){return released||rpc.closed;},get error(){return rpc.error;},call:(tag,payload,onSent)=>{
        if(released)return Promise.reject(Error('Unary reader released.'));
        return abortableRead(rpc.call(tag,payload,onSent),reader.signal);
      },close:release};
    }catch(error){release();throw error;}
  }
  dispose(){
    this.disposed=true;if(this.expiry!==undefined)this.time.clear(this.expiry);this.expiry=undefined;if(this.idle!==undefined)this.time.clear(this.idle);this.idle=undefined;
    for(const wake of this.hydrationWaiters.splice(0))wake();
    const entry=this.entry;this.entry=undefined;if(!entry)return;
    entry.controller.abort(Error('The unary connection owner stopped.'));
    for(const release of entry.users)release();entry.rpc?.close();
  }
}

/** An API without a pool opens one connection for each caller. */
export function acquireT3UnaryRpc(api:T3Api,origin:string,makeSocket?:SocketFactory,signal?:AbortSignal):Promise<T3RpcConnection>{
  return api.acquireUnaryRpc?.(signal)??connectT3Rpc(api,origin,makeSocket,signal);
}
