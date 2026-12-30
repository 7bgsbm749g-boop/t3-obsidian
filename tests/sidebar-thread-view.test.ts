import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {EditorState,StateField} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import * as threadStream from '../src/conversations/thread-stream';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installDomFactories,installElementHelpers} from './dom-factories';
import {t3Api} from '../src/connection/t3-api';
import {normalizeV2Snapshot} from '../src/connection/orchestration-v2';
import {glyphs,renderProviderIcon} from '../src/conversations/provider-icons';
import {noteFileAttachment} from '../src/connection/note-attachment';
const editorInfoField=StateField.define({create:()=>({file:{path:'Synthetic.md',extension:'md',vault:{getName:()=>'Synthetic vault'}}}),update:info=>info});
const compiled=build({stdin:{contents:"export * from './src/conversations/sidebar-thread-view';export * from './src/connection/speech';",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'browser',format:'cjs',write:false,external:['./thread-stream']});
async function fixture(kind='thread',parentRunning=false){
 const {document,window}=parseHTML('<html><body></body></html>');
 installElementHelpers(window);
 installDomFactories(document);
 (window as any).innerWidth=1200;(window as any).innerHeight=800;
 let activeEl:any=document.body;
 Object.defineProperty(document,'activeElement',{get:()=>activeEl,configurable:true});
 const origProtoFocus=window.HTMLElement.prototype.focus;
 window.HTMLElement.prototype.focus=function(){activeEl=this;origProtoFocus?.call(this);};
 (window.HTMLElement.prototype as any).setRangeText=function(this:any,text:string,start=0,end=this.value.length){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
 class Component{
  private listeners:Array<()=>void>=[];
  addChild(){}removeChild(){}
  load(){}unload(){for(const stop of this.listeners.splice(0))stop();}
  register(stop:()=>void){this.listeners.push(stop);}
  registerDomEvent(target:EventTarget,event:string,listener:EventListener,options?:boolean|AddEventListenerOptions){target.addEventListener(event,listener,options);this.listeners.push(()=>target.removeEventListener(event,listener,options));}
 }
 class ItemView extends Component{app:any;contentEl:any;constructor(readonly leaf:any){super();this.app=app;this.contentEl=leaf.contentEl;}async setState(){}setEphemeralState(){}}
 const choices:any[]=[];
 class FuzzySuggestModal{placeholder='';setPlaceholder(value:string){this.placeholder=value;}open(){choices.push(this);}}
 const Platform={isMobile:false,isDesktopApp:true};
 let saves=0;
 const scopes:any[]=[];class Scope{handlers:any[]=[];register(_modifiers:any,_key:any,run:any){this.handlers.push(run);}}
 const app:any={scope:new Scope(),keymap:{pushScope:(scope:any)=>scopes.push(scope),popScope:(scope:any)=>scopes.splice(scopes.indexOf(scope),1)},vault:{on(){},getFileByPath:(path:string)=>({path})},workspace:{on(){},requestSaveLayout(){saves++;},getActiveViewOfType(){},getLeavesOfType(){return [];}}},module={exports:{} as any},notices:string[]=[],watches:any[]=[],sent:any[]=[],opened:any[]=[];
 let answer=()=>'Cancel',dialogs=0;
 class DialogModal {titleEl=document.createElement('div');contentEl=document.createElement('div');open(){dialogs++;(this as any).onOpen();const label=answer();Array.from(this.contentEl.querySelectorAll('button')).find(button=>button.textContent===label)?.click();}close(){dialogs--;(this as any).onClose?.();}}
 class DialogSetting {constructor(private el:any){}addButton(build:(button:any)=>void){const el=document.createElement('button');this.el.appendChild(el);const button={setButtonText:(text:string)=>{el.textContent=text;return button;},setCta:()=>button,setDestructive:()=>button,setDisabled:()=>button,onClick:(run:()=>void)=>{el.addEventListener('click',run);return button;}};build(button);return this;}}
 class FileReader {result='data:image/png;base64,YWJj';onload?:()=>void;onloadend?:()=>void;readAsDataURL(){this.onload?.();this.onloadend?.();}abort(){}}
 let renderMarkdown:((app:any,text:string,el:any)=>Promise<void>)|undefined;
 let clock=1_000;
 const mdRenders:string[]=[];
 const context:any={module,exports:module.exports,require:(id:string)=>id==='./thread-stream'?threadStream:({ItemView,Component,Scope,FuzzySuggestModal,editorInfoField,Modal:DialogModal,Setting:DialogSetting,Platform,getLanguage:()=>'de',setIcon:()=>{},Notice:class{constructor(text:string){notices.push(text);}},MarkdownRenderer:{render:async(appArg:any,text:string,el:any)=>{mdRenders.push(text);if(renderMarkdown)return renderMarkdown(appArg,text,el);if(text.startsWith('<'))el.innerHTML=text;else el.textContent=text;}}}),document,FileReader,AbortController,Blob,setTimeout,clearTimeout,performance:{now:()=>clock}};
 runInNewContext((await compiled).outputFiles[0].text,context);
 const contentEl=document.createElement('div');document.body.appendChild(contentEl);
 let serial=0,fail=false;
 const owner:any={ending:false,selectionBars:new Set(),refreshSelectionBars(){for(const place of [...this.selectionBars])place();},isForking:()=>false,host:{uuid:()=>`id-${++serial}`,projects:()=>[],watch:({threadId:id}:any,callbacks:any)=>{const entry={id,callbacks,stopped:false};watches.push(entry);if(id==='parent')queueMicrotask(()=>callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:0,thread:{id:'parent',projectId:'project',title:'Source conversation',messages:[],activities:[],session:{status:parentRunning?'running':'ready',activeTurnId:parentRunning?'parent-run':null}}}}));return {stop:()=>{entry.stopped=true;}};}},transport:{sideChats:async()=>true,discardUnusedSideChat:async()=>{},send:async(...args:any[])=>{sent.push(args);if(fail)throw Error('Unconfirmed');}},report:(error:Error)=>notices.push(error.message),open:(target:any)=>opened.push(target)};
 const view=new module.exports.SidebarThreadView({contentEl},owner,kind);await view.onOpen();
 const target={kind,threadId:'thread',projectId:'project',environmentId:'env',title:'Synthetic',...(kind==='thread'?{}:{parent:{threadId:'parent',projectId:'project',environmentId:'env'}})};
 await view.setState({target},{});
 const snapshot=async(extra:any={})=>{[...watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:5,thread:{id:'thread',projectId:'project',messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Answer',turnId:'run',streaming:true}],activities:[],...extra}}});await Promise.resolve();await Promise.resolve();};
 return {scopes,frames:0,dialogs:()=>dialogs,advance:(ms:number)=>{clock+=ms;},context,exports:module.exports,app,window,view,contentEl,watches,snapshot,sent,notices,opened,choices,Platform,saves:()=>saves,owner,mdRenders,setMarkdownRender:(fn?:(app:any,text:string,el:any)=>Promise<void>)=>{renderMarkdown=fn;},setFail:(value:boolean)=>{fail=value;},setModal:(value:()=>string)=>{answer=value;},input:(text:string)=>{const field=contentEl.querySelector('textarea')!;field.value=text;field.dispatchEvent(new window.Event('input'));}};
}
test('native pages share transcript, preserve composer during updates, reject stale/wrong-source data and stop on close',async()=>{
 const f=await fixture();await f.snapshot();f.input('Retained draft');const field=f.contentEl.querySelector('textarea');assert.match(f.contentEl.textContent!,/Question.*Answer/s);
 await f.snapshot({messages:[{id:'reply',role:'assistant',text:'Updated',turnId:'run',streaming:true}]});assert.ok(f.contentEl.querySelector('textarea')===field,'composer textarea must be preserved');assert.equal(field!.value,'Retained draft');
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:4,thread:{id:'thread',projectId:'project',messages:[],activities:[]}}});assert.match(f.contentEl.textContent!,/Updated/);
 await f.view.onClose();assert.equal(f.watches.at(-1).stopped,true);await f.snapshot({title:'Late'});assert.doesNotMatch(f.contentEl.textContent!,/Late/);
});
test('failed send retains draft and exact command IDs; successful retry clears it',async()=>{
 const f=await fixture();await f.snapshot();f.input('Retry me');f.setFail(true);await f.view.send();assert.equal(f.view.getState().draft,'Retry me');assert.match(f.notices[0],/Unconfirmed/);f.setFail(false);await f.view.send();assert.deepEqual(f.sent[0],f.sent[1]);assert.equal(f.view.getState().draft,'');
});
test('subagent page has no composer, starts no parent monitor, and renders child links only for available local threads',async()=>{
 const f=await fixture('subagent');
 assert.deepEqual(f.watches.map(watch=>watch.id),['thread'],'Subagent view must not watch its parent thread');
 await f.snapshot({subagents:{one:{id:'one',runId:'run',title:'Visible child',status:'running',childThreadId:'child'},two:{id:'two',runId:'run',title:'No child',status:'running'}}});
 assert.ok(f.contentEl.querySelector('textarea')===null,'subagent page must not render a composer textarea');assert.match(f.contentEl.textContent!,/Visible child/);assert.match(f.contentEl.textContent!,/No child/);assert.equal(f.contentEl.querySelectorAll('a.send-to-t3-subagent').length,1);await f.view.send();assert.equal(f.sent.length,0);
});
test('opening a subagent preserves editor focus across splits, activates same-split tabs, keeps mobile drawer open, and restores pop-out focus',async()=>{
 const f=await fixture();
 const leftSplit={id:'left'},rootSplit={id:'root'},rightSplit={id:'right'},popoutSplit={id:'popout'};
 f.app.workspace.leftSplit=leftSplit;f.app.workspace.rightSplit=rightSplit;f.app.workspace.rootSplit=rootSplit;
 const editorContainer=f.window.document.createElement('div'),editorInput=f.window.document.createElement('div');
 editorInput.setAttribute('tabindex','0');editorContainer.appendChild(editorInput);f.window.document.body.appendChild(editorContainer);
 const sidebarEl=f.window.document.createElement('div');sidebarEl.setAttribute('tabindex','0');f.window.document.body.appendChild(sidebarEl);
 const mainContainer={win:f.window};
 const editorLeaf:any={parent:{id:'root-tabs'},getRoot:()=>rootSplit,getContainer:()=>mainContainer,view:{containerEl:editorContainer}};
 const rightTabs={id:'right-tabs'};
 const focusCalls:any[]=[];
 const origFocus=editorInput.focus.bind(editorInput);
 editorInput.focus=(options?:any)=>{focusCalls.push(options);origFocus();};

 // Pop-out window document: activeElement remains on the editor even after OS focus moves to main window.
 const popout=parseHTML('<html><body></body></html>');
 installElementHelpers(popout.window);
 const popoutContainer=popout.document.createElement('div'),popoutInput=popout.document.createElement('div');
 popoutInput.setAttribute('tabindex','0');popoutContainer.appendChild(popoutInput);popout.document.body.appendChild(popoutContainer);
 let popoutActiveEl:any=popoutInput,popoutHasFocus=true;
 Object.defineProperty(popout.document,'activeElement',{get:()=>popoutActiveEl,configurable:true});
 (popout.document as any).hasFocus=()=>popoutHasFocus;
 const origPopoutFocus=popoutInput.focus.bind(popoutInput);
 popoutInput.focus=()=>{popoutActiveEl=popoutInput;origPopoutFocus();};
 const popoutWindowContainer={win:popout.window};
 const popoutLeaf:any={parent:{id:'popout-tabs'},getRoot:()=>popoutSplit,getContainer:()=>popoutWindowContainer,view:{containerEl:popoutContainer}};

 let activeLeaf:any=editorLeaf,selectedRightLeaf:any=undefined,rightDrawerOpen=false;
 const viewStates:any[]=[],activated:any[]=[];
 const createdLeaves:any[]=[];
 f.app.workspace.getActiveViewOfType=()=>({leaf:activeLeaf});
 f.app.workspace.setActiveLeaf=(leaf:any,params?:any)=>{
  activeLeaf=leaf;activated.push({leaf,params});
  if(f.Platform.isMobile&&leaf.getRoot?.()!==rightSplit)rightDrawerOpen=false;
  if(leaf===popoutLeaf&&params?.focus)popoutHasFocus=true;
 };
 f.app.workspace.getRightLeaf=()=>{
  const leaf:any={parent:rightTabs,getRoot:()=>rightSplit,getContainer:()=>mainContainer,view:{containerEl:sidebarEl},async setViewState(state:any){
   viewStates.push(state);
   if(state.active){activeLeaf=leaf;sidebarEl.focus();}
  }};
  createdLeaves.push(leaf);
  return leaf;
 };
 // Model Obsidian's real revealLeaf:
 // - opens right drawer and selects the tab in the right split
 // - on desktop cross-split from main window: steals DOM focus and activeLeaf
 // - on desktop cross-split from pop-out window: Electron moves OS focus asynchronously so blur arrives later while popout.activeElement stays on popoutInput
 // - on desktop same-split: selects the tab without changing activeLeaf
 // - on mobile: opens right drawer without changing activeLeaf unless activated
 f.app.workspace.revealLeaf=async(leaf:any)=>{
  if(leaf.getRoot?.()===rightSplit){rightDrawerOpen=true;selectedRightLeaf=leaf;}
  if(f.Platform.isMobile)return;
  if(activeLeaf===popoutLeaf&&leaf.getRoot?.()!==popoutSplit){
   activeLeaf=leaf;
   setTimeout(()=>{popoutHasFocus=false;popout.window.dispatchEvent(new popout.window.Event('blur'));},10);
   return;
  }
  if(activeLeaf?.getRoot?.()===leaf.getRoot?.())return;
  activeLeaf=leaf;sidebarEl.focus();
 };
 const owner=new f.exports.SidebarThreads(f.app,{},{});
 const parent={threadId:'parent',projectId:'project',environmentId:'env'};

 // 1. Desktop editor -> new subagent preserves activeLeaf and editor DOM focus.
 editorInput.focus();focusCalls.length=0;
 await owner.open({...parent,threadId:'sub-1',title:'Subagent 1',kind:'subagent',parent});
 assert.equal(viewStates[0].active,false,'Subagent setViewState must pass active: false across splits');
 assert.ok(activeLeaf===editorLeaf,'Opening a subagent must preserve the active editor leaf');
 assert.ok(f.window.document.activeElement===editorInput,'Opening a subagent must preserve editor DOM focus');
 assert.equal(activated.length,1);
 assert.ok(activated.at(-1).leaf===editorLeaf,'setActiveLeaf must restore editorLeaf');
 assert.equal(activated.at(-1).params?.focus,true);
 assert.equal(focusCalls.at(-1)?.preventScroll,true);

 // 2. Desktop editor -> existing subagent preserves activeLeaf and editor DOM focus.
 const existingSubagentLeaf:any={parent:rightTabs,getRoot:()=>rightSplit,getContainer:()=>mainContainer,view:Object.assign(new f.exports.SidebarThreadView({contentEl:sidebarEl},f.owner,'subagent'),{target:{...parent,threadId:'sub-1',title:'Subagent 1',kind:'subagent',parent}})};
 f.app.workspace.getLeavesOfType=()=>[existingSubagentLeaf];
 activated.length=0;focusCalls.length=0;
 await owner.open({...parent,threadId:'sub-1',title:'Subagent 1',kind:'subagent',parent});
 assert.ok(activeLeaf===editorLeaf,'Existing subagent leaf must preserve editorLeaf');
 assert.ok(f.window.document.activeElement===editorInput,'Existing subagent leaf must preserve editorInput focus');

 // 3. Desktop same-split sidebar -> new AND existing nested subagent must activate the visible subagent tab.
 const rightParentLeaf:any={parent:rightTabs,getRoot:()=>rightSplit,getContainer:()=>mainContainer,view:{containerEl:sidebarEl}};
 activeLeaf=rightParentLeaf;f.app.workspace.getLeavesOfType=()=>[];viewStates.length=0;activated.length=0;createdLeaves.length=0;
 await owner.open({...parent,threadId:'sub-2',title:'Nested subagent',kind:'subagent',parent});
 assert.equal(viewStates[0].active,true,'Same-split nested subagent must pass active: true to setViewState');
 assert.ok(activeLeaf===createdLeaves[0],'Same-split nested subagent must become the active leaf');
 assert.ok(selectedRightLeaf===createdLeaves[0],'Same-split nested subagent tab must be selected');
 activeLeaf=rightParentLeaf;f.app.workspace.getLeavesOfType=()=>[existingSubagentLeaf];activated.length=0;
 await owner.open({...parent,threadId:'sub-1',title:'Subagent 1',kind:'subagent',parent});
 assert.ok(activeLeaf===existingSubagentLeaf,'Re-opening an existing nested subagent in the same split must activate it');

 // 4. Desktop pop-out editor -> opening a subagent restores pop-out window focus even when activeElement stayed on popoutInput.
 activeLeaf=popoutLeaf;popoutHasFocus=true;popoutActiveEl=popoutInput;
 f.app.workspace.getLeavesOfType=()=>[];viewStates.length=0;activated.length=0;
 await owner.open({...parent,threadId:'sub-pop',title:'Popout subagent',kind:'subagent',parent});
 assert.ok(activeLeaf===popoutLeaf,'Pop-out editor leaf must remain active');
 assert.equal(activated.at(-1).params?.focus,true,'setActiveLeaf must request focus: true when pop-out ownerDocument.hasFocus() became false');
 assert.equal(popoutHasFocus,true,'Pop-out window OS focus must be restored');
 assert.ok(popout.document.activeElement===popoutInput,'Pop-out editor DOM focus must stay on popoutInput');

 // 5. Mobile -> opening a subagent skips restoreFocus so the right mobile drawer stays open and active.
 f.Platform.isMobile=true;
 activeLeaf=editorLeaf;rightDrawerOpen=false;f.app.workspace.getLeavesOfType=()=>[];viewStates.length=0;activated.length=0;createdLeaves.length=0;
 await owner.open({...parent,threadId:'sub-mob',title:'Mobile subagent',kind:'subagent',parent});
 assert.equal(viewStates[0].active,true,'Mobile subagent must pass active: true');
 assert.equal(rightDrawerOpen,true,'Mobile right drawer must stay open when opening a subagent');
 assert.ok(activeLeaf===createdLeaves[0],'Mobile subagent leaf must be active');
 assert.ok(activated.every(call=>call.leaf!==editorLeaf),'Mobile must not call setActiveLeaf on editorLeaf');
 f.Platform.isMobile=false;

 // 6. Side-chat and regular thread views still activate normally.
 activeLeaf=editorLeaf;f.app.workspace.getLeavesOfType=()=>[];viewStates.length=0;activated.length=0;
 await owner.open({...parent,threadId:'side-1',title:'Side chat',kind:'side-chat',parent});
 assert.equal(viewStates[0].active,true,'Side chat must activate normally');
 assert.ok(activeLeaf!==editorLeaf,'Side chat must move activeLeaf to the sidebar');
 assert.equal(activated.length,1);assert.ok(activated[0].leaf===createdLeaves.at(-1),'Side chat must focus its own leaf');assert.equal(activated[0].params?.focus,true);
});

test('opening a subagent in another main-area tab group preserves editor focus while nested sidebar splits still activate',async()=>{
 const f=await fixture();
 const rootSplit={id:'root'},leftSplit={id:'left'},rightSplit={id:'right'},mainContainer={win:f.window};
 f.app.workspace.leftSplit=leftSplit;f.app.workspace.rightSplit=rightSplit;f.app.workspace.rootSplit=rootSplit;
 const editorContainer=f.window.document.createElement('div'),editorInput=f.window.document.createElement('div');
 editorInput.setAttribute('tabindex','0');editorContainer.appendChild(editorInput);f.window.document.body.appendChild(editorContainer);
 const subagentEl=f.window.document.createElement('div');subagentEl.setAttribute('tabindex','0');f.window.document.body.appendChild(subagentEl);
 const parent={threadId:'parent',projectId:'project',environmentId:'env'};
 const target={...parent,threadId:'sub-main',title:'Main split subagent',kind:'subagent',parent};
 const editorLeaf:any={parent:{id:'root-group-1'},getRoot:()=>rootSplit,getContainer:()=>mainContainer,view:{containerEl:editorContainer}};
 const mainSubagentLeaf:any={parent:{id:'root-group-2'},getRoot:()=>rootSplit,getContainer:()=>mainContainer,view:Object.assign(new f.exports.SidebarThreadView({contentEl:subagentEl},f.owner,'subagent'),{target})};
 let activeLeaf:any=editorLeaf;
 const activated:any[]=[];
 f.app.workspace.getActiveViewOfType=()=>({leaf:activeLeaf});
 f.app.workspace.setActiveLeaf=(leaf:any,params?:any)=>{activeLeaf=leaf;activated.push({leaf,params});if(leaf===mainSubagentLeaf&&params?.focus)subagentEl.focus();};
 f.app.workspace.getLeavesOfType=()=>[mainSubagentLeaf];
 f.app.workspace.revealLeaf=async(leaf:any)=>{
  if(leaf.parent!==activeLeaf?.parent){activeLeaf=leaf;subagentEl.focus();}
 };
 const owner=new f.exports.SidebarThreads(f.app,{},{});
 editorInput.focus();
 await owner.open(target);
 assert.ok(activeLeaf===editorLeaf,'Opening a subagent in another rootSplit tab group must keep the editor leaf active');
 assert.ok(f.window.document.activeElement===editorInput,'Opening a subagent in another rootSplit tab group must preserve editor DOM focus');
 assert.ok(activated.at(-1)?.leaf===editorLeaf,'setActiveLeaf must restore the editor leaf');
 assert.equal(activated.at(-1)?.params?.focus,true);

 // Different tab groups inside rightSplit still activate the nested subagent tab.
 const rightTopLeaf:any={parent:{id:'right-top'},getRoot:()=>rightSplit,getContainer:()=>mainContainer,view:{containerEl:subagentEl}};
 const rightBottomTarget={...parent,threadId:'sub-right',title:'Nested right subagent',kind:'subagent',parent};
 const rightBottomLeaf:any={parent:{id:'right-bottom'},getRoot:()=>rightSplit,getContainer:()=>mainContainer,view:Object.assign(new f.exports.SidebarThreadView({contentEl:subagentEl},f.owner,'subagent'),{target:rightBottomTarget})};
 activeLeaf=rightTopLeaf;activated.length=0;
 f.app.workspace.getLeavesOfType=()=>[rightBottomLeaf];
 await owner.open(rightBottomTarget);
 assert.ok(activeLeaf===rightBottomLeaf,'Subagent in another rightSplit tab group must activate');
});

test('chooseSubagent skips parent and child hydration, uses parent thread title, and seeds the child view',async()=>{
 const f=await fixture();
 const at='2026-11-16T12:00:00.000Z';
 const httpPaths:string[]=[],watches:any[]=[];
 let socketOpens=0,openedView:any;
 const leaf:any={contentEl:f.window.document.createElement('div'),async setViewState(state:any){
  openedView=new f.exports.SidebarThreadView(leaf,owner,'subagent');leaf.view=openedView;await openedView.onOpen();await openedView.setState(state.state,{});
 }};
 f.window.document.body.appendChild(leaf.contentEl);
 f.app.workspace.getLeavesOfType=()=>[];
 f.app.workspace.getRightLeaf=()=>leaf;
 f.app.workspace.revealLeaf=async()=>{};
 const omitted=(prefix:string,runId:string)=>Array.from({length:40},(_,i)=>({id:`${prefix}-tool-${i}`,type:'command_execution',runId,ordinal:i+1,status:'completed',outputOmitted:true,updatedAt:at}));
 const api=t3Api(async path=>{
  httpPaths.push(path);
  if(path.includes('/parent/bounded')){
   return {snapshotSequence:10,hasMoreHistory:false,projection:{
    thread:{id:'parent',projectId:'project',title:'Canonical Parent Title',latestRunId:'run-1'},
    runs:[{id:'run-1',ordinal:1,status:'completed',userMessageId:'p-user'}],
    messages:[],runtimeRequests:[],turnItems:omitted('parent','run-1'),
    subagents:[{id:'sub-1',runId:'run-1',title:'Inspect worker',status:'completed',childThreadId:'child'}],
   }};
  }
  if(path.includes('/child/bounded')){
   return {snapshotSequence:15,hasMoreHistory:false,projection:{
    thread:{id:'child',projectId:'child-project',title:'Inspect worker',latestRunId:'c-run'},
    runs:[{id:'c-run',ordinal:1,status:'completed',userMessageId:'c-user'}],
    messages:[{id:'c-user',role:'user',runId:'c-run',text:'Check files',streaming:false,createdAt:at},{id:'c-reply',role:'assistant',runId:'c-run',text:'Seeded chooser reply',streaming:false,createdAt:at}],
    runtimeRequests:[],turnItems:omitted('child','c-run'),subagents:[],
   }};
  }
  throw Error('Unexpected path: '+path);
 },'https://synthetic.invalid',()=>{socketOpens++;throw Error('chooseSubagent must not open hydration socket');});
 const owner=new f.exports.SidebarThreads(f.app,{},{
  uuid:()=>'id',projects:()=>[],
  access:async()=>({origin:'https://synthetic.invalid',api}),
  watch:(target:any,callbacks:any)=>{const entry={target,callbacks,stopped:false};watches.push(entry);return {stop:()=>{entry.stopped=true;}};},
 });
 try{
  const originalOpenSubagent=owner.openSubagent.bind(owner);
  let openedPromise:Promise<void>|undefined;
  owner.openSubagent=(ref:any)=>(openedPromise=originalOpenSubagent(ref));
  await owner.chooseSubagent({kind:'thread',environmentId:'env',projectId:'project',threadId:'parent',title:'Daily note.md'});
  assert.equal(f.choices.length,1,'chooseSubagent must open the chooser modal');
  const modal=f.choices[0],items=modal.getItems();
  assert.equal(items.length,1);
  assert.equal(modal.getItemText(items[0]),'Inspect worker · completed');
  modal.onChooseItem(items[0]);
  assert.ok(openedPromise,'Selecting a chooser item must call openSubagent');
  await openedPromise;
  await Promise.resolve();await Promise.resolve();
  assert.equal(socketOpens,0,'chooseSubagent and openSubagent must perform zero hydration RPCs');
  assert.ok(httpPaths.every(path=>path.endsWith('/bounded?compactTurnItems=1')));
  assert.equal(leaf.contentEl.querySelector('.t3-chat-status')!.hidden,true,'Chosen subagent must render seeded snapshot immediately');
  assert.match(leaf.contentEl.textContent!,/Seeded chooser reply/);
  assert.match(leaf.contentEl.textContent!,/Context from · Canonical Parent Title/);
  assert.doesNotMatch(leaf.contentEl.textContent!,/Daily note\.md/);
 }finally{api.disposeUnaryRpc?.();await openedView?.onClose();}
});

test('re-opening an already-online subagent does not overwrite hydrated tool output or HTML results with an unhydrated seed',async()=>{
 const f=await fixture('subagent');
 const hydratedActivities=[
  {id:'v2:tool-1',kind:'tool.completed',turnId:'run',summary:'command',payload:{toolCallId:'tool-1',status:'completed',data:{output:'Hydrated tool output'}}},
  {id:'v2:image-1',kind:'response.image',turnId:'run',summary:'Image',payload:{itemId:'image-1',imageSources:[{kind:'file',path:'/synthetic/chart.png'}]}},
  {id:'v2:html-1',kind:'response.html',turnId:'run',summary:'Chart',payload:{itemId:'html-1',htmlRender:{attachmentId:'chart_1',title:'Result chart',height:240}}},
 ];
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:25,thread:{id:'thread',projectId:'project',messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Answer',turnId:'run',streaming:false}],activities:hydratedActivities,turns:{run:{turnId:'run',state:'completed'}}}}});
 await Promise.resolve();await Promise.resolve();
 assert.match(f.contentEl.textContent!,/```t3-html/);
 assert.match(f.contentEl.textContent!,/```t3-image/);
 assert.equal(f.view.state.activities.find((a:any)=>a.id==='v2:tool-1')?.payload?.data?.output,'Hydrated tool output');
 // Unhydrated seed at a higher global snapshotSequence must be ignored while the view is online.
 f.view.seedSnapshot({snapshotSequence:30,thread:{id:'thread',projectId:'project',messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Answer',turnId:'run',streaming:false}],activities:[{id:'v2:tool-1',kind:'tool.completed',turnId:'run',summary:'command',payload:{toolCallId:'tool-1',status:'completed',data:{}}}],turns:{run:{turnId:'run',state:'completed'}}}});
 await Promise.resolve();await Promise.resolve();
 assert.match(f.contentEl.textContent!,/```t3-html/,'Existing online subagent must retain hydrated HTML results');
 assert.match(f.contentEl.textContent!,/```t3-image/,'Existing online subagent must retain hydrated image results');
 assert.equal(f.view.state.activities.find((a:any)=>a.id==='v2:tool-1')?.payload?.data?.output,'Hydrated tool output','Existing online subagent must retain hydrated tool output');
 // When offline/reconnecting, seedSnapshot still populates the view immediately.
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.reconnecting(Error('Offline'));
 f.view.seedSnapshot({snapshotSequence:35,thread:{id:'thread',projectId:'project',messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Offline seed text',turnId:'run',streaming:false}],activities:[],turns:{run:{turnId:'run',state:'completed'}}}});
 await Promise.resolve();await Promise.resolve();
 assert.match(f.contentEl.textContent!,/Offline seed text/,'Offline subagent must still accept a seed snapshot');
});
test('wrong project snapshot disables sending and never renders its messages',async()=>{
 const f=await fixture();await f.snapshot({projectId:'other'});f.input('Do not send');assert.doesNotMatch(f.contentEl.textContent!,/Question/);assert.equal(f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled,true);await f.view.send();assert.equal(f.sent.length,0);
});
test('a missing side chat stops reconnecting and can open the original chat',async()=>{
 const f=await fixture('side-chat');
 const child=f.watches.find(watch=>watch.id==='thread');
 const parent=f.watches.find(watch=>watch.id==='parent');
 const status=f.contentEl.querySelector('.t3-chat-status')!;
 child.callbacks.reconnecting(new threadStream.PendingThreadError('thread',true));
 assert.equal(child.stopped,true);
 assert.equal(parent.stopped,false);
 assert.match(status.textContent!,/side chat is no longer available/i);
 assert.equal(f.view.canCite,false,'its message box cannot send');
 await f.snapshot({title:'Late response'});
 child.callbacks.reconnecting(Error('Late error'));
 assert.match(status.textContent!,/side chat is no longer available/i);
 assert.doesNotMatch(f.contentEl.textContent!,/Late response/);
 assert.equal(f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Use reply in original"]')!.disabled,true);
 assert.ok(f.contentEl.querySelector('[aria-label="New chat"]'));
 assert.match(f.contentEl.querySelector('[aria-label^="Open original chat"]')!.textContent!,/Original chat · Source conversation/);
 f.contentEl.querySelector<HTMLButtonElement>('[aria-label^="Open original chat"]')!.click();
 await Promise.resolve();
 assert.equal(f.opened[0]?.threadId,'parent');
 assert.equal(f.opened[0]?.kind,'thread');
});
test('New chat from a linked note opens an independent draft with an explicit note reference',async()=>{
 const f=await fixture(),path='11 个人思考/随笔.md',project={key:'linked-project',label:'Obsidian',projectId:'project',environmentId:'env',workspaceRoot:'/vault'};
 let draftState:any;f.app.workspace.getRightLeaf=(split:boolean)=>{assert.equal(split,false);return {setViewState:async(state:any)=>{draftState=state;}};};f.app.workspace.revealLeaf=async()=>{};
 const host:any={projects:()=>[project],ready:()=>true,uuid:()=> 'note-reference-id',noteProject:(notePath:string)=>{assert.equal(notePath,path);return project;}};
 const owner=new f.exports.SidebarThreads(f.app,{},host);await owner.startNewChat(undefined,path);
 assert.equal(draftState.type,'t3-thread');assert.equal(draftState.state.target,undefined);assert.equal(draftState.state.notePath,path);
 f.owner.host.projects=()=>[project];f.owner.transport.defaults=async()=>({modelSelection:{instanceId:'codex',model:'model'}});f.owner.transport.catalog=async()=>[];
 await f.view.setState(draftState.state,{});
 assert.equal(f.view.getState().draft,'@'+path+' ');
 assert.equal(f.view.composer.options().context.records[0].kind,'mention');assert.equal(f.view.composer.options().context.records[0].path,path);
 const source=f.contentEl.querySelector('.t3-chat-source-note')!;
 assert.equal(source.textContent,'Source note · '+path);assert.equal(source.getAttribute('title'),path);assert.equal(source.getAttribute('aria-label'),'Source note · '+path);
 f.input('Start without the note');assert.equal(f.view.composer.options().context,undefined);
});
test('the first message carries the note only while its reference is in the text',async()=>{
 const f=await fixture(),path='Folder/Note.md',project={key:'project',label:'Project',projectId:'project',environmentId:'env'},note={path,footer:'\n\nFooter'},launched:any[]=[],read:string[]=[];
 f.owner.host.projects=()=>[project];f.owner.host.noteContext=async(value:string)=>{read.push(value);return note;};f.owner.transport.defaults=async()=>({});f.owner.transport.catalog=async()=>[];
 f.owner.transport.launch=async(...args:any[])=>{launched.push(args);return {kind:'thread',threadId:'thread',projectId:'project',environmentId:'env',title:'New'};};
 const without=['Explain something else','> @'+path+' was cited\n\nWhat is it?','Read @'+path+'.txt','Read @'+path+'x'];
 for(const text of ['@'+path+' Explain this','What is in @'+path+'?',...without]){await f.view.setState({project,notePath:path},{});f.input(text);await f.view.send();}
 assert.deepEqual(launched.map(args=>[args[1],args[6]]),[['@'+path+' Explain this',note],['What is in @'+path+'?',note],...without.map(text=>[text,undefined])]);assert.deepEqual(read,[path,path]);
});
test('an archived side chat offers a new chat or the original chat, and takes no selected text',async()=>{
 const f=await fixture('side-chat');await f.snapshot({archivedAt:'2026-01-01T00:00:00Z'});
 assert.match(f.contentEl.querySelector('.t3-chat-status')!.textContent!,/Start a new chat or open the original chat/);assert.equal(f.view.canCite,false);
});
const noteDraft=async(path:string)=>{
 const f=await fixture(),project={key:'https:project',label:'Project',projectId:'project',environmentId:'env'},launched:any[]=[],read:string[]=[];let fail=false;
 f.owner.host.projects=()=>[project];f.owner.host.noteContext=async(value:string)=>{read.push(value);return {path:value,footer:'\n\n'+value,file:noteFileAttachment(value,'Text of '+value)};};f.owner.transport.defaults=async()=>({});f.owner.transport.catalog=async()=>[];
 f.owner.transport.launch=async(...args:any[])=>{launched.push(structuredClone(args.slice(0,7)));if(fail)throw Error('Unconfirmed');return {kind:'thread',threadId:'thread',projectId:'project',environmentId:'env',title:'New'};};
 await f.view.setState({project,notePath:path},{});const input=messageBox(f);
 return {...f,project,launched,read,input,fail:(value:boolean)=>{fail=value;}};
};
test('a draft follows its note when the note or its folder is renamed',async()=>{
 const f=await noteDraft('Folder/Untitled.md');f.input.value+='Explain this';f.input.dispatchEvent(new f.window.Event('input'));
 f.view.noteMoved('Folder/Other.md','Folder/X.md');f.view.noteMoved('Fold','X');assert.equal(f.view.getState().notePath,'Folder/Untitled.md');
 f.view.noteMoved('Folder/Untitled.md','Folder/Plan.md');f.view.noteMoved('Folder','Work');
 assert.equal(f.view.getState().draft,'@Work/Plan.md Explain this');assert.equal(f.contentEl.querySelector('.t3-chat-source-note')!.textContent,'Source note · Work/Plan.md');
 const [record]=f.view.composer.options().context.records;assert.equal(record.path,'Work/Plan.md');assert.equal(record.label,'Work/Plan.md');
 await f.view.send();assert.equal(f.launched[0][1],'@Work/Plan.md Explain this');assert.deepEqual(f.read,['Work/Plan.md']);
});
test('a retry sends the same message, also after the note was renamed or the app was restarted',async()=>{
 const f=await noteDraft('Note.md');f.fail(true);await f.view.send();f.view.noteMoved('Note.md','Plan.md');assert.equal(f.view.getState().draft,'@Note.md ');await f.view.send();
 f.app.vault.getFileByPath=()=>null;await f.view.setState(JSON.parse(JSON.stringify(f.view.getState())),{});f.fail(false);await f.view.send();
 assert.equal(f.launched.length,3);assert.equal(f.launched[0][6].file.name,'Note.md');for(const args of f.launched)assert.deepEqual(JSON.parse(JSON.stringify(args)),JSON.parse(JSON.stringify(f.launched[0])));assert.deepEqual(f.read,['Note.md']);
 f.fail(true);await f.view.setState({project:f.project,draft:'Text',pending:{text:'Text',commandId:'c',messageId:'m',threadId:'t',options:{},note:'Note.md'}},{});await f.view.send();assert.equal(f.launched[3][6],undefined,'a saved note of an older version');
});
test('a message that is too long with its note stays a draft that can be changed',async()=>{
 const f=await noteDraft('Note.md');f.input.value+='x'.repeat(119_985);f.input.dispatchEvent(new f.window.Event('input'));await f.view.send();
 assert.equal(f.launched.length,0);assert.match(f.notices[0],/at most 120,000/);assert.equal(f.view.getState().pending,undefined);
 f.input.value='@Note.md Short';f.input.dispatchEvent(new f.window.Event('input'));await f.view.send();assert.equal(f.launched[0][1],'@Note.md Short');
});
test('a message that went without the file of its note says so',async()=>{
 const f=await noteDraft('Note.md'),launch=f.owner.transport.launch;f.owner.transport.launch=async(...args:any[])=>{args[7]();return launch(...args);};
 await f.view.send();assert.equal(f.notices.length,1);assert.match(f.notices[0],/only the path of “Note\.md”.*larger than 1 MB/);assert.equal(f.view.getState().draft,'');
});
test('a draft in a tab that Obsidian has not loaded follows its note',async()=>{
 const f=await fixture(),moved:string[][]=[],handlers:any={};f.app.vault.on=(name:string,run:unknown)=>{handlers[name]=run;};
 const tab=(notePath:string)=>{const leaf:any={isDeferred:true,loads:0,getViewState:()=>({type:'t3-thread',state:{notePath}}),view:{},loadIfDeferred:async()=>{leaf.loads++;leaf.isDeferred=false;leaf.view=Object.assign(Object.create(f.exports.SidebarThreadView.prototype),{noteMoved:(...args:string[])=>{moved.push([notePath,...args]);}});}};return leaf;};
 const tabs=[tab('Folder/Note.md'),tab('Other/Note.md')];f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-thread'?tabs:[];
 new f.exports.SidebarThreads(f.app,{register(){},registerView(){},addCommand(){},registerEvent(){},registerEditorExtension(){}},f.owner.host).install();
 handlers.rename({path:'Work'},'Folder');await settle();assert.deepEqual(moved,[['Folder/Note.md','Folder','Work']]);assert.deepEqual(tabs.map(leaf=>leaf.loads),[1,0],'other tabs stay unloaded');
});
test('closing a side chat that was never used deletes it, and nothing else does',async()=>{
 const run=async(change:(f:any)=>Promise<void>|void,snapshot:any={messages:[]},kind='side-chat')=>{
  const f=await fixture(kind),discarded:string[]=[];f.owner.transport.discardUnusedSideChat=async(target:any)=>{discarded.push(target.threadId);};if(snapshot)await f.snapshot(snapshot);await change(f);await f.view.onClose();return discarded;
 };
 assert.deepEqual(await run(()=>{}),['thread']);assert.deepEqual(await run(f=>f.input('Not sent')),['thread'],'as in T3');
 assert.deepEqual(await run(f=>{f.view.leaf.parent={};}),[],'the tab stays: a layout change or a reload');assert.deepEqual(await run(f=>{f.owner.ending=true;}),[],'the plugin or the app ends');
 assert.deepEqual(await run(()=>{},{}),[],'it has messages');assert.deepEqual(await run(()=>{},{messages:[],turns:{run:{turnId:'run',state:'running'}}}),[],'it has a run');assert.deepEqual(await run(()=>{},undefined),['thread']);
 assert.deepEqual(await run(()=>{},null),[],'its content is not known');assert.deepEqual(await run(f=>{f.setFail(true);f.input('Text');return f.view.send();}),[],'a send is not confirmed');assert.deepEqual(await run(()=>{},{messages:[]},'thread'),[],'an ordinary thread');
});
async function settling(kind='thread',on=true){
 const f=await fixture(kind);let closed=0;f.owner.host.closeSettled=()=>on;f.view.leaf.getViewState=()=>({pinned:f.view.leaf.pinned});f.view.leaf.detach=()=>{closed++;};
 const snapshot=(extra:any={})=>f.snapshot({settledOverride:null,...extra});
 return {...f,snapshot,closed:()=>closed,settle:()=>snapshot({settledOverride:'settled'}),watch:(id:string)=>[...f.watches].reverse().find(watch=>watch.id===id)};
}
test('the tab of a chat closes when its thread is settled, and only when the user wants it',async()=>{
 const f=await settling();await f.snapshot();assert.equal(f.closed(),0);await f.settle();assert.equal(f.closed(),1);
 const off=await settling('thread',false);await off.snapshot();await off.settle();assert.equal(off.closed(),0);
});
test('a thread that was already settled when it was opened stays open until it is settled again',async()=>{
 const f=await settling();await f.settle();await f.settle();assert.equal(f.closed(),0);
 await f.snapshot({settledOverride:'active'});assert.equal(f.closed(),0);await f.settle();assert.equal(f.closed(),1);
});
test('a chat settled while Obsidian was closed closes after the restart',async()=>{
 const f=await settling();await f.snapshot();const saved=JSON.parse(JSON.stringify(f.view.getState()));
 const next=await settling();await next.view.setState(saved,{});await next.settle();assert.equal(next.closed(),1);
});
test('a settled chat keeps its tab while it is pinned, has unsent text or still runs',async()=>{
 const pinned=await settling();await pinned.snapshot();pinned.view.leaf.pinned=true;await pinned.settle();assert.equal(pinned.closed(),0);
 const draft=await settling();await draft.snapshot();draft.input('Not sent');await draft.settle();assert.equal(draft.closed(),0);
 draft.input('');await draft.settle();assert.equal(draft.closed(),0,'deleting the text does not close the tab under the cursor');
 const context=await settling();await context.snapshot();context.view.draftContext={version:1,records:[{contextId:'selection'}]};await context.settle();assert.equal(context.closed(),0);
 const failed=await settling();await failed.snapshot();failed.setFail(true);failed.input('Unconfirmed');await failed.view.send();await failed.settle();assert.equal(failed.closed(),0);
 const running=await settling();await running.snapshot();
 await running.snapshot({settledOverride:'settled',session:{status:'running',activeTurnId:'run'},latestTurn:{turnId:'run',state:'running'}});assert.equal(running.closed(),0);
 await running.snapshot({settledOverride:'settled',session:{status:'ready',activeTurnId:null},latestTurn:{turnId:'run',state:'completed'}});assert.equal(running.closed(),1,'it closes when the work ends');
 const approval=await settling();await approval.snapshot();
 await approval.snapshot({settledOverride:'settled',hasPendingApprovals:true});assert.equal(approval.closed(),0,'pending approval keeps loaded tab open');
 await approval.snapshot({settledOverride:'settled',hasPendingApprovals:false});assert.equal(approval.closed(),1,'it closes after approval clears');
 const background=await settling();await background.snapshot();
 await background.snapshot({settledOverride:'settled',backgroundLiveness:true});assert.equal(background.closed(),0,'background work keeps loaded tab open');
 await background.snapshot({settledOverride:'settled',backgroundLiveness:false});assert.equal(background.closed(),1,'it closes after background work ends');
 for(const state of ['starting','recording','transcribing','kept'] as const){
  const voice=await settling();(voice.window as any).requestAnimationFrame=()=>1;(voice.window as any).cancelAnimationFrame=()=>{};await voice.snapshot();let stopped=0;
  (voice.view.composer as any).voice={state,controller:new AbortController(),recorder:{level:()=>0,stop(){stopped++;}}};
  await voice.settle();assert.equal(voice.closed(),0,`voice ${state} keeps tab open`);assert.equal(stopped,0,`voice ${state} is not stopped`);
 }
 const speech=await settling();await speech.snapshot();
 (speech.view.composer as any).recognition={abort(){}};
 await speech.settle();assert.equal(speech.closed(),0,'browser dictation keeps tab open');
 const reading=await settling();await reading.snapshot();
 (reading.view.composer as any).readers.add({abort(){}});
 await reading.settle();assert.equal(reading.closed(),0,'in-flight image read keeps tab open');
});
test('loaded tabs stay open for v2 background commands, provider background tasks, and waiting secret or link cards',async()=>{
 const v2=(projection:any):any=>normalizeV2Snapshot({snapshotSequence:1,projection:{thread:{id:'thread',projectId:'project',settledOverride:'settled',activeProviderThreadId:'pt-1',...projection.thread},messages:[],runs:[{id:'r1',status:'completed',ordinal:1}],turnItems:[],runtimeRequests:[],subagents:[],...projection}});
 const runCase=async(label:string,busyProj:any,idleProj:any)=>{
  const f=await settling();await f.snapshot();
  const busySnap=v2(busyProj);
  assert.equal(busySnap.thread.backgroundLiveness,false,`${label} does not widen note-settlement backgroundLiveness`);
  assert.equal(busySnap.thread.sidebarBackgroundWork,true,`${label} marks sidebarBackgroundWork`);
  await f.snapshot(busySnap.thread);assert.equal(f.closed(),0,`${label} keeps loaded tab open`);
  await f.snapshot(v2(idleProj).thread);assert.equal(f.closed(),1,`${label} closes once clear`);
 };
 await runCase('background command',{turnItems:[{id:'cmd',type:'command_execution',status:'running',ordinal:1,runId:'r1'}]},{turnItems:[{id:'cmd',type:'command_execution',status:'completed',ordinal:1,runId:'r1'}]});
 await runCase('provider pendingBackgroundTasks',{providerThreads:[{id:'pt-1',pendingBackgroundTasks:[{taskId:'bg1',kind:'command'}]}]},{providerThreads:[{id:'pt-1',pendingBackgroundTasks:[]}]});
 await runCase('pending secret_request',{turnItems:[{id:'sec',type:'secret_request',status:'completed',ordinal:1,runId:'r1',secretStatus:'pending'}]},{turnItems:[{id:'sec',type:'secret_request',status:'completed',ordinal:1,runId:'r1',secretStatus:'submitted'}]});
 await runCase('pending link_request',{turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending'}]},{turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'linked'}]});
 const staleLinkByUser=v2({messages:[{id:'u2',role:'user',text:'Continue',createdBy:'user',createdAt:'2026-12-29T10:05:00Z',runId:'r2',streaming:false}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(staleLinkByUser.thread.sidebarBackgroundWork,false,'user message after link_request moves past unanswered link card');
 const staleLinkByRun=v2({runs:[{id:'r1',status:'completed',ordinal:1,requestedAt:'2026-12-29T09:59:00Z'},{id:'r2',status:'completed',ordinal:2,requestedAt:'2026-12-29T10:05:00Z'}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(staleLinkByRun.thread.sidebarBackgroundWork,false,'later completed run moves past unanswered link card');
 const freshLink=v2({runs:[{id:'r1',status:'completed',ordinal:1,requestedAt:'2026-12-29T09:59:00Z'}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(freshLink.thread.sidebarBackgroundWork,true,'link_request created during the latest run still waits on user');
 const scheduledLink=v2({messages:[{id:'u2',role:'user',text:'Cron',createdBy:'user',scheduledTaskId:'sched-1',createdAt:'2026-12-29T10:05:00Z',updatedAt:'2026-12-29T10:05:00Z',runId:'r2',streaming:false}],runs:[{id:'r1',status:'completed',ordinal:1,requestedAt:'2026-12-29T09:59:00Z'},{id:'r2',status:'failed',ordinal:2,userMessageId:'u2',requestedAt:'2026-12-29T10:05:00Z'}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(scheduledLink.thread.sidebarBackgroundWork,true,'scheduled-task message with failed run does not dismiss link card');
 const idleCompactLink=v2({messages:[{id:'c1',role:'user',text:'/compact',createdBy:'agent',creationSource:'server',createdAt:'2026-12-29T10:05:00Z',updatedAt:'2026-12-29T10:05:00Z',runId:'r2',streaming:false}],runs:[{id:'r1',status:'completed',ordinal:1,requestedAt:'2026-12-29T09:59:00Z'},{id:'r2',status:'completed',ordinal:2,userMessageId:'c1',requestedAt:'2026-12-29T10:05:00Z'}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(idleCompactLink.thread.sidebarBackgroundWork,true,'silent idle compaction run does not dismiss link card');
 const failedCompactLink=v2({messages:[{id:'c1',role:'user',text:'/compact',idleCompaction:{mode:'before_cache_expires'},createdBy:'agent',creationSource:'server',createdAt:'2026-12-29T10:05:00Z',updatedAt:'2026-12-29T10:05:00Z',runId:'r2',streaming:false}],runs:[{id:'r1',status:'completed',ordinal:1,requestedAt:'2026-12-29T09:59:00Z'},{id:'r2',status:'completed',ordinal:2,userMessageId:'c1',requestedAt:'2026-12-29T10:05:00Z'}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'},{id:'cmp',type:'compaction',status:'failed',ordinal:2,runId:'r2'}]});
 assert.equal(failedCompactLink.thread.sidebarBackgroundWork,false,'non-silent failed-compaction run moves past link card');
 const updatedAfterLink=v2({messages:[{id:'u2',role:'user',text:'Delivered',createdBy:'user',createdAt:'2026-12-29T09:58:00Z',updatedAt:'2026-12-29T10:05:00Z',runId:'r2',streaming:false}],turnItems:[{id:'lnk',type:'link_request',status:'completed',ordinal:1,runId:'r1',linkStatus:'pending',startedAt:'2026-12-29T10:00:00Z'}]});
 assert.equal(updatedAfterLink.thread.sidebarBackgroundWork,false,'user message updatedAt after link card moves past it');
 const watched=await settling('side-chat');
 const watchSnap=(pullRequests:any[])=>v2({thread:{id:'thread',projectId:'project',settledOverride:null,pullRequests}});
 assert.equal(watchSnap([{watch:{until:'merged'}}]).thread.sidebarBackgroundWork,true,'watched PR on thread sets sidebarBackgroundWork');
 await watched.snapshot(watchSnap([{watch:{until:'merged'}}]).thread);
 const watchParent=(settledOverride:string|null=null)=>watched.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride}}});
 watchParent();watchParent('settled');assert.equal(watched.closed(),0,'watched PR on side chat keeps tab open when original settles');
 await watched.snapshot(watchSnap([]).thread);assert.equal(watched.closed(),1,'side chat closes once PR watch ends');
 const rolledBack=v2({runs:[{id:'r1',status:'rolled_back',ordinal:1}],providerThreads:[{id:'pt-1',pendingBackgroundTasks:[{taskId:'bg1',kind:'command'}]}]});
 assert.equal(rolledBack.thread.sidebarBackgroundWork,false,'rolled back run clears provider roster work unless kept');
});
test('a side chat closes with its original chat',async()=>{
 const f=await settling('side-chat');await f.snapshot();
 const original=(settledOverride:string|null=null)=>f.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride}}});
 original();assert.equal(f.closed(),0);original('settled');assert.equal(f.closed(),1);
 const busy=await settling('side-chat');await busy.snapshot({backgroundLiveness:true});
 const parent=(settledOverride:string|null=null)=>busy.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride}}});
 parent();parent('settled');assert.equal(busy.closed(),0,'side chat background work keeps its tab open when original settles');
 await busy.snapshot({backgroundLiveness:false});assert.equal(busy.closed(),1,'side chat closes once its own background work ends');
 const raced=await settling('side-chat');
 await raced.view.setState({...raced.view.getState(),settledSeen:{own:false,original:false}},{});
 raced.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride:'settled'}}});
 assert.equal(raced.closed(),0,'side chat does not close before its own state is known');
 await raced.snapshot({settledOverride:null,session:{status:'running',activeTurnId:'run'},latestTurn:{turnId:'run',state:'running'}});
 assert.equal(raced.closed(),0,'busy side chat stays open once its own snapshot arrives');
 await raced.snapshot({settledOverride:null,session:{status:'ready',activeTurnId:null},latestTurn:{turnId:'run',state:'completed'}});
 assert.equal(raced.closed(),1,'side chat closes once its own run completes');
 const unusedRace=await settling('side-chat');const discarded:string[]=[];
 unusedRace.owner.transport.discardUnusedSideChat=async(target:any)=>{discarded.push(target.threadId);};
 unusedRace.view.leaf.detach=()=>{unusedRace.view.leaf.parent=undefined;void unusedRace.view.onClose();};
 await unusedRace.view.setState({...unusedRace.view.getState(),settledSeen:{own:false,original:false}},{});
 unusedRace.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride:'settled'}}});
 assert.deepEqual(discarded,[],'not discarded before own snapshot arrives');
 await unusedRace.snapshot({settledOverride:null,messages:[]});
 assert.deepEqual(discarded,['thread'],'unused side chat is discarded once its own snapshot proves it unused');
 const archived=await settling('side-chat');await archived.snapshot();
 const archParent=(settledOverride:string|null=null)=>archived.watch('parent').callbacks.item({kind:'snapshot',snapshot:{thread:{id:'parent',projectId:'project',messages:[],activities:[],settledOverride}}});
 archParent();await archived.snapshot({archivedAt:'2026-12-29T00:00:00Z'});
 archParent('settled');assert.equal(archived.closed(),1,'archived side chat still closes when its original chat settles');
});
test('tabs that Obsidian has not loaded are checked with one read per machine',async()=>{
 const f=await fixture(),closed:string[]=[],reads:any[]=[];let on=true,during=()=>{};
 const leaf=(threadId:string,state:any={},view:any={})=>{const entry:any={isDeferred:true,parent:{},getViewState:()=>({...view,state:{target:{kind:'thread',threadId,projectId:'project',environmentId:'env',title:threadId},settledSeen:{own:false},...state}}),detach(){entry.parent=undefined;closed.push(threadId);}};return entry;};
 const unknownSettled=leaf('unknown-settled',{settledSeen:undefined}),unknownOpen=leaf('unknown-open',{settledSeen:undefined});
 const late:any=leaf('late'),leaves:any[]=[leaf('settled'),leaf('open'),leaf('draft',{draft:'Text'}),leaf('context',{context:{version:1,records:[{}]}}),unknownSettled,unknownOpen,leaf('pinned',{},{pinned:true}),leaf('busy'),leaf('queued'),late,{...leaf('loaded'),isDeferred:false}];
 f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-thread'?leaves:[];
 let unknownOpenState:string|null=null;
 const rows=()=>[...['settled','draft','context','unknown-settled','pinned','busy','queued','late'].map(id=>({id,settledOverride:'settled' as string|null,...(id==='busy'?{status:'running'}:id==='queued'?{status:'queued'}:{})})),{id:'open',settledOverride:null},{id:'unknown-open',settledOverride:unknownOpenState}];
 const threads=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>on,threadRows:async(environmentId:string,ids:string[])=>{reads.push([environmentId,ids.length]);during();return rows();}});
 on=false;await threads.closeSettledInBackground();assert.deepEqual(reads,[]);on=true;
 during=()=>{late.isDeferred=false;};await threads.closeSettledInBackground();
 assert.deepEqual(reads,[['env',7]],'only eligible tabs (including pre-update unknown baselines) are read');
 assert.deepEqual(closed,['settled'],'already-settled unknown tab, queued tab, busy tab, and late-loaded tab stay open');
 // On the second round, unknown-settled is now skipped, while unknown-open closes once settled.
 during=()=>{};unknownOpenState='settled';
 await threads.closeSettledInBackground();
 assert.deepEqual(reads[1],['env',4],'unknown-settled baseline is remembered and skipped on later rounds');
 assert.deepEqual(closed,['settled','unknown-open'],'pre-update tab seen open closes when later settled');
 leaves.splice(0,leaves.length,leaf('pinned',{},{pinned:true}));await threads.closeSettledInBackground();assert.equal(reads.length,2,'without eligible tabs T3 is not asked');
});
test('unloaded side chats stay open when their own row fails, cap background reads at 64 ids, and respect throttled reads',async()=>{
 const f=await fixture(),closed:string[]=[],asked:string[][]=[];
 const sideLeaf=(threadId:string,parentId:string)=>({isDeferred:true,parent:{},getViewState:()=>({state:{target:{kind:'side-chat',threadId,projectId:'project',environmentId:'env',title:threadId,parent:{threadId:parentId,projectId:'project',environmentId:'env',title:'Parent'}},settledSeen:{own:false,original:false}}}),detach(){closed.push(threadId);}});
 const sideLeaves=[sideLeaf('side-refused','parent-1'),sideLeaf('side-archived','parent-1')];
 f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-side-chat'?sideLeaves:[];
 let throttled=true;
 const threads=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async(_env:string,ids:string[],refused?:(id:string)=>void)=>{
  asked.push(ids);
  if(throttled)return undefined;
  refused?.('side-refused');
  return [{id:'parent-1',settledOverride:'settled'}];
 }});
 await threads.closeSettledInBackground();assert.deepEqual(closed,[],'throttled read closes nothing');
 throttled=false;await threads.closeSettledInBackground();
 assert.deepEqual(closed,['side-archived'],'refused side chat stays open while absent archived side chat closes');
 // Cap at 64 ids per machine per round, rotating oldest-checked first.
 const many=Array.from({length:70},(_,i)=>({isDeferred:true,parent:{},getViewState:()=>({state:{target:{kind:'thread',threadId:`t-${i}`,projectId:'project',environmentId:'env',title:`t-${i}`},settledSeen:{own:false}}}),detach(){}}));
 f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-thread'?many:[];
 asked.length=0;
 const tMany=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async(_e:string,ids:string[])=>{asked.push([...ids]);return ids.map(id=>({id,settledOverride:null}));}});
 await tMany.closeSettledInBackground();assert.equal(asked[0].length,64,'first round caps at 64 ids');
 await tMany.closeSettledInBackground();assert.equal(asked[1].length,64,'second round caps at 64 ids');
 for(let i=64;i<70;i++)assert.ok(asked[1].includes(`t-${i}`),`second round checks remaining tab t-${i} first`);
});
test('pre-update busy tabs record an open baseline, held-queue side chats stay open, and rotation/backoff/keyed baselines work',async()=>{
 const f=await fixture(),closed:string[]=[];
 const mk=(threadId:string,state:any={})=>{const entry:any={isDeferred:true,parent:{},getViewState:()=>({state:{target:{kind:'thread',threadId,projectId:'project',environmentId:'env',title:threadId},...state}}),detach(){entry.parent=undefined;closed.push(threadId);}};return entry;};
 const watched=mk('watched');
 const heldSide:any={isDeferred:true,parent:{},getViewState:()=>({state:{target:{kind:'side-chat',threadId:'side',projectId:'project',environmentId:'env',title:'Side',parent:{threadId:'orig',projectId:'project',environmentId:'env',title:'Orig'}}}}),detach(){heldSide.parent=undefined;closed.push('side');}};
 f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-thread'?[watched]:type==='t3-side-chat'?[heldSide]:[];
 let step=0;
 const threads=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async()=>step===0
  ?[{id:'watched',settledOverride:null,pendingBackgroundTasks:[{taskId:'pr'}]},{id:'side',settledOverride:null,status:'interrupted',handoffBlocked:true},{id:'orig',settledOverride:null}]
  :step===1
   ?[{id:'watched',settledOverride:'settled',pendingBackgroundTasks:[]},{id:'side',settledOverride:null,status:'interrupted',handoffBlocked:true},{id:'orig',settledOverride:'settled'}]
   :[{id:'side',settledOverride:null,status:'interrupted',handoffBlocked:false},{id:'orig',settledOverride:'settled'}]
 });
 await threads.closeSettledInBackground();assert.deepEqual([...closed],[],'round 0 records open baselines for busy pre-update tabs and held-queue side chat');
 step=1;await threads.closeSettledInBackground();assert.deepEqual([...closed],['watched'],'watched tab closes when settled; held-queue side chat stays open when original settles');
 step=2;await threads.closeSettledInBackground();assert.deepEqual([...closed],['watched','side'],'held-queue side chat closes once handoffBlocked clears');

 // Absent (archived) pre-update tab backs off; side chat absent-backoff only when original is absent and own is settled or absent;
 // target-key mismatch and loaded-leaf reset (for both baseline and absent backoff) are verified independently; throwing reads rotate; uncapped closes all 70; recheck=true vs interval re-run.
 const archived=mk('archived'),backedOffRetarget=mk('backed-off-a'),retargeted=mk('retargeted-a'),reloaded=mk('same-target');
 const mkSide=(threadId:string,parentId:string)=>{const entry:any={isDeferred:true,parent:{},getViewState:()=>({state:{target:{kind:'side-chat',threadId,projectId:'project',environmentId:'env',title:threadId,parent:{threadId:parentId,projectId:'project',environmentId:'env',title:parentId}}}}),detach(){entry.parent=undefined;closed.push(threadId);}};return entry;};
 const sideAbsentLiveOrig=mkSide('side-gone','live-orig');
 const sideSettledAbsentOrig=mkSide('side-settled','gone-orig');
 const sideOpenAbsentOrig=mkSide('side-open','gone-orig-2');
 const sideBothAbsent=mkSide('side-both-gone','gone-orig-3');
 const many=Array.from({length:70},(_,i)=>mk(`m-${i}`,{settledSeen:{own:false}}));
 let batch:any[]=[archived,backedOffRetarget,retargeted,reloaded],sideBatch:any[]=[sideAbsentLiveOrig,sideSettledAbsentOrig,sideOpenAbsentOrig,sideBothAbsent];
 let failNext=false,uncapped=false,settleMany=false,retargetSettled=false;const asked:string[][]=[];
 const absentIds=new Set(['archived','backed-off-a','side-gone','gone-orig','gone-orig-2','side-both-gone','gone-orig-3']);
 f.app.workspace.getLeavesOfType=(type:string)=>type==='t3-thread'?batch:type==='t3-side-chat'?sideBatch:[];
 const t2=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async(_e:string,ids:string[],_r:any,allIds?:readonly string[],onUncapped?:()=>void)=>{
  const used=uncapped?(onUncapped?.(),[...(allIds??ids)]):[...ids];
  asked.push(used);
  if(failNext){failNext=false;throw Error('connection closed');}
  return used.filter(id=>!absentIds.has(id)).map(id=>({
   id,
   settledOverride:(id==='side-settled'||(settleMany&&id.startsWith('m-'))||(retargetSettled&&id==='retargeted-b'))?'settled':null,
  }));
 }});
 await t2.closeSettledInBackground();
 assert.deepEqual(asked[0],['archived','backed-off-a','retargeted-a','same-target','side-gone','live-orig','side-settled','gone-orig','side-open','gone-orig-2','side-both-gone','gone-orig-3']);
 // Round 2: archived, backed-off-a, side-settled/gone-orig, and side-both-gone/gone-orig-3 back off; side-gone/live-orig and side-open/gone-orig-2 stay polled!
 await t2.closeSettledInBackground();
 assert.deepEqual(asked[1],['retargeted-a','same-target','side-gone','live-orig','side-open','gone-orig-2'],'only absent threads, settled+absent-orig side chats, and both-absent side chats back off');
 // Absent backoff lasts 300s: still skipped at 299s, polled again at 300s.
 f.advance(299_000);
 await t2.closeSettledInBackground();
 assert.equal(asked[2].includes('archived'),false,'absent backoff stays active just before 300s');
 f.advance(1_000);
 await t2.closeSettledInBackground();
 assert.equal(asked[3].includes('archived'),true,'absent backoff expires at 300s so restored threads are polled again');
 // Absent-backoff key check without a loaded pass: retargeting backedOffRetarget to backed-off-b polls it immediately.
 sideBatch=[];batch=[backedOffRetarget];
 backedOffRetarget.getViewState=()=>({state:{target:{kind:'thread',threadId:'backed-off-b',projectId:'project',environmentId:'env',title:'b'}}});
 asked.splice(0);await t2.closeSettledInBackground();
 assert.deepEqual(asked,[['backed-off-b']],'absent-backoff key mismatch polls new target immediately without a loaded pass');
 // Loaded-leaf reset clears absent backoff for the SAME target id.
 batch=[archived];archived.isDeferred=false;await t2.closeSettledInBackground();
 archived.isDeferred=true;asked.splice(0);await t2.closeSettledInBackground();
 assert.deepEqual(asked,[['archived']],'loading a leaf clears its absent backoff for the same target');
 // Target-key match tested WITHOUT a loaded pass in between: retargeted-a had own:false in memory; retargeting directly to retargeted-b (settled) must NOT close it.
 batch=[retargeted];retargetSettled=true;
 retargeted.getViewState=()=>({state:{target:{kind:'thread',threadId:'retargeted-b',projectId:'project',environmentId:'env',title:'b'}}});
 const closedBeforeRetarget=closed.length;
 await t2.closeSettledInBackground();
 assert.equal(closed.length,closedBeforeRetarget,'target-key mismatch ignores previous target baseline without a loaded pass');
 // Loaded-leaf reset tested with the SAME target id: same-target had own:false in memory; loading and deferring again with saved own:true must skip it.
 batch=[reloaded];reloaded.isDeferred=false;await t2.closeSettledInBackground();
 reloaded.isDeferred=true;reloaded.getViewState=()=>({state:{target:{kind:'thread',threadId:'same-target',projectId:'project',environmentId:'env',title:'same-target'},settledSeen:{own:true}}});
 asked.splice(0);await t2.closeSettledInBackground();assert.equal(asked.length,0,'loading a leaf clears its in-memory baseline for the same target');
 // Throwing batch still rotates oldest-checked first; uncapped reads and closes ALL 70 settled tabs at once.
 batch=many;failNext=true;await t2.closeSettledInBackground();assert.equal(asked[0].length,64);
 await t2.closeSettledInBackground();for(let i=64;i<70;i++)assert.ok(asked[1].includes(`m-${i}`),'failed round still rotates remaining tabs');
 uncapped=true;settleMany=true;const closedBeforeMany=closed.length;
 await t2.closeSettledInBackground();assert.equal(asked[2].length,70,'uncapped legacy server reads all eligible tabs in one FULL_THREAD_LIST');
 assert.equal(closed.length-closedBeforeMany,70,'uncapped legacy server closes all 70 settled tabs including tabs 65-70');
 // Failed uncapped read marks ALL 70 tabs as checked (not only the first 64), so a subsequent capped read does not jump tabs 65-70 ahead of 0-63.
 const manyFail=Array.from({length:70},(_,i)=>mk(`u-${i}`,{settledSeen:{own:false}}));
 batch=manyFail;let failUncapped=true;const uncappedAsked:string[][]=[];
 const tUncappedFail=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async(_e:string,ids:string[],_r:any,allIds?:readonly string[],onUncapped?:()=>void)=>{
  if(failUncapped){onUncapped?.();failUncapped=false;uncappedAsked.push([...(allIds??ids)]);throw Error('legacy drop');}
  uncappedAsked.push([...ids]);return ids.map(id=>({id,settledOverride:null}));
 }});
 await tUncappedFail.closeSettledInBackground();assert.equal(uncappedAsked[0].length,70);
 await tUncappedFail.closeSettledInBackground();assert.equal(uncappedAsked[1].length,64);
 assert.equal(uncappedAsked[1].includes('u-64'),false,'failed uncapped read marks tabs 65-70 as checked too');
 // Concurrent calls: interval call (recheck=false) is skipped while in flight; connection-finished call (recheck=true) triggers one re-run.
 let release!:()=>void,inFlightCalls=0;
 const single=mk('in-flight',{settledSeen:{own:false}});batch=[single];
 const t3=new f.exports.SidebarThreads(f.app,{},{ready:()=>true,closeSettled:()=>true,threadRows:async()=>{
  inFlightCalls++;
  if(inFlightCalls===1||inFlightCalls===2)await new Promise<void>(r=>{release=r;});
  return [{id:'in-flight',settledOverride:null}];
 }});
 const p1=t3.closeSettledInBackground();
 await t3.closeSettledInBackground(); // interval tick (recheck=false) -> skipped
 release();await p1;await new Promise(r=>setTimeout(r,0));
 assert.equal(inFlightCalls,1,'interval tick during an active check does not queue an immediate re-run');
 const p2=t3.closeSettledInBackground();
 await t3.closeSettledInBackground(true); // connection-finished trigger (recheck=true) -> queues one re-run
 release();await p2;await new Promise(r=>setTimeout(r,0));
 assert.equal(inFlightCalls,3,'connection-finished recheck=true triggers one follow-up pass');
});
test('the end of the plugin and of the app is known before their views close',async()=>{
 const f=await fixture(),handlers:any={},ends:(()=>void)[]=[];f.app.workspace.on=(name:string,run:unknown)=>{handlers[name]=run;};
 const install=()=>{const threads=new f.exports.SidebarThreads(f.app,{register:(run:()=>void)=>{ends.push(run);},registerView(){ends.push(()=>{});},addCommand(){},registerEvent(){},registerEditorExtension(){}},f.owner.host);threads.install();return threads;};
 const plugin=install();assert.equal(plugin.ending,false);ends.pop()!();assert.equal(plugin.ending,true,'the last registered callback runs first');
 const quit=install();handlers.quit();assert.equal(quit.ending,true);
});
test('a message whose note is gone is not sent without it, and can be changed',async()=>{
 const f=await noteDraft('Note.md');f.app.vault.getFileByPath=()=>null;await f.view.send();
 assert.equal(f.launched.length,0);assert.match(f.notices[0],/Note\.md.*no longer in this vault/);assert.equal(f.view.getState().draft,'@Note.md ');assert.equal(f.view.getState().pending,undefined);
 f.input.value='Without the note';f.input.dispatchEvent(new f.window.Event('input'));await f.view.send();assert.equal(f.launched[0][6],undefined);
});
test('a restored draft keeps its project when the machine is reached by another route',async()=>{
 const f=await noteDraft('Note.md');await f.view.setState({...f.view.getState(),project:{...f.project,key:'connect:project'}},{});assert.equal(f.view.getState().project?.projectId,'project');
 await f.view.setState({...f.view.getState(),project:{...f.project,environmentId:'other'}},{});assert.equal(f.view.getState().project,undefined);
});
test('New chat from the sidebar uses the active note even while the sidebar has focus',async()=>{
 const f=await fixture(),path='11 个人思考/当前笔记.md',project={key:'linked-project',label:'Obsidian',projectId:'project',environmentId:'env',workspaceRoot:'/vault'};
 let draftState:any;f.app.workspace.getActiveFile=()=>({path,extension:'md'});f.app.workspace.getActiveViewOfType=()=>undefined;f.app.workspace.getRightLeaf=(split:boolean)=>{assert.equal(split,false);return {setViewState:async(state:any)=>{draftState=state;}};};f.app.workspace.revealLeaf=async()=>{};
 const host:any={projects:()=>[project],ready:()=>true,uuid:()=> 'note-reference-id',noteProject:(notePath:string)=>{assert.equal(notePath,path);return project;}};
 const owner=new f.exports.SidebarThreads(f.app,{},host);(f.view as any).owner=owner;
 f.contentEl.querySelector<HTMLButtonElement>('[aria-label="New chat"]')!.click();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(draftState.state.target,undefined);assert.equal(draftState.state.notePath,path);assert.equal(draftState.state.project.key,project.key);
});
/** One note editor with a selection, and the bar that the plugin puts beside it. */
function noteSelection(f:any,leaves:any[],doc:string,from:number,to:number){
 const rightSplit={};for(const leaf of leaves)leaf.getRoot=()=>rightSplit;
 Object.assign(f.app.workspace,{rightSplit,getLeavesOfType:(type:string)=>leaves.filter(leaf=>leaf.view.getViewType()===type),getMostRecentLeaf:()=>leaves.at(-1)});
 let extension:any;const threads=new f.exports.SidebarThreads(f.app,{register(){},registerView(){},addCommand(){},registerEvent(){},registerEditorExtension(value:unknown){extension=value;}},f.owner.host);threads.install();for(const {view} of leaves)view.owner.selectionBars=threads.selectionBars;
 const {document}=f.window as any,rect=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom,width:right-left,height:bottom-top});document.win??=f.window;
 const at:any={text:rect(100,200,150,220),pane:rect(0,0,500,600)},contentDOM=document.createElement('div'),dom=document.createElement('div');f.contentEl.appendChild(dom);
 const editor:any={state:EditorState.create({doc,extensions:[editorInfoField]}),dom,contentDOM,scrollDOM:{getBoundingClientRect:()=>at.pane},root:{activeElement:contentDOM},requestMeasure:({read}:any)=>read()};
 document.getSelection=()=>({rangeCount:1,getRangeAt:()=>({startContainer:at.node??dom,getBoundingClientRect:()=>at.text})});
 const before=new Set(document.body.children),plugin=extension.create(editor),bar=()=>Array.from(document.body.children as HTMLElement[]).find(el=>!before.has(el));
 plugin.update();assert.equal(bar(),undefined,'no bar without a selection');
 editor.state=editor.state.update({selection:{anchor:to,head:from}}).state;
 const update=()=>{plugin.update();const el=bar() as any;if(el){Object.defineProperties(el,{offsetWidth:{value:200,configurable:true},offsetHeight:{value:30,configurable:true}});let css:any={};el.setCssProps=(value:any)=>{css=value;};plugin.update();return el.hidden?undefined:[css['--t3-selection-x'],css['--t3-selection-y']].map(parseFloat);}};
 f.window.HTMLElement.prototype.setCssProps??=()=>{};update();
 return {editor,at,rect,update,destroy:()=>plugin.destroy(),shown:()=>!!bar()&&!bar()!.hidden,labels:()=>!bar()||bar()!.hidden?[]:Array.from(bar()!.querySelectorAll('button')).map(button=>button.textContent),buttons:()=>Array.from(bar()!.querySelectorAll('button')),press:(label:string)=>Array.from(bar()!.querySelectorAll('button')).find(button=>button.textContent===label)!.click()};
}
const visible=(f:any,shown=true)=>{f.contentEl.getClientRects=()=>shown?[{}]:[];return {view:f.view} as any;};
const messageBox=(f:any)=>f.contentEl.querySelector('textarea') as HTMLTextAreaElement;

test('Cite puts only the selected note text into the visible sidebar draft',async()=>{
 const f=await fixture(),project={key:'project',label:'Project',projectId:'project',environmentId:'env'};f.owner.host.projects=()=>[project];
 await f.view.setState({project,draft:'My question',settings:{modelSelection:{instanceId:'codex',model:'model'}}},{});
 const other=await fixture();other.input('Other draft');const input=messageBox(f),prefix='Outside the selection\n',doc=prefix+'First line\n\nLast line';
 const bar=noteSelection(f,[visible(other,false),visible(f)],doc,prefix.length,doc.length);
 assert.deepEqual(bar.labels(),['Cite'],'a side chat needs a first message');bar.press('Cite');
 const cited='Source: [[Synthetic.md]] in the vault “Synthetic vault” (line 2)\n\n> First line\n>\n> Last line\n\n';
 assert.equal(f.view.getState().draft,'My question\n\n'+cited);assert.equal(input.value,f.view.getState().draft);assert.equal(bar.shown(),false);
 bar.update();bar.press('Cite');assert.equal(f.view.getState().draft,'My question\n\n'+cited+cited);
 assert.equal(other.view.getState().draft,'Other draft');assert.equal(f.sent.length,0);assert.deepEqual(f.notices,[]);
});
test('the selection bar has only actions that can work',async()=>{
 const f=await fixture(),leaves:any[]=[],bar=noteSelection(f,leaves,'Some text',0,4);
 assert.equal(bar.shown(),false,'no chat is open');
 leaves.push(Object.assign(visible(f),{getRoot:()=>f.app.workspace.rightSplit}));bar.update();assert.deepEqual(bar.labels(),['Cite'],'the chat is still connecting');
 await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();bar.update();assert.deepEqual(bar.labels(),['Cite','Ask in side chat']);
 let sent!:()=>void;f.owner.transport.send=()=>new Promise<void>(resolve=>{sent=resolve;});f.input('Question');const sending=f.view.send();bar.update();assert.deepEqual(bar.labels(),['Ask in side chat'],'a send holds the message box');
 sent();await sending;bar.update();assert.deepEqual(bar.labels(),['Cite','Ask in side chat']);
 leaves.pop();bar.press('Cite');assert.equal(f.view.getState().draft,'');assert.equal(bar.shown(),false);assert.deepEqual(f.notices,[]);
 const side=await fixture('side-chat');await side.snapshot({session:{status:'ready',activeTurnId:null}});
 assert.deepEqual(noteSelection(side,[visible(side)],'Some text',0,4).labels(),['Cite'],'side chats do not nest');
 f.view.connect();await f.snapshot({worktreePath:null,turns:{run:{turnId:'run',state:'running',awaitsWorktree:true}}});assert.equal(f.view.canAsk,false,'the worktree of the first run is not ready');assert.equal(f.view.branchButton.disabled,true);
 f.view.applyItem(f.view.target,f.view.epoch,{kind:'event',event:{sequence:6,type:'thread.metadata-updated',payload:{worktreePath:'/worktree'}}});assert.equal(f.view.canAsk,true);assert.equal(f.view.branchButton.disabled,false);
 f.view.connect();await f.snapshot({worktreePath:null,turns:{run:{turnId:'run',state:'error'}}});assert.equal(f.view.canAsk,true,'the run did not ask for a worktree');
 for(const source of [{lineage:{sideChat:true}},{lineage:{relationshipToParent:'subagent'}},{delegatedFrom:{environmentId:'other'}}]){
  const nested=await fixture();await nested.snapshot(source);await settle();assert.deepEqual([nested.view.canCite,nested.view.canAsk,nested.view.branchButton.hidden],[true,false,true],'T3 refuses a side chat of it');
  const own=await fixture();await own.snapshot({lineage:{},delegatedFrom:null});await settle();assert.equal(own.view.canAsk,true);
 }
 const long=noteSelection(f,[visible(f)],'x'.repeat(8_001),0,8_001);assert.deepEqual(long.labels(),['Shorten selection']);assert.ok(long.buttons().every(button=>button.disabled));
 const old=await fixture();old.owner.transport.sideChats=async()=>false;await old.snapshot({session:{status:'ready',activeTurnId:null}});await settle();assert.deepEqual([old.view.canCite,old.view.canAsk,old.view.branchButton.hidden],[true,false,true],'a T3 version without side chats');
});
test('a visible bar follows the chat without a change in the note',async()=>{
 const f=await fixture(),bar=noteSelection(f,[visible(f)],'Some text',0,4);assert.deepEqual(bar.labels(),['Cite']);
 await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();assert.deepEqual(bar.labels(),['Cite','Ask in side chat']);
 let sent!:()=>void;f.owner.transport.send=()=>new Promise<void>(resolve=>{sent=resolve;});f.input('Question');const sending=f.view.send();assert.deepEqual(bar.labels(),['Ask in side chat']);sent();await sending;assert.deepEqual(bar.labels(),['Cite','Ask in side chat']);
 f.owner.isForking=()=>true;f.view.showActions();assert.deepEqual(bar.labels(),['Cite'],'one side chat is on its way');assert.equal(f.view.branchButton.disabled,true);
 await f.view.onClose();assert.equal(bar.shown(),false);
});
test('a selection is quoted as the note shows it',async()=>{
 const id='11111111-2222-4333-8444-555555555555',receipt=`<!-- t3-run-import:${encodeURIComponent(JSON.stringify({version:1,bindingId:id,threadId:'t',messageId:'m',runId:'r'}))} -->`;
 const doc=`Before\n\n<!-- t3-inline:start:${id} -->\n${receipt}\nA reply\n<!-- t3-inline:end:${id} -->\n\nAfter \`<!-- t3-inline:start:${id} -->\``;
 const f=await fixture();await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();
 const frame=`:::send-to-t3-response data-t3-response="${id}"\n\nA reply\n\n:::/send-to-t3-response`;noteSelection(f,[visible(f)],frame,0,frame.length).press('Cite');assert.match(f.view.getState().draft,/^Source: [^\n]+\n\n> A reply\n\n$/);await f.view.setState({...f.view.getState(),draft:''},{});await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();
 noteSelection(f,[visible(f)],doc,0,doc.length).press('Cite');
 const text=f.view.getState().draft;for(const line of [/^> Before$/m,/^> A reply$/m,/^> After `<!-- t3-inline:start/m])assert.match(text,line);assert.equal(text.match(/<!--/g).length,1,'only the comment inside code is text');
 assert.equal(noteSelection(f,[visible(f)],receipt+'\nText',0,receipt.length).shown(),false,'nothing visible is selected');
 const long=receipt.repeat(60);assert.ok(long.length>8_000);assert.deepEqual(noteSelection(f,[visible(f)],long+'Text',0,long.length+4).labels(),['Cite','Ask in side chat'],'hidden text does not count');
});
test('the bar leaves when its pane moves, or when the text is scrolled out of a wide table',async()=>{
 const f=await fixture(),document=f.window.document as any,other=document.createElement('div');document.body.appendChild(other);const bar=noteSelection(f,[visible(f)],'Some text',0,4),scroll=(el:any)=>el.dispatchEvent(new f.window.Event('scroll',{bubbles:true}));
 scroll(other);assert.equal(bar.shown(),true,'another part of the window');scroll(bar.editor.dom);assert.equal(bar.shown(),true,'the note itself');
 scroll(f.contentEl);assert.equal(bar.shown(),false,'the pane moved');bar.update();assert.equal(bar.shown(),true);
 const table=document.createElement('div'),cell=document.createElement('td');table.appendChild(cell);bar.editor.dom.appendChild(table);Object.defineProperties(table,{scrollWidth:{value:900},clientWidth:{value:300},win:{value:{getComputedStyle:()=>({overflowX:'auto'})}}});table.getBoundingClientRect=()=>bar.rect(50,100,350,400);
 bar.at.node=cell;bar.update();assert.equal(bar.shown(),true);
 for(const [left,right,side] of [[360,420,'right'],[-20,40,'left']] as const){bar.at.text=bar.rect(left,200,right,220);bar.update();assert.equal(bar.shown(),false,side+' of the part in sight');}
});
test('a press on the bar is not a click outside a page preview',async()=>{
 const f=await fixture(),bar=noteSelection(f,[visible(f)],'Some text',0,4);messageBox(f);let clicks=0;f.window.document.addEventListener('click',()=>{clicks++;});
 bar.press('Cite');assert.match(f.view.getState().draft,/> Some/);assert.equal(clicks,0);
});
test('text in a table cell is cited with the line of its table',async()=>{
 const f=await fixture(),bar=noteSelection(f,[visible(f)],'Red wine',0,3);messageBox(f);
 const outer=f.window.document.createElement('div');outer.className='cm-editor';outer.appendChild(bar.editor.dom);
 const find=EditorView.findFromDOM,main:any={state:EditorState.create({doc:'One\n\n| Fruit |\n| --- |\n| Red wine |'}),dom:outer,scrollDOM:bar.editor.scrollDOM,posAtDOM:(node:unknown)=>{assert.ok(node===bar.editor.dom);return 5;}};
 EditorView.findFromDOM=dom=>dom===outer?main:null;try{bar.press('Cite');}finally{EditorView.findFromDOM=find;}
 assert.equal(f.view.getState().draft,'Source: [[Synthetic.md]] in the vault “Synthetic vault” (table at line 3)\n\n> Red\n\n');
});
test('the bar is beside the part of the selection that is in sight, and inside the note',async()=>{
 const f=await fixture(),bar=noteSelection(f,[visible(f)],'Some text',0,4),{at,rect}=bar,box=(...value:Parameters<typeof rect>)=>{at.text=rect(...value);return bar.update();};
 at.pane=rect(100,50,500,600);
 assert.deepEqual(box(200,300,250,320),[200,262],'above the text');assert.deepEqual(box(450,300,480,320),[292,262],'at the right edge');
 assert.deepEqual(box(200,60,250,80),[200,88],'below the first line');assert.deepEqual(box(110,-900,480,3000),[110,58],'Select all in a long note');
 assert.equal(box(200,-40,250,-20),undefined,'scrolled up');assert.equal(box(200,700,250,720),undefined,'scrolled down');assert.deepEqual(box(200,300,250,320),[200,262],'scrolled back');
 bar.editor.root.activeElement=null;bar.update();assert.equal(bar.shown(),false,'the focus is somewhere else');
 bar.editor.root.activeElement=bar.editor.contentDOM;bar.update();assert.equal(bar.shown(),true);bar.destroy();assert.equal(bar.shown(),false);
});
test('with two visible chats, Cite uses the last used one',async()=>{
 const first=await fixture(),last=await fixture();messageBox(first);messageBox(last);await last.view.setState({...last.view.getState()},{});messageBox(last);
 noteSelection(first,[visible(first),Object.assign(visible(last),{view:Object.setPrototypeOf(last.view,Object.getPrototypeOf(first.view))})],'Some text',0,4).press('Cite');
 assert.equal(first.view.getState().draft,'');assert.match(last.view.getState().draft,/> Some/);
});
test('Ask in side chat opens a side chat with the text as its unsent draft',async()=>{
 const f=await fixture();await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();f.input('Kept draft');
 const states:any[]=[],leaf={setViewState:async(state:any)=>{states.push(state);}},owner=new f.exports.SidebarThreads(f.app,{},f.owner.host);
 f.app.workspace.getRightLeaf=()=>leaf;f.app.workspace.revealLeaf=async()=>{};(f.view as any).owner=owner;
 const side={kind:'side-chat',threadId:'side',projectId:'project',environmentId:'env',title:'Side chat',parent:{threadId:'thread',projectId:'project',environmentId:'env'}};let forked:any;
 owner.transport.fork=async(source:any)=>{forked=source;return side;};
 noteSelection(f,[visible(f)],'Some text',0,4).press('Ask in side chat');await settle();
 assert.equal(forked.threadId,'thread');assert.equal(states[0].type,'t3-side-chat');assert.equal(states[0].state.target.threadId,'side');
 assert.equal(states[0].state.draft,'Source: [[Synthetic.md]] in the vault “Synthetic vault” (line 1)\n\n> Some\n\n');assert.equal(f.view.getState().draft,'Kept draft');assert.equal(f.sent.length,0);
});
test('text selected in one reply gets the same actions, and text of other messages does not',async()=>{
 const f=await fixture();await f.snapshot({session:{status:'ready',activeTurnId:null},turns:{run:{turnId:'run',state:'completed',startedAt:'2026-01-01T00:00:00Z'}},messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Answer',turnId:'run',streaming:false}]});await settle();
 const document=f.window.document as any,transcript=f.contentEl.querySelector('.t3-chat-transcript')!,answer=f.contentEl.querySelector('.t3-chat-answer')!,question=f.contentEl.querySelector('.t3-chat-input')!,bar=f.contentEl.querySelector<HTMLElement>('.t3-selection-actions')!;
 const box=(top:number,bottom:number)=>({left:10,right:110,width:100,top,bottom}),field=messageBox(f);let cleared=0;
 for(const el of [transcript,bar.parentElement!])el.getBoundingClientRect=()=>({...box(0,500),right:300,width:300}) as DOMRect;
 document.win??=f.window;f.window.setTimeout??=setTimeout;bar.setCssProps??=()=>{};
 const select=async(from:Element,to:Element,text:string,inside=text)=>{
  const range:any={startContainer:from.firstChild??from,endContainer:to.firstChild??to,getBoundingClientRect:()=>box(200,220),toString:()=>text};range.cloneRange=()=>({...range,toString:()=>inside,setEnd(){}});
  document.getSelection=()=>({rangeCount:1,getRangeAt:()=>range,toString:()=>text,removeAllRanges(){cleared++;assert.ok(document.activeElement!==field,'the end of a selection takes the cursor out of a message box that has it');}});
  transcript.dispatchEvent(Object.assign(new f.window.Event('mousedown'),{button:0}));document.dispatchEvent(new f.window.Event('mouseup'));await settle();
 };
 assert.equal(bar.hidden,true);await select(question,question,'Question');assert.equal(bar.hidden,true,'a question is not a reply');
 await select(answer,question,'Answer Question','Answer');assert.equal(bar.hidden,true,'two messages');
 await select(answer,question,'Answer\n','Answer');assert.equal(bar.hidden,false,'a triple click ends at the next element');
 assert.deepEqual(Array.from(bar.querySelectorAll('button')).map(button=>button.textContent),['Cite','Ask in side chat']);
 bar.querySelector('button')!.click();assert.equal(f.view.getState().draft,'> Answer\n\n');assert.equal(bar.hidden,true);assert.equal(cleared,1);assert.ok(document.activeElement===field);document.body.focus();
 await select(answer,answer,'Answer');assert.equal(bar.hidden,false);document.dispatchEvent(Object.assign(new f.window.Event('keydown'),{key:'Escape'}));assert.equal(bar.hidden,true);
});
test('an action beside the message box gives the cursor back, unless the focus went somewhere else or a keyboard would open',async()=>{
 const f=await fixture();await f.snapshot({session:{status:'ready',activeTurnId:null}});const field=messageBox(f),document=f.window.document,note=document.createElement('textarea');document.body.appendChild(note);
 const button=(label:string)=>f.contentEl.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!,file=f.contentEl.querySelector('input[type="file"]')!,held=()=>document.activeElement===field;
 f.input('Question');button('Send message').focus();button('Send message').click();await settle();assert.equal(f.sent.length,1);assert.ok(held(),'sent');
 for(const type of ['change','cancel']){button('Attach images').focus();file.dispatchEvent(new f.window.Event(type));assert.ok(held(),'file choice: '+type);}
 (f.view as any).composer.restoreAttachments([{id:'image',type:'image',name:'a.png'}]);document.body.focus();/* A browser does so when the focused button goes away. */button('Remove a.png').click();assert.ok(held(),'image removed');
 button('Voice input').focus();(f.view as any).composer.addSpeech('Spoken');assert.ok(held(),'spoken');
 note.focus();(f.view as any).composer.addSpeech('words');assert.ok(document.activeElement===note,'the user is in a note by now');assert.equal(field.value,'Spoken words');
 f.Platform.isMobile=true;button('Send message').focus();button('Send message').click();await settle();assert.equal(f.sent.length,2);assert.equal(held(),false,'mobile');
});
test('New chat falls back to project selection when the note project is unavailable',async()=>{
 const f=await fixture(),path='11 个人思考/当前笔记.md',project={key:'available-project',label:'Available project',projectId:'project',environmentId:'env',workspaceRoot:'/vault'};
 let draftState:any;f.app.workspace.getRightLeaf=(split:boolean)=>{assert.equal(split,false);return {setViewState:async(state:any)=>{draftState=state;}};};f.app.workspace.revealLeaf=async()=>{};
 const host:any={projects:()=>[project],ready:()=>true,uuid:()=> 'note-reference-id',noteProject:()=>undefined};
 const owner=new f.exports.SidebarThreads(f.app,{},host);await owner.startNewChat(undefined,path);
 assert.equal(f.choices.length,1);assert.deepEqual(f.choices[0].getItems(),[project]);f.choices[0].onChooseItem(project);await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(draftState.state.project.key,project.key);assert.equal(draftState.state.notePath,path);
 host.projects=()=>[];const noProjects=new f.exports.SidebarThreads(f.app,{},host);
 await assert.rejects(noProjects.startNewChat(undefined,path),/No connected T3 projects are available/);
});
test('missing ordinary threads and transient side-chat errors still reconnect',async()=>{
 for(const [kind,error] of [
  ['thread',new threadStream.PendingThreadError('thread')],
  ['side-chat',new threadStream.PendingThreadError('other-thread',true)],
  ['side-chat',new threadStream.PendingThreadError('thread')],
  ['side-chat',Error('Offline')],
 ] as const){
  const f=await fixture(kind);
  const watch=f.watches.find(watch=>watch.id==='thread');
  const status=f.contentEl.querySelector<HTMLElement>('.t3-chat-status')!;
  watch.callbacks.reconnecting(error);
  assert.equal(watch.stopped,false);
  assert.equal(status.textContent,'Reconnecting · '+error.message);
  await f.snapshot();
  assert.equal(status.hidden,true);
 }
});
test('all sidebar modes and a new-thread draft use tabs in the existing sidebar group',async()=>{
 const f=await fixture(),created:any[]=[],revealed:any[]=[],splits:boolean[]=[];
 f.app.workspace.getRightLeaf=(split:boolean)=>{splits.push(split);const leaf={async setViewState(state:any){created.push(state);}};return leaf;};
 f.app.workspace.revealLeaf=async(leaf:any)=>{revealed.push(leaf);};
 const focused:any[]=[];f.app.workspace.setActiveLeaf=(leaf:any,options:any)=>{assert.ok(leaf===revealed.at(-1),'must focus the leaf that was just revealed');focused.push(options?.focus);};
 const owner=new f.exports.SidebarThreads(f.app,{},{});
 const parent={threadId:'parent',projectId:'project',environmentId:'env'};
 for(const kind of ['thread','side-chat','subagent'])await owner.open({...parent,threadId:kind,title:kind,kind,...(kind==='thread'?{}:{parent})});
 await owner.openDraft({key:'project',label:'Project',projectId:'project',environmentId:'env'});
 assert.deepEqual(splits,[false,false,false,false]);assert.equal(revealed.length,4);
 assert.deepEqual(focused,[true,true,true],'the thread, side chat and draft are focused; a subagent opened from elsewhere is not');
 assert.deepEqual(created.map(state=>state.type),['t3-thread','t3-side-chat','t3-subagent','t3-thread']);
 assert.equal(created[3].state.project.key,'project');
});
test('opening an existing exact thread selects its tab without creating another sidebar leaf',async()=>{
 const f=await fixture(),leaf={view:f.view},revealed:any[]=[];
 f.app.workspace.getLeavesOfType=()=>[leaf];f.app.workspace.getRightLeaf=()=>assert.fail('must reuse existing tab');f.app.workspace.revealLeaf=async(value:any)=>{revealed.push(value);};
 const focused:any[]=[];f.app.workspace.setActiveLeaf=(value:any,options:any)=>{assert.ok(value===leaf,'must focus the existing leaf');focused.push(options?.focus);};
 const owner=new f.exports.SidebarThreads(f.app,{},{});await owner.open(f.view.target);assert.equal(revealed.length,1);assert.ok(revealed[0]===leaf,'must reveal existing leaf');assert.deepEqual(focused,[true]);
});
test('opening a thread again after it left the archive connects its tab again',async()=>{
 const f=await fixture(),leaf={view:f.view};f.app.workspace.getLeavesOfType=()=>[leaf];f.app.workspace.revealLeaf=async()=>{};f.app.workspace.setActiveLeaf=()=>{};
 const owner=new f.exports.SidebarThreads(f.app,{},{}),status=f.contentEl.querySelector<HTMLElement>('.t3-chat-status')!;
 await f.snapshot();const watches=f.watches.length;await owner.open(f.view.target);assert.equal(f.watches.length,watches,'a connected tab stays connected');
 await f.snapshot({archivedAt:'2026-01-01T00:00:00Z'});assert.equal(f.view.canCite,false);assert.equal(f.watches.at(-1).stopped,true);
 await owner.open(f.view.target);assert.equal(f.watches.length,watches+1);await f.snapshot();assert.equal(status.hidden,true);assert.equal(f.view.canCite,true);
});
test('the command to branch a thread is there only when the active chat can be branched',async()=>{
 const f=await fixture(),commands:any={},started:string[]=[];let active:any,source:any;
 Object.assign(f.app.workspace,{getActiveViewOfType:()=>active});f.owner.host.ready=()=>true;f.owner.host.source=()=>source;
 const threads=new f.exports.SidebarThreads(f.app,{register(){},registerView(){},addCommand(command:any){commands[command.id]=command;},registerEvent(){},registerEditorExtension(){}},f.owner.host);threads.install();
 const offered=()=>commands['sidebar-side-chat'].checkCallback(true);threads.transport.fork=(target:any)=>{started.push(target.threadId);return new Promise(()=>{});};
 assert.equal(offered(),false,'no thread');source={...f.view.target,threadId:'from-note'};assert.equal(offered(),true,'the thread of the active note');
 active=f.view;assert.equal(offered(),false,'the active chat is not connected');await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();assert.equal(offered(),true);
 const side=await fixture('side-chat');await side.snapshot();active=Object.setPrototypeOf(side.view,f.exports.SidebarThreadView.prototype);assert.equal(offered(),false,'side chats do not nest');
 active=f.view;commands['sidebar-side-chat'].checkCallback(false);assert.deepEqual(started,['thread']);assert.equal(offered(),false,'one side chat is on its way');
});
test('sidebar model toggling opens and closes the picker of the active chat only when it can choose a model',async()=>{
 const f=await fixture();let active:any;
 Object.assign(f.app.workspace,{getActiveViewOfType:()=>active});
 f.owner.transport.catalog=async()=>[{selection:{instanceId:'codex',model:'gpt-5'},label:'GPT-5',provider:'Codex',driver:'codex',options:[],runtimeModes:['full-access'],plan:false,commands:[],skills:[]}];
 const threads=new f.exports.SidebarThreads(f.app,{register(){},registerView(){},addCommand(){},registerEvent(){},registerEditorExtension(){}},f.owner.host);threads.install();
 const offered=()=>threads.canChooseModel,press=async()=>{threads.toggleModelPicker();await settle();},picker=()=>f.window.document.querySelector('.t3-model-picker');
 assert.equal(offered(),false,'no active chat');active=f.view;assert.equal(offered(),false,'the active chat is not connected');
 await f.snapshot({session:{status:'ready',activeTurnId:null}});await settle();
 assert.equal(offered(),true);assert.equal(picker(),null,'checking availability opens nothing');
 await press();assert.ok(picker());assert.equal(offered(),true,'the same key closes it');
 await press();assert.equal(picker(),null);assert.equal(f.window.document.activeElement,f.contentEl.querySelector('textarea'),'the cursor is back in the message box');
 const page=await fixture('subagent');await page.snapshot();active=page.view;assert.equal(offered(),false,'a subagent page has no composer');
});
test('numbers in the model picker choose a provider, a model and an effort before Obsidian sees the keys',async()=>{
 const f=await fixture(),configured:any[]=[];
 const effort={id:'reasoningEffort',type:'select',label:'Effort',options:[{id:'low',label:'Low'},{id:'medium',label:'Medium',isDefault:true},{id:'high',label:'High'}]};
 const model=(instanceId:string,name:string,isFavorite=false,withEffort=true)=>({selection:{instanceId,model:name},label:name,provider:instanceId,driver:instanceId,isFavorite,options:withEffort?[effort]:[],runtimeModes:['full-access'],plan:false,commands:[],skills:[]});
 f.owner.transport.catalog=async()=>[model('codex','GPT'),model('codex','GPT mini',true,false),model('antigravity','Flash'),model('antigravity','Pro')];
 let releaseConfigure:(()=>void)|undefined;
 f.owner.transport.configure=async(_target:any,settings:any)=>{
  configured.push(settings.modelSelection);
  if(releaseConfigure){const wait=releaseConfigure;releaseConfigure=undefined;await new Promise<void>(resolve=>{releaseConfigure=resolve;wait();});}
 };
 await f.snapshot({modelSelection:{instanceId:'codex',model:'GPT'},session:{status:'ready',activeTurnId:null}});await settle();
 const document=f.window.document,picker=()=>document.querySelector('.t3-model-picker'),search=()=>picker()!.querySelector<HTMLInputElement>('input')!;
 const open=async()=>{f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Choose model and permissions"]')!.click();await settle();};
 /** Presses a key as Obsidian's documented Keymap contract does (return false calls preventDefault; DOM keydown still reaches this.el unless propagation was stopped). */
 const press=async(key:string,more:any={})=>{
  const target=document.activeElement??picker();
  let prevented=false,stopped=false;
  const event:any={key,target,isComposing:false,get defaultPrevented(){return prevented;},preventDefault(){prevented=true;},stopPropagation(){stopped=true;},...more};
  const used=f.scopes.at(-1).handlers[0](event)===false;
  if(used)prevented=true;
  if(!stopped&&picker()&&target&&picker()!.contains(target as Node)){
   const domEvent=Object.assign(new f.window.Event('keydown',{bubbles:true,cancelable:true}),{key});
   if(prevented)domEvent.preventDefault();
   (target as HTMLElement).dispatchEvent(domEvent);
  }
  await settle();return used;
 };
 const provider=()=>picker()!.querySelector('.t3-model-picker-provider[aria-pressed="true"]')!.getAttribute('aria-label');
 await open();assert.equal(f.scopes.length,1);assert.equal(document.activeElement,search());
 assert.deepEqual(Array.from(picker()!.querySelectorAll('.t3-model-picker-provider kbd')).map(hint=>hint.textContent),['0','1','2']);
 // Plain digits never hijack search (even when the search box is empty, e.g. typing "5.6").
 assert.equal(await press('5'),false,'plain digits stay search text in an empty search box');
 assert.equal(await press('0'),false,'plain zero stays search text');
 // Mod+Alt+0..9 switches providers (including macOS Option-modified key values via event.code).
 assert.equal(await press('¡',{code:'Digit1',metaKey:true,altKey:true}),true);assert.equal(provider(),'codex');
 assert.equal(await press('™',{code:'Digit2',metaKey:true,altKey:true}),true);assert.equal(provider(),'antigravity');
 assert.equal(await press('9',{code:'Digit9',ctrlKey:true,altKey:true}),true);assert.equal(provider(),'antigravity','no ninth provider');
 assert.equal(await press('º',{code:'Digit0',metaKey:true,altKey:true}),true);assert.equal(provider(),'Favorites');
 assert.equal(await press('a',{metaKey:true}),false);assert.equal(await press('1',{metaKey:true,shiftKey:true}),false);
 assert.equal(await press('0',{metaKey:true}),false,'Mod+0 is not swallowed');
 assert.equal(await press('0',{altKey:true}),false,'Alt+0 is not swallowed');
 assert.equal(f.scopes.at(-1).handlers[0]({key:'}',code:'Digit0',ctrlKey:false,altKey:false,getModifierState:(name:string)=>name==='AltGraph',target:search()}),undefined,'physical AltGr (without AltLeft) passes through to search');
 assert.equal(f.scopes.at(-1).handlers[0]({key:'1',code:'Digit1',metaKey:true,target:{nodeType:9,ownerDocument:null}}),undefined,'keys from another window Document are ignored');

 // Windows German/international layouts normalize Left Ctrl + Left Alt + Digit to AltGraph (ctrlKey=false, altKey=false).
 document.dispatchEvent(Object.assign(new f.window.Event('keydown',{bubbles:true}),{key:'Alt',code:'AltLeft',altKey:true}));
 assert.equal(await press('²',{code:'Digit2',ctrlKey:false,altKey:false,getModifierState:(name:string)=>name==='AltGraph'}),true,'Windows Ctrl+LeftAlt+2 switches provider despite AltGraph normalization');
 assert.equal(provider(),'antigravity');
 assert.equal(await press('}',{code:'Digit0',ctrlKey:false,altKey:false,getModifierState:(name:string)=>name==='AltGraph'}),true,'Windows Ctrl+LeftAlt+0 switches to Favorites despite AltGraph normalization');
 assert.equal(provider(),'Favorites');
 document.dispatchEvent(Object.assign(new f.window.Event('keyup',{bubbles:true}),{key:'Alt',code:'AltLeft',altKey:false}));
 assert.equal(await press('²',{code:'Digit2',ctrlKey:false,altKey:false,getModifierState:(name:string)=>name==='AltGraph'}),false,'after AltLeft release, AltGr+2 passes through again');

 // Mod+1..9 chooses a model with effort and keeps the picker open; Alt+1..9 chooses an effort from anywhere and closes.
 await press('2',{code:'Digit2',metaKey:true,altKey:true});
 assert.equal(await press('2',{code:'Digit2',metaKey:true}),true);
 assert.equal(configured.at(-1).model,'Pro');assert.ok(picker(),'picking a model with effort keeps the picker open');
 assert.equal(document.activeElement,search(),'the cursor returns to the search input');
 assert.equal(await press('£',{code:'Digit3',altKey:true}),true,'Alt+number chooses effort directly without moving focus');
 assert.equal(JSON.stringify(configured.at(-1)),JSON.stringify({instanceId:'antigravity',model:'Pro',options:[{id:'reasoningEffort',value:'high'}]}));
 assert.equal(picker(),null,'an effort closes the picker');assert.equal(f.scopes.length,0,'the scope is popped on close');

 // Clicking a different model with effort stays open; clicking the same model a second time closes it.
 await open();await press('2',{code:'Digit2',metaKey:true,altKey:true});
 picker()!.querySelectorAll<HTMLButtonElement>('.t3-model-picker-model')[0]!.click();await settle();
 assert.equal(configured.at(-1).model,'Flash');assert.ok(picker(),'clicking a different model with effort keeps the picker open');
 picker()!.querySelectorAll<HTMLButtonElement>('.t3-model-picker-model')[0]!.click();await settle();
 assert.equal(picker(),null,'clicking the already-selected model closes the picker');

 // Selecting a model twice via Mod+number also closes it, while held auto-repeat does not close prematurely; selecting a model with no effort closes immediately.
 await open();await press('2',{code:'Digit2',metaKey:true,altKey:true});
 assert.equal(await press('2',{code:'Digit2',metaKey:true}),true);assert.ok(picker());
 assert.equal(await press('2',{code:'Digit2',metaKey:true,repeat:true}),true,'held repeat is swallowed');assert.ok(picker(),'held auto-repeat must not close the picker');
 assert.equal(await press('2',{code:'Digit2',metaKey:true}),true);assert.equal(picker(),null,'pressing Mod+number twice on the same model closes the picker');
 await open();
 assert.equal(await press('1',{code:'Digit1',metaKey:true}),true);
 assert.equal(configured.at(-1).model,'GPT mini');assert.equal(picker(),null,'a model without effort options closes immediately');

 // On mobile, tapping a model with effort does not force focus back into the search box (which would reopen the software keyboard).
 f.Platform.isMobile=true;
 await open();await press('2',{code:'Digit2',metaKey:true,altKey:true});
 document.body.focus();assert.notEqual(document.activeElement,search());
 picker()!.querySelectorAll<HTMLButtonElement>('.t3-model-picker-model')[1]!.click();await settle();
 assert.ok(picker(),'mobile tap on model with effort keeps picker open');
 assert.notEqual(document.activeElement,search(),'mobile tap does not reopen keyboard by focusing search');
 f.Platform.isMobile=false;
 await press('Escape');assert.equal(picker(),null);

 // While a save is pending (search disabled/blurred) or a menu is open, Mod/Alt numbers still do not leak to Obsidian tabs.
 await open();await press('2',{code:'Digit2',metaKey:true,altKey:true});
 let pendingStarted!:()=>void;const started=new Promise<void>(r=>{pendingStarted=r;});
 releaseConfigure=pendingStarted;
 const pendingPick=press('1',{code:'Digit1',metaKey:true});await started;
 const beforePending=configured.length;
 assert.equal(f.scopes.at(-1).handlers[0]({key:'2',code:'Digit2',metaKey:true,target:document.body})===false,true,'no tab change while save is pending and focus blurred');
 assert.equal(configured.length,beforePending);
 releaseConfigure!();await pendingPick;assert.ok(picker());
 picker()!.querySelector<HTMLButtonElement>('.t3-model-picker-permissions')!.click();
 const beforeMenu=configured.length;assert.equal(await press('1',{code:'Digit1',metaKey:true}),true,'no tab change behind an open menu');assert.equal(configured.length,beforeMenu);
 assert.equal(await press('Escape'),true,'Escape in scope closes menu first');assert.ok(picker());
 assert.equal(await press('Escape'),true,'second Escape in scope closes picker');assert.equal(picker(),null);
 await f.view.onClose();
});
test('model picker keeps OpenCode/Pi efforts, legacy row order, and duplicate-label account focus intact',async()=>{
 const f=await fixture(),configured:any[]=[];
 let current:any={instanceId:'codex-a',model:'legacy-old'};
 const models=[
  {selection:{instanceId:'codex-a',model:'legacy-old'},label:'Legacy Old',provider:'Codex Work',driver:'codex',isLegacy:true,isFavorite:false,options:[{id:'reasoningEffort',label:'Effort',type:'select',options:[{id:'low',label:'Low'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'codex-a',model:'shared'},label:'Shared Model',provider:'Codex Work',driver:'codex',isFavorite:true,options:[{id:'reasoningEffort',label:'Effort',type:'select',options:[{id:'low',label:'Low'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'codex-a',model:'second'},label:'Second Model',provider:'Codex Work',driver:'codex',isFavorite:false,options:[{id:'reasoningEffort',label:'Effort',type:'select',options:[{id:'low',label:'Low'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'codex-b',model:'shared'},label:'Shared Model',provider:'Codex Personal',driver:'codex',isFavorite:true,options:[{id:'reasoningEffort',label:'Effort',type:'select',options:[{id:'low',label:'Low'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'opencode',model:'oc-1'},label:'OpenCode Reasoner',provider:'OpenCode',driver:'opencode',isFavorite:false,options:[{id:'variant',label:'Reasoning',type:'select',options:[{id:'low',label:'Low'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'pi',model:'pi-1'},label:'Pi Thinker',provider:'Pi',driver:'pi',isFavorite:false,options:[{id:'thinking',label:'Thinking',type:'select',options:[{id:'minimal',label:'Minimal'},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
  {selection:{instanceId:'claude',model:'custom-claude'},label:'Custom Claude',provider:'Claude',driver:'claudeAgent',isFavorite:false,options:[{id:'thinking',label:'Thinking',type:'boolean',currentValue:true,options:[]},{id:'effort',label:'Reasoning',type:'select',options:[{id:'low',label:'Low'},{id:'medium',label:'Medium',isDefault:true},{id:'high',label:'High'}]}],runtimeModes:['full-access'],plan:false,commands:[],skills:[]},
 ];
 f.owner.transport.catalog=async()=>models;
 f.owner.transport.configure=async(_t:any,next:any)=>{current=next.modelSelection;configured.push(next.modelSelection);};
 await f.snapshot({modelSelection:current,session:{status:'ready',activeTurnId:null}});await settle();
 const document=f.window.document,picker=()=>document.querySelector('.t3-model-picker');
 const open=async()=>{f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Choose model and permissions"]')!.click();await settle();};
 const press=async(key:string,more:any={})=>{
  const target=document.activeElement??picker();
  const handled=f.scopes.at(-1).handlers[0]({key,target,isComposing:false,preventDefault(){},stopPropagation(){},...more})===false;
  await settle();return handled;
 };

 // 1. Selected non-favorite legacy model stays in place while picker stays open, so 2nd Mod+N closes instead of selecting the next row.
 await open();await press('1',{code:'Digit1',metaKey:true,altKey:true});
 assert.deepEqual(Array.from(picker()!.querySelectorAll('.t3-model-picker-model .t3-model-picker-label')).map(el=>el.textContent),['Legacy Old','Shared Model','Second Model']);
 await press('2',{code:'Digit2',metaKey:true});
 assert.equal(configured.at(-1).model,'shared');assert.ok(picker());
 assert.deepEqual(Array.from(picker()!.querySelectorAll('.t3-model-picker-model .t3-model-picker-label')).map(el=>el.textContent),['Legacy Old','Shared Model','Second Model'],'legacy row remains pinned until tab change or close');
 await press('2',{code:'Digit2',metaKey:true});
 assert.equal(configured.at(-1).model,'shared');assert.equal(picker(),null,'second Mod+2 closes instead of picking shifted row');

 // 2. Two provider instances sharing a model label restore focus to the activated instance, not the first matching aria-label.
 await open();
 const favRows=()=>Array.from(picker()!.querySelectorAll<HTMLButtonElement>('.t3-model-picker-model'));
 assert.equal(favRows().length,2);
 favRows()[1]!.focus();favRows()[1]!.click();await settle();
 assert.equal(configured.at(-1).instanceId,'codex-b');assert.ok(picker());
 assert.equal(document.activeElement,favRows()[1],'focus stays on second provider account row');
 (document.activeElement as HTMLButtonElement).click();await settle();
 assert.equal(configured.at(-1).instanceId,'codex-b');assert.equal(picker(),null,'re-activating focused row closes instead of switching to first account');

 // 3. OpenCode (variant) and Pi (thinking) effort descriptors keep the picker open and support Alt+number.
 await open();await press('3',{code:'Digit3',metaKey:true,altKey:true});
 await press('1',{code:'Digit1',metaKey:true});
 assert.equal(configured.at(-1).model,'oc-1');assert.ok(picker(),'OpenCode model with variant stays open for effort');
 assert.equal(picker()!.querySelectorAll('.t3-model-picker-options [role="radio"]').length,2);
 await press('2',{code:'Digit2',altKey:true});
 assert.equal(JSON.stringify(configured.at(-1)),JSON.stringify({instanceId:'opencode',model:'oc-1',options:[{id:'variant',value:'high'}]}));
 assert.equal(picker(),null);

 await open();await press('4',{code:'Digit4',metaKey:true,altKey:true});
 await press('1',{code:'Digit1',metaKey:true});
 assert.equal(configured.at(-1).model,'pi-1');assert.ok(picker(),'Pi model with thinking stays open for effort');
 await press('2',{code:'Digit2',altKey:true});
 assert.equal(JSON.stringify(configured.at(-1)),JSON.stringify({instanceId:'pi',model:'pi-1',options:[{id:'thinking',value:'high'}]}));
 assert.equal(picker(),null);

 // 4. A boolean Thinking toggle listed before a Reasoning select must not steal the effort radios or Alt+number shortcuts.
 await open();await press('5',{code:'Digit5',metaKey:true,altKey:true});
 await press('1',{code:'Digit1',metaKey:true});
 assert.equal(configured.at(-1).model,'custom-claude');assert.ok(picker());
 assert.deepEqual(Array.from(picker()!.querySelectorAll('.t3-model-picker-options [role="radio"]')).map(el=>el.getAttribute('aria-label')),['Low','Medium','High']);
 assert.equal(picker()!.querySelectorAll('.t3-model-picker-options [role="switch"]').length,1,'boolean Thinking remains a switch below the effort radios');
 await press('2',{code:'Digit2',altKey:true});
 assert.equal(JSON.stringify(configured.at(-1)),JSON.stringify({instanceId:'claude',model:'custom-claude',options:[{id:'effort',value:'medium'}]}));
 assert.equal(picker(),null);
 await f.view.onClose();
});
test('every provider icon takes the text color',()=>{
 const {document}=parseHTML('<html><body></body></html>');installDomFactories(document);installElementHelpers(document.defaultView as any);
 for(const driver of Object.keys(glyphs)){
  renderProviderIcon(document.body as any,driver,driver);
  const icon=document.querySelector(`[data-provider-icon="${driver}"] svg`)!;
  assert.equal(icon.getAttribute('fill'),'currentColor',driver);assert.ok(icon.querySelector('path'),driver);assert.equal(icon.querySelector('image'),null,driver);
 }
});
test('a side chat keeps the title of its original chat for the next start',async()=>{
 const f=await fixture('side-chat');await settle();assert.equal(f.view.getState().target.parent.title,'Source conversation');assert.ok(f.saves()>0);
});
test('moving to a chat tab puts the cursor in its message box, except on mobile and in a subagent page',async()=>{
 const focuses=async(kind:string,state:unknown,isMobile=false)=>{
  const f=await fixture(kind);f.Platform.isMobile=isMobile;await f.snapshot();let count=0;const field=f.contentEl.querySelector('textarea');if(field)field.focus=()=>{count++;};
  f.view.setEphemeralState(state);return count;
 };
 assert.equal(await focuses('thread',{focus:true}),1);assert.equal(await focuses('side-chat',{focus:true}),1);
 assert.equal(await focuses('thread',{}),0);assert.equal(await focuses('thread',undefined),0);
 assert.equal(await focuses('thread',{focus:true},true),0);assert.equal(await focuses('subagent',{focus:true}),0);
});

test('sidebar uses input bubbles, chronological work and bottom activity',async()=>{
 const f=await fixture();await f.snapshot({session:{status:'running',activeTurnId:'run'},turns:{run:{turnId:'run',state:'running',startedAt:'2026-11-16T12:00:00Z'}}});
 assert.equal(f.contentEl.querySelector<HTMLElement>('.t3-chat-status')!.hidden,true);
 const turn=f.contentEl.querySelector('.t3-chat-turn')!;assert.equal(turn.firstElementChild!.classList.contains('t3-chat-input'),true);assert.ok(turn.querySelector('details.t3-chat-work'));assert.ok(turn.querySelector('.t3-chat-work-content .send-to-t3-response-activity'));
 const field=f.contentEl.querySelector('textarea')!;f.input('Keep this draft');const work=turn.querySelector('details')!;work.open=false;await f.snapshot({session:{status:'running',activeTurnId:'run'},turns:{run:{turnId:'run',state:'running'}}});assert.equal(work.open,false);assert.equal(field.value,'Keep this draft');
});
test('side chat header distinguishes new chat, original chat, and source thread',async()=>{
 const f=await fixture('side-chat');await f.snapshot();const header=f.contentEl.querySelector('.t3-chat-header')!;
 assert.equal(header.querySelector('[aria-label="Use reply in original"]'),null);assert.ok(header.querySelector('[aria-label="New chat"]'));assert.ok(header.querySelector('[aria-label="Delete side chat"]'));assert.ok(header.querySelector('[aria-label="Close Side chat"]'));assert.equal(header.querySelector('[aria-label="Parent"]'),null);assert.equal(header.querySelector('[aria-label="Side chat"]'),null);
 assert.ok(f.contentEl.querySelector('.t3-chat-context'));assert.ok(f.contentEl.querySelector('.t3-chat-context [aria-label="Use reply in original"]'));assert.ok(f.contentEl.querySelector('[aria-label="Attach images"]'));assert.ok(f.contentEl.querySelector('[aria-label="Choose model and permissions"]'));assert.ok(f.contentEl.querySelector('[aria-label="Voice input"]'));
});
test('Enter sends; Shift+Enter and input composition do not send',async()=>{
 const f=await fixture();await f.snapshot();f.input('Keyboard send');const input=f.contentEl.querySelector('textarea')!;
 const key=(shiftKey:boolean,isComposing:boolean)=>{const event=new f.window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:'Enter',shiftKey,isComposing});input.dispatchEvent(event);};
 key(true,false);key(false,true);await Promise.resolve();assert.equal(f.sent.length,0);key(false,false);await Promise.resolve();await Promise.resolve();assert.equal(f.sent.length,1);
});
test('Use reply in original reaches the fresh transport check after the original chat was initially busy',async()=>{
 const f=await fixture('side-chat',true);await f.snapshot({latestTurn:{turnId:'run',state:'completed'},session:{status:'ready',activeTurnId:null}});
 const button=f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Use reply in original"]')!;assert.equal(button.disabled,true);f.watches.find(watch=>watch.id==='parent').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:1,thread:{id:'parent',projectId:'project',title:'Original chat',messages:[],activities:[],session:{status:'ready',activeTurnId:null}}}});assert.equal(button.disabled,false);
 let calls=0;f.owner.transport.bringBack=async()=>{calls++;};button.click();await Promise.resolve();await Promise.resolve();assert.equal(calls,1);
});
test('unsent image drafts request a save, survive view restoration and clear on removal',async()=>{
 const f=await fixture();await f.snapshot();f.input('Keep the image');const before=f.saves();
 await f.view.composer.addFiles([{name:'draft.png',type:'image/png',size:3}]);assert.ok(f.saves()>before);
 const saved=JSON.parse(JSON.stringify(f.view.getState()));assert.equal(saved.attachments.length,1);assert.equal(saved.pending,undefined);await f.view.onClose();
 const restored=await fixture();await restored.view.setState(saved,{});await restored.snapshot();
 assert.equal(restored.contentEl.querySelector('textarea')!.value,'Keep the image');assert.ok(restored.contentEl.querySelector('[alt="draft.png"]'));
 restored.contentEl.querySelector<HTMLButtonElement>('[aria-label="Remove draft.png"]')!.click();assert.equal(restored.view.getState().attachments.length,0);
 await restored.view.setState(saved,{});await restored.snapshot();await restored.view.send();assert.equal(restored.sent[0][4].attachments[0].dataUrl,'data:image/png;base64,YWJj');assert.equal(restored.view.getState().attachments.length,0);
});
test('every sidebar mode renders rich results for its validated environment and thread',async()=>{
 for(const kind of ['thread','side-chat','subagent']){
  const f=await fixture(kind);await f.snapshot({activities:[{id:'image',kind:'response.image',turnId:'run',summary:'Image',payload:{itemId:'image-item',imageSources:[{kind:'file',path:'/synthetic/result.png'}]}},{id:'html',kind:'response.html',turnId:'run',summary:'HTML',payload:{itemId:'html-item',htmlRender:{attachmentId:'synthetic',title:'Chart',height:200}}}]});
  assert.match(f.contentEl.textContent!,/```t3-image/);assert.match(f.contentEl.textContent!,/```t3-html/);assert.match(f.contentEl.textContent!,/"environmentId":"env","threadId":"thread"/);
 }
});
test('live steering boundaries survive canonical snapshots and workspace restoration',async()=>{
 const f=await fixture(),createdAt='2026-11-16T12:00:00Z',steeredAt='2026-11-16T12:00:10Z',completedAt='2026-11-16T12:00:21Z';
 const input={id:'user',role:'user',text:'Question',turnId:'run',streaming:false,createdAt};
 const reply={id:'reply',role:'assistant',text:'Before steering.\n\n',turnId:'run',streaming:true,createdAt:'2026-11-16T12:00:01Z'};
 const turn={turnId:'run',state:'running',messageId:'user',requestedAt:createdAt,startedAt:createdAt};
 await f.snapshot({messages:[input,reply],session:{status:'running',activeTurnId:'run'},turns:{run:turn}});
 const steer={messageId:'steer',role:'user',text:'Steer here',turnId:null,streaming:false,createdAt:steeredAt};
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'event',event:{sequence:6,type:'thread.message-sent',payload:steer}});
 const completed={...reply,text:'Before steering.\n\nAfter steering.',streaming:false,updatedAt:completedAt};
 const snapshot={messages:[input,completed,{...steer,id:'steer'}],session:{status:'ready',activeTurnId:null},turns:{run:{...turn,state:'completed',assistantMessageId:'reply',completedAt}}};
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:7,thread:{id:'thread',projectId:'project',activities:[],...snapshot}}});await Promise.resolve();await Promise.resolve();
 const saved=f.view.getState();assert.equal(saved.observations.inputBoundaries.steer[0].text,'Before steering.\n\n');
 assert.ok(f.contentEl.textContent!.indexOf('After steering.')>f.contentEl.textContent!.indexOf('Steer here'));
 const restored=await fixture();await restored.view.setState(saved,{});await restored.snapshot(snapshot);
 assert.ok(restored.contentEl.textContent!.indexOf('After steering.')>restored.contentEl.textContent!.indexOf('Steer here'));assert.match(restored.contentEl.querySelector('.t3-chat-turn')!.textContent!,/Before steering/);
});
test('model chooser shows the thread selected model and effort label',async()=>{
 const f=await fixture();f.owner.transport.catalog=async()=>[{selection:{instanceId:'codex',model:'gpt-6.1-sol'},label:'6.1 Sol',provider:'Codex',options:[{id:'reasoningEffort',role:'reasoning',label:'Reasoning',type:'select',options:[{id:'xhigh',label:'Extra High'}]}],runtimeModes:[],plan:false,commands:[],skills:[]}];
 await f.snapshot({modelSelection:{instanceId:'codex',model:'gpt-6.1-sol',options:[{id:'reasoningEffort',value:'xhigh'}]}});await Promise.resolve();
 assert.match(f.contentEl.querySelector('[aria-label="Choose model and permissions"]')!.textContent!,/6\.1 Sol Extra High/);
});
test('model button follows the selected provider driver, including renamed instances',async()=>{
 const f=await fixture();let driver='codex';
 f.owner.transport.catalog=async()=>[{selection:{instanceId:'custom-provider',model:'model'},label:'Current model',provider:'Example Agent',driver,options:[],runtimeModes:[],plan:false,commands:[],skills:[]}];
 await f.snapshot({modelSelection:{instanceId:'custom-provider',model:'model'}});await f.view.composer.refreshModels();
 const button=f.contentEl.querySelector('[aria-label="Choose model and permissions"]')!;
 assert.equal(button.querySelector('[data-provider-icon]')!.getAttribute('data-provider-icon'),'codex');assert.ok(button.querySelector('svg path'));
 const first=button.querySelector('path')!.getAttribute('d');
 driver='claudeAgent';await f.view.composer.refreshModels();assert.notEqual(button.querySelector('path')!.getAttribute('d'),first);assert.match(button.textContent!,/Current model/);
 driver='custom-agent';await f.view.composer.refreshModels();assert.ok(button.querySelector('svg')===null,'custom agent must fall back to initials');assert.equal(button.querySelector('[data-provider-icon]')!.textContent,'EA');
});

test('side chat follows live parent status, fails closed on reconnect, and releases both subscriptions',async()=>{
 const f=await fixture('side-chat',true),parent=f.watches.find(watch=>watch.id==='parent');
 await f.snapshot({messages:[{id:'reply',role:'assistant',text:'Finished',turnId:'run',streaming:false}],turns:{run:{turnId:'run',state:'completed'}}});
 const button=f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Use reply in original"]')!;
 assert.equal(button.disabled,true);
 const update=(sequence:number,extra:any={})=>parent.callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:sequence,thread:{id:'parent',projectId:'project',messages:[],activities:[],...extra}}});
 update(1,{session:{status:'running',activeTurnId:'parent-run'}});assert.equal(button.disabled,true);
 update(2,{session:{status:'ready',activeTurnId:null}});assert.equal(button.disabled,false);
 update(1,{session:{status:'running',activeTurnId:'stale'}});assert.equal(button.disabled,false);
 parent.callbacks.reconnecting(Error('Offline'));assert.equal(button.disabled,true);
 update(3);assert.equal(button.disabled,false);
 let calls=0;f.owner.transport.bringBack=async()=>{calls++;};button.click();await Promise.resolve();await Promise.resolve();assert.equal(calls,1);
 await f.view.onClose();assert.ok(f.watches.every(watch=>watch.stopped));update(4,{title:'Late'});assert.doesNotMatch(f.contentEl.textContent!,/Late/);
});

test('workspace restoration rejects invalid or oversized encoded image drafts',async()=>{
 const f=await fixture(),saved=f.view.getState();
 for(const attachments of [[null],[{id:'image',dataUrl:'https://untrusted.invalid/image.png'}],Array(5).fill({id:'image',dataUrl:'data:image/png;base64,eA=='})]){
  await f.view.setState({...saved,attachments},{});assert.equal(f.view.getState().attachments.length,0);
 }
});

test('generated HTML stays visible outside collapsed work and keeps its DOM node during updates',async()=>{
 const f=await fixture(),activities=[{id:'html',kind:'response.html',summary:'Page',turnId:'run',payload:{itemId:'page',htmlRender:{attachmentId:'synthetic_html',title:'Generated page',height:300}}}];
 await f.snapshot({activities,messages:[{id:'reply',role:'assistant',text:'Final answer',turnId:'run',streaming:false}],turns:{run:{turnId:'run',state:'completed'}}});
 const result=f.contentEl.querySelector('.t3-chat-result')!,work=f.contentEl.querySelector('details')!;
 assert.ok(result);assert.ok(result.closest('details')===null,'generated HTML must stay outside collapsed work');assert.match(result.textContent!,/t3-html/);assert.equal(work.open,false);
 assert.ok(result.nextElementSibling?.classList.contains('t3-chat-answer'));
 await f.snapshot({activities,messages:[{id:'reply',role:'assistant',text:'Updated answer',turnId:'run',streaming:false}],turns:{run:{turnId:'run',state:'completed'}}});
 assert.ok(f.contentEl.querySelector('.t3-chat-result')===result,'generated HTML DOM node must be preserved');assert.match(result.nextElementSibling!.textContent!,/Updated answer/);
});

function microphone(f:any){
 const events:string[]=[];f.frames=0;
 class MediaRecorder {state='inactive';mimeType='audio/webm';listeners:Record<string,((event:any)=>void)[]>={};
  addEventListener(name:string,run:(event:any)=>void){(this.listeners[name]??=[]).push(run);}
  start(){this.state='recording';events.push('start');}
  stop(){this.state='inactive';events.push('stop');for(const run of this.listeners.dataavailable??[])run({data:new Blob(['audio'])});for(const run of this.listeners.stop??[])run({});}
 }
 class OfflineAudioContext {destination={};async decodeAudioData(){return {length:3};}createBufferSource(){return {connect(){},start(){}};}async startRendering(){return {getChannelData:()=>new Float32Array([0,.5,-.5])};}}
 // Only the main window may use the microphone, so the window of the chat has none of this.
 Object.assign(f.context,{navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>events.push('released'),addEventListener:(name:string,run:()=>void)=>{f.disconnect=()=>{assert.equal(name,'ended');run();};}}]})}},MediaRecorder,OfflineAudioContext,
  setTimeout:(run:()=>void,after:number)=>{if(after<60_000)return setTimeout(run,after);f.limit={run,after};return 0;},clearTimeout:(timer:any)=>{if(timer===0)f.limit=undefined;else clearTimeout(timer);}});
 Object.defineProperty(f.contentEl.ownerDocument,'defaultView',{configurable:true,value:{setTimeout,clearTimeout,requestAnimationFrame:()=>++f.frames,cancelAnimationFrame:()=>{f.frames--;}}});
 return events;
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
const kept='Transcribe the recording';
const micButton=(f:any)=>f.contentEl.querySelector('.t3-composer-submit').previousElementSibling as HTMLButtonElement;
const discardButton=(f:any)=>f.contentEl.querySelector('[aria-label="Discard recording"]') as HTMLButtonElement;

test('a click during the transcription stops it, and the recording can be transcribed again',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();const mic=micButton(f),signals:AbortSignal[]=[];
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=(_target:unknown,_service:unknown,_samples:unknown,signal:AbortSignal)=>{signals.push(signal);return new Promise(()=>{});};
 mic.click();await settle();mic.click();await settle();
 const second=new f.window.Event('click');Object.assign(second,{detail:2});mic.dispatchEvent(second);assert.equal(signals[0].aborted,false,'the second click of a double click is ignored');
 mic.click();await settle();assert.equal(signals[0].aborted,true);assert.equal(mic.getAttribute('aria-label'),kept);assert.match(f.notices[0],/^The transcription was stopped\. Your recording is kept/);assert.equal(f.notices.length,1);
 f.owner.transport.transcribe=async()=>'Kept words.';mic.click();await settle();assert.equal(f.view.getState().draft,'Kept words.');assert.deepEqual(events,['start','stop','released']);
});
test('a recording that ends by itself is kept, and says why',async()=>{
 const f:any=await fixture(),events=microphone(f);await f.snapshot();const mic=micButton(f);f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=async()=>'First part.';
 mic.click();await settle();f.disconnect();assert.deepEqual(events,['start','stop','released']);assert.match(f.notices[0],/^The microphone disconnected\. Your recording is kept/);assert.equal(mic.getAttribute('aria-label'),kept);
 mic.click();await settle();assert.equal(f.view.getState().draft,'First part.');
 assert.equal(f.limit,undefined);mic.click();await settle();assert.equal(f.limit.after,25*60_000);f.limit.run();assert.match(f.notices[1],/^A recording can be 25 minutes long\. Your recording is kept/);assert.equal(mic.getAttribute('aria-label'),kept);
});
test('a microphone that cannot record is released, with its level meter',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();let closed=0,released=0;f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});
 class AudioContext {createAnalyser(){return {fftSize:0};}createMediaStreamSource(){return {connect(){}};}async close(){closed++;}}
 f.context.navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop:()=>released++,addEventListener(){}}]});f.context.AudioContext=AudioContext;f.context.MediaRecorder=class extends f.context.MediaRecorder{start(){throw Object.assign(new f.exports.SpeechSetupError(),{name:'NotReadableError'});}};
 micButton(f).click();await settle();assert.ok(released>0);assert.equal(closed,1);assert.match(f.notices[0],/in use by another app/);assert.equal(micButton(f).getAttribute('aria-label'),'Voice input');
 f.context.AudioContext=class extends AudioContext{createMediaStreamSource():never{throw Error('No source');}};micButton(f).click();await settle();assert.equal(closed,2);
});
test('the microphone button keeps the keyboard focus while it starts, and gets it from the discard button',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();let ready!:()=>void;const open=f.context.navigator.mediaDevices.getUserMedia;f.context.navigator.mediaDevices.getUserMedia=async()=>{await new Promise<void>(resolve=>{ready=resolve;});return open();};
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});const mic=micButton(f),document=f.window.document as any;
 mic.focus();mic.click();await settle();assert.equal(mic.disabled,false);assert.equal(mic.getAttribute('aria-disabled'),'true');mic.click();ready();await settle();
 assert.equal(mic.getAttribute('aria-label'),'Stop recording');assert.equal(mic.getAttribute('aria-disabled'),'false');
 discardButton(f).focus();discardButton(f).click();assert.ok(document.activeElement===mic);
});
test('a recording that ends takes the open question about the cloud with it',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();f.app.loadLocalStorage=()=>null;f.owner.transport.speechService=async()=>({path:'/api/voice/cloud/openai/transcribe',cloud:'OpenAI'});
 f.setModal(()=>'');micButton(f).click();await settle();assert.equal(f.dialogs(),1);discardButton(f).click();await settle();assert.equal(f.dialogs(),0);assert.deepEqual(f.notices,[]);
});
test('spoken words get a space only where one belongs, and leave the cursor inside the text',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});const field=f.contentEl.querySelector('textarea') as any,modes:string[]=[];
 field.setRangeText=(text:string,start:number,_end:number,mode:string)=>{modes.push(mode);field.value=field.value.slice(0,start)+text;};
 for(const [draft,words,next] of [['','One.','One.'],['One.','Two.','One. Two.'],['One.\n','Two.','One.\nTwo.'],['今日は。','明日。','今日は。明日。'],['สวัสดี','ครับ','สวัสดีครับ']]){
  f.input(draft);field.selectionStart=draft.length;f.owner.transport.transcribe=async()=>words;micButton(f).click();await settle();micButton(f).click();await settle();assert.equal(f.view.getState().draft,next);
 }
 assert.deepEqual([...new Set(modes)],['end']);
 f.input('Middle');field.selectionStart=2;micButton(f).click();await settle();micButton(f).click();await settle();assert.equal(modes.at(-1),'preserve');
});
test('a suggestion cannot change the text of a message that is on its way',async()=>{
 const f=await fixture();await f.snapshot();f.owner.transport.catalog=async()=>[];f.owner.transport.files=async()=>['plan.md'];f.owner.host.projects=()=>[{projectId:'project',environmentId:'env',workspaceRoot:'/project'}];await f.view.setState({target:f.view.target},{});await f.snapshot();
 const field=f.contentEl.querySelector('textarea') as any,list=()=>f.contentEl.querySelector('.t3-composer-suggestions') as any;f.input('Look at @pl');await new Promise(resolve=>setTimeout(resolve,230));
 assert.equal(list().hidden,false);const button=list().querySelector('button');let sent!:()=>void;f.owner.transport.send=()=>new Promise<void>(resolve=>{sent=resolve;});
 const sending=f.view.send();assert.equal(list().hidden,true);button.dispatchEvent(new f.window.Event('mousedown',{cancelable:true}));assert.equal(field.value,'Look at @pl');sent();await sending;assert.equal(field.value,'');
});
test('the message log has its name without a tooltip over the chat',async()=>{
 const f=await fixture('side-chat'),log=f.contentEl.querySelector('[role=log]')!,name=f.window.document.getElementById(log.getAttribute('aria-labelledby')!)!;
 assert.equal(log.hasAttribute('aria-label'),false);assert.equal(name.textContent,'Side chat messages');assert.equal((name as any).hidden,true);
});
test('desktop voice input records, then adds the connected machine’s transcription to the draft',async()=>{
 const f=await fixture(),events=microphone(f),calls:any[]=[];await f.snapshot();f.input('Typed');
 f.owner.transport.speechService=async(target:any)=>{calls.push(target.environmentId);return {path:'/api/voice/transcribe'};};
 f.owner.transport.transcribe=async(target:any,service:any,samples:Float32Array)=>{calls.push([target.environmentId,service.path,samples.length]);return 'and spoken.';};
 const mic=micButton(f);assert.equal(mic.getAttribute('aria-label'),'Voice input');mic.click();await settle();
 assert.equal(mic.getAttribute('aria-label'),'Stop recording');assert.deepEqual(events,['start']);assert.equal(mic.querySelectorAll('canvas').length,1);assert.equal(f.frames,1);
 mic.click();await settle();
 assert.deepEqual(calls,['env',['env','/api/voice/transcribe',3]]);assert.deepEqual(events,['start','stop','released']);
 assert.equal(mic.querySelectorAll('canvas').length,0);assert.equal(f.frames,0);assert.equal(f.view.getState().draft,'Typed and spoken.');assert.equal(mic.getAttribute('aria-label'),'Voice input');assert.deepEqual(f.notices,[]);
});
test('a machine without speech recognition says so, releases the microphone and leaves the draft',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();f.input('Typed');
 const replies:Record<string,unknown>={'/api/voice/status':{supported:true,state:'missing-model'},'/api/voice/cloud/keys':{}};
 f.owner.transport.speechService=(_target:unknown,language:string)=>{assert.equal(language,'de');return f.exports.speechService(async(path:string)=>replies[path],language);};
 micButton(f).click();await settle();assert.deepEqual(events,['start','stop','released']);assert.match(f.notices[0],/not set up/);
 assert.equal(micButton(f).getAttribute('aria-label'),'Voice input');assert.equal(discardButton(f).hidden,true);assert.equal(f.view.getState().draft,'Typed');
});
test('a recording that could not be transcribed is kept until it is transcribed or discarded',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();f.input('Typed');let fail=true,checks=0;
 f.owner.transport.speechService=async()=>{checks++;return {path:'/api/voice/transcribe'};};f.owner.transport.transcribe=async()=>{if(fail)throw Error('T3 returned HTTP 400.');return 'and spoken.';};
 const mic=micButton(f);assert.equal(discardButton(f).hidden,true);mic.click();await settle();assert.equal(discardButton(f).hidden,false);mic.click();await settle();
 assert.deepEqual(events,['start','stop','released']);assert.match(f.notices[0],/HTTP 400\. Your recording is kept/);assert.equal(mic.getAttribute('aria-label'),kept);assert.equal(mic.disabled,false);assert.equal(f.frames,0);
 fail=false;mic.click();await settle();
 assert.deepEqual(events,['start','stop','released'],'the same recording is sent again');assert.equal(checks,2);assert.equal(f.view.getState().draft,'Typed and spoken.');assert.equal(mic.getAttribute('aria-label'),'Voice input');
 fail=true;mic.click();await settle();mic.click();await settle();discardButton(f).click();await settle();
 assert.equal(mic.getAttribute('aria-label'),'Voice input');assert.equal(discardButton(f).hidden,true);assert.equal(f.view.getState().draft,'Typed and spoken.');
});
test('a check that fails while recording does not stop the recording and is done again at its end',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();const mic=micButton(f);let check!:(error:Error)=>void;
 f.owner.transport.speechService=()=>new Promise((_resolve,reject)=>{check=reject;});f.owner.transport.transcribe=async()=>'All words kept.';
 mic.click();await settle();check(Error('Offline.'));await settle();
 assert.deepEqual(events,['start']);assert.equal(mic.getAttribute('aria-label'),'Stop recording');assert.deepEqual(f.notices,[]);
 mic.click();await settle();check(Error('Offline'));await settle();
 assert.match(f.notices[0],/Offline\. Your recording is kept/);assert.equal(mic.getAttribute('aria-label'),kept);
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});mic.click();await settle();
 assert.deepEqual(events,['start','stop','released']);assert.equal(f.view.getState().draft,'All words kept.');
});
test('a finished recording is kept while the machine has no speech recognition',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();const mic=micButton(f),setup=new f.exports.SpeechSetupError('Not set up.');let check!:(error:Error)=>void;
 f.owner.transport.speechService=()=>new Promise((_resolve,reject)=>{check=reject;});f.owner.transport.transcribe=async()=>'Kept words.';
 mic.click();await settle();mic.click();await settle();check(setup);await settle();
 assert.match(f.notices[0],/Not set up\. Your recording is kept/);assert.equal(mic.getAttribute('aria-label'),kept);
 mic.click();await settle();check(setup);await settle();assert.equal(mic.getAttribute('aria-label'),kept);
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});mic.click();await settle();
 assert.deepEqual(events,['start','stop','released']);assert.equal(f.view.getState().draft,'Kept words.');
});
test('a recording and a transcription can be discarded',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();f.input('Typed');let signal:AbortSignal|undefined,answer!:(text:string)=>void;
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=(_target:unknown,_service:unknown,_samples:unknown,value:AbortSignal)=>{signal=value;return new Promise(resolve=>{answer=resolve;});};
 micButton(f).click();await settle();discardButton(f).click();await settle();assert.deepEqual(events,['start','stop','released']);assert.equal(signal,undefined);
 micButton(f).click();await settle();micButton(f).click();await settle();discardButton(f).click();assert.equal(signal!.aborted,true);answer('too late');await settle();
 assert.equal(f.view.getState().draft,'Typed');assert.deepEqual(f.notices,[]);assert.equal(micButton(f).getAttribute('aria-label'),'Voice input');
});
test('words that are ready while a message is sent stay in the draft',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();f.input('Typed');let transcribed!:(text:string)=>void,sent!:()=>void;const messages:string[]=[];
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=()=>new Promise(resolve=>{transcribed=resolve;});
 f.owner.transport.send=(_target:unknown,text:string)=>{messages.push(text);return new Promise<void>(resolve=>{sent=resolve;});};
 micButton(f).click();await settle();micButton(f).click();await settle();const sending=f.view.send();transcribed('spoken words');await settle();sent();await sending;
 assert.deepEqual(messages,['Typed']);assert.equal(f.view.getState().draft,'spoken words');assert.equal(f.contentEl.querySelector('textarea')!.value,'spoken words');
});
test('words that are ready after an unconfirmed send do not block its retry',async()=>{
 const f=await fixture();microphone(f);await f.snapshot();f.input('Typed');let transcribed!:(text:string)=>void;
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=()=>new Promise(resolve=>{transcribed=resolve;});
 micButton(f).click();await settle();micButton(f).click();await settle();f.setFail(true);await f.view.send();transcribed('spoken words');await settle();
 assert.equal(f.view.getState().draft,'Typed spoken words');f.setFail(false);await f.view.send();
 assert.deepEqual(f.sent[0],f.sent[1]);assert.equal(f.sent[1][1],'Typed');assert.equal(f.view.getState().draft,'spoken words');assert.equal(f.view.getState().pending,undefined);
});
test('recording starts at once while a slow machine is still checked',async()=>{
 const f=await fixture(),events=microphone(f);await f.snapshot();let answer!:(service:any)=>void;
 f.owner.transport.speechService=()=>new Promise(resolve=>{answer=resolve;});f.owner.transport.transcribe=async()=>'First words kept.';
 micButton(f).click();await settle();assert.deepEqual(events,['start']);assert.equal(micButton(f).getAttribute('aria-label'),'Stop recording');
 micButton(f).click();await settle();assert.equal(micButton(f).getAttribute('aria-label'),'Transcribing… Click to stop');assert.equal(micButton(f).querySelectorAll('canvas').length,1);
 answer({path:'/api/voice/transcribe'});await settle();assert.equal(f.view.getState().draft,'First words kept.');
});
test('closing the chat while recording releases the microphone and sends nothing',async()=>{
 const f=await fixture(),events=microphone(f);let sent=false;await f.snapshot();
 f.owner.transport.speechService=async()=>({path:'/api/voice/transcribe'});f.owner.transport.transcribe=async()=>{sent=true;return '';};
 micButton(f).click();await settle();f.view.composer.onunload();await settle();
 assert.deepEqual(events,['start','stop','released']);assert.equal(sent,false);assert.equal(f.frames,0);
});
test('a cloud service is asked about once and gets nothing without consent',async()=>{
 const f=await fixture(),events=microphone(f),stored=new Map<string,unknown>();await f.snapshot();let choice='Cancel',asked=0;
 f.app.loadLocalStorage=(key:string)=>stored.get(key)??null;f.app.saveLocalStorage=(key:string,value:unknown)=>{stored.set(key,value);};
 f.setModal(()=>{asked++;return choice;});
 f.owner.transport.speechService=async()=>({path:'/api/voice/cloud/openai/transcribe',cloud:'OpenAI'});
 let sent=0;f.owner.transport.transcribe=async()=>{sent++;return 'Spoken.';};
 micButton(f).click();await settle();assert.equal(events.at(-1),'released');assert.equal(stored.size,0);assert.match(f.notices[0],/^Nothing was sent\. Your recording is kept/);
 micButton(f).click();await settle();assert.equal(asked,2);assert.equal(micButton(f).getAttribute('aria-label'),kept);discardButton(f).click();
 choice='Use OpenAI';micButton(f).click();await settle();assert.equal(sent,0);
 micButton(f).click();await settle();assert.equal(sent,1);assert.equal(f.view.getState().draft,'Spoken.');
 micButton(f).click();await settle();assert.equal(asked,3);
});

test('rapid streaming token bursts coalesce renders, keep composer/summary DOM stable, flush immediately on snapshots/completion, and cancel timers on close',async()=>{
 const f=await fixture();
 const startedAt='2026-11-16T12:00:00Z';
 await f.snapshot({
  messages:[{id:'user',role:'user',text:'Stream test',turnId:'run',streaming:false,createdAt:startedAt}],
  turns:{run:{turnId:'run',state:'running',startedAt}},
  session:{status:'running',activeTurnId:'run'},
 });
 await Promise.resolve();
 const summary=f.contentEl.querySelector('details.t3-chat-work summary')!;
 const timerBefore=summary.querySelector('.send-to-t3-run-timer')!;
 const modelButton=f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Choose model and permissions"]')!;
 let modelEmptyCount=0;
 const origEmpty=(modelButton as any).empty.bind(modelButton);
 (modelButton as any).empty=()=>{modelEmptyCount++;return origEmpty();};

 f.mdRenders.length=0;
 const watch=[...f.watches].reverse().find(item=>item.id==='thread');
 let seq=6;
 // Send 50 rapid streaming token deltas in a burst.
 for(let i=0;i<50;i++){
  watch.callbacks.item({
   kind:'event',
   event:{
    sequence:seq++,
    type:'thread.message-sent',
    payload:{messageId:'live',role:'assistant',turnId:'run',text:`tok${i} `,streaming:true,createdAt:startedAt},
   },
  });
 }
 await Promise.resolve();await Promise.resolve();
 // Leading-edge flush renders first delta immediately; remaining 49 deltas coalesce instead of launching 50 renders.
 assert.ok(f.mdRenders.length<=4,`expected coalesced renders during burst, got ${f.mdRenders.length}`);
 assert.match(f.contentEl.textContent!,/tok0/);
 assert.equal(modelEmptyCount,0,'unchanged model button must not rebuild DOM on streaming deltas');
 assert.strictEqual(summary.querySelector('.send-to-t3-run-timer'),timerBefore,'summary timer node must be preserved');

 // Wait for trailing coalesced flush -> delivers full 50-token text.
 await new Promise(resolve=>setTimeout(resolve,80));
 await Promise.resolve();await Promise.resolve();
 assert.match(f.contentEl.textContent!,/tok49/);
 assert.ok(f.mdRenders.length<=8,`expected trailing coalesced renders, got ${f.mdRenders.length}`);

 // Terminal turn update flushes immediately without waiting for the throttle window.
 watch.callbacks.item({
  kind:'event',
  event:{sequence:seq++,type:'thread.message-sent',payload:{messageId:'live',role:'assistant',turnId:'run',text:'FINAL.',streaming:true,createdAt:startedAt}},
 });
 watch.callbacks.item({
  kind:'event',
  event:{sequence:seq++,type:'thread.message-sent',payload:{messageId:'live',role:'assistant',turnId:'run',text:'',streaming:false,createdAt:startedAt}},
 });
 watch.callbacks.item({
  kind:'event',
  event:{sequence:seq++,type:'thread.run-updated',payload:{id:'run',status:'completed',ordinal:1,completedAt:'2026-11-16T12:00:10Z'}},
 });
 await Promise.resolve();await Promise.resolve();
 assert.match(f.contentEl.querySelector('.t3-chat-answer')?.textContent??'',/FINAL\./);

 // Pending coalesced timer is cancelled cleanly on onClose.
 watch.callbacks.item({
  kind:'event',
  event:{sequence:seq++,type:'thread.message-sent',payload:{messageId:'late',role:'assistant',turnId:'run-2',text:'A',streaming:true,createdAt:startedAt}},
 });
 watch.callbacks.item({
  kind:'event',
  event:{sequence:seq++,type:'thread.message-sent',payload:{messageId:'late',role:'assistant',turnId:'run-2',text:'B',streaming:true,createdAt:startedAt}},
 });
 const atClose=f.mdRenders.length;
 await f.view.onClose();
 await new Promise(resolve=>setTimeout(resolve,80));
 assert.equal(f.mdRenders.length,atClose,'pending trailing render must not fire after onClose');
 assert.ok(!f.mdRenders.includes('AB'),'coalesced delta after leading edge must be cancelled on close');
});

test('ChatTranscript keeps MarkdownRenderer.render single-flight per fragment and renders the latest pending text once settled',async()=>{
 const f=await fixture();
 await f.snapshot({
  messages:[{id:'user',role:'user',text:'Single-flight',turnId:'run',streaming:false}],
  turns:{run:{turnId:'run',state:'running'}},
  session:{status:'running',activeTurnId:'run'},
 });
 await Promise.resolve();await Promise.resolve();
 const gates:Array<{text:string;resolve:()=>void}>=[];
 f.setMarkdownRender((_app:any,text:string,el:any)=>new Promise<void>(resolve=>{
  gates.push({text,resolve:()=>{el.textContent=text;resolve();}});
 }));
 const target=f.view.target;
 const transcript=(f.view as any).transcript;
 for(const text of ['v1','v2','v3','v4']){
  transcript.update({
   messages:[
    {id:'user',role:'user',text:'Single-flight',turnId:'run',streaming:false},
    {id:'live',role:'assistant',text,turnId:'run',streaming:true},
   ],
   activities:[],
   turns:{run:{turnId:'run',state:'running'}},
   session:{status:'running',activeTurnId:'run'},
  },target);
 }
 // Only the first prose render (plus initial activity row) may be in flight; v2/v3/v4 must NOT overlap.
 const proseGates=()=>gates.filter(item=>item.text.startsWith('v'));
 assert.deepEqual(proseGates().map(item=>item.text),['v1'],'overlapping renders for the same fragment must coalesce');
 proseGates()[0].resolve();
 await new Promise(resolve=>setImmediate(resolve));
 // Once v1 settles, only the latest pending value (v4) launches — v2 and v3 are skipped.
 assert.deepEqual(proseGates().map(item=>item.text),['v1','v4']);
 proseGates()[1].resolve();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(f.contentEl.querySelector('.t3-chat-prose')?.textContent??'',/^v4$/);
});

test('sidebar model picker opens immediately with cached catalog, updates on background refresh without clobbering user selection, and survives refresh errors',async()=>{
 const f=await fixture();
 const baseModel={selection:{instanceId:'codex',model:'gpt-5'},label:'GPT-5',provider:'Codex',driver:'codex',options:[],runtimeModes:['full-access'],plan:false,commands:[],skills:[]};
 const extraModel={selection:{instanceId:'codex',model:'gpt-5-pro'},label:'GPT-5 Pro',provider:'Codex',driver:'codex',options:[],runtimeModes:['full-access'],plan:false,commands:[],skills:[]};
 const configured:any[]=[];
 let refreshCalls=0,resolveRefresh:((models:any[])=>void)|undefined,rejectRefresh:((error:Error)=>void)|undefined;
 f.owner.transport.catalog=async(_target:any,_cwd:any,refresh?:boolean)=>{
  if(!refresh)return [baseModel];
  refreshCalls++;
  return new Promise((resolve,reject)=>{resolveRefresh=resolve;rejectRefresh=reject;});
 };
 f.owner.transport.configure=async(_target:any,settings:any)=>{configured.push(settings);};

 await f.snapshot({modelSelection:{instanceId:'codex',model:'gpt-5'},session:{status:'ready',activeTurnId:null}});
 await Promise.resolve();await Promise.resolve();

 const button=f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Choose model and permissions"]')!;
 button.click();
 // Picker must open synchronously (0 ms wait) while refreshModels(true) is still pending!
 const picker=f.window.document.querySelector('.t3-model-picker');
 assert.ok(picker,'warm click must open model picker synchronously from cached catalog');
 assert.equal(refreshCalls,1,'warm open must trigger background refresh');
 assert.match(picker!.textContent!,/GPT-5/);
 assert.doesNotMatch(picker!.textContent!,/GPT-5 Pro/);

 // Background refresh completes while picker stays open: new model appears without clearing search query.
 const search=picker!.querySelector<HTMLInputElement>('[aria-label="Search models"]')!;
 search.value='Pro';search.dispatchEvent(new f.window.Event('input'));
 resolveRefresh!([baseModel,extraModel]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(search.value,'Pro','background refresh must preserve search input');
 assert.match(picker!.textContent!,/GPT-5 Pro/,'open picker must reflect refreshed models');

 // Picking a model commits user selection; a failed later background refresh must not hide catalog or error out.
 picker!.querySelector<HTMLButtonElement>('.t3-model-picker-model')!.click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(configured.at(-1)?.modelSelection?.model,'gpt-5-pro');
 assert.equal(f.window.document.querySelector('.t3-model-picker'),null,'picker closes after explicit model selection');

 // Re-open warm and fail the background refresh: picker remains open and usable with zero error notices.
 button.click();
 const reopened=f.window.document.querySelector('.t3-model-picker');
 assert.ok(reopened,'picker reopens synchronously from cache');
 rejectRefresh!(Error('Transient refresh error'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(reopened!.isConnected,true,'failed background refresh must keep open picker usable');
 assert.equal(f.notices.length,0,'failed warm background refresh must not show disruptive error notice');
 assert.match(button.textContent!,/GPT-5 Pro/,'explicit user selection must remain intact');
 await f.view.onClose();
});
