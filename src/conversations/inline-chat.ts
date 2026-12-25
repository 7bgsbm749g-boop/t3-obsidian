import {isRecord} from '../shared/values';
import {cancelTimeout as clearTimeout,scheduleTimeout as setTimeout} from '../shared/clock';
import type {DirectInlineUpdate} from '../responses/direct-inline-preview';
import {nativeResponses} from '../responses/native-response-manager';
import {responseAnchor} from '../responses/native-response-projection';
import type {ExplorerResponse} from '../responses/explorer-responses';
import type {ResolvedJobOptions} from './job-options';
import type {IntermediateMode,FinalAnswerFormat} from '../responses/response-presentation';
import type {App,Editor,MarkdownFileInfo,MarkdownView} from 'obsidian';
import {Notice} from 'obsidian';
import type {Connection,Request} from '../app/bridge';
import {commandId} from '../connection/direct';
import {contentHash} from '../responses/completion';
import {activeInlineIds,failedInlineIds,endInsertionOffset,endMarker,finalizeRegion,hasResponseMarkers,initialRegion,insertionOffset,regionBody,selectionAnchor,startMarker,type InitialInlineInput,type SelectionAnchor} from './inline-thread';
import {replaceInlineEditorText} from './inline-editor';
import {replaceChangedText} from './inline-note-io';
import {stopResponseEdit,stoppedResponseBody} from '../responses/response-stop';
import type {ResponseStopReceipt} from '../responses/response-stop-receipt';
import {resolveCursorInsertion,type CursorInsertion} from '../notes/cursor-insertion';

export interface InlineJob {
  id:string;path:string;requestId:string;threadId?:string;turnId?:string;messageId?:string;projectId?:string;connection?:Connection;
  bodyHash:string;phase:'sending'|'running'|'reconnecting'|'complete'|'interrupted'|'error'|'cancelled'|'conflict';createdAt:string;finalized?:boolean;
  hosted?:boolean;localOnly?:boolean;threadEnvironmentId?:string;
  remoteStopPending?:boolean;
  remoteStopOperationId?:string;remoteStopFailures?:number;remoteStopNextAt?:number;stopReceipt?:ResponseStopReceipt;stopRunTerminal?:boolean;
  keepIntermediate?:boolean;intermediateMode?:IntermediateMode;finalAnswerFormat?:FinalAnswerFormat;
  initialInput?:InitialInlineInput;turnIds?:string[];
}
interface EditorSource {editor:Editor;info:MarkdownView|MarkdownFileInfo}
interface Runtime {source?:EditorSource;stopWork?:Promise<void>;stopRetryTimer?:ReturnType<typeof setTimeout>}

export class InlineChatManager {
  private jobs:InlineJob[]=[];
  private runtimes=new Map<string,Runtime>();
  private stopped=false;
  constructor(private app:App,private key:string,private hosted:{prepare(job:InlineJob,request:Request):Promise<void>;stop(job:InlineJob):Promise<void|ResponseStopReceipt>;status(job:Pick<InlineJob,'id'>):ResponseStopReceipt|undefined}) {
    const saved:unknown=this.app.loadLocalStorage(key);
    if(Array.isArray(saved))this.jobs=saved.filter(validJob).filter(job=>!job.hosted||job.localOnly===true||job.phase==='cancelled').map(job=>{
      if(job.hosted&&!job.localOnly)job.remoteStopPending=false;
      // 2.12.6 mistook the client command ID for T3's provider-assigned turn ID.
      if(job.turnId===commandId(job.requestId,'turn'))delete job.turnId;
      job.messageId??=commandId(job.requestId,'message');
      return job;
    });
  }
  dispose(){this.stopped=true;for(const runtime of this.runtimes.values())if(runtime.stopRetryTimer)clearTimeout(runtime.stopRetryTimer);this.runtimes.clear();}
  activeFor(path:string){this.reconcileHosted();return this.jobs.filter(j=>j.path===path&&!j.finalized&&!j.stopRunTerminal&&!['cancelled','conflict'].includes(j.phase));}
  find(id:string){return this.jobs.find(job=>job.id===id&&!job.finalized);}
  settlementStatus(id:string):'wait'|'ready'|'discard'{
    const job=this.jobs.find(item=>item.id===id);
    if(!job)return 'wait';
    if(['conflict','interrupted','error','cancelled'].includes(job.phase))return 'discard';
    return job.phase==='complete'&&job.finalized?'ready':'wait';
  }
  private reconcileHosted(){let changed=false;for(const job of this.jobs){
    if(!job.hosted)continue;
    const status=this.hosted.status(job);
    if(status){
      if(status.hostRecorded&&job.remoteStopPending){job.remoteStopPending=false;job.stopReceipt=status;delete job.remoteStopNextAt;changed=true;}
      if(status.runTerminal&&!job.stopRunTerminal){job.stopRunTerminal=true;changed=true;}
      if(status.runTerminal&&job.phase!=='cancelled'&&job.phase!=='conflict'&&job.phase!=='complete'){job.phase='complete';changed=true;}
      if(status.finalSaved&&!job.finalized){job.finalized=true;changed=true;}
    }
    if(job.finalized||job.phase==='cancelled'||job.stopRunTerminal)continue;
    const editor=this.editorFor(job);if(!editor)continue;const region=regionBody(editor.getValue(),job.id);if(!region){job.finalized=true;changed=true;}else if(/^(?:> \[!t3-progress\][+-] )?\*\*[^\n]+ · Error\*\*/m.test(region.body)&&job.phase!=='error'){job.phase='error';changed=true;}else if(/^(?:> \[!t3-progress\][+-] )?\*\*[^\n]+ · (?:Sending…?|Importing|Working(?: for)?|Reconnecting)\*\*/m.test(region.body)&&job.phase==='error'){job.phase='running';changed=true;}
  }if(changed)this.persist();}
  explorerResponses():ExplorerResponse[]{return this.jobs.filter(job=>!job.hosted||job.phase==='sending'&&!job.finalized).map(job=>({id:job.id,notePath:job.path,completionId:JSON.stringify([job.messageId,job.turnId??'']),active:['sending','running','reconnecting'].includes(job.phase),input:false,complete:job.phase==='complete'&&!!job.finalized}));}
  observeLocal(update:DirectInlineUpdate){
    if(!update.request.localOnly)return;
    const request=update.request;
    let job=this.jobs.find(item=>item.id===request.id);
    if(!job){job={id:request.id,path:request.notePath,requestId:request.id,bodyHash:request.initialHash,phase:'running',createdAt:request.createdAt,hosted:true,localOnly:true,threadEnvironmentId:request.threadEnvironmentId};this.jobs.push(job);}
    if(job.phase==='cancelled'||job.finalized)return;
    const before=JSON.stringify([job.threadId,job.projectId,job.messageId,job.turnId,job.phase]);
    job.threadId=request.threadId;job.projectId=request.projectId;job.messageId=update.messageId;job.turnId=update.turnId;job.turnIds=update.turnIds;job.threadEnvironmentId=request.threadEnvironmentId;
    job.phase=update.completionVerified&&(update.phase==='complete'||update.phase==='interrupted')?update.phase:update.phase==='error'?'error':'running';
    if(before!==JSON.stringify([job.threadId,job.projectId,job.messageId,job.turnId,job.phase]))this.persist();
  }
  private persist(){this.app.saveLocalStorage(this.key,this.jobs);}
  private runtime(job:InlineJob){let runtime=this.runtimes.get(job.id);if(!runtime){runtime={};this.runtimes.set(job.id,runtime);}return runtime;}

  reserve(editor:Editor,info:MarkdownView|MarkdownFileInfo,anchor:SelectionAnchor,requestId:string,expectedPath:string,initialInput:InitialInlineInput|undefined,options:ResolvedJobOptions):InlineJob {
    return this.reserveAt(editor,info,insertionOffset(editor.getValue(),anchor),requestId,expectedPath,initialInput,options);
  }
  reserveAtEnd(editor:Editor,info:MarkdownView|MarkdownFileInfo,requestId:string,expectedPath:string,initialInput:InitialInlineInput|undefined,options:ResolvedJobOptions):InlineJob {
    return this.reserveAt(editor,info,endInsertionOffset(editor.getValue()),requestId,expectedPath,initialInput,options);
  }
  reserveAtCursor(editor:Editor,info:MarkdownView|MarkdownFileInfo,insertion:CursorInsertion,requestId:string,expectedPath:string,initialInput:InitialInlineInput|undefined,options:ResolvedJobOptions):InlineJob {
    return this.reserveAt(editor,info,resolveCursorInsertion(editor.getValue(),insertion),requestId,expectedPath,initialInput,options,true);
  }
  private reserveAt(editor:Editor,info:MarkdownView|MarkdownFileInfo,offset:number,requestId:string,expectedPath:string,initialInput:InitialInlineInput|undefined,options:ResolvedJobOptions,paragraphBreak=false):InlineJob {
    if(this.stopped)throw Error('The plugin was disabled.');
    const file=info.file;if(!file||file.path!==expectedPath||file.extension.toLowerCase()!=='md')throw Error('The original Markdown note is no longer open. Reopen it and ask T3 again.');
    const id=requestId,createdAt=new Date().toISOString(),mode=options.inline.intermediateMode,region=initialRegion(id,initialInput,file.basename,mode,{startedAt:createdAt},'sending');
    const job:InlineJob={id,path:file.path,requestId,bodyHash:region.bodyHash,phase:'sending',createdAt,keepIntermediate:mode!=='remove',intermediateMode:mode,finalAnswerFormat:options.inline.finalAnswerFormat,...(initialInput?{initialInput}:{})};
    this.jobs.push(job);this.runtime(job).source={editor,info};
    try{this.persist();replaceInlineEditorText(editor,(paragraphBreak&&offset>0&&editor.getValue()[offset-1]!=='\n'?'\n':'')+region.text,offset);}
    catch(error){this.jobs=this.jobs.filter(item=>item!==job);this.runtimes.delete(job.id);try{this.persist();}catch{/* Original storage error remains primary. */}throw error;}
    return job;
  }
  async prepare(job:InlineJob,request:Request){
    job.connection=request.connection;job.projectId=request.project.id;job.threadId=request.threadId??commandId(request.id,'thread');job.messageId=commandId(request.id,'message');job.localOnly=true;job.threadEnvironmentId=request.connection.environmentId;this.persist();
    await this.hosted.prepare(job,request);job.hosted=true;job.threadEnvironmentId=request.inlineHost?.threadEnvironmentId;this.persist();
    const source=this.runtime(job).source,sourceView=source?.info as MarkdownView;
    const view=typeof sourceView?.getViewData==='function'?sourceView:this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView).find(view=>view.file?.path===job.path&&view.editor===source?.editor);
    if(source&&view&&typeof view.getViewData==='function'){
      const document=source.editor.getValue(),region=regionBody(document,job.id);
      if(region){const start=document.indexOf(startMarker(job.id)),end=document.indexOf(endMarker(job.id),region.to)+endMarker(job.id).length;
        const anchor=responseAnchor(job.id);
        replaceChangedText(source.editor,document,document.slice(0,start)+anchor+document.slice(end));await view.save();nativeResponses(this.app).preview(view,job.id,region.body);}
    }
  }
  async deliveryFailed(job:InlineJob){
    const native=nativeResponses(this.app);
    if(job.hosted&&this.nativeViewFor(job))await native.stop(job.id,job.path,true);
    else {
      const editor=this.editorFor(job),document=editor?.getValue(),found=document&&regionBody(document,job.id);
      if(editor&&document&&found){
        const body=contentHash(found.body)===job.bodyHash?'':stoppedResponseBody(found.body);
        const change=finalizeRegion(document,job.id,contentHash(found.body),body);
        if(change)replaceChangedText(editor,document,document.slice(0,change.from)+change.text+document.slice(change.to));
      }
    }
    this.retireFailedJob(job);
  }
  retireFailedJob(job:InlineJob){
    this.jobs=this.jobs.filter(j=>j!==job);this.runtimes.delete(job.id);this.persist();
  }
  flushAvailable(){this.reconcileHosted();for(const job of this.jobs)if(job.phase==='cancelled')void this.finishStopped(job).catch(()=>{}).finally(()=>this.requestRemoteStop(job));}
  renamed(oldPath:string,newPath:string){let changed=false;for(const job of this.jobs)if((job.path===oldPath||job.path.startsWith(oldPath+'/'))){job.path=newPath+job.path.slice(oldPath.length);changed=true;}if(changed){this.persist();this.flushAvailable();}}
  deleted(path:string){let changed=false;for(const job of this.jobs)if((job.path===path||job.path.startsWith(path+'/'))){job.phase='conflict';changed=true;}if(changed)this.persist();}
  private nativeViewFor(job:InlineJob){
    const native=nativeResponses(this.app),source=this.runtimes.get(job.id)?.source?.info as MarkdownView;
    return native.view(source)??this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view as MarkdownView).filter(view=>view.file?.path===job.path).map(view=>native.view(view)).find(Boolean);
  }
  private editorFor(job:InlineJob):Editor|undefined {
    const leaves=this.app.workspace.getLeavesOfType('markdown');
    for(const leaf of leaves){const view=leaf.view as MarkdownView;if(view.file?.path===job.path&&view.editor)return view.editor;}
    const source=this.runtimes.get(job.id)?.source;
    return source?.info.file?.path===job.path?source.editor:undefined;
  }
  /** Menu cleanup also works for an orphaned block with no runtime or connection. */
  stopAt(id:string,editor:Editor,info:MarkdownView|MarkdownFileInfo){
    const path=info.file?.path;if(!path)return Promise.resolve();
    let job=this.jobs.find(item=>item.id===id);
    if(!job){job={id,path,requestId:id,bodyHash:'',phase:'running',createdAt:new Date().toISOString(),hosted:true};this.jobs.push(job);}
    this.runtime(job).source={editor,info};
    return this.stop(job);
  }
  /** Palette cleanup needs neither a selection nor a device-local job record. */
  async stopAllAt(editor:Editor,info:MarkdownView|MarkdownFileInfo,hosted:string[]=[]){
    const path=info.file?.path;if(!path)return 0;
    const document=editor.getValue();
    const ids=[...new Set([...this.activeFor(path).map(job=>job.id),...activeInlineIds(document),...failedInlineIds(document),...hosted])].filter(id=>!this.hosted.status({id})?.runTerminal);
    const results=await Promise.allSettled(ids.map(id=>this.stopAt(id,editor,info)));
    const failures=results.filter((result):result is PromiseRejectedResult=>result.status==='rejected');
    if(failures.length)throw Error(`Could not finish ${failures.length} of ${ids.length} T3 responses: ${failures.map(result=>result.reason instanceof Error?result.reason.message:String(result.reason)).join('; ')}`);
    return ids.length;
  }
  private async finishStopped(job:InlineJob){
    if(this.stopped)return;
    const editor=this.editorFor(job);if(!editor)return;
    const nativeView=job.hosted?this.nativeViewFor(job):undefined;
    if(nativeView){const source=this.runtimes.get(job.id)?.source?.info as MarkdownView|undefined;await nativeResponses(this.app).stop(job.id,job.path,false,source);job.finalized=true;this.persist();return;}
    const document=editor.getValue();
    if(job.finalized&&!hasResponseMarkers(document,job.id))return;
    const change=stopResponseEdit(document,job.id);
    if(!change){
      if(hasResponseMarkers(document,job.id))throw Error('Response boundaries are incomplete. Your text is preserved.');
    }else replaceChangedText(editor,document,document.slice(0,change.from)+change.text+document.slice(change.to));
    job.finalized=true;this.persist();
  }
  private requestRemoteStop(job:InlineJob){
    if(this.stopped||!job.remoteStopPending)return;
    const runtime=this.runtime(job);
    if(runtime.stopWork)return;
    const retryAt=job.remoteStopNextAt??0;
    if(retryAt>Date.now()){
      if(!runtime.stopRetryTimer)runtime.stopRetryTimer=setTimeout(()=>{runtime.stopRetryTimer=undefined;this.requestRemoteStop(job);},Math.min(300_000,retryAt-Date.now()));return;
    }
    job.remoteStopOperationId??=commandId(job.id,'stop');
    const work=(async()=>{
      try{
        const receipt=await this.hosted.stop(job);if(receipt){job.stopReceipt=receipt;job.stopRunTerminal=receipt.runTerminal;}
        job.remoteStopPending=false;job.remoteStopFailures=0;delete job.remoteStopNextAt;this.persist();
      }catch{
        if(job.stopReceipt?.hostRecorded){job.remoteStopPending=false;this.persist();return;}
        job.remoteStopFailures=(job.remoteStopFailures??0)+1;job.remoteStopNextAt=Date.now()+Math.min(300_000,30_000*2**Math.min(job.remoteStopFailures-1,4));this.persist();
        if(job.remoteStopFailures===1)new Notice('The response is frozen in this note. Host Stop confirmation is pending; it will retry automatically.',10000);
      }
    })();
    // One remote stop at a time: the retry timer or a repeated Stop must not start a second one.
    runtime.stopWork=work;void work.finally(()=>{runtime.stopWork=undefined;if(!this.stopped&&job.remoteStopPending)this.requestRemoteStop(job);});
  }
  async stop(job:InlineJob){
    if(job.phase!=='cancelled'){
      job.stopRunTerminal=['complete','interrupted'].includes(job.phase);job.remoteStopOperationId??=commandId(job.id,'stop');
      job.phase='cancelled';job.remoteStopPending=true;this.persist();
    }
    try{await this.finishStopped(job);}finally{this.requestRemoteStop(job);}
  }
}
function validJob(value:unknown):value is InlineJob{return isRecord(value)&&typeof value.id==='string'&&typeof value.path==='string'&&typeof value.requestId==='string'&&typeof value.bodyHash==='string'&&typeof value.phase==='string'&&typeof value.createdAt==='string';}

export function captureEditorSelection(editor:Editor):SelectionAnchor {
  const document=editor.getValue(),from=editor.posToOffset(editor.getCursor('from')),to=editor.posToOffset(editor.getCursor('to'));
  return selectionAnchor(document,editor.getSelection(),from,to);
}
