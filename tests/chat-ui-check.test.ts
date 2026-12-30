import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const compiled=build({stdin:{contents:"export * from './src/conversations/chat-ui'; export * from './src/conversations/note-composers'; export {ProjectCreationCancelled} from './src/projects/project-create-ui'; export {RequestDeliveryError} from './src/app/bridge';",resolveDir:process.cwd(),sourcefile:'chat-ui-fixture.ts'},bundle:true,platform:'node',format:'cjs',write:false});
interface FixtureOptions {automatic?:boolean;remembered?:boolean;steering?:boolean;busy?:boolean;restriction?:string;noteContent?:string|(()=>Promise<string>);drafts?:string[];composer?:unknown;gone?:Record<string,string>;contextLabel?:string;/** The workspace default of each project; nothing for a folder without Git. */workspaces?:Record<string,string|undefined>;beforeResult?:(index:number)=>unknown}
async function fixture({automatic=false,remembered=false,steering=false,busy=false,restriction='',noteContent,drafts,contextLabel}:FixtureOptions={}){
 const {document,window}=parseHTML('<html><body></body></html>'),modals:any[]=[],notices:string[]=[],sent:any[]=[],checks:any[]=[],previews:string[]=[],preparing:string[]=[];
 const proto=window.HTMLElement.prototype as any;
 proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};proto.createSvg=function(tag:string,o:any={}){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};proto.createDiv=function(o:any){return this.createEl('div',o);};proto.createSpan=function(o:any){return this.createEl('span',o);};proto.empty=function(){this.replaceChildren();};proto.setText=function(t:string){this.textContent=t;};proto.setRangeText=function(text:string,start:number,end:number){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
 // Obsidian keeps the text selection of the page in `selection` while a modal is open.
 class Modal{selection:unknown=null;titleEl=document.createElement('h2');contentEl=document.createElement('div');modalEl=document.createElement('div');constructor(public app:any){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.titleEl,this.contentEl);}open(){modals.push(this);document.body.append(this.modalEl);(this as any).onOpen?.();}close(){this.modalEl.remove();(this as any).onClose?.();}onOpen(){}onClose(){}setPlaceholder(){}}
 const menus:any[]=[];
 class Menu{items:any[]=[];constructor(){menus.push(this);}addItem(build:(item:any)=>void){const item:any={};for(const name of ['Title','Icon','Checked'])item[`set${name}`]=(value:unknown)=>{item[name.toLowerCase()]=value;return item;};item.onClick=(run:()=>void)=>{item.run=run;return item;};build(item);this.items.push(item);return this;}showAtPosition(){}}
 const scopes:any[]=[];
 class Scope{handlers:any[]=[];register(_modifiers:any,_key:any,run:any){this.handlers.push(run);}}
 class Component{
  private listeners:Array<()=>void>=[];
  load(){}
  unload(){for(const dispose of this.listeners)dispose();}
  register(dispose:()=>void){this.listeners.push(dispose);}
  registerDomEvent(target:EventTarget,event:string,listener:EventListener){target.addEventListener(event,listener);this.listeners.push(()=>target.removeEventListener(event,listener));}
 }
 proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
 const module={exports:{} as any};runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{Modal,FuzzySuggestModal:Modal,Menu,Component,Scope,Platform:{isMacOS:false},setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);},Notice:class{constructor(t:string){notices.push(t);}}}:require(id),document,window,HTMLElement:window.HTMLElement,Event:window.Event,setTimeout,clearTimeout,performance,AbortController,DOMException,URL,URLSearchParams,Buffer,structuredClone,crypto:globalThis.crypto});
 const listeners=new Set<()=>void>();let pick:any,fail=false;
 const host:any={steering,...(contextLabel?{contextLabel}:{}),...(drafts?{saveComposer:()=>{drafts.push(module.exports.inlineNoteState(modals.at(-1).tab.text).draft);}}:{}),...(noteContent!==undefined?{getNoteContent:typeof noteContent==='function'?noteContent:async()=>noteContent}:{}),get busy(){return busy;},onBusyChange:(f:any)=>{listeners.add(f);return ()=>listeners.delete(f);},getThreadChoiceRestriction:()=>restriction||undefined,getNotePath:()=> 'Synthetic.md',getDefaultProjectKey:()=> 'project',getProjectName:(key:string)=>key??'Synthetic',getTargetDescription:()=> 'Synthetic',getProjectChoices:()=>[{key:'other',label:'Other'}],getDefaultThread:()=>remembered?'previous':undefined,getAlternativeProjectKey:()=> 'project',getDefaultDestination:(key:string,signal:AbortSignal)=>new Promise(resolve=>{checks.push({key,signal,resolve});}),beginPreparing:()=>{preparing.push('show');return ()=>preparing.push('clear');},beginSend:()=>{previews.push('show');return ()=>previews.push('clear');},getInlineDefaults:()=>({enabled:true}),composerActivity:()=>undefined,chooseExisting:async(_key:any,choose:any,back:any)=>{pick={choose,back};},getModels:async()=>({selection:{instanceId:'provider',model:'model'},models:[{selection:{instanceId:'provider',model:'model'},label:'Model',provider:'Provider',driver:'codex',options:[{id:'reasoning',label:'Reasoning',type:'select',options:[{id:'low',label:'Low',isDefault:true},{id:'high',label:'High'}]}],commands:[{name:'compact',description:'Compact context'}],skills:[{name:'review',path:'/skills/review/SKILL.md',description:'Review the changes'}]}]}),sendChat:async(text:string,key:string,resolve:any,destination:any)=>{sent.push({text,key,destination,options:resolve(),target:'existing'});if(fail)throw Error('Synthetic failure');},sendToNew:async(text:string,key:string,resolve:any)=>{sent.push({text,key,options:resolve(),target:'new'});if(fail)throw Error('Synthetic failure');}};
 window.SVGElement.prototype.createSvg=proto.createSvg;
 const app={scope:new Scope(),keymap:{pushScope:(scope:any)=>scopes.push(scope),popScope:(scope:any)=>scopes.splice(scopes.indexOf(scope),1)},workspace:{getLeavesOfType:()=>[],getActiveViewOfType:()=>undefined}};
 const opening=automatic?module.exports.openNoteSendFlow(app,host):Promise.resolve(new module.exports.SendComposer(app,host).open());await Promise.resolve();
 const modal=modals.at(-1);const button=(label:string)=>Array.from(modal.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>(el.getAttribute('aria-label')??document.getElementById(el.getAttribute('aria-labelledby')??'')?.textContent)===label)!;
 return {app,scopes,exports:module.exports,host,opening,modal,modals,menus,document,window,checks,sent,notices,previews,preparing,listeners,button,pick:()=>pick,setFail:(v:boolean)=>{fail=v;},setBusy:(v:boolean)=>{busy=v;for(const f of listeners)f();},type:(text:string)=>{modal.field.value=text;modal.field.dispatchEvent(new window.Event('input'));},enter:()=>{const event=new window.Event('keydown',{cancelable:true});Object.assign(event,{key:'Enter'});modal.field.dispatchEvent(event);return event;}};
}
const continuation={label:'Previous title',threadId:'checked',projectKey:'project',detail:'Previous title · Idle'};
const fileSearchTick=()=>new Promise(done=>setTimeout(done,175));
test('one composer defaults to new thread, has real switches, and sends only a typed ask',async()=>{
 const h=await fixture();assert.equal(h.checks.length,0);assert.match(h.button('Choose thread').textContent!,/New thread/);assert.equal(h.modal.contentEl.querySelectorAll('textarea').length,1);
 assert.equal(h.button('Composer mode').getAttribute('aria-checked'),'true');assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);h.type('Ask');await h.modal.choose();assert.equal(h.sent.length,1);assert.equal(h.sent[0].target,'new');assert.equal(h.sent[0].text,'Ask');assert.deepEqual(h.preparing,['show','clear']);
});
test('picker only selects a destination; submission uses its exact identity and typed ask',async()=>{
 const h=await fixture();h.type('Explain this.');await h.modal.pickExisting();assert.equal(h.sent.length,0);h.pick().choose(continuation);
 assert.match(h.button('Choose thread').textContent!,/Previous title/);assert.equal(h.modal.field.value,'Explain this.');assert.equal(h.sent.length,0);await h.modal.choose();assert.equal(h.sent[0].destination.threadId,'checked');assert.equal(h.sent[0].text,'Explain this.');
});
test('picker cancellation retains the draft, switches, model and destination',async()=>{
 const h=await fixture();h.type('Keep this');h.button('Composer mode').click();h.modal.tab.overrides.modelSelection={instanceId:'p',model:'m'};await h.modal.pickExisting();h.pick().back();
 assert.equal(h.modal.field.value,'Keep this');assert.equal(h.modal.tab.target,'new');assert.equal(h.sent.length,0);assert.equal(h.modal.tab.overrides.inline.enabled,false);assert.equal(h.modal.tab.overrides.modelSelection.model,'m');
});
test('previous-thread choice checks identity and waits for the selected result only on Send',async()=>{
 const h=await fixture({remembered:true});h.type('Ask');assert.equal(h.checks.length,1);const work=h.modal.choose();assert.equal(h.sent.length,0);assert.deepEqual(h.previews,['show']);h.checks[0].resolve(continuation);await work;assert.equal(h.sent[0].destination.threadId,'checked');assert.deepEqual(h.previews,['show','clear']);
});
test('new thread does not wait on a previous check and late data cannot change the route',async()=>{
 const h=await fixture({remembered:true});h.type('Ask');h.modal.select('new');assert.equal(h.checks[0].signal.aborted,true);h.checks[0].resolve(continuation);await h.modal.tab.ready;await h.modal.choose();assert.equal(h.sent[0].target,'new');
});
test('redraw coalesces checks and project changes cancel old identity without losing text',async()=>{
 const h=await fixture({steering:true});h.type('Retain');h.modal.onOpen();await Promise.resolve();assert.equal(h.checks.length,1);h.modal.tab.projectKey='other';h.modal.onOpen();await Promise.resolve();assert.equal(h.checks[0].signal.aborted,true);assert.equal(h.modal.field.value,'Retain');h.checks[1].resolve({...continuation,projectKey:'other'});await h.modal.tab.ready;assert.equal(h.modal.tab.destination.projectKey,'other');h.modal.close();
});
test('close before a deferred check cancels host work and late replies cannot reopen',async()=>{
 const h=await fixture({steering:true});h.modal.close();await h.modal.tab.ready;assert.equal(h.checks[0].signal.aborted,true);h.checks[0].resolve(continuation);await Promise.resolve();assert.equal(h.modal.opened,false);assert.equal(h.sent.length,0);
});
test('busy changes and duplicate submissions cannot dispatch twice or lose a draft',async()=>{
 const h=await fixture({steering:true,busy:true});h.type('Keep');assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);h.setBusy(false);const work=h.modal.choose();await h.modal.choose();h.setBusy(true);h.setBusy(false);assert.equal(h.button('Send message').disabled,true);h.checks[0].resolve(continuation);await work;assert.equal(h.sent.length,1);assert.equal(h.listeners.size,0);
});
test('unavailable previous thread cannot submit, but New thread is still available',async()=>{
 const h=await fixture({steering:true});h.type('Ask');h.checks[0].resolve({label:'Unavailable',unavailable:true,detail:'Missing thread'});await h.modal.tab.ready;assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);assert.match(h.notices[0],/Missing thread/);h.modal.select('new');await h.modal.choose();assert.equal(h.sent[0].target,'new');
});
test('switches resolve per send, omit the retired format toggle, and preserve defaults',async()=>{
 const h=await fixture();const stream=h.button('Composer mode');assert.equal(stream.querySelector('span')?.textContent,'Editor stream');
 assert.equal(h.modal.contentEl.querySelector('.t3-send-format'),null);
 assert.equal(h.button('Final answer format: Quoted Markdown'),undefined);
 stream.click();assert.equal(stream.querySelector('span')?.textContent,'Inline agent');
 stream.click();h.type('Ask');await h.modal.choose();
 assert.equal(h.sent[0].options.inline.finalAnswerFormat,'raw-markdown');assert.equal(h.sent[0].options.inline.enabled,true);assert.equal(h.host.getInlineDefaults().enabled,true);
});
test('composer mode switch keeps its accessible name without an Obsidian hover tooltip',async()=>{
 const h=await fixture();
 assert.equal(h.modal.modalEl.hasAttribute('aria-label'),false);assert.equal(h.document.getElementById(h.modal.modalEl.getAttribute('aria-labelledby'))?.textContent,'Send composer');assert.equal(h.modal.field.hasAttribute('aria-label'),false);assert.equal(h.document.getElementById(h.modal.field.getAttribute('aria-labelledby'))?.textContent,'Ask about this note or selection');const stream=h.button('Composer mode');assert.equal(stream.hasAttribute('aria-label'),false);assert.equal(stream.hasAttribute('title'),false);h.modal.close();
});
test('a model choice is resolved into the submitted request and survives UI redraw',async()=>{
 const h=await fixture();h.type('Question');h.modal.tab.overrides.modelSelection={instanceId:'p',model:'chosen',options:[{id:'effort',value:'high'}]};h.modal.onOpen();assert.match(h.button('Choose model').textContent!,/chosen/);await h.modal.choose();assert.equal(h.sent[0].options.modelSelection.model,'chosen');assert.equal(h.sent[0].text,'Question');
});
test('failed sends restore the exact draft and choices for correction',async()=>{
 const h=await fixture();h.type('Keep me');h.button('Composer mode').click();h.setFail(true);await h.modal.choose();assert.equal(h.modal.opened,true);assert.equal(h.modal.field.value,'Keep me');assert.equal(h.modal.tab.overrides.inline.enabled,false);assert.match(h.notices[0],/Synthetic failure/);h.modal.close();
});
test('1:1 restrictions keep continuation and inline switches but block destination changes',async()=>{
 const h=await fixture({remembered:true,restriction:'1:1 mode keeps the linked thread.'});assert.equal(h.button('Choose thread').disabled,true);assert.equal(h.button('Change project').disabled,true);assert.equal(h.button('Composer mode').disabled,false);h.checks[0].resolve(continuation);await h.modal.tab.ready;h.type('Ask');await h.modal.choose();assert.equal(h.sent[0].destination.threadId,'checked');
});
test('Enter sends once, Shift+Enter and IME composition retain multiline text',async()=>{
 const h=await fixture();h.type('Ask');const key=(shiftKey:boolean,isComposing:boolean)=>{const event=new h.window.Event('keydown',{cancelable:true});Object.assign(event,{key:'Enter',shiftKey,isComposing});h.modal.field.dispatchEvent(event);};key(true,false);key(false,true);assert.equal(h.sent.length,0);key(false,false);await new Promise(resolve=>setImmediate(resolve));assert.equal(h.sent.length,1);
});
test('an empty ask is not sent to an existing destination; typed asks can follow unchanged context',async()=>{
 const h=await fixture();h.host.hasNewContent=async()=>false;await h.modal.pickExisting();h.pick().choose(continuation);await h.modal.choose();assert.equal(h.sent.length,0);h.type('Explain further');await h.modal.choose();assert.equal(h.sent.length,1);
 await h.exports.openNoteSendFlow(h.app,h.host);assert.equal(h.sent.length,1);assert.deepEqual(h.notices,['Nothing new to send.']);
});
test('automatic confirmed sends preserve the previous route and preview before checking',async()=>{
 const h=await fixture({automatic:true,remembered:true});assert.equal(h.modals.length,0);assert.deepEqual(h.previews,['show']);h.checks[0].resolve(continuation);await h.opening;assert.equal(h.sent[0].destination.threadId,'checked');assert.deepEqual(h.previews,['show','clear']);
});
test('a first explicit note or selection send dispatches without opening the composer',async()=>{
 const h=await fixture({automatic:true});await h.opening;assert.equal(h.modals.length,0);assert.equal(h.sent.length,1);await h.exports.openChatFlow(h.host,'Captured selection');assert.equal(h.modals.length,0);assert.equal(h.sent.at(-1).text,'Captured selection');
});
test('automatic unavailable targets clear preparing feedback without resending',async()=>{
 const h=await fixture({automatic:true,remembered:true});h.checks[0].resolve({unavailable:true,detail:'Missing'});await h.opening;assert.equal(h.sent.length,0);assert.deepEqual(h.preparing,['show','clear']);assert.deepEqual(h.previews,['show','clear']);
});
test('dialog discards display preparation metadata before a later send',async()=>{
 const h=await fixture({steering:true});h.checks[0].resolve({...continuation,preparation:{thread:{id:'checked',projectId:'p'}}});await h.modal.tab.ready;h.type('Ask');await h.modal.choose();assert.equal(h.sent[0].destination.preparation,undefined);
});

test('project choice clears the old destination and model while retaining the question',async()=>{
 const h=await fixture();h.type('Retain my question');h.modal.tab.overrides.modelSelection={instanceId:'p',model:'old'};await h.modal.pickExisting();h.pick().choose(continuation);
 h.button('Change project').click();h.modals.at(-1).onChooseItem({key:'other',label:'Other'});
 assert.equal(h.modal.tab.projectKey,'other');assert.equal(h.modal.tab.target,'new');assert.equal(h.modal.tab.overrides.modelSelection,undefined);assert.equal(h.modal.field.value,'Retain my question');assert.equal(h.sent.length,0);
});
test('model picker loads the selected machine catalog and applies a model without sending',async()=>{
 const h=await fixture();h.type('Keep this question');
 const anchor=h.button('Choose model');await h.modal.chooseModel(anchor);
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 assert.ok(picker.querySelector('[aria-label="Search models"]'));
 const high=picker.querySelector<HTMLButtonElement>('[aria-label="High"]')!;
 high.click();await Promise.resolve();
 assert.equal(picker.isConnected,false);assert.equal(anchor.getAttribute('aria-expanded'),'false');
 assert.equal(h.modal.field.value,'Keep this question');assert.equal(h.sent.length,0);
 assert.match(anchor.textContent!,/High/);
 await h.modal.choose();
 assert.equal(h.sent[0].options.modelSelection.instanceId,'provider');
 assert.equal(h.sent[0].options.modelSelection.options[0].value,'high');
});
test('choosing a model closes the picker; reset and a failed save keep it open',async()=>{
 const h=await fixture();const anchor=h.button('Choose model');
 await h.modal.chooseModel(anchor);
 let picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('.t3-model-picker-model')!.click();await Promise.resolve();
 assert.equal(picker.isConnected,false);assert.equal(h.modal.tab.overrides.modelSelection.model,'model');
 await h.modal.chooseModel(anchor);
 picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('[aria-label="Use destination default"]')!.click();await Promise.resolve();
 assert.equal(picker.isConnected,true);assert.equal(h.modal.tab.overrides.modelSelection,undefined);
 Object.defineProperty(h.modal.tab.overrides,'modelSelection',{configurable:true,get:()=>undefined,set:()=>{throw Error('Save failed');}});
 picker.querySelector<HTMLButtonElement>('[aria-label="High"]')!.click();await Promise.resolve();
 assert.equal(picker.isConnected,true);assert.match(h.notices.join(),/Save failed/);
 h.modal.close();
});
test('reset uses the destination model and changing thread closes its picker',async()=>{
 const h=await fixture();h.modal.tab.overrides.modelSelection={instanceId:'other',model:'changed'};
 await h.modal.chooseModel(h.button('Choose model'));
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('[aria-label="Use destination default"]')!.click();await Promise.resolve();
 assert.equal(h.modal.tab.overrides.modelSelection,undefined);
 assert.match(h.button('Choose model').textContent!,/^Model/);
 await h.modal.pickExisting();assert.equal(picker.isConnected,false);
 h.pick().choose(continuation);h.type('Ask');await h.modal.choose();
 assert.equal(h.sent[0].options.modelSelection.model,'model');
});
test('a model override can be cleared when the destination model is unknown',async()=>{
 const h=await fixture(),{models}=await h.host.getModels();
 h.host.getModels=async()=>({models});
 h.modal.tab.modelLoadKey=undefined;h.modal.onOpen();await h.modal.tab.modelReady;
 h.host.getModels=async()=>{throw Error('Temporarily offline');};
 await h.modal.chooseModel(h.button('Choose model'));
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('.t3-model-picker-model')!.click();await Promise.resolve();
 assert.equal(h.modal.tab.overrides.modelSelection.model,'model');assert.equal(picker.isConnected,true,'picking a model with effort keeps the note composer picker open');
 // Selecting the same model a second time closes the note composer picker (and pops its key scope).
 picker.querySelector<HTMLButtonElement>('.t3-model-picker-model')!.click();await Promise.resolve();
 assert.equal(picker.isConnected,false);assert.equal(h.scopes.length,0);
 await h.modal.chooseModel(h.button('Choose model'));
 assert.equal(h.scopes.length,1);
 // Alt+2 picks High effort via the note composer picker scope and closes it.
 const notePicker=h.document.querySelector('[aria-label="Model for this send"]')!;
 const search=notePicker.querySelector<HTMLInputElement>('input')!;
 assert.equal(h.scopes.at(-1).handlers[0]({key:'2',code:'Digit2',altKey:true,target:search})===false,true);await Promise.resolve();
 assert.equal(notePicker.isConnected,false);assert.equal(h.scopes.length,0);
 assert.equal(h.modal.tab.overrides.modelSelection.options[0].value,'high');
 await h.modal.chooseModel(h.button('Choose model'));
 h.document.querySelector('[aria-label="Model for this send"]')!.querySelector<HTMLButtonElement>('[aria-label="Use destination default"]')!.click();await Promise.resolve();
 assert.equal(h.modal.tab.overrides.modelSelection,undefined);
 assert.equal(h.sent.length,0);h.modal.close();
});
test('closing during existing-thread discovery aborts its route and ignores a late choice',async()=>{
 const h=await fixture();let signal:AbortSignal|undefined,release!:()=>void,choose:any;
 h.host.chooseExisting=async(_key:any,selected:any,_back:any,selectedSignal:any)=>{signal=selectedSignal;choose=selected;await new Promise<void>(resolve=>{release=resolve;});};
 const picking=h.modal.pickExisting();h.modal.close();assert.equal(signal!.aborted,true);choose(continuation);release();await picking;assert.equal(h.modal.opened,false);assert.equal(h.sent.length,0);
});

test('closing synchronously before the deferred check avoids starting network work',async()=>{
 const h=await fixture();let calls=0;h.host.steering=true;h.host.getDefaultDestination=async()=>{calls++;return continuation;};
 const modal=new h.exports.SendComposer(h.app,h.host);modal.open();modal.close();await modal.tab.ready;assert.equal(calls,0);assert.equal(h.sent.length,0);
});
test('a running response keeps its presentation policy and disables conflicting switches',async()=>{
 const h=await fixture({steering:true});h.checks[0].resolve({...continuation,responseId:'active-response'});await h.modal.tab.ready;
 assert.equal(h.button('Composer mode').disabled,true);assert.equal(h.modal.contentEl.querySelector('.t3-send-format'),null);assert.match(h.button('Composer mode').getAttribute('aria-description')??'',/keeps its streaming choices/);h.modal.close();
});

test('a response-derived project updates the visible selector without losing its draft',async()=>{
 const h=await fixture({steering:true});h.type('Keep the active response context');h.modal.tab.projectKey=undefined;
 h.checks[0].resolve({...continuation,projectKey:'response-project'});await h.modal.tab.ready;
 assert.equal(h.modal.tab.projectKey,'response-project');assert.match(h.button('Change project').textContent!,/response-project/);assert.equal(h.modal.field.value,'Keep the active response context');h.modal.close();
});

test('opening resolves the actual default model and renders its provider glyph without opening a picker',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;
 assert.match(h.button('Choose model').textContent!,/Model/);
 assert.ok(h.button('Choose model').querySelector('svg path'));assert.equal(h.button('Choose model').querySelector('[data-icon="sparkles"]'),null);
});
test('thread state stays on its control and ordinary selection adds no status footer',async()=>{
 const h=await fixture();await h.modal.pickExisting();h.pick().choose({...continuation,status:'Running'});await h.modal.tab.modelReady;
 assert.equal(h.button('Choose thread').dataset.state,'running');assert.match(h.button('Choose thread').title,/Running/);
 assert.equal(h.modal.contentEl.querySelector('.t3-send-detail').hidden,true);
});
test('suggestion Enter chooses a real catalog skill without dispatch; submission freezes its context',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;
 const input=h.modal.field;
 h.type('$rev');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(input.getAttribute('aria-expanded'),'true');assert.match(h.modal.contentEl.textContent!,/Review the changes/);
 h.enter();
 assert.equal(input.value,'$review ');assert.equal(h.sent.length,0);await h.modal.choose();
 assert.equal(h.sent[0].options.context.records[0].kind,'skill');assert.equal(h.sent[0].options.context.records[0].path,'/skills/review/SKILL.md');
});
test('file suggestions search the chosen project and ignore a result after close',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;let resolve!: (files:string[])=>void;let key:string|undefined;
 h.host.searchFiles=(_query:string,projectKey:string)=>{key=projectKey;return new Promise<string[]>(done=>{resolve=done;});};
 h.type('@read');await fileSearchTick();assert.equal(key,'project');h.modal.close();resolve(['README.md']);await new Promise(done=>setImmediate(done));
 assert.equal(h.modal.contentEl.querySelector('.t3-send-suggestions'),null);assert.equal(h.sent.length,0);
});
test('a late model catalog from a previous project cannot relabel the current project',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;let release!: (result:any)=>void;
 h.host.getModels=(key:string)=>key==='old'?new Promise(done=>{release=done;}):Promise.resolve({selection:{instanceId:'p',model:'current'},models:[{selection:{instanceId:'p',model:'current'},label:'Current model',options:[]}]});
 h.modal.tab.projectKey='old';h.modal.onOpen();h.modal.tab.projectKey='current';h.modal.onOpen();await h.modal.tab.modelReady;
 release({selection:{instanceId:'p',model:'stale'},models:[]});await new Promise(done=>setImmediate(done));assert.match(h.button('Choose model').textContent!,/Current model/);
});
test('slash model opens the actual model picker and does not send the command',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;const input=h.modal.field;
 h.type('/model');await new Promise(done=>setImmediate(done));h.enter();await new Promise(done=>setImmediate(done));
 assert.equal(h.sent.length,0);assert.equal(input.value,'');assert.ok(h.document.querySelector('[aria-label="Model for this send"]'));
});
test('a selected file context is removed when its token is deleted',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.host.searchFiles=async()=>['README.md'];
 h.type('@README');await fileSearchTick();h.enter();
 assert.equal(h.modal.tab.text.context.records[0].path,'README.md');h.type('@README.md-old');assert.equal(h.modal.tab.text.context,undefined);h.type('A different question');assert.equal(h.modal.tab.text.context,undefined);await h.modal.choose();assert.equal(h.sent[0].options.context,undefined);
});
test('menus use T3 fuzzy matching and /skill: filters the list to skills',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;
 h.type('/mdl');await new Promise(done=>setImmediate(done));assert.match(h.modal.contentEl.querySelector('.t3-send-suggestions').textContent!,/\/model/);
 h.type('/skill:');await new Promise(done=>setImmediate(done));const list=h.modal.contentEl.querySelector('.t3-send-suggestions');assert.match(list.textContent!,/\/skill:review/);assert.doesNotMatch(list.textContent!,/\/model|\/compact/);assert.equal(list.getAttribute('aria-label'),'Commands');
});
test('an explicit model click retries a failed catalog read',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.host.getModels=async()=>{throw Error('Temporarily offline');};h.modal.tab.modelLoadKey=undefined;h.modal.onOpen();await h.modal.tab.modelReady;assert.match(h.button('Choose model').textContent!,/unavailable/);
 h.host.getModels=async()=>({selection:{instanceId:'p',model:'restored'},models:[{selection:{instanceId:'p',model:'restored'},label:'Restored',provider:'P',options:[],commands:[],skills:[]}]});await h.modal.chooseModel(h.button('Choose model'));assert.ok(h.document.querySelector('[aria-label="Model for this send"]'));assert.match(h.button('Choose model').textContent!,/Restored/);
});

test('changing projects drops selected file and skill records before rebuilding suggestions',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.host.searchFiles=async()=>['README.md'];
 const select=async(text:string)=>{h.type(text);await (text.includes('@')&&!text.includes('$')?fileSearchTick():new Promise(done=>setImmediate(done)));h.enter();};
 await select('@README');await select(h.modal.field.value+'$rev');assert.equal(h.modal.tab.text.context.records.length,2);
 const draft=h.modal.field.value;h.button('Change project').click();await h.modals.at(-1).onChooseItem({key:'other',label:'Other'});
 assert.equal(h.modal.field.value,draft);assert.equal(h.modal.tab.text.context,undefined);
 h.modal.onOpen();await h.modal.choose();assert.equal(h.sent[0].key,'other');assert.equal(h.sent[0].options.context,undefined);
});

test('Enter cannot submit while file suggestions load, and selects only after results arrive',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;let release!:(files:string[])=>void;
 h.host.searchFiles=()=>new Promise<string[]>(resolve=>{release=resolve;});const input=h.modal.field;
 h.type('@read');
 assert.equal(h.enter().defaultPrevented,true);await fileSearchTick();assert.equal(h.sent.length,0);
 release(['README.md']);await new Promise(done=>setImmediate(done));h.enter();assert.equal(input.value,'@README.md ');assert.equal(h.sent.length,0);assert.equal(h.modal.tab.text.context.records[0].path,'README.md');
 await h.modal.choose();assert.equal(h.sent.length,1);
});

for(const result of ['empty','error'])test(`Enter does not send from an open ${result} suggestion list`,async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.host.searchFiles=async()=>{if(result==='error')throw Error('Offline workspace');return [];};
 h.type('@missing');await fileSearchTick();const key=(key:string)=>{const event=new h.window.Event('keydown',{cancelable:true});Object.assign(event,{key});h.modal.field.dispatchEvent(event);};
 key('Enter');await new Promise(done=>setImmediate(done));assert.equal(h.sent.length,0);key('Escape');key('Enter');await new Promise(done=>setImmediate(done));assert.equal(h.sent.length,1);
});

test('rapid @ typing coalesces searchFiles RPCs without calling model(), avoids Searching flash on refinement, and cancels on close',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;
 let modelReads=0;
 const origModel=h.modal.suggestions.host.model;
 h.modal.suggestions.host.model=async()=>{modelReads++;return origModel();};
 const queries:string[]=[];
 h.host.searchFiles=async(query:string)=>{queries.push(query);return ['src/conversations/chat-composer.ts','src/conversations/chat-timeline.ts'];};

 const target='@src/conversations/c';
 for(let i=1;i<=target.length;i++){
  h.type(target.slice(0,i));
  await new Promise(done=>setTimeout(done,10));
 }
 assert.equal(queries.length,0,'rapid @ keystrokes must debounce before firing searchFiles');
 await fileSearchTick();
 assert.deepEqual(queries,['src/conversations/c'],'20 rapid @ keystrokes must coalesce into one final searchFiles RPC');
 assert.equal(modelReads,0,'@ suggestions must not await host.model()');
 const menu=h.modal.contentEl.querySelector('.t3-send-suggestions')!;
 assert.match(menu.textContent!,/chat-composer\.ts/);

 // Refining an active @ search keeps existing items visible instead of flashing "Searching...".
 h.type('@src/conversations/ch');
 assert.doesNotMatch(menu.textContent!,/Searching workspace files/,'refining @ results must not flash Searching...');
 assert.match(menu.textContent!,/chat-composer\.ts/);

 // Closing during the debounce window cancels the pending searchFiles call.
 h.modal.close();
 await fileSearchTick();
 assert.deepEqual(queries,['src/conversations/c'],'closing during debounce must not fire searchFiles');

 // Local $ / / suggestions never flash "Searching...".
 const local=await fixture();await local.modal.tab.modelReady;
 const localMenu=local.modal.contentEl.querySelector('.t3-send-suggestions')!;
 local.type('$r');
 assert.doesNotMatch(localMenu.textContent!,/Searching workspace skills/);
 await new Promise(done=>setImmediate(done));
 assert.match(localMenu.textContent!,/review/);
 local.type('$re');
 assert.doesNotMatch(localMenu.textContent!,/Searching workspace skills/);
 assert.match(localMenu.textContent!,/review/);
 local.modal.close();
});

test('new project waits for its machine choice and then loads and submits only that catalog',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;let choose!:(key:string)=>void;
 h.host.chooseProject=()=>new Promise<string>(resolve=>{choose=resolve;});
 const loads:string[]=[];h.host.getModels=async(key:string)=>{loads.push(key);assert.equal(key,'folder:new:other-machine');return {selection:{instanceId:'other-provider',model:'other-model'},models:[{selection:{instanceId:'other-provider',model:'other-model'},label:'Other model',options:[],commands:[],skills:[]}]};};
 h.type('Keep this ask');const picking=h.modal.changeProject('folder:new');
 assert.equal(h.button('Send message').disabled,true);assert.equal(loads.length,0);assert.equal(h.sent.length,0);
 choose('folder:new:other-machine');await picking;await h.modal.tab.modelReady;assert.match(h.button('Choose model').textContent!,/Other model/);
 await h.modal.choose();assert.equal(h.sent[0].key,'folder:new:other-machine');assert.equal(h.sent[0].options.modelSelection.instanceId,'other-provider');assert.equal(h.sent[0].text,'Keep this ask');
});

test('cancelled machine selection retains the previous project, model and draft',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.type('Keep this');h.modal.tab.overrides.modelSelection={instanceId:'old',model:'old-model'};
 h.host.chooseProject=async()=>{throw new h.exports.ProjectCreationCancelled();};await h.modal.changeProject('folder:new');
 assert.equal(h.modal.tab.projectKey,'project');assert.equal(h.modal.field.value,'Keep this');assert.equal(h.modal.tab.overrides.modelSelection.model,'old-model');assert.equal(h.sent.length,0);h.modal.close();
});

test('cancelling the workspace picker reopens the same composer with its draft, machine and options',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.modal.tab.projectKey='folder:new:vps';h.type('Keep this unsent question');h.modal.tab.overrides.modelSelection={instanceId:'vps-provider',model:'chosen-model'};h.modal.tab.overrides.inline={enabled:true};
 h.host.sendToNew=async()=>{throw new h.exports.ProjectCreationCancelled();};await h.modal.choose();
 assert.equal(h.modal.opened,true);assert.equal(h.modals.at(-1),h.modal);assert.equal(h.modal.field.value,'Keep this unsent question');assert.equal(h.modal.tab.projectKey,'folder:new:vps');assert.equal(h.modal.tab.overrides.modelSelection.model,'chosen-model');assert.equal(h.modal.tab.overrides.inline.enabled,true);assert.equal(h.notices.length,0);assert.equal(h.sent.length,0);assert.equal(h.button('Send message').disabled,false);h.modal.close();
});

test('advertised commands retain command routing after whitespace accepted by the suggestion trigger',async()=>{
 const h=await fixture();await h.modal.tab.modelReady;h.modal.tab.models[0].commands.push({name:'feedback'});h.type(' \n /feedback A test report');await h.modal.choose();
 assert.equal(h.sent.length,1);assert.equal(h.sent[0].options.providerCommand,'feedback');h.modal.close();
});

test('attachment chip toggles note contents inline above user text and restores typed text on toggle back',async()=>{
 const drafts:string[]=[];
 const h=await fixture({noteContent:'# My Note\n\nParagraph one.',drafts});
 const toggle=h.button('Insert Synthetic.md contents into composer');
 assert.ok(toggle);assert.equal(toggle.tagName,'BUTTON');assert.equal(toggle.type,'button');
 assert.equal(toggle.querySelector('.t3-send-source')?.textContent,'Synthetic.md');
 assert.equal(toggle.querySelector('.t3-send-source-icon')?.getAttribute('data-icon'),'file-text');
 let selection:[number,number]|undefined;
 h.modal.field.setSelectionRange=(start:number,end:number)=>{selection=[start,end];};
 h.type('Summarize this');
 toggle.click();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.modal.field.value,'# My Note\n\nParagraph one.\n\nSummarize this');
 assert.deepEqual(selection,[h.modal.field.value.length,h.modal.field.value.length]);
 assert.ok(h.button('Send note as attachment (Synthetic.md)')===toggle);
 assert.equal(toggle.querySelector('.t3-send-source')?.textContent,'Send note as attachment');
 assert.equal(toggle.querySelector('.t3-send-source-icon')?.getAttribute('data-icon'),'paperclip');
 assert.equal(toggle.dataset.inlineNote,'true');
 // Typing more below the note updates only the user draft, never leaking the note body.
 h.type('# My Note\n\nParagraph one.\n\nSummarize this in 3 bullets');
 assert.equal(drafts.at(-1),'Summarize this in 3 bullets');
 assert.ok(drafts.every(entry=>!entry.includes('# My Note')));
 // Clicking "Send note as attachment" restores user text including additions typed below.
 toggle.click();
 assert.equal(h.modal.field.value,'Summarize this in 3 bullets');
 assert.ok(h.button('Insert Synthetic.md contents into composer')===toggle);
 assert.equal(toggle.querySelector('.t3-send-source')?.textContent,'Synthetic.md');
 assert.equal(toggle.querySelector('.t3-send-source-icon')?.getAttribute('data-icon'),'file-text');
 assert.equal(toggle.dataset.inlineNote,'false');
 assert.equal(drafts.at(-1),'Summarize this in 3 bullets');
 h.modal.close();
});

test('switching between attachment and inline-note modes repeatedly preserves user text',async()=>{
 const h=await fixture({noteContent:'Line A\nLine B\n'});
 const toggle=h.button('Insert Synthetic.md contents into composer');
 h.type('Initial ask');
 for(let step=1;step<=3;step++){
  toggle.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.modal.field.value,`Line A\nLine B\n\nInitial ask${' +'.repeat(step-1)}`);
  h.type(h.modal.field.value+' +');
  toggle.click();
  assert.equal(h.modal.field.value,`Initial ask${' +'.repeat(step)}`);
 }
 h.modal.close();
});

test('inline-note exact-prefix split extracts intact drafts and keeps edited text without data loss',async()=>{
 const h=await fixture();
 const {composeInlineNote,splitInlineNote}=h.exports;
 const split=(note:string,value:string)=>{const res=splitInlineNote(note,value);return {intact:res.intact,draft:res.draft};};

 const composed=composeInlineNote('# Heading\n\nBody','');
 assert.equal(composed.insertedNote,'# Heading\n\nBody');
 assert.equal(composed.value,'# Heading\n\nBody\n\n');
 assert.deepEqual(split(composed.insertedNote,composed.value),{intact:true,draft:''});

 // Typing on the blank line directly under the note.
 assert.deepEqual(split(composed.insertedNote,'# Heading\n\nBody\nSummarize this\n'),{intact:true,draft:'Summarize this'});
 // Pressing Enter twice after the note body and typing a question.
 assert.deepEqual(split(composed.insertedNote,'# Heading\n\nBody\n\nQuestion'),{intact:true,draft:'Question'});
 // Two-paragraph draft preserves internal blank lines.
 assert.deepEqual(split(composed.insertedNote,'# Heading\n\nBody\n\nFirst para.\n\nSecond para.'),{intact:true,draft:'First para.\n\nSecond para.'});
 // Replacing the note text while leaving trailing blank lines.
 assert.deepEqual(split(composed.insertedNote,'Question\n\n'),{intact:false,draft:'Question\n\n'});
 // Selecting all and pasting text with a trailing newline.
 assert.deepEqual(split(composed.insertedNote,'Explain why this fails\n'),{intact:false,draft:'Explain why this fails\n'});
 // Selecting all and pasting text sharing the first line of the note.
 assert.deepEqual(split(composed.insertedNote,'# Heading\nOther text'),{intact:false,draft:'# Heading\nOther text'});
 // Editing inside note body or typing above note keeps the full text intact.
 assert.deepEqual(split(composed.insertedNote,'# Heading\n\n(please expand)\n\nBody\n\nQuestion'),{intact:false,draft:'# Heading\n\n(please expand)\n\nBody\n\nQuestion'});
 assert.deepEqual(split(composed.insertedNote,'Review this:\n\n# Heading\n\nBody\n\nQuestion'),{intact:false,draft:'Review this:\n\n# Heading\n\nBody\n\nQuestion'});
 // One-line note: deleting blank lines + typing below stays intact; replacing the end of the line is treated as edited.
 const oneLine=composeInlineNote('Single line note','');
 assert.deepEqual(split(oneLine.insertedNote,'Single line note\nFollow up'),{intact:true,draft:'Follow up'});
 assert.deepEqual(split(oneLine.insertedNote,'Single line replaced\n\n'),{intact:false,draft:'Single line replaced\n\n'});
 assert.deepEqual(split(oneLine.insertedNote,'Single line note edited'),{intact:false,draft:'Single line note edited'});
 // Empty note never strips user text.
 const empty=composeInlineNote('\n\n','Ask');
 assert.deepEqual({insertedNote:empty.insertedNote,value:empty.value},{insertedNote:'',value:'Ask'});
 assert.deepEqual(split(empty.insertedNote,'Ask'),{intact:false,draft:'Ask'});
 h.modal.close();
});

test('switching back from inline-note mode restores intact drafts silently and keeps edited text with a notice',async()=>{
 const cases:[string,string,string,string,string,boolean][]=[
  ['typing on blank line under note','# Heading\n\nBody','','# Heading\n\nBody\nSummarize this\n','Summarize this',false],
  ['entering twice after body','# Heading\n\nBody','','# Heading\n\nBody\n\nQuestion','Question',false],
  ['replacing note while keeping blank lines','# Heading\n\nBody','','Question\n\n','Question\n\n',true],
  ['select-all paste with trailing newline','# Heading\n\nBody','Stale ask','Explain why this fails\n','Explain why this fails\n',true],
  ['select-all paste sharing heading','# Heading\n\nBody','Stale ask','# Heading\nOther text','# Heading\nOther text',true],
  ['editing inside note body','# Heading\n\nBody','Ask','# Heading\n\n(please expand)\n\nBody\n\nAsk','# Heading\n\n(please expand)\n\nBody\n\nAsk',true],
  ['typing above note','# Heading\n\nBody','Ask','Review this:\n\n# Heading\n\nBody\n\nAsk','Review this:\n\n# Heading\n\nBody\n\nAsk',true],
  ['one-line note end replacement','Single line note','','Single line replaced\n\n','Single line replaced\n\n',true],
  ['one-line note blank-line delete and follow-up','Single line note','','Single line note\nFollow up','Follow up',false],
  ['clearing field completely','# Heading\n\nBody','Stale ask','','',false],
  ['empty note','','Ask','Ask','Ask',false],
 ];
 for(const [label,note,initial,edited,expected,expectNotice] of cases){
  const drafts:string[]=[];
  const h=await fixture({noteContent:note,drafts});
  if(initial)h.type(initial);
  h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
  h.type(edited);
  assert.equal(drafts.at(-1),expected,`saved text failed for: ${label}`);
  h.button('Send note as attachment (Synthetic.md)').click();
  assert.equal(h.modal.field.value,expected,`toggle back failed for: ${label}`);
  assert.equal(drafts.at(-1),expected,`toggle back saved text failed for: ${label}`);
  if(expectNotice){
   assert.equal(h.notices.length,1,`expected notice for: ${label}`);
   assert.match(h.notices[0],/Kept your edited text/);
  }else{
   assert.equal(h.notices.length,0,`unexpected notice for: ${label}`);
  }
  h.modal.close();
 }
 // Edited inline note omits inlineUserPrompt on send so the reply You quote never echoes the note.
 const editedSend=await fixture({noteContent:'# Heading\n\nBody'});
 await editedSend.modal.tab.modelReady;
 editedSend.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
 editedSend.type('# Heading\n\nEdited body\n\nSummarize this');
 await editedSend.modal.choose();
 assert.equal(editedSend.sent.length,1);
 assert.equal(editedSend.sent[0].options.inlineNote,true);
 assert.equal(editedSend.sent[0].options.inlineUserPrompt,undefined);
 editedSend.modal.close();

 // Switching to Inline agent mode after editing keeps edited text with a notice.
 const drafts:string[]=[];
 const h=await fixture({noteContent:'# Heading\n\nBody',drafts});
 h.type('Stale ask');
 h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
 h.type('Brand new inline instruction');
 h.button('Composer mode').click();
 assert.equal(h.modal.field.value,'Brand new inline instruction');
 assert.equal(drafts.at(-1),'Brand new inline instruction');
 assert.equal(h.notices.length,1);
 assert.match(h.notices[0],/Kept your edited text/);
 h.modal.close();
});

test('inline-note mode normalizes CRLF and CR note content so toggle back keeps typed text',async()=>{
 for(const [label,note,expectedPrefix] of [
  ['CRLF','# Heading\r\n\r\nLine 1\r\nLine 2\r\n','# Heading\n\nLine 1\nLine 2\n\n'],
  ['CR','Line 1\rLine 2','Line 1\nLine 2\n\n'],
 ] as const){
  const drafts:string[]=[];
  const h=await fixture({noteContent:note,drafts});
  h.type('Initial ask');
  h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.modal.field.value,expectedPrefix+'Initial ask',`${label} should normalize line endings`);
  assert.equal(h.modal.field.value.includes('\r'),false);
  // Simulate browser textarea normalizing line endings and user typing below.
  h.type(expectedPrefix+'Initial ask + added');
  assert.equal(drafts.at(-1),'Initial ask + added');
  h.button('Send note as attachment (Synthetic.md)').click();
  assert.equal(h.modal.field.value,'Initial ask + added',`${label} toggle back should keep typed text`);
  h.modal.close();
 }
});

test('sending in inline-note mode sets inlineNote true, treats leading slash text as text, and clears the composer',async()=>{
 const drafts:string[]=[];
 const h=await fixture({noteContent:'/compact is documented here.',drafts});
 await h.modal.tab.modelReady;
 h.type('Explain this note');
 h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
 // Failed send must not duplicate the neutral prefix in the composer field.
 h.setFail(true);
 await h.modal.choose();
 assert.equal(h.modal.opened,true);
 assert.equal(h.modal.field.value,'/compact is documented here.\n\nExplain this note');
 assert.equal(h.sent[0].text,'Note contents:\n\n/compact is documented here.\n\nExplain this note');
 h.setFail(false);
 await h.modal.choose();
 assert.equal(h.sent.length,2);
 assert.equal(h.sent[1].text,'Note contents:\n\n/compact is documented here.\n\nExplain this note');
 assert.equal(h.sent[1].options.inlineNote,true);
 assert.equal(h.sent[1].options.inlineUserPrompt,'Explain this note');
 assert.equal(h.sent[1].options.providerCommand,undefined);
 assert.equal(drafts.at(-1),'');

 // Any leading-slash prompt in inline-note mode receives the visible label; normal notes stay unchanged.
 assert.equal(h.exports.inlineNoteDispatchPrompt('  \n/compact note\n\n'),'Note contents:\n\n  \n/compact note\n\n');
 assert.equal(h.exports.inlineNoteDispatchPrompt('/compact'),'Note contents:\n\n/compact');
 assert.equal(h.exports.inlineNoteDispatchPrompt('/git/hello'),'Note contents:\n\n/git/hello');
 assert.equal(h.exports.inlineNoteDispatchPrompt('# Regular heading\n\n/compact'),'# Regular heading\n\n/compact');

 // Grouped slash commands and trimmed /compact stay text while inline-note mode is active.
 for(const slashText of ['/git/hello','  /compact']){
  const inlineSlash=await fixture({noteContent:'# Heading\n\nBody'});
  await inlineSlash.modal.tab.modelReady;
  inlineSlash.modal.tab.models[0].commands.push({name:'git/hello'});
  inlineSlash.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
  inlineSlash.type(slashText);
  await inlineSlash.modal.choose();
  assert.equal(inlineSlash.sent.length,1);
  assert.equal(inlineSlash.sent[0].text,`Note contents:\n\n${slashText}`);
  assert.equal(inlineSlash.sent[0].options.providerCommand,undefined);
  inlineSlash.modal.close();
 }
});

test('edited leading-slash note stays text across send, active thread, inline agent, chip toggle, and reopen paths',async()=>{
 const note='/feedback original heading\n\nBody text.';
 const edited='/feedback edited body';
 const labeled=`Note contents:\n\n${edited}`;
 const withFeedback=async(drafts?:string[])=>{
  const h=await fixture({noteContent:note,drafts});
  await h.modal.tab.modelReady;
  h.modal.tab.models[0].commands.push({name:'feedback'});
  h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
  h.type(edited);
  return h;
 };

 // 1. Send inline.
 const sendInline=await withFeedback();
 await sendInline.modal.choose();
 assert.equal(sendInline.sent.length,1);
 assert.equal(sendInline.sent[0].text,labeled);
 assert.equal(sendInline.sent[0].options.providerCommand,undefined);
 sendInline.modal.close();

 // 2. Pick an Active thread: edited inline note stays in inline-note mode (never exits to attach the full note later) and still labels leading /command.
 const activeThread=await withFeedback();
 await activeThread.modal.pickExisting();
 activeThread.pick().choose({...continuation,status:'Active'});
 assert.equal(activeThread.button('Send note as attachment (Synthetic.md)').dataset.inlineNote,'true');
 assert.equal(activeThread.button('Send note as attachment (Synthetic.md)').disabled,false);
 assert.equal(activeThread.notices.length,0);
 await activeThread.modal.choose();
 assert.equal(activeThread.sent.length,1);
 assert.equal(activeThread.sent[0].text,labeled);
 assert.equal(activeThread.sent[0].options.inlineNote,true);
 assert.equal(activeThread.sent[0].options.providerCommand,undefined);
 activeThread.modal.close();

 // 3. Switch to Inline agent.
 const inlineAgent=await withFeedback();
 inlineAgent.button('Composer mode').click();
 assert.equal(inlineAgent.modal.field.value,labeled);
 await inlineAgent.modal.choose();
 assert.equal(inlineAgent.sent.length,1);
 assert.equal(inlineAgent.sent[0].text,labeled);
 assert.equal(inlineAgent.sent[0].options.providerCommand,undefined);
 inlineAgent.modal.close();

 // 4. Toggle chip off; removing the visible label afterward allows running the command.
 const toggleOff=await withFeedback();
 toggleOff.button('Send note as attachment (Synthetic.md)').click();
 assert.equal(toggleOff.modal.field.value,labeled);
 await toggleOff.modal.choose();
 assert.equal(toggleOff.sent.length,1);
 assert.equal(toggleOff.sent[0].text,labeled);
 assert.equal(toggleOff.sent[0].options.providerCommand,undefined);
 const afterLabelRemoved=await withFeedback();
 afterLabelRemoved.button('Send note as attachment (Synthetic.md)').click();
 afterLabelRemoved.type(edited);
 await afterLabelRemoved.modal.choose();
 assert.equal(afterLabelRemoved.sent.length,1);
 assert.equal(afterLabelRemoved.sent[0].text,edited);
 assert.equal(afterLabelRemoved.sent[0].options.providerCommand,'feedback');
 toggleOff.modal.close();
 afterLabelRemoved.modal.close();

 // 5. Close and reopen from saved draft.
 const drafts:string[]=[];
 const reopened=await withFeedback(drafts);
 reopened.modal.close();
 assert.equal(drafts.at(-1),labeled);
 const fresh=new reopened.exports.SendComposer(reopened.app,reopened.host,drafts.at(-1));
 fresh.open();
 await fresh.tab.modelReady;
 fresh.tab.models[0].commands.push({name:'feedback'});
 assert.equal(fresh.field.value,labeled);
 await fresh.choose();
 assert.equal(reopened.sent.length,1);
 assert.equal(reopened.sent[0].text,labeled);
 assert.equal(reopened.sent[0].options.providerCommand,undefined);
 fresh.close();
});

test('reselecting destination during a slow note read re-enables Send and the note chip once the read settles',async()=>{
 let resolveNote!:(text:string)=>void;
 const h=await fixture({noteContent:()=>new Promise<string>(resolve=>{resolveNote=resolve;})});
 await h.modal.tab.modelReady;
 h.type('Question');
 h.button('Insert Synthetic.md contents into composer').click();
 assert.equal(h.button('Send message').disabled,true);
 assert.equal(h.button('Insert Synthetic.md contents into composer').disabled,true);
 // Destination changes while the note read is still in flight.
 h.modal.select('existing',continuation);
 resolveNote('# Late Note Content');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.modal.field.value,'Question');
 assert.equal(h.button('Send message').disabled,false);
 assert.equal(h.button('Insert Synthetic.md contents into composer').disabled,false);
 assert.equal(h.button('Insert Synthetic.md contents into composer').dataset.inlineNote,'false');
 h.modal.close();
});

test('running-thread inline-note abort in 1:1 mode omits New thread, keeps edited text in inline mode, and re-checks when idle',async()=>{
 for(const edited of [false,true]){
  const h=await fixture({remembered:true,restriction:'1:1 mode keeps the linked thread.',noteContent:'# Important Note\n\nBody'});
  h.type('User ask');
  h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
  if(edited)h.type('# Important Note\n\nEdited body\n\nUser ask');
  const sending=h.modal.choose();
  h.checks[0].resolve({...continuation,status:'Running'});
  await sending;
  assert.equal(h.sent.length,0);
  assert.equal(h.notices.length,1);
  assert.doesNotMatch(h.notices[0],/New thread/);
  if(edited){
   assert.match(h.notices[0],/wait for the run to finish/i);
   assert.equal(h.modal.field.value,'# Important Note\n\nEdited body\n\nUser ask');
   assert.equal(h.button('Send note as attachment (Synthetic.md)').dataset.inlineNote,'true');
   assert.equal(h.button('Send note as attachment (Synthetic.md)').disabled,false);
   // Once the thread becomes Idle, Send re-checks the destination and sends inline without attaching the full note.
   const retry=h.modal.choose();
   await new Promise(resolve=>setImmediate(resolve));
   h.checks[1].resolve({...continuation,status:'Idle'});
   await retry;
   assert.equal(h.sent.length,1);
   assert.equal(h.sent[0].options.inlineNote,true);
   assert.equal(h.sent[0].text,'# Important Note\n\nEdited body\n\nUser ask');
  }else{
   assert.match(h.notices[0],/wait for the run to finish or send only your message/i);
   assert.match(h.notices[0],/Removed the note text/);
   assert.equal(h.modal.field.value,'User ask');
  }
  h.modal.close();
 }
});

test('sending inline-note while previous thread check resolves to Running aborts cleanly without dropping the note',async()=>{
 for(const resolved of [
  {...continuation,status:'Running'},
  {...continuation,responseId:'active-response'},
 ]){
  const drafts:string[]=[];
  const h=await fixture({remembered:true,noteContent:'# Important Note\n\nBody',drafts});
  h.type('User ask');
  const toggle=h.button('Insert Synthetic.md contents into composer');
  toggle.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.modal.field.value,'# Important Note\n\nBody\n\nUser ask');
  assert.equal(h.checks.length,1);
  // Press Send while the destination thread check is still pending.
  const sending=h.modal.choose();
  assert.equal(h.sent.length,0);
  // Destination resolves as Running / active response mid-send.
  h.checks[0].resolve(resolved);
  await sending;
  assert.equal(h.sent.length,0,'must not silently drop the note and dispatch only the user draft');
  assert.equal(h.modal.opened,true,'composer must stay open so the user can confirm or switch threads');
  assert.equal(h.notices.length,1);
  assert.match(h.notices[0],/Steering a running thread cannot send inline note contents/);
  assert.equal(h.modal.field.value,'User ask');
  assert.equal(toggle.disabled,true);
  assert.equal(toggle.dataset.inlineNote,'false');
  assert.deepEqual(h.previews,['show','clear']);
  assert.deepEqual(h.preparing,['show','clear']);
  h.modal.close();
 }
});

test('failed send in inline-note mode reopens on confirmed refusal and stays closed on unconfirmed delivery',async()=>{
 const h=await fixture({noteContent:'# Draft Note'});
 await h.modal.tab.modelReady;
 h.type('Question');
 h.button('Insert Synthetic.md contents into composer').click();await new Promise(resolve=>setImmediate(resolve));
 h.setFail(true);
 await h.modal.choose();
 assert.equal(h.modal.opened,true);
 assert.equal(h.modal.field.value,'# Draft Note\n\nQuestion');
 assert.equal(h.button('Send note as attachment (Synthetic.md)').dataset.inlineNote,'true');
 // Terminal confirmed refusal still reopens the same inline composer.
 h.host.sendToNew=async()=>{throw new h.exports.RequestDeliveryError('Refused before dispatch.',true,false);};
 await h.modal.choose();
 assert.equal(h.modal.opened,true);
 assert.equal(h.button('Send note as attachment (Synthetic.md)').dataset.inlineNote,'true');
 // Unconfirmed delivery keeps the composer closed so the user does not double-send.
 h.host.sendToNew=async()=>{throw new h.exports.RequestDeliveryError('Delivery unconfirmed.',true,true);};
 await h.modal.choose();
 assert.equal(h.modal.opened,false);
 h.modal.open();
 h.button('Send note as attachment (Synthetic.md)').click();
 assert.equal(h.modal.field.value,'Question');
 h.modal.close();
});

test('switching to Inline agent mode reverts inline-note mode and disables the toggle without leaving note text',async()=>{
 const drafts:string[]=[];
 const h=await fixture({noteContent:'# Private Note\n\nSecret body',drafts});
 h.type('Make the heading clearer');
 const toggle=h.button('Insert Synthetic.md contents into composer');
 toggle.click();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.modal.field.value,'# Private Note\n\nSecret body\n\nMake the heading clearer');
 h.button('Composer mode').click();
 assert.equal(h.modal.field.value,'Make the heading clearer');
 assert.equal(toggle.disabled,true);
 assert.equal(toggle.dataset.inlineNote,'false');
 assert.equal(toggle.querySelector('.t3-send-source')?.textContent,'Synthetic.md');
 assert.equal(drafts.at(-1),'Make the heading clearer');
 // Clicking disabled toggle does nothing; sending in Inline agent mode never sets inlineNote.
 toggle.click();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.modal.field.value,'Make the heading clearer');
 await h.modal.choose();
 assert.equal(h.sent[0].text,'Make the heading clearer');
 assert.equal(h.sent[0].options.inline.enabled,false);
 assert.equal(h.sent[0].options.inlineNote,undefined);
 h.modal.close();
});

test('selection mode keeps a static chip and steering a running thread disables the inline-note toggle',async()=>{
 const selectionComposer=await fixture({contextLabel:'Selection · Synthetic.md'});
 assert.equal(selectionComposer.modal.contentEl.querySelector('.t3-send-source-toggle'),null);
 assert.equal(selectionComposer.modal.contentEl.querySelector('.t3-send-source')?.textContent,'Selection · Synthetic.md');
 selectionComposer.modal.close();

 const steeringComposer=await fixture({steering:true,noteContent:'# Note'});
 const toggle=steeringComposer.button('Insert Synthetic.md contents into composer');
 assert.equal(toggle.disabled,true);
 steeringComposer.checks[0].resolve({...continuation,responseId:'active-response',status:'Running'});
 await steeringComposer.modal.tab.ready;
 assert.equal(toggle.disabled,true);
 // Switching to New thread re-enables the toggle.
 steeringComposer.modal.select('new');
 assert.equal(steeringComposer.button('Insert Synthetic.md contents into composer').disabled,false);
 steeringComposer.modal.close();
});

const catalog:Record<string,{model:string;label:string;driver:string}>={project:{model:'opus',label:'Claude Opus',driver:'claudeAgent'},other:{model:'sol',label:'Sol',driver:'codex'}};
const list=(items:any,map:(item:any)=>unknown)=>Array.from(items as any[],map);
/** `results` has, for each send, the failures by position. Without one, every thread accepts. */
async function tabsFixture(results:Array<Record<number,{error:string;unconfirmed?:boolean}>|Error>=[],options:FixtureOptions={}){
 const h=await fixture(options),several:any[][]=[],gone=new Map(Object.entries(options.gone??{})),stored:any[]=[];let allowed=true,created=0;
 h.modal.close();
 Object.assign(h.host,{
  canSendToSeveral:()=>allowed,
  sendToSeveral:async(sends:any[],_prompts:string[],settle:(result:any)=>void)=>{
   several.push(sends);const result=results.shift()??{};if(result instanceof Error)throw result;
   for(const [index,item] of sends.entries()){await options.beforeResult?.(index);settle(result[index]?{item,unconfirmed:false,...result[index]}:{item,thread:item.destination??{threadId:`created-${++created}`,projectKey:item.projectKey,label:`Synthetic ${created}`}});}
  },
  getDefaultDestination:async()=>continuation,
  getDestination:async(destination:any)=>{const reason=gone.get(destination.threadId);if(reason)throw Error(reason);return {...destination,unavailable:undefined,detail:undefined,status:destination.status==='Active'?'Running':'Idle'};},
  getModels:async(key:string,destination?:any)=>{
   const model=(name:string)=>({selection:{instanceId:catalog[name].driver,model:catalog[name].model},label:catalog[name].label,driver:catalog[name].driver,options:[],commands:name==='other'?[{name:'compact'}]:[],skills:[{name:'review',path:`/${name}/review`}],plan:name==='project'});
   return {models:[model('project'),model('other')],selection:model(destination?'other':key==='other'?'other':'project').selection,...(options.workspaces&&!destination?{workspace:Promise.resolve(options.workspaces[key])}:{})};
  }});
 const composer=options.composer??h.exports.noteComposer();h.host.saveComposer=()=>{stored.push(JSON.parse(JSON.stringify(h.exports.storedComposer(composer)??null)));};
 const modal:any=new h.exports.SendComposer(h.app,h.host,composer);modal.open();
 const settle=async()=>{await Promise.all(modal.tabs.map((tab:any)=>tab.modelReady));await new Promise(done=>setImmediate(done));};await settle();
 const button=(label:string)=>Array.from(modal.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>el.getAttribute('aria-label')===label)!;
 const strip=()=>modal.contentEl.querySelector('.t3-send-tabs'),names=()=>Array.from(strip().querySelectorAll('.t3-send-tab-name'),(el:any)=>el.textContent);
 const type=(text:string)=>{modal.field.value=text;modal.field.dispatchEvent(new h.window.Event('input'));};
 const use=async(projectKey:string)=>{await modal.changeProject(projectKey);await settle();};
 return {...h,modal,several,composer,gone,stored:()=>stored.at(-1),settle,button,strip,names,type,use,
  add:async()=>{button('Add a thread').click();await settle();},threads:()=>list(modal.tabs,(tab:any)=>[tab.target,tab.destination?.threadId]),texts:()=>list(modal.tabs,(tab:any)=>tab.text.prompt),open:(index:number)=>strip().querySelectorAll('[role="tab"]')[index].click(),
  existing:async(label:string,extra={})=>{await modal.pickExisting();h.pick().choose({threadId:label,projectKey:'project',label,...extra});await settle();},
  detail:()=>modal.contentEl.querySelector('.t3-send-detail'),setAllowed:(value:boolean)=>{allowed=value;}};
}
test('one thread has no tabs, and plus needs a note that can use several threads',async()=>{
 const h=await tabsFixture();
 assert.equal(h.strip().hidden,true);assert.equal(h.button('Add a thread').hidden,false);assert.equal(h.modal.contentEl.querySelector('.t3-send-count').hidden,true);
 h.type('Ask');await h.modal.choose();assert.equal(h.sent.length,1);assert.equal(h.several.length,0,'one thread is a normal send');
 h.modal.open();h.setAllowed(false);h.modal.refreshAvailability();assert.equal(h.button('Add a thread').hidden,true);h.modal.addTab();assert.equal(h.modal.tabs.length,1);
 const plain=await fixture();assert.equal(plain.button('Add a thread').hidden,true);
});
test('plus copies the open tab, and each tab sends to its own project, model and thread',async()=>{
 const h=await tabsFixture();h.type('Compare');h.button('Choose model');h.modal.tab.overrides.interactionMode='plan';await h.existing('Harbour docs');
 await h.add();
 assert.equal(h.modal.field.value,'Compare');assert.match(h.button('Choose thread').textContent!,/New thread/);assert.deepEqual(h.names(),['Harbour docs','Sol']);
 await h.add();await h.use('other');await h.add();
 assert.deepEqual(h.names(),['Harbour docs','Sol','Sol · other 1','Sol · other 2'],'equal names get a number');
 h.modal.tab.overrides.modelSelection={instanceId:'claudeAgent',model:'opus'};h.modal.refreshAvailability();assert.equal(h.names()[3],'Opus · other');
 assert.match(h.button('Send to 4 threads').textContent!,/4/);
 h.open(0);assert.match(h.button('Choose thread').textContent!,/Harbour docs/);assert.match(h.button('Change project').textContent!,/project/i);
 await Promise.all([h.modal.choose(),h.modal.choose()]);
 assert.equal(h.sent.length,0);assert.equal(h.several.length,1,'a second submit during the send is ignored');
 assert.deepEqual(list(h.several[0],(item:any)=>[item.prompt,item.projectKey,item.destination?.threadId,item.options.modelSelection.model,item.titleSuffix]),[
  ['Compare','project','Harbour docs','sol',undefined],['Compare','project',undefined,'sol','Sol'],['Compare','other',undefined,'sol','Sol · other'],['Compare','other',undefined,'opus','Opus · other']]);
 assert.ok(h.several[0].every((item:any)=>item.options.inline.enabled));assert.equal(h.several[0][1].options.interactionMode,'plan','the mode belongs to the copy');
 assert.equal(h.modal.opened,false);assert.equal(h.notices.at(-1),'Sent to 4 threads.');assert.deepEqual(h.preparing,['show','clear']);
});
test('after a send the tabs stay for the next message, and each one continues its thread',async()=>{
 const h=await tabsFixture();h.type('Compare');await h.existing('Harbour docs');await h.add();await h.add();await h.use('other');h.modal.tab.overrides.interactionMode='plan';h.button('Hide tabs').click();
 await h.modal.choose();assert.equal(h.modal.opened,false);
 const saved=h.stored(),thread=(tab:any)=>[tab.text,tab.target,tab.thread.threadId,tab.name];
 assert.deepEqual(saved.tabs.map(thread),[['','existing','Harbour docs',undefined],['','existing','created-1','Sol'],['','existing','created-2','Sol']]);assert.equal(saved.open,2);assert.equal(saved.tabs[2].interactionMode,undefined,'the mode is a setting of the thread now');
 // The next composer of the note, also after a restart.
 for(const composer of [h.composer,h.exports.restoredComposer(saved)]){
  const next=await tabsFixture([],{composer});assert.deepEqual(next.names(),['Harbour docs','Sol','Sol · other'],'the tabs are in view');assert.equal(next.modal.field.value,'');assert.equal(next.button('Send message').disabled,true);
  assert.match(next.button('Choose thread').textContent!,/Synthetic 2/);assert.ok(next.button('Sol: Synthetic 1'),'the thread title is in the tooltip');
  next.type('And now');assert.deepEqual(next.texts(),['And now','And now','And now']);await next.modal.choose();
  assert.deepEqual(list(next.several[0],(item:any)=>[item.prompt,item.destination.threadId,item.titleSuffix]),[['And now','Harbour docs',undefined],['And now','created-1',undefined],['And now','created-2',undefined]]);
 }
});
test('a closed composer keeps its tabs, their texts and the lock, but not an inserted note',async()=>{
 const h=await tabsFixture([],{noteContent:'Note body.'});h.type('Shared');await h.add();await h.use('other');h.button('Hide tabs').click();h.modal.close();
 assert.deepEqual(h.stored().tabs.map((tab:any)=>[tab.text,tab.target,tab.projectKey]),[['Shared','new','project'],['Shared','new','other']]);assert.equal(h.stored().locked,true);
 const next=await tabsFixture([],{composer:h.exports.restoredComposer(h.stored()),noteContent:'Note body.'});assert.deepEqual(next.names(),['Opus','Sol · other']);
 next.type('Both');assert.deepEqual(next.texts(),['Both','Both'],'the lock is still closed');
 next.button('Same text in all tabs').click();next.type('Second');next.button('Insert Synthetic.md contents into composer').click();await next.settle();assert.match(next.modal.field.value,/Note body\./);next.modal.close();
 assert.deepEqual(next.stored().tabs.map((tab:any)=>tab.text),['Both','Second']);assert.equal(next.stored().locked,false);
 const last=await tabsFixture([],{composer:next.composer});assert.deepEqual(last.texts(),['Both','Second']);assert.equal(last.modal.field.value,'Second');assert.ok(last.button('Own text in each tab'));
});
test('one thread keeps its text, and its choices only until they are used',async()=>{
 const h=await tabsFixture();h.type('Later');h.modal.close();assert.deepEqual(h.stored(),{tabs:[{text:'Later',target:'new',projectKey:'project',name:'Opus'}],open:0,locked:true});
 let next=await tabsFixture([],{composer:h.exports.restoredComposer(h.stored()),remembered:true});assert.equal(next.modal.field.value,'Later');assert.equal(next.modal.tab.target,'default','a thread that was not chosen is the usual one');
 next.modal.select('new');await next.use('other');next.modal.close();
 next=await tabsFixture([],{composer:next.exports.restoredComposer(next.stored()),remembered:true});assert.equal(next.modal.tab.target,'new');assert.equal(next.modal.tab.projectKey,'other');
 await next.modal.choose();assert.equal(next.sent[0].key,'other');assert.equal(next.stored(),null,'nothing stays after the send');
 next=await tabsFixture([],{composer:next.composer,remembered:true});assert.equal(next.modal.tab.target,'default');
});
test('a tab whose thread cannot be read now keeps its thread and is read again for the send',async()=>{
 const h=await tabsFixture();h.type('Ask');await h.existing('A');await h.add();h.modal.close();
 const next=await tabsFixture([],{composer:h.composer,gone:{A:'Offline.'}});next.open(0);await next.settle();
 assert.equal(next.detail().textContent,'Offline.');assert.deepEqual(next.threads()[0],['existing','A']);assert.equal(next.names()[0],'A');
 next.gone.clear();await next.modal.choose();assert.deepEqual(list(next.several[0],(item:any)=>item.destination?.threadId),['A',undefined]);
});
test('plus turns Inline agent off, because each thread needs its own reply',async()=>{
 const h=await tabsFixture();h.modal.tab.overrides.inline={enabled:false};h.modal.refreshAvailability();h.type('Ask');await h.add();
 const mode=h.modal.contentEl.querySelector('.t3-send-streaming');assert.equal(mode.disabled,true);assert.equal(mode.textContent,'Editor stream');
 await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>item.options.inline.enabled),[true,true]);
});
test('locked tabs share one text; unlocked tabs have their own; a new lock can be taken back until the text changes',async()=>{
 const h=await tabsFixture();h.type('Shared');await h.add();
 const texts=()=>list(h.modal.tabs,(tab:any)=>tab.text.prompt),lock=()=>h.button('Same text in all tabs').click(),unlocked=()=>h.button('Own text in each tab');
 h.type('Shared by both');assert.deepEqual(texts(),['Shared by both','Shared by both']);
 lock();assert.ok(unlocked().classList.contains('is-unlocked'));h.type('Second');assert.deepEqual(texts(),['Shared by both','Second']);
 h.open(0);assert.equal(h.modal.field.value,'Shared by both');h.type('First');h.open(1);assert.equal(h.modal.field.value,'Second');
 unlocked().click();assert.deepEqual(texts(),['Second','Second']);h.open(0);assert.equal(h.modal.field.value,'Second');
 lock();assert.deepEqual(texts(),['First','Second'],'nothing was typed, so the texts come back');assert.equal(h.modal.field.value,'First');
 unlocked().click();h.type('First, edited');lock();assert.deepEqual(texts(),['First, edited','First, edited']);
 h.type('Only here');await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>item.prompt),['Only here','First, edited']);
});
test('closing the lock over an inserted note can be taken back',async()=>{
 const h=await tabsFixture([],{noteContent:'Note body.'});h.type('For the running thread');await h.existing('Live',{status:'Active'});await h.add();h.button('Same text in all tabs').click();h.type('Ask');
 h.button('Insert Synthetic.md contents into composer').click();await h.settle();const inserted=h.modal.field.value;assert.match(inserted,/Note body\./);
 h.button('Own text in each tab').click();assert.equal(h.modal.field.value,'Ask','a running thread cannot get the note text');
 h.button('Same text in all tabs').click();assert.deepEqual(list(h.modal.tabs,(tab:any)=>[tab.text.prompt,tab.text.inlineNote]),[['For the running thread',false],[inserted,true]]);
});
test('collapsed tabs name what the text goes to',async()=>{
 const h=await tabsFixture();h.type('Ask');await h.add();await h.use('other');
 h.button('Hide tabs').click();assert.deepEqual(h.names(),['2 threads']);
 for(const label of ['Change project','Choose model','Choose thread'])assert.equal(h.button(label).hidden,true);
 h.type('Still for both');h.button('Show 2 threads').click();assert.deepEqual(h.names(),['Opus','Sol · other']);assert.equal(h.button('Choose model').hidden,false);
 h.button('Same text in all tabs').click();h.button('Hide tabs').click();assert.deepEqual(h.names(),['Sol · other','+1']);assert.equal(h.button('Choose model').hidden,false);
 h.type('For this tab');h.button('Show 1 more').click();assert.deepEqual(list(h.modal.tabs,(tab:any)=>tab.text.prompt),['Still for both','For this tab']);
 h.button('Hide tabs').click();await h.add();assert.equal(h.names().length,3,'a new tab is shown');
});
test('each tab has its own cross, and the last thread is a normal send',async()=>{
 const h=await tabsFixture();h.type('Keep');await h.add();await h.use('other');await h.add();
 h.button('Close Opus').click();assert.deepEqual(h.names(),['Sol 1','Sol 2']);assert.equal(h.modal.tabs.indexOf(h.modal.tab),1,'the open tab stays open');
 h.button('Close this tab').click();assert.equal(h.strip().hidden,true);assert.equal(h.modal.field.value,'Keep');assert.match(h.button('Change project').textContent!,/other/i);
 await h.modal.choose();assert.equal(h.several.length,0);assert.equal(h.sent[0].key,'other');
});
test('refused tabs keep their text and reason; the others continue their threads without a text',async()=>{
 const h=await tabsFixture([{1:{error:'Usage limit reached.'},2:{error:'T3 did not confirm delivery.',unconfirmed:true},3:{error:'Offline.'}},{1:{error:'Offline.'}},{}]);
 h.type('Compare');await h.existing('A');await h.add();await h.existing('B');await h.add();await h.existing('C');await h.add();await h.existing('D');h.button('Hide tabs').click();
 await h.modal.choose();assert.equal(h.modal.opened,true);assert.deepEqual(h.names(),['A','B','C','D']);assert.deepEqual(h.texts(),['','Compare','','Compare']);assert.equal(h.modal.field.value,'Compare');
 assert.equal(h.strip().querySelectorAll('.t3-send-tab-failed').length,3);assert.equal(h.detail().textContent,'Offline.');h.open(1);assert.equal(h.detail().textContent,'Usage limit reached.');h.open(2);assert.equal(h.detail().textContent,'T3 did not confirm delivery.');h.open(3);
 assert.equal(h.notices.at(-1),'Sent to 1 of 4 threads.\nC: T3 did not confirm delivery.');assert.ok(h.button('Send to 2 threads'));
 await h.modal.choose();assert.deepEqual(list(h.several[1],(item:any)=>item.destination.threadId),['B','D'],'an unconfirmed message is not sent again');
 assert.deepEqual(h.texts(),['','','','Compare']);await h.modal.choose();assert.deepEqual(list(h.several[2],(item:any)=>item.destination.threadId),['D']);
 assert.equal(h.sent.length,0);assert.equal(h.modal.opened,false);
 h.modal.open();h.open(0);h.type('Next');assert.deepEqual(h.texts(),['Next','Next','Next','Next'],'all tabs have the same text again');
});
test('a thread that is not available does not stop the other tabs',async()=>{
 const h=await tabsFixture();h.type('Compare');await h.add();h.gone.set('Gone','This thread was deleted.');await h.existing('Gone',{unavailable:true,detail:'This thread was deleted.'});
 await h.modal.choose();assert.equal(h.several[0].length,1);assert.equal(h.detail().textContent,'This thread was deleted.');assert.equal(h.notices.at(-1),'Sent to 1 of 2 threads.');assert.deepEqual(h.texts(),['','Compare']);
 h.button('Choose thread');h.modal.select('new');assert.equal(h.detail().hidden,true,'another choice removes the reason');
});
test('a refused group keeps all tabs and texts',async()=>{
 const h=await tabsFixture([Error('Another send is in progress.')]);h.type('One');await h.add();h.button('Same text in all tabs').click();h.type('Two');
 await h.modal.choose();assert.match(h.notices.at(-1)!,/Another send is in progress/);assert.equal(h.modal.opened,true);assert.deepEqual(list(h.modal.tabs,(tab:any)=>tab.text.prompt),['One','Two']);
});
test('Enter sends the tabs that have a text',async()=>{
 const h=await tabsFixture();h.type('One');await h.add();h.button('Same text in all tabs').click();h.type('');assert.ok(h.button('Send to 1 thread'));
 await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>[item.prompt,item.titleSuffix]),[['One','Opus 1']]);assert.equal(h.notices.at(-1),'Sent to 1 thread.');assert.deepEqual(h.threads(),[['existing','created-1'],['new',undefined]]);
 h.modal.open();assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.several.length,1,'nothing to send');
});
test('an existing thread keeps its own model in a new tab',async()=>{
 const h=await tabsFixture();h.type('Ask');await h.add();const label=()=>h.button('Choose model').textContent;assert.match(label()!,/Opus/);
 await h.existing('A');assert.match(label()!,/Sol/,'the model of the thread, not the copied one');
 h.modal.select('new');await h.settle();assert.match(label()!,/Opus/);
 h.modal.tab.overrides.modelSelection={instanceId:'claudeAgent',model:'opus'};await h.existing('A');assert.match(label()!,/Opus/,'a model that the user chose stays');
 h.modal.tab.overrides.modelSelection=undefined;await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>item.options.modelSelection?.model),['opus','sol']);
});
test('two tabs cannot send to the same thread',async()=>{
 const h=await tabsFixture();h.type('Ask');await h.existing('A');await h.add();await h.existing('B');await h.add();await h.existing('A');h.open(1);
 await h.modal.choose();assert.equal(h.several.length,0,'nothing is sent');assert.equal(h.modal.tabs.indexOf(h.modal.tab),2);assert.equal(h.detail().textContent,'An earlier tab already sends to this thread.');
 h.button('Close A 1').click();assert.equal(h.strip().querySelectorAll('.t3-send-tab-failed').length,0,'the other tab is gone');
 await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>item.destination.threadId),['B','A']);
});
test('files, skills and commands go only to the tabs that have them',async()=>{
 const h=await tabsFixture();h.host.searchFiles=async()=>['README.md'];const select=async(text:string)=>{h.type(text);await (text.includes('@')&&!text.includes('$')?fileSearchTick():new Promise(done=>setImmediate(done)));const event=new h.window.Event('keydown',{cancelable:true});Object.assign(event,{key:'Enter'});h.modal.field.dispatchEvent(event);};
 await h.add();await h.add();await h.use('other');h.open(1);h.modal.tab.overrides.modelSelection={instanceId:'codex',model:'sol'};h.open(0);
 await select('@README');await select(h.modal.field.value+'$rev');await h.modal.choose();
 assert.deepEqual(list(h.several[0],(item:any)=>item.options.context&&list(item.options.context.records,(record:any)=>record.kind)),[['mention','skill'],['mention'],undefined]);
 const other=await tabsFixture();await other.add();await other.use('other');other.type('/compact');await other.modal.choose();
 assert.deepEqual(list(other.several[0],(item:any)=>item.options.providerCommand),[undefined,'compact']);
});
test('a tab stays with the usual thread that it showed when the note uses another thread last',async()=>{
 const h=await tabsFixture([],{remembered:true});h.type('Ask');assert.deepEqual(h.threads(),[['default','checked']]);
 await h.add();assert.deepEqual(h.threads(),[['existing','checked'],['new',undefined]]);assert.equal(h.stored().tabs[0].thread.threadId,'checked');
 // The thread was not read yet when the tab got company.
 const slow=await tabsFixture([],{remembered:true});let read=(_value:any)=>{};slow.modal.close();slow.modal.tab.destination=undefined;slow.host.getDefaultDestination=()=>new Promise(resolve=>{read=resolve;});slow.modal.open();
 slow.modal.addTab();assert.deepEqual(slow.threads()[0],['default',undefined]);await new Promise(done=>setImmediate(done));read(continuation);await slow.settle();assert.deepEqual(slow.threads()[0],['existing','checked']);
});
test('a tab that was added and closed again leaves no choice behind',async()=>{
 const h=await tabsFixture();h.type('Later');await h.add();h.button('Close this tab').click();h.modal.close();assert.deepEqual(h.threads(),[['new',undefined]]);
 const next=await tabsFixture([],{composer:h.composer,remembered:true});assert.deepEqual(next.threads(),[['default','checked']]);assert.equal(next.modal.field.value,'Later');
});
test('in 1:1 mode, an earlier choice does not block the thread of the note',async()=>{
 const h=await tabsFixture();h.modal.select('new');h.type('Ask');h.modal.close();
 const next=await tabsFixture([],{composer:h.exports.restoredComposer(h.stored()),remembered:true,restriction:'This note keeps its thread.'});
 assert.deepEqual(next.threads(),[['default','checked']]);await next.modal.choose();assert.deepEqual(next.sent.map(item=>item.text),['Ask']);
});
test('each accepted message is stored before the next one is sent',async()=>{
 const between:any[]=[],h:any=await tabsFixture([{1:{error:'Refused.'}}],{beforeResult:()=>between.push(h.stored().tabs.map((tab:any)=>[tab.text,tab.thread?.threadId]))});
 h.type('Compare');await h.add();await h.add();await h.modal.choose();
 assert.deepEqual(between,[[['Compare',undefined],['Compare',undefined],['Compare',undefined]],[['','created-1'],['Compare',undefined],['Compare',undefined]],[['','created-1'],['Compare',undefined],['Compare',undefined]]]);
 assert.deepEqual(h.stored().tabs.map((tab:any)=>[tab.text,tab.thread?.threadId]),[['','created-1'],['Compare',undefined],['','created-2']]);assert.equal(h.modal.tabs[0].text,h.modal.tabs[2].text);
});
test('a refused text stays when the composer was opened again during the send',async()=>{
 let second:any;const h:any=await tabsFixture([{0:{error:'Refused.'}}],{beforeResult:index=>{if(!index){second=new h.exports.SendComposer(h.app,h.host,h.composer);second.open();}}});
 h.type('Own words');await h.add();h.button('Same text in all tabs').click();h.type('Second');await h.modal.choose();
 second.close();assert.deepEqual(h.texts(),['Own words','']);assert.deepEqual(h.stored().tabs.map((tab:any)=>tab.text),['Own words','']);
});
test('a sent text with an inserted note leaves a composer that was opened again during the send',async()=>{
 const h:any=await tabsFixture([],{noteContent:'Note body.',beforeResult:index=>{if(!index)new h.exports.SendComposer(h.app,h.host,h.composer).open();}});
 h.type('Ask');await h.add();h.button('Insert Synthetic.md contents into composer').click();await h.settle();await h.modal.choose();
 assert.match(h.several[0][0].prompt,/^Note body\.\n\nAsk$/);assert.deepEqual(h.texts(),['','']);
});
test('a text that left its tab while a choice was open does not come back',async()=>{
 const h=await tabsFixture();h.type('Sent earlier');let choose=(_key:string)=>{};h.host.chooseProject=()=>new Promise<string>(resolve=>{choose=resolve;});
 const change=h.modal.changeProject('other');h.composer.tab.text.prompt='';h.composer.view.refresh();choose('other');await change;await h.settle();
 assert.deepEqual(h.texts(),['']);assert.equal(h.modal.field.value,'');h.modal.close();assert.deepEqual(h.texts(),['']);
});
test('a file reference stays with the project where it was chosen when the composer opens again',async()=>{
 const h=await tabsFixture();h.host.searchFiles=async()=>['README.md'];h.type('@README');await fileSearchTick();const enter=new h.window.Event('keydown',{cancelable:true});Object.assign(enter,{key:'Enter'});h.modal.field.dispatchEvent(enter);
 await h.add();await h.use('other');h.modal.close();
 const next=await tabsFixture([],{composer:h.composer});await next.modal.choose();
 assert.deepEqual(list(next.several[0],(item:any)=>[item.projectKey,Boolean(item.options.context)]),[['project',true],['other',false]]);
});
test('Enter and the button read a thread and its models again after a time without a connection',async()=>{
 const h=await tabsFixture([],{gone:{A:'Offline.'}}),{getModels}=h.host;await h.existing('A');h.type('Ask');h.modal.close();
 h.host.getModels=async()=>{throw Error('Offline.');};Object.assign(h.modal.tab,{recheck:true,modelLoadKey:undefined});h.modal.open();await h.settle();assert.equal(h.detail().textContent,'Offline.');assert.match(h.modal.tab.modelError,/Offline/);
 assert.equal(h.button('Send message').disabled,false,'only a new read can tell');await h.modal.choose();assert.equal(h.sent.length,0);assert.match(h.notices.at(-1)!,/Offline/);
 h.gone.clear();h.host.getModels=getModels;await h.modal.choose();assert.deepEqual(h.sent.map(item=>item.text),['Ask']);
});

/** The panel for one response of a note that has two tabs. */
async function responseFixture(locked=false){
 const steered={...continuation,responseId:'reply'},h=await tabsFixture(),note=h.exports.noteComposer('First');h.modal.close();
 const tab=(threadId:string,text:any)=>h.exports.createTab({target:'existing',chosen:true,projectKey:'project',destination:{threadId,projectKey:'project',label:threadId},text});
 Object.assign(note,{tabs:[tab('A',note.tab.text),tab('B',locked?note.tab.text:h.exports.emptyText('Second'))],locked});note.tab=note.tabs[0];
 h.host.getDefaultDestination=async()=>steered;h.host.steering=true;h.host.saveComposer=()=>{};
 const modal:any=new h.exports.SendComposer(h.app,h.host,h.exports.oneTab(note,true));modal.open();
 const settle=async()=>{await Promise.all(modal.tabs.map((item:any)=>item.modelReady));await new Promise(done=>setImmediate(done));};await settle();
 const press=async(label:string)=>{Array.from(modal.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>el.getAttribute('aria-label')===label)!.click();await settle();};
 return {...h,note,modal,press,settle,type:(text:string)=>{modal.field.value=text;modal.field.dispatchEvent(new h.window.Event('input'));},
  state:()=>list(note.tabs,(item:any)=>[item.text.prompt,item.target,item.destination?.threadId])};
}
test('the panel for one response has no plus and does not change the tabs of the note',async()=>{
 const h=await responseFixture();assert.equal(h.modal.tabs.length,1);assert.equal(h.modal.contentEl.querySelector('[aria-label="Add a thread"]').hidden,true);
 h.type('About the reply');await h.press('Add a thread');assert.equal(h.modal.tabs.length,1);h.modal.close();
 assert.deepEqual(h.state(),[['About the reply','existing','A'],['Second','existing','B']]);
});
test('the panel for one response leaves the only tab of a note as it is, with the text behind its lock',async()=>{
 const h=await responseFixture(),[only]=h.note.tabs;h.modal.close();only.kept=h.exports.emptyText('Two');Object.assign(h.note,{tabs:[only],tab:only,locked:true});
 const modal:any=new h.exports.SendComposer(h.app,h.host,h.exports.oneTab(h.note,true));modal.open();await new Promise(done=>setImmediate(done));
 const plus=modal.contentEl.querySelector('[aria-label="Add a thread"]');assert.equal(plus.hidden,true);plus.click();modal.close();
 assert.deepEqual([h.state(),h.note.tab===only,only.kept.prompt],[[['First','existing','A']],true,'Two']);
});
test('a text from the panel for one response stays when the lock opens, also after a send',async()=>{
 const h=await responseFixture(true),keep=()=>{for(const [index,item] of h.note.tabs.entries())item.kept=h.exports.emptyText(['One','Two'][index]);},unlock=async()=>{
  const next:any=new h.exports.SendComposer(h.app,{...h.host,steering:false},h.note);next.open();await Promise.all(next.tabs.map((item:any)=>item.modelReady));next.toggleLock();next.close();return h.state().map(([text]:any)=>text);
 };
 keep();h.type('A new question');h.modal.close();assert.deepEqual(await unlock(),['A new question','A new question']);
 const sent=await responseFixture(true);for(const [index,item] of sent.note.tabs.entries())item.kept=sent.exports.emptyText(['First','Two'][index]);
 await sent.modal.choose();assert.deepEqual(sent.sent.map((item:any)=>item.text),['First']);assert.deepEqual(list(sent.note.tabs,(item:any)=>[item.text.prompt,item.kept?.prompt]),[['',undefined],['','Two']],'only the sent words are gone');
});
test('a text that goes behind the lock while one response is asked about is not lost',async()=>{
 const h=await responseFixture(),{sendChat}=h.host;let next:any;
 h.host.sendChat=async(...args:any[])=>{next=new h.exports.SendComposer(h.app,{...h.host,steering:false},h.note);next.open();next.toggleLock();return sendChat(...args);};
 await h.modal.choose();assert.deepEqual(h.sent.map((item:any)=>item.text),['First']);
 next.toggleLock();assert.deepEqual(h.state().map(([text]:any)=>text),['','Second']);
});
for(const [panel,closed] of [['the composer','before'],['the panel for one response','before'],['the panel for one response','after']])test(`a text behind the lock stays when ${panel} sends the shared text, with the other tab closed ${closed} that`,async()=>{
 const h=await tabsFixture(),{exports}=h,response=panel!=='the composer';h.type('Hidden');await h.add();h.modal.toggleLock();h.type('Shared');h.modal.toggleLock();
 if(closed==='before')h.button('Close this tab').click();h.modal.close();
 if(response){h.host.getDefaultDestination=async()=>({...continuation,responseId:'reply'});h.host.steering=true;h.setAllowed(false);}
 const modal:any=new exports.SendComposer(h.app,h.host,response?exports.oneTab(h.composer,true):h.composer);modal.open();await new Promise(done=>setImmediate(done));
 assert.equal(modal.contentEl.querySelector('[aria-label="Add a thread"]').hidden,response);await modal.choose();assert.deepEqual(h.sent.map((item:any)=>item.text),['Shared']);
 h.setAllowed(true);h.host.steering=false;if(closed==='after'){const later:any=new exports.SendComposer(h.app,h.host,h.composer);later.open();later.contentEl.querySelector('[aria-label="Close this tab"]').click();later.close();}
 const next=await tabsFixture([],{composer:exports.restoredComposer(h.stored())});assert.deepEqual(next.texts(),['']);await next.add();next.modal.toggleLock();assert.deepEqual(next.texts(),['Hidden','']);
});
test('a message that comes back for another thread does not enter the panel for one response',async()=>{
 const h=await responseFixture(),{note}=h;h.type('');note.tabs[1].text=h.exports.emptyText('For B');note.tab=note.tabs[1];note.view.refresh();
 assert.equal(h.modal.field.value,'');await h.modal.choose();assert.equal(h.sent.length,0);
 h.type('For the reply');assert.deepEqual(h.state().map(([text]:any)=>text),['For the reply','For B']);
});
for(const chosen of [false,true])test(`a message that comes back closes an empty panel for one response of a note with ${chosen?'a chosen':'the usual'} thread`,async()=>{
 const h=await responseFixture(),[{destination}]=h.note.tabs,values:any={},composers=new h.exports.NoteComposers({load:(key:string)=>values[key],save:(key:string,value:unknown)=>{values[key]=value;}});h.modal.close();h.setAllowed(false);
 const open=async(one:any)=>{const modal:any=new h.exports.SendComposer(h.app,h.host,one);modal.open();await new Promise(done=>setImmediate(done));return modal;};
 for(const [threadId,newThread] of [['B',false],['checked',false],['refused',true]] as const){
  const path=threadId+'.md',note=composers.get(path);if(chosen)Object.assign(note.tab,{target:'existing',chosen:true,destination});
  const back=()=>composers.undelivered(path,{text:'Came back',threadId,projectKey:'other',newThread}),empty=await open(h.exports.oneTab(note,true));back();assert.equal(empty.opened,false);await empty.choose();assert.equal(h.sent.length,0);
  assert.deepEqual([note.tab.text.prompt,note.tab.target,note.tab.destination?.threadId],['Came back',newThread?'new':'existing',newThread?undefined:threadId],'the message keeps its own thread');
  note.tab.text=h.exports.emptyText();const typed=await open(h.exports.oneTab(note,true));typed.field.value='A question';typed.field.dispatchEvent(new h.window.Event('input'));back();
  assert.deepEqual([typed.opened,typed.field.value],[true,'A question'],'a panel with a text stays');typed.close();
 }
});
test('a panel for one thread shows the text of its note after an earlier send ends',async()=>{
 const h=await responseFixture();assert.equal(h.modal.field.value,'First');
 h.exports.clearSent(h.note,new Map([[h.note.tabs[0],'First']]));h.note.view.refresh();assert.equal(h.modal.field.value,'');
 h.type('Next');assert.equal(h.note.tabs[0].text.prompt,'Next');
 h.note.tabs[0].text=h.exports.emptyText('Returned');h.note.view.refresh();assert.equal(h.modal.field.value,'Returned');h.type('Edited');assert.equal(h.note.tabs[0].text.prompt,'Edited');
});
test('a tab that steers a reply does that while the panel is open, and keeps its thread afterwards',async()=>{
 const h=await tabsFixture([],{remembered:true});h.modal.close();h.host.getDefaultDestination=async()=>({...continuation,responseId:'reply'});h.modal.open();await h.settle();
 h.type('Ask');await h.add();h.button('Same text in all tabs').click();h.type('Only the new thread');h.open(0);h.type('');await h.modal.choose();
 assert.deepEqual([h.stored().tabs[0].target,h.stored().tabs[0].thread.threadId],['existing','checked']);
 // The note used the new thread last.
 h.host.getDefaultDestination=async()=>({...continuation,threadId:'created-1'});
 const next:any=new h.exports.SendComposer(h.app,h.host,h.composer);assert.deepEqual(list(next.tabs,(tab:any)=>[tab.target,tab.destination.threadId,tab.destination.responseId]),[['existing','checked',undefined],['existing','created-1',undefined]]);
 const both=await tabsFixture([],{remembered:true});both.modal.close();both.host.getDefaultDestination=async()=>({...continuation,responseId:'reply'});both.modal.open();await both.settle();both.type('Ask');await both.add();await both.modal.choose();
 assert.equal(both.several[0][0].destination.responseId,'reply');
});
test('a file reference stays in its project when only one tab is left',async()=>{
 const h=await tabsFixture();h.host.searchFiles=async()=>['README.md'];h.type('@README');await fileSearchTick();const event=new h.window.Event('keydown',{cancelable:true});Object.assign(event,{key:'Enter'});h.modal.field.dispatchEvent(event);
 assert.equal(h.modal.resolvedOptions().context.records.length,1);
 await h.add();await h.use('other');h.button('Close Opus').click();assert.equal(h.modal.tabs.length,1);await h.modal.choose();assert.equal(h.sent[0].key,'other');assert.equal(h.sent[0].options.context,undefined);
});
test('one tab that is left after a refused send is not a choice for later messages',async()=>{
 const h=await tabsFixture([{1:{error:'Offline.'}}]);h.type('Compare');await h.add();await h.modal.choose();assert.equal(h.modal.opened,true);
 await h.settle();h.button('Close Sol').click();assert.equal(h.modal.tabs.length,1);await h.modal.choose();assert.equal(h.several.length,2);assert.equal(h.modal.tab.chosen,false);assert.equal(h.stored(),null);
});
test('Enter reads the models again after an incomplete answer, but not for a chosen model',async()=>{
 const h=await tabsFixture(),{getModels}=h.host;let reads=0;const load=async(selection:boolean)=>{h.host.getModels=async(...args:any[])=>{reads++;const result=await getModels(...args);return selection?result:{...result,selection:undefined};};};
 await load(false);h.modal.tab.modelLoadKey=undefined;h.modal.onOpen();await h.settle();assert.match(h.modal.tab.modelError,/selected model/);
 h.type('Ask');await load(true);const before=reads;h.modal.tab.overrides.modelSelection={instanceId:'codex',model:'sol'};await h.modal.readDestination(h.modal.tab);assert.equal(reads,before);
 h.modal.tab.overrides.modelSelection=undefined;await h.modal.choose();assert.equal(reads,before+1);assert.equal(h.sent.length,1);
});
async function workspaceFixture(workspaces:Record<string,string|undefined>={project:'local',other:undefined}){
 const h=await tabsFixture([],{workspaces}),button=()=>h.button('Choose workspace');
 return {...h,workspace:button,label:()=>button().hidden?undefined:button().textContent,
  choose:(title:string)=>{button().getBoundingClientRect=()=>({left:0,bottom:0}) as DOMRect;button().click();const menu=h.menus.at(-1);menu.items.find((item:any)=>item.title===title).run();return list(menu.items,(item:any)=>[item.title,item.checked]);}};
}
test('the workspace button shows the default of T3 and changes it for one new thread',async()=>{
 const h=await workspaceFixture();h.type('Ask');assert.equal(h.label(),'Current checkout');
 assert.deepEqual(h.choose('New worktree'),[['Current checkout',true],['New worktree',false]]);assert.equal(h.label(),'New worktree');assert.equal(h.stored().tabs[0].workspace,'worktree');
 await h.modal.choose();assert.equal(h.sent[0].target,'new');assert.equal(h.sent[0].options.workspace,'worktree');
 const usual=await workspaceFixture({project:'worktree'});usual.type('Ask');assert.equal(usual.label(),'New worktree');await usual.modal.choose();
 assert.equal('workspace' in usual.sent[0].options,false,'without a choice, T3 decides when the message arrives');
});
test('the workspace button is only for a new thread in a repository',async()=>{
 const h=await workspaceFixture();h.type('Ask');h.choose('New worktree');
 await h.existing('Harbour docs');assert.equal(h.label(),undefined);await h.modal.choose();assert.equal('workspace' in h.sent[0].options,false);
 h.modal.open();await h.settle();h.modal.select('new');await h.settle();h.choose('New worktree');
 await h.use('other');assert.equal(h.label(),undefined,'this project has no repository');assert.equal(h.modal.tab.overrides.workspace,undefined);
 await h.use('project');assert.equal(h.label(),'Current checkout','a change of the project ends the choice');
});
test('a choice from before goes when the project has no repository any more',async()=>{
 const workspaces:Record<string,string|undefined>={project:'local'},h=await workspaceFixture(workspaces);h.type('Ask');h.choose('New worktree');h.modal.close();
 workspaces.project=undefined;h.modal.tab.modelLoadKey=undefined;h.modal.open();await h.settle();
 assert.equal(h.label(),undefined);await h.modal.choose();assert.equal('workspace' in h.sent[0].options,false);
});
test('each tab has its own workspace, and plus copies the one of the open tab',async()=>{
 const h=await workspaceFixture();h.type('Compare');h.choose('New worktree');await h.add();assert.equal(h.label(),'New worktree');
 await h.add();h.choose('Current checkout');h.open(0);assert.equal(h.label(),'New worktree');h.button('Hide tabs').click();assert.equal(h.label(),undefined,'one text for all tabs has no buttons of one tab');
 await h.modal.choose();assert.deepEqual(list(h.several[0],(item:any)=>item.options.workspace),['worktree','worktree','local']);
 assert.equal(h.stored().tabs.some((tab:any)=>tab.workspace),false,'the threads have their workspace now');
});
test('the workspace button waits for a send, and a failed read leaves the choice to T3',async()=>{
 const h=await workspaceFixture();h.setBusy(true);assert.equal(h.workspace().disabled,true);h.setBusy(false);assert.equal(h.workspace().disabled,false);
 const lost=await tabsFixture(),{getModels}=lost.host;lost.host.getModels=async(...args:any[])=>{const workspace=Promise.reject(Error('Offline'));workspace.catch(()=>{});return {...await getModels(...args),workspace};};
 lost.modal.tab.modelLoadKey=undefined;lost.modal.onOpen();await lost.settle();assert.equal(lost.button('Choose workspace').hidden,true);assert.equal(lost.modal.tab.modelError,undefined);
});
test('note composer Choose model toggles the picker only while focused, including via command palette and folded tabs',async()=>{
 const h=await tabsFixture();const picker=()=>h.document.querySelector('.t3-model-picker');
 let activeEl:any=h.document.body;
 Object.defineProperty(h.document,'activeElement',{get:()=>activeEl,configurable:true});
 const origFocus=h.window.HTMLElement.prototype.focus;
 h.window.HTMLElement.prototype.focus=function(this:any){activeEl=this;origFocus?.call(this);this.dispatchEvent(new h.window.Event('focusin',{bubbles:true}));};
 const focus=(el:HTMLElement)=>{el.focus();};
 focus(h.modal.field);
 assert.equal(h.modal.canChooseModel,true);assert.equal(picker(),null);
 h.modal.toggleModelPicker();await h.settle();
 assert.ok(picker(),'opens model picker');assert.equal(h.modal.canChooseModel,true,'stays available to close');
 h.modal.toggleModelPicker();await h.settle();
 assert.equal(picker(),null,'closes model picker');assert.equal(h.document.activeElement,h.modal.field,'returns cursor to message box');

 // Clicking into the note editor disables the command so Cmd+M keeps its normal note behavior.
 const editorInput=h.document.createElement('div');editorInput.tabIndex=0;editorInput.className='cm-content';h.document.body.appendChild(editorInput);
 focus(editorInput);
 assert.equal(h.modal.canChooseModel,false,'inactive while editing note');

 // Opening Obsidian command palette from the composer preserves composer focus ownership,
 // whereas opening it from the note editor does not.
 const palette=h.document.createElement('div');palette.className='modal-container';
 const prompt=h.document.createElement('input');prompt.className='prompt-input';palette.appendChild(prompt);h.document.body.appendChild(palette);
 focus(prompt);
 assert.equal(h.modal.canChooseModel,false,'still inactive when command palette opened from note');
 focus(h.modal.field);
 focus(prompt);
 assert.equal(h.modal.canChooseModel,true,'remains available when command palette opened from composer');

 // Folded multi-tab composer unfolds cleanly and opens the picker.
 focus(h.modal.field);await h.add();h.button('Hide tabs').click();
 assert.equal(h.button('Choose model').hidden,true);assert.equal(h.modal.canChooseModel,true);
 h.modal.toggleModelPicker();await h.settle();
 assert.equal(h.button('Choose model').hidden,false,'unfolds composer');assert.ok(picker(),'opens model picker after unfolding');
 h.modal.toggleModelPicker();await h.settle();assert.equal(picker(),null);

 // Busy or closed composer disables the command.
 h.setBusy(true);assert.equal(h.modal.canChooseModel,false,'inactive while busy');h.setBusy(false);
 assert.equal(h.modal.canChooseModel,true);
 h.modal.close();assert.equal(h.modal.canChooseModel,false,'inactive after close');
});
