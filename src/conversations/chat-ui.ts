import type {ComposerActivity} from './inline-agent-edit';
import type {ThreadSummary} from './thread-target';
import {resolveJobOptions,type JobOverrides,type ResolvedJobOptions,type InlineDefaults} from './job-options';
import {App, FuzzySuggestModal, Menu, Notice, setIcon, type MarkdownView} from 'obsidian';
import {composerModel,composerModelLabel,type ComposerModel} from './composer-models';
import {ComposerModelPicker} from './composer-model-picker';
import {ComposerSuggestions} from './composer-suggestions';
import {setComposerProviderIcon} from './composer-provider';
import type {ModelSelection} from './model-defaults';
import {NoteTabPanel} from '../notes/note-tab-panel';
import {RequestDeliveryError} from '../app/bridge';
import {ProjectCreationCancelled} from '../projects/project-create-ui';
import {abortableRead,cancelledRequest} from '../connection/t3-api';
import {errorText} from '../shared/values';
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
  detail?:string;
  status?:string;
}
export interface ChatHost {
  acceptedDestination?():ChatDestination|undefined;
  renderInlineRequests?(element:HTMLElement):(()=>void)|undefined;
  pendingQuestion?(threadId?:string):PendingComposerQuestion|undefined;
  onQuestionChange?(listener:()=>void):()=>void;
  composerActivity?():ComposerActivity|undefined;
  draftChanged?(text:string):void;
  getNoteContent?():Promise<string>;
  contextLabel?:string;
  chooseProject?(key:string):Promise<string>;
  chooseExisting?(projectKey:string|undefined,choose:(destination:ChatDestination)=>void,back:()=>void,signal?:AbortSignal):Promise<void>;
  searchFiles?(query:string,projectKey?:string,destination?:ChatDestination):Promise<string[]>;
  getModels?(projectKey?:string,destination?:ChatDestination):Promise<{models:ComposerModel[];selection?:ModelSelection}>;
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
  getDefaultThread(projectKey?:string):string|undefined;
  getDefaultDestination?(projectKey?:string,signal?:AbortSignal):Promise<ChatDestination>;
  hasNewContent?(destination:ChatDestination,prompt:string):Promise<boolean>;
  /** Captured routing metadata, not an active-turn authorization. */
  getAlternativeProjectKey?():string|undefined;
  sendChat(prompt:string,projectKey?:string,resolve?:()=>ResolvedJobOptions,destination?:ChatDestination):Promise<void>;
  sendToNew(prompt:string,projectKey?:string,resolve?:()=>ResolvedJobOptions):Promise<void>;
  /** False when the note can use only one thread. */
  canSendToSeveral?():boolean;
  chooseSeveral?(projectKey:string|undefined,selected:ChatDestination[],choose:(destinations:ChatDestination[])=>void,back:()=>void):void;
  /** Resolves with the destinations that did not get the prompt and can get it again. */
  sendToSeveral?(prompt:string,destinations:ChatDestination[],resolve:()=>ResolvedJobOptions):Promise<ChatDestination[]>;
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

type Destination='default'|'new'|'existing'|'several';
const running=(destination?:ChatDestination)=>['Active','Running'].includes(destination?.status??'');

export function normalizeInlineNote(noteContent:string):string {
  return noteContent.replace(/\r\n?/g,'\n').replace(/\n+$/,'');
}

export function composeInlineNote(noteContent:string,userDraft:string):{insertedNote:string;value:string} {
  const insertedNote=normalizeInlineNote(noteContent);
  const draft=userDraft.replace(/\r\n?/g,'\n');
  return {insertedNote,value:insertedNote?`${insertedNote}\n\n${draft}`:draft};
}

export function splitInlineNote(insertedNote:string,value:string):{intact:boolean;draft:string} {
  const normalized=value.replace(/\r\n?/g,'\n');
  if(!insertedNote)return {intact:false,draft:normalized};
  if(normalized===insertedNote)return {intact:true,draft:''};
  if(normalized.startsWith(`${insertedNote}\n`))return {intact:true,draft:normalized.slice(insertedNote.length).replace(/^\n+/,'').replace(/\n+$/,'')};
  return {intact:false,draft:inlineNoteDispatchPrompt(normalized)};
}

export function inlineNoteDispatchPrompt(prompt:string):string {
  return prompt.trimStart().startsWith('/')?`Note contents:\n\n${prompt}`:prompt;
}

/** One draft and one submit action for notes, selections, questions and steering. */
export class SendComposer extends NoteTabPanel {
  ready:Promise<ChatDestination|undefined>=Promise.resolve(undefined);
  private revision=0;
  private opened=false;
  private choosing=false;
  private inlineNote=false;
  private insertedNote:string|null=null;
  private loadingNote=false;
  private noteToggleRevision=0;
  private disposeRequests?:()=>void;
  private unwatchBusy?:()=>void;
  private unwatchQuestions?:()=>void;
  private questionPanel?:ComposerQuestionPanel;
  private refreshAvailability?:()=>void;
  private overrides:JobOverrides={};
  private field?:HTMLTextAreaElement;
  private projectKey?:string;
  private target:Destination='new';
  private destination?:ChatDestination;
  private several:ChatDestination[]=[];
  private check?:{key?:string;controller:AbortController;work:Promise<ChatDestination>};
  private models:ComposerModel[]=[];
  private modelPicker?:ComposerModelPicker;
  private modelOpening?:HTMLButtonElement;
  private picker?:AbortController;
  private suggestions?:ComposerSuggestions;
  private defaultSelection?:ModelSelection;
  private modelLoadKey?:string;
  private modelError?:string;
  private modelTask?:Promise<void>;
  modelReady:Promise<void>=Promise.resolve();
  constructor(app:App,private host:ChatHost,private prompt=''){
    super(app,host.getNotePath());
    this.projectKey=host.getDefaultProjectKey?.();
    if(host.steering||host.getThreadChoiceRestriction?.()||host.getDefaultThread(this.projectKey))this.target='default';
  }
  protected override initialFocusElement():HTMLElement|null {
    if(this.field&&!this.field.disabled&&!this.field.hidden)return this.field;
    const option=this.contentEl.querySelector<HTMLElement>('.t3-question-option:not(:disabled)');
    if(option)return option;
    return super.initialFocusElement();
  }
  private selectedThreadId():string|undefined {
    if(this.target==='new')return undefined;
    if(this.destination)return this.destination.unavailable?undefined:this.destination.threadId;
    return this.target==='default'?this.host.getDefaultThread(this.projectKey):undefined;
  }
  private cancelCheck(){this.check?.controller.abort(cancelledRequest('Conversation check cancelled.'));this.check=undefined;}
  private checkDestination(){
    const key=this.projectKey;
    if(this.check&&this.check.key===key)return this.check.work;
    this.cancelCheck();const controller=new AbortController();
    const work=abortableRead(Promise.resolve().then(()=>{if(controller.signal.aborted)throw controller.signal.reason;return this.host.getDefaultDestination!(key,controller.signal);}),controller.signal)
      .catch((error):ChatDestination=>({label:'Thread unavailable',unavailable:true,detail:error instanceof Error?error.message:'Cannot check this conversation. Choose another thread.'}));
    this.check={key,controller,work};return work;
  }
  private button(parent:HTMLElement,label:string,icon:string,run:()=>void,cls=''){
    const button=parent.createEl('button',{cls:`clickable-icon t3-send-control ${cls}`,attr:{type:'button','aria-label':label,title:label}});setIcon(button,icon);button.addEventListener('click',run);return button;
  }
  private selectedModel(){return composerModel(this.models,this.overrides.modelSelection??this.defaultSelection);}
  private canAttachNote():boolean {
    if(!this.host.getNoteContent)return false;
    if(this.target==='several')return !this.several.some(running);
    const inline=resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},this.overrides).inline;
    if(!inline.enabled||this.host.composerActivity?.()?.running)return false;
    if(this.inlineNote&&this.insertedNote&&!this.inlineNoteState().intact)return true;
    if(this.target==='default'&&this.destination?.responseId)return false;
    if(this.host.steering&&this.target==='default'&&!this.destination)return false;
    if(this.target!=='new'&&this.destination?.status&&['Active','Running'].includes(this.destination.status))return false;
    return true;
  }
  private inlineNoteState():{intact:boolean;draft:string} {
    if(!this.inlineNote||!this.insertedNote)return {intact:false,draft:this.prompt.replace(/\r\n?/g,'\n')};
    return splitInlineNote(this.insertedNote,this.prompt);
  }
  private resolvedOptions(){
    const state=this.inlineNoteState();
    // Each thread keeps its own model and mode, and each reply needs its own block.
    if(this.target==='several')return resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:true},{inline:{enabled:true},...(this.inlineNote?{inlineNote:true,inlineUserPrompt:state.intact||!this.insertedNote?state.draft:undefined}:{})});
    const command=!this.inlineNote?this.prompt.trimStart().match(/^\/(\S+)/)?.[1]?.toLowerCase():undefined;
    const inlineUserPrompt=this.inlineNote&&(state.intact||!this.insertedNote)?state.draft:undefined;
    return resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},{...this.overrides,...(this.inlineNote?{inlineNote:true,inlineUserPrompt}:{}),modelSelection:this.overrides.modelSelection??this.defaultSelection,...(command&&this.selectedModel()?.commands.some(item=>item.name.replace(/^\//,'').toLowerCase()===command)?{providerCommand:command}:{})});
  }
  private userDraft():string {
    return this.inlineNote?this.inlineNoteState().draft:this.prompt;
  }
  private capture(){
    if(this.questionPanel?.isActive){this.questionPanel.flushDrafts();return;}
    if(this.field){
      this.prompt=this.field.value;
      if(this.suggestions)this.overrides.context=this.suggestions.context();
      this.host.draftChanged?.(this.userDraft());
    }
  }
  private exitInlineNote(focus=true,refresh=true,notice='Switched to note attachment. Kept your edited text in the composer.'):boolean {
    if(!this.inlineNote)return false;
    if(this.field)this.prompt=this.field.value;
    const {intact,draft}=this.inlineNoteState();
    const keptEdited=Boolean(this.insertedNote&&!intact&&draft.trim());
    this.inlineNote=false;this.insertedNote=null;this.prompt=draft;
    if(this.field){
      this.field.value=draft;
      if(this.suggestions)this.overrides.context=this.suggestions.context();
      if(focus){this.field.focus();this.field.setSelectionRange?.(draft.length,draft.length);}
    }
    this.host.draftChanged?.(draft);
    if(keptEdited&&notice)new Notice(notice);
    if(refresh)this.refreshAvailability?.();
    return keptEdited;
  }
  private async toggleInlineNote(){
    if(!this.opened||this.choosing||this.host.busy||this.loadingNote||this.questionPanel?.isActive||!this.canAttachNote())return;
    if(this.inlineNote){this.exitInlineNote();return;}
    if(!this.host.getNoteContent)return;
    this.capture();
    const revision=this.revision,toggle=++this.noteToggleRevision;
    this.loadingNote=true;this.refreshAvailability?.();
    try{
      const content=await this.host.getNoteContent();
      if(!this.opened||revision!==this.revision||toggle!==this.noteToggleRevision||this.choosing||this.host.busy||!this.canAttachNote())return;
      const latestUser=this.field?this.field.value:this.prompt;
      const composed=composeInlineNote(content,latestUser);
      this.inlineNote=true;this.insertedNote=composed.insertedNote;this.prompt=composed.value;
      if(this.field){
        this.field.value=composed.value;
        if(this.suggestions)this.overrides.context=this.suggestions.context();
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
  private setProject(key?:string){
    this.projectKey=key;
    this.overrides.modelSelection=undefined;this.overrides.interactionMode=undefined;this.overrides.context=undefined;
    this.models=[];this.defaultSelection=undefined;this.modelLoadKey=undefined;
  }
  private async changeProject(key:string){
    if(!this.opened||this.choosing||this.host.busy)return;
    this.capture();this.choosing=true;this.refreshAvailability?.();
    try{
      const selected=this.host.chooseProject?await this.host.chooseProject(key):key;
      if(!this.opened)return;
      this.capture();this.suggestions?.dispose();this.suggestions=undefined;
      this.target='new';this.destination=undefined;this.setProject(selected);this.cancelCheck();
    }catch(error){if(!(error instanceof ProjectCreationCancelled))new Notice(errorText(error));}
    finally{this.choosing=false;if(this.opened)this.onOpen();}
  }
  onOpen(){
    this.modelPicker?.close(false);
    this.capture();this.questionPanel?.dispose();this.questionPanel=undefined;this.suggestions?.dispose();this.suggestions=undefined;this.opened=true;const revision=++this.revision;
    this.titleEl.setText('Send composer');this.titleEl.hidden=true;this.modalEl.classList.add('t3-send-panel');this.modalEl.classList.remove('t3-has-question-drawer');this.contentEl.empty();
    this.titleEl.id||=`t3-send-title-${crypto.randomUUID()}`;this.modalEl.setAttribute('aria-labelledby',this.titleEl.id);this.modalEl.removeAttribute('aria-label');
    const drawerSlot=this.contentEl.createDiv({cls:'t3-composer-drawer-slot'});
    const composer=this.contentEl.createDiv({cls:'t3-send-composer'});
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
    project.createSpan({text:this.host.getProjectName(this.projectKey)});setIcon(project.createSpan(),'chevron-down');project.title=this.host.getTargetDescription(this.projectKey);
    const promptName=composer.createSpan({text:'Ask about this note or selection',attr:{id:`t3-send-prompt-${crypto.randomUUID()}`,hidden:''}});
    this.field=composer.createEl('textarea',{cls:'t3-send-input',attr:{'aria-labelledby':promptName.id,placeholder:'Ask anything. @ files, $ skills, / commands',rows:'2'}});this.field.value=this.prompt;
    this.suggestions=new ComposerSuggestions(this.field,composer,{action:name=>{if(name==='model')void this.chooseModel(model);else{this.overrides.interactionMode=name==='plan'?'plan':'default';this.refreshAvailability?.();new Notice(name==='plan'?'Plan mode enabled':'Normal mode enabled');}},model:async()=>{await this.modelReady;return this.selectedModel();},files:query=>this.host.searchFiles?.(query,this.projectKey,this.target==='new'?undefined:this.destination)??Promise.resolve([]),changed:()=>{this.overrides.context=this.suggestions?.context();this.capture();this.refreshAvailability?.();}},this.overrides.context);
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
    const resolved=()=>this.target==='several'?this.resolvedOptions():resolveJobOptions(this.host.getInlineDefaults?.()??{enabled:false},this.overrides);
    const streaming=this.button(options,'Composer mode','text-cursor-input',()=>{this.overrides.inline={...this.overrides.inline,enabled:!resolved().inline.enabled};this.refreshAvailability?.();},'t3-send-streaming');streaming.setAttribute('role','switch');const streamingLabel=streaming.createSpan();
    const streamingName=options.createSpan({text:'Composer mode',attr:{id:`t3-send-streaming-${crypto.randomUUID()}`,hidden:''}});streaming.setAttribute('aria-labelledby',streamingName.id);streaming.removeAttribute('aria-label');streaming.removeAttribute('title');
    const actions=controls.createDiv({cls:'t3-send-actions'});
    const model=this.button(actions,'Choose model','bot',()=>{void this.chooseModel(model);},'t3-send-model');
    model.empty();const providerIcon=model.createSpan({cls:'t3-send-provider'}),modelLabel=model.createSpan();setIcon(model.createSpan(),'chevron-down');
    const thread=this.button(actions,'Choose thread','message-circle',()=>{
      const menu=new Menu();
      menu.addItem(item=>item.setTitle('New thread').setIcon('plus').setChecked(this.target==='new').onClick(()=>this.select('new')));
      if(this.host.getDefaultThread(this.projectKey)||this.host.steering)menu.addItem(item=>item.setTitle('Previous thread').setIcon('history').setChecked(this.target==='default').onClick(()=>this.select('default')));
      menu.addItem(item=>item.setTitle('Existing thread…').setIcon('messages-square').onClick(()=>{void this.pickExisting();}));
      if(this.host.chooseSeveral&&this.host.canSendToSeveral?.()!==false)menu.addItem(item=>item.setTitle('Several threads…').setIcon('list-checks').setChecked(this.target==='several').onClick(()=>this.pickSeveral()));
      const rect=thread.getBoundingClientRect();menu.showAtPosition({x:rect.left,y:rect.bottom});
    },'t3-send-thread');
    thread.empty();const threadIcon=thread.createSpan({cls:'t3-send-thread-icon'});setIcon(threadIcon,'message-circle');const threadLabel=thread.createSpan();setIcon(thread.createSpan(),'chevron-down');
    const send=this.button(actions,'Send message','arrow-up',()=>{void this.choose();},'t3-send-submit');
    const questionFooter=controls.createDiv({cls:'t3-question-footer'});
    const detail=composer.createDiv({cls:'t3-send-detail',attr:{role:'status','aria-live':'polite'}});
    const busyDetail=composer.createDiv({cls:'t3-send-detail',text:'Another send is in progress. This composer will become available when it finishes.',attr:{role:'status'}});
    this.questionPanel=new ComposerQuestionPanel({
      drawerSlot,
      footerSlot:questionFooter,
      input:this.field,
      app:this.app,
      isActive:()=>this.opened&&this.modalEl.isConnected,
      onStateChange:()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();},
      onFinished:()=>{
        if(!this.opened||revision!==this.revision)return;
        this.refreshAvailability?.();
      },
    });
    const restriction=this.host.getThreadChoiceRestriction?.();
    this.ready=Promise.resolve(this.destination);
    if(this.target==='default'&&this.host.getDefaultDestination){
      this.ready=this.checkDestination().then(destination=>{
        if(this.opened&&revision===this.revision){
          if(this.projectKey===undefined&&destination.projectKey){this.projectKey=destination.projectKey;if(this.check)this.check.key=destination.projectKey;project.querySelector('span')!.setText(this.host.getProjectName(this.projectKey));project.title=this.host.getTargetDescription(this.projectKey);}
          this.destination={...destination,preparation:undefined};this.refreshAvailability?.();
        }
        return destination;
      });
    }
    this.refreshAvailability=()=>{
      const pending=this.host.pendingQuestion?.(this.selectedThreadId());
      if(pending){
        const onFinished=pending.closeOnFinish?()=>{if(this.opened&&revision===this.revision)this.closePreservingScroll();}:undefined;
        this.questionPanel?.setTarget(pending.controller,pending.target,{notePath:pending.notePath,autoRefresh:true,explicit:pending.explicit,onFinished});
      }else{
        this.questionPanel?.setTarget();
      }
      if(!this.opened||revision!==this.revision)return;
      const answering=Boolean(this.questionPanel?.isActive);
      this.modalEl.classList.toggle('t3-has-question-drawer',answering);
      closeComposer.hidden=!answering;
      context.hidden=answering;
      options.hidden=answering;
      actions.hidden=answering;
      const several=this.target==='several';
      this.suggestions?.setSuppressed(answering||several);
      if(answering)this.modelPicker?.close(false);

      const disabled=Boolean(this.host.busy||this.choosing),inline=resolved().inline,continuing=Boolean(this.target==='default'&&this.destination?.responseId);
      const attachable=this.canAttachNote();
      if(!this.choosing&&!attachable&&(this.inlineNote||this.loadingNote)){this.noteToggleRevision++;this.loadingNote=false;if(this.inlineNote)this.exitInlineNote(false,false,several?undefined:'Switched to Inline agent. Kept your edited text in the composer.');}
      if(noteToggle&&noteIcon&&noteLabel){
        noteToggle.disabled=disabled||this.loadingNote||!attachable;
        noteToggle.dataset.inlineNote=String(this.inlineNote);
        const toggleLabel=this.inlineNote?`Send note as attachment (${sourceLabel})`:`Insert ${sourceLabel} contents into composer`;
        noteToggle.setAttribute('aria-label',toggleLabel);noteToggle.title=toggleLabel;
        setIcon(noteIcon,this.inlineNote?'paperclip':'file-text');
        noteLabel.setText(this.inlineNote?'Send note as attachment':sourceLabel);
      }
      const run=this.host.composerActivity?.();
      if(requestKey!==(run?.requestKey??'')){requestKey=run?.requestKey??'';this.disposeRequests?.();requests.empty();this.disposeRequests=this.host.renderInlineRequests?.(requests);}
      const hasRequests=requests.childElementCount>0;
      runStatus.hidden=answering;
      events.hidden=answering;
      activity.hidden=!run||(answering&&!hasRequests);
      runStatus.setText(run?.status??'');const log=run?.lines.join('\n')??'';if(events.textContent!==log){events.setText(log);events.scrollTop=events.scrollHeight;}
      const selection=this.overrides.modelSelection??this.defaultSelection;
      modelLabel.setText(several?'Model of each thread':selection?composerModelLabel(selection,this.models):this.modelError?'Model unavailable':'Loading model…');
      setComposerProviderIcon(providerIcon,several?undefined:this.selectedModel()?.driver);
      model.title=several?'Each thread keeps its own model':this.modelError??[modelLabel.textContent,this.overrides.interactionMode==='plan'?'Plan mode':undefined].filter(Boolean).join(' · ');model.setAttribute('aria-description',model.title);
      if(disabled)this.modelPicker?.close(false);
      project.disabled=thread.disabled=disabled||Boolean(run?.running)||Boolean(this.host.getThreadChoiceRestriction?.());model.disabled=disabled||several||Boolean(run?.running)||!this.host.getModels;
      project.hidden=several;
      streaming.disabled=disabled||several||continuing||Boolean(run?.running);streaming.setAttribute('aria-checked',String(inline.enabled));streamingLabel.setText(run?.running||!inline.enabled?'Inline agent':'Editor stream');streaming.setAttribute('aria-description',continuing?'This running response keeps its streaming choices':streamingLabel.textContent??'');
      threadLabel.setText(several?`${this.several.length} threads`:this.target==='new'?'New thread':this.destination?.label??'Previous thread');
      const status=this.destination?.status;thread.dataset.state=several?'several':this.target==='new'?'new':this.destination?.unavailable?'unavailable':status?.toLowerCase()??'idle';setIcon(threadIcon,several?'list-checks':status&&['Active','Running'].includes(status)?'loader-circle':'message-circle');
      const names=this.several.map(destination=>destination.label).join(' · ');
      thread.title=several?names:this.target==='new'?'Send to a new thread':this.destination?.unavailable?this.destination.detail??'Thread unavailable':[threadLabel.textContent,status].filter(Boolean).join(' · ');thread.setAttribute('aria-description',status??'');
      send.disabled=disabled||this.loadingNote||!this.prompt.trim()||!run?.running&&this.target!=='new'&&Boolean(this.destination?.unavailable);
      const label=run?.running?'Steer run':'Send message';send.setAttribute('aria-label',label);send.title=label;
      if(!answering){
        this.field!.disabled=false;
        this.field!.readOnly=disabled;
      }
      busyDetail.hidden=answering||!this.host.busy;
      detail.setText(answering?'':(restriction??(several?`Sends to ${names}`:this.destination?.unavailable?this.destination.detail??'Thread unavailable':'')));detail.hidden=!detail.textContent;
    };
    this.unwatchBusy?.();this.unwatchBusy=this.host.onBusyChange?.(()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();});
    this.unwatchQuestions?.();this.unwatchQuestions=this.host.onQuestionChange?.(()=>{if(this.opened&&revision===this.revision)this.refreshAvailability?.();});
    this.refreshAvailability();this.modelReady=this.loadModels(revision);this.initialFocusElement()?.focus({preventScroll:true});
  }
  private closePreservingScroll(){
    const editors=this.app.workspace?.getLeavesOfType('markdown').map(leaf=>(leaf.view as MarkdownView).editor).filter(Boolean)??[];
    const positions=editors.map(editor=>({editor,scroll:editor.getScrollInfo?.()}));
    this.close();
    for(const {editor,scroll} of positions)if(scroll)editor.scrollTo(scroll.left,scroll.top);
  }
  private select(target:Destination,destination?:ChatDestination){
    if(!this.opened||this.choosing||this.host.busy)return;
    this.capture();this.target=target;this.destination=destination;this.cancelCheck();this.onOpen();
  }
  private pickSeveral(){
    if(!this.opened||this.choosing||this.host.busy||!this.host.chooseSeveral)return;
    this.capture();if(this.projectKey===undefined&&this.host.steering)this.projectKey=this.host.getAlternativeProjectKey?.();
    const revision=this.revision,selected=this.target==='several'?this.several:this.target!=='new'&&this.destination?.threadId&&!this.destination.unavailable?[{...this.destination,preparation:undefined,responseId:undefined}]:[];
    this.host.chooseSeveral(this.projectKey,selected,destinations=>{
      if(!this.opened||revision!==this.revision||this.choosing||this.host.busy)return;
      this.capture();this.setThreads(destinations);this.onOpen();
    },()=>this.field?.focus());
  }
  private setThreads(destinations:ChatDestination[]){
    this.cancelCheck();
    if(destinations.length>1){this.target='several';this.several=destinations;this.destination=undefined;return;}
    const [only]=destinations;
    if(only.projectKey!==this.projectKey)this.setProject(only.projectKey);
    this.target=only.threadId?'existing':'new';this.destination=only.threadId?only:undefined;
  }
  private async sendToThreads(){
    const destinations=this.several,options=this.resolvedOptions();
    const prompt=this.inlineNote?inlineNoteDispatchPrompt(this.prompt):this.prompt;
    this.choosing=true;this.refreshAvailability?.();
    const finishPreparing=this.host.beginPreparing?.();
    try{
      this.close();
      const failed=await this.host.sendToSeveral!(prompt,destinations,()=>structuredClone(options));
      if(failed.length){this.setThreads(failed);this.choosing=false;this.open();}
    }catch(error){
      new Notice(`T3 Code: ${errorText(error)}`,10000);
      if(!this.opened){this.choosing=false;this.open();}
    }finally{finishPreparing?.();this.choosing=false;this.refreshAvailability?.();}
  }
  private async loadModels(revision:number){
    if(!this.host.getModels||this.target==='several')return;
    const destination=this.target==='default'?await this.ready:this.destination;
    if(!this.opened||revision!==this.revision)return;
    const key=JSON.stringify([this.projectKey,this.target,destination?.threadId]);
    if(this.modelLoadKey!==key){
      this.modelLoadKey=key;this.modelError=undefined;this.models=[];this.defaultSelection=undefined;
      this.modelTask=this.host.getModels(this.projectKey,this.target==='new'?undefined:destination).then(result=>{
        if(!this.opened||this.modelLoadKey!==key)return;
        this.models=result.models;this.defaultSelection=result.selection;
        if(!this.defaultSelection&&!this.overrides.modelSelection)this.modelError='T3 did not return the selected model.';
      }).catch(error=>{if(this.opened&&this.modelLoadKey===key){this.modelError=errorText(error);this.modelLoadKey=undefined;}});
    }
    await this.modelTask;if(this.opened&&revision===this.revision)this.refreshAvailability?.();
  }
  private async chooseModel(anchor:HTMLButtonElement){
    if(this.modelPicker){this.modelPicker.close();return;}
    if(this.choosing||this.host.busy||!this.host.getModels||this.modelOpening===anchor)return;
    const revision=this.revision;this.modelOpening=anchor;this.capture();
    try{
      if(this.modelError&&!this.models.length){this.modelLoadKey=undefined;this.modelReady=this.loadModels(revision);}
      await this.modelReady;
      if(!this.opened||revision!==this.revision||!anchor.isConnected||anchor.disabled)return;
      if(!this.models.length)throw Error(this.modelError??'No models are available on this T3 machine.');
      this.modelPicker=new ComposerModelPicker(anchor,this.models,{modelSelection:this.overrides.modelSelection??this.defaultSelection},async settings=>{
        this.overrides.modelSelection=settings.modelSelection;
        this.refreshAvailability?.();
      },()=>{this.modelPicker=undefined;},{defaultSelection:this.defaultSelection});
      this.modelPicker.open();
    }catch(error){
      this.modelPicker?.close(false);
      new Notice(`T3 Code: ${errorText(error)}`);
    }finally{if(this.modelOpening===anchor)this.modelOpening=undefined;}
  }
  private async pickExisting(){
    if(this.choosing||this.host.busy||this.host.getThreadChoiceRestriction?.()||!this.host.chooseExisting)return;
    this.capture();if(this.projectKey===undefined&&this.host.steering)this.projectKey=this.host.getAlternativeProjectKey?.();
    const revision=this.revision;this.picker?.abort();const controller=this.picker=new AbortController();this.choosing=true;this.refreshAvailability?.();
    try{await this.host.chooseExisting(this.projectKey,destination=>{if(this.opened&&revision===this.revision){this.choosing=false;this.select('existing',destination);}},()=>this.field?.focus(),controller.signal);}
    catch(error){new Notice(`T3 Code: ${errorText(error)}`);}
    finally{this.choosing=false;this.refreshAvailability?.();}
  }
  onClose(){this.noteToggleRevision++;this.loadingNote=false;this.disposeRequests?.();this.disposeRequests=undefined;this.modelPicker?.close(false);this.picker?.abort();this.capture();this.questionPanel?.dispose();this.questionPanel=undefined;this.suggestions?.dispose();this.suggestions=undefined;this.opened=false;this.modalEl.classList.remove('t3-has-question-drawer');this.unwatchBusy?.();this.unwatchBusy=undefined;this.unwatchQuestions?.();this.unwatchQuestions=undefined;this.cancelCheck();}
  private clearMessage(){
    this.prompt='';this.inlineNote=false;this.insertedNote=null;
    if(this.questionPanel?.isActive){
      this.questionPanel.setSavedPrompt('');
    }else{
      if(this.field)this.field.value='';
      this.questionPanel?.notifySend();
    }
    this.host.draftChanged?.('');
  }
  private async choose(){
    if(this.choosing||this.loadingNote||this.host.busy||!this.opened)return;
    this.capture();if(!this.prompt.trim())return;
    const steer=this.host.composerActivity?.()?.running;
    if(this.target==='several'&&!steer)return this.sendToThreads();
    const target=this.target,revision=this.revision;
    const staleRunning=this.inlineNote&&target==='default'&&Boolean(this.host.getDefaultDestination&&(this.destination?.responseId||this.destination?.status&&['Active','Running'].includes(this.destination.status)));
    this.choosing=true;this.refreshAvailability?.();
    const resolve=()=>this.resolvedOptions();
    let finishPreview:(()=>void)|undefined;let finishPreparing:(()=>void)|undefined;
    try{
      if(steer){await this.host.sendChat(this.prompt,this.projectKey,resolve);this.clearMessage();return;}
      finishPreparing=this.host.beginPreparing?.();
      if(target!=='new')finishPreview=this.host.beginSend?.(resolve());
      await this.modelReady;
      if(this.modelError&&!this.overrides.modelSelection)throw Error(this.modelError);
      const restriction=this.host.getThreadChoiceRestriction?.();if(target!=='default'&&restriction)throw new RequestDeliveryError(restriction);
      if(target!=='default'&&this.projectKey===undefined&&this.host.steering){this.projectKey=this.host.getAlternativeProjectKey?.();if(this.projectKey===undefined)throw Error('Choose a project before selecting another conversation.');}
      if(staleRunning){this.cancelCheck();this.ready=this.checkDestination();}
      const destination=target==='default'?await this.ready:this.destination;
      if(!this.opened||revision!==this.revision)return;
      if(target==='default'&&destination)this.destination={...destination,preparation:undefined};
      if(target!=='new'&&(!destination||destination.unavailable))throw Error(destination?.detail??'Choose an available thread.');
      const runningDestination=target!=='new'&&Boolean(destination?.responseId||target==='default'&&destination?.status&&['Active','Running'].includes(destination.status));
      if(this.inlineNote&&(runningDestination||this.host.composerActivity?.()?.running)){
        if(this.insertedNote&&!this.inlineNoteState().intact&&!this.host.composerActivity?.()?.running){
          throw Error(`Steering a running thread cannot send inline note contents. Wait for the run to finish${restriction?'':' or choose New thread'}.`);
        }
        const kept=this.exitInlineNote(false,false,'');
        throw Error(`Steering a running thread cannot send inline note contents. ${kept?'Kept your edited text in the composer.':'Removed the note text from the composer.'} ${restriction?'Wait for the run to finish or send only your message.':'Choose New thread or confirm your message before sending.'}`);
      }
      const keepOpen=!resolve().inline.enabled;
      if(!keepOpen)this.close();
      const prompt=this.inlineNote?inlineNoteDispatchPrompt(this.prompt):this.prompt;
      if(target==='new')await this.host.sendToNew(prompt,this.projectKey,resolve);
      else await this.host.sendChat(prompt,this.projectKey,resolve,{...destination!,preparation:undefined});
      if(keepOpen){
        this.clearMessage();const accepted=this.host.acceptedDestination?.();
        if(accepted){this.target=this.host.getThreadChoiceRestriction?.()?'default':'existing';this.projectKey=accepted.projectKey;this.destination=accepted;this.ready=Promise.resolve(accepted);}
      }
    }catch(error){
      if(!(error instanceof ProjectCreationCancelled))new Notice(`T3 Code: ${errorText(error)}`,10000);
      if(!this.opened&&!(error instanceof RequestDeliveryError&&(this.inlineNote?error.deliveryUnconfirmed:error.terminal)))this.open();
    }finally{finishPreview?.();finishPreparing?.();this.choosing=false;this.refreshAvailability?.();}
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
