import type {ComposerActivity} from './inline-agent-edit';
import type {ThreadSummary} from './thread-target';
import {resolveJobOptions,type ResolvedJobOptions,type InlineDefaults} from './job-options';
import {App, FuzzySuggestModal, Menu, Notice, setIcon, type MarkdownView} from 'obsidian';
import {composerModel,composerModelLabel,type ComposerModel} from './composer-models';
import {ComposerModelPicker} from './composer-model-picker';
import {ComposerSuggestions} from './composer-suggestions';
import {setComposerProviderIcon} from './composer-provider';
import type {ModelSelection,WorkspaceMode} from './model-defaults';
import {clearSent,continueThread,createTab,dropKept,inlineNoteDispatchPrompt,inlineNoteState,joinEmpty,keptThread,noteComposer,type ComposerTab,type ComposerText,type Destination,type NoteComposer} from './note-composers';
import {failedSend,type SendResult,type TabSend} from './several-threads';
import {NoteTabPanel} from '../notes/note-tab-panel';
import {RequestDeliveryError} from '../app/bridge';
import {ProjectCreationCancelled} from '../projects/project-create-ui';
import {abortableRead,cancelledRequest} from '../connection/t3-api';
import type {OutgoingContext} from '../connection/send-contracts';
import {errorText} from '../shared/values';
import {returnCursor} from '../shared/message-cursor';
import {ComposerQuestionPanel} from '../interaction/composer-question-panel';
import type {QuestionController} from '../interaction/question-controller';
import type {QuestionTarget} from '../interaction/questions';

export interface PendingComposerQuestion {
  controller:QuestionController;
  target:QuestionTarget;
  notePath?:string;
  closeOnFinish?:boolean;
  explicit?:boolean;
}

/** Display/preparation evidence only. Dispatch always reads authoritative control. */
export interface SendPreparation {connectionId?:string;environmentId?:string;thread:Pick<ThreadSummary,'id'|'projectId'|'title'|'archivedAt'|'deletedAt'>}
export interface ChatDestination {
  preparation?:SendPreparation;
  threadId?:string;
  responseId?:string;
  projectKey?:string;
  label:string;
  unavailable?:boolean;
  /** Unavailable only until its question has an answer. */
  waiting?:boolean;
  detail?:string;
  status?:string;
}
export interface ChatHost {
  acceptedDestination?():ChatDestination|undefined;
  renderInlineRequests?(element:HTMLElement):(()=>void)|undefined;
  pendingQuestion?(threadId?:string):PendingComposerQuestion|undefined;
  onQuestionChange?(listener:()=>void):()=>void;
  composerActivity?():ComposerActivity|undefined;
  /** Keeps the composer of this note, after each change. */
  saveComposer?():void;
  getNoteContent?():Promise<string>;
  contextLabel?:string;
  chooseProject?(key:string):Promise<string>;
  warmExisting?(projectKey?:string):void;
  chooseExisting?(projectKey:string|undefined,choose:(destination:ChatDestination)=>void,back:()=>void,signal?:AbortSignal):Promise<void>;
  searchFiles?(query:string,projectKey?:string,destination?:ChatDestination):Promise<string[]>;
  getModels?(projectKey?:string,destination?:ChatDestination):Promise<{models:ComposerModel[];selection?:ModelSelection;/** For a new thread. Nothing where the project has only its folder. */workspace?:Promise<WorkspaceMode|undefined>}>;
  getThreadChoiceRestriction?():string|undefined;
  steering?:boolean;
  getInlineDefaults?():InlineDefaults;
  busy?:boolean;
  onBusyChange?(listener:()=>void):()=>void;
  runDefaultSend?(send:()=>Promise<void>):Promise<void>;
  beginSend?(options:ResolvedJobOptions):()=>void;
  /** Submission feedback; does not imply a destination or dispatch. */
  beginPreparing?():()=>void;
  getNotePath():string;
  getProjectName(projectKey?:string):string;
  getDefaultProjectKey?():string|undefined;
  getTargetDescription(projectKey?:string):string;
  onProjectChange?(listener:()=>void):()=>void;
  getProjectChoices():{key:string;label:string}[];
  /** The thread of a tab without a choice. With `steering`, it is the thread of the response. */
  getDefaultThread(projectKey?:string):string|undefined;
  getDefaultDestination?(projectKey?:string,signal?:AbortSignal):Promise<ChatDestination>;
  /** The current title and state of a thread that was chosen earlier. */
  getDestination?(destination:ChatDestination,signal?:AbortSignal):Promise<ChatDestination>;
  hasNewContent?(destination:ChatDestination,prompt:string):Promise<boolean>;
  /** Captured routing metadata, not an active-turn authorization. */
  getAlternativeProjectKey?():string|undefined;
  sendChat(prompt:string,projectKey?:string,resolve?:()=>ResolvedJobOptions,destination?:ChatDestination):Promise<void>;
  sendToNew(prompt:string,projectKey?:string,resolve?:()=>ResolvedJobOptions):Promise<void>;
  /** False when the note can use only one thread. */
  canSendToSeveral?():boolean;
  /** `prompts` has the messages of all tabs, also of tabs that cannot send yet. `settle` gets the result of each one at once. */
  sendToSeveral?(sends:TabSend[],prompts:string[],settle:(result:SendResult)=>void):Promise<void>;
}

class ChatProjectModal extends FuzzySuggestModal<{key:string;label:string}> {
  constructor(app:App,private choices:()=>{key:string;label:string}[],private choose:(key:string)=>void|Promise<void>,private watch?:(listener:()=>void)=>()=>void){super(app);this.setPlaceholder('Choose a T3 Code project');this.emptyStateText='Discovering projects… Connect T3 if no projects appear.';}
  private unwatch?:()=>void;
  onOpen(){void super.onOpen();this.unwatch=this.watch?.(()=>this.inputEl.dispatchEvent(new Event('input')));}
  onClose(){this.unwatch?.();super.onClose();}
  getItems(){return this.choices();}
  getItemText(item:{key:string;label:string}){return item.label;}
  onChooseItem(item:{key:string;label:string}){void this.choose(item.key);}
}

/** Explicit routing for a note send. Its captured content cannot become a composer draft. */
export class NoteSendDestination extends NoteTabPanel {
  private key?:string;
  private destination?:ChatDestination;
  private sending=false;
  private controller=new AbortController();
  constructor(app:App,private host:ChatHost,private prompt:string){super(app,host.getNotePath());this.key=host.getDefaultProjectKey?.();}
  onOpen(){
    this.titleEl.setText('Send to T3');this.contentEl.empty();
    const button=(label:string,action:()=>void)=>{const el=this.contentEl.createEl('button',{text:label,attr:{type:'button'}});el.addEventListener('click',action);return el;};
    const restriction=this.host.getThreadChoiceRestriction?.();
    button(this.host.getProjectName(this.key),()=>new ChatProjectModal(this.app,()=>this.host.getProjectChoices(),async key=>{
      this.key=await this.host.chooseProject?.(key)??key;this.destination=undefined;this.onOpen();
    }).open()).disabled=Boolean(restriction);
    button(this.destination?.label??'New thread',()=>{
      this.host.warmExisting?.(this.key);
      const menu=new Menu();
      menu.addItem(item=>item.setTitle('New thread').onClick(()=>{this.destination=undefined;this.onOpen();}));
      menu.addItem(item=>item.setTitle('Existing thread').onClick(()=>void this.pickExisting().catch(error=>new Notice(String(error)))));
      menu.showAtPosition({x:this.contentEl.getBoundingClientRect().left,y:this.contentEl.getBoundingClientRect().bottom});
    }).disabled=Boolean(restriction);
    button(restriction?'Send to linked thread':'Send',()=>void this.choose().catch(error=>new Notice(String(error))));
  }
  async pickExisting(){
    await this.host.chooseExisting?.(this.key,destination=>{if(!this.controller.signal.aborted){this.destination=destination;this.onOpen();}},()=>{},this.controller.signal);
  }
  async choose(){
    if(this.sending||this.host.busy)return;this.sending=true;
    try{
      const destination=this.host.getThreadChoiceRestriction?.()?await this.host.getDefaultDestination?.(this.key,this.controller.signal):this.destination;
      if(this.controller.signal.aborted)return;
      if(destination?.unavailable)throw Error(destination.detail??'Thread unavailable.');
      const options=()=>resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false});
      if(destination)await this.host.sendChat(this.prompt,this.key,options,destination);
      else await this.host.sendToNew(this.prompt,this.key,options);
      this.close();
    }catch(error){if(error instanceof RequestDeliveryError&&(error.terminal||error.deliveryUnconfirmed))this.close();throw error;}finally{this.sending=false;}
  }
  onClose(){this.controller.abort();}
}

const running=(destination?:ChatDestination)=>['Active','Running'].includes(destination?.status??'');
const SAME_THREAD='An earlier tab already sends to this thread.';

export function normalizeInlineNote(noteContent:string):string {
  return noteContent.replace(/\r\n?/g,'\n').replace(/\n+$/,'');
}

export function composeInlineNote(noteContent:string,userDraft:string):{insertedNote:string;value:string} {
  const insertedNote=normalizeInlineNote(noteContent);
  const draft=userDraft.replace(/\r\n?/g,'\n');
  return {insertedNote,value:insertedNote?`${insertedNote}\n\n${draft}`:draft};
}

export {splitInlineNote,inlineNoteDispatchPrompt} from './note-composers';
const dispatchPrompt=(text:ComposerText)=>text.inlineNote?inlineNoteDispatchPrompt(text.prompt):text.prompt;

/** The names and icons that T3 has for them. */
const WORKSPACES:Record<WorkspaceMode,{label:string;icon:string;detail:string}>={
  local:{label:'Current checkout',icon:'folder',detail:'The thread works in the project folder'},
  worktree:{label:'New worktree',icon:'folder-git-2',detail:'The thread works in its own copy of the repository'},
};

/** One draft and one submit action for notes, selections, questions and steering.
 * Each tab sends to its own thread; the buttons and the text are those of the open tab. */
export class SendComposer extends NoteTabPanel {
  private revision=0;
  private opened=false;
  private choosing=false;
  private loadingNote=false;
  private noteToggleRevision=0;
  private disposeRequests?:()=>void;
  private unwatchBusy?:()=>void;
  private unwatchQuestions?:()=>void;
  private questionPanel?:ComposerQuestionPanel;
  private refreshAvailability?:()=>void;
  private field?:HTMLTextAreaElement;
  /** The tab that the text box shows, and if its text changed outside this panel since then. */
  private drawnTab?:ComposerTab;
  private outdated=false;
  private composer:NoteComposer;
  private collapsed=false;
  /** Set after a send to several threads: a retry belongs to the same group of replies. */
  private grouped=false;
  private modelPicker?:ComposerModelPicker;
  private modelButton?:HTMLButtonElement;
  private modelOpening?:HTMLButtonElement;
  private hadFocus=false;
  private unwatchFocus?:()=>void;
  private picker?:AbortController;
  private suggestions?:ComposerSuggestions;
  constructor(app:App,private host:ChatHost,composer:NoteComposer|string=''){
    super(app,host.getNotePath());
    this.composer=typeof composer==='string'?noteComposer(composer):composer;
    this.prepareTabs(this.tabs);
  }
  /** The state of a tab from before this panel opened. */
  private prepareTabs(tabs:ComposerTab[]){
    const {host}=this,projectKey=host.getDefaultProjectKey?.(),restriction=host.getThreadChoiceRestriction?.(),previous=host.steering||restriction||host.getDefaultThread(projectKey);
    for(const tab of tabs){
      this.cancelCheck(tab);
      // The note can change while the composer is closed.
      for(const text of [tab.text,tab.kept])if(text?.inlineNote)Object.assign(text,{prompt:inlineNoteState(text).draft,inlineNote:false,insertedNote:null});
      const kept=keptThread(this.composer,tab);if(kept)Object.assign(tab,{target:'existing',destination:kept});
      Object.assign(tab,{modelLoadKey:undefined,recheck:tab.target==='existing',overrides:{...tab.overrides,inline:this.tabs.length>1?{enabled:true}:undefined}});
      // A thread that was chosen before the note got its one thread cannot be used any more.
      if(this.tabs.length===1&&(!tab.chosen||restriction&&tab.target!=='default'))Object.assign(tab,{chosen:undefined,target:previous?'default':'new',projectKey,destination:undefined,name:undefined,copiedModel:undefined,overrides:{}});
      else if(tab.target==='default')Object.assign(tab,{projectKey,destination:undefined});
    }
  }
  private get tabs(){return this.composer.tabs;}
  private set tabs(tabs:ComposerTab[]){this.composer.tabs=tabs;}
  private get tab(){return this.composer.tab;}
  private set tab(tab:ComposerTab){this.composer.tab=tab;}
  private get locked(){return this.composer.locked;}
  private set locked(locked:boolean){this.composer.locked=locked;}
  /** The state changed outside this panel, for example because an earlier send ended. */
  refresh(){
    if(this.choosing){this.outdated=true;return;}
    if(!this.opened)return;
    const {source}=this.composer;if(source)this.tab.text=source.tab.text;
    // A returned message can have another thread. The next composer shows it with that one.
    if(this.host.steering&&this.host.canSendToSeveral?.()===false&&!this.questionPanel?.isActive&&this.field?.value===''&&this.tab.text.prompt){this.outdated=true;this.close();return;}
    this.show(this.tab);
  }
  private endChoice(){this.choosing=false;if(this.outdated)this.refresh();else this.refreshAvailability?.();}
  /** The composer of the note, also in a panel that shows only one thread of it. */
  private get noteComposer(){return this.composer.source?.composer??this.composer;}
  /** A tab that steers a reply does that until the panel closes. */
  private keepThread(tab:ComposerTab){if(!tab.destination?.responseId&&keptThread(this.composer,tab))tab.target='existing';}
  private save(){this.host.saveComposer?.();}
  protected override initialFocusElement():HTMLElement|null {
    if(this.field&&!this.field.disabled&&!this.field.hidden)return this.field;
    const option=this.contentEl.querySelector<HTMLElement>('.t3-question-option:not(:disabled)');
    if(option)return option;
    return super.initialFocusElement();
  }
  /** The open question of the thread of a tab, also when the thread cannot take a message now. */
  private question(tab:ComposerTab):PendingComposerQuestion|undefined {
    const {target,destination,projectKey}=tab;
    return this.host.pendingQuestion?.(target==='new'?undefined:destination?.threadId??(target==='default'?this.host.getDefaultThread(projectKey):undefined));
  }
  /** The question of the open tab has ended. The next open question follows, also from another tab. */
  private answered(tab:ComposerTab,close?:boolean){
    if(!this.question(tab)){
      const next=this.tabs.find(item=>this.question(item));
      if(next){this.show(next);return;}
      if(close){this.closePreservingScroll();return;}
    }
    this.loadTab(tab);this.refreshAvailability?.();
  }
  private cancelCheck(tab=this.tab){tab.check?.controller.abort(cancelledRequest('Conversation check cancelled.'));tab.check=undefined;}
  private checkDestination(tab:ComposerTab){
    const key=tab.projectKey,existing=tab.target==='existing'?tab.destination:undefined;
    if(tab.check&&tab.check.key===key&&tab.check.threadId===existing?.threadId)return tab.check.work;
    this.cancelCheck(tab);const controller=new AbortController();
    const work=abortableRead(Promise.resolve().then(()=>{if(controller.signal.aborted)throw controller.signal.reason;return existing?this.host.getDestination!(existing,controller.signal):this.host.getDefaultDestination!(key,controller.signal);}),controller.signal)
      .catch((error):ChatDestination=>({label:'Thread unavailable',unavailable:true,detail:error instanceof Error?error.message:'Cannot check this conversation. Choose another thread.'}))
      // A thread that cannot be reached now stays the thread of its tab.
      .then(result=>existing&&result.unavailable&&!result.waiting?{...existing,status:undefined,unavailable:true,detail:result.detail}:result);
    tab.check={key,threadId:existing?.threadId,controller,work};return work;
  }
  private button(parent:HTMLElement,label:string,icon:string,run:()=>void,cls=''){
    const button=parent.createEl('button',{cls:`clickable-icon t3-send-control ${cls}`,attr:{type:'button','aria-label':label,title:label}});setIcon(button,icon);button.addEventListener('click',run);return button;
  }
  private returnCursor(){if(this.opened&&this.field)returnCursor(this.modalEl,this.field);}
  private tabSelection(tab=this.tab){return tab.overrides.modelSelection??tab.defaultSelection;}
  /** Where the new thread of a tab works. Nothing when the tab has no choice. */
  private workspaceMode(tab=this.tab):WorkspaceMode|undefined {
    return tab.target==='new'?tab.overrides.workspace??(tab.workspace?.projectKey===tab.projectKey?tab.workspace?.mode:undefined):undefined;
  }
  private selectedModel(tab=this.tab){return composerModel(tab.models,this.tabSelection(tab));}
  /** The tabs that have the text of the open tab. */
  private textTabs(){return this.tabs.filter(tab=>tab.text===this.tab.text);}
  /** Folded tabs with one text are shown as one. */
  private folded(){return this.collapsed&&this.tabs.length>1&&this.textTabs().length===this.tabs.length;}
  private canAttachNote():boolean {
    return typeof this.host.getNoteContent==='function'&&this.textTabs().every(tab=>this.canAttachNoteTo(tab));
  }
  private canAttachNoteTo(tab:ComposerTab):boolean {
    const inline=resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},tab.overrides).inline;
    if(!inline.enabled||this.host.composerActivity?.()?.running)return false;
    if(tab.text.inlineNote&&tab.text.insertedNote&&!inlineNoteState(tab.text).intact)return true;
    if(tab.target==='default'&&tab.destination?.responseId)return false;
    if(this.host.steering&&tab.target==='default'&&!tab.destination)return false;
    return tab.target==='new'||!running(tab.destination);
  }
  private outgoingContext(tab:ComposerTab):OutgoingContext|undefined {
    const {context}=tab.text;
    if(!context)return;
    const records=context.records?.filter(record=>{
      const chosen=this.composer.references.get(record.contextId);
      if(this.tabs.length===1)return chosen?.projectKey===undefined||chosen.projectKey===tab.projectKey;
      return chosen?.projectKey===tab.projectKey&&(record.kind==='mention'||chosen?.provider===this.tabSelection(tab)?.instanceId);
    });
    return records?.length?{...context,records}:undefined;
  }
  private resolvedOptions(tab=this.tab){
    const {text}=tab,state=inlineNoteState(text);
    const command=!text.inlineNote?text.prompt.trimStart().match(/^\/(\S+)/)?.[1]?.toLowerCase():undefined;
    const inlineUserPrompt=text.inlineNote&&(state.intact||!text.insertedNote)?state.draft:undefined;
    return resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},{...tab.overrides,context:this.outgoingContext(tab),...(text.inlineNote?{inlineNote:true,inlineUserPrompt}:{}),modelSelection:this.tabSelection(tab),workspace:tab.target==='new'?tab.overrides.workspace:undefined,...(command&&this.selectedModel(tab)?.commands.some(item=>item.name.replace(/^\//,'').toLowerCase()===command)?{providerCommand:command}:{})});
  }
  private setPrompt(value:string){
    if(this.tab.text.prompt===value)return;
    this.tab.text.prompt=value;
    dropKept(this.composer,this.tab.text);
    if(!value)joinEmpty(this.composer);
  }
  private captureContext(){
    if(!this.suggestions)return;
    const {text,projectKey}=this.tab,{references}=this.composer;text.context=this.suggestions.context();
    for(const {contextId} of text.context?.records??[])if(!references.has(contextId))references.set(contextId,{projectKey,provider:this.tabSelection()?.instanceId});
  }
  private capture(){
    if(this.questionPanel?.isActive){this.questionPanel.flushDrafts();return;}
    if(this.field&&this.drawnTab===this.tab&&!this.outdated){
      this.setPrompt(this.field.value);this.captureContext();this.save();
    }
  }
  private exitInlineNote(focus=true,refresh=true,notice='Switched to note attachment. Kept your edited text in the composer.'):boolean {
    const {text}=this.tab;
    if(!text.inlineNote)return false;
    if(this.field)this.setPrompt(this.field.value);
    const {intact,draft}=inlineNoteState(text);
    const keptEdited=Boolean(text.insertedNote&&!intact&&draft.trim());
    text.inlineNote=false;text.insertedNote=null;this.setPrompt(draft);
    if(this.field){
      this.field.value=draft;
      this.captureContext();
      if(focus){this.field.focus();this.field.setSelectionRange?.(draft.length,draft.length);}
    }
    this.save();
    if(keptEdited&&notice)new Notice(notice);
    if(refresh)this.refreshAvailability?.();
    return keptEdited;
  }
  private async toggleInlineNote(){
    if(!this.opened||this.choosing||this.host.busy||this.loadingNote||this.questionPanel?.isActive||!this.canAttachNote())return;
    const {text}=this.tab;
    if(text.inlineNote){this.exitInlineNote();return;}
    if(!this.host.getNoteContent)return;
    this.capture();
    const revision=this.revision,toggle=++this.noteToggleRevision;
    this.loadingNote=true;this.refreshAvailability?.();
    try{
      const content=await this.host.getNoteContent();
      if(!this.opened||revision!==this.revision||toggle!==this.noteToggleRevision||this.choosing||this.host.busy||!this.canAttachNote())return;
      const latestUser=this.field?this.field.value:text.prompt;
      const composed=composeInlineNote(content,latestUser);
      text.inlineNote=true;text.insertedNote=composed.insertedNote;this.setPrompt(composed.value);
      if(this.field){
        this.field.value=composed.value;
        this.captureContext();
        this.field.focus();
        this.field.setSelectionRange?.(composed.value.length,composed.value.length);
      }
    }catch(error){
      if(this.opened&&revision===this.revision)new Notice(`T3 Code: ${errorText(error)}`);
    }finally{
      if(toggle===this.noteToggleRevision)this.loadingNote=false;
      if(this.opened)this.refreshAvailability?.();
    }
  }
  /** A panel that shows one thread of the note has no tabs. */
  private canAddTab(){return !this.composer.source&&typeof this.host.sendToSeveral==='function'&&this.host.canSendToSeveral?.()!==false;}
  /** False while a send, a choice or a note read owns the composer. */
  private canChangeTabs(){return this.opened&&!this.choosing&&!this.loadingNote&&!this.host.busy;}
  /** Draws the composer for a tab. The old text box must not write into it. */
  private show(tab:ComposerTab){
    this.suggestions?.dispose();this.suggestions=undefined;this.field=undefined;this.tab=tab;
    this.onOpen();this.save();
  }
  private openTab(tab:ComposerTab){if(this.canChangeTabs()){this.capture();this.show(tab);}}
  /** The new tab starts as a copy of the open one, with a new thread. */
  private addTab(){
    if(!this.canChangeTabs()||!this.canAddTab())return;
    this.capture();const from=this.tab,{text}=from;
    if(this.tabs.length===1)this.locked=true;
    // Each thread writes its own reply block. Inline agent has one place in the note.
    from.overrides.inline={...from.overrides.inline,enabled:true};
    const copiedModel=structuredClone(this.tabSelection(from)),tab=createTab({
      target:'new',chosen:true,copiedModel,projectKey:from.projectKey??(this.host.steering?this.host.getAlternativeProjectKey?.():undefined),workspace:from.workspace,
      overrides:{...structuredClone(from.overrides),modelSelection:copiedModel},text:this.locked?text:structuredClone(text),
    });
    this.tabs.push(tab);this.keepThread(from);this.collapsed=false;this.show(tab);
  }
  private removeTab(tab:ComposerTab){
    if(!this.canChangeTabs())return;
    this.capture();this.cancelCheck(tab);tab.read=undefined;
    const index=this.tabs.indexOf(tab);this.tabs=this.tabs.filter(item=>item!==tab);if(this.tabs.length===1)this.locked=true;
    this.show(tab===this.tab?this.tabs[Math.max(0,index-1)]:this.tab);
  }
  private toggleLock(){
    if(!this.canChangeTabs())return;
    this.capture();const shared=this.tab.text;
    if(this.locked)for(const tab of this.tabs){tab.text=tab.kept??structuredClone(tab.text);tab.kept=undefined;}
    else for(const tab of this.tabs){tab.kept=tab===this.tab?structuredClone(shared):tab.text;tab.text=shared;}
    this.locked=!this.locked;this.show(this.tab);
  }
  private collapse(collapsed:boolean){this.collapsed=collapsed;this.refreshAvailability?.();this.field?.focus({preventScroll:true});}
  /** A thread that its tab started has the name of the model, and each project other than the first one is named. */
  private tabNames():string[] {
    const names=this.tabs.map(tab=>{
      const selection=this.tabSelection(tab),model=selection?(this.selectedModel(tab)?.label??selection.model).replace(/^Claude /,''):undefined;
      if(tab.target==='new'||tab.name!==undefined)tab.name=model??tab.name;
      const name=tab.name??(tab.target==='new'?'New thread':tab.destination?.label??'Previous thread');
      return tab.projectKey===this.tabs[0].projectKey?name:`${name} · ${this.host.getProjectName(tab.projectKey)}`;
    });
    return names.map((name,index)=>names.indexOf(name)===names.lastIndexOf(name)?name:`${name} ${names.slice(0,index+1).filter(item=>item===name).length}`);
  }
  private drawTabs(strip:HTMLElement,names:string[],disabled:boolean){
    strip.empty();
    const list=strip.createDiv({cls:'t3-send-tab-list'}),button=(parent:HTMLElement,label:string,run:()=>void)=>{
      const el=parent.createEl('button',{cls:'clickable-icon t3-send-tab-button',attr:{type:'button','aria-label':label,title:label}});el.disabled=disabled;el.addEventListener('click',run);return el;
    };
    const mark=(el:HTMLElement,tab:ComposerTab)=>{if(this.question(tab))setIcon(el.createSpan({cls:'t3-send-tab-question'}),'message-circle-question');else if(tab.failure)el.createSpan({cls:'t3-send-tab-failed'});else setComposerProviderIcon(el.createSpan({cls:'t3-send-provider'}),this.selectedModel(tab)?.driver);};
    if(this.folded()){
      const all=button(list.createDiv({cls:'t3-send-tab is-open'}),`Show ${this.tabs.length} threads`,()=>this.collapse(false));all.setAttribute('aria-expanded','false');
      for(const tab of this.tabs.slice(0,4))mark(all,tab);
      all.createSpan({cls:'t3-send-tab-name',text:`${this.tabs.length} threads`});
    }else{
      list.setAttribute('role','tablist');list.setAttribute('aria-label','Threads');
      for(const [index,tab] of this.tabs.entries()){
        const open=tab===this.tab;if(this.collapsed&&!open)continue;
        const holder=list.createDiv({cls:'t3-send-tab',attr:{role:'presentation'}});holder.classList.toggle('is-open',open);
        const title=tab.target==='existing'&&tab.name!==undefined?tab.destination?.label:undefined;
        const el=button(holder,[names[index],this.question(tab)?'Question':tab.failure??title].filter(Boolean).join(': '),()=>this.openTab(tab));
        el.setAttribute('role','tab');el.setAttribute('aria-selected',String(open));el.tabIndex=open?0:-1;
        el.addEventListener('keydown',event=>{
          if(event.key==='Delete'&&!this.collapsed){event.preventDefault();this.removeTab(tab);return;}
          const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;if(!step||this.collapsed)return;
          event.preventDefault();this.openTab(this.tabs[(index+step+this.tabs.length)%this.tabs.length]);
          this.contentEl.querySelector<HTMLElement>('.t3-send-tab-button[aria-selected="true"]')?.focus({preventScroll:true});
        });
        mark(el,tab);el.createSpan({cls:'t3-send-tab-name',text:names[index]});
        if(this.collapsed)continue;
        const close=this.button(holder,open?'Close this tab':`Close ${names[index]}`,'x',()=>this.removeTab(tab),'t3-send-tab-remove');close.disabled=disabled;if(!open)close.tabIndex=-1;
        holder.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();this.removeTab(tab);}});
      }
      if(this.collapsed){
        const others=this.tabs.filter(tab=>tab!==this.tab),more=button(list.createDiv({cls:'t3-send-tab'}),`Show ${others.length} more`,()=>this.collapse(false));more.setAttribute('aria-expanded','false');
        const marked=others.find(tab=>this.question(tab))??others.find(tab=>tab.failure);if(marked)mark(more,marked);
        more.createSpan({cls:'t3-send-tab-name',text:`+${others.length}`});
      }
    }
    const lock=this.button(strip,this.locked?'Same text in all tabs':'Own text in each tab',this.locked?'lock':'lock-open',()=>this.toggleLock(),'t3-send-tab-tool');lock.classList.toggle('is-unlocked',!this.locked);lock.disabled=disabled;
    const fold=this.button(strip,this.collapsed?'Show tabs':'Hide tabs',this.collapsed?'chevron-down':'chevron-up',()=>this.collapse(!this.collapsed),'t3-send-tab-tool');fold.setAttribute('aria-expanded',String(!this.collapsed));fold.disabled=disabled;
    list.querySelector('.is-open')?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }
  private async changeProject(key:string){
    if(!this.opened||this.choosing||this.host.busy)return;
    this.capture();const tab=this.tab;this.choosing=true;this.refreshAvailability?.();
    try{
      const selected=this.host.chooseProject?await this.host.chooseProject(key):key;
      if(!this.opened)return;
      this.capture();this.suggestions?.dispose();this.suggestions=undefined;
      this.cancelCheck(tab);
      Object.assign(tab,{projectKey:selected,target:'new',chosen:true,name:undefined,destination:undefined,failure:undefined,models:[],defaultSelection:undefined,copiedModel:undefined,modelLoadKey:undefined});
      tab.overrides.modelSelection=undefined;tab.overrides.interactionMode=undefined;tab.overrides.workspace=undefined;
      if(this.textTabs().length===1)tab.text.context=undefined;
    }catch(error){if(!(error instanceof ProjectCreationCancelled))new Notice(errorText(error));}
    finally{this.choosing=false;if(this.opened)this.onOpen();}
  }
  onOpen(){
    this.modelPicker?.close(false);
    this.capture();this.questionPanel?.dispose();this.questionPanel=undefined;this.suggestions?.dispose();this.suggestions=undefined;this.opened=true;this.noteComposer.view=this;const revision=++this.revision,tab=this.drawnTab=this.tab;this.outdated=false;
    for(const item of this.tabs)if(item.failure===SAME_THREAD&&!this.repeatsThread(item))item.failure=undefined;
    this.titleEl.setText('Send composer');this.titleEl.hidden=true;this.modalEl.classList.add('t3-send-panel');this.modalEl.classList.remove('t3-has-question-drawer');this.contentEl.empty();
    this.titleEl.id||=`t3-send-title-${crypto.randomUUID()}`;this.modalEl.setAttribute('aria-labelledby',this.titleEl.id);this.modalEl.removeAttribute('aria-label');
    // With tabs, the question belongs to the open tab, so it is below them.
    const tabbed=this.tabs.length>1,single=tabbed?undefined:this.contentEl.createDiv({cls:'t3-composer-drawer-slot'});
    const strip=this.contentEl.createDiv({cls:'t3-send-tabs'});let stripKey='';
    const composer=this.contentEl.createDiv({cls:'t3-send-composer'}),drawerSlot=single??composer.createDiv({cls:'t3-composer-drawer-slot'});
    const closeComposer=this.button(composer,'Close composer','x',()=>{this.close();},'t3-send-close');
    closeComposer.hidden=true;
    const context=composer.createDiv({cls:'t3-send-context'});
    const sourceLabel=this.host.contextLabel??this.host.getNotePath().split('/').at(-1)??'Note';
    let noteToggle:HTMLButtonElement|undefined,noteIcon:HTMLSpanElement|undefined,noteLabel:HTMLSpanElement|undefined;
    if(this.host.getNoteContent){
      noteToggle=this.button(context,`Insert ${sourceLabel} contents into composer`,'file-text',()=>{void this.toggleInlineNote();},'t3-send-source-toggle');
      noteToggle.empty();
      noteIcon=noteToggle.createSpan({cls:'t3-send-source-icon'});setIcon(noteIcon,'file-text');
      noteLabel=noteToggle.createSpan({text:sourceLabel,cls:'t3-send-source'});
    }else{
      setIcon(context.createSpan(),'file-text');context.createSpan({text:sourceLabel,cls:'t3-send-source'});
    }
    const project=this.button(context,'Change project','folder',()=>{
      this.capture();new ChatProjectModal(this.app,()=>this.host.getProjectChoices(),key=>this.changeProject(key),this.host.onProjectChange?.bind(this.host)).open();
    },'t3-send-project');
    const projectLabel=project.createSpan();setIcon(project.createSpan(),'chevron-down');
    const workspace=this.button(context,'Choose workspace','folder',()=>{
      const mode=this.workspaceMode(tab),menu=new Menu();
      for(const [value,{label,icon}] of Object.entries(WORKSPACES) as [WorkspaceMode,typeof WORKSPACES.local][])menu.addItem(item=>item.setTitle(label).setIcon(icon).setChecked(mode===value).onClick(()=>{
        if(!this.opened||this.choosing||this.host.busy)return;
        Object.assign(tab,{chosen:true,overrides:{...tab.overrides,workspace:value}});this.capture();this.save();this.refreshAvailability?.();
      }));
      const rect=workspace.getBoundingClientRect();menu.showAtPosition({x:rect.left,y:rect.bottom});
    },'t3-send-workspace');
    workspace.empty();const workspaceIcon=workspace.createSpan({cls:'t3-send-workspace-icon'}),workspaceLabel=workspace.createSpan();setIcon(workspace.createSpan(),'chevron-down');
    const promptName=composer.createSpan({text:'Ask about this note or selection',attr:{id:`t3-send-prompt-${crypto.randomUUID()}`,hidden:''}});
    this.field=composer.createEl('textarea',{cls:'t3-send-input',attr:{'aria-labelledby':promptName.id,placeholder:'Ask anything. @ files, $ skills, / commands',rows:'2'}});this.field.value=tab.text.prompt;
    this.suggestions=new ComposerSuggestions(this.field,composer,{action:name=>{
      if(name==='model'){if(this.folded())this.collapse(false);void this.chooseModel(model);return;}
      for(const item of this.textTabs())if(item===tab||name!=='plan'||this.selectedModel(item)?.plan)Object.assign(item,{chosen:true,overrides:{...item.overrides,interactionMode:name==='plan'?'plan':'default'}});
      this.save();this.refreshAvailability?.();new Notice(name==='plan'?'Plan mode enabled':'Normal mode enabled');
    },model:async()=>{await tab.modelReady;return this.selectedModel();},files:query=>this.host.searchFiles?.(query,tab.projectKey,tab.target==='new'?undefined:tab.destination)??Promise.resolve([]),changed:()=>{this.capture();this.refreshAvailability?.();}},tab.text.context);
    this.field.addEventListener('input',()=>{
      if(this.questionPanel?.handleInput())return;
      this.capture();this.refreshAvailability?.();
    });
    this.field.addEventListener('keydown',event=>{
      if(this.questionPanel?.handleInputKeydown(event))return;
      if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();void this.choose();}
    });
    const activity=composer.createDiv({cls:'t3-composer-activity'});
    const runStatus=activity.createDiv({cls:'t3-composer-status',attr:{role:'status'}});
    this.disposeRequests?.();this.disposeRequests=undefined;
    const requests=activity.createDiv();let requestKey='';
    const events=activity.createDiv({cls:'t3-composer-events'});
    const controls=composer.createDiv({cls:'t3-send-controls'});
    const options=controls.createDiv({cls:'t3-send-options'});
    const resolved=()=>resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},tab.overrides);
    const streaming=this.button(options,'Composer mode','text-cursor-input',()=>{tab.overrides.inline={...tab.overrides.inline,enabled:!resolved().inline.enabled};this.refreshAvailability?.();},'t3-send-streaming');streaming.setAttribute('role','switch');const streamingLabel=streaming.createSpan();
    const streamingName=options.createSpan({text:'Composer mode',attr:{id:`t3-send-streaming-${crypto.randomUUID()}`,hidden:''}});streaming.setAttribute('aria-labelledby',streamingName.id);streaming.removeAttribute('aria-label');streaming.removeAttribute('title');
    const actions=controls.createDiv({cls:'t3-send-actions'});
    const model=this.modelButton=this.button(actions,'Choose model','bot',()=>{void this.chooseModel(model);},'t3-send-model');
    model.empty();const providerIcon=model.createSpan({cls:'t3-send-provider'}),modelLabel=model.createSpan();setIcon(model.createSpan(),'chevron-down');
    const thread=this.button(actions,'Choose thread','message-circle',()=>{
      this.host.warmExisting?.(tab.projectKey);
      const menu=new Menu();
      menu.addItem(item=>item.setTitle('New thread').setIcon('plus').setChecked(tab.target==='new').onClick(()=>this.select('new')));
      if(this.host.getDefaultThread(tab.projectKey)||this.host.steering)menu.addItem(item=>item.setTitle('Previous thread').setIcon('history').setChecked(tab.target==='default').onClick(()=>this.select('default')));
      menu.addItem(item=>item.setTitle('Existing thread…').setIcon('messages-square').onClick(()=>{void this.pickExisting();}));const rect=thread.getBoundingClientRect();menu.showAtPosition({x:rect.left,y:rect.bottom});
    },'t3-send-thread');
    thread.empty();const threadIcon=thread.createSpan({cls:'t3-send-thread-icon'});setIcon(threadIcon,'message-circle');const threadLabel=thread.createSpan();setIcon(thread.createSpan(),'chevron-down');
    const add=this.button(actions,'Add a thread','plus',()=>this.addTab(),'t3-send-add');
    const send=this.button(actions,'Send message','arrow-up',()=>{this.returnCursor();void this.choose();},'t3-send-submit'),count=send.createSpan({cls:'t3-send-count',attr:{'aria-hidden':'true'}});
    const questionFooter=controls.createDiv({cls:'t3-question-footer'});
    const detail=composer.createDiv({cls:'t3-send-detail',attr:{role:'status','aria-live':'polite'}});
    const busyDetail=composer.createDiv({cls:'t3-send-detail',text:'Another send is in progress. This composer will become available when it finishes.',attr:{role:'status'}});
    this.questionPanel=new ComposerQuestionPanel({
      drawerSlot,
      footerSlot:questionFooter,
      dismissInFooter:tabbed,
      input:this.field,
      app:this.app,
      isActive:()=>this.opened&&this.modalEl.isConnected,
      onStateChange:()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();},
    });
    const restriction=this.host.getThreadChoiceRestriction?.();
    this.refreshAvailability=()=>{
      const several=this.tabs.length>1;
      const pending=this.folded()?undefined:this.question(tab);
      if(pending){
        const onFinished=()=>{if(this.opened&&revision===this.revision)this.answered(tab,pending.closeOnFinish);};
        this.questionPanel?.setTarget(pending.controller,pending.target,{notePath:pending.notePath,autoRefresh:true,explicit:pending.explicit,onFinished});
      }else{
        this.questionPanel?.setTarget();
      }
      if(!this.opened||revision!==this.revision)return;
      const answering=Boolean(this.questionPanel?.isActive);
      this.modalEl.classList.toggle('t3-has-question-drawer',answering);
      this.modalEl.classList.toggle('t3-has-tabs',several);strip.hidden=!several;
      closeComposer.hidden=!answering&&!several;
      context.hidden=answering;
      options.hidden=answering;
      send.hidden=answering;
      this.suggestions?.setSuppressed(answering);
      if(answering)this.modelPicker?.close(false);

      const disabled=Boolean(this.host.busy||this.choosing),inline=resolved().inline,continuing=Boolean(tab.target==='default'&&tab.destination?.responseId);
      const attachable=this.canAttachNote();
      if(!this.choosing&&!attachable&&(tab.text.inlineNote||this.loadingNote)){this.noteToggleRevision++;this.loadingNote=false;if(tab.text.inlineNote){
        // The user did not change the text, so the lock can still be taken back.
        const kept=this.tabs.map(item=>item.kept);this.exitInlineNote(false,false,several?undefined:'Switched to Inline agent. Kept your edited text in the composer.');this.tabs.forEach((item,index)=>{item.kept=kept[index];});
      }}
      if(noteToggle&&noteIcon&&noteLabel){
        noteToggle.disabled=disabled||this.loadingNote||!attachable;
        noteToggle.dataset.inlineNote=String(tab.text.inlineNote);
        const toggleLabel=tab.text.inlineNote?`Send note as attachment (${sourceLabel})`:`Insert ${sourceLabel} contents into composer`;
        noteToggle.setAttribute('aria-label',toggleLabel);noteToggle.title=toggleLabel;
        setIcon(noteIcon,tab.text.inlineNote?'paperclip':'file-text');
        noteLabel.setText(tab.text.inlineNote?'Send note as attachment':sourceLabel);
      }
      const run=this.host.composerActivity?.();
      if(requestKey!==(run?.requestKey??'')){requestKey=run?.requestKey??'';this.disposeRequests?.();requests.empty();this.disposeRequests=this.host.renderInlineRequests?.(requests);}
      const hasRequests=requests.childElementCount>0;
      runStatus.hidden=answering;
      events.hidden=answering;
      activity.hidden=!run||(answering&&!hasRequests);
      runStatus.setText(run?.status??'');const log=run?.lines.join('\n')??'';if(events.textContent!==log){events.setText(log);events.scrollTop=events.scrollHeight;}
      const names=this.tabNames(),summary=this.folded();
      const key=JSON.stringify([several,this.tabs.indexOf(tab),this.locked,this.collapsed,disabled,this.tabs.map((item,index)=>[names[index],this.selectedModel(item)?.driver,item.failure,item.destination?.label,Boolean(this.question(item))])]);
      if(several&&stripKey!==key){stripKey=key;this.drawTabs(strip,names,disabled);}
      projectLabel.setText(this.host.getProjectName(tab.projectKey));project.title=this.host.getTargetDescription(tab.projectKey);
      const place=this.workspaceMode(),shown=place&&WORKSPACES[place];workspace.hidden=summary||!shown;
      if(shown){setIcon(workspaceIcon,shown.icon);workspaceLabel.setText(shown.label);workspace.title=shown.detail;workspace.setAttribute('aria-description',shown.detail);}
      project.hidden=summary;model.hidden=thread.hidden=summary||answering;
      const selection=this.tabSelection();
      modelLabel.setText(selection?composerModelLabel(selection,tab.models):tab.modelError?'Model unavailable':'Loading model…');
      setComposerProviderIcon(providerIcon,this.selectedModel()?.driver);
      model.title=tab.modelError??[modelLabel.textContent,tab.overrides.interactionMode==='plan'?'Plan mode':undefined].filter(Boolean).join(' · ');model.setAttribute('aria-description',model.title);
      if(disabled)this.modelPicker?.close(false);
      project.disabled=workspace.disabled=thread.disabled=disabled||Boolean(run?.running)||Boolean(this.host.getThreadChoiceRestriction?.());model.disabled=disabled||Boolean(run?.running)||!this.host.getModels;
      add.hidden=!this.canAddTab();add.disabled=disabled||this.loadingNote||Boolean(run?.running);
      streaming.disabled=disabled||several||continuing||Boolean(run?.running);streaming.setAttribute('aria-checked',String(inline.enabled));streamingLabel.setText(run?.running||!inline.enabled?'Inline agent':'Editor stream');streaming.setAttribute('aria-description',continuing?'This running response keeps its streaming choices':streamingLabel.textContent??'');
      threadLabel.setText(tab.target==='new'?'New thread':tab.destination?.label??'Previous thread');
      const status=tab.destination?.status;thread.dataset.state=tab.target==='new'?'new':tab.destination?.unavailable?'unavailable':status?.toLowerCase()??'idle';setIcon(threadIcon,status&&['Active','Running'].includes(status)?'loader-circle':'message-circle');
      thread.title=tab.target==='new'?'Send to a new thread':tab.destination?.unavailable?tab.destination.detail??'Thread unavailable':[threadLabel.textContent,status].filter(Boolean).join(' · ');thread.setAttribute('aria-description',status??'');
      const ready=this.tabs.filter(item=>item.text.prompt.trim()&&!(several&&this.question(item))).length;
      send.disabled=disabled||this.loadingNote||!ready||!run?.running&&!several&&tab.target==='default'&&Boolean(tab.destination?.unavailable&&!tab.destination.waiting);
      count.hidden=!several||!ready;count.setText(String(ready));
      const label=run?.running?'Steer run':several&&ready?`Send to ${ready} ${ready===1?'thread':'threads'}`:'Send message';send.setAttribute('aria-label',label);send.title=label;
      if(!answering){
        this.field!.disabled=false;
        this.field!.readOnly=disabled;
      }
      busyDetail.hidden=answering||!this.host.busy;
      const failure=summary?undefined:tab.failure;
      detail.setText(answering?'':(restriction??failure??(!summary&&tab.destination?.unavailable?tab.destination.detail??'Thread unavailable':'')));detail.hidden=!detail.textContent;detail.classList.toggle('is-failure',Boolean(failure));
    };
    this.unwatchBusy?.();this.unwatchBusy=this.host.onBusyChange?.(()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();});
    this.unwatchQuestions?.();this.unwatchQuestions=this.host.onQuestionChange?.(()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();});
    this.unwatchFocus?.();
    const doc=this.modalEl.ownerDocument;
    const trackFocus=(event:Event)=>{
      const target=event.target as (Node&{closest?:(selector:string)=>Element|null})|null;
      if(!target||typeof target.nodeType!=='number')return;
      if(this.modalEl.contains(target)||this.modelPicker?.el.contains(target)){this.hadFocus=true;return;}
      // Keep composer ownership while Obsidian's command palette or another modal is open above it.
      if(typeof target.closest==='function'&&target.closest('.modal-container,.prompt'))return;
      this.hadFocus=false;
    };
    doc.addEventListener('focusin',trackFocus,true);
    this.unwatchFocus=()=>doc.removeEventListener('focusin',trackFocus,true);
    this.refreshAvailability();for(const item of this.tabs)this.loadTab(item);this.initialFocusElement()?.focus({preventScroll:true});
    this.hadFocus=Boolean(doc.activeElement&&this.modalEl.contains(doc.activeElement));
  }
  private closePreservingScroll(){
    const editors=this.app.workspace?.getLeavesOfType('markdown').map(leaf=>(leaf.view as MarkdownView).editor).filter(Boolean)??[];
    const positions=editors.map(editor=>({editor,scroll:editor.getScrollInfo?.()}));
    this.close();
    for(const {editor,scroll} of positions)if(scroll)editor.scrollTo(scroll.left,scroll.top);
  }
  private select(target:Destination,destination?:ChatDestination){
    if(!this.opened||this.choosing||this.host.busy)return;
    this.capture();const {copiedModel,overrides}=this.tab;
    // The copied model is for a new thread. An existing one keeps its own until the user chooses another.
    if(copiedModel&&(!overrides.modelSelection||overrides.modelSelection===copiedModel))overrides.modelSelection=target==='new'?copiedModel:undefined;
    Object.assign(this.tab,{target,destination,chosen:true,name:undefined,recheck:target==='existing',failure:undefined});this.cancelCheck();this.onOpen();
  }
  /** Reads the thread and the models of a tab, also while another tab is open. */
  private loadTab(tab:ComposerTab){
    const read=tab.read={},current=()=>this.opened&&tab.read===read;
    // Its question ended, so the state of the thread is another one.
    if(tab.destination?.waiting&&!this.question(tab)){this.cancelCheck(tab);tab.failure=undefined;tab.recheck=tab.target==='existing';}
    tab.ready=Promise.resolve(tab.destination);
    if(tab.target==='default'&&this.host.getDefaultDestination||tab.recheck&&tab.destination?.threadId&&this.host.getDestination)tab.ready=this.checkDestination(tab).then(destination=>{
      if(current()){
        tab.recheck=false;
        if(tab.projectKey===undefined&&destination.projectKey){tab.projectKey=destination.projectKey;if(tab.check)tab.check.key=destination.projectKey;}
        tab.destination={...destination,preparation:undefined};this.keepThread(tab);this.refreshAvailability?.();
      }
      return destination;
    });
    tab.modelReady=this.loadModels(tab,current);
  }
  private async loadModels(tab:ComposerTab,current:()=>boolean){
    if(!this.host.getModels)return;
    const destination=tab.target==='new'?undefined:await tab.ready;
    if(!current())return;
    const key=JSON.stringify([tab.projectKey,tab.target==='new',destination?.threadId]);
    if(tab.modelLoadKey!==key){
      tab.modelLoadKey=key;tab.modelError=undefined;tab.models=[];tab.defaultSelection=undefined;
      tab.modelTask=this.host.getModels(tab.projectKey,tab.target==='new'?undefined:destination).then(result=>{
        if(!this.opened||tab.modelLoadKey!==key)return;
        tab.models=result.models;tab.defaultSelection=result.selection;
        // Without this answer the thread gets the default of T3, as in a composer without the button.
        void result.workspace?.then(mode=>{
          if(tab.modelLoadKey!==key)return;
          tab.workspace={projectKey:tab.projectKey,mode};if(!mode)tab.overrides.workspace=undefined;
          if(this.opened)this.refreshAvailability?.();
        }).catch(()=>{});
        if(!tab.defaultSelection&&!tab.overrides.modelSelection){tab.modelError='T3 did not return the selected model.';tab.modelLoadKey=undefined;}
      }).catch(error=>{if(this.opened&&tab.modelLoadKey===key){tab.modelError=errorText(error);tab.modelLoadKey=undefined;}});
    }
    await tab.modelTask;if(current())this.refreshAvailability?.();
  }
  private hasComposerFocus():boolean {
    const active=this.modalEl.ownerDocument.activeElement as (Node&{closest?:(selector:string)=>Element|null})|null;
    if(active&&(this.modalEl.contains(active)||this.modelPicker?.el.contains(active)))return true;
    return Boolean(this.hadFocus&&active&&typeof active.closest==='function'&&active.closest('.modal-container,.prompt'));
  }
  get canChooseModel():boolean {
    if(!this.opened||!this.modalEl.isConnected||!this.hasComposerFocus())return false;
    if(this.modelPicker)return true;
    const anchor=this.modelButton;
    return Boolean(anchor&&anchor.isConnected&&!anchor.disabled&&!this.choosing&&!this.host.busy&&this.host.getModels&&!this.questionPanel?.isActive&&!this.question(this.tab));
  }
  toggleModelPicker(){
    if(!this.canChooseModel)return;
    if(this.modelPicker){this.modelPicker.close();return;}
    if(this.folded())this.collapse(false);
    if(this.modelButton)void this.chooseModel(this.modelButton);
  }
  private async chooseModel(anchor:HTMLButtonElement){
    if(this.modelPicker){this.modelPicker.close();return;}
    if(this.choosing||this.host.busy||!this.host.getModels||this.modelOpening===anchor)return;
    const revision=this.revision,tab=this.tab;this.modelOpening=anchor;this.capture();
    try{
      if(tab.modelError&&!tab.models.length){tab.modelLoadKey=undefined;this.loadTab(tab);}
      await tab.modelReady;
      if(!this.opened||revision!==this.revision||!anchor.isConnected||anchor.disabled)return;
      if(!tab.models.length)throw Error(tab.modelError??'No models are available on this T3 machine.');
      this.modelPicker=new ComposerModelPicker(this.app,anchor,tab.models,{modelSelection:this.tabSelection(tab)},async settings=>{
        tab.overrides.modelSelection=settings.modelSelection;tab.chosen=true;tab.failure=undefined;
        this.save();this.refreshAvailability?.();
      },()=>{this.modelPicker=undefined;this.returnCursor();},{defaultSelection:tab.defaultSelection});
      this.modelPicker.open();
    }catch(error){
      this.modelPicker?.close(false);
      new Notice(`T3 Code: ${errorText(error)}`);
    }finally{if(this.modelOpening===anchor)this.modelOpening=undefined;}
  }
  private async pickExisting(){
    if(this.choosing||this.host.busy||this.host.getThreadChoiceRestriction?.()||!this.host.chooseExisting)return;
    const tab=this.tab;this.capture();if(tab.projectKey===undefined&&this.host.steering)tab.projectKey=this.host.getAlternativeProjectKey?.();
    const revision=this.revision;this.picker?.abort();const controller=this.picker=new AbortController();this.choosing=true;this.refreshAvailability?.();
    try{await this.host.chooseExisting(tab.projectKey,destination=>{if(this.opened&&revision===this.revision){this.choosing=false;this.select('existing',destination);}},()=>this.field?.focus(),controller.signal);}
    catch(error){new Notice(`T3 Code: ${errorText(error)}`);}
    finally{this.endChoice();}
  }
  onClose(){
    this.noteToggleRevision++;this.loadingNote=false;this.disposeRequests?.();this.disposeRequests=undefined;this.modelPicker?.close(false);this.modelButton=undefined;this.hadFocus=false;this.unwatchFocus?.();this.unwatchFocus=undefined;this.picker?.abort();this.capture();this.questionPanel?.dispose();this.questionPanel=undefined;this.suggestions?.dispose();this.suggestions=undefined;this.opened=false;this.modalEl.classList.remove('t3-has-question-drawer');this.unwatchBusy?.();this.unwatchBusy=undefined;this.unwatchQuestions?.();this.unwatchQuestions=undefined;for(const tab of this.tabs)this.cancelCheck(tab);if(this.composer.view===this)this.composer.view=undefined;
  }
  /** The open tab sent its text to a composer that stays open. */
  private clearMessage(){
    clearSent(this.composer,new Map([[this.tab,inlineNoteState(this.tab.text).draft]]));
    if(this.questionPanel?.isActive){
      this.questionPanel.setSavedPrompt('');
    }else{
      if(this.field)this.field.value='';
      this.questionPanel?.notifySend();
    }
    this.save();
  }
  /** Keeps the state after a send and shows it in a panel that was opened meanwhile. */
  private settled(){const {view}=this.noteComposer;this.save();if(view!==this)view?.refresh();}
  /** The thread that a tab sends to, read again when it was running before the note text was inserted. */
  private async readDestination(tab:ComposerTab){
    const check=tab.target==='default'?'getDefaultDestination':tab.destination?.threadId?'getDestination':undefined;
    const stale=Boolean(check&&this.host[check]&&(tab.destination?.waiting||tab.destination?.unavailable&&tab.target==='existing'||tab.text.inlineNote&&(tab.destination?.responseId||running(tab.destination))));
    // The models could not be read earlier, for example without a connection.
    if(tab.modelError&&!tab.overrides.modelSelection)this.loadTab(tab);
    await tab.modelReady;
    if(tab.modelError&&!tab.overrides.modelSelection)throw Error(tab.modelError);
    const restriction=this.host.getThreadChoiceRestriction?.();if(tab.target!=='default'&&restriction)throw new RequestDeliveryError(restriction);
    if(tab.target!=='default'&&tab.projectKey===undefined&&this.host.steering){tab.projectKey=this.host.getAlternativeProjectKey?.();if(tab.projectKey===undefined)throw Error('Choose a project before selecting another conversation.');}
    if(stale){this.cancelCheck(tab);tab.ready=this.checkDestination(tab);}
    const destination=tab.target==='new'?undefined:await tab.ready;
    if(stale&&destination)tab.destination=destination;
    return destination;
  }
  private async prepareTab(tab:ComposerTab):Promise<TabSend> {
    const destination=await this.readDestination(tab),{text}=tab;
    if(tab.target!=='new'&&(!destination||destination.unavailable))throw Error(destination?.detail??'Choose an available thread.');
    if(text.inlineNote&&tab.target!=='new'&&(destination?.responseId||running(destination)))throw Error('Steering a running thread cannot send inline note contents. Wait for the run to finish or choose New thread.');
    return {prompt:dispatchPrompt(text),text:inlineNoteState(text).draft,projectKey:tab.projectKey,options:this.resolvedOptions(tab),...(tab.target==='new'?{}:{destination:{...destination!,preparation:undefined}})};
  }
  private repeatsThread(tab:ComposerTab){
    const id=tab.target==='new'?undefined:tab.destination?.threadId;
    return Boolean(id&&tab.text.prompt.trim()&&this.tabs.slice(0,this.tabs.indexOf(tab)).some(other=>other.target!=='new'&&other.text.prompt.trim()&&other.destination?.threadId===id));
  }
  private markTabs(tabs:ComposerTab[],reason:string){
    for(const tab of tabs)tab.failure=reason;
    this.collapsed=false;this.show(tabs.includes(this.tab)?this.tab:tabs[0]);
  }
  /** One message for each tab with a text. The tabs stay and continue their threads. */
  private async sendTabs(){
    const {revision}=this,written=this.tabs.filter(tab=>tab.text.prompt.trim()),waiting=written.filter(tab=>this.question(tab)),tabs=written.filter(tab=>!waiting.includes(tab));
    if(!tabs.length){if(waiting.length){this.collapsed=false;this.show(waiting[0]);}return;}
    this.choosing=true;for(const tab of tabs)tab.failure=undefined;
    this.refreshAvailability?.();
    const finishPreparing=this.host.beginPreparing?.(),results:SendResult<ComposerTab>[]=[],sends=new Map<TabSend,ComposerTab>();
    try{
      const prepared=await Promise.all(tabs.map(async tab=>{try{return {tab,send:await this.prepareTab(tab)};}catch(error){results.push(failedSend(tab,error));return undefined;}}));
      if(!this.opened||revision!==this.revision)return;
      const repeated=tabs.filter(tab=>this.repeatsThread(tab));if(repeated.length){this.markTabs(repeated,SAME_THREAD);return;}
      const names=this.tabNames(),words=new Map(tabs.map(tab=>[tab,inlineNoteState(tab.text).draft]));
      for(const item of prepared)if(item)sends.set({...item.send,...(item.tab.target==='new'&&this.tabs.length>1?{titleSuffix:names[this.tabs.indexOf(item.tab)]}:{})},item.tab);
      this.close();
      for(const {item,error} of results)item.failure=error;
      if(sends.size)await this.host.sendToSeveral!([...sends.keys()],tabs.map(tab=>dispatchPrompt(tab.text)),result=>{
        const item=sends.get(result.item)!,{error,thread,unconfirmed}=result;results.push({...result,item});item.failure=error;if(thread)continueThread(item,thread,item.name);
        // The next message of a composer without tabs continues the thread that the note used last.
        if(thread&&this.tabs.length===1)item.chosen=false;
        // An unconfirmed message can be in its thread already, so its tab must not send it again.
        if(error===undefined||unconfirmed)clearSent(this.composer,new Map([[item,words.get(item)!]]));
        this.settled();
      });
      this.grouped=true;
      const refused=results.filter(result=>result.error!==undefined&&!result.unconfirmed),unconfirmed=results.filter(result=>result.unconfirmed);
      const total=`${written.length} ${written.length===1?'thread':'threads'}`,failed=refused.length+unconfirmed.length+waiting.length;
      new Notice([failed?`Sent to ${written.length-failed} of ${total}.`:`Sent to ${total}.`,...unconfirmed.map(({item,error})=>`${names[this.tabs.indexOf(item)]}: ${error}`)].join('\n'),failed?15000:undefined);
      const open=[...refused.map(result=>result.item),...waiting];if(!open.length)return;
      if(!open.includes(this.tab))this.tab=open[0];
      this.field=undefined;this.collapsed=false;this.choosing=false;this.open();this.save();
    }catch(error){
      new Notice(`T3 Code: ${errorText(error)}`,10000);
      if(!this.opened){this.choosing=false;this.open();}
    }finally{finishPreparing?.();this.endChoice();}
  }
  private async choose(){
    if(this.choosing||this.loadingNote||this.host.busy||!this.opened)return;
    this.capture();const tab=this.tab,{target,text}=tab,steer=this.host.composerActivity?.()?.running;
    // The question waited while the user typed. The text stays for after the answer.
    if(!steer&&target!=='new'&&!this.folded()&&this.question(tab)){this.questionPanel?.notifySend();return;}
    if(!steer&&(this.tabs.length>1||this.grouped&&this.resolvedOptions().inline.enabled))return this.sendTabs();
    if(!text.prompt.trim())return;
    tab.failure=undefined;const revision=this.revision;
    this.choosing=true;this.refreshAvailability?.();
    const resolve=()=>this.resolvedOptions(tab);
    let finishPreview:(()=>void)|undefined;let finishPreparing:(()=>void)|undefined;
    try{
      if(steer){await this.host.sendChat(text.prompt,tab.projectKey,resolve);this.clearMessage();return;}
      finishPreparing=this.host.beginPreparing?.();
      if(target!=='new')finishPreview=this.host.beginSend?.(resolve());
      const destination=await this.readDestination(tab),restriction=this.host.getThreadChoiceRestriction?.();
      if(!this.opened||revision!==this.revision)return;
      if(target==='default'&&destination)tab.destination={...destination,preparation:undefined};
      if(target!=='new'&&(!destination||destination.unavailable))throw Error(destination?.detail??'Choose an available thread.');
      const runningDestination=target!=='new'&&Boolean(destination?.responseId||target==='default'&&running(destination));
      if(text.inlineNote&&(runningDestination||this.host.composerActivity?.()?.running)){
        if(text.insertedNote&&!inlineNoteState(text).intact&&!this.host.composerActivity?.()?.running){
          throw Error(`Steering a running thread cannot send inline note contents. Wait for the run to finish${restriction?'':' or choose New thread'}.`);
        }
        const kept=this.exitInlineNote(false,false,'');
        throw Error(`Steering a running thread cannot send inline note contents. ${kept?'Kept your edited text in the composer.':'Removed the note text from the composer.'} ${restriction?'Wait for the run to finish or send only your message.':'Choose New thread or confirm your message before sending.'}`);
      }
      const keepOpen=!resolve().inline.enabled;
      if(!keepOpen)this.close();
      const prompt=dispatchPrompt(text),sent=inlineNoteState(text).draft;
      if(target==='new')await this.host.sendToNew(prompt,tab.projectKey,resolve);
      else await this.host.sendChat(prompt,tab.projectKey,resolve,{...destination!,preparation:undefined});
      if(keepOpen){
        this.clearMessage();const accepted=this.host.acceptedDestination?.();
        if(accepted){tab.target=this.host.getThreadChoiceRestriction?.()?'default':'existing';tab.projectKey=accepted.projectKey;tab.destination=accepted;tab.ready=Promise.resolve(accepted);}
      }else clearSent(this.composer,new Map([[tab,sent]]));
      // The next message continues the thread that the note used last.
      tab.chosen=false;this.settled();
    }catch(error){
      if(!(error instanceof ProjectCreationCancelled))new Notice(`T3 Code: ${errorText(error)}`,10000);
      if(!this.opened&&!(error instanceof RequestDeliveryError&&(text.inlineNote?error.deliveryUnconfirmed:error.terminal)))this.open();
    }finally{finishPreview?.();finishPreparing?.();this.endChoice();}
  }
}

/** Resolve the same default as the selector, without creating a panel. */
async function sendDefault(host:ChatHost,prompt:string):Promise<void>{
  const send=async()=>{
    const key=host.getDefaultProjectKey?.();
    const finishPreparing=host.beginPreparing?.();
    let finishPreview:(()=>void)|undefined;
    try{
      const options=resolveJobOptions(host.getInlineDefaults?.()??{enabled:false});
      finishPreview=host.getDefaultThread(key)||host.steering?host.beginSend?.(options):undefined;
      const resolve=()=>options;
      if(!host.getDefaultThread(key)&&!host.steering){
        if(host.hasNewContent&&!await host.hasNewContent({label:'New thread',projectKey:key},prompt)){new Notice('Nothing new to send.');return;}
        await host.sendToNew(prompt,key,resolve);return;
      }
      let destination:ChatDestination|undefined;
      if(host.getDefaultDestination){
        destination=await host.getDefaultDestination(key);
        if(destination.unavailable)throw new RequestDeliveryError(destination.detail??'This conversation is unavailable. Hold Control and send again to choose another thread.');
        if(host.hasNewContent&&!await host.hasNewContent(destination,prompt)){new Notice('Nothing new to send.');return;}
      }
      await host.sendChat(prompt,key,resolve,destination);
    }finally{finishPreview?.();finishPreparing?.();}
  };
  try{
    if(host.busy)throw new RequestDeliveryError('Another send is in progress. Wait for it to finish.');
    if(host.runDefaultSend)await host.runDefaultSend(send);else await send();
  }catch(error){
    if(error instanceof ProjectCreationCancelled)return;
    new Notice(`T3 Code: ${errorText(error)}`,10000);
  }
}

/** Both entry points preserve the note captured when the action was activated. */
export async function openChatFlow(host:ChatHost,prompt:string):Promise<void>{
  if(prompt.trim())await sendDefault(host,prompt);
}
export async function openNoteSendFlow(app:App,host:ChatHost,showSelector=false):Promise<void>{
  if(showSelector){new NoteSendDestination(app,host,'').open();return;}
  await sendDefault(host,'');
}
