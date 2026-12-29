import {readListWithThread,FULL_THREAD_LIST,RECENT_THREAD_LIST,supportsRecentThreads} from './thread-list';
import {browserFetch} from './browser-fetch';
import type {CreateThreadCommand,TurnStartCommand} from './send-contracts';
import {isRecord,isUuid,parseJson,toError} from '../shared/values';
import {readWireProjects,readThreadList,readMetadataSnapshot} from './wire-readers';
import {StreamingJson,omitImportField} from './streaming-json';
import {Buffer} from 'buffer/';
import {sha1} from '@noble/hashes/legacy';
import {sha256} from '@noble/hashes/sha2';
import {proofKey,proof} from './dpop';
import type {Connection,Project,Request} from '../app/bridge';
import type {InlineStartRequest} from '../conversations/inline-thread';
import {existingThreadTurn,responseOwnsActiveTurn,type ThreadChoice} from '../conversations/thread-target';
import {readNewThreadDefaults,type NewThreadDefaults,type WorkspaceMode} from '../conversations/model-defaults';
import {T3ContentError,T3HttpError} from '../conversations/thread-access-cache';
import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';
import {trackWait} from './open-waits';
import {t3Api,abortableRead,cancelledRequest,requestAborted,type AbortableT3Api,type T3RequestOptions} from './t3-api';
import {T3_PROTOCOL_VERSION,T3_PROTOCOL_HEADER} from './orchestration-v2';
import type {ThreadAccess} from '../conversations/thread-stream';
import type {T3UnaryRpcOwner} from './t3-rpc';
import {PLUGIN_PERMISSIONS,hasPluginPermissions} from './environment-permissions';
import {ensureNoProject} from '../projects/no-project';
import {AUTO_THREAD_TITLE,promptThreadTitle} from '../conversations/thread-title';
import {ThreadCatalogCache} from './thread-catalog';
import {isNoteFileAttachment} from './note-attachment';
/** A list can be large and the connection slow, so its time has no limit while
 * data arrives. A machine that sends nothing must not hold up its readers. */
const LIST_SILENCE_MS=60_000;
interface RemoteEnvironmentDescriptor extends Record<string,unknown>{environmentId:string;label:string;orchestrationProtocolVersion:2}
export interface PairedConnection {id:string;name:string;url:string;environmentId:string;managed?:boolean;routeKind?:'local'|'https'|'ssh'}
export interface PairedSession {token:string;expiresAt:number;environmentId:string;url:string;dpopKeyId?:string;accountId?:string;permissions?:string[]}
export interface DirectPlan {/** Saved before the first command leaves. Without it, T3 has nothing of this plan. */dispatched?:true;launch?:boolean;generateTitle?:boolean;workspaceStrategy?:import('../conversations/model-defaults').WorkspaceStrategy;hash:string;environmentId:string;phase:'prepared'|'created'|'started';create:CreateThreadCommand|null;turn:TurnStartCommand;observedActiveTurnId?:string;delivery?:InlineStartRequest}
export type Fetcher=typeof fetch;
const threadCatalogs=new WeakMap<Fetcher,ThreadCatalogCache>();
export const loopbackHost=(host:string)=>['localhost','127.0.0.1','[::1]'].includes(host);
export function endpoint(value:string):string {
 let u:URL;try{u=new URL(value.trim());}catch{throw Error('Enter a T3 HTTPS address or pairing link.');}
 if((u.protocol!=='https:'&&!(u.protocol==='http:'&&loopbackHost(u.hostname)))||u.username||u.password||u.search||u.hash||!['','/'].includes(u.pathname))throw Error('Use a T3 HTTPS origin. HTTP is allowed only for localhost testing.');
 return u.origin;
}
export function pairingInput(address:string,code=''):{url:string;code:string}{
 let u:URL;try{u=new URL(address.trim());}catch{throw Error('Enter a T3 address or pairing link.');}
 let token=code.trim();
 if(u.hash){const p=new URLSearchParams(u.hash.slice(1));token=token||p.get('token')||'';if([...p.keys()].some(k=>k!=='token'))throw Error('Unrecognized pairing link fragment.');}
 if(u.hostname==='app.t3.codes'&&u.pathname==='/pair'&&u.searchParams.has('host')){
  const host=u.searchParams.get('host')!;return {url:endpoint(host),code:token};
 }
 if(!['/','/pair',''].includes(u.pathname)||u.search)throw Error('Use a T3 address or its /pair link. Companion addresses are not T3 pairing links.');
 u.hash='';u.pathname='/';return {url:endpoint(u.href),code:token};
}
/** T3's short code for a refusal, such as `thread_not_found`. Nothing else of the reply is kept. */
async function refusalReason(response:Response,signal:AbortSignal):Promise<string|undefined>{
 if(!response.headers?.get('content-type')?.includes('json'))return;
 try{const reply:unknown=parseJson(await abortableRead(response.text(),signal)),reason=isRecord(reply)?reply.reason:undefined;return typeof reason==='string'&&/^[a-z_-]{1,64}$/.test(reason)?reason:undefined;}catch{return;}
}
export async function jsonHttp(url:string,options:RequestInit={},fetcher:Fetcher=browserFetch,compactImport=false,silenceMs?:number):Promise<unknown>{
 const controller=new AbortController(),cancel=()=>controller.abort(options.signal?.reason);
 let silence:TimerHandle|undefined,lastSilenceAt=-Infinity;
 // An upload can still make progress without data from the machine, so only a read ends early.
 const read=!options.method||options.method==='GET'||url.endsWith('/api/auth/websocket-ticket')?trackWait(reason=>controller.abort(reason)):undefined;
 const heard=()=>{
  read?.heard();if(silenceMs===undefined)return;
  const now=Date.now();
  if(silence!==undefined&&now===lastSilenceAt)return;
  lastSilenceAt=now;cancelTimeout(silence);
  silence=scheduleTimeout(()=>controller.abort(Error('T3 stopped sending its thread list.')),silenceMs);
 };
 if(options.signal?.aborted)cancel();else options.signal?.addEventListener('abort',cancel,{once:true});
 try{
  requestAborted(controller.signal);heard();
  const r=await abortableRead(fetcher(url,{...options,credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal}),controller.signal);
  if(!r.ok){if(r.status===401||r.status===403)throw new T3HttpError(r.status,'T3 access denied or expired. Create a fresh pairing link in T3 and pair this device again.');throw new T3HttpError(r.status,`T3 returned HTTP ${r.status}.`,await refusalReason(r,controller.signal));}
  if(compactImport&&r.body?.getReader){
   const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{ignoreBOM:true}),parser=new StreamingJson(omitImportField);let complete=false;
   try{for(;;){const {done,value}=await abortableRead(reader.read(),controller.signal);if(done){complete=true;break;}heard();parser.write(decoder.decode(value,{stream:true}));}parser.write(decoder.decode());return parser.finish();}
   finally{if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  let body='';
  if(r.body?.getReader){
   const reader=r.body.getReader(),parts:Uint8Array[]=[];let total=0;
   let abortRead:(()=>void)|undefined;
   const aborted=new Promise<never>((_resolve,reject)=>{
    abortRead=()=>reject(toError(controller.signal.reason??cancelledRequest()));
    if(controller.signal.aborted)abortRead();
    else controller.signal.addEventListener('abort',abortRead,{once:true});
   });
   void aborted.catch(()=>{});
   try{
    for(;;){
     requestAborted(controller.signal);
     const {done,value}=await Promise.race([reader.read(),aborted]);
     if(done)break;
     heard();
     if(value&&value.byteLength){parts.push(value);total+=value.byteLength;}
    }
   }finally{
    if(abortRead)controller.signal.removeEventListener('abort',abortRead);
    if(controller.signal.aborted)void reader.cancel().catch(()=>{});
    reader.releaseLock();
   }
   let bytes:Uint8Array;
   if(parts.length===0)bytes=new Uint8Array(0);
   else if(parts.length===1)bytes=parts[0];
   else{bytes=new Uint8Array(total);let offset=0;for(let i=0;i<parts.length;i++){const part=parts[i];bytes.set(part,offset);offset+=part.byteLength;}}
   // The platform decoder avoids the browser Buffer polyfill's large temporary
   // code-point arrays. Preserve BOM handling.
   body=new TextDecoder('utf-8',{ignoreBOM:true}).decode(bytes);
  }
  else body=await abortableRead(r.text(),controller.signal);
  try{return parseJson(body);}catch{throw new T3ContentError('T3 returned an invalid response; response contents withheld.');}
 }catch(e){requestAborted(options.signal??undefined);if(e instanceof Error&&e.message.startsWith('T3 '))throw e;throw Object.assign(Error('Cannot reach T3 directly. Check its public address, network access, and that T3 is running. Nothing is queued.'),{cause:e});}
 finally{read?.done();cancelTimeout(silence);options.signal?.removeEventListener('abort',cancel);}
}
export async function descriptor(url:string,fetcher?:Fetcher,signal?:AbortSignal){
 const d=await jsonHttp(endpoint(url)+'/.well-known/t3/environment',{signal},fetcher);
 if(!isRecord(d)||typeof d.environmentId!=='string'||typeof d.label!=='string')throw Error('This address is not a compatible T3 environment. Use its T3 pairing link.');
 if(d.orchestrationProtocolVersion!==T3_PROTOCOL_VERSION)throw Error('Update this T3 machine to Orchestrator v2 before connecting.');
 return d as unknown as RemoteEnvironmentDescriptor;
}
export async function pair(address:string,code:string,fetcher?:Fetcher,expectedEnvironmentId?:string,permissions:readonly string[]=PLUGIN_PERMISSIONS):Promise<{descriptor:RemoteEnvironmentDescriptor;session:PairedSession}>{
 const input=pairingInput(address,code);if(!input.code)throw Error('Paste a fresh one-time pairing link or pairing code from T3 Settings → Connections.');
 const d=await descriptor(input.url,fetcher);if(expectedEnvironmentId&&d.environmentId!==expectedEnvironmentId)throw Error("The address no longer matches the selected T3 machine. Discover machines again; no pairing code was sent.");
 const body=new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:token-exchange',subject_token:input.code,subject_token_type:'urn:t3:params:oauth:token-type:environment-bootstrap',requested_token_type:'urn:ietf:params:oauth:token-type:access_token',scope:permissions.join(' '),client_label:'T3 Code (Obsidian)'}).toString();
 const token=await jsonHttp(input.url+'/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body},fetcher);
 if(!isRecord(token)||token.token_type!=='Bearer'||typeof token.access_token!=='string'||typeof token.expires_in!=='number'||!Number.isFinite(token.expires_in)||token.expires_in<=0)throw Error('T3 returned an unsupported pairing session.');
 const granted=typeof token.scope==='string'?token.scope.split(/\s+/):[];
 if(!hasPluginPermissions({permissions:granted}))throw Error('This pairing link does not permit thread and note access. Create a new T3 pairing link with filesystem read and write access, then reconnect this machine.');
 if(!permissions.every(scope=>granted.includes(scope)))throw Error('This pairing link does not permit MCP setup. Create a fresh T3 pairing link with agent configuration access, then reconnect this computer.');
 return {descriptor:d,session:{token:token.access_token,expiresAt:Date.now()+token.expires_in*1000,environmentId:d.environmentId,url:input.url,permissions:granted}};
}
function requireSession(url:string,c:Connection,s:PairedSession|undefined):asserts s is PairedSession{
 if(!s||!s.token||s.url!==url||s.environmentId!==c.environmentId)throw Error('Pair this connection on this device first. Session credentials do not sync.');
 if(s.expiresAt<=Date.now()+5000)throw Error('T3 pairing session expired. Pair this device again using a fresh T3 link.');
}
function catalogIdentity(url:string,c:Connection,s:PairedSession){
 return JSON.stringify([url,c.environmentId,s.token,s.expiresAt,s.dpopKeyId,s.accountId,s.permissions]);
}
/** Synchronous credential-scoped peek for instant picker open. Never authorizes
 * sends or saves and returns nothing once the credential nears expiry. */
export function cachedThreadCatalog(c:Connection,s:PairedSession|undefined,projectId:string,fetcher:Fetcher=browserFetch):{threads:ThreadChoice[];partial:boolean;age:number}|undefined{
 let url:string;try{url=endpoint(c.url||'');}catch{return;}
 if(!s||!s.token||s.url!==url||s.environmentId!==c.environmentId||s.expiresAt<=Date.now()+5000)return;
 const catalog=threadCatalogs.get(fetcher);if(!catalog)return;
 const identity=catalogIdentity(url,c,s),threads=catalog.read(identity,projectId);
 if(!threads)return;
 return {threads,partial:catalog.partial(identity),age:catalog.age(identity)??0};
}
export async function environmentApi(c:Connection,s:PairedSession|undefined,fetcher?:Fetcher,signal?:AbortSignal,unary?:T3UnaryRpcOwner){
 const url=endpoint(c.url||'');
 requireSession(url,c,s);
 s={...s,permissions:s.permissions?.slice()};
 const d=await descriptor(url,fetcher,signal);if(d.environmentId!==c.environmentId)throw Error('The address now points to a different T3 environment. Nothing was sent; add it as a new connection.');
 const key=s.dpopKeyId?await proofKey(s.dpopKeyId,false):undefined;
 const recentThreads=supportsRecentThreads(d);
 const rawApi:AbortableT3Api=async(path,payload,options)=>{requestAborted(options?.signal);if(!path.startsWith('/api/')||path.includes('..')||path.includes('\\'))throw Error('Invalid T3 API path.');const target=url+path;const method=payload===undefined?'GET':'POST';const binary=payload instanceof Uint8Array;return jsonHttp(target,{method,signal:options?.signal,headers:{Authorization:(key?'DPoP ':'Bearer ')+s.token,'Content-Type':binary?'application/octet-stream':'application/json',[T3_PROTOCOL_HEADER]:String(T3_PROTOCOL_VERSION),...(key?{DPoP:await proof(key,method,target,s.token)}:{})},...(payload===undefined?{}:{body:binary?payload as Uint8Array<ArrayBuffer>:JSON.stringify(payload)})},fetcher,options?.compactImport===true,payload===undefined&&(path===FULL_THREAD_LIST||path===RECENT_THREAD_LIST)?LIST_SILENCE_MS:undefined);};
 const api=t3Api(rawApi,url,undefined,s.expiresAt-5000,unary,recentThreads);
 const transport=fetcher??browserFetch;let catalog=threadCatalogs.get(transport);if(!catalog){catalog=new ThreadCatalogCache();threadCatalogs.set(transport,catalog);}
 const identity=catalogIdentity(url,c,s),cache=catalog;
 const handleCatalogError=(error:unknown)=>{if(error instanceof T3HttpError&&(error.status===401||error.status===403)){cache.delete(identity);if(!unary)api.disposeUnaryRpc?.();}throw error;};
 const rememberRawCatalog=async(path:string,signal?:AbortSignal)=>{
  try{
   const value=await rawApi(path,undefined,{signal});
   try{cache.remember(identity,value,s.expiresAt,path===RECENT_THREAD_LIST);}catch(error){cache.delete(identity);throw error;}
   return value;
  }catch(error){return handleCatalogError(error);}
 };
 const routed:import('./t3-rpc').T3Api=async(path,payload,options)=>{
  if(path===RECENT_THREAD_LIST&&!recentThreads)path=FULL_THREAD_LIST;
  try{
   const work=api(path,payload,options).then(value=>{if((path===FULL_THREAD_LIST||path===RECENT_THREAD_LIST)&&payload===undefined){try{cache.remember(identity,value,s.expiresAt,path===RECENT_THREAD_LIST);}catch{cache.delete(identity);}}return value;});
   if(path===FULL_THREAD_LIST&&payload===undefined)cache.observe(identity,work);
   else if(path===RECENT_THREAD_LIST&&payload===undefined)cache.observeRecent(identity,work);
   return await work;
  }
  catch(error){return handleCatalogError(error);}
 };
 routed.capabilities=isRecord(d.capabilities)?d.capabilities:undefined;
 routed.acquireUnaryRpc=api.acquireUnaryRpc;
 routed.disposeUnaryRpc=api.disposeUnaryRpc;
 routed.cachedImportThreads=projectId=>cache.read(identity,projectId);
 routed.importCacheIdentity=cache.scope(identity);
 routed.importCatalogAge=()=>cache.age(identity);
 routed.prepareRecentCatalog=signal=>{
  requestAborted(signal);
  const path=recentThreads?RECENT_THREAD_LIST:FULL_THREAD_LIST;
  if(path===FULL_THREAD_LIST){
   const work=cache.prepareRecent(identity,readSignal=>rememberRawCatalog(FULL_THREAD_LIST,readSignal),signal);
   cache.observe(identity,work);
   return work;
  }
  return cache.prepareRecent(identity,readSignal=>rememberRawCatalog(RECENT_THREAD_LIST,readSignal),signal);
 };
 routed.prepareImportCatalog=signal=>{requestAborted(signal);return cache.prepare(identity,readSignal=>rememberRawCatalog(FULL_THREAD_LIST,readSignal),signal);};
 routed.missingImportThreads=()=>cache.partial(identity);
 routed.watchImportThreads=(projectId,changed)=>cache.watchProject(identity,projectId,changed);
 return routed;
}
interface CachedReadApi {work:Promise<AbortableT3Api>;controller:AbortController;users:number;settled:boolean;expires:number}
const readApis=new WeakMap<Fetcher,Map<string,CachedReadApi>>();
/** Only connection/detail caches are reused. Thread control state is always fetched. */
async function readApi(c:Connection,s:PairedSession|undefined,fetcher:Fetcher,signal?:AbortSignal){
 requestAborted(signal);const url=endpoint(c.url||'');
 requireSession(url,c,s);
 let cache=readApis.get(fetcher);if(!cache){cache=new Map();readApis.set(fetcher,cache);}
 const identity=JSON.stringify([url,c.environmentId,c.connectionId,s.token,s.expiresAt,s.dpopKeyId,s.accountId,s.permissions]);
 let entry=cache.get(identity);
 if(entry&&entry.expires<=Date.now()){cache.delete(identity);entry=undefined;}
 if(!entry){
  const controller=new AbortController();
  const selected:CachedReadApi={controller,users:0,settled:false,expires:Math.min(Date.now()+30_000,s.expiresAt-5000),work:environmentApi(c,s,fetcher,controller.signal).then(api=>{selected.settled=true;return api;},error=>{selected.settled=true;if(cache.get(identity)===selected)cache.delete(identity);throw error;})};entry=selected;cache.set(identity,entry);
  while(cache.size>16)cache.delete(cache.keys().next().value!);
 }
 entry.users++;
 try{const api=await abortableRead(entry.work,signal);requestAborted(signal);return {api,invalidate:()=>{if(cache.get(identity)===entry)cache.delete(identity);}};}
 finally{if(--entry.users===0&&!entry.settled){entry.controller.abort();if(cache.get(identity)===entry)cache.delete(identity);}}
}
export interface DirectReadOptions extends T3RequestOptions {control?:boolean;access?:ThreadAccess}
export async function readDirect(c:Connection,args:string[],s?:PairedSession,fetcher:Fetcher=browserFetch,options:DirectReadOptions={}):Promise<unknown>{
 const access=options.access?{api:options.access.api,origin:options.access.origin,invalidate:()=>{}}:{...await readApi(c,s,fetcher,options.signal),origin:endpoint(c.url||'')},api=(path:string)=>access.api('/api/orchestration/'+path,undefined,options);
 try{
 if(args[0]==='no-project'&&args.length===1)return await ensureNoProject(access.api);
 if(args[0]==='projects'&&args.length===1)return {projects:readWireProjects(await access.api(RECENT_THREAD_LIST,undefined,options))};
 if(args[0]==='threads'&&args[1]==='--project'&&args[3]==='--thread'&&args.length===5)return {threads:readThreadList(await readListWithThread(access,args[4],options.signal)).filter(t=>t.projectId===args[2])};
 if(args[0]==='threads'&&args[1]==='--project'&&args.length===3)return {threads:readThreadList(await api('shell')).filter(t=>t.projectId===args[2])};
 if(args[0]==='read'&&args.length===2)return readMetadataSnapshot(await api('threads/'+encodeURIComponent(args[1])+(options.control?'?controlOnly=true':'?turnLimit=10'))).thread;
 throw Error('Unsupported direct T3 operation.');
 }catch(error){if(error instanceof T3HttpError&&(error.status===401||error.status===403))access.invalidate();throw error;}
}
export function commandId(id:string,name:string){
 if(!isUuid(id))throw Error('Invalid request ID.');
 const b=Buffer.from(sha1(Buffer.concat([Buffer.from(id.replace(/-/g,''),'hex'),Buffer.from(name)]))).slice(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const h=b.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
export function prepareNewThreadSend(project:Project,api:ThreadAccess['api'],origin:string,parallelHead=false,workspace?:WorkspaceMode){
 return readNewThreadDefaults(api,origin,project,undefined,async()=>{
  const legacy=readWireProjects(await api(RECENT_THREAD_LIST)).find(p=>p.id===project.id);
  if(!legacy)throw Error('Project no longer exists. Scan this connection again.');
  return legacy;
 },parallelHead,workspace);
}

export async function sendDirect(r:Request,s:PairedSession|undefined,save:()=>Promise<void>,fetcher?:Fetcher,access?:ThreadAccess,beforeThreadCreate?:()=>void|Promise<void>,preparing?:Promise<NewThreadDefaults>,transmission?:Pick<T3RequestOptions,'sendTransmission'|'signal'>){
 const environment=access?.api??await environmentApi(r.connection,s,fetcher);
 const beforeCommand=async()=>{const plan=r.directPlan;if(!plan||plan.dispatched)return;plan.dispatched=true;await save();};
 const requestOptions={beforeThreadCreate,beforeCommand,...transmission};
 const api=(path:string,payload?:unknown)=>environment('/api/orchestration/'+path,payload,requestOptions);
 const hash=Buffer.from(sha256(Buffer.from(JSON.stringify({project:r.project.id,title:r.title,prompt:r.prompt,attachments:r.attachments??[],context:r.context??null,...(r.threadId?{threadId:r.threadId}:{}),...(r.jobOptions?.modelSelection?{modelSelection:r.jobOptions.modelSelection}:{}),...(r.jobOptions?.interactionMode?{interactionMode:r.jobOptions.interactionMode}:{}),...(!r.threadId&&r.jobOptions?.workspace?{workspace:r.jobOptions.workspace}:{})})))).toString('hex');
 if(r.directPlan&&(r.directPlan.hash!==hash||r.directPlan.environmentId!==r.connection.environmentId))throw Error('Saved request no longer matches its original content or environment.');
 if(!r.directPlan){
  if(r.threadId){
   const thread=readMetadataSnapshot(await api('threads/'+encodeURIComponent(r.threadId)+'?controlOnly=true')).thread;
   // A message with files restarts a running turn on some providers, so a
   // message to a running thread leaves the optional note file out.
   const running=thread.session?.status==='running'||!!r.inlineSteering;
   if(running&&r.jobOptions?.inlineNote)throw Error('This thread is running and cannot accept inline note contents. Wait for the run to finish.');
   const attachments=(r.attachments??[]).filter(attachment=>!running||!isNoteFileAttachment(attachment));
   const turn=existingThreadTurn(thread,{threadId:r.threadId,projectId:r.project.id},commandId(r.id,'turn'),{messageId:commandId(r.id,'message'),role:'user',text:r.prompt,attachments,...(r.context?{context:r.context}:{})});
   if(r.inlineSteering?.activeTurnId&&!responseOwnsActiveTurn(thread,{turnId:r.inlineSteering.activeTurnId}))throw Error('This response no longer owns the active turn. Reopen the chooser before sending.');
   if(r.jobOptions?.modelSelection)turn.modelSelection=structuredClone(r.jobOptions.modelSelection);
   if(r.jobOptions?.interactionMode)turn.interactionMode=r.jobOptions.interactionMode;
   r.directPlan={hash,environmentId:r.connection.environmentId!,phase:'created',create:null,turn,...(thread.session?.status==='running'&&thread.session.activeTurnId?{observedActiveTurnId:thread.session.activeTurnId}:{})};
  }else{
  const project=r.project;
  // Speculative reads can fail before the dispatch connection recovers.
  // Retry preparation only, before saving or attempting any mutation.
  const readDefaults=()=>prepareNewThreadSend(project,environment,access?.origin??endpoint(r.connection.url||''),false,r.jobOptions?.workspace);
  const defaults=await (preparing?preparing.catch(readDefaults):readDefaults());
  const {workspaceStrategy,...accessDefaults}=defaults;
  const common={threadId:commandId(r.id,'thread'),...accessDefaults,...(r.jobOptions?.modelSelection?{modelSelection:structuredClone(r.jobOptions.modelSelection)}:{}),interactionMode:r.jobOptions?.interactionMode??'default',createdAt:new Date().toISOString()};
  const generateTitle=r.title===AUTO_THREAD_TITLE,title=generateTitle?promptThreadTitle(r.prompt,r.attachments):r.title;
  r.directPlan={...(generateTitle||workspaceStrategy.type==='worktree'?{launch:true,generateTitle,workspaceStrategy}:{}),hash,environmentId:r.connection.environmentId!,phase:'prepared',create:{...common,type:'thread.create',commandId:commandId(r.id,'create'),projectId:project.id,title,branch:null,worktreePath:null},turn:{...common,type:'thread.turn.start',commandId:commandId(r.id,'turn'),message:{messageId:commandId(r.id,'message'),role:'user',text:r.prompt,attachments:r.attachments??[],...(r.context?{context:r.context}:{})}}};
  }
 }
 // Persist the complete commands before their first attempt AND on every retry.
 // A lost reply can only replay the same commands, including timestamps/model.
 await save();const plan=r.directPlan;
 // V2 generates automatic titles only when launch receives the first message.
 // Persist the choice so old pending plans retain their original command path.
 if(plan.phase==='prepared'&&plan.launch){
  if(!plan.create)throw Error('The saved T3 creation command is missing. Nothing was sent.');
  const {commandId,threadId,projectId,title,modelSelection,runtimeMode,interactionMode}=plan.create;
  const {messageId,text,attachments,context}=plan.turn.message;
  await environment('/api/orchestration/launch',{commandId,threadId,projectId,title,generateTitle:plan.generateTitle??true,modelSelection,runtimeMode,interactionMode,creationSource:'web',workspaceStrategy:plan.workspaceStrategy??{type:'root'},initialMessage:{messageId,text,attachments,...(context?{context}:{})}},requestOptions);
  plan.phase='started';await save();
 }
 if(plan.phase==='prepared'){await api('dispatch',plan.create);plan.phase='created';await save();}
 if(plan.phase==='created'&&!plan.create&&r.jobOptions?.interactionMode&&plan.turn.interactionMode)await api('dispatch',{type:'thread.interaction-mode.set',commandId:commandId(r.id,'interaction-mode'),threadId:plan.turn.threadId,interactionMode:plan.turn.interactionMode});
 if(plan.phase==='created'){const acknowledged=await api('dispatch',plan.turn);if(isRecord(acknowledged)&&typeof acknowledged.sequence==='number'&&Number.isSafeInteger(acknowledged.sequence)&&acknowledged.sequence>=0)plan.delivery={messageId:plan.turn.message.messageId,requestedAt:plan.turn.createdAt,sequence:acknowledged.sequence,activeTurnId:plan.observedActiveTurnId};plan.phase='started';await save();}
 return {threadId:plan.turn.threadId,phase:'started' as const};
}
