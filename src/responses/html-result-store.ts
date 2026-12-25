import {isRecord} from '../shared/values';
import {contentHash} from './completion';
import {htmlRenderFromToolItem,htmlResultIdentity,htmlResultKey,HTML_RESULT_MAX_BYTES,readHtmlResult,type HtmlResultReference} from './html-results';
import type {ThreadAccess} from '../conversations/thread-stream';

interface CachedPage {version:1;identity:string;html:string;hash:string;bytes:number}
export interface ResultStorage {read(key:string):Promise<unknown>;write(key:string,value:unknown):Promise<void>}
interface HtmlResultDownload {status:number;mimeType:string;bytes:ArrayBuffer}
const CACHE_MAX_BYTES=100*1024*1024;
export const CACHE_MAX_ENTRIES=64;
type HtmlResultFailureCode='unavailable'|'closed'|'sign-in'|'connection'|'verification'|'invalid-url'|'http'|'mime'|'size'|'encoding';
type HtmlResultStage='reference'|'access'|'verification'|'url'|'download';
export interface HtmlResultStoreOptions {
  /** Recognize the host's typed sign-in error without copying its message. */
  isSignInError?:(error:unknown)=>boolean;
}
const messages:Record<HtmlResultFailureCode,string>={
  unavailable:'The HTML result is unavailable.',closed:'The HTML viewer closed.',
  'sign-in':'Sign in to T3 to load this page on this device.',
  connection:'Cannot connect to T3. Check your connection, then retry.',
  verification:'T3 could not verify this HTML result.',
  'invalid-url':'T3 returned an invalid HTML attachment URL.',
  http:'The HTML attachment could not be loaded.',mime:'The attachment is not an HTML page.',
  size:'The HTML attachment is empty or exceeds the size limit.',encoding:'The HTML attachment has invalid UTF-8 text.',
};
/** A signed attachment URL must be current and stay on its server's asset route. */
export function signedAssetUrl(signed:unknown,server:string):string|undefined {
  if(!isRecord(signed)||typeof signed.relativeUrl!=='string'||!signed.relativeUrl.startsWith('/api/assets/')||signed.relativeUrl.includes('\\')||typeof signed.expiresAt!=='number'||!Number.isFinite(signed.expiresAt)||signed.expiresAt<=Date.now())return;
  let origin:URL,url:URL;
  try{origin=new URL(server);url=new URL(signed.relativeUrl,origin);}catch{return;}
  if(url.origin!==origin.origin||!/^https?:$/.test(url.protocol)||!url.pathname.startsWith('/api/assets/')||url.username||url.password||url.hash)return;
  return url.href;
}
/** Add one page to the stored index and retire the oldest pages over the limits. */
export function nextCacheIndex(raw:unknown,key:string,bytes:number,maxPageBytes:number){
  const entries:Array<{key:string;bytes:number}>=Array.isArray(raw)?(raw as unknown[]).filter((row):row is {key:string;bytes:number}=>isRecord(row)&&typeof row.key==='string'&&typeof row.bytes==='number'&&/^[a-f0-9]{64}$/.test(row.key)&&Number.isSafeInteger(row.bytes)&&row.bytes>0&&row.bytes<=maxPageBytes&&row.key!==key).slice(-CACHE_MAX_ENTRIES):[];
  entries.push({key,bytes});let total=entries.reduce((sum,row)=>sum+row.bytes,0);
  const retired:string[]=[];while(total>CACHE_MAX_BYTES||entries.length>CACHE_MAX_ENTRIES){const oldest=entries.shift()!;total-=oldest.bytes;retired.push(oldest.key);}
  return {entries,retired};
}
/** Only fixed public text and safe metadata survive a failed fetch. */
export class HtmlResultError extends Error {
  readonly name='HtmlResultError';
  constructor(readonly code:HtmlResultFailureCode,readonly stage:HtmlResultStage,readonly status?:number){super(messages[code]+(code==='http'&&status!==undefined?` (HTTP ${status})`:''));}
  get recoverable(){return this.code==='sign-in'||this.code==='connection'||this.code==='http';}
}

/** No credentials or expiring URLs enter notes, frames, or persistent storage.
 * Every network fill checks the exact canonical item before fetching bytes. */
export class HtmlResultStore {
  private pending=new Map<string,Promise<string>>();
  private warm=new Map<string,string>();private characters=0;
  private writes=Promise.resolve();private stopped=false;
  constructor(private storage:ResultStorage,private access:(environmentId:string)=>Promise<ThreadAccess>,private download:(url:string)=>Promise<HtmlResultDownload>,private options:HtmlResultStoreOptions={}){}
  private failure(error:unknown,stage:HtmlResultStage):HtmlResultError {
    if(error instanceof HtmlResultError)return error;
    const rawStatus=(error as {status?:unknown}|null)?.status,status=typeof rawStatus==='number'&&Number.isInteger(rawStatus)&&rawStatus>=100&&rawStatus<=599?rawStatus:undefined;
    let signIn=false;try{signIn=this.options.isSignInError?.(error)===true;}catch{/* A host classifier cannot expose the original error. */}
    return new HtmlResultError(signIn||status===401?'sign-in':status!==undefined?'http':'connection',stage,status);
  }
  get(reference:HtmlResultReference):Promise<string>{
    const checked=readHtmlResult(reference);if(!checked||this.stopped)return Promise.reject(new HtmlResultError('unavailable','reference'));
    const key=htmlResultKey(checked),warm=this.warm.get(key);if(warm!==undefined){this.warm.delete(key);this.warm.set(key,warm);return Promise.resolve(warm);}
    const pending=this.pending.get(key);if(pending)return pending;
    const work=this.load(checked,key).then(html=>{
      if(this.stopped)throw new HtmlResultError('closed','reference');
      if(html.length<=32_000_000){this.warm.set(key,html);this.characters+=html.length;while(this.warm.size>16||this.characters>32_000_000){const oldest=this.warm.keys().next().value!;this.characters-=this.warm.get(oldest)!.length;this.warm.delete(oldest);}}
      return html;
    }).catch(error=>{throw this.failure(error,'access');}).finally(()=>{this.pending.delete(key);});this.pending.set(key,work);return work;
  }
  private async load(reference:HtmlResultReference,key:string):Promise<string>{
    const identity=htmlResultIdentity(reference),cached=await this.storage.read(key).catch(()=>undefined) as CachedPage|undefined;
    if(cached?.version===1&&cached.identity===identity&&typeof cached.html==='string'&&cached.html.length<=HTML_RESULT_MAX_BYTES&&cached.hash===contentHash(cached.html)&&new TextEncoder().encode(cached.html).byteLength<=HTML_RESULT_MAX_BYTES)return cached.html;
    if(this.stopped)throw new HtmlResultError('closed','reference');
    let stage:HtmlResultStage='access';
    try{
      const access=await this.access(reference.environmentId);
      if(this.stopped)throw new HtmlResultError('closed','access');
      stage='verification';
      const item=await access.api('/api/orchestration/turn-item',{threadId:reference.threadId,itemId:reference.itemId,...(reference.revision?{revision:reference.revision}:{})});
      const verified=htmlRenderFromToolItem(item);
      if(!isRecord(item)||!verified||item.id!==reference.itemId||item.threadId!==reference.threadId||item.runId!==reference.runId||verified.attachmentId!==reference.attachmentId||reference.revision&&item.updatedAt!==reference.revision)throw new HtmlResultError('verification',stage);
      stage='url';
      const signed=await access.api('/api/assets/create-url',{resource:{_tag:'attachment',attachmentId:verified.attachmentId,fileName:'result.html',mimeType:'text/html',disposition:'inline'}});
      const url=signedAssetUrl(signed,access.origin);if(!url)throw new HtmlResultError('invalid-url',stage);
      stage='download';
      const response=await this.download(url);
      if(response.status!==200)throw this.failure({status:response.status},stage);
      if(response.mimeType.split(';',1)[0].trim().toLowerCase()!=='text/html')throw new HtmlResultError('mime',stage);
      if(!response.bytes.byteLength||response.bytes.byteLength>HTML_RESULT_MAX_BYTES)throw new HtmlResultError('size',stage);
      let html:string;try{html=new TextDecoder('utf-8',{fatal:true}).decode(response.bytes);}catch{throw new HtmlResultError('encoding',stage);}
      if(this.stopped)throw new HtmlResultError('closed',stage);
      await this.save(key,{version:1,identity,html,hash:contentHash(html),bytes:response.bytes.byteLength}).catch(()=>{});
      return html;
    }catch(error){throw this.failure(error,stage);}
  }
  private save(key:string,page:CachedPage):Promise<void>{
    const work=this.writes.catch(()=>{}).then(async()=>{
      if(this.stopped)return;
      const {entries,retired}=nextCacheIndex(await this.storage.read('index'),key,page.bytes,HTML_RESULT_MAX_BYTES);
      await this.storage.write(key,page);
      await this.storage.write('index',entries);for(const old of retired)await this.storage.write(old,null);
    });
    this.writes=work;return work;
  }
  dispose(){this.stopped=true;this.warm.clear();this.characters=0;}
}
