import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import type {RunImportResult} from '../src/conversations/run-import';
const realRequire=createRequire(import.meta.url);

const bundle=build({stdin:{contents:"export {ImportRunModal,RunImportPicker,openRunImport} from './src/conversations/run-import-ui'; export {SeveralThreadsPicker} from './src/conversations/several-threads';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
async function load(obsidian:object,context:object={}){
  const module={exports:{} as any};
  runInNewContext((await bundle).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?obsidian:realRequire(id),setTimeout,clearTimeout,Event,queueMicrotask,...context});
  return module.exports;
}
function pickers(opened:any[]){
 class Modal {modalEl={addClass(){},createDiv:()=>({setText(){}}),querySelector:()=>null,ownerDocument:{defaultView:{clearTimeout(){},removeEventListener(){},MutationObserver:class{observe(){}disconnect(){}}}}};inputEl={value:'',dispatchEvent(){}};open(){opened.push(this);if(this.constructor.name==='ImportThreadPicker')(this as any).onOpen();}close(){this.onClose();}onOpen(){}onClose(){}}
 class Suggest extends Modal {
  placeholder='';setPlaceholder(value:string){this.placeholder=value;}
  getSuggestions(query:string){return (this as any).getItems().filter((item:any)=>item.id.includes(query)).map((item:any)=>({item}));}
  select(item:unknown){this.close();(this as any).onChooseItem(item);}
 }
 return {Modal,FuzzySuggestModal:Suggest};
}
const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
async function fixture(attach:(follow:boolean)=>Promise<RunImportResult>){
  const buttons:any[]=[],toggles:any[]=[],notices:Array<{text:string;duration:number}>=[];
  class Element {setText(){}empty(){}createEl(){}}
  class Modal {contentEl=new Element();titleEl=new Element();isOpen=false;closed=0;open(){this.isOpen=true;(this as any).onOpen();}close(){this.isOpen=false;this.closed++;(this as any).onClose();}}
  class Control {
    text='';handler:Function=()=>{};
    setButtonText(text:string){this.text=text;return this;}setCta(){return this;}setDisabled(){return this;}
    setValue(){return this;}onChange(handler:Function){this.handler=handler;return this;}onClick(handler:Function){this.handler=handler;return this;}
  }
  class Setting {
    setName(){return this;}setDesc(){return this;}
    addButton(setup:Function){const button=new Control();buttons.push(button);setup(button);return this;}
    addToggle(setup:Function){const toggle=new Control();toggles.push(toggle);setup(toggle);return this;}
  }
  class Notice {constructor(text:string,duration:number){notices.push({text,duration});}}
  const ui=await load({Modal,FuzzySuggestModal:Modal,Setting,Notice});
  const modal=new ui.ImportRunModal({},'Import.md',{title:'Source thread'},{status:'Completed',createdAt:'2026-10-23T00:00:00Z',prompt:'Source prompt'},attach);modal.open();
  return {modal,notices,confirm:buttons.find(button=>button.text==='Import response'),cancel:buttons.find(button=>button.text==='Cancel'),follow:toggles[0]};
}

for(const follow of [false,true])test(`confirmation closes before delayed save/follow work finishes (follow=${follow})`,async()=>{
  const result=deferred<RunImportResult>();let calls=0,selected:boolean|undefined;
  const h=await fixture(value=>{calls++;selected=value;assert.equal(h.modal.isOpen,false,'close before starting import work');return result.promise;});
  h.follow.handler(follow);const staleClick=h.confirm.handler;staleClick();
  assert.equal(h.modal.isOpen,false);assert.equal(h.modal.closed,1);assert.equal(calls,1);assert.equal(selected,follow);
  assert.deepEqual(h.notices.map(notice=>notice.text),['Importing T3 response…']);
  staleClick();assert.equal(calls,1,'a queued second activation cannot start another import');
  result.resolve({duplicate:false,following:follow,saveState:'saved'});await drain();
  assert.equal(h.modal.closed,1);assert.match(h.notices.at(-1)!.text,/Response imported and saved/);
});
// The picker sets its update timer first. Timers of equal length end in order.
const nextUpdate=async()=>{await drain();await new Promise(resolve=>setTimeout(resolve,0));};
test('a pending final save remains pending after the dialog closes',async()=>{
  const result=deferred<RunImportResult>(),h=await fixture(()=>result.promise);h.confirm.handler();
  result.resolve({duplicate:false,following:false,saveState:'pending',pendingReason:'note-unavailable'});await drain();
  assert.equal(h.modal.isOpen,false);assert.equal(h.modal.closed,1);assert.match(h.notices.at(-1)!.text,/not saved yet.*not available/);assert.equal(h.notices.at(-1)!.duration,10000);
  assert.ok(!h.notices.some(notice=>notice.text.includes('imported and saved')));
});
for(const synchronous of [false,true])test(`import errors remain visible after automatic close (synchronous=${synchronous})`,async()=>{
  const result=deferred<RunImportResult>(),h=await fixture(()=>{if(synchronous)throw Error('Follow host unavailable');return result.promise;});
  h.confirm.handler();if(!synchronous)result.reject(Error('Follow host unavailable'));await drain();
  assert.equal(h.modal.isOpen,false);assert.equal(h.modal.closed,1);assert.match(h.notices.at(-1)!.text,/Import T3 run:.*Follow host unavailable/);
});
test('cancel closes without starting an import',async()=>{
  let calls=0;const h=await fixture(async()=>{calls++;return {duplicate:false,following:false,saveState:'saved'};});h.cancel.handler();await drain();
  assert.equal(h.modal.isOpen,false);assert.equal(calls,0);assert.deepEqual(h.notices,[]);
});

test('run preview dwell, stale work, search names and modal cleanup share one lifecycle',async()=>{
 const timers=new Map<number,()=>void>();let timer=0,unloads=0;
 class Element {
  children:Element[]=[];events:Record<string,Function>={};dataset:Record<string,string>={};classes=new Set<string>();isConnected=true;clientHeight=440;
  attrs:Record<string,string>={};style={setProperty(){}};text='';ownerDocument:any;
  setText(text:string){this.text=text;}setAttribute(k:string,v:string){this.attrs[k]=v;}removeAttribute(k:string){delete this.attrs[k];}
  addClass(name:string){this.classes.add(name);}removeClass(name:string){this.classes.delete(name);}
  addEventListener(k:string,v:Function){this.events[k]=v;}
  createDiv(options:any={}){const el=new Element();el.ownerDocument=this.ownerDocument;el.text=options.text??'';el.attrs={...options.attr};if(options.cls)el.classes.add(options.cls);this.children.push(el);return el;}
  createSpan(options:any={}){return this.createDiv(options);}remove(){this.isConnected=false;}
  getBoundingClientRect(){return {top:0,bottom:440,height:44};}
 }
 class Component {load(){}unload(){unloads++;}}
 const panel=new Element(),modal=new Element() as any;
 const keyEvents:Record<string,Function>={};
 modal.ownerDocument={defaultView:{MutationObserver:class{observe(){}disconnect(){}},addEventListener:(key:string,callback:Function)=>{keyEvents[key]=callback;},removeEventListener:(key:string)=>{delete keyEvents[key];},setTimeout:(callback:()=>void)=>{timers.set(++timer,callback);return timer;},clearTimeout:(id:number)=>timers.delete(id)}};modal.querySelector=()=>panel;
 class Suggest {modalEl=modal;inputEl=new Element();emptyStateText='';setPlaceholder(){}onOpen(){}onClose(){}}
 const ui=await load({Component,FuzzySuggestModal:Suggest,Modal:Suggest,setIcon(){}},{setTimeout:(callback:()=>void)=>{timers.set(++timer,callback);return timer;},clearTimeout:(id:number)=>timers.delete(id)});
 const base={messageId:'first',turnId:'turn',turn:{turnId:'turn',state:'completed'},status:'Completed',prompt:'A searchable title '.repeat(30)+'Unique search suffix',createdAt:'2026-11-04'};
 const late=deferred<void>(),requests:any[]=[],picked:any[]=[];
 const picker=new ui.RunImportPicker({},[base,{...base,messageId:'second'},{...base,status:'Unavailable'},{...base,unavailable:'New reason'}],(run:any)=>picked.push(run),async(run:any,el:any,child:any,signal:any)=>{requests.push({run,el,child,signal});if(requests.length===1)await late.promise;});
 picker.onOpen();assert.equal(picker.getItems().length,2);assert.equal(picker.getItemText(base),base.prompt.trimEnd());
 const first=new Element(),second=new Element();first.ownerDocument=second.ownerDocument=modal.ownerDocument;picker.renderSuggestion({item:base},first);picker.renderSuggestion({item:{...base,messageId:'second'}},second);
 assert.equal(first.children[0].children[1].text.length,360);assert.ok(first.children[0].children[1].text.endsWith('…'));
 for(const status of ['Running','Completed','Failed']){
  const row=new Element();row.ownerDocument=modal.ownerDocument;picker.renderSuggestion({item:{...base,status}},row);
  assert.equal(row.children[0].attrs.title,status,'the visible heading exposes status without opening confirmation or hovering a hidden icon');
  const [icon,label]=row.children[0].children;
  assert.equal(label.attrs['aria-label'],undefined,'a generic title span must not rely on an unsupported accessible name');
  assert.equal(icon.attrs['aria-hidden'],'true','the decorative icon must not repeat the status');
  const statusText=label.children.find(child=>child.classes.has('send-to-t3-run-status-text'));
  assert.equal(statusText?.text,` (${status})`,'status must remain actual accessible text outside the hidden icon');
  assert.notEqual(statusText?.attrs['aria-hidden'],'true');
  assert.ok(row.children.some(child=>child.classes.has('send-to-t3-import-meta')&&child.text.trim()),'creation date remains visible below the accessible run heading');
 }
 assert.ok(picker.getItemText(base).endsWith('Unique search suffix'),'search retains text beyond the visible title');
 assert.equal(picker.getItemText({...base,prompt:'New\n prompt'}),'New prompt');
 const emoji={...base,prompt:'a'.repeat(358)+'😀 tail'},emojiRow=new Element();emojiRow.ownerDocument=modal.ownerDocument;picker.renderSuggestion({item:emoji},emojiRow);assert.equal(emojiRow.children[0].children[1].text,'a'.repeat(358)+'…','short titles never split a surrogate pair');
 first.events.pointerenter();assert.equal(requests.length,1);assert.equal(first.classes.has('is-previewing'),false);
 second.events.pointerenter();assert.equal(requests.length,2);assert.equal(requests[0].signal.aborted,true);assert.equal(unloads,1);
 for(const callback of [...timers.values()])callback();assert.equal(first.classes.has('is-previewing'),false);assert.equal(second.classes.has('is-previewing'),true);
 late.resolve();await drain();assert.equal(first.classes.has('is-previewing'),false);
 keyEvents.keydown({key:'ArrowDown'});await drain();first.events.pointerenter();assert.equal(requests.length,2,'layout hover cannot replace keyboard selection');
 first.events.pointermove({movementX:2,movementY:0});assert.equal(requests.length,3,'actual pointer movement restores hover control');
 picker.onChooseItem({...base,unavailable:'Late failure'});assert.equal(picked.length,0);
 picker.onClose();assert.equal(requests[2].signal.aborted,true);assert.equal(unloads,3);assert.equal(second.classes.has('is-previewing'),false);assert.equal(timers.size,0);assert.equal(keyEvents.keydown,undefined);
});

test('native close-before-choose keeps selection alive while cancelled and replaced flows stop',async()=>{
 const opened:any[]=[],signals:AbortSignal[]=[];
 const ui=await load({...pickers(opened),Notice:class{}});
 const app={},project={id:'project'},thread={id:'thread',projectId:'project'},run={messageId:'prompt',turnId:'run',turn:{turnId:'run',state:'completed'},status:'Completed',prompt:'Synthetic',createdAt:'2026-11-07'};
 const pending=deferred<any[]>();let calls=0;
 const host={projects:()=>[project],projectLabel:()=>'',threads:async(_project:unknown,signal:AbortSignal)=>{signals.push(signal);return ++calls===1?[thread]:pending.promise;},runs:async()=>[run],attach:async()=>{throw Error('No import was requested.');}};
 ui.openRunImport(app,'Synthetic.md',host);await drain();
 assert.equal(signals[0].aborted,false);assert.equal(opened.at(-1).placeholder,'Search recent threads, projects or machines…');
 opened.at(-1).select({...thread,project,projectLabel:''});await drain();assert.equal(opened.at(-1).placeholder,'Choose a T3 response');
 opened.at(-1).select(run);await drain();assert.equal(opened.at(-1).constructor.name,'ImportRunModal');
 ui.openRunImport(app,'Synthetic.md',host);await drain();
 ui.openRunImport(app,'Synthetic.md',host);const replacement=opened.at(-1);assert.equal(signals[1].aborted,true);
 pending.resolve([thread]);await drain();assert.equal(opened.at(-1),replacement,'late results cannot reopen an old flow');
 replacement.close();await drain();replacement.select({...thread,project,projectLabel:''});await drain();assert.equal(opened.at(-1),replacement);
});

test('a thread picker receives fresh rows without losing its filter or choosing a source, and stops watching on close',async()=>{
 const opened:any[]=[],inputEvents:any[]=[];let update!:(items:any[])=>void,stops=0,runs=0;
 class Modal {modalEl={querySelector:()=>null,addClass(){},createDiv:()=>({setText(){}})};open(){opened.push(this);this.onOpen();}close(){this.onClose();}onOpen(){}onClose(){}}
 class Suggest extends Modal {placeholder='';inputEl={value:'typed filter',dispatchEvent(event:Event){inputEvents.push({type:event.type,value:this.value});}};setPlaceholder(value:string){this.placeholder=value;}select(item:unknown){this.close();(this as any).onChooseItem(item);}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal,Notice:class{}});
 const app={},project={id:'project'},thread={id:'old',projectId:'project',title:'Old',status:'Idle'},fresh={...thread,id:'new',title:'New'};
 const host={projects:()=>[project],projectLabel:()=>'',threads:async()=>[thread],watchThreads:(_project:unknown,changed:(items:any[])=>void)=>{update=changed;return ()=>{stops++;};},runs:async()=>{runs++;return [];},attach:async()=>{throw Error('No import requested');}};
 ui.openRunImport(app,'Synthetic.md',host);await nextUpdate();const picker=opened.at(-1);
 const initial=inputEvents.length;
 update([thread]);update([thread,fresh]);await nextUpdate();assert.deepEqual(Array.from(picker.getItems(),(item:any)=>item.id),['new','old']);assert.equal(picker.inputEl.value,'typed filter');assert.equal(inputEvents.length,initial+1);assert.ok(inputEvents.every(event=>event.type==='input'&&event.value==='typed filter'));assert.equal(runs,0);
 picker.close();await drain();assert.equal(stops,1);update([fresh]);await nextUpdate();assert.equal(inputEvents.length,initial+1);
 ui.openRunImport(app,'Synthetic.md',host);await nextUpdate();const abandoned=opened.at(-1),late=update;
 ui.openRunImport(app,'Synthetic.md',host);assert.equal(stops,2);await nextUpdate();const replaced=inputEvents.length;late([fresh]);await nextUpdate();assert.equal(inputEvents.length,replaced);assert.equal(abandoned.inputEl.value,'typed filter');
});

test('a thread picker shows recent choices first, then every older thread in one update',async()=>{
 const opened:any[]=[],texts:string[]=[];let inputs=0;
 class Modal {modalEl={querySelector:()=>null,addClass(){},createDiv:()=>({setText(value:string){texts.push(value);}})};open(){opened.push(this);this.onOpen();}close(){this.onClose();}onOpen(){}onClose(){}}
 class Suggest extends Modal {inputEl={value:'',dispatchEvent(){inputs++;}};setPlaceholder(){}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal,Notice:class{}});
 const projects=Array.from({length:20},(_,index)=>({id:'project-'+index})),row=(id:string)=>({id,projectId:'',title:id,status:'Idle',updatedAt:''}),ids=()=>opened.at(-1).getItems().length;
 for(const failure of [undefined,Error('offline')]){
  const older=deferred<void>(),watchers=new Map<string,(rows:any[])=>void>();
  ui.openRunImport({},'Synthetic.md',{projects:()=>projects,projectLabel:()=>'',threads:async()=>[row('recent')],watchThreads:(project:any,changed:any)=>{watchers.set(project.id,changed);return ()=>{};},olderThreads:()=>older.promise,runs:async()=>[],attach:async()=>{throw Error('No import requested');}});
  const opening=inputs;await nextUpdate();await nextUpdate();assert.equal(ids(),20);assert.equal(texts.at(-1),'Recent threads · loading older threads…');
  assert.ok(inputs-opening<=2,'Choices that are ready together need one render');const before=inputs;if(failure)older.reject(failure);else{for(const changed of watchers.values())changed([row('recent'),row('older')]);older.resolve();}
  await nextUpdate();await nextUpdate();assert.ok(inputs-before<=2,'Many projects need no render each');
  assert.equal(ids(),failure?20:40);assert.equal(texts.at(-1),failure?'Older threads could not be loaded. Reopen import to retry.':'Recent threads · all 20 projects');opened.at(-1).close();
 }
});

test('a unique typed thread match prepares one cancellable run read that selection joins',async()=>{
 const opened:any[]=[],notices:string[]=[],reads:Array<{thread:string;signal:AbortSignal}>=[],pending=new Map<string,ReturnType<typeof deferred<any[]>>>();
 const ui=await load({...pickers(opened),Notice:class{constructor(text:string){notices.push(text);}}});
 const app={},project={id:'project'},first={id:'first-thread',projectId:'project'},second={id:'second-thread',projectId:'project'};
 const host={projects:()=>[project],projectLabel:()=>'',threads:async()=>[first,second],runs:async(_project:unknown,thread:typeof first,signal:AbortSignal)=>{reads.push({thread:thread.id,signal});const work=deferred<any[]>();pending.set(thread.id,work);return work.promise;},attach:async()=>{throw Error('No import requested');}};
 ui.openRunImport(app,'Synthetic.md',host);await nextUpdate();const picker=opened.at(-1);
 picker.getSuggestions('');picker.getSuggestions('thread');await drain();assert.equal(reads.length,0,'empty and ambiguous filters do no history work');
 picker.getSuggestions('first');await drain();picker.getSuggestions('first-thread');await drain();assert.equal(reads.length,1);assert.equal(reads[0].signal.aborted,false);
 picker.getSuggestions('second');await drain();assert.equal(reads[0].signal.aborted,true);assert.equal(reads.length,2);
 pending.get(first.id)!.resolve([]);await drain();assert.equal(opened.at(-1),picker,'an obsolete result cannot open a picker');
 pending.get(second.id)!.resolve([]);await drain();assert.equal(opened.at(-1),picker,'preparation alone cannot select a thread');
 picker.select({...second,project,projectLabel:''});await drain();assert.equal(reads.length,2,'selection joins the completed read');assert.equal(opened.at(-1).placeholder,'Choose a T3 response');
 assert.ok(!notices.some(text=>text.startsWith('Import T3 run:')));
 ui.openRunImport(app,'Synthetic.md',host);await nextUpdate();const cancelled=opened.at(-1);cancelled.getSuggestions('first');await drain();cancelled.close();await drain();assert.equal(reads.at(-1)!.signal.aborted,true);pending.get(first.id)!.reject(Error('Cancelled obsolete read'));await drain();assert.ok(!notices.some(text=>text.startsWith('Import T3 run:')));
});

test('loading panes open immediately, keep typed searches, publish real rows, and cancel obsolete work',async()=>{
 const opened:any[]=[],notices:string[]=[],threadRead=deferred<any[]>(),runRead=deferred<any[]>();
 const win={clearTimeout(){},removeEventListener(){},addEventListener(){},MutationObserver:class{observe(){}disconnect(){}}};
 class Element {
  value='';disabled=false;dataset:Record<string,string>={};ownerDocument={defaultView:win};
  querySelector(){return null;}addClass(){}createDiv(){return new Element();}setText(){}dispatchEvent(){}
 }
 class Modal {modalEl=new Element();inputEl=new Element();open(){opened.push(this);if(this instanceof Suggest)(this as any).onOpen();}close(){(this as any).onClose();}onOpen(){}onClose(){}}
 class Suggest extends Modal {placeholder='';setPlaceholder(value:string){this.placeholder=value;}getSuggestions(){return [];}select(item:unknown){this.close();(this as any).onChooseItem(item);}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal,Notice:class{constructor(text:string){notices.push(text);}}});
 const app={},project={id:'project'},thread={id:'thread',projectId:'project'},run={messageId:'prompt',turnId:'run',turn:{turnId:'run',state:'completed'},status:'Completed',prompt:'Actual canonical prompt',createdAt:'2026-11-07'};
 let signal:AbortSignal|undefined,progress!:(runs:any[])=>void,prepared=0;
 const host={projects:()=>[project],projectLabel:()=>'',threads:async()=>threadRead.promise,runs:async(_project:unknown,_thread:unknown,abort:AbortSignal,update:(runs:any[])=>void)=>{signal=abort;progress=update;return runRead.promise;},prepareSelection:async()=>{prepared++;throw Error('Optional preparation failed');},attach:async()=>{throw Error('No import requested');}};
 ui.openRunImport(app,'Synthetic.md',host);
 const threads=opened.at(-1);assert.equal(threads.placeholder,'Search recent threads, projects or machines…');assert.equal(threads.inputEl.disabled,false);assert.match(threads.emptyStateText,/Loading/);assert.equal(threads.getItems().length,0);
 threads.inputEl.value='thread filter';threadRead.resolve([thread]);await nextUpdate();assert.equal(threads.inputEl.value,'thread filter');assert.equal(threads.getItems()[0].id,thread.id);
 threads.select({...thread,project,projectLabel:''});const runs=opened.at(-1);assert.equal(runs.placeholder,'Choose a T3 response');assert.equal(runs.inputEl.disabled,false);assert.match(runs.emptyStateText,/Loading/);await drain();
 runs.inputEl.value='run filter';progress([run]);assert.equal(runs.inputEl.value,'run filter');assert.equal(runs.getItems()[0],run);
 runs.select(run);await drain();const confirmation=opened.at(-1);assert.equal(confirmation.constructor.name,'ImportRunModal');assert.equal(signal?.aborted,true);assert.equal(prepared,1);
 progress([{...run,messageId:'late'}]);runRead.reject(Error('Cancelled optional remainder'));await drain();assert.equal(opened.at(-1),confirmation);assert.ok(!notices.some(value=>value.startsWith('Import T3 run:')));
 const another=deferred<any[]>();host.threads=async()=>another.promise;ui.openRunImport(app,'Synthetic.md',host);const pending=opened.at(-1);pending.close();await drain();another.resolve([thread]);await drain();assert.equal(opened.at(-1),pending,'late discovery cannot reopen a cancelled loading pane');
});

test('progressive row replacement keeps the selected run and cannot restore a selection into a changed query',async()=>{
 const selections:Array<[number,boolean]>=[];let observe!:()=>void,refreshes=0;
 const selected={dataset:{t3ImportRun:'second'}},rows=[{dataset:{t3ImportRun:'third'}},selected,{dataset:{t3ImportRun:'first'}}];
 const win={clearTimeout(){},removeEventListener(){},addEventListener(){},MutationObserver:class{constructor(callback:()=>void){observe=callback;}observe(){}disconnect(){}}};
 const modal={ownerDocument:{defaultView:win},addClass(){},querySelector:()=>selected,querySelectorAll:()=>rows,createDiv:()=>({hidden:false,setText(){}})};
 class Suggest {modalEl=modal;inputEl={value:'typed query',dispatchEvent(){refreshes++;}};chooser={setSelectedItem:(index:number,scroll:boolean)=>selections.push([index,scroll])};setPlaceholder(){}onOpen(){}onClose(){}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal:Suggest});
 const run={messageId:'second',turnId:'run',turn:{turnId:'run',state:'completed'},status:'Completed',prompt:'Canonical',createdAt:'2026-11-07'},picker=new ui.RunImportPicker({},[run],()=>assert.fail('Updates cannot select'),async()=>{});
 picker.onOpen();picker.setRuns([{...run,messageId:'third'},run,{...run,messageId:'first'}],true);observe();assert.deepEqual(selections,[[1,false]]);assert.equal(picker.inputEl.value,'typed query');assert.equal(refreshes,1);
 picker.setRuns([run]);picker.inputEl.value='changed query';observe();assert.equal(selections.length,1);picker.onClose();
});

test('recent threads load across projects with bounded reads, preserve machine identity, and tolerate one failure',async()=>{
 const opened:any[]=[],pending:Array<ReturnType<typeof deferred<any[]>>>=[];let active=0,peak=0;
 class Modal {modalEl={querySelector:()=>null,addClass(){},createDiv:()=>({setText(){}})};inputEl={value:'keep search',dispatchEvent(){}};open(){opened.push(this);(this as any).onOpen();}onOpen(){}onClose(){}}
 class Suggest extends Modal {setPlaceholder(){}getSuggestions(query:string){return (this as any).getItems().filter((item:any)=>(this as any).getItemText(item).includes(query)).map((item:any)=>({item}));}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal,Notice:class{}});
 const projects=Array.from({length:6},(_,i)=>({id:'shared-project-id',connectionId:'machine-'+i,title:'Project '+i,connectionName:'Machine '+i}));
 ui.openRunImport({},'Synthetic.md',{projects:()=>projects,projectLabel:(p:any)=>p.title+' '+p.connectionName,threads:async()=>{active++;peak=Math.max(peak,active);const task=deferred<any[]>();pending.push(task);try{return await task.promise;}finally{active--; }},runs:async()=>[],attach:async()=>{throw Error('Do not import');}});
 assert.equal(pending.length,4);const picker=opened[0];
 pending[0].resolve([{id:'shared-thread-id',title:'Old',updatedAt:'2026-10-01',status:'Idle'}]);pending[1].resolve([{id:'shared-thread-id',title:'New',updatedAt:'2026-11-01',status:'Active'}]);pending[2].reject(Error('Offline'));pending[3].resolve([]);await drain();await drain();
 for(const task of pending.slice(4))task.resolve([]);await nextUpdate();
 assert.equal(peak,4);assert.equal(pending.length,6);assert.equal(picker.getItems().length,2);assert.equal(picker.getItems()[0].title,'New');assert.equal(picker.getItems()[0].project,projects[1]);assert.equal(picker.inputEl.value,'keep search');assert.equal(picker.getSuggestions('Machine 0').length,1);assert.equal(opened.length,1,'discovery does not open a project picker');
});

test('one stalled machine cannot block healthy projects and ignored reads expire or cancel',async()=>{
 const opened:any[]=[],reads:Array<{id:string;signal:AbortSignal}>=[],timers=new Map<number,()=>void>();let timerId=0;
 const win={setTimeout(callback:()=>void,milliseconds:number){const id=++timerId;timers.set(id,callback);if(!milliseconds)setImmediate(()=>{if(timers.delete(id))callback();});else assert.equal(milliseconds,15_000);return id;},clearTimeout(id:number){timers.delete(id);},MutationObserver:class{observe(){}disconnect(){}}};
 class Modal {modalEl={ownerDocument:{defaultView:win},querySelector:()=>null,addClass(){},createDiv:()=>({setText(){}})};inputEl={value:'keep search',dispatchEvent(){}};open(){opened.push(this);(this as any).onOpen();}close(){(this as any).onClose();}onOpen(){}onClose(){}}
 class Suggest extends Modal {setPlaceholder(){}getSuggestions(){return [];}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal,Notice:class{}});
 // Distinct route IDs on one machine still share only one loading slot.
 const projects=Array.from({length:9},(_,i)=>({id:String(i),connectionId:'route-'+i}));
 ui.openRunImport({},'Synthetic.md',{projects:()=>projects,projectLabel:(p:any)=>p.id,machineKey:(p:any)=>Number(p.id)<4?'stalled-machine':'machine-'+p.id,threads:(p:any,signal:AbortSignal)=>{reads.push({id:p.id,signal});return p.id==='4'||p.id==='8'?Promise.resolve([{id:'healthy-'+p.id,title:'Healthy',status:'Idle'}]):new Promise(()=>{});},runs:async()=>[],attach:async()=>{throw Error('Do not import');}});
 await drain();await drain();const picker=opened[0];
 assert.deepEqual(reads.map(read=>read.id),['0','4','5','6','7']);
 assert.deepEqual(Array.from(picker.getItems(),(item:any)=>item.id),['healthy-4'],'the fifth project loads before any stalled read resolves');
 assert.equal(reads.filter(read=>Number(read.id)<4).length,1);
 // A host that ignores AbortSignal must still release its scheduling slot.
 for(const callback of [...timers.values()])callback();await drain();await drain();
 assert.deepEqual(Array.from(picker.getItems(),(item:any)=>item.id),['healthy-4','healthy-8'],'deadlines let further machines load');assert.ok(reads.find(read=>read.id==='0')!.signal.aborted);assert.ok(reads.some(read=>read.id==='1'),'queued projects proceed after deadlines');
 assert.equal(picker.inputEl.value,'keep search');picker.close();await drain();
 assert.ok(reads.every(read=>read.signal.aborted||read.id==='4'||read.id==='8'));assert.equal(timers.size,0,'closing cancels all owned deadlines');
 const count=reads.length;await drain();assert.equal(reads.length,count,'closing stops queued projects');
 // Later projects on a healthy machine do not wait for an unrelated timeout.
 reads.length=0;
 ui.openRunImport({},'Synthetic.md',{projects:()=>projects.slice(0,6),projectLabel:(p:any)=>p.id,machineKey:(p:any)=>Number(p.id)<4?'stalled':'healthy',threads:(p:any,signal:AbortSignal)=>{reads.push({id:p.id,signal});return Number(p.id)<4?new Promise(()=>{}):Promise.resolve([{id:'healthy-'+p.id,title:'Healthy',status:'Idle'}]);},runs:async()=>[],attach:async()=>{throw Error('Do not import');}});
 await drain();await drain();const second=opened.at(-1);assert.deepEqual(reads.map(read=>read.id),['0','4','5']);assert.equal(second.getItems().length,2);second.close();await drain();assert.equal(timers.size,0);
});

test('All runs appears only after complete history and never previews or imports a synthetic run',async()=>{
 const chosen:any[]=[],batches:any[]=[];
 const modal={ownerDocument:{defaultView:{clearTimeout(){}}},querySelector:()=>null};
 class Suggest {modalEl=modal;inputEl={value:'',dispatchEvent(){}};setPlaceholder(){}}
 const ui=await load({FuzzySuggestModal:Suggest,Modal:Suggest});
 const run={messageId:'first',turnId:'run',turn:{turnId:'run',state:'completed'},status:'Completed',prompt:'Canonical',createdAt:'2026-11-07'};
 const picker=new ui.RunImportPicker({},[run],(run:any)=>chosen.push(run),async()=>assert.fail('All runs has no preview'),undefined,{all:(runs:any[])=>batches.push(runs),project:'Project',thread:'Thread',back(){}});
 assert.equal(picker.getItems().length,1);picker.setRuns([run]);assert.equal(picker.getItems().length,2);const all=picker.getItems()[0];assert.equal(picker.getItemText(all),'All runs');picker.onChooseItem(all);assert.deepEqual(batches[0],[run]);assert.equal(chosen.length,0);
 picker.setRuns([run],false,'Older history unavailable');assert.equal(picker.getItems().length,1);picker.onChooseItem(all);assert.equal(batches.length,1,'stale All runs activation cannot import partial history');picker.onChooseItem(run);assert.equal(chosen[0],run);
});

test('All runs repeat press with unsaved responses does not report all responses already imported',async()=>{
 const buttons:any[]=[],notices:Array<{text:string;duration:number}>=[];
 class Element {setText(){}empty(){}createEl(){}}
 class Modal {contentEl=new Element();titleEl=new Element();open(){(this as any).onOpen();}close(){(this as any).onClose();}onOpen(){}onClose(){}}
 class Control {text='';handler:Function=()=>{};setButtonText(text:string){this.text=text;return this;}setCta(){return this;}setDisabled(){return this;}setValue(){return this;}onChange(){return this;}onClick(handler:Function){this.handler=handler;return this;}}
 class Setting {setName(){return this;}setDesc(){return this;}addButton(setup:Function){const b=new Control();buttons.push(b);setup(b);return this;}addToggle(setup:Function){setup(new Control());return this;}}
 class Notice {constructor(text:string,duration:number){notices.push({text,duration});}}
 const ui=await load({Modal,FuzzySuggestModal:Modal,Setting,Notice});
 const modal=new ui.ImportRunModal({},'Import.md',{title:'Thread'},{status:'Completed',createdAt:'2026-10-23T00:00:00Z',prompt:'Prompt'},async()=>({duplicate:true,following:true,saveState:'streaming'}),3);
 modal.open();
 buttons.find(b=>b.text==='Import all runs').handler();
 await drain();
 assert.match(notices.at(-1)!.text,/waiting for unfinished responses/);
 assert.doesNotMatch(notices.at(-1)!.text,/already imported/);
});

test('the several-threads picker keeps its selection across searches and returns it in list order',async()=>{
 const {document,window}=parseHTML('<html><body></body></html>'),proto=window.HTMLElement.prototype as any;
 proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [key,value] of Object.entries(o.attr??{}))el.setAttribute(key,String(value));this.appendChild(el);return el;};
 proto.createDiv=function(o:any){return this.createEl('div',o);};proto.createSpan=function(o:any){return this.createEl('span',o);};proto.setText=function(text:string){this.textContent=text;};proto.addClass=function(name:string){this.classList.add(name);};
 let modEnter:any,closed=0;
 class Suggest {
  // Obsidian keeps the text selection of the page here while a modal is open.
  selection:unknown=null;
  modalEl=document.createElement('div');inputEl=Object.assign(document.createElement('input'),{value:''});scope={register:(_mods:string[],_key:string,run:any)=>{modEnter=run;}};
  setPlaceholder(){}open(){(this as any).onOpen();}close(){closed++;(this as any).onClose();}onOpen(){}onClose(){}
  getSuggestions(query:string){return (this as any).getItems().filter((item:any)=>item.title.includes(query)).map((item:any)=>({item}));}
 }
 const ui=await load({FuzzySuggestModal:Suggest,Modal:Suggest,Component:class{},Notice:class{},setIcon(){}},{document,window,Event:window.Event,AbortController});
 const project={id:'project',title:'Project',workspaceRoot:'/project',connectionId:'machine'},row=(id:string,updatedAt:string,status='Idle')=>({id,projectId:'project',title:'Thread '+id,status,updatedAt});
 const host={projects:()=>[project],projectLabel:()=>'Project',threads:async()=>[row('c','2026-12-03','Active'),row('b','2026-12-02'),row('a','2026-12-01')]};
 const open=(selected:any[]=[])=>{const chosen:any[]=[];let backs=0;const picker=new ui.SeveralThreadsPicker({},host,{newThread:{projectKey:'draft',label:'New thread'},newThreadProject:'Draft project',previous:['a','gone'],selected,choose:(value:any)=>chosen.push(value),back:()=>{backs++;}});picker.open();return {picker,chosen,backs:()=>backs};};
 const first=open();await nextUpdate();
 assert.deepEqual(Array.from(first.picker.getItems(),(item:any)=>item.id),['a','new','c','b'],'threads of the note come first');
 const button=first.picker.modalEl.querySelector('button'),draw=(query='')=>Array.from(first.picker.getSuggestions(query),(match:any)=>{const el=document.createElement('div');first.picker.renderSuggestion(match,el);first.picker.modalEl.append(el);return {match,el};});
 assert.equal(button.disabled,true);modEnter({preventDefault(){}});assert.equal(first.chosen.length,0,'nothing selected cannot be confirmed');
 const rows=draw(),press=new window.Event('mousedown',{bubbles:true,cancelable:true});rows[0].el.dispatchEvent(press);assert.equal(press.defaultPrevented,true,'a click on a row leaves the focus in the search box');
 assert.match(rows[0].el.textContent,/Used in this note/);assert.match(rows[1].el.textContent,/Draft project/);
 for(const index of [3,1,0])first.picker.selectSuggestion(rows[index].match);
 assert.equal(closed,0,'a choice keeps the list open');assert.deepEqual(rows.map((item:any)=>item.el.getAttribute('aria-checked')),['true','true','false','true']);
 first.picker.selectSuggestion(rows[1].match);assert.equal(rows[1].el.getAttribute('aria-checked'),'false');first.picker.selectSuggestion(rows[1].match);
 assert.equal(draw('Thread c').length,1);assert.match(button.textContent,/Use 3 threads/);button.click();
 assert.deepEqual(Array.from(first.chosen[0],(item:any)=>[item.threadId,item.projectKey]),[['a','machine:project'],[undefined,'draft'],['b','machine:project']]);assert.equal(first.backs(),0);
 const again=open([...first.chosen[0],{threadId:'offline',projectKey:'other:project',label:'Offline thread'}]);await nextUpdate();modEnter({preventDefault(){}});
 assert.deepEqual(Array.from(again.chosen[0],(item:any)=>item.threadId),['a',undefined,'b','offline'],'a thread that is not listed now stays selected');
 const cancelled=open(first.chosen[0]);cancelled.picker.close();assert.equal(cancelled.backs(),1);assert.equal(cancelled.chosen.length,0);
});
