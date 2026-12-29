import type {ModelSelection} from './model-defaults';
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
  /** The user chose the project, thread or model. Any other single tab opens with the usual thread. */
  chosen?:boolean;
  /** The model name of a tab that started its thread itself. Other threads have their title. */
  name?:string;
  failure?:string;
  /** The model that a new tab took from the tab it copies. */
  copiedModel?:ModelSelection;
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
  /** The panel that shows this composer. */
  view?:{refresh():void};
}

export const emptyText=(prompt=''):ComposerText=>({prompt,inlineNote:false,insertedNote:null});
export const createTab=(value:Pick<ComposerTab,'target'|'text'>&Partial<ComposerTab>):ComposerTab=>({overrides:{},models:[],ready:Promise.resolve(undefined),modelReady:Promise.resolve(),...value});
export function noteComposer(text=''):NoteComposer {
  const tab=createTab({target:'default',text:emptyText(text)});return {tabs:[tab],tab,locked:true};
}
/** One tab with the text of the open one, for a composer that can use only one thread. */
export function oneTab(composer:NoteComposer):NoteComposer {
  if(composer.tabs.length===1)return composer;
  const tab=createTab({target:'default',text:composer.tab.text});return {tabs:[tab],tab,locked:true};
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
/** Takes the text out of tabs that sent it. Tabs that did not send it keep it. */
export function clearSent(composer:NoteComposer,sent:Map<ComposerTab,string>):void {
  const cleared=new Map<ComposerText,ComposerText>();
  // The text can be new when another panel changed it during the send.
  const done=(tab:ComposerTab)=>sent.has(tab)&&sent.get(tab)===tab.text.prompt;
  for(const [tab,text] of composer.tabs.filter(done).map(tab=>[tab,tab.text] as const)){
    if(!cleared.has(text))cleared.set(text,composer.tabs.every(item=>item.text!==text||done(item))?text:emptyText());
  }
  for(const tab of composer.tabs){const next=done(tab)?cleared.get(tab.text):undefined;if(next){tab.text=next;tab.kept=undefined;}}
  for(const text of cleared.values())Object.assign(text,emptyText(),{context:undefined});
  // Without a text that waits, a closed lock joins all tabs again.
  if(composer.locked&&composer.tabs.every(tab=>!tab.text.prompt))for(const tab of composer.tabs)tab.text=composer.tab.text;
}

interface StoredTab {text:string;target:Destination;projectKey?:string;thread?:{threadId:string;projectKey?:string;label:string};name?:string;chosen?:boolean;modelSelection?:ModelSelection;interactionMode?:'default'|'plan'}
interface StoredComposer {tabs:StoredTab[];open:number;locked:boolean}
const isText=(value:unknown):value is string=>typeof value==='string';

/** Nothing is stored for a note whose composer is as a new one. */
export function storedComposer(composer:NoteComposer):StoredComposer|undefined {
  const tabs=composer.tabs.map((tab):StoredTab=>{
    const {threadId,projectKey,label}=tab.target==='existing'?tab.destination??{label:''}:{label:''},{modelSelection,interactionMode}=tab.overrides;
    return {text:inlineNoteState(tab.text).draft,target:tab.target,...(tab.projectKey!==undefined?{projectKey:tab.projectKey}:{}),...(threadId?{thread:{threadId,projectKey,label}}:{}),
      ...(tab.name!==undefined?{name:tab.name}:{}),...(tab.chosen?{chosen:true}:{}),...(modelSelection?{modelSelection}:{}),...(interactionMode?{interactionMode}:{})};
  });
  if(tabs.length===1&&!tabs[0].text&&!tabs[0].chosen)return;
  return {tabs,open:composer.tabs.indexOf(composer.tab),locked:composer.locked};
}
function restoreTab(value:unknown):ComposerTab|undefined {
  if(!isRecord(value)||!isText(value.text))return;
  const thread=isRecord(value.thread)&&isText(value.thread.threadId)?value.thread:undefined;
  // A tab for an existing thread cannot open without the thread.
  const target=value.target==='existing'&&thread?'existing':value.target==='new'?'new':'default',selection=isRecord(value.modelSelection)&&isText(value.modelSelection.model)&&isText(value.modelSelection.instanceId)?value.modelSelection as unknown as ModelSelection:undefined;
  return createTab({target,text:emptyText(value.text),...(isText(value.projectKey)?{projectKey:value.projectKey}:{}),...(isText(value.name)?{name:value.name}:{}),...(value.chosen===true?{chosen:true}:{}),
    ...(target==='existing'?{destination:{threadId:thread!.threadId as string,...(isText(thread!.projectKey)?{projectKey:thread!.projectKey}:{}),label:isText(thread!.label)?thread!.label:'T3 thread'}}:{}),
    overrides:{...(selection?{modelSelection:selection}:{}),...(value.interactionMode==='plan'||value.interactionMode==='default'?{interactionMode:value.interactionMode}:{})}});
}
export function restoredComposer(value:unknown):NoteComposer {
  const tabs=isRecord(value)&&Array.isArray(value.tabs)?value.tabs.map(restoreTab).filter(tab=>tab!==undefined):[];
  if(!isRecord(value)||!tabs.length)return noteComposer();
  const locked=value.locked!==false||tabs.length===1;
  // A closed lock joins the tabs that have the same text. After a partly refused send, some have none.
  if(locked)for(const tab of tabs)tab.text=tabs.find(item=>item.text.prompt===tab.text.prompt)!.text;
  return {tabs,tab:tabs[typeof value.open==='number'?value.open:0]??tabs[0],locked};
}

/** The message of a composer whose result came after the composer let it go. */
export interface LateSend {text:string;threadId:string;newThread:boolean;modelSelection?:ModelSelection}
const STORE='send-to-t3-code-composer-v1:';
/** One composer for each note, saved on this device. */
export class NoteComposers {
  private live=new Map<string,NoteComposer>();
  constructor(private storage:{load(key:string):unknown;save(key:string,value:unknown):void}){}
  get(path:string):NoteComposer {
    let composer=this.live.get(path);
    if(!composer)this.live.set(path,composer=restoredComposer(this.storage.load(STORE+path)));
    return composer;
  }
  save(path:string){const composer=this.live.get(path);if(composer)this.storage.save(STORE+path,storedComposer(composer)??null);}
  move(before:string,after:string){
    const composer=this.live.get(before),stored=this.storage.load(STORE+before);
    if(composer){this.live.delete(before);this.live.set(after,composer);}
    if(stored){this.storage.save(STORE+after,stored);this.storage.save(STORE+before,null);}
  }
  delete(path:string){this.live.delete(path);if(this.storage.load(STORE+path))this.storage.save(STORE+path,null);}
  /** T3 has the message, but Obsidian ended before the text left its tab. */
  delivered(path:string,send:LateSend,thread:ChatDestination){
    const composer=this.get(path),tab=composer.tabs.find(tab=>inlineNoteState(tab.text).draft===send.text&&(send.newThread?tab.target==='new'||!tab.chosen:tab.destination?.threadId===send.threadId||tab.target==='default'));
    if(!tab)return;
    if(composer.tabs.length>1)continueThread(tab,thread,tab.name);else tab.chosen=false;
    clearSent(composer,new Map([[tab,tab.text.prompt]]));this.changed(path,composer);
  }
  /** T3 does not have the message: its text goes back, but never over a newer one. */
  undelivered(path:string,send:LateSend){
    const composer=this.get(path),tab=composer.tabs.find(tab=>tab.target==='existing'&&tab.destination?.threadId===send.threadId)??(composer.tabs.length===1?composer.tab:undefined);
    if(!tab)return;
    if(send.newThread&&tab.target==='existing')Object.assign(tab,{target:'new',destination:undefined,modelLoadKey:undefined,overrides:{...tab.overrides,modelSelection:send.modelSelection}});
    if(!tab.text.prompt){
      const text=composer.tabs.find(item=>item.text.prompt===send.text)?.text;tab.text=composer.locked&&text?text:emptyText(send.text);
    }
    this.changed(path,composer);
  }
  private changed(path:string,composer:NoteComposer){composer.view?.refresh();this.save(path);}
}
