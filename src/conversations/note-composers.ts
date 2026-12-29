import type {ModelSelection,WorkspaceMode} from './model-defaults';
import type {ChatDestination} from './chat-ui';
import type {ComposerModel} from './composer-models';
import type {JobOverrides} from './job-options';
import type {OutgoingContext} from '../connection/send-contracts';
import {isRecord} from '../shared/values';

export type Destination='default'|'new'|'existing';
export interface ComposerText {prompt:string;inlineNote:boolean;insertedNote:string|null;context?:OutgoingContext}
/** What the project, model and thread buttons change: one place that gets the message. */
export interface ComposerTab {
  projectKey?:string;target:Destination;destination?:ChatDestination;overrides:JobOverrides;
  /** Tabs with the same object have the same text. */
  text:ComposerText;
  /** The text of this tab from before the lock, until the shared text changes. */
  kept?:ComposerText;
  /** The user chose the project, thread, workspace or model. Any other single tab opens with the usual thread. */
  chosen?:boolean;
  /** The model name of a tab that started its thread itself. Other threads have their title. */
  name?:string;
  failure?:string;
  /** The model that a new tab took from the tab it copies. */
  copiedModel?:ModelSelection;
  /** Where T3 starts a new thread of this project without a choice. No mode: the project has only its folder. */
  workspace?:{projectKey?:string;mode?:WorkspaceMode};
  /** The thread can have another title or state since this composer was open. */
  recheck?:boolean;
  models:ComposerModel[];defaultSelection?:ModelSelection;modelLoadKey?:string;modelError?:string;modelTask?:Promise<void>;
  check?:{key?:string;threadId?:string;controller:AbortController;work:Promise<ChatDestination>};
  ready:Promise<ChatDestination|undefined>;modelReady:Promise<void>;
  /** The newest read of the thread and the models. An older one must not change the tab. */
  read?:object;
}
/** The composer of one note. It stays when its panel closes. */
export interface NoteComposer {
  tabs:ComposerTab[];tab:ComposerTab;locked:boolean;
  /** Where each file or skill was chosen. Other projects and providers do not have it. */
  references:Map<unknown,{projectKey?:string;provider?:string}>;
  /** The panel that shows this composer. */
  view?:{refresh():void};
  /** The composer of the note and its tab with the same text, when this one shows only one thread. */
  source?:{composer:NoteComposer;tab:ComposerTab};
}

export const emptyText=(prompt=''):ComposerText=>({prompt,inlineNote:false,insertedNote:null});
export const createTab=(value:Pick<ComposerTab,'target'|'text'>&Partial<ComposerTab>):ComposerTab=>({overrides:{},models:[],ready:Promise.resolve(undefined),modelReady:Promise.resolve(),...value});
export function noteComposer(text=''):NoteComposer {
  const tab=createTab({target:'default',text:emptyText(text)});return {tabs:[tab],tab,locked:true,references:new Map()};
}
/** One tab with the text of the open one, for a composer that can use only one thread.
 * `usual` also leaves out a thread that was chosen for one tab. */
export function oneTab(composer:NoteComposer,usual=false):NoteComposer {
  if(composer.tabs.length===1&&!(usual&&composer.tab.chosen))return composer;
  const tab=createTab({target:'default',text:composer.tab.text});return {tabs:[tab],tab,locked:true,references:composer.references,source:{composer,tab:composer.tab}};
}
/** With other tabs, a tab stays with the usual thread that it shows. The note can use another one last. */
export function keptThread(composer:NoteComposer,{target,destination}:ComposerTab):ChatDestination|undefined {
  return composer.tabs.length>1&&target==='default'&&destination?.threadId&&(!destination.unavailable||destination.waiting)?{...destination,responseId:undefined}:undefined;
}

/** The user's words, without a note that was inserted above them. */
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
export function inlineNoteState(text:ComposerText):{intact:boolean;draft:string} {
  if(!text.inlineNote||!text.insertedNote)return {intact:false,draft:text.prompt.replace(/\r\n?/g,'\n')};
  return splitInlineNote(text.insertedNote,text.prompt);
}

/** The text was sent. The tab continues the thread that it started. */
export function continueThread(tab:ComposerTab,thread:ChatDestination,name?:string):void {
  const {inline,modelSelection=tab.defaultSelection}=tab.overrides;
  if(tab.target==='new')tab.name=name;
  // The thread has the model and mode of this message now.
  Object.assign(tab,{defaultSelection:modelSelection,target:'existing',destination:{...thread,preparation:undefined},projectKey:thread.projectKey??tab.projectKey,chosen:true,copiedModel:undefined,modelLoadKey:undefined,overrides:inline?{inline}:{}});
}
/** With a closed lock, the tabs without a text get the next one together. An empty shown tab keeps its text object. */
export function joinEmpty(composer:NoteComposer):void {
  const {composer:note,tab:shown}=composer.source??{composer,tab:composer.tab};
  if(!note.locked)return;
  const empty=note.tabs.filter(tab=>!tab.text.prompt),{text}=empty.includes(shown)?shown:empty[0]??shown;
  for(const tab of empty)tab.text=text;
}
/** A shared text that changed replaces the earlier texts of its tabs. */
export function dropKept(composer:NoteComposer,text:ComposerText):void {
  for(const tab of (composer.source?.composer??composer).tabs)if(tab.text===text)tab.kept=undefined;
}
/** Takes the text out of tabs that sent it, given as the words of the user. Tabs that did not send it keep it. */
export function clearSent(composer:NoteComposer,sent:Map<ComposerTab,string>):void {
  const {source}=composer,cleared=new Map<ComposerText,ComposerText>();
  // Another panel can have opened or closed the lock during the send.
  if(source)composer.tab.text=source.tab.text;
  // The text can be new when another panel changed it during the send.
  const done=(tab:ComposerTab)=>sent.has(tab)&&sent.get(tab)===inlineNoteState(tab.text).draft;
  for(const text of new Set(composer.tabs.filter(done).map(tab=>tab.text)))cleared.set(text,composer.tabs.every(item=>item.text!==text||done(item))?text:emptyText());
  for(const tab of composer.tabs){const next=done(tab)?cleared.get(tab.text):undefined;if(next)tab.text=next;}
  for(const text of cleared.values()){
    Object.assign(text,emptyText(),{context:undefined});
    // One thread did not send the other texts behind the lock.
    if(composer.tabs.length===1)for(const tab of (source?.composer??composer).tabs){if(tab.kept&&inlineNoteState(tab.kept).draft===sent.get(composer.tab))tab.kept=undefined;}
    else dropKept(composer,text);
  }
  joinEmpty(composer);
}

interface StoredTab {text:string;kept?:string;target:Destination;projectKey?:string;thread?:{threadId:string;projectKey?:string;label:string};name?:string;chosen?:boolean;modelSelection?:ModelSelection;interactionMode?:'default'|'plan';workspace?:WorkspaceMode}
interface StoredComposer {tabs:StoredTab[];open:number;locked:boolean}
const isText=(value:unknown):value is string=>typeof value==='string';
const sameModel=(left:ModelSelection|undefined,right:ModelSelection)=>left?.instanceId===right.instanceId&&left.model===right.model;

/** Nothing is stored for a note whose composer is as a new one. */
export function storedComposer(composer:NoteComposer):StoredComposer|undefined {
  const tabs=composer.tabs.map((tab):StoredTab=>{
    const thread=tab.target==='existing'?tab.destination:keptThread(composer,tab),{threadId,projectKey,label}=thread??{label:''},{modelSelection,interactionMode,workspace}=tab.overrides;
    return {text:inlineNoteState(tab.text).draft,...(tab.kept?{kept:inlineNoteState(tab.kept).draft}:{}),target:thread?'existing':tab.target,...(tab.projectKey!==undefined?{projectKey:tab.projectKey}:{}),...(threadId?{thread:{threadId,projectKey,label}}:{}),
      ...(tab.name!==undefined?{name:tab.name}:{}),...(tab.chosen?{chosen:true}:{}),...(modelSelection?{modelSelection}:{}),...(interactionMode?{interactionMode}:{}),...(workspace?{workspace}:{})};
  });
  if(tabs.length===1&&!(tabs[0].text||tabs[0].kept||tabs[0].chosen))return;
  return {tabs,open:composer.tabs.indexOf(composer.tab),locked:composer.locked};
}
function restoreTab(value:unknown):ComposerTab|undefined {
  if(!isRecord(value)||!isText(value.text))return;
  const thread=isRecord(value.thread)&&isText(value.thread.threadId)?value.thread:undefined;
  // A tab for an existing thread cannot open without the thread.
  const target=value.target==='existing'&&thread?'existing':value.target==='new'?'new':'default',selection=isRecord(value.modelSelection)&&isText(value.modelSelection.model)&&isText(value.modelSelection.instanceId)?value.modelSelection as unknown as ModelSelection:undefined;
  return createTab({target,text:emptyText(value.text),...(isText(value.kept)?{kept:emptyText(value.kept)}:{}),...(isText(value.projectKey)?{projectKey:value.projectKey}:{}),...(isText(value.name)?{name:value.name}:{}),...(value.chosen===true?{chosen:true}:{}),
    ...(target==='existing'?{destination:{threadId:thread!.threadId as string,...(isText(thread!.projectKey)?{projectKey:thread!.projectKey}:{}),label:isText(thread!.label)?thread!.label:'T3 thread'}}:{}),
    overrides:{...(selection?{modelSelection:selection}:{}),...(value.interactionMode==='plan'||value.interactionMode==='default'?{interactionMode:value.interactionMode}:{}),...(value.workspace==='local'||value.workspace==='worktree'?{workspace:value.workspace}:{})}});
}
export function restoredComposer(value:unknown):NoteComposer {
  const tabs=isRecord(value)&&Array.isArray(value.tabs)?value.tabs.map(restoreTab).filter(tab=>tab!==undefined):[];
  if(!isRecord(value)||!tabs.length)return noteComposer();
  const locked=value.locked!==false||tabs.length===1;
  // A closed lock joins the tabs that have the same text. After a partly refused send, some have none.
  if(locked)for(const tab of tabs)tab.text=tabs.find(item=>item.text.prompt===tab.text.prompt)!.text;
  return {tabs,tab:tabs[typeof value.open==='number'?value.open:0]??tabs[0],locked,references:new Map()};
}

/** The message of a composer whose result came after the composer let it go. */
export interface LateSend {text:string;threadId:string;projectKey?:string;newThread:boolean;modelSelection?:ModelSelection;workspace?:WorkspaceMode}
/** What Obsidian Sync keeps when it gives a note another path: it deletes the note and writes a new one. */
export interface FileMark {mtime:number;size:number}
const markKey=({mtime,size}:FileMark)=>`${Math.ceil(mtime)}:${size}`;
const STORE='send-to-t3-code-composer-v1:';
/** One composer for each note, saved on this device. */
export class NoteComposers {
  private live=new Map<string,NoteComposer>();
  private removed=new Map<string,{path:string;composer:NoteComposer}>();
  constructor(private storage:{load(key:string):unknown;save(key:string,value:unknown):void}){}
  get(path:string):NoteComposer {
    let composer=this.live.get(path);
    if(!composer)this.live.set(path,composer=restoredComposer(this.storage.load(STORE+path)));
    return composer;
  }
  save(path:string){const composer=this.live.get(path);if(composer)this.storage.save(STORE+path,storedComposer(composer)??null);}
  move(before:string,after:string){
    // The event of a renamed folder comes first. Its notes still have their old path then and get their own event.
    if(before===after)return;
    const composer=this.live.get(before),stored=this.storage.load(STORE+before);
    if(composer){this.live.delete(before);this.live.set(after,composer);}
    if(stored){this.storage.save(STORE+after,stored);this.storage.save(STORE+before,null);}
  }
  delete(path:string,mark?:FileMark){
    if(mark&&(this.live.has(path)||this.storage.load(STORE+path)))this.removed.set(markKey(mark),{path,composer:this.get(path)});
    this.live.delete(path);if(this.storage.load(STORE+path))this.storage.save(STORE+path,null);
  }
  /** A note that was deleted a moment ago can come back at another path. Returns the path that it had. */
  created(path:string,mark:FileMark):string|undefined {
    const key=markKey(mark),before=this.removed.get(key);if(!before||this.live.has(path)||this.storage.load(STORE+path))return;
    this.removed.delete(key);this.live.set(path,before.composer);this.save(path);return before.path;
  }
  /** T3 has the message, but Obsidian ended before the text left its tab. */
  delivered(path:string,send:LateSend,thread:ChatDestination){
    const composer=this.get(path),single=composer.tabs.length===1,tabs=composer.tabs.filter(tab=>inlineNoteState(tab.text).draft===send.text&&(send.newThread?tab.target==='new'||single&&!tab.chosen:tab.destination?.threadId===send.threadId||tab.target==='default'));
    // The tab of the thread comes first. Several tabs can start a thread with the same text, each with its own project, model and workspace.
    const likeness=(tab:ComposerTab)=>{
      const selection=tab.overrides.modelSelection??tab.defaultSelection,model=send.modelSelection&&sameModel(selection,send.modelSelection);
      return (tab.destination?.threadId===send.threadId?16:0)+(tab.projectKey===send.projectKey?8:0)+(model?4+(JSON.stringify(selection?.options)===JSON.stringify(send.modelSelection!.options)?2:0):0)+Number(tab.overrides.workspace===send.workspace);
    };
    const [tab]=tabs.sort((left,right)=>likeness(right)-likeness(left));
    if(!tab)return;
    if(composer.tabs.length>1)continueThread(tab,thread,tab.name);else tab.chosen=false;
    clearSent(composer,new Map([[tab,send.text]]));this.changed(path,composer);
  }
  /** T3 does not have the message: its text goes back, but never over a newer one. */
  undelivered(path:string,send:LateSend){
    const composer=this.get(path),{threadId,projectKey}=send;
    let tab=composer.tabs.find(tab=>tab.target==='existing'&&tab.destination?.threadId===threadId)??(composer.tabs.length===1?composer.tab:undefined);
    if(!tab&&composer.tabs.some(tab=>inlineNoteState(tab.text).draft===send.text))return;
    // The tab of the message was closed, so its text gets a tab again.
    if(!tab)composer.tabs.push(tab=createTab({target:'existing',text:emptyText(),overrides:{inline:{enabled:true}}}));
    const own=tab.destination?.threadId===threadId;
    // The text goes back with its thread and model. T3 did not make the thread of a refused first message.
    if(!tab.text.prompt||own&&send.newThread)Object.assign(tab,{chosen:true,projectKey:own?tab.projectKey:projectKey,modelLoadKey:undefined,overrides:{...tab.overrides,modelSelection:send.modelSelection,workspace:send.workspace},
      ...(send.newThread?{target:'new',destination:undefined}:{target:'existing',destination:own?tab.destination:{threadId,projectKey,label:'T3 thread'},recheck:true})});
    if(!tab.text.prompt){
      const text=composer.tabs.find(item=>item.text.prompt===send.text)?.text;tab.text=composer.locked&&text?text:emptyText(send.text);
    }
    // The next composer shows the message, unless it has a text of its own.
    if(!composer.tab.text.prompt)composer.tab=tab;
    this.changed(path,composer);
  }
  private changed(path:string,composer:NoteComposer){composer.view?.refresh();this.save(path);}
}
