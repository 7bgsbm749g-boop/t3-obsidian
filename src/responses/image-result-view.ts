import {MarkdownRenderChild,Modal,type App,type Plugin} from 'obsidian';
import {IMAGE_RESULT_LANGUAGE,parseImageResult,imageResultKey,imageResultLabel} from './image-results';
import {ImageResultStore,ImageResultError} from './image-result-store';
import {CACHE_MAX_ENTRIES} from './html-result-store';
import {clockForDocument} from '../shared/clock';

type ObjectUrlOwner=Pick<typeof URL,'createObjectURL'|'revokeObjectURL'>;
export interface ImageDimensions {width:number;height:number}
export interface CachedImageUrl {
  readonly key:string;
  readonly owner:ObjectUrlOwner;
  readonly url:string;
  readonly bytes:number;
  refs:number;
  dimensions?:ImageDimensions;
  revoked:boolean;
  readonly images:Set<HTMLImageElement>;
}
export interface ImageUrlCacheOptions {maxEntries?:number;maxBytes?:number}

const DEFAULT_MAX_BYTES=32*1024*1024;

/** Bounded, reference-counted LRU cache of verified blob URLs scoped per window
 * URL owner. Retained stream images survive render-child teardown without
 * revoking their live URLs, while unused entries revoke on eviction or unload. */
export class ImageUrlCache {
  private owners=new Map<ObjectUrlOwner,Map<string,CachedImageUrl>>();
  private failures=new Map<string,string>();
  private lru=new Set<CachedImageUrl>();
  private totalBytes=0;
  private disposed=false;
  private sweepScheduled=false;
  private cancelSweep?:()=>void;
  private readonly maxEntries:number;
  private readonly maxBytes:number;
  constructor(options:ImageUrlCacheOptions={}){
    this.maxEntries=Math.max(1,options.maxEntries??CACHE_MAX_ENTRIES);
    this.maxBytes=Math.max(1,options.maxBytes??DEFAULT_MAX_BYTES);
  }
  get size(){return this.lru.size;}
  get(owner:ObjectUrlOwner,key:string):CachedImageUrl|undefined{
    if(this.disposed)return;
    const entry=this.owners.get(owner)?.get(key);
    return entry&&!entry.revoked?entry:undefined;
  }
  acquire(owner:ObjectUrlOwner,key:string):CachedImageUrl|undefined{
    const entry=this.get(owner,key);
    if(!entry)return;
    entry.refs++;this.touch(entry);
    return entry;
  }
  acquireOrCreate(owner:ObjectUrlOwner,key:string,bytes:ArrayBuffer,mimeType:string,blobCtor:typeof Blob=Blob):CachedImageUrl{
    this.failures.delete(key);
    const existing=this.acquire(owner,key);
    if(existing)return existing;
    const url=owner.createObjectURL(new blobCtor([bytes],{type:mimeType}));
    const entry:CachedImageUrl={key,owner,url,bytes:bytes.byteLength,refs:1,revoked:false,images:new Set()};
    let map=this.owners.get(owner);
    if(!map){map=new Map();this.owners.set(owner,map);}
    map.set(key,entry);
    this.lru.add(entry);
    this.totalBytes+=entry.bytes;
    this.evict();
    return entry;
  }
  attachImage(entry:CachedImageUrl,image:HTMLImageElement){
    if(!entry.revoked)entry.images.add(image);
  }
  recordDimensions(entry:CachedImageUrl,width:number,height:number){
    if(!entry.revoked&&Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0)entry.dimensions={width,height};
  }
  release(entry:CachedImageUrl,doc?:Document){
    if(entry.refs>0)entry.refs--;
    if(this.disposed){this.revoke(entry);return;}
    this.scheduleSweep(doc);
  }
  getFailure(key:string):string|undefined{
    return this.disposed?undefined:this.failures.get(key);
  }
  recordFailure(key:string,message:string){
    if(this.disposed)return;
    this.failures.delete(key);
    this.failures.set(key,message);
    while(this.failures.size>this.maxEntries)this.failures.delete(this.failures.keys().next().value!);
  }
  clearFailure(key:string){
    this.failures.delete(key);
  }
  evictOwner(owner:ObjectUrlOwner){
    const map=this.owners.get(owner);
    if(!map)return;
    for(const entry of Array.from(map.values()))this.revoke(entry);
    this.owners.delete(owner);
  }
  invalidate(owner:ObjectUrlOwner,key:string,expectedUrl?:string){
    const entry=this.owners.get(owner)?.get(key);
    if(!entry)return;
    if(expectedUrl!==undefined&&entry.url!==expectedUrl)return;
    this.revoke(entry);
  }
  evict(){
    if(this.lru.size<=this.maxEntries&&this.totalBytes<=this.maxBytes)return;
    for(const entry of Array.from(this.lru)){
      if(this.lru.size<=this.maxEntries&&this.totalBytes<=this.maxBytes)break;
      if(this.isInUse(entry))continue;
      this.revoke(entry);
    }
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this.cancelSweep?.();this.cancelSweep=undefined;this.sweepScheduled=false;
    for(const entry of Array.from(this.lru))this.revoke(entry);
    this.owners.clear();this.failures.clear();this.lru.clear();this.totalBytes=0;
  }
  private touch(entry:CachedImageUrl){
    this.lru.delete(entry);this.lru.add(entry);
  }
  private isInUse(entry:CachedImageUrl):boolean{
    if(entry.refs>0)return true;
    for(const image of entry.images){
      if(image.isConnected===true)return true;
      entry.images.delete(image);
    }
    return false;
  }
  private revoke(entry:CachedImageUrl){
    if(this.lru.delete(entry))this.totalBytes=Math.max(0,this.totalBytes-entry.bytes);
    const map=this.owners.get(entry.owner);
    if(map?.get(entry.key)===entry){map.delete(entry.key);if(!map.size)this.owners.delete(entry.owner);}
    entry.images.clear();
    if(entry.revoked)return;
    entry.revoked=true;
    try{entry.owner.revokeObjectURL(entry.url);}catch{/* A closed popout window may already have released its object URLs. */}
  }
  private scheduleSweep(doc?:Document){
    if(this.sweepScheduled||this.disposed)return;
    this.sweepScheduled=true;
    const run=()=>{
      this.sweepScheduled=false;this.cancelSweep=undefined;
      if(this.disposed)return;
      for(const entry of this.lru){
        for(const image of entry.images){
          if(image.isConnected===false||image.isConnected!==true&&entry.refs===0)entry.images.delete(image);
        }
      }
      this.evict();
    };
    const win=doc?.defaultView;
    if(win&&typeof win.setTimeout==='function'&&typeof win.clearTimeout==='function'||typeof setTimeout==='function'&&typeof clearTimeout==='function'){
      const clock=clockForDocument(doc);
      const handle=clock.setTimeout(run,0);
      this.cancelSweep=()=>clock.clearTimeout(handle);
    }else{
      void Promise.resolve().then(()=>Promise.resolve().then(run));
    }
  }
}

const failureMessage=(error:unknown)=>error instanceof ImageResultError?error.message:'Cannot load the image. Check your T3 connection, then retry.';

/** The native code-block processor also handles callouts and Live Preview.
 * Cached object URLs are scoped per document URL owner so stream updates retain
 * live images without revoking URLs or re-verifying bytes on remount. */
export function installImageResults(app:App,plugin:Plugin,store:ImageResultStore,cacheOptions?:ImageUrlCacheOptions){
  const cache=new ImageUrlCache(cacheOptions);
  const openModals=new Set<Modal>();
  let pluginDisposed=false;
  const windowCloseRef=typeof app.workspace?.on==='function'?app.workspace.on('window-close',(_workspace,win)=>{
    const owner=(win as Window&{URL?:ObjectUrlOwner})?.URL??win?.document?.defaultView?.URL;
    if(owner)cache.evictOwner(owner);
  }):undefined;
  plugin.register(()=>{
    pluginDisposed=true;
    if(windowCloseRef)app.workspace?.offref?.(windowCloseRef);
    for(const modal of Array.from(openModals))modal.close();
    openModals.clear();
    cache.dispose();
    store.dispose();
  });
  plugin.registerMarkdownCodeBlockProcessor(IMAGE_RESULT_LANGUAGE,(source,el,ctx)=>{
    const reference=parseImageResult(source);
    if(!reference){el.createEl('p',{text:'Invalid T3 image reference.'});return;}
    const key=imageResultKey(reference),label=imageResultLabel(reference);
    el.addClass('send-to-t3-image-result');
    el.setAttribute('data-t3-image-key',key);
    const child=new MarkdownRenderChild(el);ctx.addChild(child);
    let disposed=false,loading=false,currentEntry:CachedImageUrl|undefined,activeImage:HTMLImageElement|undefined;
    let eviction=Promise.resolve();
    const doc=el.ownerDocument;
    const urls:ObjectUrlOwner=doc?.defaultView?.URL??URL;
    const blobCtor=doc?.defaultView?.Blob??Blob;
    const childModals=new Set<Modal>();
    const releaseEntry=()=>{
      if(!currentEntry)return;
      const entry=currentEntry;currentEntry=undefined;
      cache.release(entry,doc);
    };
    child.register(()=>{
      disposed=true;releaseEntry();
      if(el.isConnected!==true)for(const modal of Array.from(childModals)){childModals.delete(modal);openModals.delete(modal);modal.close();}
    });
    const renderFailure=(message:string,allowDetachedRetry:boolean)=>{
      if(pluginDisposed||disposed&&!allowDetachedRetry)return;
      activeImage=undefined;
      el.setAttribute('data-t3-image-state','error');
      el.empty();el.createEl('p',{text:message});
      const retry=el.createEl('button',{text:'Retry image'});
      retry.addEventListener('click',()=>{cache.clearFailure(key);void load(true);});
    };
    const mountEntry=(entry:CachedImageUrl,holdRef:boolean)=>{
      currentEntry=holdRef?entry:undefined;
      const displayedUrl=entry.url;
      el.setAttribute('data-t3-image-state','ready');
      el.empty();
      const button=el.createEl('button',{cls:'send-to-t3-image-open',attr:{'aria-label':'Open '+label}});
      const attr:Record<string,string>={src:displayedUrl,alt:label};
      if(entry.dimensions){attr.width=String(entry.dimensions.width);attr.height=String(entry.dimensions.height);}
      const image=button.createEl('img',{attr});
      activeImage=image;
      cache.attachImage(entry,image);
      if(!holdRef)cache.release(entry,doc);
      const recordDimensions=()=>{
        const width=image.naturalWidth,height=image.naturalHeight;
        if(typeof width==='number'&&typeof height==='number'&&width>0&&height>0){
          cache.recordDimensions(entry,width,height);
          if(typeof image.setAttribute==='function'){
            if(!image.getAttribute?.('width'))image.setAttribute('width',String(width));
            if(!image.getAttribute?.('height'))image.setAttribute('height',String(height));
          }
        }
      };
      recordDimensions();
      image.addEventListener('load',recordDimensions);
      image.addEventListener('error',()=>{
        if(pluginDisposed||activeImage!==image)return;
        const preserved=disposed&&el.isConnected===true;
        if(disposed&&!preserved)return;
        activeImage=undefined;currentEntry=undefined;
        const message=failureMessage(new ImageResultError('decode'));
        if(!entry.revoked){
          cache.invalidate(urls,key,displayedUrl);
          eviction=store.invalidate(reference).catch(()=>{/* The store also rejects these cached bytes in memory. */});
          cache.recordFailure(key,message);
        }
        renderFailure(message,preserved);
      });
      button.addEventListener('click',()=>{
        if(pluginDisposed||disposed&&el.isConnected!==true)return;
        const active=cache.get(urls,key);
        const activeUrl=active&&!active.revoked?active.url:!entry.revoked?displayedUrl:undefined;
        if(!activeUrl)return;
        const modal=new Modal(app);modal.setTitle(label);
        const modalAttr:Record<string,string>={src:activeUrl,alt:label};
        const dims=active?.dimensions??entry.dimensions;
        if(dims){modalAttr.width=String(dims.width);modalAttr.height=String(dims.height);}
        modal.contentEl.createEl('img',{cls:'send-to-t3-image-expanded',attr:modalAttr});
        openModals.add(modal);childModals.add(modal);
        const close=modal.onClose?.bind(modal);
        modal.onClose=()=>{openModals.delete(modal);childModals.delete(modal);close?.();};
        modal.open();
      });
    };
    const load=async(preservedRetry=false)=>{
      const active=()=>!pluginDisposed&&(!disposed||preservedRetry&&el.isConnected===true);
      if(!active()||loading)return;
      loading=true;activeImage=undefined;el.setAttribute('data-t3-image-state','loading');el.empty();el.createEl('p',{text:'Loading image…'});
      try{
        await eviction;if(!active())return;
        const warm=cache.acquire(urls,key);
        if(warm){mountEntry(warm,!disposed);return;}
        const result=await store.get(reference);if(!active())return;
        mountEntry(cache.acquireOrCreate(urls,key,result.bytes,result.mimeType,blobCtor),!disposed);
      }catch(error){
        if(!active())return;
        const message=failureMessage(error);
        cache.recordFailure(key,message);
        renderFailure(message,preservedRetry&&el.isConnected===true);
      }finally{loading=false;}
    };
    const cached=cache.acquire(urls,key);
    const failed=cached?undefined:cache.getFailure(key);
    if(cached)mountEntry(cached,true);
    else if(failed)renderFailure(failed,false);
    else void load();
  });
}
