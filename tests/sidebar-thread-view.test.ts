import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {EditorState,StateField} from '@codemirror/state';
import {showTooltip} from '@codemirror/view';
import * as threadStream from '../src/conversations/thread-stream';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
const editorInfoField=StateField.define({create:()=>({file:{path:'Synthetic.md',extension:'md'}}),update:info=>info});
const compiled=build({entryPoints:['src/conversations/sidebar-thread-view.ts'],bundle:true,platform:'browser',format:'cjs',write:false,external:['./thread-stream']});
async function fixture(kind='thread',parentRunning=false){
 const {document,window}=parseHTML('<html><body></body></html>');
 const proto=window.HTMLElement.prototype as any;
 proto.setCssProps=function(values:Record<string,string>){for(const [name,value] of Object.entries(values))this.style.setProperty(name,value);};
 proto.createEl=function(tag:string,options:any={}){const el=document.createElement(tag);el.textContent=options.text??'';el.className=options.cls??'';for(const [key,value] of Object.entries(options.attr??{}))el.setAttribute(key,String(value));this.appendChild(el);return el;};
 proto.createDiv=function(options:any){return this.createEl('div',options);};proto.createSpan=function(options:any){return this.createEl('span',options);};proto.empty=function(){this.replaceChildren();};proto.addClass=function(value:string){this.classList.add(value);};proto.setText=function(value:string){this.textContent=value;};proto.toggleClass=function(value:string,on:boolean){this.classList.toggle(value,on);};
 class Component{load(){}unload(){}addChild(){}removeChild(){}register(){}registerDomEvent(){}}
 class ItemView extends Component{app:any;contentEl:any;constructor(leaf:any){super();this.app=app;this.contentEl=leaf.contentEl;}async setState(){}}
 const choices:any[]=[];class FuzzySuggestModal{setPlaceholder(){}open(){choices.push(this);}}
 let saves=0;
 const app:any={workspace:{requestSaveLayout(){saves++;},getActiveViewOfType(){},getLeavesOfType(){return [];}}},module={exports:{} as any},notices:string[]=[],watches:any[]=[],sent:any[]=[],opened:any[]=[];
 class FileReader {result='data:image/png;base64,YWJj';onload?:()=>void;onloadend?:()=>void;readAsDataURL(){this.onload?.();this.onloadend?.();}abort(){}}
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./thread-stream'?threadStream:({ItemView,Component,FuzzySuggestModal,editorInfoField,getLanguage:()=> 'zh',Modal:class{},Setting:class{},setIcon:()=>{},Notice:class{constructor(text:string){notices.push(text);}},MarkdownRenderer:{render:async(_app:any,text:string,el:any)=>{if(text.startsWith('<'))el.innerHTML=text;else el.textContent=text;}}}),console,setTimeout,clearTimeout,performance,URL,URLSearchParams,AbortController,document,FileReader,TextEncoder});
 const contentEl=document.createElement('div');document.body.appendChild(contentEl);
 let serial=0,fail=false;
 const owner:any={host:{uuid:()=>`id-${++serial}`,projects:()=>[]},watch:(_id:any,_access:any,callbacks:any)=>{const entry={id:_id,callbacks,stopped:false};watches.push(entry);if(_id==='parent')queueMicrotask(()=>callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:0,thread:{id:'parent',projectId:'project',title:'Source conversation',messages:[],activities:[],session:{status:parentRunning?'running':'ready',activeTurnId:parentRunning?'parent-run':null}}}}));return {stop:()=>{entry.stopped=true;}};},transport:{snapshot:async(target:any)=>({thread:{id:target.threadId,projectId:'project',title:'Parent',messages:[],activities:[],...(parentRunning?{session:{status:'running',activeTurnId:'parent-run'}}:{})}}),send:async(...args:any[])=>{sent.push(args);if(fail)throw Error('Unconfirmed');}},report:(error:Error)=>notices.push(error.message)};
 owner.open=(target:any)=>opened.push(target);
 const view=new module.exports.SidebarThreadView({contentEl},owner,kind);await view.onOpen();
 const target={kind,threadId:'thread',projectId:'project',environmentId:'env',title:'Synthetic',...(kind==='thread'?{}:{parent:{threadId:'parent',projectId:'project',environmentId:'env'}})};
 await view.setState({target},{});
 const snapshot=async(extra:any={})=>{[...watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:5,thread:{id:'thread',projectId:'project',messages:[{id:'user',role:'user',text:'Question',turnId:'run',streaming:false},{id:'reply',role:'assistant',text:'Answer',turnId:'run',streaming:true}],activities:[],...extra}}});await Promise.resolve();await Promise.resolve();};
 return {exports:module.exports,app,window,view,contentEl,watches,snapshot,sent,notices,opened,choices,saves:()=>saves,owner,setFail:(value:boolean)=>{fail=value;},input:(text:string)=>{const field=contentEl.querySelector('textarea')!;field.value=text;field.dispatchEvent(new window.Event('input'));}};
}
test('native pages share transcript, preserve composer during updates, reject stale/wrong-source data and stop on close',async()=>{
 const f=await fixture();await f.snapshot();f.input('Retained draft');const field=f.contentEl.querySelector('textarea');assert.match(f.contentEl.textContent!,/Question.*Answer/s);
 await f.snapshot({messages:[{id:'reply',role:'assistant',text:'Updated',turnId:'run',streaming:true}]});assert.equal(f.contentEl.querySelector('textarea'),field);assert.equal(field!.value,'Retained draft');
 [...f.watches].reverse().find(watch=>watch.id==='thread').callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:4,thread:{id:'thread',projectId:'project',messages:[],activities:[]}}});assert.match(f.contentEl.textContent!,/Updated/);
 await f.view.onClose();assert.equal(f.watches.at(-1).stopped,true);await f.snapshot({title:'Late'});assert.doesNotMatch(f.contentEl.textContent!,/Late/);
});
test('failed send retains draft and exact command IDs; successful retry clears it',async()=>{
 const f=await fixture();await f.snapshot();f.input('Retry me');f.setFail(true);await f.view.send();assert.equal(f.view.getState().draft,'Retry me');assert.match(f.notices[0],/Unconfirmed/);f.setFail(false);await f.view.send();assert.deepEqual(f.sent[0],f.sent[1]);assert.equal(f.view.getState().draft,'');
});
test('subagent page has no composer; native child links appear only for available local threads',async()=>{
 const f=await fixture('subagent');await f.snapshot({subagents:{one:{id:'one',runId:'run',title:'Visible child',status:'running',childThreadId:'child'},two:{id:'two',runId:'run',title:'No child',status:'running'}}});
 assert.equal(f.contentEl.querySelector('textarea'),null);assert.match(f.contentEl.textContent!,/Visible child/);assert.match(f.contentEl.textContent!,/No child/);assert.equal(f.contentEl.querySelectorAll('a.send-to-t3-subagent').length,1);await f.view.send();assert.equal(f.sent.length,0);
});
test('wrong project snapshot disables sending and never renders its messages',async()=>{
 const f=await fixture();await f.snapshot({projectId:'other'});f.input('Do not send');assert.doesNotMatch(f.contentEl.textContent!,/Question/);assert.equal(f.contentEl.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled,true);await f.view.send();assert.equal(f.sent.length,0);
});
test('a missing side chat stops reconnecting and can open the original chat',async()=>{
 const f=await fixture('side-chat');
 const child=f.watches.find(watch=>watch.id==='thread');
 const parent=f.watches.find(watch=>watch.id==='parent');
 const status=f.contentEl.querySelector('.t3-chat-status')!;
 child.callbacks.reconnecting(new threadStream.PendingThreadError('thread'));
 assert.equal(child.stopped,true);
 assert.equal(parent.stopped,false);
 assert.match(status.textContent!,/side chat is no longer available/i);
 await f.snapshot({title:'Late response'});
 child.callbacks.reconnecting(Error('Late error'));
 child.callbacks.failure(Error('Late failure'));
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
 f.owner.host.projects=()=>[project];f.owner.transport.defaults=async()=>({modelSelection:{instanceId:'codex',model:'model'}});f.owner.host.catalog=async()=>[];
 await f.view.setState(draftState.state,{});
 assert.equal(f.view.getState().draft,'@'+path+' ');
 assert.equal(f.view.composer.options().context.records[0].kind,'mention');assert.equal(f.view.composer.options().context.records[0].path,path);
 const source=f.contentEl.querySelector('.t3-chat-source-note')!;
 assert.equal(source.textContent,'Source note · '+path);assert.equal(source.getAttribute('title'),path);assert.equal(source.getAttribute('aria-label'),'Source note · '+path);
 f.input('Start without the note');assert.equal(f.view.composer.options().context,undefined);
});
test('New chat from the sidebar uses the active note even while the sidebar has focus',async()=>{
 const f=await fixture(),path='11 个人思考/当前笔记.md',project={key:'linked-project',label:'Obsidian',projectId:'project',environmentId:'env',workspaceRoot:'/vault'};
 let draftState:any;f.app.workspace.getActiveFile=()=>({path,extension:'md'});f.app.workspace.getActiveViewOfType=()=>undefined;f.app.workspace.getRightLeaf=(split:boolean)=>{assert.equal(split,false);return {setViewState:async(state:any)=>{draftState=state;}};};f.app.workspace.revealLeaf=async()=>{};
 const host:any={projects:()=>[project],ready:()=>true,uuid:()=> 'note-reference-id',noteProject:(notePath:string)=>{assert.equal(notePath,path);return project;}};
 const owner=new f.exports.SidebarThreads(f.app,{},host);(f.view as any).owner=owner;
 f.contentEl.querySelector<HTMLButtonElement>('[aria-label="New chat"]')!.click();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(draftState.state.target,undefined);assert.equal(draftState.state.notePath,path);assert.equal(draftState.state.project.key,project.key);
});
test('selecting note text adds only that excerpt to the visible sidebar draft',async()=>{
 const f=await fixture(),project={key:'project',label:'Project',projectId:'project',environmentId:'env'};
 f.owner.host.projects=()=>[project];
 await f.view.setState({project,draft:'My question',settings:{modelSelection:{instanceId:'codex',model:'model'}}},{});
 const other=await fixture();other.input('Other draft');
 const rightSplit={},leaf={view:f.view,getRoot:()=>rightSplit},hiddenLeaf={view:other.view,getRoot:()=>rightSplit};
 f.contentEl.getClientRects=()=>[{}] as unknown as DOMRectList;other.contentEl.getClientRects=()=>[] as unknown as DOMRectList;
 const revealed:unknown[]=[];
 Object.assign(f.app.workspace,{rightSplit,getLeavesOfType:(type:string)=>type==='t3-thread'?[hiddenLeaf,leaf]:[],revealLeaf:async(value:unknown)=>{revealed.push(value);}});
 const input=f.contentEl.querySelector('textarea')!;
 input.setRangeText=(text:string,start:number=0,end:number=input.value.length)=>{input.value=input.value.slice(0,start)+text+input.value.slice(end);};
 let extension:unknown;
 const plugin={registerView(){},addCommand(){},registerEditorExtension(value:unknown){extension=value;}};
 new f.exports.SidebarThreads(f.app,plugin,f.owner.host).install();
 const excerpt='First line\n\nLast line',prefix='Outside the selection\n';
 const contentDOM=f.window.document.createElement('div');
 const state=EditorState.create({doc:prefix+excerpt,extensions:[editorInfoField,extension as ReturnType<typeof showTooltip.compute>]});
 assert.equal(state.facet(showTooltip).filter(Boolean).length,0);
 const selected=state.update({selection:{anchor:prefix.length+excerpt.length,head:prefix.length}}).state;
 const tooltip=selected.facet(showTooltip).find(Boolean)!;
 const {dom}=tooltip.create({state:selected,dom:f.contentEl,contentDOM,root:{activeElement:contentDOM}} as any);
 assert.equal(dom.hidden,false);
 const quote=dom.querySelector('button')!;
 assert.equal(quote.textContent,'引用');quote.click();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual(revealed,[leaf]);
 assert.deepEqual(f.notices,[]);
 assert.equal(input.value,f.view.getState().draft);
 assert.equal(f.view.getState().draft,'My question\n\n来源：[[Synthetic.md]]（第 2 行）\n\n> First line\n>\n> Last line\n\n');
 assert.equal(other.view.getState().draft,'Other draft');
 assert.equal(f.sent.length,0);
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
  ['side-chat',new threadStream.PendingThreadError('other-thread')],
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
test('native sidebar fixture bundles the product views without runtime Node imports',async()=>{
 const result=await build({entryPoints:['tests/native/sidebar-threads-lab.ts'],bundle:true,platform:'browser',format:'cjs',write:false,external:['node:*'],define:{SIDEBAR_LAB_REPORT:'"synthetic-report.json"'}});assert.ok(result.outputFiles[0].text.includes('t3-side-chat'));
});

test('all sidebar modes and a new-thread draft use tabs in the existing sidebar group',async()=>{
 const f=await fixture(),created:any[]=[],revealed:any[]=[],splits:boolean[]=[];
 f.app.workspace.getRightLeaf=(split:boolean)=>{splits.push(split);const leaf={async setViewState(state:any){created.push(state);}};return leaf;};
 f.app.workspace.revealLeaf=async(leaf:any)=>{revealed.push(leaf);};
 const owner=new f.exports.SidebarThreads(f.app,{},{});
 const parent={threadId:'parent',projectId:'project',environmentId:'env'};
 for(const kind of ['thread','side-chat','subagent'])await owner.open({...parent,threadId:kind,title:kind,kind,...(kind==='thread'?{}:{parent})});
 await owner.openDraft({key:'project',label:'Project',projectId:'project',environmentId:'env'});
 assert.deepEqual(splits,[false,false,false,false]);assert.equal(revealed.length,4);
 assert.deepEqual(created.map(state=>state.type),['t3-thread','t3-side-chat','t3-subagent','t3-thread']);
 assert.equal(created[3].state.project.key,'project');
});
test('opening an existing exact thread selects its tab without creating another sidebar leaf',async()=>{
 const f=await fixture(),leaf={view:f.view},revealed:any[]=[];
 f.app.workspace.getLeavesOfType=()=>[leaf];f.app.workspace.getRightLeaf=()=>assert.fail('must reuse existing tab');f.app.workspace.revealLeaf=async(value:any)=>{revealed.push(value);};
 const owner=new f.exports.SidebarThreads(f.app,{},{});await owner.open(f.view.target);assert.deepEqual(revealed,[leaf]);
});

test('sidebar uses input bubbles, chronological work and bottom activity instead of role headings and top status',async()=>{
 const f=await fixture();await f.snapshot({session:{status:'running',activeTurnId:'run'},turns:{run:{turnId:'run',state:'running',startedAt:'2026-11-16T12:00:00Z'}}});
 assert.equal(f.contentEl.querySelector('.t3-sidebar-message-role'),null);assert.equal(f.contentEl.querySelector<HTMLElement>('.t3-chat-status')!.hidden,true);
 const turn=f.contentEl.querySelector('.t3-chat-turn')!;assert.equal(turn.firstElementChild!.classList.contains('t3-chat-input'),true);assert.ok(turn.querySelector('details.t3-chat-work'));assert.ok(turn.querySelector('.t3-chat-work-content .send-to-t3-response-activity'));
 const field=f.contentEl.querySelector('textarea')!;f.input('Keep this draft');const work=turn.querySelector('details')!;(work as any).open=false;await f.snapshot({session:{status:'running',activeTurnId:'run'},turns:{run:{turnId:'run',state:'running'}}});assert.equal((work as any).open,false);assert.equal(field.value,'Keep this draft');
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
 const saved=f.view.getState();assert.equal(saved.attachments.length,1);assert.equal(saved.pending,undefined);await f.view.onClose();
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
 const f=await fixture();f.owner.host.catalog=async()=>[{selection:{instanceId:'codex',model:'gpt-6.1-sol'},label:'6.1 Sol',provider:'Codex',options:[{id:'reasoningEffort',role:'reasoning',label:'Reasoning',type:'select',options:[{id:'xhigh',label:'Extra High'}]}],runtimeModes:[],plan:false,commands:[],skills:[]}];
 await f.snapshot({modelSelection:{instanceId:'codex',model:'gpt-6.1-sol',options:[{id:'reasoningEffort',value:'xhigh'}]}});await Promise.resolve();
 assert.match(f.contentEl.querySelector('[aria-label="Choose model and permissions"]')!.textContent!,/6\.1 Sol Extra High/);
});
test('model button follows the selected provider driver, including renamed instances',async()=>{
 const f=await fixture();let driver='codex';
 f.owner.host.catalog=async()=>[{selection:{instanceId:'custom-provider',model:'model'},label:'Current model',provider:'Example Agent',driver,options:[],runtimeModes:[],plan:false,commands:[],skills:[]}];
 await f.snapshot({modelSelection:{instanceId:'custom-provider',model:'model'}});await f.view.composer.refreshModels();
 const button=f.contentEl.querySelector('[aria-label="Choose model and permissions"]')!;
 assert.equal(button.querySelector('[data-provider-icon]')!.getAttribute('data-provider-icon'),'codex');assert.ok(button.querySelector('svg path'));
 const first=button.querySelector('path')!.getAttribute('d');
 driver='claudeAgent';await f.view.composer.refreshModels();assert.notEqual(button.querySelector('path')!.getAttribute('d'),first);assert.match(button.textContent!,/Current model/);
 driver='custom-agent';await f.view.composer.refreshModels();assert.equal(button.querySelector('svg'),null);assert.equal(button.querySelector('[data-provider-icon]')!.textContent,'EA');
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
 await f.view.onClose();assert.ok(f.watches.every(watch=>watch.stopped));update(4,{title:'Late'});assert.doesNotMatch(f.contentEl.textContent!,/Late/);
});

test('sidebar attachment reads save the layout and survive a pre-send workspace restore',async()=>{
 const f=await fixture();await f.snapshot();f.input('Draft with image');const before=f.saves();
 await f.view.composer.addFiles([{name:'synthetic.png',type:'image/png',size:9}]);assert.ok(f.saves()>before);
 const saved=JSON.parse(JSON.stringify(f.view.getState()));assert.equal(saved.attachments.length,1);assert.equal(saved.pending,undefined);
 await f.view.setState(saved,{});assert.ok(f.contentEl.querySelector('img.t3-composer-thumbnail'));assert.equal(f.view.getState().draft,'Draft with image');
 await f.snapshot();await f.view.send();assert.deepEqual(JSON.parse(JSON.stringify(f.sent[0][4].attachments)),saved.attachments);assert.equal(f.view.getState().attachments.length,0);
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
 const result=f.contentEl.querySelector('.t3-chat-result')!,work=f.contentEl.querySelector('details') as any;
 assert.ok(result);assert.equal(result.closest('details'),null);assert.match(result.textContent!,/t3-html/);assert.equal(work.open,false);
 assert.ok(result.nextElementSibling?.classList.contains('t3-chat-answer'));
 await f.snapshot({activities,messages:[{id:'reply',role:'assistant',text:'Updated answer',turnId:'run',streaming:false}],turns:{run:{turnId:'run',state:'completed'}}});
 assert.equal(f.contentEl.querySelector('.t3-chat-result'),result);assert.match(result.nextElementSibling!.textContent!,/Updated answer/);
});
