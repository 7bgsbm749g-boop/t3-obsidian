import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const compiled=build({stdin:{contents:"export * from './src/conversations/chat-ui'; export {ProjectCreationCancelled} from './src/projects/project-create-ui'; export {RequestDeliveryError} from './src/app/bridge';",resolveDir:process.cwd(),sourcefile:'chat-ui-fixture.ts'},bundle:true,platform:'node',format:'cjs',write:false});
interface FixtureOptions {automatic?:boolean;remembered?:boolean;steering?:boolean;busy?:boolean;restriction?:string;noteContent?:string|(()=>Promise<string>);drafts?:string[];contextLabel?:string}
async function fixture({automatic=false,remembered=false,steering=false,busy=false,restriction='',noteContent,drafts,contextLabel}:FixtureOptions={}){
 const {document,window}=parseHTML('<html><body></body></html>'),modals:any[]=[],notices:string[]=[],sent:any[]=[],checks:any[]=[],previews:string[]=[],preparing:string[]=[];
 const proto=window.HTMLElement.prototype as any;
 proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};proto.createSvg=function(tag:string,o:any={}){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};proto.createDiv=function(o:any){return this.createEl('div',o);};proto.createSpan=function(o:any){return this.createEl('span',o);};proto.empty=function(){this.replaceChildren();};proto.setText=function(t:string){this.textContent=t;};proto.setRangeText=function(text:string,start:number,end:number){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
 class Modal{titleEl=document.createElement('h2');contentEl=document.createElement('div');modalEl=document.createElement('div');constructor(public app:any){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.titleEl,this.contentEl);}open(){modals.push(this);document.body.append(this.modalEl);(this as any).onOpen?.();}close(){this.modalEl.remove();(this as any).onClose?.();}onOpen(){}onClose(){}setPlaceholder(){}}
 class Component{
  private listeners:Array<()=>void>=[];
  load(){}
  unload(){for(const dispose of this.listeners)dispose();}
  registerDomEvent(target:EventTarget,event:string,listener:EventListener){target.addEventListener(event,listener);this.listeners.push(()=>target.removeEventListener(event,listener));}
 }
 proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
 const module={exports:{} as any};runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{Modal,FuzzySuggestModal:Modal,Component,Platform:{isMacOS:false},setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);},Notice:class{constructor(t:string){notices.push(t);}}}:require(id),document,window,HTMLElement:window.HTMLElement,Event:window.Event,setTimeout,clearTimeout,performance,AbortController,DOMException,URL,URLSearchParams,Buffer,structuredClone,crypto:globalThis.crypto});
 const listeners=new Set<()=>void>();let pick:any,fail=false;
 const host:any={steering,...(contextLabel?{contextLabel}:{}),...(drafts?{draftChanged:(text:string)=>{drafts.push(text);}}:{}),...(noteContent!==undefined?{getNoteContent:typeof noteContent==='function'?noteContent:async()=>noteContent}:{}),get busy(){return busy;},onBusyChange:(f:any)=>{listeners.add(f);return ()=>listeners.delete(f);},getThreadChoiceRestriction:()=>restriction||undefined,getNotePath:()=> 'Synthetic.md',getDefaultProjectKey:()=> 'project',getProjectName:(key:string)=>key??'Synthetic',getTargetDescription:()=> 'Synthetic',getProjectChoices:()=>[{key:'other',label:'Other'}],getDefaultThread:()=>remembered?'previous':undefined,getAlternativeProjectKey:()=> 'project',getDefaultDestination:(key:string,signal:AbortSignal)=>new Promise(resolve=>{checks.push({key,signal,resolve});}),beginPreparing:()=>{preparing.push('show');return ()=>preparing.push('clear');},beginSend:()=>{previews.push('show');return ()=>previews.push('clear');},getInlineDefaults:()=>({enabled:true}),composerActivity:()=>undefined,chooseExisting:async(_key:any,choose:any,back:any)=>{pick={choose,back};},getModels:async()=>({selection:{instanceId:'provider',model:'model'},models:[{selection:{instanceId:'provider',model:'model'},label:'Model',provider:'Provider',driver:'codex',options:[{id:'reasoning',label:'Reasoning',type:'select',options:[{id:'low',label:'Low',isDefault:true},{id:'high',label:'High'}]}],commands:[{name:'compact',description:'Compact context'}],skills:[{name:'review',path:'/skills/review/SKILL.md',description:'Review the changes'}]}]}),sendChat:async(text:string,key:string,resolve:any,destination:any)=>{sent.push({text,key,destination,options:resolve(),target:'existing'});if(fail)throw Error('Synthetic failure');},sendToNew:async(text:string,key:string,resolve:any)=>{sent.push({text,key,options:resolve(),target:'new'});if(fail)throw Error('Synthetic failure');}};
 window.SVGElement.prototype.createSvg=proto.createSvg;
 const app={workspace:{getLeavesOfType:()=>[],getActiveViewOfType:()=>undefined}};
 const opening=automatic?module.exports.openNoteSendFlow(app,host):Promise.resolve(new module.exports.SendComposer(app,host).open());await Promise.resolve();
 const modal=modals.at(-1);const button=(label:string)=>Array.from(modal.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>(el.getAttribute('aria-label')??document.getElementById(el.getAttribute('aria-labelledby')??'')?.textContent)===label)!;
 return {app,exports:module.exports,host,opening,modal,modals,document,window,checks,sent,notices,previews,preparing,listeners,button,pick:()=>pick,setFail:(v:boolean)=>{fail=v;},setBusy:(v:boolean)=>{busy=v;for(const f of listeners)f();},type:(text:string)=>{modal.field.value=text;modal.field.dispatchEvent(new window.Event('input'));},enter:()=>{const event=new window.Event('keydown',{cancelable:true});Object.assign(event,{key:'Enter'});modal.field.dispatchEvent(event);return event;}};
}
const continuation={label:'Previous title',threadId:'checked',projectKey:'project',detail:'Previous title · Idle'};
test('one composer defaults to new thread, has real switches, and sends only a typed ask',async()=>{
 const h=await fixture();assert.equal(h.checks.length,0);assert.match(h.button('Choose thread').textContent!,/New thread/);assert.equal(h.modal.contentEl.querySelectorAll('textarea').length,1);
 assert.equal(h.button('Composer mode').getAttribute('aria-checked'),'true');assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);h.type('Ask');await h.modal.choose();assert.equal(h.sent.length,1);assert.equal(h.sent[0].target,'new');assert.equal(h.sent[0].text,'Ask');assert.deepEqual(h.preparing,['show','clear']);
});
test('picker only selects a destination; submission uses its exact identity and typed ask',async()=>{
 const h=await fixture();h.type('Explain this.');await h.modal.pickExisting();assert.equal(h.sent.length,0);h.pick().choose(continuation);
 assert.match(h.button('Choose thread').textContent!,/Previous title/);assert.equal(h.modal.field.value,'Explain this.');assert.equal(h.sent.length,0);await h.modal.choose();assert.equal(h.sent[0].destination.threadId,'checked');assert.equal(h.sent[0].text,'Explain this.');
});
test('picker cancellation retains the draft, switches, model and destination',async()=>{
 const h=await fixture();h.type('Keep this');h.button('Composer mode').click();h.modal.overrides.modelSelection={instanceId:'p',model:'m'};await h.modal.pickExisting();h.pick().back();
 assert.equal(h.modal.field.value,'Keep this');assert.equal(h.modal.target,'new');assert.equal(h.sent.length,0);assert.equal(h.modal.overrides.inline.enabled,false);assert.equal(h.modal.overrides.modelSelection.model,'m');
});
test('previous-thread choice checks identity and waits for the selected result only on Send',async()=>{
 const h=await fixture({remembered:true});h.type('Ask');assert.equal(h.checks.length,1);const work=h.modal.choose();assert.equal(h.sent.length,0);assert.deepEqual(h.previews,['show']);h.checks[0].resolve(continuation);await work;assert.equal(h.sent[0].destination.threadId,'checked');assert.deepEqual(h.previews,['show','clear']);
});
test('new thread does not wait on a previous check and late data cannot change the route',async()=>{
 const h=await fixture({remembered:true});h.type('Ask');h.modal.select('new');assert.equal(h.checks[0].signal.aborted,true);h.checks[0].resolve(continuation);await h.modal.ready;await h.modal.choose();assert.equal(h.sent[0].target,'new');
});
test('redraw coalesces checks and project changes cancel old identity without losing text',async()=>{
 const h=await fixture({steering:true});h.type('Retain');h.modal.onOpen();await Promise.resolve();assert.equal(h.checks.length,1);h.modal.projectKey='other';h.modal.onOpen();await Promise.resolve();assert.equal(h.checks[0].signal.aborted,true);assert.equal(h.modal.field.value,'Retain');h.checks[1].resolve({...continuation,projectKey:'other'});await h.modal.ready;assert.equal(h.modal.destination.projectKey,'other');h.modal.close();
});
test('close before a deferred check cancels host work and late replies cannot reopen',async()=>{
 const h=await fixture({steering:true});h.modal.close();await h.modal.ready;assert.equal(h.checks[0].signal.aborted,true);h.checks[0].resolve(continuation);await Promise.resolve();assert.equal(h.modal.opened,false);assert.equal(h.sent.length,0);
});
test('busy changes and duplicate submissions cannot dispatch twice or lose a draft',async()=>{
 const h=await fixture({steering:true,busy:true});h.type('Keep');assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);h.setBusy(false);const work=h.modal.choose();await h.modal.choose();h.setBusy(true);h.setBusy(false);assert.equal(h.button('Send message').disabled,true);h.checks[0].resolve(continuation);await work;assert.equal(h.sent.length,1);assert.equal(h.listeners.size,0);
});
test('unavailable previous thread cannot submit, but New thread is still available',async()=>{
 const h=await fixture({steering:true});h.type('Ask');h.checks[0].resolve({label:'Unavailable',unavailable:true,detail:'Missing thread'});await h.modal.ready;assert.equal(h.button('Send message').disabled,true);await h.modal.choose();assert.equal(h.sent.length,0);assert.match(h.notices[0],/Missing thread/);h.modal.select('new');await h.modal.choose();assert.equal(h.sent[0].target,'new');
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
 const h=await fixture();h.type('Question');h.modal.overrides.modelSelection={instanceId:'p',model:'chosen',options:[{id:'effort',value:'high'}]};h.modal.onOpen();assert.match(h.button('Choose model').textContent!,/chosen/);await h.modal.choose();assert.equal(h.sent[0].options.modelSelection.model,'chosen');assert.equal(h.sent[0].text,'Question');
});
test('failed sends restore the exact draft and choices for correction',async()=>{
 const h=await fixture();h.type('Keep me');h.button('Composer mode').click();h.setFail(true);await h.modal.choose();assert.equal(h.modal.opened,true);assert.equal(h.modal.field.value,'Keep me');assert.equal(h.modal.overrides.inline.enabled,false);assert.match(h.notices[0],/Synthetic failure/);h.modal.close();
});
test('1:1 restrictions keep continuation and inline switches but block destination changes',async()=>{
 const h=await fixture({remembered:true,restriction:'1:1 mode keeps the linked thread.'});assert.equal(h.button('Choose thread').disabled,true);assert.equal(h.button('Change project').disabled,true);assert.equal(h.button('Composer mode').disabled,false);h.checks[0].resolve(continuation);await h.modal.ready;h.type('Ask');await h.modal.choose();assert.equal(h.sent[0].destination.threadId,'checked');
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
 const h=await fixture({steering:true});h.checks[0].resolve({...continuation,preparation:{thread:{id:'checked',projectId:'p'}}});await h.modal.ready;h.type('Ask');await h.modal.choose();assert.equal(h.sent[0].destination.preparation,undefined);
});

test('project choice clears the old destination and model while retaining the question',async()=>{
 const h=await fixture();h.type('Retain my question');h.modal.overrides.modelSelection={instanceId:'p',model:'old'};await h.modal.pickExisting();h.pick().choose(continuation);
 h.button('Change project').click();h.modals.at(-1).onChooseItem({key:'other',label:'Other'});
 assert.equal(h.modal.projectKey,'other');assert.equal(h.modal.target,'new');assert.equal(h.modal.overrides.modelSelection,undefined);assert.equal(h.modal.field.value,'Retain my question');assert.equal(h.sent.length,0);
});
test('model picker loads the selected machine catalog and applies a model without sending',async()=>{
 const h=await fixture();h.type('Keep this question');
 const anchor=h.button('Choose model');await h.modal.chooseModel(anchor);
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 assert.ok(picker.querySelector('[aria-label="Search models"]'));
 const high=picker.querySelector<HTMLButtonElement>('[aria-label="High"]')!;
 high.click();await Promise.resolve();
 assert.equal(h.modal.field.value,'Keep this question');assert.equal(h.sent.length,0);
 assert.match(anchor.textContent!,/High/);
 await h.modal.choose();
 assert.equal(h.sent[0].options.modelSelection.instanceId,'provider');
 assert.equal(h.sent[0].options.modelSelection.options[0].value,'high');
 assert.equal(picker.isConnected,false);
});
test('reset uses the destination model and changing thread closes its picker',async()=>{
 const h=await fixture();h.modal.overrides.modelSelection={instanceId:'other',model:'changed'};
 await h.modal.chooseModel(h.button('Choose model'));
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('[aria-label="Use destination default"]')!.click();await Promise.resolve();
 assert.equal(h.modal.overrides.modelSelection,undefined);
 assert.match(h.button('Choose model').textContent!,/^Model/);
 await h.modal.pickExisting();assert.equal(picker.isConnected,false);
 h.pick().choose(continuation);h.type('Ask');await h.modal.choose();
 assert.equal(h.sent[0].options.modelSelection.model,'model');
});
test('a model override can be cleared when the destination model is unknown',async()=>{
 const h=await fixture(),{models}=await h.host.getModels();
 h.host.getModels=async()=>({models});
 h.modal.modelLoadKey=undefined;h.modal.onOpen();await h.modal.modelReady;
 h.host.getModels=async()=>{throw Error('Temporarily offline');};
 await h.modal.chooseModel(h.button('Choose model'));
 const picker=h.document.querySelector('[aria-label="Model for this send"]')!;
 picker.querySelector<HTMLButtonElement>('.t3-model-picker-model')!.click();await Promise.resolve();
 assert.equal(h.modal.overrides.modelSelection.model,'model');
 picker.querySelector<HTMLButtonElement>('[aria-label="Use destination default"]')!.click();await Promise.resolve();
 assert.equal(h.modal.overrides.modelSelection,undefined);
 assert.equal(h.sent.length,0);h.modal.close();
});
test('closing during existing-thread discovery aborts its route and ignores a late choice',async()=>{
 const h=await fixture();let signal:AbortSignal|undefined,release!:()=>void,choose:any;
 h.host.chooseExisting=async(_key:any,selected:any,_back:any,selectedSignal:any)=>{signal=selectedSignal;choose=selected;await new Promise<void>(resolve=>{release=resolve;});};
 const picking=h.modal.pickExisting();h.modal.close();assert.equal(signal!.aborted,true);choose(continuation);release();await picking;assert.equal(h.modal.opened,false);assert.equal(h.sent.length,0);
});

test('closing synchronously before the deferred check avoids starting network work',async()=>{
 const h=await fixture();let calls=0;h.host.steering=true;h.host.getDefaultDestination=async()=>{calls++;return continuation;};
 const modal=new h.exports.SendComposer(h.app,h.host);modal.open();modal.close();await modal.ready;assert.equal(calls,0);assert.equal(h.sent.length,0);
});
test('a running response keeps its presentation policy and disables conflicting switches',async()=>{
 const h=await fixture({steering:true});h.checks[0].resolve({...continuation,responseId:'active-response'});await h.modal.ready;
 assert.equal(h.button('Composer mode').disabled,true);assert.equal(h.modal.contentEl.querySelector('.t3-send-format'),null);assert.match(h.button('Composer mode').getAttribute('aria-description')??'',/keeps its streaming choices/);h.modal.close();
});

test('a response-derived project updates the visible selector without losing its draft',async()=>{
 const h=await fixture({steering:true});h.type('Keep the active response context');h.modal.projectKey=undefined;
 h.checks[0].resolve({...continuation,projectKey:'response-project'});await h.modal.ready;
 assert.equal(h.modal.projectKey,'response-project');assert.match(h.button('Change project').textContent!,/response-project/);assert.equal(h.modal.field.value,'Keep the active response context');h.modal.close();
});

test('opening resolves the actual default model and renders its provider glyph without opening a picker',async()=>{
 const h=await fixture();await h.modal.modelReady;
 assert.match(h.button('Choose model').textContent!,/Model/);
 assert.ok(h.button('Choose model').querySelector('svg path'));assert.equal(h.button('Choose model').querySelector('[data-icon="sparkles"]'),null);
});
test('thread state stays on its control and ordinary selection adds no status footer',async()=>{
 const h=await fixture();await h.modal.pickExisting();h.pick().choose({...continuation,status:'Running'});await h.modal.modelReady;
 assert.equal(h.button('Choose thread').dataset.state,'running');assert.match(h.button('Choose thread').title,/Running/);
 assert.equal(h.modal.contentEl.querySelector('.t3-send-detail').hidden,true);
});
test('suggestion Enter chooses a real catalog skill without dispatch; submission freezes its context',async()=>{
 const h=await fixture();await h.modal.modelReady;
 const input=h.modal.field;
 h.type('$rev');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(input.getAttribute('aria-expanded'),'true');assert.match(h.modal.contentEl.textContent!,/Review the changes/);
 h.enter();
 assert.equal(input.value,'$review ');assert.equal(h.sent.length,0);await h.modal.choose();
 assert.equal(h.sent[0].options.context.records[0].kind,'skill');assert.equal(h.sent[0].options.context.records[0].path,'/skills/review/SKILL.md');
});
test('file suggestions search the chosen project and ignore a result after close',async()=>{
 const h=await fixture();await h.modal.modelReady;let resolve!: (files:string[])=>void;let key:string|undefined;
 h.host.searchFiles=(_query:string,projectKey:string)=>{key=projectKey;return new Promise<string[]>(done=>{resolve=done;});};
 h.type('@read');await new Promise(done=>setImmediate(done));assert.equal(key,'project');h.modal.close();resolve(['README.md']);await new Promise(done=>setImmediate(done));
 assert.equal(h.modal.contentEl.querySelector('.t3-send-suggestions'),null);assert.equal(h.sent.length,0);
});
test('a late model catalog from a previous project cannot relabel the current project',async()=>{
 const h=await fixture();await h.modal.modelReady;let release!: (result:any)=>void;
 h.host.getModels=(key:string)=>key==='old'?new Promise(done=>{release=done;}):Promise.resolve({selection:{instanceId:'p',model:'current'},models:[{selection:{instanceId:'p',model:'current'},label:'Current model',options:[]}]});
 h.modal.projectKey='old';h.modal.onOpen();h.modal.projectKey='current';h.modal.onOpen();await h.modal.modelReady;
 release({selection:{instanceId:'p',model:'stale'},models:[]});await new Promise(done=>setImmediate(done));assert.match(h.button('Choose model').textContent!,/Current model/);
});
test('slash model opens the actual model picker and does not send the command',async()=>{
 const h=await fixture();await h.modal.modelReady;const input=h.modal.field;
 h.type('/model');await new Promise(done=>setImmediate(done));h.enter();await new Promise(done=>setImmediate(done));
 assert.equal(h.sent.length,0);assert.equal(input.value,'');assert.ok(h.document.querySelector('[aria-label="Model for this send"]'));
});
test('a selected file context is removed when its token is deleted',async()=>{
 const h=await fixture();await h.modal.modelReady;h.host.searchFiles=async()=>['README.md'];
 h.type('@README');await new Promise(done=>setImmediate(done));h.enter();
 assert.equal(h.modal.overrides.context.records[0].path,'README.md');h.type('@README.md-old');assert.equal(h.modal.overrides.context,undefined);h.type('A different question');assert.equal(h.modal.overrides.context,undefined);await h.modal.choose();assert.equal(h.sent[0].options.context,undefined);
});
test('menus use T3 fuzzy matching and /skill: filters the list to skills',async()=>{
 const h=await fixture();await h.modal.modelReady;
 h.type('/mdl');await new Promise(done=>setImmediate(done));assert.match(h.modal.contentEl.querySelector('.t3-send-suggestions').textContent!,/\/model/);
 h.type('/skill:');await new Promise(done=>setImmediate(done));const list=h.modal.contentEl.querySelector('.t3-send-suggestions');assert.match(list.textContent!,/\/skill:review/);assert.doesNotMatch(list.textContent!,/\/model|\/compact/);assert.equal(list.getAttribute('aria-label'),'Commands');
});
test('an explicit model click retries a failed catalog read',async()=>{
 const h=await fixture();await h.modal.modelReady;h.host.getModels=async()=>{throw Error('Temporarily offline');};h.modal.modelLoadKey=undefined;h.modal.onOpen();await h.modal.modelReady;assert.match(h.button('Choose model').textContent!,/unavailable/);
 h.host.getModels=async()=>({selection:{instanceId:'p',model:'restored'},models:[{selection:{instanceId:'p',model:'restored'},label:'Restored',provider:'P',options:[],commands:[],skills:[]}]});await h.modal.chooseModel(h.button('Choose model'));assert.ok(h.document.querySelector('[aria-label="Model for this send"]'));assert.match(h.button('Choose model').textContent!,/Restored/);
});

test('changing projects drops selected file and skill records before rebuilding suggestions',async()=>{
 const h=await fixture();await h.modal.modelReady;h.host.searchFiles=async()=>['README.md'];
 const select=async(text:string)=>{h.type(text);await new Promise(done=>setImmediate(done));h.enter();};
 await select('@README');await select(h.modal.field.value+'$rev');assert.equal(h.modal.overrides.context.records.length,2);
 const draft=h.modal.field.value;h.button('Change project').click();await h.modals.at(-1).onChooseItem({key:'other',label:'Other'});
 assert.equal(h.modal.field.value,draft);assert.equal(h.modal.overrides.context,undefined);
 h.modal.onOpen();await h.modal.choose();assert.equal(h.sent[0].key,'other');assert.equal(h.sent[0].options.context,undefined);
});

test('Enter cannot submit while file suggestions load, and selects only after results arrive',async()=>{
 const h=await fixture();await h.modal.modelReady;let release!:(files:string[])=>void;
 h.host.searchFiles=()=>new Promise<string[]>(resolve=>{release=resolve;});const input=h.modal.field;
 h.type('@read');
 assert.equal(h.enter().defaultPrevented,true);await new Promise(done=>setImmediate(done));assert.equal(h.sent.length,0);
 release(['README.md']);await new Promise(done=>setImmediate(done));h.enter();assert.equal(input.value,'@README.md ');assert.equal(h.sent.length,0);assert.equal(h.modal.overrides.context.records[0].path,'README.md');
 await h.modal.choose();assert.equal(h.sent.length,1);
});

for(const result of ['empty','error'])test(`Enter does not send from an open ${result} suggestion list`,async()=>{
 const h=await fixture();await h.modal.modelReady;h.host.searchFiles=async()=>{if(result==='error')throw Error('Offline workspace');return [];};
 h.type('@missing');await new Promise(done=>setImmediate(done));const key=(key:string)=>{const event=new h.window.Event('keydown',{cancelable:true});Object.assign(event,{key});h.modal.field.dispatchEvent(event);};
 key('Enter');await new Promise(done=>setImmediate(done));assert.equal(h.sent.length,0);key('Escape');key('Enter');await new Promise(done=>setImmediate(done));assert.equal(h.sent.length,1);
});

test('new project waits for its machine choice and then loads and submits only that catalog',async()=>{
 const h=await fixture();await h.modal.modelReady;let choose!:(key:string)=>void;
 h.host.chooseProject=()=>new Promise<string>(resolve=>{choose=resolve;});
 const loads:string[]=[];h.host.getModels=async(key:string)=>{loads.push(key);assert.equal(key,'folder:new:other-machine');return {selection:{instanceId:'other-provider',model:'other-model'},models:[{selection:{instanceId:'other-provider',model:'other-model'},label:'Other model',options:[],commands:[],skills:[]}]};};
 h.type('Keep this ask');const picking=h.modal.changeProject('folder:new');
 assert.equal(h.button('Send message').disabled,true);assert.equal(loads.length,0);assert.equal(h.sent.length,0);
 choose('folder:new:other-machine');await picking;await h.modal.modelReady;assert.match(h.button('Choose model').textContent!,/Other model/);
 await h.modal.choose();assert.equal(h.sent[0].key,'folder:new:other-machine');assert.equal(h.sent[0].options.modelSelection.instanceId,'other-provider');assert.equal(h.sent[0].text,'Keep this ask');
});

test('cancelled machine selection retains the previous project, model and draft',async()=>{
 const h=await fixture();await h.modal.modelReady;h.type('Keep this');h.modal.overrides.modelSelection={instanceId:'old',model:'old-model'};
 h.host.chooseProject=async()=>{throw new h.exports.ProjectCreationCancelled();};await h.modal.changeProject('folder:new');
 assert.equal(h.modal.projectKey,'project');assert.equal(h.modal.field.value,'Keep this');assert.equal(h.modal.overrides.modelSelection.model,'old-model');assert.equal(h.sent.length,0);h.modal.close();
});

test('cancelling the workspace picker reopens the same composer with its draft, machine and options',async()=>{
 const h=await fixture();await h.modal.modelReady;h.modal.projectKey='folder:new:vps';h.type('Keep this unsent question');h.modal.overrides.modelSelection={instanceId:'vps-provider',model:'chosen-model'};h.modal.overrides.inline={enabled:true};
 h.host.sendToNew=async()=>{throw new h.exports.ProjectCreationCancelled();};await h.modal.choose();
 assert.equal(h.modal.opened,true);assert.equal(h.modals.at(-1),h.modal);assert.equal(h.modal.field.value,'Keep this unsent question');assert.equal(h.modal.projectKey,'folder:new:vps');assert.equal(h.modal.overrides.modelSelection.model,'chosen-model');assert.equal(h.modal.overrides.inline.enabled,true);assert.equal(h.notices.length,0);assert.equal(h.sent.length,0);assert.equal(h.button('Send message').disabled,false);h.modal.close();
});

test('advertised commands retain command routing after whitespace accepted by the suggestion trigger',async()=>{
 const h=await fixture();await h.modal.modelReady;h.modal.models[0].commands.push({name:'feedback'});h.type(' \n /feedback A test report');await h.modal.choose();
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
  assert.equal(drafts.at(-1),expected,`draftChanged failed for: ${label}`);
  h.button('Send note as attachment (Synthetic.md)').click();
  assert.equal(h.modal.field.value,expected,`toggle back failed for: ${label}`);
  assert.equal(drafts.at(-1),expected,`toggle back draftChanged failed for: ${label}`);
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
 await editedSend.modal.modelReady;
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

test('sending in inline-note mode sets inlineNote true, treats leading slash text as text, and leaves shared draft cleanup to dispatch',async()=>{
 const drafts:string[]=[];
 const h=await fixture({noteContent:'/compact is documented here.',drafts});
 await h.modal.modelReady;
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
 assert.equal(drafts.at(-1),'Explain this note');

 // Any leading-slash prompt in inline-note mode receives the visible label; normal notes stay unchanged.
 assert.equal(h.exports.inlineNoteDispatchPrompt('  \n/compact note\n\n'),'Note contents:\n\n  \n/compact note\n\n');
 assert.equal(h.exports.inlineNoteDispatchPrompt('/compact'),'Note contents:\n\n/compact');
 assert.equal(h.exports.inlineNoteDispatchPrompt('/git/hello'),'Note contents:\n\n/git/hello');
 assert.equal(h.exports.inlineNoteDispatchPrompt('# Regular heading\n\n/compact'),'# Regular heading\n\n/compact');

 // Grouped slash commands and trimmed /compact stay text while inline-note mode is active.
 for(const slashText of ['/git/hello','  /compact']){
  const inlineSlash=await fixture({noteContent:'# Heading\n\nBody'});
  await inlineSlash.modal.modelReady;
  inlineSlash.modal.models[0].commands.push({name:'git/hello'});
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
  await h.modal.modelReady;
  h.modal.models[0].commands.push({name:'feedback'});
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
 await fresh.modelReady;
 fresh.models[0].commands.push({name:'feedback'});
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
 await h.modal.modelReady;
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
 await h.modal.modelReady;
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
 await steeringComposer.modal.ready;
 assert.equal(toggle.disabled,true);
 // Switching to New thread re-enables the toggle.
 steeringComposer.modal.select('new');
 assert.equal(steeringComposer.button('Insert Synthetic.md contents into composer').disabled,false);
 steeringComposer.modal.close();
});

const threads=[{threadId:'a',projectKey:'project',label:'Thread A',status:'Idle'},{threadId:'b',projectKey:'other',label:'Thread B',status:'Active'},{projectKey:'project',label:'New thread'}];
async function severalFixture(results:any[][]){
 const h=await fixture({drafts:[]}),several:any[]=[];let pick:any;
 h.host.chooseSeveral=(key:any,selected:any,choose:any,back:any)=>{pick={key,selected,choose,back};};
 h.host.sendToSeveral=async(prompt:string,destinations:any[],resolve:()=>any)=>{several.push({prompt,destinations,options:resolve(),opened:h.modal.opened});const result=results.shift()!;if(result[0] instanceof Error)throw result[0];return result;};
 return {...h,several,pickSeveral:(destinations:any[])=>{h.modal.pickSeveral();pick.choose(destinations);return pick;}};
}
test('several threads get one prompt with their own models, in Editor stream, from one submit',async()=>{
 const h=await severalFixture([[]]);h.type('Compare');h.button('Composer mode').click();h.modal.overrides.modelSelection={instanceId:'p',model:'m'};
 const pick=h.pickSeveral(threads);assert.deepEqual([...pick.selected],[]);
 assert.match(h.button('Choose thread').textContent!,/3 threads/);assert.match(h.modal.contentEl.textContent,/Sends to Thread A · Thread B · New thread/);
 assert.equal(h.modal.field.value,'Compare');assert.equal(h.button('Choose model').disabled,true);assert.equal(h.button('Composer mode').disabled,true);assert.equal(h.button('Composer mode').querySelector('span')?.textContent,'Editor stream');
 await Promise.all([h.modal.choose(),h.modal.choose()]);
 assert.equal(h.several.length,1,'a second submit during the send is ignored');assert.equal(h.sent.length,0);
 assert.equal(h.several[0].prompt,'Compare');assert.deepEqual(h.several[0].destinations.map((item:any)=>item.label),['Thread A','Thread B','New thread']);
 assert.equal(h.several[0].options.inline.enabled,true);assert.equal(h.several[0].options.modelSelection,undefined);assert.equal(h.modal.opened,false);assert.deepEqual(h.preparing,['show','clear']);
});
test('only the threads that failed stay selected with the prompt, and the last one keeps its own model and mode',async()=>{
 const h=await severalFixture([[threads[1],threads[2]],[threads[1]],[]]);h.type('Compare');h.button('Composer mode').click();Object.assign(h.modal.overrides,{modelSelection:{instanceId:'p',model:'m'},interactionMode:'plan'});h.pickSeveral(threads);
 await h.modal.choose();assert.equal(h.modal.opened,true);assert.equal(h.modal.field.value,'Compare');assert.match(h.button('Choose thread').textContent!,/2 threads/);
 await h.modal.choose();assert.deepEqual(h.several[1].destinations.map((item:any)=>item.label),['Thread B','New thread']);
 assert.match(h.button('Choose thread').textContent!,/Thread B/);await h.modal.choose();
 const {destinations,options}=h.several[2];assert.deepEqual(destinations.map((item:any)=>item.threadId),['b']);assert.equal(h.sent.length,0);
 assert.deepEqual([options.modelSelection,options.interactionMode,options.inline.enabled],[undefined,undefined,true]);
});
test('a refused send to several threads keeps the prompt and the complete selection',async()=>{
 const h=await severalFixture([[Error('Another send is in progress.')]]);h.type('Keep');h.pickSeveral(threads);await h.modal.choose();
 assert.match(h.notices.at(-1)!,/Another send is in progress/);assert.equal(h.modal.opened,true);assert.equal(h.modal.field.value,'Keep');assert.match(h.button('Choose thread').textContent!,/3 threads/);
});
test('reopening the list keeps its selection, and one thread is enough',async()=>{
 const h=await severalFixture([[]]);h.type('Keep');h.pickSeveral(threads);
 const pick=h.pickSeveral([threads[2]]);assert.deepEqual(pick.selected.map((item:any)=>item.label),['Thread A','Thread B','New thread']);
 assert.match(h.button('Choose thread').textContent!,/New thread/);await h.modal.choose();
 assert.equal(h.several[0].prompt,'Keep');assert.deepEqual(h.several[0].destinations,[threads[2]]);assert.equal(h.sent.length,0);
});
