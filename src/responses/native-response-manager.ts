import {isRecord,toError} from '../shared/values';
import {streamMemory} from '../app/stream-memory-diagnostics';
import {editorCM,nativeMarkdownView} from '../shared/native-editor';
import {scheduleTimeout as setTimeout,cancelTimeout as clearTimeout} from '../shared/clock';
import {containsResponseBoundary} from './response-container';
import {stoppedResponseBody} from './response-stop';
import {failedStreamBody} from '../connection/t3-response-limits';
import {responseConnectionBody,type ResponseConnectionIssue} from '../connection/sign-in-state';
import type {App,MarkdownView} from 'obsidian';
import type {Transaction} from '@codemirror/state';
import {NativeResponseView} from './native-response-view';
import {responseAnchor,responseRegion,type LocalResponse} from './native-response-projection';
import type {ResponseRecord} from './response-record';
import {regionBody,initialRegion} from '../conversations/inline-thread';
import {logEvent,diagnosticEnabled} from '../app/diagnostics';
import type {DirectInlineUpdate} from './direct-inline-preview';
import {loadNativePreviews,checkedNativePreview,sameNativePreview,previewMatches,previewMessageId,MAX_NATIVE_PREVIEWS,MAX_NATIVE_PREVIEW_CHARACTERS,type NativePreviewEntry,type NativePreviewSnapshot} from './native-preview-cache';
import type {NativeStoppedResponse,NativeStoppedStore,NativeStoppedReference} from './native-stop-store';
import {finishedStreamBlocks} from './stream-block';

const needsProjection=(document:string)=>document.includes('data-t3-tool-group=')&&document.includes('send-to-t3-tool-group-content')||finishedStreamBlocks(document).length>0;

const managers=new WeakMap<App,NativeResponseManager>();
export function nativeResponses(app:App){let manager=managers.get(app);if(!manager){manager=new NativeResponseManager(app);managers.set(app,manager);}return manager;}
interface FinalSaveFence {
  path:string;released:boolean;sealed:boolean;invalid:boolean;failure?:unknown;
  panes:Map<MarkdownView,MarkdownView['file']>;
  members:Map<NativeResponseView,{ready:boolean;work:Promise<void>;release?:()=>void}>;
}
/** Each native view owns its projection, history and selection. Saved content
 * is compared independently across views; streaming never copies an editor
 * buffer over a competing view. Conflicts adopt fresh saved text automatically. */
export class NativeResponseManager {
  private localStops=new Map<string,NativeStoppedResponse>();
  private stopReferences=new Map<string,NativeStoppedReference>();
  private stopLoads=new Map<string,Promise<NativeStoppedResponse|undefined>>();
  private stopMoves=Promise.resolve();
  private stopKey?:string;
  private stoppedStore?:NativeStoppedStore;
  private stoppedRestore?:Promise<void>;
  private stoppedRestoreFailure?:unknown;
  private pendingStops=new Map<string,Promise<void>>();
  private stopFailures=new Map<string,unknown>();
  private views=new Map<MarkdownView,NativeResponseView>();
  private uninitializedViews=new WeakSet<NativeResponseView>();
  private provisional=new Map<string,{path:string;body:string}>();
  private streams=new Map<string,DirectInlineUpdate>();
  private connectionIssues=new Map<string,ResponseConnectionIssue>();
  connectionIssue(id:string){return this.connectionIssues.get(id);}
  connection(id:string,issue?:ResponseConnectionIssue){
    if(this.connectionIssues.get(id)?.kind===issue?.kind)return;
    if(issue)this.connectionIssues.set(id,issue);else this.connectionIssues.delete(id);
    this.refresh();
  }
  private records=new Map<string,ResponseRecord>();
  memoryStatus(){
    let documentLength=0;for(const view of this.views.keys())documentLength+=editorCM(view.editor)?.state.doc.length??0;
    let retainedCharacters=0;for(const update of this.streams.values())retainedCharacters+=update.body.length;
    for(const entry of this.cached.values())retainedCharacters+=entry.body.length;
    return {viewCount:this.views.size,documentLength,streamCount:this.streams.size,previewCount:this.cached.size,retainedCharacters,recordCount:this.records.size,refreshQueuedCount:this.streamRefreshPaths.size,saveFenceCount:this.activeFinalSaves.size};
  }
  private lifetime=0;
  private streamRefreshPaths=new Set<string>();
  private streamRefreshQueued=false;
  private relocations=new Map<string,Map<string,string>>();
  private previewVault?:string;
  private cached=new Map<string,NativePreviewEntry>();
  private reconnecting=new Set<string>();
  private savePreviews?:(snapshot:NativePreviewSnapshot)=>Promise<void>;
  private previewDirty=false;
  private previewTimer?:ReturnType<typeof setTimeout>;
  private previewWork?:Promise<void>;
  private previewSaveFailed=false;
  private savedAdoptions=new Map<MarkdownView,Promise<void>>();
  constructor(private app:App){}
  private adoptSaved(view:MarkdownView){
    const pending=this.savedAdoptions.get(view);if(pending)return pending;
    const lifetime=this.lifetime;
    // Defer until the native update has returned. A pane echo is not a saved
    // revision. Never write a competing local buffer or retain a recovery copy.
    const work=Promise.resolve().then(async()=>{
      const initial=this.view(view),initialFile=view.file,initialPath=initialFile?.path;if(!initial?.conflictRecord())return;
      const release=await initial.beginFinalSave(true);
      try{
        if(this.lifetime!==lifetime||this.view(view)!==initial||view.file!==initialFile||view.file?.path!==initialPath)return;
        for(let attempt=0;attempt<3;attempt++){
          const adapter=this.view(view),file=view.file,conflict=adapter?.conflictRecord();
          if(!adapter||!file||!conflict||!this.app.workspace.getLeavesOfType('markdown').some(leaf=>leaf.view===view))return;
          const path=file.path,disk=await this.app.vault.read(file);
          const current=()=>this.lifetime===lifetime&&this.view(view)===adapter&&view.file===file&&file.path===path&&this.app.workspace.getLeavesOfType('markdown').some(leaf=>leaf.view===view);
          if(!current())return;
          const checked=await this.app.vault.read(file);if(!current())return;
          if(disk!==checked||adapter.conflictRecord()!==conflict)continue;
          if(adapter.adoptSaved(disk,this.completed(path,disk,new Set(adapter.responseIds())))){
            const fence=this.activeFinalSaves.get(path);if(fence)fence.invalid=true;
            this.refresh();
          }
          return;
        }
      }finally{release();}
    }).catch(()=>{}).finally(()=>{if(this.savedAdoptions.get(view)===work)this.savedAdoptions.delete(view);});
    this.savedAdoptions.set(view,work);return work;
  }
  configurePreviewCache(vaultId:string,saved:unknown,save:(snapshot:NativePreviewSnapshot)=>Promise<void>){
    this.stopKey=`t3-local-response-stops-v1:${vaultId}`;
    const stops:unknown=this.app.loadLocalStorage(this.stopKey);
    if(Array.isArray(stops))for(const stop of stops as unknown[])if(isRecord(stop)&&typeof stop.id==='string'&&typeof stop.path==='string'&&typeof stop.body==='string'&&typeof stop.hidden==='boolean')this.localStops.set(stop.id,stop as unknown as NativeStoppedResponse);
    this.previewVault=vaultId;this.savePreviews=save;this.cached.clear();this.reconnecting.clear();
    for(const entry of loadNativePreviews(saved,vaultId)){this.cached.set(entry.id,entry);this.reconnecting.add(entry.id);}
    this.refresh();
  }
  async configureStoppedStore(store:NativeStoppedStore){
    this.stoppedStore=store;const legacy=[...this.localStops.values()].map(stop=>({...stop})),lifetime=this.lifetime;
    const work=(async()=>{
      const restored=await store.list(),ids=new Set(restored.map(stop=>stop.id));
      if(this.lifetime!==lifetime)return;
      for(const {id,path,hidden} of restored)this.stopReferences.set(id,{id,path,hidden});
      for(const id of ids)if(!this.pendingStops.has(id))this.localStops.delete(id);
      // Retain the old full bodies until each missing IndexedDB body/index is
      // committed. A crash between migration and clearing is harmless.
      for(const stop of legacy)if(!ids.has(stop.id)){await store.write(stop);if(this.lifetime===lifetime)this.stopReferences.set(stop.id,{id:stop.id,path:stop.path,hidden:stop.hidden});}
      if(this.stopKey&&legacy.length)this.app.saveLocalStorage(this.stopKey,[]);
      if(this.lifetime!==lifetime)return;
      this.pruneStoppedBodies();await Promise.all([...this.stopReferences.values()].filter(stop=>this.needsStoppedBody(stop)).map(stop=>this.loadStoppedBody(stop.id)));
      this.stoppedRestoreFailure=undefined;if(this.lifetime===lifetime)this.refresh();
    })().catch(error=>{this.stoppedRestoreFailure=error;throw error;});
    this.stoppedRestore=work;try{await work;}finally{if(this.stoppedRestore===work)this.stoppedRestore=undefined;}
  }
  private needsStoppedBody(stop:NativeStoppedReference){
    if(!this.app.vault.getFileByPath(stop.path))return false;
    return this.app.workspace.getLeavesOfType('markdown').some(leaf=>{
      const view=leaf.view as MarkdownView;if(view.file?.path!==stop.path||typeof view.getViewData!=='function')return false;
      try{return !!responseRegion(this.view(view)?.recoveryDocument()??view.getViewData(),stop.id);}catch{return false;}
    });
  }
  private pruneStoppedBodies(){
    for(const [id,stop] of this.localStops)if(this.stopReferences.has(id)&&!this.pendingStops.has(id)&&!this.stopFailures.has(id)&&!this.needsStoppedBody(stop))this.localStops.delete(id);
  }
  private loadStoppedBody(id:string,force=false):Promise<NativeStoppedResponse|undefined>{
    const loaded=this.localStops.get(id);if(loaded)return Promise.resolve(loaded);
    const pending=this.stopLoads.get(id);if(pending)return pending;
    const reference=this.stopReferences.get(id),store=this.stoppedStore,lifetime=this.lifetime;if(!reference||!store)return Promise.resolve(undefined);
    const work=store.readAll([id]).then(stops=>{
      const stop=stops.find(stop=>stop.id===id);if(!stop)throw Error('A frozen response body needs recovery.');
      if(this.lifetime!==lifetime||this.stopReferences.get(id)!==reference)return;
      this.stopFailures.delete(id);const current={...stop,path:reference.path};if(force||this.needsStoppedBody(reference))this.localStops.set(id,current);return current;
    }).catch(error=>{if(this.lifetime===lifetime)this.stopFailures.set(id,error);throw error;}).finally(()=>{if(this.stopLoads.get(id)===work)this.stopLoads.delete(id);if(this.lifetime===lifetime)this.refresh();});
    this.stopLoads.set(id,work);return work;
  }
  private retainStop(stop:NativeStoppedResponse){
    const previous=this.pendingStops.get(stop.id),snapshot={...stop},store=this.stoppedStore!,lifetime=this.lifetime;
    const work=(async()=>{
      if(previous)await previous.catch(()=>{});
      await store.write(snapshot);
      if(this.lifetime!==lifetime)return;
      this.stopReferences.set(stop.id,{id:snapshot.id,path:snapshot.path,hidden:snapshot.hidden});
      this.stopFailures.delete(stop.id);
      // Keep all recovery copies until body and index are durable.
      this.streams.delete(stop.id);this.forgetPreview(stop.id);this.refresh();
    })().catch(error=>{if(this.lifetime===lifetime)this.stopFailures.set(stop.id,error);throw error;});
    this.pendingStops.set(stop.id,work);void work.finally(()=>{if(this.pendingStops.get(stop.id)===work)this.pendingStops.delete(stop.id);if(this.lifetime===lifetime)this.pruneStoppedBodies();}).catch(()=>{});return work;
  }
  private dirtyPreview(){
    this.previewDirty=true;
    if(this.previewTimer===undefined)this.previewTimer=setTimeout(()=>{this.previewTimer=undefined;void this.flushPreviewCache();},500);
  }
  async flushPreviewCache():Promise<void>{
    if(this.previewTimer!==undefined){clearTimeout(this.previewTimer);this.previewTimer=undefined;}
    if(this.previewWork){await this.previewWork;if(this.previewDirty)await this.flushPreviewCache();return;}
    if(!this.previewDirty||!this.savePreviews||!this.previewVault)return;
    this.previewDirty=false;
    const snapshot:NativePreviewSnapshot={version:1,vaultId:this.previewVault,entries:[...this.cached.values()].map(entry=>({...entry}))};
    const work=this.savePreviews(snapshot).then(()=>{this.previewSaveFailed=false;}).catch(()=>{this.previewSaveFailed=true;this.previewDirty=true;});this.previewWork=work;
    try{await work;}finally{if(this.previewWork===work)this.previewWork=undefined;}
  }
  async prepareReload(){
    if(this.finalSaveQueues.size)throw Error('Waiting for a final response save before reloading.');
    await Promise.all([...this.views].filter(([,adapter])=>adapter.conflictRecord()).map(([view])=>this.adoptSaved(view)));
    await this.flushPreviewCache();
    if(this.stoppedRestore)await this.stoppedRestore.catch(()=>{});
    await this.stopMoves;await Promise.allSettled([...this.stopLoads.values()]);
    while(this.pendingStops.size)await Promise.allSettled([...this.pendingStops.values()]);
    if(this.stoppedRestoreFailure||this.stopFailures.size)throw Error('Waiting for durable frozen response storage before reloading.');
    await this.flushPreviewCache();
    if(this.pendingStops.size||this.stoppedRestore)throw Error('Waiting for durable frozen response storage before reloading.');
    if(this.finalSaveQueues.size)throw Error('Waiting for a final response save before reloading.');
    if(this.previewSaveFailed)throw Error('Waiting for durable response recovery before reloading.');
    for(const adapter of this.views.values()){
      if(adapter.conflictRecord())throw Error('Waiting for the saved note or response completion evidence before reloading.');
      for(const id of adapter.responseIds()){
        if(this.localStops.has(id)||this.cached.has(id))continue;
        throw Error('Waiting for this response to retain its recovery state before reloading.');
      }
    }
  }
  private forgetPreview(id:string){if(this.cached.delete(id))this.dirtyPreview();this.reconnecting.delete(id);}
  private rememberPreview(record:ResponseRecord,body:string){
    if(!this.previewVault||record.request.vaultId!==this.previewVault||this.reconnecting.has(record.request.id)||this.localStops.has(record.request.id))return;
    const request=record.request,stream=this.streams.get(request.id);
    const entry:NativePreviewEntry={id:request.id,vaultId:request.vaultId,notePath:record.state?.notePath??request.notePath,threadId:request.threadId,projectId:request.projectId,threadEnvironmentId:request.threadEnvironmentId,messageId:previewMessageId(record),epoch:record.epoch,revision:record.revision,sequence:stream?.sequence??-1,body};
    const old=this.cached.get(entry.id);if(old&&sameNativePreview(old,entry))return;
    if(!checkedNativePreview(entry,this.previewVault,old))return;
    this.cached.delete(entry.id);this.cached.set(entry.id,entry);
    let characters=[...this.cached.values()].reduce((n,item)=>n+item.body.length,0);
    while(this.cached.size>MAX_NATIVE_PREVIEWS||characters>MAX_NATIVE_PREVIEW_CHARACTERS){const oldest=this.cached.values().next().value!;characters-=oldest.body.length;this.cached.delete(oldest.id);this.reconnecting.delete(oldest.id);}
    this.dirtyPreview();
  }
  deleted(path:string){for(const [id,stop] of this.localStops)if(stop.path===path||stop.path.startsWith(path+'/'))this.localStops.delete(id);for(const entry of [...this.cached.values()])if(entry.notePath===path||entry.notePath.startsWith(path+'/'))this.forgetPreview(entry.id);void this.flushPreviewCache();}
  /** A vault rename keeps the TFile and response identity; reply records can
   * lag behind it (particularly across mobile Sync). */
  renamed(before:string,after:string){
    const moved=(path:string)=>path===before||path.startsWith(before+'/')?after+path.slice(before.length):path;
    const ids=new Set([...this.provisional].filter(([,item])=>moved(item.path)!==item.path).map(([id])=>id));
    for(const [id,record] of this.records)if(moved(record.state?.notePath??record.request.notePath)!==(record.state?.notePath??record.request.notePath))ids.add(id);
    for(const id of ids){
      const aliases=this.relocations.get(id)??new Map<string,string>();
      for(const [path,destination] of aliases)aliases.set(path,moved(destination));
      aliases.set(before,after);this.relocations.set(id,aliases);
    }
    const movedStops:NativeStoppedResponse[]=[];for(const stop of this.localStops.values()){const path=moved(stop.path);if(path!==stop.path){stop.path=path;movedStops.push(stop);}}
    for(const [id,stop] of this.stopReferences)if(moved(stop.path)!==stop.path)this.stopReferences.set(id,{...stop,path:moved(stop.path)});
    if(this.stoppedStore){
      const store=this.stoppedStore;
      this.stopMoves=this.stopMoves.catch(()=>{}).then(()=>store.relocate(before,after));void this.stopMoves.catch(error=>{this.stoppedRestoreFailure=error;});
      for(const stop of movedStops)void this.retainStop(stop).catch(()=>{});
    }
    for(const item of this.provisional.values())item.path=moved(item.path);
    for(const entry of this.cached.values()){const path=moved(entry.notePath);if(path!==entry.notePath){entry.notePath=path;this.dirtyPreview();}}
    for(const item of this.streams.values())item.request={...item.request,notePath:moved(item.request.notePath)};
    for(const [id,record] of this.records){const current=record.state?.notePath??record.request.notePath,next=moved(current);if(next!==current)this.records.set(id,{...record,state:{...record.state!,notePath:next}});}
    this.refresh();
  }
  view(view:MarkdownView){const adapter=this.views.get(view);return adapter&&!adapter.isDisposed()?adapter:undefined;}
  toolGroup(element:HTMLElement,ref:string){for(const [view,adapter] of this.views)if(view.contentEl.contains(element))return adapter.toolGroup(ref);}
  renderToolBody(element:HTMLElement,body:string){for(const [view,adapter] of this.views)if(view.contentEl.contains(element))return adapter.renderToolBody(body,element.getAttribute('data-t3-tool-ref')??undefined);return body;}
  preview(view:MarkdownView,id:string,body:string){this.provisional.set(id,{path:view.file!.path,body});this.refresh();}
  stoppedBody(id:string){return this.localStops.get(id)?.body;}
  stop(id:string,path?:string,hidden=false,sourceView?:MarkdownView):Promise<void>|void{
    if(this.stopReferences.has(id)&&!this.localStops.has(id))return this.loadStoppedBody(id,true).then(stop=>{if(!stop)throw Error('The frozen response is unavailable.');this.localStops.set(id,stop);return this.stop(id,path,hidden,sourceView);});
    this.connectionIssues.delete(id);
    const record=this.records.get(id),provisional=this.provisional.get(id),cached=this.cached.get(id);
    const previous=this.localStops.get(id),nextPath=path??previous?.path??provisional?.path??cached?.notePath??record?.state?.notePath??record?.request.notePath??'',nextHidden=hidden||previous?.hidden===true;
    if(previous&&previous.path===nextPath&&previous.hidden===nextHidden){const pending=this.pendingStops.get(id);if(pending)return pending;if(this.stopFailures.has(id))return this.retainStop(previous);return;}
    const current=(sourceView?this.view(sourceView)?.responseBody(id):undefined)??[...this.views.values()].map(view=>view.responseBody(id)).find(body=>body!==undefined)??this.streams.get(id)?.body??provisional?.body??cached?.body??record?.state?.body??'';
    this.localStops.set(id,{id,path:nextPath,body:nextHidden?'':previous?.body??stoppedResponseBody(current),hidden:nextHidden});
    // The display is sealed synchronously, before persistence or remote work.
    this.refresh();return this.retainStop(this.localStops.get(id)!);
  }
  stream(update:DirectInlineUpdate){
    if(this.localStops.has(update.request.id)||this.stopReferences.has(update.request.id))return;
    const record=this.records.get(update.request.id),previous=this.streams.get(update.request.id);
    if(record&&(record.request.vaultId!==update.request.vaultId||record.request.threadId!==update.request.threadId||record.request.projectId!==update.request.projectId||record.request.threadEnvironmentId!==update.request.threadEnvironmentId))return;
    if(previous&&previous.sequence>update.sequence)return;
    const cached=this.cached.get(update.request.id),restoring=this.reconnecting.has(update.request.id);
    if(record&&update.messageId!==previewMessageId(record))return;
    if(cached&&restoring){
      if(!record||!previewMatches(cached,record)||update.sequence<cached.sequence)return;
      this.reconnecting.delete(update.request.id);
    }
    const path=record?.state?.notePath??update.request.notePath;
    this.streams.set(update.request.id,{...update,request:{...update.request,notePath:path}});
    if(update.phase!=='running'||previous?.phase!=='running'||update.failure||JSON.stringify(update.displayedInputIds)!==JSON.stringify(previous?.displayedInputIds)||restoring){this.refresh(new Set([path,previous?.request.notePath??path]));return;}
    this.streamRefreshPaths.add(path);this.streamRefreshPaths.add(previous?.request.notePath??path);
    if(!this.streamRefreshQueued){this.streamRefreshQueued=true;const lifetime=this.lifetime;queueMicrotask(()=>{this.streamRefreshQueued=false;if(lifetime!==this.lifetime){this.streamRefreshPaths.clear();return;}const paths=this.streamRefreshPaths;this.streamRefreshPaths=new Set();this.refresh(paths);});}
  }
  localCompleted(id:string,path:string){this.localStops.delete(id);this.records.delete(id);this.streams.delete(id);this.connectionIssues.delete(id);this.provisional.delete(id);this.forgetPreview(id);this.refresh(new Set([path]));}
  async receive(record:ResponseRecord){
    const cached=this.cached.get(record.request.id);
    const old=this.records.get(record.request.id);
    const path=record.state?.notePath??record.request.notePath;
    const move=[...this.relocations.get(record.request.id)??[]].sort((a,b)=>b[0].length-a[0].length).find(([before])=>path===before||path.startsWith(before+'/'));
    if(move)record={...record,state:{...record.state!,notePath:move[1]+path.slice(move[0].length)}};
    if(cached){
      if(!previewMatches(cached,record))this.forgetPreview(record.request.id);
      else if(cached.sequence===-1&&record.state?.body!==undefined)this.reconnecting.delete(record.request.id);
    }
    this.provisional.delete(record.request.id);this.records.set(record.request.id,record);
    // Metadata and presence updates belong to this binding. Preserve immediate
    // delivery without reading/rendering every unrelated open native note.
    // Both locations remain current.
    const affected=new Set([path,record.state?.notePath??record.request.notePath]);
    if(old)affected.add(old.state?.notePath??old.request.notePath);
    if(cached)affected.add(cached.notePath);
    this.refresh(affected);
    if(cached&&!this.cached.has(record.request.id))await this.flushPreviewCache();
  }
  private completed(path:string,document:string,pending:ReadonlySet<string>){
    if(!pending.size)return [];
    const ids=[...this.records.values()].filter(record=>pending.has(record.request.id)&&record.request.nativeProjection&&(record.state?.notePath??record.request.notePath)===path&&!responseRegion(document,record.request.id)).map(record=>record.request.id);
    // A single incoming file can finish several responses. Do not retire one
    // while another missing anchor belongs to no registered response.
    return [...pending].some(id=>!responseRegion(document,id)&&!ids.includes(id))?[]:ids;
  }
  private normalize(path:string,document:string){
    const ids=[...this.records.values()].filter(record=>(record.state?.notePath??record.request.notePath)===path).map(record=>record.request.id);
    ids.push(...[...this.provisional].filter(([,item])=>item.path===path).map(([id])=>id));
    for(const id of new Set(ids)){if(!containsResponseBoundary(document,id))continue;const region=responseRegion(document,id);if(region)document=document.slice(0,region.from)+responseAnchor(id,document)+document.slice(region.to);}
    return document;
  }
  installLoading(prototype:MarkdownView){
    // eslint-disable-next-line @typescript-eslint/unbound-method, @typescript-eslint/no-this-alias -- Capture the original identity for exact restoration; each invocation uses the native receiver with .call().
    const original=prototype.setViewData,manager=this;
    if(typeof original!=='function')return ()=>{};
    let active=true;
    const wrapped:MarkdownView['setViewData']=function(this:MarkdownView,incoming,clear){
      if(active&&!manager.view(this)&&this.file&&this.getState().source!==true&&needsProjection(incoming)){
        try{manager.wrap(this,incoming,{set:original,clear});return;}
        catch(error){
          // A damaged pre-existing note must remain readable. Fall back only
          // if initialization left the native methods intact; never bypass a
          // retained save guard after a partially failed native update.
          if(this.setViewData!==wrapped)throw error;
        }
      }
      return original.call(this,incoming,clear);
    };
    prototype.setViewData=wrapped;
    return ()=>{active=false;if(prototype.setViewData===wrapped)prototype.setViewData=original;};
  }
  private wrap(view:MarkdownView,saved=view.getViewData(),initial?:{set:MarkdownView['setViewData'];clear:boolean}){
    const file=view.file;if(!file)throw Error('The native response note closed before final delivery.');
    let adapter!:NativeResponseView;
    adapter=new NativeResponseView(view,saved,()=>{
      const fence=this.activeFinalSaves.get(file.path);if(fence)fence.invalid=true;
      void this.adoptSaved(view);
    },async()=>view.file===file?this.app.vault.read(file):undefined,incoming=>this.normalize(file.path,incoming),incoming=>this.completed(file.path,incoming,new Set(adapter.responseIds())),initial);
    this.views.set(view,adapter);streamMemory.sample('view-open',()=>this.memoryStatus());this.uninitializedViews.add(adapter);
    const fence=this.activeFinalSaves.get(file.path);if(fence)this.joinFinalSave(fence,adapter);
    return adapter;
  }
  refresh(paths?:ReadonlySet<string>){
    this.pruneStoppedBodies();
    const live=new Set(this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView));
    for(const [view,adapter] of this.views)if(!live.has(view)||adapter.isDisposed()){if(!adapter.isDisposed())adapter.dispose(true);this.views.delete(view);streamMemory.sample('view-close',()=>this.memoryStatus());}
    for(const view of live){
      if(!view.file||typeof view.getViewData!=='function'||paths&&!paths.has(view.file.path))continue;
      try{
        let adapter=this.view(view);
        const fence=this.activeFinalSaves.get(view.file.path);if(adapter&&fence)this.joinFinalSave(fence,adapter);
        let saved=adapter?adapter.saved():view.getViewData();
        const waiting=[...this.stopReferences.values()].filter(stop=>stop.path===view.file!.path&&!this.localStops.has(stop.id)&&!this.stopFailures.has(stop.id)&&this.needsStoppedBody(stop));
        if(waiting.length){for(const stop of waiting)void this.loadStoppedBody(stop.id).catch(()=>{});continue;}
        const responses:LocalResponse[]=[...this.provisional.entries()].filter(([,item])=>item.path===view.file!.path).map(([id,item])=>({id,body:item.body}));
        for(const entry of [...this.cached.values()]){
          if(!this.reconnecting.has(entry.id)||entry.notePath!==view.file.path)continue;
          const region=responseRegion(saved,entry.id);
          if(!region||saved.slice(region.from,region.to)!==responseAnchor(entry.id,saved)){this.forgetPreview(entry.id);continue;}
          if(!this.records.has(entry.id)&&!responses.some(response=>response.id===entry.id))responses.push({id:entry.id,body:entry.body});
        }
        for(const record of this.records.values()){
          if((record.state?.notePath??record.request.notePath)!==view.file.path)continue;
          const id=record.request.id;
          if(!containsResponseBoundary(saved,id))continue;
          const region=responseRegion(saved,id);
          if(!region||saved.slice(region.from,region.to)!==responseAnchor(id,saved))continue;
          const importing=record.request.importTurn?.messageId===previewMessageId(record);
          const body=this.streams.get(id)?.body??record.state?.body??regionBody(initialRegion(id,record.request.initialInput,record.request.notePath.split('/').at(-1)!.replace(/\.md$/i,''),record.request.intermediateMode,{startedAt:record.request.createdAt},importing?'importing':'sending').text,id)!.body;
          const cached=this.cached.get(id),restoring=cached&&this.reconnecting.has(id)&&previewMatches(cached,record);
          const stream=this.streams.get(id),failure=stream?.completionVerified?undefined:stream?.failure;
          const failureBody=restoring?cached.body:body;
          const displayed=failure?failedStreamBody(failureBody):body;
          if(!restoring)this.rememberPreview(record,displayed);
          const terminal=['complete','interrupted','error'].includes(record.state?.status??'')||stream?.completionVerified||['complete','interrupted','error'].includes(stream?.phase??'');
          const connection=this.connectionIssues.get(id),visible=restoring&&!failure?cached.body:displayed;
          // Losing the connection pauses viewport work; it does not finish the
          // response or revoke the reader's explicit Follow choice.
          responses.push({id,body:connection?responseConnectionBody(visible,connection,id):visible,movable:!terminal&&!failure&&!connection,stoppable:!terminal,followable:!terminal&&!failure,followPaused:!!connection});
        }
        for(const stop of this.localStops.values()){
          if(stop.path!==view.file.path||!responseRegion(saved,stop.id)||adapter?.hasMaterialized(stop.id))continue;
          const index=responses.findIndex(response=>response.id===stop.id);
          const sealed={id:stop.id,body:stop.hidden?'':stop.body,followable:false};
          if(index>=0)responses[index]=sealed;else responses.push(sealed);
        }
        if(!adapter&&(fence||responses.length||needsProjection(saved))){
          adapter=this.wrap(view,saved);
        }
        if(adapter){
          adapter.registerLocalBindings([...this.records.values()].filter(record=>(record.state?.notePath??record.request.notePath)===view.file!.path).map(record=>record.request.id));
          const inputs=responses.flatMap(response=>{
            const stream=this.streams.get(response.id);
            if(!stream||stream.failure)return [];
            return [{id:response.id,steering:(stream.request.localSteering??[]).map(input=>({...input,confirmed:!!stream.checkpoint?.bindings?.[input.messageId]&&!!stream.displayedInputIds?.includes(input.messageId)}))}];
          });
          adapter.setResponses(responses,inputs);
        }
      }catch{/* The next refresh tries this view again. */}
      if(this.view(view)?.conflictRecord())void this.adoptSaved(view);
    }
  }
  filter(transaction:Transaction){for(const adapter of this.views.values()){const result=adapter.filterTransaction(transaction);if(Array.isArray(result))return result;}return transaction;}
  savedViews(path:string){return this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView).filter(view=>view.file?.path===path&&(view.getMode()!=='preview'||!!this.view(view))).map(view=>({view,saved:()=>this.view(view)?.saved()??view.getViewData()}));}
  private finalSaveQueues=new Map<string,Promise<void>>();
  private activeFinalSaves=new Map<string,FinalSaveFence>();
  private nativePanes(path:string){return this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView).filter(view=>view.file?.path===path&&typeof view.getViewData==='function');}
  private joinFinalSave(fence:FinalSaveFence,adapter:NativeResponseView){
    if(fence.released||fence.members.has(adapter))return;
    if(fence.sealed)fence.invalid=true;
    const member:{ready:boolean;work:Promise<void>;release?:()=>void}={ready:false,work:Promise.resolve()};fence.members.set(adapter,member);
    // beginFinalSave installs the constructor-bound save gate synchronously,
    // before its first awaited drain. A pane opened during a held write joins
    // immediately; its pending captured save can never count as verified.
    member.work=adapter.beginFinalSave().then(async release=>{
      if(fence.released){release();return;}member.release=release;
      if(this.uninitializedViews.has(adapter)){
        const file=adapter.view.file;if(!file||file.path!==fence.path)throw Error('The native response note moved before final delivery.');
        const disk=await this.app.vault.read(file);if(fence.released)return;
        if(adapter.view.file!==file||file.path!==fence.path||adapter.isDisposed())throw Error('The native response note changed during final delivery.');
        adapter.initializeDiskBaseline(disk);this.uninitializedViews.delete(adapter);
      }
      member.ready=true;
    }).catch(error=>{fence.failure=error;fence.invalid=true;});
  }
  private admitFinalSavePanes(fence:FinalSaveFence){
    for(const view of this.nativePanes(fence.path))this.joinFinalSave(fence,this.view(view)??this.wrap(view));
  }
  /** Recheck actual pane identity and native save capture, not just equal
   * bytes. A split/file switch after the final snapshot defers this attempt. */
  finalSaveReady(path:string){
    const fence=this.activeFinalSaves.get(path);if(!fence||fence.released)return false;
    try{this.admitFinalSavePanes(fence);}catch(error){fence.failure=error;fence.invalid=true;}
    const panes=this.nativePanes(path);
    if(panes.length!==fence.panes.size||panes.some(view=>fence.panes.get(view)!==view.file))fence.invalid=true;
    return fence.sealed&&!fence.invalid&&!fence.failure&&panes.every(view=>{
      const adapter=this.view(view),member=adapter&&fence.members.get(adapter);return !!member?.ready&&!nativeMarkdownView(view).saving;
    });
  }
  async beginFinalSave(path:string):Promise<()=>void>{
    const timed=diagnosticEnabled('note.save.fence'),started=timed?performance.now():0;let held=0;
    const previous=this.finalSaveQueues.get(path)??Promise.resolve();let unlock!:()=>void;
    const lock=new Promise<void>(resolve=>{unlock=resolve;}),tail=previous.then(()=>lock);this.finalSaveQueues.set(path,tail);
    await previous;
    const fence:FinalSaveFence={path,released:false,sealed:false,invalid:false,panes:new Map(),members:new Map()};this.activeFinalSaves.set(path,fence);
    const release=()=>{if(fence.released)return;fence.released=true;if(timed&&held)logEvent('note.save.fence',{waitMs:held-started,holdMs:performance.now()-held,panes:fence.panes.size,invalid:fence.invalid});for(const member of [...fence.members.values()].reverse())member.release?.();if(this.activeFinalSaves.get(path)===fence)this.activeFinalSaves.delete(path);unlock();if(this.finalSaveQueues.get(path)===tail)this.finalSaveQueues.delete(path);};
    try{
      for(;;){
        this.admitFinalSavePanes(fence);await Promise.all([...fence.members.values()].map(member=>member.work));
        if(fence.failure)throw toError(fence.failure);
        const panes=this.nativePanes(path);
        if(panes.some(view=>!this.view(view)||!fence.members.get(this.view(view)!)?.ready))continue;
        fence.panes=new Map(panes.map(view=>[view,view.file]));fence.sealed=true;
        if(!this.finalSaveReady(path))throw Error('The native panes changed before final delivery.');
        held=timed?performance.now():0;streamMemory.sample('save',()=>this.memoryStatus());return release;
      }
    }catch(error){release();throw error;}
  }
  prepare(path:string,before:string,after:string,ids:string[]){if(this.activeFinalSaves.has(path)&&!this.finalSaveReady(path))throw Error('The native panes changed before final delivery.');for(const [view,adapter] of this.views)if(view.file?.path===path)adapter.prepareMaterialization(before,after,ids);}
  cancel(path:string){for(const [view,adapter] of this.views)if(view.file?.path===path)adapter.cancelMaterialization();}
  committed(path:string,saved:string,ids:string[]){for(const [view,adapter] of this.views)if(view.file?.path===path){if(this.uninitializedViews.has(adapter)){adapter.initializeDiskBaseline(saved,true);this.uninitializedViews.delete(adapter);}if(!adapter.resolveCommitted(saved,ids))throw Error('A native pane did not adopt the saved result.');}}
  dispose(){this.savedAdoptions.clear();void this.flushPreviewCache();this.lifetime++;this.localStops.clear();this.stopReferences.clear();this.stopLoads.clear();this.stopFailures.clear();for(const adapter of this.views.values())adapter.dispose();this.views.clear();this.records.clear();this.provisional.clear();this.streams.clear();this.connectionIssues.clear();this.relocations.clear();this.reconnecting.clear();streamMemory.sample('dispose',()=>this.memoryStatus());}
}
