import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {loadPlugin} from './plugin-fixture';
import {noteCatchUpThreads,catchUpRuns} from '../src/conversations/response-catch-up';
import {findRunImport,runImportReceipt} from '../src/conversations/run-import-receipt';
import {completeResponseBinding,responseBindingRequests,updateResponseBindingData,type ResponseBindingData} from '../src/responses/response-binding-data';
import {contentHash} from '../src/responses/completion';
import {t3Api} from '../src/connection/t3-api';
import {SharedThreadStreams} from '../src/conversations/shared-thread-stream';
import {DeviceResponseManager} from '../src/responses/device-local-responses';
import {settingsSocket} from './rpc-fixture';
import type {ImportRun} from '../src/conversations/run-import';

const source={threadId:'thread',projectId:'project',environmentId:'machine'},path='Catch up.md',vaultId='vault';
const at='2026-11-01T00:00:00Z';
function binding(messageId:string,extra:Record<string,unknown>={}){
 const id=randomUUID();
 return {version:1,clock:1,actor:'test',request:{localOnly:true,id,vaultId,notePath:path,threadId:source.threadId,projectId:source.projectId,threadEnvironmentId:source.environmentId,messageId,createdAt:at,threadTitle:'Saved thread',...extra}} as unknown as ResponseBindingData[string];
}
function data(...entries:ReturnType<typeof binding>[]){return Object.fromEntries(entries.map(entry=>[entry.request.id,entry]));}
function runs(ids=['third','second','first']):ImportRun[]{return ids.map((id,index)=>({messageId:id,turnId:'run-'+id,status:'Completed',turn:{turnId:'run-'+id,messageId:id,state:'completed',ordinal:ids.length-index},prompt:id,createdAt:at}));}

test('only a note’s own response bindings or import receipts expose catch-up, with exact machine/project grouping',()=>{
 assert.deepEqual(noteCatchUpThreads(path,vaultId,{}),[]);
 const own=binding('first'),other=binding('second',{notePath:'Other.md'}),foreign=binding('third',{vaultId:'other'});
 const machine=binding('first',{threadEnvironmentId:'other-machine'}),project=binding('first',{projectId:'other-project'});
 const threads=noteCatchUpThreads(path,vaultId,data(own,own,other,foreign,machine,project));
 assert.equal(threads.length,3);assert.deepEqual(threads[0].messageIds,['first']);assert.equal(threads[0].title,'Saved thread');
 const receipt=runImportReceipt({version:1,bindingId:randomUUID(),...source,messageId:'second',runId:'run-second'});
 const restored=noteCatchUpThreads('Renamed.md',vaultId,{},receipt);
 assert.equal(restored.length,1);assert.deepEqual(catchUpRuns(restored[0],runs()).map(run=>run.messageId),['third']);
 assert.deepEqual(noteCatchUpThreads(path,vaultId,{},'<!-- t3-run-import:broken -->'),[]);
});
test('latest exact source run wins over note order, import time, repeated streams, and continued responses',()=>{
 const old=binding('first'),latest=binding('second'),olderImport=binding('first',{createdAt:'2099-01-01T00:00:00Z'});
 let thread=noteCatchUpThreads(path,vaultId,data(latest,old,olderImport))[0];
 assert.deepEqual(catchUpRuns(thread,runs()).map(run=>run.messageId),['third']);
 thread=noteCatchUpThreads(path,vaultId,data(old))[0];assert.deepEqual(catchUpRuns(thread,runs()).map(run=>run.messageId),['second','third']);
 old.completion={identity:'verified',turnId:'run-second',outputHash:'a'.repeat(64)};
 thread=noteCatchUpThreads(path,vaultId,data(old))[0];assert.deepEqual(catchUpRuns(thread,runs()).map(run=>run.messageId),['third']);
 assert.deepEqual(catchUpRuns(thread,runs(['second','first'])),[]);
 assert.throws(()=>catchUpRuns(thread,runs(['missing'])),/last streamed response is missing/);
 const live=noteCatchUpThreads(path,vaultId,data(binding('first')),'',()=>['run-second'])[0];
 assert.deepEqual(catchUpRuns(live,runs()).map(run=>run.messageId),['third']);
});

const uiBundle=build({stdin:{contents:"export {openResponseCatchUp} from './src/conversations/run-import-ui';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
async function ui(){
 const opened:any[]=[],buttons:any[]=[],toggles:any[]=[],calls:any[]=[],notices:string[]=[];
 class Element{setText(){}empty(){}createEl(){}}
 class Modal{contentEl=new Element();titleEl=new Element();closed=false;open(){opened.push(this);(this as any).onOpen();}close(){this.closed=true;(this as any).onClose();}}
 class Control{text='';disabled=false;value=false;handler:Function=()=>{};setButtonText(text:string){this.text=text;return this;}setCta(){return this;}setDisabled(value:boolean){this.disabled=value;return this;}setValue(value:boolean){this.value=value;return this;}onChange(handler:Function){this.handler=handler;return this;}onClick(handler:Function){this.handler=handler;return this;}}
 class Setting{setName(){return this;}setDesc(){return this;}addButton(setup:Function){const button=new Control();buttons.push(button);setup(button);return this;}addToggle(setup:Function){const toggle=new Control();toggles.push(toggle);setup(toggle);return this;}}
 const module={exports:{} as any},realRequire=createRequire(import.meta.url);
 runInNewContext((await uiBundle).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{Modal,FuzzySuggestModal:Modal,Setting,Notice:class{constructor(text:string){notices.push(text);}}}:realRequire(id)});
 const threads=noteCatchUpThreads(path,vaultId,data(binding('first'),binding('first',{threadId:'second-thread'})));
 return {opened,buttons,toggles,calls,notices,threads,open:(selected=threads,execute=async(items:any[])=>{calls.push(items);})=>module.exports.openResponseCatchUp({},path,selected,execute)};
}
test('one thread catches up immediately; multiple threads can select, deselect, cancel, and submit only once',async()=>{
 const single=await ui();single.open([single.threads[0]]);assert.equal(single.opened.length,0);assert.equal(single.calls.length,1);
 const h=await ui();h.open();assert.equal(h.opened.length,1);assert.equal(h.calls.length,0);assert.ok(h.toggles.every(toggle=>toggle.value));
 const submit=h.buttons.find(button=>button.text==='Catch up on responses');
 h.toggles[0].handler(false);h.toggles[1].handler(false);assert.equal(submit.disabled,true);submit.handler();assert.equal(h.calls.length,0);
 h.toggles[1].handler(true);assert.equal(submit.disabled,false);submit.handler();submit.handler();assert.equal(h.calls.length,1);assert.equal(h.opened[0].closed,true);assert.deepEqual(h.calls[0].map((thread:any)=>thread.threadId),['second-thread']);
 const cancel=await ui();cancel.open();cancel.buttons.find(button=>button.text==='Cancel').handler();assert.equal(cancel.calls.length,0);
 const empty=await ui();empty.open([]);assert.equal(empty.opened.length,0);assert.equal(empty.calls.length,0);
});
test('one-click connection errors remain visible',async()=>{
 const h=await ui();h.open([h.threads[0]],async()=>{throw Error('Machine offline');});await new Promise(resolve=>setImmediate(resolve));assert.match(h.notices[0],/Machine offline/);
});

async function pluginFixture(){
 class Base{}
 const notices:string[]=[],module=await loadPlugin({Plugin:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Platform:{isMobile:true},Notice:class{constructor(text:string){notices.push(text);}}});
 const plugin=new module.exports.default(),file={path};
 plugin.settings={vaultId,responseBindings:data(binding('first'))};plugin.deviceInline={localResponse:()=>undefined};
 plugin.app={workspace:{getLeavesOfType:()=>[]},vault:{getFileByPath:()=>file,read:async()=>'User text with edits.'}};
 plugin.recoveryProject=async()=>({id:source.projectId});
 const attached:string[]=[];
 const catalog=runs(),projection={thread:{id:source.threadId,projectId:source.projectId,title:'Canonical'},runs:catalog.slice().reverse().map(run=>({id:run.turnId,ordinal:run.turn!.ordinal,userMessageId:run.messageId,status:'completed',requestedAt:at})),messages:catalog.slice().reverse().map(run=>({id:run.messageId,role:'user',runId:run.turnId,text:run.prompt,streaming:false,createdAt:at})),turnItems:[]};
 plugin.inlineThreadAccess=async()=>({origin:'https://synthetic.invalid',api:async()=>({snapshotSequence:1,hasMoreHistory:false,projection})});
 plugin.attachImportRun=async(notePath:string,_project:any,_threadId:string,messageId:string,follow:boolean,insertion:any,index:any)=>{
  assert.equal(notePath,path);assert.equal(follow,false);assert.equal(insertion,undefined);assert.equal(index.length,3);assert.equal(plugin.busy,true);
  attached.push(messageId);const entry=binding(messageId);plugin.settings.responseBindings[entry.request.id]=entry;
  return {duplicate:false,following:false,saveState:'saved'};
 };
 return {plugin,notices,attached,catchUp:()=>plugin.catchUpResponses(file,plugin.noteCatchUpThreads(path))};
}
test('catch-up reads each thread once, imports chronologically without sending/following, and repeated catch-up is a no-op',async()=>{
 const h=await pluginFixture();await h.catchUp();assert.deepEqual(h.attached,['second','third']);assert.equal(h.plugin.busy,false);assert.match(h.notices.at(-1)!,/2 responses imported and saved/);
 await h.catchUp();assert.deepEqual(h.attached,['second','third']);assert.match(h.notices.at(-1)!,/up to date/);
});
test('catch-up stops on a pending save and reports it without importing later runs',async()=>{
 const h=await pluginFixture();h.plugin.attachImportRun=async(...args:any[])=>{h.attached.push(args[3]);return {saveState:'pending',pendingReason:'note-changed'};};
 await h.catchUp();assert.deepEqual(h.attached,['second']);assert.equal(h.plugin.busy,false);assert.match(h.notices.at(-1)!,/waiting to save/);assert.match(h.notices.at(-1)!,/destination changed/);
});
test('an unavailable selected machine does not stop another selected thread',async()=>{
 const h=await pluginFixture(),entry=binding('first',{threadEnvironmentId:'offline',threadTitle:'Offline thread'});h.plugin.settings.responseBindings[entry.request.id]=entry;
 h.plugin.recoveryProject=async(_id:string,environmentId:string)=>{if(environmentId==='offline')throw Error('Machine offline');return {id:source.projectId};};
 await h.catchUp();assert.deepEqual(h.attached,['second','third']);assert.match(h.notices.at(-1)!,/2 responses imported and saved/);assert.match(h.notices.at(-1)!,/Offline thread: (?:Error: )?Machine offline/);
});
test('concurrent catch-up is refused while one read is active',async()=>{
 const h=await pluginFixture();let resume!:()=>void;h.plugin.recoveryProject=()=>new Promise(resolve=>{resume=()=>resolve({id:source.projectId});});
 const first=h.catchUp();for(let n=0;n<5&&!resume;n++)await new Promise(resolve=>setImmediate(resolve));
 await assert.rejects(h.catchUp(),/another request/);resume();await first;assert.equal(h.plugin.busy,false);
});
test('a subscription that attaches during the catalog read is not imported twice',async()=>{
 const h=await pluginFixture(),read=h.plugin.inlineThreadAccess;
 h.plugin.inlineThreadAccess=async()=>{const access=await read(),api=access.api;access.api=async(route:string)=>{const result=await api(route),entry=binding('second');h.plugin.settings.responseBindings[entry.request.id]=entry;return result;};return access;};
 await h.catchUp();assert.deepEqual(h.attached,['third']);
});
test('catch-up keeps a completed tool-only run as the last streamed boundary without falling back',async()=>{
 const h=await pluginFixture();
 const all=runs(['fourth','third','second','first']);
 const projection={
  thread:{id:source.threadId,projectId:source.projectId,title:'Canonical'},
  runs:all.slice().reverse().map(run=>({id:run.turnId,ordinal:run.turn!.ordinal,userMessageId:run.messageId,status:'completed',requestedAt:at,completedAt:at})),
  messages:all.slice().reverse().flatMap(run=>[
   {id:run.messageId,role:'user',runId:run.turnId,text:run.prompt,streaming:false,createdAt:at},
   ...(run.messageId==='third'?[]:[{id:'answer-'+run.messageId,role:'assistant',runId:run.turnId,text:'Answer '+run.prompt,streaming:false,createdAt:at}]),
  ]),
  turnItems:all.slice().reverse().map(run=>run.messageId==='third'
   ? {id:'tool-'+run.messageId,threadId:source.threadId,runId:run.turnId,type:'tool',status:'completed',title:'Read file',ordinal:run.turn!.ordinal!,updatedAt:at}
   : {id:'item-'+run.messageId,threadId:source.threadId,runId:run.turnId,messageId:'answer-'+run.messageId,type:'assistant_message',text:'Answer '+run.prompt,streaming:false,status:'completed',ordinal:run.turn!.ordinal!,updatedAt:at}),
 };
 h.plugin.inlineThreadAccess=async()=>({origin:'https://synthetic.invalid',api:async()=>({snapshotSequence:1,hasMoreHistory:false,projection})});
 h.plugin.attachImportRun=async(_notePath:string,_project:any,_threadId:string,messageId:string,_follow:boolean,_insertion:any,index:any)=>{
  assert.equal(index.length,4);
  h.attached.push(messageId);const entry=binding(messageId);h.plugin.settings.responseBindings[entry.request.id]=entry;
  return {duplicate:false,following:false,saveState:'saved'};
 };
 // Bound only to the completed tool-only run: must not fail with missing boundary.
 h.plugin.settings.responseBindings=data(binding('third'));
 await h.catchUp();assert.deepEqual(h.attached,['fourth']);assert.match(h.notices.at(-1)!,/1 response imported and saved/);
 // Bound to both an earlier answered run and the completed tool-only run: must not fall back to the earlier run.
 h.attached.length=0;h.plugin.settings.responseBindings=data(binding('first'),binding('third'));
 await h.catchUp();assert.deepEqual(h.attached,['fourth']);
});

test('multi-run catch-up across multi-page history performs one full-history pass and verifies every run',async()=>{
 class Base{}
 const notices:string[]=[];
 const module=await loadPlugin({Plugin:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Platform:{isMobile:true},Notice:class{constructor(text:string){notices.push(text);}}},{URLSearchParams,setTimeout,clearTimeout});
 const plugin=new module.exports.default(),file={path};
 let document='# Catch-up note\n\nInitial saved reply.\n';
 plugin.app={
  loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},
  workspace:{getLeavesOfType:()=>[]},
  vault:{
   getFileByPath:(p:string)=>p===path?file:undefined,
   read:async()=>document,
   process:async(_f:any,change:(value:string)=>string)=>{document=change(document);return document;},
   adapter:{exists:async(p:string)=>p===path},
  },
 };
 const totalRuns=13,pageCount=3;
 const atMin=(n:number)=>new Date(Date.UTC(2026,10,1,0,n)).toISOString();
 const allRuns=Array.from({length:totalRuns},(_,i)=>({
  n:i+1,runId:`run-${i+1}`,messageId:`prompt-${i+1}`,answerId:`answer-${i+1}`,itemId:`item-${i+1}`,
  prompt:`Prompt ${i+1}`,answer:`Caught-up answer ${i+1}.`,requestedAt:atMin(i*2),completedAt:atMin(i*2+1),
 }));
 const byItemId=new Map(allRuns.map(r=>[r.itemId,r]));
 const itemsFor=(r:(typeof allRuns)[number])=>[
  {sourceThreadId:source.threadId,item:{id:`u-${r.n}`,type:'user_message',messageId:r.messageId,runId:r.runId,text:r.prompt,streaming:false,status:'completed',ordinal:r.n*2-1,startedAt:r.requestedAt,updatedAt:r.requestedAt}},
  {sourceThreadId:source.threadId,item:{id:r.itemId,type:'assistant_message',messageId:r.answerId,runId:r.runId,text:r.answer,streaming:false,status:'completed',ordinal:r.n*2,startedAt:r.completedAt,updatedAt:r.completedAt}},
 ];
 const recent=allRuns.slice(-4),older=allRuns.slice(0,-4);
 const pages:Array<ReturnType<typeof itemsFor>>=[];
 let end=older.length;
 for(let p=0;p<pageCount;p++){const sz=Math.ceil(end/(pageCount-p)),st=end-sz;pages.push(older.slice(st,end).flatMap(itemsFor));end=st;}
 let fullBounded=0,fullHistory=0,rpcCalls=0;
 const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
  assert.equal(tag,'orchestration.getTurnItem');rpcCalls++;
  const target=byItemId.get(payload.itemId)!;
  return {item:{id:target.itemId,threadId:source.threadId,runId:target.runId,messageId:target.answerId,type:'assistant_message',text:target.answer,streaming:false,status:'completed',updatedAt:target.completedAt}};
 });
 const api=t3Api(async route=>{
  if(route==='/api/auth/websocket-ticket')return {ticket:'ticket'};
  if(route.includes('/bounded?')){
   if(!route.includes('deferWork=1'))fullBounded++;
   return {snapshotSequence:50,hasMoreHistory:true,historyCursor:'cp-0',turnItemsOmitLocalVisible:true,projection:{thread:{id:source.threadId,projectId:source.projectId,title:'Catch-up thread'},runs:recent.map(r=>({id:r.runId,ordinal:r.n,userMessageId:r.messageId,status:'completed',requestedAt:r.requestedAt,completedAt:r.completedAt})),messages:recent.flatMap(r=>[{id:r.messageId,role:'user',runId:r.runId,text:r.prompt,streaming:false,createdAt:r.requestedAt},{id:r.answerId,role:'assistant',runId:r.runId,text:r.answer,streaming:false,createdAt:r.completedAt}]),turnItems:[],visibleTurnItems:recent.flatMap(itemsFor).map(row=>({...row,visibility:'local'})),runtimeRequests:[]}};
  }
  const idx=Number(/cursor=cp-(\d+)/.exec(route)![1]);
  if(!route.includes('deferWork=1'))fullHistory++;
  return {snapshotSequence:50,hasMoreHistory:idx+1<pages.length,nextCursor:idx+1<pages.length?`cp-${idx+1}`:null,items:pages[idx]};
 },'https://synthetic.invalid',url=>new Socket(url) as unknown as WebSocket);
 const access={origin:'https://synthetic.invalid',api};
 plugin.settings={vaultId,inlineStreaming:{enabled:true},responseBindings:data(binding('prompt-1')),noteThreads:[]};
 plugin.save=async()=>{};
 plugin.connection=()=>({environmentId:source.environmentId});
 plugin.recoveryProject=async()=>({id:source.projectId});
 plugin.localResponseTarget=async()=>({environmentId:source.environmentId,workspaceRoot:'/synthetic',directory:'.obsidian/inline'});
 plugin.inlineThreadAccess=async()=>access;
 const threadSources=new SharedThreadStreams(()=>({stop(){}}));
 const deviceInline=new DeviceResponseManager(vaultId,{
  threadSources,
  localBindings:()=>responseBindingRequests(plugin.settings.responseBindings),
  saveLocalBinding:async req=>{plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,req,'synthetic');},
  retainLocalCompletion:async(req,saved,upd,body)=>{if(saved&&upd?.turnId)plugin.settings.responseBindings=completeResponseBinding(plugin.settings.responseBindings,req,upd.turnId,contentHash(body??upd.body),'synthetic');},
  loadLocalFinal:async()=>undefined,loadLocalCompletion:async()=>undefined,
  openedNotes:()=>[{path,document}],isOpen:p=>p===path,readNote:async p=>p===path?document:undefined,
  updateNote:async(p,change)=>{if(p!==path)return;document=change(document);return document;},
  access:async()=>access,
  localFinalNotes:{read:async p=>p===path?document:undefined,missing:async p=>p!==path,compareAndSet:async(p,b,a,g)=>{if(p!==path||document!==b||g?.()===false)return false;document=a;return true;}},
 });
 plugin.deviceInline=deviceInline;
 try{
  await plugin.catchUpResponses(file,plugin.noteCatchUpThreads(path,document));
  assert.equal(fullBounded,1,'catch-up must perform exactly 1 full-history bounded fetch for all 12 new runs');
  assert.equal(fullHistory,pageCount,'catch-up must walk full history pages once for all 12 new runs');
  assert.equal(rpcCalls,totalRuns-1,'each of the 12 new runs must still run authoritative turn-item verification');
  assert.doesNotMatch(document,/:::send-to-t3-response/);
  let prev=-1;
  for(const r of allRuns.slice(1)){
   const offset=document.indexOf(r.answer);
   assert.ok(offset>prev,`run ${r.n} must appear in chronological order`);
   prev=offset;
   assert.ok(findRunImport(document,source,r.messageId));
  }
  assert.match(notices.at(-1)!,/12 responses imported and saved/);
 }finally{
  deviceInline.dispose();threadSources.dispose();api.disposeUnaryRpc?.();
 }
});
