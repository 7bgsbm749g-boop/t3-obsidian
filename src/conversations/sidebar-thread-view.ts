import type {OutgoingAttachment,OutgoingContext} from '../connection/send-contracts';
import type {ThreadStreamItem} from '../connection/thread-events';
import type {ThreadSnapshot} from '../connection/wire-types';
import {FuzzySuggestModal,ItemView,MarkdownView,Modal,Notice,Platform,Setting,getLanguage,setIcon,type App,type FuzzyMatch,type Plugin,type WorkspaceLeaf} from 'obsidian';
import {ThreadDetailsCard} from './thread-details-card';
import type {DetailsSource} from './thread-details';
import {ChatTranscript} from './chat-transcript';
import {ChatComposer,type Transcriber} from './chat-composer';
import {markDrawerFocus} from './drawer-focus';
import {noteSelectionActions,replySelectionActions,type SelectionBars,type SelectionChat} from './selection-actions';
import {readChatObservations,type ChatObservations} from './chat-observations';
import {readComposerSettings,type ComposerSettings} from './composer-models';
import {applyThreadItem,type InlineThreadState} from './inline-thread';
import {turnsFor} from './inline-delegation';
import {PendingThreadError,readUnhydratedSnapshot,type ThreadStreamCallbacks,type ThreadAccess} from './thread-stream';
import {MAX_MESSAGE,SidebarThreadTransport,nestedThread,noteReferences,sidebarTarget,sidebarRunning,subagentTarget,worktreePending,type SidebarKind,type SidebarNote,type SidebarProject,type SidebarSendOptions,type SidebarTarget} from './sidebar-thread-model';
import type {SubagentReference} from '../responses/response-subagents';
import type {ThreadChoice} from './thread-target';
import {errorText,hasControlCharacters,isRecord} from '../shared/values';
import {pendingQuestions} from '../interaction/questions';
import type {QuestionController} from '../interaction/question-controller';
import {clockForDocument,scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';
import {isNoteFileAttachment} from '../connection/note-attachment';
import {isRemoteThreadBusy} from '../connection/thread-busy';

const TYPES:Record<SidebarKind,string>={thread:'t3-thread','side-chat':'t3-side-chat',subagent:'t3-subagent'};
const LABELS:Record<SidebarKind,string>={thread:'T3 thread','side-chat':'Side chat',subagent:'Subagent'};
const STREAM_RENDER_INTERVAL_MS=56;
const MAX_BACKGROUND_IDS=64;
const ABSENT_BACKOFF_MS=300_000;
const monotonicNow=()=>typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
const isSidebarRemoteBusy=(row:Record<string,unknown>)=>isRemoteThreadBusy(row)||row.handoffBlocked===true||row.status==='queued'||row.activityRunStatus==='queued'||(isRecord(row.latestTurn)&&row.latestTurn.state==='queued');
function draftImages(value:unknown):OutgoingAttachment[]{
  if(!Array.isArray(value)||value.length>4)return [];
  let total=0,encoded=0;const attachments:OutgoingAttachment[]=[];
  for(const item of value){
    if(!isRecord(item)||typeof item.id!=='string'||!item.id||typeof item.dataUrl!=='string'||item.dataUrl.length>14*1024*1024||
      typeof item.mimeType!=='string'||!['image/png','image/jpeg','image/gif','image/webp'].includes(item.mimeType)||!item.dataUrl.startsWith('data:'+item.mimeType+';base64,')||
      typeof item.sizeBytes!=='number'||!Number.isSafeInteger(item.sizeBytes)||item.sizeBytes<0)return [];
    total+=item.sizeBytes;encoded+=item.dataUrl.length;if(total>10*1024*1024||encoded>14*1024*1024)return [];
    attachments.push({id:item.id,dataUrl:item.dataUrl,type:'image',mimeType:item.mimeType,sizeBytes:item.sizeBytes,...(typeof item.name==='string'?{name:item.name.slice(0,255)}:{})});
  }
  return attachments;
}
/** What the tab last saw of its thread, and for a side chat of the original thread. */
type SettledSeen={own?:boolean;original?:boolean};
type RememberedSeen=SettledSeen&{key:string};
const settledSeen=(value:unknown):SettledSeen=>isRecord(value)?{...(typeof value.own==='boolean'?{own:value.own}:{}),...(typeof value.original==='boolean'?{original:value.original}:{})}:{};
const backgroundTargetKey=(target:SidebarTarget)=>JSON.stringify([target.environmentId,target.threadId,target.parent?.threadId??'']);
const contextRecords=(context:unknown)=>isRecord(context)&&Array.isArray(context.records)?context.records.length:0;
/** The saved state of an unloaded tab that a settled thread may close. */
function closableTab(leaf:WorkspaceLeaf,remembered?:RememberedSeen){
  const view=leaf.isDeferred&&leaf.parent?leaf.getViewState():undefined,state=view?.state,target=sidebarTarget(state?.target);
  if(!state||!target||view?.pinned)return;
  const saved=settledSeen(state?.settledSeen),match=remembered?.key===backgroundTargetKey(target)?remembered:undefined;
  const seen:SettledSeen={own:match?.own??saved.own,original:match?.original??saved.original};
  if(seen.own===true&&(target.kind!=='side-chat'||seen.original===true))return;
  if(typeof state.draft==='string'&&state.draft.trim()||state.pending||Array.isArray(state.attachments)&&state.attachments.length||contextRecords(state.context))return;
  return {target,seen};
}
/** Only a change counts. A thread that was already settled when its tab was opened stays open. */
const becameSettled=(before:boolean|undefined,settled:boolean)=>settled&&before===false;
export interface SidebarHost {
  /** The user wants the tab of a chat to close when its thread is settled. */
  closeSettled?():boolean;
  threadRows?(environmentId:string,ids:string[],refused?:(id:string)=>void,allIds?:readonly string[],onUncapped?:()=>void):Promise<Record<string,unknown>[]|undefined>;
  watch(target:SidebarTarget,callbacks:ThreadStreamCallbacks):{stop():void};
  access(environmentId:string):Promise<ThreadAccess>;
  projects():SidebarProject[];
  details?:(target:SidebarTarget)=>DetailsSource;
  noteProject?(path:string):SidebarProject|undefined;
  noteContext?(path:string):Promise<SidebarNote>;
  warmThreads?():void;
  threads(project:SidebarProject,signal?:AbortSignal):Promise<ThreadChoice[]>;
  cachedThreads?(project:SidebarProject):{threads:ThreadChoice[];partial:boolean;age:number}|undefined;
  watchThreads?(project:SidebarProject,changed:(threads:ThreadChoice[])=>void):()=>void;
  olderThreads?(project:SidebarProject):Promise<void>|undefined;
  refreshRecentThreads?(project:SidebarProject,signal?:AbortSignal):Promise<void>|undefined;
  questions?():QuestionController|undefined;
  renderRequests?(element:HTMLElement,target:SidebarTarget,state:InlineThreadState,options?:{includeQuestions?:boolean}):()=>void;
  created?(target:SidebarTarget):void;
  source():SidebarTarget|undefined;
  ready():boolean;
  uuid():string;
}
/** The new path of `path` after a file or folder moved, if the move concerns it. */
const movedPath=(path:unknown,from:string,to:string)=>typeof path==='string'&&(path===from||path.startsWith(from+'/'))?to+path.slice(from.length):undefined;
class Choice<T> extends FuzzySuggestModal<T>{
  private disposed=false;
  private opened=false;
  private statusText='';
  private statusEl?:HTMLElement;
  private labels=new WeakMap<object,string>();
  constructor(app:App,private items:T[],private label:(item:T)=>string,private choose:(item:T)=>void,placeholder:string,private onClosed?:()=>void){super(app);this.setPlaceholder(placeholder);}
  onOpen(){
    this.opened=true;
    void super.onOpen?.();
    if(typeof this.modalEl?.createDiv==='function'){
      this.statusEl=this.modalEl.createDiv({cls:'send-to-t3-import-status',attr:{role:'status','aria-live':'polite'}});
      this.syncStatus();
    }
  }
  onClose(){
    if(this.disposed)return;
    this.disposed=true;
    this.onClosed?.();
    super.onClose?.();
  }
  private syncStatus(){
    if(!this.statusEl)return;
    this.statusEl.hidden=!this.statusText;
    this.statusEl.setText(this.statusText);
  }
  setStatus(text=''){
    if(this.disposed)return;
    this.statusText=text;
    this.syncStatus();
  }
  setItems(items:T[],status?:string){
    if(this.disposed)return;
    this.items=items;
    if(status!==undefined)this.statusText=status;
    this.syncStatus();
    if(this.opened&&typeof this.inputEl?.dispatchEvent==='function'&&typeof Event==='function'){
      this.inputEl.dispatchEvent(new Event('input'));
    }
  }
  getItems(){return this.items;}
  getItemText(item:T){
    if(item&&typeof item==='object'){
      let text=this.labels.get(item);
      if(text===undefined){text=this.label(item);this.labels.set(item,text);}
      return text;
    }
    return this.label(item);
  }
  getSuggestions(query:string){
    if(!query){
      const limit=typeof this.limit==='number'&&this.limit>0?this.limit:100;
      const count=Math.min(this.items.length,limit);
      const matches:FuzzyMatch<T>[]=[];
      for(let i=0;i<count;i++)matches.push({item:this.items[i],match:{score:0,matches:[]}});
      return matches;
    }
    return super.getSuggestions(query);
  }
  onChooseItem(item:T){this.choose(item);}
}
export class SidebarThreads {
  readonly transport:SidebarThreadTransport;
  private forking=new Set<string>();
  private closingSettled=false;
  private closeSettledAgain=false;
  private backgroundSeen=new WeakMap<WorkspaceLeaf,RememberedSeen>();
  private backgroundCheckedAt=new WeakMap<WorkspaceLeaf,number>();
  private backgroundAbsentUntil=new WeakMap<WorkspaceLeaf,{key:string;until:number}>();
  private backgroundTick=0;
  /** The plugin or the app closes the views now, not the user. */
  ending=false;
  readonly selectionBars:SelectionBars=new Set();
  private seededSnapshots=new Map<string,ThreadSnapshot>();
  constructor(readonly app:App,private plugin:Plugin,readonly host:SidebarHost){this.transport=new SidebarThreadTransport(environmentId=>host.access(environmentId),()=>host.uuid());}
  install(){
    for(const kind of Object.keys(TYPES) as SidebarKind[])this.plugin.registerView(TYPES[kind],leaf=>new SidebarThreadView(leaf,this,kind));
    // A phone shows its own menu on selected text, and its sidebar covers the note.
    if(!Platform.isMobile)this.plugin.registerEditorExtension(noteSelectionActions(()=>this.selectionChat(),this.selectionBars));
    // Obsidian runs the last registered callback first, so this one is before the end of the views.
    this.plugin.register(()=>{this.ending=true;});
    this.plugin.registerEvent(this.app.workspace.on('quit',()=>{this.ending=true;}));
    this.plugin.registerEvent(this.app.vault.on('rename',(file,from)=>{for(const leaf of this.app.workspace.getLeavesOfType(TYPES.thread))void this.noteMoved(leaf,from,file.path);}));
    this.plugin.addCommand({id:'sidebar-thread',name:'Open thread in right sidebar…',checkCallback:checking=>{if(!this.host.ready())return false;if(!checking)this.chooseThread();return true;}});
    this.plugin.addCommand({id:'sidebar-new-chat',name:'New chat in right sidebar',checkCallback:checking=>{if(!this.host.ready())return false;if(!checking)void this.startNewChat(this.source()).catch(error=>this.report(error));return true;}});
    this.plugin.addCommand({id:'sidebar-side-chat',name:'Branch a thread into a side chat',checkCallback:checking=>{const view=this.activeView(),source=this.source();if(!this.host.ready()||!source||this.isForking(source)||view?.target&&!view.canAsk)return false;if(!checking)void this.startSideChat(source);return true;}});
    this.plugin.addCommand({id:'sidebar-subagent',name:'View subagent in right sidebar…',checkCallback:checking=>{const source=this.source();if(!this.host.ready()||!source)return false;if(!checking)void this.chooseSubagent(source);return true;}});
  }
  private activeView(){return this.app.workspace.getActiveViewOfType(SidebarThreadView);}
  get canChooseModel(){return !!this.activeView()?.canChooseModel;}
  toggleModelPicker(){this.activeView()?.toggleModelPicker();}
  source(){return this.activeView()?.target??this.host.source();}
  /** Obsidian loads a tab in the background only when it is needed. Until then, its saved state has the path of the note. */
  private async noteMoved(leaf:WorkspaceLeaf,from:string,to:string){
    if(leaf.isDeferred){if(!movedPath(leaf.getViewState().state?.notePath,from,to))return;await leaf.loadIfDeferred();}
    if(leaf.view instanceof SidebarThreadView)leaf.view.noteMoved(from,to);
  }
  /** Obsidian does not load a tab in the background after a start, so it does not follow its thread. */
  async closeSettledInBackground(recheck=false){
    if(this.ending||!this.host.closeSettled?.()||!this.host.threadRows||!this.host.ready())return;
    if(this.closingSettled){if(recheck)this.closeSettledAgain=true;return;}
    const now=monotonicNow(),machines=new Map<string,{leaf:WorkspaceLeaf;target:SidebarTarget}[]>();
    for(const leaf of (Object.keys(TYPES) as SidebarKind[]).flatMap(kind=>this.app.workspace.getLeavesOfType(TYPES[kind]))){
      if(!leaf.isDeferred){this.backgroundSeen.delete(leaf);this.backgroundAbsentUntil.delete(leaf);continue;}
      const target=closableTab(leaf,this.backgroundSeen.get(leaf))?.target;
      if(!target)continue;
      const absent=this.backgroundAbsentUntil.get(leaf);
      if(absent&&absent.key===backgroundTargetKey(target)&&now<absent.until)continue;
      machines.set(target.environmentId,[...machines.get(target.environmentId)??[],{leaf,target}]);
    }
    if(!machines.size)return;
    this.closingSettled=true;
    try{
      await Promise.allSettled([...machines].map(async([environmentId,allTabs])=>{
        allTabs.sort((a,b)=>(this.backgroundCheckedAt.get(a.leaf)??0)-(this.backgroundCheckedAt.get(b.leaf)??0));
        const ids=new Set<string>(),allIds=new Set<string>(),cappedTabs:typeof allTabs=[];
        let cappedFull=false;
        for(const entry of allTabs){
          const need=entry.target.kind==='side-chat'&&entry.target.parent?[entry.target.threadId,entry.target.parent.threadId]:[entry.target.threadId];
          for(const id of need)allIds.add(id);
          if(!cappedFull){
            const added=need.filter(id=>!ids.has(id)).length;
            if(cappedTabs.length&&ids.size+added>MAX_BACKGROUND_IDS)cappedFull=true;
            else{for(const id of need)ids.add(id);cappedTabs.push(entry);}
          }
        }
        let uncapped=false;
        const failed=new Set<string>(),tick=++this.backgroundTick;
        const list=await this.host.threadRows!(environmentId,[...ids],id=>failed.add(id),[...allIds],()=>{uncapped=true;}).catch(()=>{
          for(const {leaf} of (uncapped?allTabs:cappedTabs))this.backgroundCheckedAt.set(leaf,tick);
          return undefined;
        });
        if(!list)return;
        const rows=new Map(list.map(row=>[row.id,row])),checkedAt=monotonicNow();
        for(const {leaf,target} of (uncapped?allTabs:cappedTabs)){
          this.backgroundCheckedAt.set(leaf,tick);
          // The tab can be loaded, changed or closed while T3 answers.
          const seen=closableTab(leaf,this.backgroundSeen.get(leaf))?.seen;
          if(!seen||!this.host.closeSettled?.()||failed.has(target.threadId))continue;
          const own=rows.get(target.threadId);
          const busy=Boolean(own&&isSidebarRemoteBusy(own));
          const original=target.kind==='side-chat'&&target.parent&&!failed.has(target.parent.threadId)?rows.get(target.parent.threadId):undefined;
          const ownSettled=own&&own.settledOverride!==undefined?own.settledOverride==='settled':undefined;
          const origSettled=original&&original.settledOverride!==undefined?original.settledOverride==='settled':undefined;
          const nextOwn=busy?(ownSettled===false?false:seen.own):ownSettled??seen.own;
          const nextOrig=busy?(origSettled===false?false:seen.original):origSettled??seen.original;
          if(nextOwn!==seen.own||nextOrig!==seen.original){
            this.backgroundSeen.set(leaf,{
              key:backgroundTargetKey(target),
              ...(nextOwn!==undefined?{own:nextOwn}:{}),
              ...(nextOrig!==undefined?{original:nextOrig}:{}),
            });
          }
          if(busy)continue;
          if(becameSettled(seen.own,ownSettled===true)||becameSettled(seen.original,origSettled===true)){leaf.detach();continue;}
          const ownAbsent=!own&&!failed.has(target.threadId);
          const origAbsent=target.kind==='side-chat'&&!!target.parent&&!original&&!failed.has(target.parent.threadId);
          if(target.kind==='side-chat'?origAbsent&&(nextOwn===true||ownAbsent):ownAbsent)this.backgroundAbsentUntil.set(leaf,{key:backgroundTargetKey(target),until:checkedAt+ABSENT_BACKOFF_MS});
          else this.backgroundAbsentUntil.delete(leaf);
        }
      }));
    }finally{
      this.closingSettled=false;
      if(!this.ending&&this.closeSettledAgain){this.closeSettledAgain=false;void this.closeSettledInBackground().catch(()=>{});}
    }
  }
  refreshSelectionBars(){for(const place of [...this.selectionBars])place();}
  report(error:unknown){new Notice(errorText(error),10000);}
  /** Selected note text goes to the chat that is visible in the right sidebar, and with more than one to the last used. */
  private selectionChat():SelectionChat|undefined{
    const {workspace}=this.app,leaves=[...workspace.getLeavesOfType(TYPES.thread),...workspace.getLeavesOfType(TYPES['side-chat'])]
      .filter(leaf=>leaf.getRoot()===workspace.rightSplit&&leaf.view instanceof SidebarThreadView&&leaf.view.contentEl.getClientRects().length);
    const recent=leaves.length>1?workspace.getMostRecentLeaf(workspace.rightSplit):undefined,view=(leaves.find(leaf=>leaf===recent)??leaves[0])?.view;
    return view instanceof SidebarThreadView?view:undefined;
  }
  private snapshotKey(target:SidebarTarget){return JSON.stringify([target.environmentId,target.projectId,target.threadId]);}
  takeSeededSnapshot(target:SidebarTarget):ThreadSnapshot|undefined{const key=this.snapshotKey(target),snapshot=this.seededSnapshots.get(key);this.seededSnapshots.delete(key);return snapshot;}
  private activeLeaf():WorkspaceLeaf|undefined{return this.app.workspace.getActiveViewOfType?.(ItemView)?.leaf??this.app.workspace.getMostRecentLeaf?.()??undefined;}
  private focusedElement(leaf?:WorkspaceLeaf):HTMLElement|undefined{
    const doc=leaf?.view?.containerEl?.ownerDocument??this.app.workspace.containerEl?.ownerDocument??(typeof activeDocument!=='undefined'?activeDocument:undefined);
    const element=doc?.activeElement;
    return element&&element!==doc?.body&&typeof (element as HTMLElement).focus==='function'?element as HTMLElement:undefined;
  }
  private sameSplit(a?:WorkspaceLeaf,b?:WorkspaceLeaf){
    if(!a||!b)return false;
    if(a===b||a.parent!=null&&a.parent===b.parent)return true;
    const root=typeof a.getRoot==='function'&&typeof b.getRoot==='function'?a.getRoot():undefined;
    return !!root&&root===b.getRoot()&&(root===this.app.workspace.leftSplit||root===this.app.workspace.rightSplit);
  }
  private focusLost(element?:HTMLElement){
    return !!element&&element.isConnected&&(element.ownerDocument?.activeElement!==element||typeof element.ownerDocument?.hasFocus==='function'&&!element.ownerDocument.hasFocus());
  }
  private restoreFocus(previousLeaf:WorkspaceLeaf|undefined,previousFocus:HTMLElement|undefined,leaf?:WorkspaceLeaf){
    const crossWindow=!!previousLeaf&&!!leaf&&typeof previousLeaf.getContainer==='function'&&typeof leaf.getContainer==='function'&&previousLeaf.getContainer()!==leaf.getContainer();
    const previousWin=crossWindow?(previousFocus?.ownerDocument?.defaultView??previousLeaf.getContainer()?.win):undefined;
    const winBlurred=()=>typeof previousWin?.document?.hasFocus==='function'&&!previousWin.document.hasFocus();
    const apply=(force=false)=>{
      const lost=force||this.focusLost(previousFocus)||winBlurred();
      if(previousLeaf)this.app.workspace.setActiveLeaf?.(previousLeaf,{focus:lost});
      if(previousFocus?.isConnected&&(force||this.focusLost(previousFocus)))previousFocus.focus({preventScroll:true});
    };
    const stillFocused=!!previousWin&&typeof previousWin.addEventListener==='function'&&!this.focusLost(previousFocus)&&!winBlurred();
    if(!stillFocused){apply();return;}
    return new Promise<void>(resolve=>{
      let settled=false,winTimer:number|undefined,fallbackTimer:ReturnType<typeof scheduleTimeout>|undefined;
      const timerWin=typeof previousWin.setTimeout==='function'&&typeof previousWin.clearTimeout==='function'?previousWin:undefined;
      const onBlur=()=>finish(true);
      const finish=(blurred:boolean)=>{
        if(settled)return;settled=true;
        previousWin.removeEventListener('blur',onBlur);
        if(winTimer!==undefined)timerWin?.clearTimeout(winTimer);
        if(fallbackTimer!==undefined)cancelTimeout(fallbackTimer);
        apply(blurred);
        resolve();
      };
      previousWin.addEventListener('blur',onBlur,{once:true});
      if(timerWin)winTimer=timerWin.setTimeout(()=>finish(false),250);
      else fallbackTimer=scheduleTimeout(()=>finish(false),250);
    });
  }
  async open(target:SidebarTarget,initialSnapshot?:ThreadSnapshot,draft?:string){
    if(!sidebarTarget(target))throw Error('Choose an available T3 thread.');
    const capture=target.kind==='subagent'&&!Platform.isMobile;
    const previousLeaf=capture?this.activeLeaf():undefined;
    const previousFocus=capture?this.focusedElement(previousLeaf):undefined;
    const existing=this.app.workspace.getLeavesOfType(TYPES[target.kind]).find(leaf=>{const view=leaf.view;return view instanceof SidebarThreadView&&view.target?.environmentId===target.environmentId&&view.target.threadId===target.threadId;});
    const leaf=existing??this.app.workspace.getRightLeaf(false);if(!leaf)throw Error('The right sidebar is unavailable.');
    const preserveFocus=capture&&!this.sameSplit(previousLeaf,leaf);
    const key=initialSnapshot?this.snapshotKey(target):undefined;
    if(existing){
      if(existing.view instanceof SidebarThreadView){existing.view.reconnect();if(initialSnapshot)existing.view.seedSnapshot(initialSnapshot);}
      await this.app.workspace.revealLeaf(leaf);
    }else{
      if(key&&initialSnapshot)this.seededSnapshots.set(key,initialSnapshot);
      try{
        await leaf.setViewState({type:TYPES[target.kind],state:{target,draft},active:!preserveFocus});
        await this.app.workspace.revealLeaf(leaf);
      }finally{
        if(key)this.seededSnapshots.delete(key);
      }
    }
    if(preserveFocus)await this.restoreFocus(previousLeaf,previousFocus,leaf);
    else this.focusLeaf(leaf);
  }
  /** Focusing the leaf calls setEphemeralState, which puts the cursor in the message box. */
  private focusLeaf(leaf:WorkspaceLeaf){this.app.workspace.setActiveLeaf?.(leaf,{focus:true});}
  async openSubagent(reference:SubagentReference){
    const access=await this.host.access(reference.environmentId);
    const {thread}=await readUnhydratedSnapshot(access,reference.threadId,{subagentId:reference.subagentId});
    if(thread.deletedAt)throw Error('The parent thread is no longer available.');
    const child=thread.subagents?.[reference.subagentId];
    if(!child||child.runId!==reference.runId)throw Error('This subagent is no longer available in the parent thread.');
    const parent:SidebarTarget={kind:'thread',threadId:reference.threadId,environmentId:reference.environmentId,projectId:thread.projectId,title:thread.title??'Parent'};
    const remote=isRecord(child.remoteChild)?child.remoteChild:undefined;
    const environmentId=child.childThreadId?reference.environmentId:typeof remote?.environmentId==='string'?remote.environmentId:reference.environmentId;
    const threadId=child.childThreadId??(typeof remote?.threadId==='string'?remote.threadId:undefined);
    if(!threadId)throw Error('This subagent has no thread to open.');
    const childAccess=await this.host.access(environmentId);
    const snapshot=await readUnhydratedSnapshot(childAccess,threadId);
    if(snapshot.thread.deletedAt)throw Error('This subagent thread is no longer available.');
    await this.open({kind:'subagent',environmentId,threadId,projectId:snapshot.thread.projectId,title:child.title||snapshot.thread.title||'Subagent',parent},snapshot);
  }
  chooseThread(){this.host.warmThreads?.();new Choice(this.app,this.host.projects(),project=>project.label,project=>{void this.chooseProjectThread(project).catch(error=>this.report(error));},'Choose a T3 project').open();}
  private async chooseProjectThread(project:SidebarProject){
    const regular=(rows:ThreadChoice[])=>rows.filter(thread=>thread.lineage?.relationshipToParent!=='subagent'&&thread.lineage?.sideChat!==true);
    const openChoice=(thread:ThreadChoice|undefined)=>{
      if(thread)void this.open({kind:'thread',environmentId:project.environmentId,projectId:project.projectId,threadId:thread.id,title:thread.title}).catch(error=>this.report(error));
      else void this.openDraft(project).catch(error=>this.report(error));
    };
    const label=(thread:ThreadChoice|undefined)=>thread?`${thread.title} · ${thread.status}`:'New thread (no note stream)';
    if(!this.host.cachedThreads){
      const threads=regular(await this.host.threads(project));
      new Choice<ThreadChoice|undefined>(this.app,[undefined,...threads],label,openChoice,'Open a thread without note streaming').open();
      return;
    }
    const cached=this.host.cachedThreads(project);
    const controller=new AbortController();
    let closed=false,stopWatch:(()=>void)|undefined;
    const cleanup=()=>{closed=true;stopWatch?.();stopWatch=undefined;controller.abort();};
    const modal=new Choice<ThreadChoice|undefined>(this.app,cached?[undefined,...regular(cached.threads)]:[undefined],label,openChoice,'Open a thread without note streaming',cleanup);
    const attachBackground=(needsOlder:boolean,refreshRecent:boolean)=>{
      if(closed)return;
      stopWatch?.();
      stopWatch=this.host.watchThreads?.(project,rows=>{if(!closed)modal.setItems([undefined,...regular(rows)]);});
      if(needsOlder){
        const work=this.host.olderThreads?.(project);
        if(work){
          modal.setStatus('Showing recent threads · loading older threads…');
          void work.then(()=>{if(!closed)modal.setStatus('');},()=>{if(!closed)modal.setStatus('Older threads could not be loaded.');});
        }else modal.setStatus('');
      }else if(refreshRecent){
        const work=this.host.refreshRecentThreads?.(project,controller.signal);
        if(work)void work.catch(()=>{});
      }
    };
    if(cached){
      modal.setStatus(cached.partial?'Showing recent threads · loading older threads…':'');
      modal.open();
      if(cached.partial||cached.age>=10_000)attachBackground(cached.partial,!cached.partial&&cached.age>=10_000);
      return;
    }
    modal.setStatus('Loading existing threads…');
    modal.open();
    try{
      const threads=regular(await this.host.threads(project,controller.signal));
      if(closed)return;
      const olderWork=this.host.olderThreads?.(project);
      modal.setItems([undefined,...threads],olderWork?'Showing recent threads · loading older threads…':'');
      stopWatch=this.host.watchThreads?.(project,rows=>{if(!closed)modal.setItems([undefined,...regular(rows)]);});
      if(olderWork)void olderWork.then(()=>{if(!closed)modal.setStatus('');},()=>{if(!closed)modal.setStatus('Older threads could not be loaded.');});
    }catch(error){
      if(closed)return;
      modal.close?.();
      throw error;
    }
  }
  private async openDraft(project:SidebarProject,notePath?:string){
    const leaf=this.app.workspace.getRightLeaf(false);if(!leaf)throw Error('The right sidebar is unavailable.');
    await leaf.setViewState({type:TYPES.thread,state:{project,notePath},active:true});await this.app.workspace.revealLeaf(leaf);this.focusLeaf(leaf);
  }
  private currentNotePath(){
    const file=this.app.workspace.getActiveViewOfType(MarkdownView)?.file??this.app.workspace.getActiveFile();
    return file?.extension.toLowerCase()==='md'?file.path:undefined;
  }
  async startNewChat(source?:SidebarTarget,notePath=this.currentNotePath()){
    if(!this.host.ready())throw Error('Connect to T3 before starting a chat.');
    if(notePath){
      const project=this.host.noteProject?.(notePath);
      if(project){await this.openDraft(project,notePath);return;}
      this.chooseProjectDraft(notePath);
      return;
    }
    const project=source&&this.host.projects().find(choice=>choice.projectId===source.projectId&&choice.environmentId===source.environmentId);
    if(project)await this.openDraft(project);
    else this.chooseProjectDraft();
  }
  private chooseProjectDraft(notePath?:string){
    const projects=this.host.projects();if(!projects.length)throw Error('No connected T3 projects are available. Connect to T3 before starting a chat.');
    new Choice(this.app,projects,project=>project.label,project=>{void this.openDraft(project,notePath).catch(error=>this.report(error));},'Choose a T3 project').open();
  }
  private forkKey(source:SidebarTarget){return JSON.stringify([source.environmentId,source.threadId]);}
  /** A side chat of this thread is on its way. */
  isForking(source:SidebarTarget){return this.forking.has(this.forkKey(source));}
  async startSideChat(source:SidebarTarget,draft?:string){
    const key=this.forkKey(source);if(this.forking.has(key))return;this.forking.add(key);this.actionsChanged();
    try{await this.open(await this.transport.fork(source),undefined,draft);}catch(error){this.report(error);}finally{this.forking.delete(key);this.actionsChanged();}
  }
  private actionsChanged(){for(const {view} of this.app.workspace.getLeavesOfType(TYPES.thread))if(view instanceof SidebarThreadView)view.showActions();this.refreshSelectionBars();}
  async chooseSubagent(source:SidebarTarget){
    try{
      const access=await this.host.access(source.environmentId);
      const {thread}=await readUnhydratedSnapshot(access,source.threadId,{projectId:source.projectId});
      if(thread.archivedAt||thread.deletedAt)throw Error('This thread is no longer available.');
      const parent={...source,title:thread.title||source.title};
      const items=Object.values(thread.subagents??{}).flatMap(child=>{const target=subagentTarget(parent,child);return target?[{child,target}]:[];});
      if(!items.length){new Notice('This thread has no subagent thread to open.');return;}
      new Choice(this.app,items,item=>`${item.target.title} · ${item.child.status}`,item=>{void this.openSubagent({version:1,environmentId:source.environmentId,threadId:source.threadId,runId:item.child.runId,subagentId:item.child.id}).catch(error=>this.report(error));},'Choose a subagent thread').open();
    }catch(error){this.report(error);}
  }
}

class DeleteSideChat extends Modal {
  constructor(app:App,private remove:()=>Promise<void>){super(app);}
  onOpen(){this.titleEl.setText('Delete side chat?');this.contentEl.createEl('p',{text:'This permanently deletes this side chat and its conversation history.'});new Setting(this.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>this.close())).addButton(button=>button.setButtonText('Delete side chat').setDestructive().onClick(async()=>{button.setDisabled(true);try{await this.remove();this.close();}catch(error){new Notice(errorText(error));button.setDisabled(false);}}));}
}

class AllowCloudSpeech extends Modal {
  private allowed=false;
  constructor(app:App,private cloud:string,private done:(allowed:boolean)=>void){super(app);}
  onOpen(){this.titleEl.setText(`Transcribe with ${this.cloud}?`);this.contentEl.createEl('p',{text:`This T3 machine has no speech model of its own. It will send your voice recordings to ${this.cloud}.`});new Setting(this.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>this.close())).addButton(button=>button.setButtonText(`Use ${this.cloud}`).setCta().onClick(()=>{this.allowed=true;this.close();}));}
  onClose(){this.done(this.allowed);}
}
/** Asked once per machine and company, for this vault on this device. A key saved in T3 is not consent to send audio. */
async function allowCloudSpeech(app:App,environmentId:string,cloud:string,signal:AbortSignal){
  const key=`t3-code-cloud-speech:${environmentId}:${cloud}`;if(app.loadLocalStorage(key)===true)return true;
  if(signal.aborted)return false;
  const allowed=await new Promise<boolean>(resolve=>{const close=()=>question.close(),question=new AllowCloudSpeech(app,cloud,answer=>{signal.removeEventListener('abort',close);resolve(answer);});signal.addEventListener('abort',close);question.open();});
  if(allowed)app.saveLocalStorage(key,true);return allowed;
}

let logs=0;
/** Native workspace shell; note streams own their own editor/save adapters. */
export class SidebarThreadView extends ItemView implements SelectionChat {
  target?:SidebarTarget;
  private project?:SidebarProject;private notePath?:string;private state:InlineThreadState={messages:[],activities:[]};
  private monitor?:{stop():void};private parentMonitor?:{stop():void};private ownBusy=false;private parentBusy=false;private epoch=0;private closed=true;private sending=false;private online=false;private gone=false;private nested=false;private sideChats=false;private worktreePath?:string|null;private offered='';
  private draftContext?:OutgoingContext;private draftAttachments:OutgoingAttachment[]=[];private draft='';private sequence=-1;private settings:ComposerSettings={};private root?:string;
  private pending?:{text:string;commandId:string;messageId:string;threadId:string;options:SidebarSendOptions;note?:SidebarNote};
  private transcript?:ChatTranscript;private composer?:ChatComposer;private unwatchDrawer?:()=>void;private status?:HTMLElement;private title?:HTMLElement;private useReplyButton?:HTMLButtonElement;private branchButton?:HTMLButtonElement;private breadcrumb?:HTMLElement;private sourceNote?:HTMLElement;
  private requests?:HTMLElement;private requestKey='';private disposeRequests?:()=>void;private unwatchQuestions?:()=>void;private unwatchWindow?:()=>void;private unwatchSelection?:()=>void;
  private observations?:ChatObservations;private settledSeen:SettledSeen={};private parentSettledOverride?:string|null;
  private renderTimer?:TimerHandle;private renderClock?:ReturnType<typeof clockForDocument>;private pendingRender?:{target:SidebarTarget;epoch:number};private lastRenderAt=0;private lastActivities?:InlineThreadState['activities'];
  constructor(leaf:WorkspaceLeaf,readonly owner:SidebarThreads,private kind:SidebarKind){super(leaf);}
  getViewType(){return TYPES[this.kind];}getDisplayText(){return this.target?.title??(this.project?'New chat':LABELS[this.kind]);}getIcon(){return this.kind==='subagent'?'bot':this.kind==='side-chat'?'messages-square':'message-circle';}
  private observationSource(){return JSON.stringify([this.target?.environmentId,this.target?.projectId,this.target?.threadId]);}
  getState(){return {target:this.target,settledSeen:this.settledSeen,project:this.project,notePath:this.notePath,draft:this.draft,pending:this.pending,settings:this.settings,context:this.composer?.options().context??this.draftContext,attachments:this.composer?.options().attachments??this.draftAttachments,observations:this.target?readChatObservations({source:this.observationSource(),inputTurns:this.state.inputTurns,inputBoundaries:this.state.inputBoundaries},this.observationSource()):undefined};}
  async setState(state:Record<string,unknown>,result:import('obsidian').ViewStateResult){
    this.target=sidebarTarget(state.target);if(this.target?.kind!==this.kind)this.target=undefined;
    this.observations=readChatObservations(state.observations,this.observationSource());
    this.settledSeen=settledSeen(state.settledSeen);
    const project=state.project;this.project=isRecord(project)?this.owner.host.projects().find(choice=>choice.projectId===project.projectId&&choice.environmentId===project.environmentId):undefined;
    const notePath=state.notePath;
    this.notePath=this.kind==='thread'&&typeof notePath==='string'&&notePath.length<=2048&&notePath.toLowerCase().endsWith('.md')&&!hasControlCharacters(notePath,true)&&notePath.split('/').every(part=>part&&part!=='.'&&part!=='..')?notePath:undefined;
    const newNoteDraft=this.notePath&&typeof state.draft!=='string'&&!this.target?this.notePath:undefined;
    this.draft=typeof state.draft==='string'?state.draft.slice(0,120_000):newNoteDraft?`@${newNoteDraft} `:'';
    this.draftAttachments=draftImages(state.attachments);
    this.settings=readComposerSettings(state.settings);
    const noteContext=newNoteDraft?{version:1,records:[{version:1,contextId:this.owner.host.uuid(),label:newNoteDraft.slice(-200),kind:'mention',path:newNoteDraft}]}:undefined;
    this.draftContext=isRecord(state.context)&&Array.isArray(state.context.records)?{version:1,records:state.context.records.filter(isRecord).slice(0,100)}:noteContext;
    this.pending=isRecord(state.pending)&&typeof state.pending.text==='string'&&typeof state.pending.commandId==='string'&&typeof state.pending.messageId==='string'?state.pending as unknown as typeof this.pending:undefined;
    const note:unknown=this.pending?.note;if(this.pending&&(!isRecord(note)||typeof note.path!=='string'||typeof note.footer!=='string'||note.file!==undefined&&!isNoteFileAttachment(note.file)))delete this.pending.note;
    await super.setState(state,result);if(!this.closed){this.layout();this.connect();}
  }
  /** Obsidian passes `focus` when a command or a tab click moves to this leaf, not when its content is clicked. On mobile it would open the keyboard. */
  setEphemeralState(state:unknown){super.setEphemeralState(state);if(isRecord(state)&&state.focus&&!Platform.isMobile)this.composer?.input.focus({preventScroll:true});}
  async onOpen(){this.closed=false;this.layout();this.connect();}
  async onClose(){
    const unused=this.unused;this.closed=true;this.epoch++;this.monitor?.stop();this.parentMonitor?.stop();this.clearComponents();this.showActions();
    // A leaf without a parent was closed. Obsidian also closes the view of a leaf that stays, for example when the plugin ends.
    if(unused&&!this.leaf.parent&&!this.owner.ending)void this.owner.transport.discardUnusedSideChat(this.target!).catch(()=>{/* It stays in T3, as an empty side chat. */});
  }
  /** A side chat without a message or a run. */
  private get unused(){return this.kind==='side-chat'&&!!this.target&&this.online&&!this.sending&&!this.pending&&!this.state.messages.length&&!Object.keys(turnsFor(this.state)).length;}
  private details?:ThreadDetailsCard;
  private cancelPendingRender(){
    if(this.renderTimer!==undefined){(this.renderClock??clockForDocument(this.contentEl.ownerDocument)).clearTimeout(this.renderTimer);this.renderTimer=undefined;this.renderClock=undefined;}
    this.pendingRender=undefined;
  }
  private flushRender(target:SidebarTarget,trackBurst:boolean){
    this.cancelPendingRender();
    this.lastRenderAt=trackBurst?Date.now():0;
    this.transcript?.update(this.state,target);
    this.updateControls();
  }
  private scheduleRender(target:SidebarTarget,epoch:number){
    this.pendingRender={target,epoch};
    if(this.renderTimer!==undefined)return;
    const delay=Math.max(0,STREAM_RENDER_INTERVAL_MS-(Date.now()-this.lastRenderAt));
    const clock=clockForDocument(this.contentEl.ownerDocument);
    this.renderClock=clock;
    this.renderTimer=clock.setTimeout(()=>{
      this.renderTimer=undefined;this.renderClock=undefined;
      const pending=this.pendingRender;this.pendingRender=undefined;
      if(!pending||this.closed||pending.epoch!==this.epoch)return;
      this.flushRender(pending.target,true);
    },delay);
  }
  private clearComponents(){this.cancelPendingRender();this.details?.close();this.details=undefined;this.unwatchSelection?.();this.unwatchSelection=undefined;this.unwatchDrawer?.();this.unwatchDrawer=undefined;this.unwatchWindow?.();this.unwatchWindow=undefined;this.unwatchQuestions?.();this.unwatchQuestions=undefined;this.disposeRequests?.();this.disposeRequests=undefined;if(this.transcript)this.removeChild(this.transcript);if(this.composer)this.removeChild(this.composer);this.transcript=undefined;this.composer=undefined;this.requestKey='';this.lastActivities=undefined;}
  private action(parent:HTMLElement,label:string,icon:string|undefined,run:()=>void|Promise<void>){const button=parent.createEl('button',{cls:icon?'clickable-icon t3-chat-icon':'clickable-icon t3-chat-text-action',attr:{type:'button','aria-label':label,title:label}});if(icon)setIcon(button,icon);else button.setText(label);button.addEventListener('click',()=>{void Promise.resolve().then(run).catch(error=>this.owner.report(error));});return button;}
  private layout(){
    this.clearComponents();this.contentEl.empty();this.contentEl.addClass('t3-sidebar-chat');
    const header=this.contentEl.createDiv({cls:'t3-chat-header'});this.title=header.createSpan({cls:'t3-chat-title',text:this.getDisplayText()});
    const details=this.owner.host.details;
    if(details){
      const button=this.action(header,'Toggle thread details','square-menu',()=>{if(this.target)this.details?.toggle(details(this.target));});
      button.hidden=!this.target;
      this.details=new ThreadDetailsCard(this.app,this.contentEl,button,{
        access:id=>this.owner.host.access(id),
        open:target=>{void this.owner.open(target).catch(error=>this.owner.report(error));},
      });
    }
    if(this.kind!=='subagent')this.action(header,'New chat','square-pen',()=>this.owner.startNewChat(this.target));
    if(this.kind==='side-chat'){
      this.action(header,'Delete side chat','trash-2',()=>new DeleteSideChat(this.app,async()=>{await this.owner.transport.deleteSideChat(this.target!);this.online=false;this.leaf.detach();}).open());
    }else if(this.kind==='thread')this.branchButton=this.action(header,'Branch this thread','messages-square',()=>{if(this.target)return this.owner.startSideChat(this.target);});
    this.action(header,'Close '+LABELS[this.kind],'x',()=>this.leaf.detach());
    const body=this.contentEl.createDiv({cls:'t3-chat-body'});
    const parent=this.target?.parent;
    if(parent){
      const context=body.createDiv({cls:'t3-chat-context'});setIcon(context.createSpan(),'messages-square');
      this.breadcrumb=this.action(context,'Open original chat',undefined,()=>this.owner.open({...parent,title:parent.title?.trim()||'Original chat',kind:'thread'}));
      this.breadcrumb.addClass('t3-chat-original');this.nameOriginal(parent.title);
      if(this.kind==='side-chat'){
        this.useReplyButton=this.action(context,'Use reply',undefined,async()=>{if(!this.target)return;await this.owner.transport.bringBack(this.target);new Notice('The side-chat reply is ready as context for your next message in the original chat.');});
        this.useReplyButton.setAttribute('aria-label','Use reply in original');this.useReplyButton.addClass('t3-chat-use-reply');
      }
    }else if(this.notePath){
      const context=body.createDiv({cls:'t3-chat-context'});setIcon(context.createSpan(),'file-text');
      this.sourceNote=context.createSpan({cls:'t3-chat-source-note'});this.nameSource();
    }
    this.status=body.createDiv({cls:'t3-chat-status',attr:{role:'status','aria-live':'polite'}});this.status.hidden=true;
    // Obsidian shows an `aria-label` as a tooltip, here over the whole chat. The name of the log is only for screen readers.
    const name=body.createSpan({text:`${LABELS[this.kind]} messages`,attr:{id:`t3-chat-log-${++logs}`}});name.hidden=true;
    const transcript=body.createDiv({cls:'t3-chat-transcript',attr:{role:'log','aria-labelledby':name.id}});
    this.transcript=new ChatTranscript(this.app,transcript,error=>this.owner.report(error));this.addChild(this.transcript);
    if(!Platform.isMobile&&this.kind!=='subagent')this.unwatchSelection=replySelectionActions(body,transcript,this,this.owner.selectionBars);
    this.requests=this.contentEl.createDiv({cls:'t3-chat-requests'});
    if(this.kind!=='subagent'){
      this.composer=new ChatComposer(this.contentEl.createDiv(),{app:this.app,uuid:()=>this.owner.host.uuid(),changed:text=>{this.draft=text;this.draftAttachments=this.composer?.options().attachments??[];this.draftContext=this.composer?.options().context;this.app.workspace.requestSaveLayout();},send:()=>this.send(),stop:()=>this.owner.transport.stop(this.target!),
        models:async refresh=>{const target=this.target??this.draftTarget();if(!target)return [];return this.owner.transport.catalog(target,this.root??this.project?.workspaceRoot,refresh);},
        configure:async settings=>{if(this.target)await this.owner.transport.configure(this.target,settings);this.settings=settings;this.app.workspace.requestSaveLayout();},
        files:async query=>{const target=this.target??this.draftTarget(),cwd=this.root??this.project?.workspaceRoot;if(!target||!cwd)return [];return this.owner.transport.files(target,cwd,query);},
        isActive:target=>{
          if(target&&typeof target==='object'&&'nodeType' in target&&this.contentEl.contains(target as Node))return true;
          if(this.app.workspace?.getActiveViewOfType?.(SidebarThreadView)===this)return true;
          return Boolean(this.contentEl.closest?.('.workspace-leaf.mod-active'));
        },
        // Electron ships browser speech recognition without the service behind it, so it always fails there.
        ...(Platform.isDesktopApp?{transcriber:(signal:AbortSignal)=>this.transcriber(signal)}:{}),
      },this.draft);this.addChild(this.composer);this.composer.restoreContext(this.pending?.options?.context??this.draftContext);this.composer.restoreAttachments(this.pending?.options?.attachments??this.draftAttachments);
      if(Platform.isMobile)this.unwatchDrawer=markDrawerFocus(this.composer.el);
      this.unwatchWindow=this.contentEl.onWindowMigrated?.(()=>{this.composer?.rebindDocument();});
      const questions=this.owner.host.questions?.();
      if(questions)this.unwatchQuestions=questions.subscribe(()=>this.syncComposerQuestion());
    }
    this.updateControls();
  }
  private syncComposerQuestion(){
    if(!this.composer)return;
    const questions=this.owner.host.questions?.();
    if(!questions||!this.target){this.composer.setPendingQuestion();return;}
    const next=pendingQuestions(this.state.activities).map(request=>({environmentId:this.target!.environmentId,threadId:this.target!.threadId,requestId:request.requestId})).find(identity=>!questions.isDismissed(identity)&&questions.view(identity).status!=='resolved');
    this.composer.setPendingQuestion(next?questions:undefined,next,{onFinished:()=>{this.syncComposerQuestion();}});
  }
  private draftTarget():SidebarTarget|undefined{return this.project?{kind:'thread',threadId:'draft',environmentId:this.project.environmentId,projectId:this.project.projectId,title:'New thread'}:undefined;}
  private async transcriber(signal:AbortSignal):Promise<Transcriber|undefined>{
    const target=this.target??this.draftTarget();if(!target)throw Error('Choose a connected T3 thread.');
    const service=await this.owner.transport.speechService(target,getLanguage(),signal);
    if(service.cloud&&!await allowCloudSpeech(this.app,target.environmentId,service.cloud,signal))return;
    return (samples,signal)=>this.owner.transport.transcribe(target,service,samples,signal);
  }
  private nameSource(){const path=this.notePath??'';this.sourceNote?.setText('Source note · '+path);this.sourceNote?.setAttribute('title',path);this.sourceNote?.setAttribute('aria-label','Source note · '+path);}
  /** The note or a folder above it has another path. An unconfirmed message keeps its text, so that its retry is the same. */
  noteMoved(from:string,to:string){
    const old=this.notePath,path=movedPath(old,from,to);if(!old||!path)return;
    this.notePath=path;this.nameSource();
    if(!this.pending&&!this.target)this.composer?.moveReference(old,path);
    this.app.workspace.requestSaveLayout();
  }
  private nameOriginal(title?:string){
    if(!this.breadcrumb)return;
    const name=title?.trim(),sideChat=this.kind==='side-chat';
    const text=sideChat?name?'Original chat · '+name:'Original chat':name?'Context from · '+name:'Context from parent thread';
    this.breadcrumb.setText(text);
    const label=sideChat?'Open original chat'+(name?' · '+name:''):text;
    this.breadcrumb.setAttribute('aria-label',label);this.breadcrumb.title=label;
  }
  private setStatus(text?:string){if(this.status){this.status.hidden=!text;this.status.setText(text??'');}}
  /** Closes the tab when T3 settles the thread, but never over text that was not sent. */
  private noteSettled(thread:'own'|'original',override:string|null|undefined){
    // A snapshot without the field says nothing about the thread.
    if(override===undefined)return;
    const settled=override==='settled',before=this.settledSeen[thread];if(before===settled)return;
    // Work that still runs or waits for an answer keeps the tab. The next snapshot looks again.
    if(settled&&!this.gone&&(!this.online||this.ownBusy||sidebarRunning(this.state)||pendingQuestions(this.state.activities).length))return;
    this.settledSeen={...this.settledSeen,[thread]:settled};this.app.workspace.requestSaveLayout();
    if(!becameSettled(before,settled)||!this.owner.host.closeSettled?.()||this.leaf.getViewState().pinned)return;
    if(this.draft.trim()||this.draftAttachments.length||contextRecords(this.draftContext)||this.pending||this.sending||this.composer?.hasUnsentInput)return;
    this.leaf.detach();
  }
  private unavailable(){
    this.cancelPendingRender();this.online=false;this.gone=true;this.monitor?.stop();
    this.setStatus(this.kind==='side-chat'?'This side chat is no longer available. Start a new chat or open the original chat.':'This thread is no longer available.');this.updateControls();
  }
  private applyItem(target:SidebarTarget,epoch:number,item:ThreadStreamItem){
    if(this.closed||epoch!==this.epoch)return;
    const sequence=item.kind==='snapshot'?item.snapshot.snapshotSequence:item.kind==='event'?item.event.sequence:undefined;
    if(typeof sequence==='number'){if(sequence<this.sequence||item.kind==='event'&&sequence===this.sequence)return;this.sequence=sequence;}
    if(item.kind==='snapshot'){
      const thread=item.snapshot.thread;if(thread.id!==target.threadId||thread.projectId!==target.projectId||thread.archivedAt||thread.deletedAt){this.unavailable();return;}
      const metadata=thread as typeof thread&{worktreePath?:string|null};
      this.ownBusy=Boolean(thread.hasPendingApprovals||thread.hasPendingUserInput||thread.backgroundLiveness||thread.sidebarBackgroundWork);
      this.nested=nestedThread(thread);this.worktreePath=metadata.worktreePath;
      this.settings={...this.settings,...readComposerSettings(metadata)};
      this.root=metadata.worktreePath??this.owner.host.projects().find(project=>project.projectId===target.projectId&&project.environmentId===target.environmentId)?.workspaceRoot;
      const first=!this.online;this.online=true;this.setStatus();
      if(first){
        void this.composer?.refreshModels().catch(()=>{});
        if(this.kind==='thread')void this.owner.transport.sideChats(target).then(able=>{if(epoch!==this.epoch)return;this.sideChats=able;this.updateControls();}).catch(()=>{});
      }
    }
    if(item.kind==='event'&&item.event.type==='thread.metadata-updated'){
      const payload:unknown=item.event.payload;this.settings={...this.settings,...readComposerSettings(payload)};
      if(isRecord(payload)&&(payload.worktreePath===null||typeof payload.worktreePath==='string'))this.worktreePath=payload.worktreePath;
    }
    const boundaries=this.state.inputBoundaries;this.state=applyThreadItem(this.state,item).state;
    const boundariesChanged=boundaries!==this.state.inputBoundaries;
    if(boundariesChanged)this.app.workspace.requestSaveLayout();
    let requestsChanged=false;
    if(item.kind==='snapshot'||this.state.activities!==this.lastActivities){
      this.lastActivities=this.state.activities;
      const relevant=this.state.activities.filter(activity=>/approval|user-input/.test(activity.kind));
      const key=relevant.length?JSON.stringify(relevant):'[]';
      if(key!==this.requestKey){
        this.requestKey=key;requestsChanged=true;
        const questions=this.owner.host.questions?.();
        questions?.observe(target.environmentId,target.threadId,this.state.activities,this.state.sequence);
        this.syncComposerQuestion();this.disposeRequests?.();this.requests?.empty();
        if(this.requests)this.disposeRequests=this.owner.host.renderRequests?.(this.requests,target,this.state,{includeQuestions:!this.composer||!questions});
      }
    }
    const streamingDelta=item.kind==='event'&&item.event.type==='thread.message-sent'&&item.event.payload.role==='assistant'&&item.event.payload.streaming===true;
    if(!streamingDelta||requestsChanged||boundariesChanged){
      this.flushRender(target,false);
    }else if(this.renderTimer===undefined&&Date.now()-this.lastRenderAt>=STREAM_RENDER_INTERVAL_MS){
      this.flushRender(target,true);
    }else{
      this.scheduleRender(target,epoch);
    }
    if(item.kind==='snapshot'){
      this.noteSettled('own',item.snapshot.thread.settledOverride);
      if(!this.closed&&this.parentSettledOverride!==undefined)this.noteSettled('original',this.parentSettledOverride);
    }
  }
  seedSnapshot(snapshot:ThreadSnapshot){
    if(this.closed||!this.target||this.online)return;
    this.applyItem(this.target,this.epoch,{kind:'snapshot',snapshot});
  }
  /** Another try for a thread that was not available, for example because it was in the archive. */
  reconnect(){if(this.gone&&!this.closed)this.connect();}
  private connect(){
    this.cancelPendingRender();this.lastRenderAt=0;this.lastActivities=undefined;this.monitor?.stop();this.monitor=undefined;this.parentMonitor?.stop();this.parentMonitor=undefined;this.ownBusy=false;this.parentBusy=this.kind==='side-chat'&&!!this.target?.parent;this.parentSettledOverride=undefined;const epoch=++this.epoch;const observed=readChatObservations(this.observations,this.observationSource());this.state={messages:[],activities:[],inputTurns:observed.inputTurns,inputBoundaries:observed.inputBoundaries};this.sequence=-1;this.online=false;this.gone=false;
    if(!this.target){
      this.root=this.project?.workspaceRoot;
      this.setStatus(!this.project?'Choose a connected T3 project.':this.notePath?'Remove the @ reference to leave the note out of your message.':undefined);
      if(this.project&&!this.settings.modelSelection)void this.owner.transport.defaults(this.project).then(defaults=>{if(this.closed||epoch!==this.epoch||this.settings.modelSelection)return;this.settings=defaults;this.updateControls();void this.composer?.refreshModels().catch(()=>{});}).catch(()=>{});
      this.updateControls();return;
    }
    this.setStatus('Connecting…');const target=this.target;
    const seeded=this.owner.takeSeededSnapshot?.(target);
    if(seeded){this.applyItem(target,epoch,{kind:'snapshot',snapshot:seeded});if(!this.online)return;}
    const callbacks:ThreadStreamCallbacks={
      item:item=>{if(!this.gone)this.applyItem(target,epoch,item);},
      reconnecting:error=>{
        if(this.closed||epoch!==this.epoch||this.gone)return;
        if(target.kind==='side-chat'&&error instanceof PendingThreadError&&error.confirmed&&error.threadId===target.threadId){this.unavailable();return;}
        this.online=false;this.setStatus('Reconnecting · '+error.message);this.updateControls();
      },
    };
    this.monitor=this.owner.host.watch(target,callbacks);
    if(target.parent&&this.kind==='side-chat'){
      const parent:SidebarTarget={...target.parent,kind:'thread',title:'Parent thread'};
      let state:InlineThreadState={messages:[],activities:[]},sequence=-1,parentOnline=false;
      const unavailable=()=>{if(this.closed||epoch!==this.epoch)return;parentOnline=false;this.parentBusy=true;this.updateControls();};
      const parentCallbacks:ThreadStreamCallbacks={item:item=>{
        if(this.closed||epoch!==this.epoch)return;
        const next=item.kind==='snapshot'?item.snapshot.snapshotSequence:item.kind==='event'?item.event.sequence:undefined;
        if(typeof next==='number'){if(next<sequence||item.kind==='event'&&next===sequence)return;sequence=next;}
        if(item.kind==='snapshot'){
          const thread=item.snapshot.thread;if(thread.id!==parent.threadId||thread.projectId!==parent.projectId||thread.archivedAt||thread.deletedAt){unavailable();return;}
          parentOnline=true;
        }
        if(!parentOnline)return;
        const prevBusy=this.parentBusy,prevTitle=target.parent?.title;
        state=applyThreadItem(state,item).state;this.parentBusy=sidebarRunning(state);
        if(state.title&&target.parent&&state.title!==target.parent.title){target.parent.title=state.title;this.nameOriginal(state.title);this.app.workspace.requestSaveLayout();}
        if(item.kind==='snapshot'||this.parentBusy!==prevBusy||target.parent?.title!==prevTitle)this.updateControls();
        if(item.kind==='snapshot'){this.parentSettledOverride=item.snapshot.thread.settledOverride;this.noteSettled('original',this.parentSettledOverride);}
      },reconnecting:unavailable};
      this.parentMonitor=this.owner.host.watch(parent,parentCallbacks);
    }
    this.updateControls();
  }
  private updateControls(){
    const available=!!this.target&&this.online;
    if(this.state.title&&this.target){this.target.title=this.state.title;this.title?.setText(this.state.title);}
    this.composer?.update(available||!!this.project,sidebarRunning(this.state),this.sending,this.settings,!!this.pending);
    this.showActions();
    if(this.useReplyButton){
      const finished=Object.values(turnsFor(this.state)).some(turn=>turn.state==='completed');
      const busy=this.parentBusy||sidebarRunning(this.state);
      this.useReplyButton.disabled=this.sending||!available||busy||!finished;
      this.useReplyButton.title=!available?'This side chat is unavailable.':busy?'Wait for both chats to finish.':!finished?'Finish a reply first.':'Adds the finished reply as context for your next message in the original chat. It does not send that message.';
    }
  }
  /** Shows what the chat can do now, also beside selected text. */
  showActions(){
    if(this.details)this.details.button.hidden=!this.target;
    if(this.branchButton){this.branchButton.hidden=!this.target||this.nested||!this.sideChats;this.branchButton.disabled=!this.canAsk;}
    const offered=JSON.stringify([this.canCite,this.canAsk]);if(offered===this.offered)return;
    this.offered=offered;this.owner.refreshSelectionBars();
  }
  get canCite(){return !this.closed&&!this.gone&&!!(this.target||this.project)&&!!this.composer?.canInsert;}
  get canChooseModel(){return !this.closed&&!!this.composer?.canChooseModel;}
  toggleModelPicker(){void this.composer?.toggleModelPicker();}
  /** T3's own rule for a side chat. One at a time is on its way. */
  get canAsk(){return !this.closed&&this.kind==='thread'&&!!this.target&&this.online&&this.sideChats&&!this.nested&&!worktreePending(this.state,this.worktreePath)&&!this.owner.isForking(this.target);}
  cite(quote:string){
    const input=this.composer?.input;if(!input)return;
    const end=input.value.length;input.setRangeText((!end||input.value.endsWith('\n\n')?'':'\n\n')+quote,end,end,'end');
    input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input',{bubbles:true}));input.focus();
  }
  ask(quote:string){if(this.target)void this.owner.startSideChat(this.target,quote);}
  async send(){
    const text=this.draft,options:SidebarSendOptions=this.composer?.options()??this.settings;
    if(this.sending||!text.trim()&&!options.attachments?.length||this.kind==='subagent'||!this.target&&!this.project)return;
    this.sending=true;this.updateControls();
    try{
      if(this.target&&!this.online)throw Error('Wait for this thread to reconnect.');
      if(this.pending&&(!text.startsWith(this.pending.text)||JSON.stringify(this.pending.options?.attachments??[])!==JSON.stringify(options.attachments??[])))throw Error('The previous send is unconfirmed. Retry its unchanged draft before sending another message.');
      if(!this.pending){
        // The first attempt decides what the message contains. A retry sends the same, also after an edit of the note.
        const path=!this.target&&this.notePath&&noteReferences(text,this.notePath).length?this.notePath:undefined;
        if(path&&!this.app.vault.getFileByPath(path))throw Error(`“${path}” is no longer in this vault. Remove its @ reference, or start a new chat from the note.`);
        const note=path?await this.owner.host.noteContext?.(path):undefined;
        if(text.length+(note?.footer.length??0)>MAX_MESSAGE)throw Error('Enter a message of at most 120,000 characters.');
        this.pending={text,commandId:this.owner.host.uuid(),messageId:this.owner.host.uuid(),threadId:this.owner.host.uuid(),options,note};this.app.workspace.requestSaveLayout();
      }
      if(this.target)await this.owner.transport.send(this.target,this.pending.text,this.pending.commandId,this.pending.messageId,this.pending.options);
      else{
        this.target=await this.owner.transport.launch(this.project!,this.pending.text,this.pending.commandId,this.pending.threadId,this.pending.messageId,this.pending.options,this.pending.note,()=>{new Notice(`The message has only the path of “${this.pending?.note?.path??''}”: the note is empty, is larger than 1 MB, or could not be uploaded.`,10000);});this.project=undefined;this.owner.host.created?.(this.target);this.connect();
      }
      // Speech can add words behind the message while it is on its way. They stay in the draft.
      const added=this.draft.slice(this.pending.text.length).trimStart();
      this.pending=undefined;this.draftContext=undefined;this.draftAttachments=[];this.draft=added;this.composer?.clear(added);this.app.workspace.requestSaveLayout();
    }catch(error){this.owner.report(error);}finally{this.sending=false;this.updateControls();}
  }
}
