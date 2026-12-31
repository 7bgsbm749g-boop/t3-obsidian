import {Component,Notice,Platform,setIcon,type App} from 'obsidian';
import type {OutgoingAttachment,OutgoingContext} from '../connection/send-contracts';
import {composerModel,composerModelLabel,type ComposerModel,type ComposerSettings} from './composer-models';
import {ComposerModelPicker} from './composer-model-picker';
import {clockForDocument,type TimerHandle} from '../shared/clock';
import {renderProviderIcon} from './provider-icons';
import {SpeechSetupError} from '../connection/speech';
import {abortableRead} from '../connection/t3-api';
import {errorText} from '../shared/values';
import {returnCursor} from '../shared/message-cursor';
import {ComposerQuestionPanel,type ComposerQuestionOptions} from '../interaction/composer-question-panel';
import type {QuestionController} from '../interaction/question-controller';
import type {QuestionTarget} from '../interaction/questions';
import {noteReferences} from './sidebar-thread-model';
import {VoiceRecorder} from './voice-recorder';
import {VoiceOrb} from './voice-orb';

export type Transcriber=(samples:Float32Array,signal:AbortSignal)=>Promise<string>;
interface ComposerHost {uuid():string;changed(text:string):void;send():Promise<void>;stop():Promise<void>;models(refresh?:boolean):Promise<ComposerModel[]>;configure(settings:ComposerSettings):Promise<void>;files(query:string):Promise<string[]>;app:App;isActive?(target:EventTarget|null):boolean;/** Undefined when the user declines the service. */transcriber?(signal:AbortSignal):Promise<Transcriber|undefined>}
interface SpeechResult {results:ArrayLike<ArrayLike<{transcript:string}>>}
interface Speech {interimResults:boolean;onresult:((event:SpeechResult)=>void)|null;onend:(()=>void)|null;onerror:(()=>void)|null;start():void;abort():void}
/** A `kept` recording has no text yet, and nothing works on it. */
interface VoiceInput {state:'starting'|'recording'|'transcribing'|'kept';controller:AbortController;service?:Promise<Transcriber|undefined>;recorder?:VoiceRecorder}
/** Scripts that write no spaces between words, with their punctuation. */
const SPACELESS='\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}\\u3000-\\u303f\\uff00-\\uffef';
const JOINED_AFTER=new RegExp(`(?:^|[\\s${SPACELESS}]\\p{M}*)$`,'u'),JOINED_BEFORE=new RegExp(`^[${SPACELESS}]`,'u');
/** `text` with the space that it needs behind `draft`. */
const spoken=(draft:string,text:string)=>(JOINED_AFTER.test(draft)||JOINED_BEFORE.test(text)?'':' ')+text;
export class ChatComposer extends Component {
 readonly input:HTMLTextAreaElement;private submit:HTMLButtonElement;private modelButton:HTMLButtonElement;private mic:HTMLButtonElement;private discard:HTMLButtonElement;private attach:HTMLButtonElement;private chips:HTMLElement;private suggestions:HTMLElement;private fileInput:HTMLInputElement;
 private drawerSlot:HTMLElement;private questionFooter:HTMLElement;private questionPanel:ComposerQuestionPanel;
 private picker?:ComposerModelPicker;private opening=false;private modelRequest=0;private catalog:ComposerModel[]=[];private settings:ComposerSettings={};private running=false;private busy=false;private available=false;private recognition?:Speech;private voice?:VoiceInput;private orb?:VoiceOrb;private timer?:TimerHandle;private dead=false;private readers=new Set<FileReader>();private locked=false;private search=0;private references=new Map<string,Record<string,unknown>>();private candidates:string[]=[];private selection=0;private token?:RegExpMatchArray;
 private submitIcon?:string;private submitLabel?:string;private micIcon?:string;private modelButtonKey?:string;
 attachments:OutgoingAttachment[]=[];
 private resizer?:ResizeObserver;
 constructor(readonly el:HTMLElement,private host:ComposerHost,draft:string){
  super();el.classList.add('t3-chat-composer');
  this.drawerSlot=el.createDiv({cls:'t3-composer-drawer-slot'});
  const surface=el.createDiv({cls:'t3-chat-composer-surface'});
  this.chips=surface.createDiv({cls:'t3-composer-attachments'});this.suggestions=surface.createDiv({cls:'t3-composer-suggestions',attr:{role:'listbox','aria-label':'Prompt suggestions'}});this.suggestions.hidden=true;
  this.input=surface.createEl('textarea',{cls:'t3-composer-input',attr:{'aria-label':'Message T3',placeholder:'Ask anything. @ files, $ skills, / commands',rows:'2'}});this.input.value=draft;
  const controls=surface.createDiv({cls:'t3-composer-controls'});this.attach=this.icon(controls,'paperclip','Attach images',()=>this.fileInput.click());
  const spacer=controls.createSpan({cls:'t3-composer-spacer'});spacer.setAttribute('aria-hidden','true');
  this.modelButton=controls.createEl('button',{cls:'clickable-icon t3-composer-model',attr:{type:'button','aria-label':'Choose model and permissions'}});this.modelButton.addEventListener('click',()=>{void this.toggleModelPicker();});
  this.discard=this.icon(controls,'x','Discard recording',()=>{
   if(!this.voice)return;
   // The button hides itself, and the focus would go with it.
   const focused=this.discard.ownerDocument.activeElement===this.discard;this.discardVoice(this.voice);if(focused)(this.mic.disabled||this.mic.hidden?this.input:this.mic).focus();
  });
  this.mic=this.icon(controls,'mic','Voice input',event=>this.speech(event));this.submit=this.icon(controls,'arrow-up','Send message',()=>{this.returnCursor();void (this.running&&!this.hasInput()?this.host.stop():this.host.send()).catch(error=>this.failure(error));});this.submit.classList.add('t3-composer-submit');
  this.questionFooter=controls.createDiv({cls:'t3-question-footer'});
  this.questionPanel=new ComposerQuestionPanel({
   drawerSlot:this.drawerSlot,
   footerSlot:this.questionFooter,
   input:this.input,
   app:this.host.app,
   canStop:()=>this.running,
   stopDisabled:()=>this.busy||!this.available,
   onStop:()=>{void this.host.stop().catch(error=>this.failure(error));},
   isActive:this.host.isActive?target=>this.host.isActive!(target):undefined,
   onStateChange:()=>{this.hideSuggestions();this.resizeInput();this.controls();},
  });
  this.fileInput=surface.createEl('input',{attr:{type:'file',accept:'image/png,image/jpeg,image/gif,image/webp',multiple:'','aria-label':'Choose images'}});this.fileInput.hidden=true;this.fileInput.addEventListener('cancel',()=>this.returnCursor());this.fileInput.addEventListener('change',()=>{this.returnCursor();void this.addFiles(Array.from(this.fileInput.files??[]));this.fileInput.value='';});
  this.input.addEventListener('input',()=>{
   if(this.questionPanel.handleInput()){this.resizeInput();return;}
   this.host.changed(this.input.value);this.resizeInput();this.controls();this.suggest();
  });
  this.input.addEventListener('keydown',event=>{
   if(this.questionPanel.handleInputKeydown(event))return;
   if(event.isComposing)return;
   if(this.candidates.length&&!this.suggestions.hidden){if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();this.selection=(this.selection+(event.key==='ArrowDown'?1:this.candidates.length-1))%this.candidates.length;this.drawSuggestions();return;}if(event.key==='Escape'){this.hideSuggestions();return;}if(event.key==='Enter'){event.preventDefault();this.insertCandidate(this.candidates[this.selection]);return;}}
   if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();if(!this.busy&&this.available&&this.hasInput())void this.host.send().catch(error=>this.failure(error));}
  });
  el.addEventListener('dragover',event=>{if(!this.questionPanel.isActive&&event.dataTransfer?.types.includes('Files'))event.preventDefault();});el.addEventListener('drop',event=>{if(!this.questionPanel.isActive&&event.dataTransfer?.files.length){event.preventDefault();if(!Platform.isMobile)this.input.focus({preventScroll:true});void this.addFiles(Array.from(event.dataTransfer.files));}});
  this.controls();
 }
 get hasPendingQuestion(){return this.questionPanel.isActive;}
 setPendingQuestion(controller?:QuestionController,target?:QuestionTarget,options?:ComposerQuestionOptions){
  if(this.dead)return;
  if(controller&&target)this.closePicker();
  this.questionPanel.setTarget(controller,target,options);
  this.controls();
 }
 rebindDocument(){this.questionPanel.rebindDocument();}
 onload(){
  this.resizeInput();let width=this.el.clientWidth;
  const Observer=this.el.ownerDocument.defaultView?.ResizeObserver;
  if(Observer){this.resizer=new Observer(()=>{const next=this.el.clientWidth;if(next!==width){width=next;this.resizeInput();}});this.resizer.observe(this.el);}
 }
 private resizeInput(){this.input.setCssProps({'--t3-composer-height':'auto'});this.input.setCssProps({'--t3-composer-height':this.input.scrollHeight+'px'});}
 private icon(parent:HTMLElement,icon:string,label:string,action:(event:MouseEvent)=>void){const button=parent.createEl('button',{cls:'clickable-icon t3-chat-icon',attr:{type:'button','aria-label':label,title:label}});setIcon(button,icon);button.addEventListener('click',action);return button;}
 private returnCursor(){if(!this.dead)returnCursor(this.el,this.input);}
 private failure(error:unknown){if(this.dead)return;new Notice(errorText(error),8000);}
 update(available:boolean,running:boolean,busy:boolean,settings:ComposerSettings,locked:boolean){this.locked=locked;this.available=available;this.running=running;this.busy=busy;this.settings={...settings};if(locked||busy)this.hideSuggestions();if(locked||busy||!available)this.closePicker();else this.picker?.update(this.settings);this.controls();}
 async refreshModels(refresh=false){
  const request=++this.modelRequest;
  const models=await this.host.models(refresh);
  if(this.dead||request!==this.modelRequest)return;
  this.catalog=models;this.picker?.updateModels(models);this.controls();
 }
 private closePicker(){this.picker?.close();this.picker=undefined;}
 private openPicker(){
  if(!this.canChooseModel||this.picker)return;
  if(!this.catalog.length)throw Error('No models are available on this machine. Check T3 provider settings.');
  this.picker=new ComposerModelPicker(this.host.app,this.modelButton,this.catalog,this.settings,async value=>{await this.host.configure(value);if(this.dead)return;this.settings=value;this.controls();},()=>{this.picker=undefined;this.returnCursor();});this.picker.open();
 }
 get canChooseModel(){return !this.dead&&!this.locked&&!this.busy&&this.available&&!this.questionPanel.isActive;}
 async toggleModelPicker(){
  if(this.picker){this.closePicker();return;}if(this.opening||!this.canChooseModel)return;
  if(this.catalog.length){
   this.openPicker();
   void this.refreshModels(true).catch(()=>{/* Keep the usable cached catalog if background refresh fails. */});
   return;
  }
  this.opening=true;
  try{await this.refreshModels(true);this.openPicker();}
  catch(error){this.failure(error);}finally{this.opening=false;}
 }
 private speechConstructor(){const owner=this.el.ownerDocument.defaultView as unknown as {SpeechRecognition?:new()=>Speech;webkitSpeechRecognition?:new()=>Speech};return owner?.SpeechRecognition??owner?.webkitSpeechRecognition;}
 private canSpeak(){return !!this.host.transcriber||!!this.speechConstructor();}
 private addSpeech(text:string){
  // A question that opened after the recording started uses the message box now. The words belong to the draft behind it.
  if(this.questionPanel.isActive){const draft=this.questionPanel.prompt,next=draft+spoken(draft,text);this.questionPanel.setSavedPrompt(next);this.host.changed(next);}
  else{this.append(text);this.host.changed(this.input.value);}
  this.resizeInput();this.controls();this.returnCursor();
 }
 /** Puts spoken words behind the text of the message box. A cursor inside the text stays there. */
 private append(text:string){
  const end=this.input.value.length;this.input.setRangeText(spoken(this.input.value,text),end,end,this.input.selectionStart===end?'end':'preserve');
 }
 private speech(event:MouseEvent){
  if(this.host.transcriber){void this.record(event);return;}
  if(this.recognition){this.recognition.abort();this.recognition=undefined;this.controls();return;}
  const Speech=this.speechConstructor();if(!Speech)return;const recognition=this.recognition=new Speech();recognition.interimResults=false;
  recognition.onresult=event=>{const text=Array.from(event.results).map(result=>result[0]?.transcript??'').join(' ');this.append(text);if(!this.questionPanel.handleInput())this.host.changed(this.input.value);this.resizeInput();this.controls();this.returnCursor();};
  recognition.onend=()=>{this.recognition=undefined;this.controls();};recognition.onerror=()=>{this.recognition=undefined;this.controls();this.failure(Error('Voice input is unavailable. Check microphone access on this device.'));};
  try{recognition.start();this.controls();}catch(error){this.recognition=undefined;this.controls();this.failure(error);}
 }
 /** The first click records, the second transcribes on the connected T3 machine. The service is checked,
  * and allowed by the user if needed, while recording: a slow machine must not cost the first words.
  * It is needed only when the recording ends, so a failed check does not stop the recording and is done again then.
  * A click during the transcription stops it. The recording is kept then, and the next click transcribes it. */
 private async record(event:MouseEvent){
  const current=this.voice;
  if(current){
   if(current.state==='recording'||current.state==='kept')await this.transcribe(current);
   // The second click of a double click belongs to the first one.
   else if(current.state==='transcribing'&&!(event.detail>1))this.keep(current,'The transcription was stopped.');
   return;
  }
  const controller=new AbortController(),service=this.host.transcriber!(controller.signal),voice:VoiceInput=this.voice={state:'starting',controller,service};this.controls();
  // The transcription handles what it waits for by itself.
  const checking=()=>voice.service===service&&voice.state!=='transcribing';
  service.then(allowed=>{if(!allowed&&checking())this.keep(voice,'Nothing was sent.');},error=>{
   if(!checking())return;
   if(error instanceof SpeechSetupError)this.discardVoice(voice,error);else voice.service=undefined;
  });
  try{
   const recorder=await VoiceRecorder.start(reason=>this.keep(voice,reason));
   if(this.voice!==voice){recorder.stop();return;}voice.recorder=recorder;voice.state='recording';this.controls();
  }catch(error){this.discardVoice(voice,error);}
 }
 private async transcribe(voice:VoiceInput){
  const {signal}=voice.controller;voice.state='transcribing';this.controls();
  try{
   const samples=await abortableRead(voice.recorder!.finish(),signal);
   const service=await abortableRead(voice.service??=this.host.transcriber!(signal),signal);
   if(!service){this.keep(voice,'Nothing was sent.');return;}
   const text=samples.length?await abortableRead(service(samples,signal),signal):'';
   this.voice=undefined;if(text)this.addSpeech(text);else{this.controls();new Notice('No speech was heard.');}
  }catch(error){if(!signal.aborted)this.keep(voice,errorText(error));}
 }
 /** Ends the work on a recording without the loss of its words: only the user deletes them. */
 private keep(voice:VoiceInput,reason:string){
  if(this.voice!==voice)return;
  if(!voice.recorder){this.discardVoice(voice);return;}
  voice.controller.abort();voice.controller=new AbortController();voice.service=undefined;voice.recorder.stop();voice.state='kept';this.controls();
  this.failure(Error(reason.replace(/[^.!?]$/,'$&.')+' Your recording is kept until you close this chat. Click the round arrow to transcribe it, or the cross to discard it.'));
 }
 private discardVoice(voice:VoiceInput,error?:unknown){
  if(this.voice!==voice)return;
  this.voice=undefined;voice.controller.abort();voice.recorder?.stop();if(this.dead){this.orb?.stop();this.orb=undefined;return;}this.controls();if(error)this.failure(error);
 }
 private controls(){
  const answering=this.questionPanel.isActive;
  this.el.classList.toggle('t3-has-question-drawer',answering);
  this.chips.hidden=answering;
  this.attach.hidden=answering;this.modelButton.hidden=answering;this.mic.hidden=answering&&!this.voice;this.submit.hidden=answering;
  this.drawMic();
  if(answering){this.questionPanel.syncStop();return;}
  this.input.disabled=false;
  this.input.readOnly=this.busy||this.locked;
  const hasInput=this.hasInput();
  this.submit.disabled=this.busy||!this.available||!this.running&&!hasInput;this.attach.disabled=this.busy||this.locked||!this.available;this.modelButton.disabled=this.busy||this.locked||!this.available;
  const nextSubmitIcon=this.running&&!hasInput?'square':'arrow-up';
  if(this.submitIcon!==nextSubmitIcon){this.submitIcon=nextSubmitIcon;setIcon(this.submit,nextSubmitIcon);}
  const nextSubmitLabel=this.running&&!hasInput?'Stop response':this.running?'Steer response':'Send message';
  if(this.submitLabel!==nextSubmitLabel){this.submitLabel=nextSubmitLabel;this.submit.setAttribute('aria-label',nextSubmitLabel);this.submit.title=nextSubmitLabel;}
  const selection=this.settings.modelSelection,provider=this.catalog.find(model=>model.selection.instanceId===selection?.instanceId);
  const providerLabel=provider?.provider??selection?.instanceId??'',modelLabel=composerModelLabel(selection,this.catalog);
  const modelKey=`${provider?.driver??''}\0${providerLabel}\0${modelLabel}`;
  if(this.modelButtonKey!==modelKey){
   this.modelButtonKey=modelKey;
   this.modelButton.empty();
   renderProviderIcon(this.modelButton,provider?.driver,providerLabel);
   this.modelButton.createSpan({text:modelLabel});
  }
 }
 private drawMic(){
  const voice=this.voice,recording=voice?.state==='recording',kept=voice?.state==='kept';this.discard.hidden=!voice;
  // A disabled button would lose the focus of the keyboard while the microphone starts.
  this.mic.disabled=!voice&&(this.busy||this.locked||!this.available||!this.canSpeak());this.mic.setAttribute('aria-disabled',String(voice?.state==='starting'));
  const micTitle=recording?'Stop recording':kept?'Transcribe the recording':voice?.state==='transcribing'?'Transcribing… Click to stop':this.canSpeak()?'Voice input':'Voice input is not available on this device';
  if(this.mic.title!==micTitle){this.mic.title=micTitle;this.mic.setAttribute('aria-label',micTitle);}
  if(voice?.recorder&&!kept){this.micIcon=undefined;this.orb??=new VoiceOrb(this.mic,()=>voice.recorder!.level());this.orb.busy=voice.state==='transcribing';return;}
  this.orb?.stop();this.orb=undefined;
  const nextMicIcon=kept?'rotate-cw':this.recognition?'mic-off':'mic';
  if(this.micIcon!==nextMicIcon){this.micIcon=nextMicIcon;setIcon(this.mic,nextMicIcon);}
 }
 /** False while a send holds the text, and while a question uses the message box. */
 get canInsert(){return this.input.isConnected&&!this.busy&&!this.locked&&!this.questionPanel.isActive;}
 /** Voice input or an image still being read has no draft text yet. */
 get hasUnsentInput(){return !!this.voice||!!this.recognition||this.readers.size>0;}
 /** Keeps the references to a file that has another path now. */
 moveReference(from:string,to:string){
  for(const record of this.references.values())if(record.kind==='mention'&&record.path===from){record.path=to;record.label=to.slice(-200);}
  for(const at of noteReferences(this.input.value,from).reverse())this.input.setRangeText('@'+to,at,at+from.length+1,'preserve');
  this.host.changed(this.input.value);this.resizeInput();
 }
 private hasInput(){return !!this.input.value.trim()||this.attachments.length>0;}
 async addFiles(files:File[]){
  try{
   if(this.busy||this.locked||this.dead||this.questionPanel.isActive)return;if(this.attachments.length+files.length>4)throw Error('Attach up to four images.');
   if(files.some(file=>!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)))throw Error('Choose PNG, JPEG, GIF, or WebP images.');
   if([...this.attachments.map(file=>file.sizeBytes??0),...files.map(file=>file.size)].reduce((a,b)=>a+b,0)>10*1024*1024)throw Error('Keep attached images below 10 MiB in total.');
   const prepared:OutgoingAttachment[]=[];for(const file of files){const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();this.readers.add(reader);reader.onloadend=()=>this.readers.delete(reader);reader.onabort=()=>reject(Error('Image loading cancelled.'));reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(Error('Cannot decode this image.'));reader.onerror=()=>reject(Error('Cannot read this image.'));reader.readAsDataURL(file);});prepared.push({id:this.host.uuid(),name:file.name,mimeType:file.type,sizeBytes:file.size,dataUrl,type:'image'});}
   if(this.dead)return;this.attachments.push(...prepared);this.host.changed(this.input.value);this.drawAttachments();this.controls();
  }catch(error){this.failure(error);}
 }
 private drawAttachments(){this.chips.empty();for(const item of this.attachments){const chip=this.chips.createSpan({cls:'t3-composer-attachment',text:item.name});if(item.dataUrl)chip.createEl('img',{cls:'t3-composer-thumbnail',attr:{src:item.dataUrl,alt:item.name??'Attached image'}});this.icon(chip,'x','Remove '+item.name,()=>{if(this.busy||this.locked)return;this.attachments=this.attachments.filter(value=>value.id!==item.id);this.host.changed(this.input.value);this.drawAttachments();this.controls();this.returnCursor();});}}
 options(){const draft=this.questionPanel.isActive?this.questionPanel.prompt:this.input.value,records=[...this.references.values()].filter(record=>draft.includes(record.kind==='mention'?'@'+String(record.path):'$'+String(record.name))||draft.includes('/'+String(record.name)));for(const item of this.attachments)records.push({version:1,contextId:item.id,label:(item.name??'Image').slice(0,200),kind:'image',attachmentId:item.id,name:item.name,mimeType:item.mimeType,sizeBytes:item.sizeBytes});return {...this.settings,attachments:this.attachments.map(item=>({...item})),...(records.length?{context:{version:1,records}}:{})};}
 restoreContext(context?:OutgoingContext){for(const record of context?.records??[])if((record.kind==='mention'||record.kind==='skill')&&typeof record.contextId==='string')this.references.set(record.contextId,{...record});}
 restoreAttachments(attachments:OutgoingAttachment[]){this.attachments=attachments.map(item=>({...item}));this.drawAttachments();this.controls();}
 clear(draft=''){
  if(this.questionPanel.isActive){
   this.questionPanel.setSavedPrompt(draft);
  }else{
   this.input.value=draft;
  }
  this.attachments=[];this.references.clear();this.host.changed(draft);
  if(!this.questionPanel.isActive)this.resizeInput();
  this.drawAttachments();this.hideSuggestions();this.controls();
  if(!this.questionPanel.isActive)this.questionPanel.notifySend();
 }
 private hideSuggestions(){this.search++;this.suggestions.hidden=true;this.candidates=[];}
 private suggest(){
  if(this.questionPanel.isActive){this.hideSuggestions();return;}
  const token=this.input.value.slice(0,this.input.selectionStart??this.input.value.length).match(/(?:^|\s)([@$/])([^\s]*)$/);this.token=token??undefined;if(!token){this.hideSuggestions();return;}
  const clock=clockForDocument(this.el.ownerDocument);clock.clearTimeout(this.timer);const search=++this.search;
  this.timer=clock.setTimeout(()=>{void (async()=>{
   if(token[1]!=='@'&&!this.catalog.length)await this.refreshModels();let values:string[];const query=token[2].toLowerCase(),model=composerModel(this.catalog,this.settings.modelSelection);
   if(token[1]==='@')values=await this.host.files(query);else if(token[1]==='$')values=model?.skills.map(skill=>skill.name)??[];else values=[...(model?.commands.map(command=>command.name)??[]),...(model?.skills.map(skill=>skill.name)??[])];
   if(search!==this.search)return;this.candidates=[...new Set(values.filter(value=>value.toLowerCase().includes(query)))].slice(0,8);this.selection=0;this.drawSuggestions();
  })().catch(error=>{this.hideSuggestions();this.failure(error);});},180);
 }
 private drawSuggestions(){this.suggestions.empty();this.suggestions.hidden=!this.candidates.length;for(const [index,text] of this.candidates.entries()){const button=this.suggestions.createEl('button',{cls:'suggestion-item',text:(this.token?.[1]??'')+text,attr:{type:'button',role:'option','aria-selected':String(index===this.selection)}});button.addEventListener('mousedown',event=>{event.preventDefault();this.insertCandidate(text);});}}
 private insertCandidate(text:string){const token=this.token;if(!token||this.busy||this.locked)return;if(token[1]==='@'||token[1]==='$'){const id=this.host.uuid();if(this.references.size<100)this.references.set(id,{version:1,contextId:id,label:text.slice(0,200),kind:token[1]==='@'?'mention':'skill',...(token[1]==='@'?{path:text}:{name:text})});}const end=this.input.selectionStart??this.input.value.length,start=end-token[2].length;this.input.setRangeText(text+' ',start,end,'end');this.host.changed(this.input.value);this.resizeInput();this.hideSuggestions();this.input.focus();this.controls();}
 onunload(){this.dead=true;this.questionPanel.dispose();this.closePicker();this.resizer?.disconnect();for(const reader of this.readers)reader.abort();this.readers.clear();this.recognition?.abort();if(this.voice)this.discardVoice(this.voice);clockForDocument(this.el.ownerDocument).clearTimeout(this.timer);this.search++;}
}
