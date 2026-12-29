import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {createRequire} from 'node:module';
import {webcrypto,randomUUID} from 'node:crypto';
import {captureCursorInsertion} from '../src/notes/cursor-insertion';
import {responseAnchor} from '../src/responses/native-response-projection';
import {applyThreadItem,initialRegion,regionBody} from '../src/conversations/inline-thread';
import {installPaletteChat} from '../src/conversations/palette-chat';
import {loadSmartSend} from '../src/notes/smart-send';
import {sendDirect} from '../src/connection/direct';
import {resolveJobOptions} from '../src/conversations/job-options';

const require=createRequire(import.meta.url),jobOptions=resolveJobOptions({enabled:true});
const paletteKey='send-to-t3-code-palette-draft-v1';
const compiled=build({stdin:{contents:"export {default} from './src/app/main'; export {RequestDeliveryError} from './src/app/bridge'; export {nativeResponses} from './src/responses/native-response-manager'; export {InlineChatManager} from './src/conversations/inline-chat'; export {nextReplyOffset,rememberReply} from './src/conversations/several-threads';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
async function fixture(document='First paragraph.\n\nLater paragraph.'){
  class Base{}
  class Plugin extends Base{async loadData(){return null;}}
  const notices:string[]=[];
  class Notice{constructor(text:string){notices.push(text);}}
  const api={Plugin,MarkdownView:Base,Modal:class extends Base{modalEl={classList:{remove:()=>{}}};constructor(public app:any){super();}open(){}close(){(this as any).onClose();}},FuzzySuggestModal:Base,ItemView:Base,PluginSettingTab:Base,Notice,Platform:{isMobile:false}};
  const module={exports:{} as any};
  runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?api:require(id),process,Buffer,Uint8Array,console,TextEncoder,TextDecoder,crypto:webcrypto,URL,setTimeout,clearTimeout,setInterval,clearInterval,performance,AbortController,structuredClone});
  let value=document,disk=document,cursor=document.indexOf('Later')-1,mode='source',active=true,selection: [number,number]|undefined;
  const file={path:'Note.md',extension:'md'};
  const editor={getValue:()=>value,getCursor:(which?:string)=>selection?(which==='from'?selection[0]:selection[1]):cursor,getSelection:()=>selection?value.slice(...selection):'',posToOffset:(position:number)=>position,offsetToPos:(offset:number)=>offset,replaceRange:(text:string,from:number,to=from)=>{value=value.slice(0,from)+text+value.slice(to);}};
  const view={file,editor,getViewData:()=>value,setViewData:(text:string)=>{value=text;},getMode:()=>mode,requestSave:()=>{},save:async()=>{disk=view.getViewData();}};
  const app={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},workspace:{getActiveFile:()=>file,getActiveViewOfType:()=>active?view:undefined,getLeavesOfType:()=>[{view}]},vault:{adapter:{getFullPath:(path:string)=>'/vault/'+path},getName:()=> 'Synthetic',getFileByPath:()=>file,read:async()=>disk}};
  const plugin=new module.exports.default();plugin.app=app;plugin.settings={inlineStreaming:{enabled:true},noteThreads:[],folderLinks:[],vaultLocations:[]};plugin.sessionFor=async()=>({expiresAt:Number.MAX_SAFE_INTEGER});plugin.save=async()=>{};
  return {plugin,app,view,editor,file,notices,exports:module.exports,value:()=>value,cursor:(offset:number)=>{cursor=offset;selection=undefined;},select:(from:number,to:number)=>{selection=[from,to];},active:(yes:boolean)=>{active=yes;},mode:(next:string)=>{mode=next;}};
}

test('whole-note Send shows Preparing before discovery, keeps Sending after selection, and clears failure',async()=>{
  const h=await fixture(),document=h.value(),events:string[]=[];
  h.plugin.sendPreviews={preparing:()=>{events.push('preparing');return ()=>events.push('prepared');},begin:()=>{events.push('show');return ()=>events.push('clear');}};
  let resolve!:(target:any)=>void;const gate=new Promise(done=>{resolve=done;});
  h.plugin.chatTarget=async()=>{events.push('lookup');return gate;};
  h.plugin.projectReadinessError=()=>undefined;
  h.plugin.send=async()=>{events.push('send');throw Error('Synthetic preparation failure');};
  const sending=h.plugin.sendNote(h.file,undefined,undefined,true);
  assert.equal(h.value(),document);
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(events,['preparing','lookup']);
  resolve({project:{id:'scratch'},link:{id:'no-project'}});await assert.rejects(sending,/Synthetic preparation failure/);
  assert.deepEqual(events,['preparing','lookup','show','send','clear','prepared']);assert.equal(h.value(),document);
});

test('every send holds the app awake from its first step until it ends',async()=>{
  const h=await fixture(),events:string[]=[];
  h.plugin.backgroundHold={begin:()=>{events.push('hold');return ()=>events.push('release');}};
  h.plugin.sendPreviews={preparing:()=>()=>{},begin:()=>()=>{}};
  h.plugin.projectReadinessError=()=>undefined;h.plugin.chatTarget=async()=>({project:{id:'scratch'},link:{}});
  h.plugin.send=async()=>{events.push('send');throw Error('Synthetic send failure');};
  const sending=h.plugin.sendNote(h.file,undefined,undefined,true);
  // The hold starts in the tap itself, before the first wait.
  assert.deepEqual(events,['hold']);
  await assert.rejects(sending,/Synthetic send failure/);assert.deepEqual(events,['hold','send','release']);
  events.length=0;
  const finish=h.plugin.withSendAvailability({}).beginPreparing();assert.deepEqual(events,['hold']);
  finish();assert.deepEqual(events,['hold','release']);
  events.length=0;
  h.plugin.assertRequestMode=async()=>{events.push('dispatch');throw Error('Synthetic dispatch failure');};h.plugin.failRequest=async()=>{};
  await assert.rejects(h.plugin.dispatch({id:randomUUID(),connection:{},prompt:'Synthetic'}));
  assert.deepEqual(events,['hold','dispatch','release']);
});

test('Inline Off does not create a preparation block',async()=>{
  const h=await fixture(),original=h.value();
  h.plugin.sendPreviews={preparing:()=>()=>{},begin:()=>assert.fail('Disabled inline streaming must not create a preview')};
  h.plugin.chatTarget=async()=>({project:{id:'scratch'},link:{}});h.plugin.projectReadinessError=()=>undefined;h.plugin.send=async()=>{throw Error('Synthetic cancellation');};
  await assert.rejects(h.plugin.sendNote(h.file,undefined,undefined,true,undefined,{inline:{enabled:false,intermediateMode:'collapse',finalAnswerFormat:'formatted'}}),/Synthetic cancellation/);
  assert.equal(h.value(),original);
});

test('cleanup replay removes only the unchanged failed-send placeholder',async()=>{
  const id=randomUUID(),placeholder=initialRegion(id);
  const {body}=regionBody(placeholder.text,id)!;
  for(const edited of [false,true]){
    const reply=edited?placeholder.text.replace(body,'User edited this reply.'):placeholder.text;
    const document='Before\n\n'+reply+'\n\nAfter',h=await fixture(document);
    const request={id,cleanupOnly:true,connection:{},inlineHost:{id,notePath:h.file.path,initialHash:placeholder.bodyHash}};
    h.plugin.settings.pending=[request];
    await h.plugin.failRequest(request,Error('Replaying cleanup'),'startup-recovery',Date.now());
    assert.equal(h.plugin.settings.pending.length,0);
    if(edited)assert.equal(h.value(),document);
    else assert.doesNotMatch(h.value(),/t3-inline:start:/);
  }
});

test('Ask waits for its destination then shows the indicator and hands off to one real block',async()=>{
  const h=await fixture(),original=h.value(),events:string[]=[],manager=new h.exports.InlineChatManager(h.app,'jobs');
  h.plugin.sendPreviews={begin:()=>{events.push('show');return ()=>events.push('clear');},hide:()=>events.push('handoff')};
  manager.prepare=async()=>{};h.plugin.inlineChat=manager;
  let ready!:()=>void;const gate=new Promise<void>(resolve=>{ready=resolve;});
  h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>{await gate;options.onTargetResolved();assert.deepEqual(events,['show']);await options.onPrepared({id:options.requestId,title:'Synthetic'});};
  const sending=h.plugin.sendInlineChat('Explain',{path:h.file.path},{editor:h.editor,view:h.view,insertion:captureCursorInsertion(original,3)},{newThread:true,jobOptions});
  assert.deepEqual(events,[]);assert.equal(h.value(),original);
  ready();await sending;
  assert.deepEqual(events,['show','handoff','clear']);assert.equal(h.value().split('<!-- t3-inline:start:').length-1,1);
  assert.ok(h.value().indexOf('t3-inline:end:')<h.value().indexOf('Later paragraph.'));manager.dispose();
});

test('Ask leaves the reply available when T3 loses the send acknowledgement',async()=>{
  const h=await fixture(),manager=new h.exports.InlineChatManager(h.app,'jobs');
  h.plugin.sendPreviews={begin:()=>()=>{},hide:()=>{}};
  manager.prepare=async()=>{};
  manager.deliveryFailed=async()=>assert.fail('Unconfirmed delivery must preserve the reply');
  h.plugin.inlineChat=manager;
  h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>{
    await options.onPrepared({id:options.requestId,title:'Synthetic'});
    throw new h.exports.RequestDeliveryError('Delivery unconfirmed',true,true);
  };
  await assert.rejects(h.plugin.sendInlineChat('Ask',{path:h.file.path},{editor:h.editor,view:h.view},{newThread:true,jobOptions}),/Delivery unconfirmed/);
  assert.match(h.value(),/t3-inline:start:/);
  manager.dispose();
});

for(const question of ['', 'Why this passage?'])test(`palette selection ${question?'questions':'sends'} stay below the selected occurrence after focus clears it`,async()=>{
  const passage='Repeated passage.',document=passage+'\n\nBetween paragraphs.\n\n'+passage+'\n\nLater paragraph.',h=await fixture(document),start=document.lastIndexOf(passage);
  const manager=new h.exports.InlineChatManager(h.app,'jobs'),errors:unknown[]=[];
  manager.prepare=async()=>{};h.plugin.inlineChat=manager;
  h.plugin.recoverSmartReplies=async()=>{};h.plugin.smartData=()=>loadSmartSend(undefined);h.plugin.settings.smartSendEnabled=!question;
  h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>options.onPrepared({id:randomUUID(),title:'Synthetic'});
  let sending:Promise<void>|undefined;
  h.plugin.openChatWithNote=(note:any,prompt:any,context:any)=>h.plugin.sendInlineChat(prompt,note,context,{newThread:true,jobOptions});
  const modal={inputEl:Object.assign(new EventTarget(),{value:question}),getSuggestions:()=>[],renderSuggestion:()=>{},selectSuggestion(row:any,event:any){h.cursor(document.length);return this.onChooseSuggestion(row,event);},onChooseSuggestion:(_row:any,_event:any)=>{},onOpen:()=>{h.cursor(document.length);}};
  h.select(start,start+passage.length);
  const hook=installPaletteChat({internalPlugins:{getPluginById:()=>({instance:{modal}})}},(prompt,selection,choose,source)=>sending=h.plugin.openPaletteAction(prompt,selection,choose,source),{captureSource:()=>h.plugin.capturePaletteSource(),onError:error=>errors.push(error)});
  modal.onOpen();const row=(modal.getSuggestions as any)(question)[0];modal.selectSuggestion(row,{});
  await sending;
  assert.deepEqual(errors,[]);assert.ok(sending);
  const marker=h.value().indexOf('<!-- t3-inline:start:');
  assert.ok(marker>start+passage.length);assert.ok(marker<h.value().indexOf('Later paragraph.'));
  assert.equal(h.value().slice(0,start+passage.length),document.slice(0,start+passage.length));
  hook.dispose();manager.dispose();
});

test('a changed selection without a captured anchor cannot silently append a response',async()=>{
  const h=await fixture();h.cursor(h.value().length);
  h.plugin.openChatWithNote=()=>assert.fail('a stale selection must not send');
  await assert.rejects(h.plugin.openManualAction(h.file,'Why?','First paragraph.'),/selected text changed/);
  h.select(0,'First paragraph.'.length);
  const captured=h.plugin.capturePaletteSource().context.editor;
  h.view.file={...h.file,path:'Other.md'};
  await assert.rejects(h.plugin.openManualAction(h.file,'Why?','First paragraph.',captured),/original note is no longer open/);
  await assert.rejects(h.plugin.openManualAction(h.file,'Explain without a selection','',captured),/original note is no longer open/);
});

test('a selection used as reference keeps its position instead of falling back to the note end',async()=>{
  const prefix='Earlier material.\n'.repeat(12),h=await fixture(prefix+'First paragraph.\n\nLater paragraph.'),manager=new h.exports.InlineChatManager(h.app,'jobs');
  h.select(prefix.length,prefix.length+'First paragraph.'.length);
  h.plugin.settings.smartSendEnabled=true;
  const context=h.plugin.capturePaletteSource().context.editor;context.referenceSelection=true;
  manager.prepare=async()=>{};h.plugin.inlineChat=manager;
  const data=loadSmartSend(undefined),sent:any[]=[];h.plugin.settings.pending=[];
  h.plugin.chatTarget=async()=>({project:{id:'scratch'},link:{}});h.plugin.projectReadinessError=()=>undefined;
  h.plugin.connection=()=>({});h.plugin.assertNoteMode=async()=>{};h.plugin.recoverSmartReplies=async()=>{};
  h.plugin.smartData=()=>data;h.plugin.smartKey=()=> 'synthetic';h.plugin.requestTitle=async()=> 'Synthetic';
  h.plugin.prepareImages=async(markdown:string)=>({markdown,attachments:[]});h.plugin.noteThreadIntent=()=>undefined;h.plugin.folderLinkIntent=()=>({});
  h.plugin.prepareNoteSteering=async()=>false;h.plugin.dispatch=async(request:any)=>{sent.push(request);};
  h.plugin.openChatWithNote=(note:any,prompt:any,current:any)=>{
    assert.equal(current.smartDocument.slice(...current.smartScope),'First paragraph.');
    return h.plugin.sendInlineChat(prompt,note,current,{newThread:true,jobOptions});
  };
  h.editor.replaceRange('New preceding text.\n',0);h.cursor(h.value().length);
  await h.plugin.openManualAction(h.file,'Explain','First paragraph.',context);
  assert.equal(sent.length,1);assert.match(sent[0].prompt,/Selected text:\nFirst paragraph\./);assert.doesNotMatch(sent[0].prompt,/Later paragraph/);
  assert.ok(h.value().indexOf('t3-inline:end:')<h.value().indexOf('Later paragraph.'));
  manager.dispose();
});

test('selecting a projected response places a new answer outside that response and above later prose',async()=>{
  const oldId=randomUUID(),document='Before\n\n'+responseAnchor(oldId)+'\n\nLater paragraph.',h=await fixture(document);
  const adapter=h.exports.nativeResponses(h.app).wrap(h.view,document);
  adapter.setResponses([{id:oldId,body:'Selected generated passage.\n\nMore generated text.'}]);
  const start=h.value().indexOf('Selected generated');h.select(start,start+'Selected generated passage.'.length);
  const context=h.plugin.capturePaletteSource().context.editor;
  assert.equal(context.referenceSelection,true);
  const manager=new h.exports.InlineChatManager(h.app,'jobs'),previewOffsets:number[]=[];
  manager.prepare=async()=>{};h.plugin.inlineChat=manager;
  h.plugin.sendPreviews={begin:(_view:any,offset:number)=>{previewOffsets.push(offset);return ()=>{};},hide:()=>{}};
  h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>{options.onTargetResolved?.();await options.onPrepared({id:randomUUID(),title:'Synthetic'});};
  await h.plugin.sendInlineChat('Explain',{path:h.file.path},context,{newThread:true,jobOptions});
  const at=h.value().indexOf('<!-- t3-inline:start:');
  assert.ok(previewOffsets.length===1&&previewOffsets[0]>h.value().indexOf('More generated text.')&&previewOffsets[0]<h.value().indexOf('Later paragraph.'));
  assert.ok(at>h.value().indexOf('More generated text.'));
  assert.ok(h.value().indexOf('t3-inline:end:')<h.value().indexOf('Later paragraph.'));
  manager.dispose();h.exports.nativeResponses(h.app).dispose();
});

for(const question of ['', 'Explain'])test(`palette ${question?'questions without selection':'whole-note sends'} default to the bottom of the note regardless of cursor position`,async()=>{
  const h=await fixture(),document=h.value();h.plugin.settings.smartSendEnabled=!question;
  for(const cursor of [0,3,document.indexOf('Later')-1]){
    h.cursor(cursor);
    const source=h.plugin.capturePaletteSource(),sent:any[]=[];
    h.plugin.openNoteSend=(_file:any,_choose:any,insertion:any)=>{sent.push(insertion);};
    h.plugin.openChatWithNote=(_note:any,_prompt:any,context:any)=>{sent.push(context.insertion);};
    await h.plugin.openPaletteAction(question,'',false,source.context);
    assert.equal(sent.length,1);assert.equal(sent[0],undefined);
  }
});

for(const remembered of [false,true])test(`whole-note ${remembered?'continued':'new'} sends default to the bottom of the note regardless of cursor position`,async()=>{
  const h=await fixture(),initial=h.value();
  for(const cursor of [0,3,initial.indexOf('Later')-1]){
    h.cursor(cursor);
    let ready!:()=>void;const gate=new Promise<void>(resolve=>{ready=resolve;}),sent:any[]=[];
    h.plugin.destinationContext=()=>({getDefaultProjectKey:()=> 'project',getDefaultThread:()=>remembered?'thread':undefined,getNotePath:()=>h.file.path});
    h.plugin.hasSmartContent=async()=>{await gate;return true;};
    h.plugin.sendNote=async(...args:any[])=>{sent.push(args);};
    const sending=h.plugin.openNoteSend(h.file);ready();await sending;
    assert.equal(sent.length,1);assert.equal(sent[0][3],!remembered);
    assert.equal(sent[0][6],undefined);
  }
});

test('whole-note Send previews and binds at the bottom of the note even when cursor is at the top or middle',async()=>{
  for(const cursor of [0,3,'First paragraph.\n'.length]){
    const h=await fixture(),original=h.value(),previewOffsets:number[]=[],dispatched:any[]=[];
    h.cursor(cursor);
    h.plugin.sendPreviews={preparing:()=>()=>{},begin:(_view:any,offset:number)=>{previewOffsets.push(offset);return ()=>{};},hide:()=>{}};
    h.plugin.chatTarget=async()=>({project:{id:'scratch',title:'Scratch',workspaceRoot:'/vault'},link:{id:'no-project'}});
    h.plugin.projectReadinessError=()=>undefined;
    h.plugin.connection=()=>({environmentId:'machine',connectionId:'c'});
    h.plugin.assertNoteMode=async()=>{};
    h.plugin.requestTitle=async()=> 'Synthetic';
    h.plugin.prepareImages=async(markdown:string)=>({markdown,attachments:[]});
    h.plugin.noteThreadIntent=()=>undefined;h.plugin.folderLinkIntent=()=>({});
    h.plugin.localResponseTarget=async()=>({environmentId:'machine',workspaceRoot:'/vault',directory:'.obsidian/inline'});
    h.plugin.prepareNoteSteering=async()=>false;
    h.plugin.dispatch=async(request:any)=>{dispatched.push(request);return 'thread-1';};
    h.plugin.settings.pending=[];h.plugin.settings.vaultId='synthetic';
    await h.plugin.sendNote(h.file,undefined,undefined,true);
    assert.ok(previewOffsets.length>=1);
    for(const offset of previewOffsets)assert.equal(offset,original.length);
    assert.equal(dispatched.length,1);
    const saved=h.exports.nativeResponses(h.app).view(h.view)?.saved()??h.value();
    const binding=dispatched[0].inlineBindings[0],at=saved.indexOf(responseAnchor(binding.id));
    assert.ok(at>saved.indexOf('Later paragraph.'));
    assert.ok(h.value().indexOf('Sending')>h.value().indexOf('Later paragraph.'));
    h.exports.nativeResponses(h.app).dispose();
  }
});

test('an Ask without selection previews and reserves at the bottom of the note even when cursor is at the top or middle',async()=>{
  for(const cursor of [0,3,'First paragraph.\n'.length]){
    const h=await fixture(),original=h.value(),id=randomUUID(),previewOffsets:number[]=[];
    h.cursor(cursor);
    const manager=new h.exports.InlineChatManager(h.app,'jobs');
    manager.prepare=async()=>{};h.plugin.inlineChat=manager;
    h.plugin.sendPreviews={begin:(_view:any,offset:number)=>{previewOffsets.push(offset);return ()=>{};},hide:()=>{}};
    h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>{options.onTargetResolved?.();await options.onPrepared({id,title:'Synthetic'});};
    h.plugin.openChatWithNote=(note:any,prompt:any,context:any)=>h.plugin.sendInlineChat(prompt,note,context,{newThread:true,jobOptions});
    await h.plugin.openManualAction(h.file,'Explain','',{editor:h.editor,view:h.view},false);
    assert.deepEqual(previewOffsets,[original.length]);
    const at=h.value().indexOf('<!-- t3-inline:start:');
    assert.ok(at>h.value().indexOf('Later paragraph.'));
    manager.dispose();
  }
});

test('an explicit cursor insertion passed to sendInlineChat still reserves at that position',async()=>{
  const h=await fixture(),original=h.value(),insertion=captureCursorInsertion(original,3),id=randomUUID();
  const manager=new h.exports.InlineChatManager(h.app,'jobs');
  manager.prepare=async()=>{};h.plugin.inlineChat=manager;
  h.plugin.sendChat=async(_prompt:any,_note:any,options:any)=>options.onPrepared({id,title:'Synthetic'});
  h.cursor(original.length);
  await h.plugin.sendInlineChat('Explain',{path:h.file.path},{editor:h.editor,view:h.view,insertion},{newThread:true,jobOptions});
  assert.match(h.value(),/^First paragraph\.\n\n<!-- t3-inline:start:/);
  assert.ok(h.value().indexOf('t3-inline:end:')<h.value().indexOf('Later paragraph.'));
  manager.dispose();
});

for(const state of ['completed','running'])for(const cursor of [0,3,'First paragraph.\n'.length])test(`${state} imports default to the bottom of the note regardless of cursor and replay without moving or duplicating (${cursor})`,async()=>{
  const h=await fixture(),messageId=randomUUID(),threadId=randomUUID(),project={id:'project'},registered:any[]=[];
  h.cursor(cursor);
  let ready!:()=>void;const gate=new Promise<void>(resolve=>{ready=resolve;});
  const history=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[{id:messageId,role:'user',text:'Synthetic prompt',createdAt:'2026-10-16T00:00:00Z',turnId:null,streaming:false},{id:'answer',role:'assistant',text:'Imported answer',createdAt:'2026-10-16T00:00:00Z',turnId:'turn',streaming:state==='running'}],activities:[],latestTurn:{turnId:'turn',requestedAt:'2026-10-16T00:00:00Z',state},session:{status:state==='running'?'running':'ready',activeTurnId:state==='running'?'turn':null}}}}).state;
  h.plugin.settings.vaultId='synthetic';h.plugin.deviceInline={register:async(request:any)=>{registered.push(request);},waitForSave:async()=>({saved:true})};
  h.plugin.readImportHistory=async()=>{await gate;return {source:{threadId,projectId:project.id,environmentId:'machine'},state:history,title:'Imported run'};};
  h.plugin.connection=()=>({environmentId:'machine'});h.plugin.localResponseTarget=async()=>({environmentId:'machine',workspaceRoot:'/vault',directory:'.obsidian/inline'});
  const importing=h.plugin.importRun(h.file.path,project,threadId,messageId,false);h.cursor(0);ready();
  assert.equal((await importing).duplicate,false);assert.equal(registered.length,1);
  const anchor=responseAnchor(registered[0].id),at=h.value().indexOf(anchor);
  assert.ok(at>h.value().indexOf('Later paragraph.'));
  const once=h.value();assert.equal((await h.plugin.importRun(h.file.path,project,threadId,messageId,false)).duplicate,true);
  assert.equal(h.value(),once);assert.equal(registered.length,2);assert.equal(registered[0].id,registered[1].id);
});

test('verified No project reuse is exact and invalidates on removal, workspace or identity changes',async()=>{
  const h=await fixture(),p=h.plugin;
  const paired={id:'machine',environmentId:'env',url:'https://example.invalid',name:'Synthetic'};
  p.settings={...p.settings,paired:[paired],directProjects:[],vaultId:'vault'};
  let reads=0;p.readNoProjectProject=async()=>{reads++;return {id:'scratch',title:'No project',workspaceRoot:'/scratch'};};
  const target=()=>p.noProjectTarget('thread:no-project:machine',false);
  const first=await target();assert.equal(reads,1);assert.equal((await target()).project,first.project);assert.equal(reads,1);
  p.settings.directProjects=[];await target();assert.equal(reads,2);
  p.settings.directProjects[0].workspaceRoot='/changed';await target();assert.equal(reads,3);
  paired.environmentId='different';await target();assert.equal(reads,4);
  paired.url='https://other.invalid';await target();assert.equal(reads,5);
  p.cloudGeneration++;await target();assert.equal(reads,6);
  p.settings.vaultId='other';await target();assert.equal(reads,7);
  p.nativeAccount={userId:'other-account'};await target();assert.equal(reads,8);
  p.settings.paired=[];await assert.rejects(target(),/Reconnect/);assert.equal(reads,8);
});

test('a late No project result cannot repopulate another connection identity',async()=>{
  const h=await fixture(),p=h.plugin;
  p.settings={...p.settings,paired:[{id:'machine',environmentId:'env',url:'https://example.invalid'}],directProjects:[],vaultId:'vault'};
  let release!:(value:any)=>void;p.readNoProjectProject=()=>new Promise(resolve=>{release=resolve;});
  const pending=p.noProjectTarget('thread:no-project:machine',false);p.cloudGeneration++;
  release({id:'scratch',title:'No project',workspaceRoot:'/scratch'});
  await assert.rejects(pending,/connection changed/);assert.equal(p.noProjectProjects.size,0);assert.equal(p.settings.directProjects.length,0);
});

test('only matching per-send title metadata skips the duplicate read; other paths read fresh',async()=>{
  const h=await fixture(),connection={connectionId:'c',environmentId:'e'},project={id:'p'};
  const thread={id:'t',projectId:'p',title:'Current title',session:{status:'ready'}};
  const preparation=h.plugin.titlePreparation(connection,thread);
  let reads=0;h.plugin.readChatThread=async()=>{reads++;return {...thread,title:'Fresh title'};};
  assert.equal(await h.plugin.requestTitle(connection,project,'t','Note.md',preparation),'Current title');
  assert.equal(reads,0);
  assert.equal(preparation.thread.session,undefined,'the context must not retain control authority');
  thread.title='Changed after capture';assert.equal(preparation.thread.title,'Current title');
  const invalids=[undefined,{...preparation,environmentId:'other'},{...preparation,connectionId:'other'},{...preparation,thread:{...thread,id:'other'}},{...preparation,thread:{...thread,projectId:'other'}},{...preparation,thread:{...thread,archivedAt:'now'}},{...preparation,thread:{...thread,deletedAt:'now'}}];
  for(const invalid of invalids)assert.equal(await h.plugin.requestTitle(connection,project,'t','Note.md',invalid),'Fresh title');
  assert.equal(reads,invalids.length);
  h.plugin.readChatThread=async()=>{throw Error('Unavailable thread');};
  await assert.rejects(h.plugin.requestTitle(connection,project,'t','Note.md'),/Unavailable thread/);
});

for(const race of ['unchanged','approval','stopped','draft-storage'])test(`a prepared title keeps fresh dispatch authority when ${race}`,async()=>{
  const h=await fixture(),project={id:'p',title:'P',workspaceRoot:'/'},connection={connectionId:'c',environmentId:'e',host:'direct'};
  const thread={id:'t',projectId:'p',title:'Selected title',session:{status:'ready'}};
  const preparation=h.plugin.titlePreparation(connection,thread);
  if(race==='draft-storage')h.app.loadLocalStorage=((key:string)=>key===paletteKey?'Question':undefined) as any;
  h.plugin.settings.pending=[];h.plugin.chatTarget=async()=>({project,link:{}});h.plugin.connection=()=>connection;
  h.plugin.projectReadinessError=()=>undefined;h.plugin.assertNoteMode=async()=>{};h.plugin.folderLinkIntent=()=>({});
  h.plugin.readChatThread=async()=>assert.fail('No second title-only read');
  if(race!=='draft-storage')h.plugin.recordSendFailure=()=>{};
  h.plugin.failRequest=async()=>{if(race==='draft-storage')assert.fail('The message was already delivered');};
  let controls=0,mutations=0;const persisted:any[]=[];
  h.plugin.save=async()=>{persisted.push(structuredClone(h.plugin.settings.pending));};
  h.plugin.dispatch=async(request:any)=>{
    assert.equal(request.title,'Selected title');assert.ok(persisted.length);
    await sendDirect(request,undefined,h.plugin.save,undefined,{origin:'https://synthetic.example',api:async(path:string,payload?:unknown)=>{
      if(path.includes('/threads/')){controls++;return {thread:{...thread,hasPendingApprovals:race==='approval'}};}
      assert.equal(path,'/api/orchestration/dispatch');assert.ok(payload);
      assert.ok(persisted.some(items=>items[0]?.directPlan?.phase==='created'),'the exact plan is durable before mutation');
      mutations++;return {sequence:1};
    }});
    if(race==='draft-storage')h.app.loadLocalStorage=()=>{throw Error('Local storage failed');};
  };
  h.plugin.prepareImages=async(markdown:string)=>{if(race==='stopped')h.plugin.stopped=true;return {markdown,attachments:[]};};
  const sending=h.plugin.sendChat('Question',undefined,{threadId:'t',preparation});
  if(race==='unchanged'||race==='draft-storage')await sending;else await assert.rejects(sending,race==='approval'?/approval/:/disabled/);
  assert.equal(controls,race==='stopped'?0:1);assert.equal(mutations,race==='unchanged'||race==='draft-storage'?1:0);if(race==='draft-storage')assert.deepEqual(h.notices,['The device could not save the T3 send diagnostic log.']);assert.equal(h.plugin.busy,false);
});

for(const selected of [false,true])for(const ask of ['', 'Explain this.'])test(`unified composer routes ${selected?'selection':'note'} with ${ask?'an ask':'an empty ask'} and ${selected?'preserves selection anchor':'defaults to bottom of note'}`,async()=>{
 const h=await fixture(),calls:any[]=[],previewOffsets:number[]=[],original=h.value(),options={version:1,inline:{enabled:false,intermediateMode:'collapse',finalAnswerFormat:'raw-markdown'},modelSelection:{instanceId:'p',model:'chosen'}};
 h.plugin.destinationContext=()=>({});h.plugin.withSendAvailability=(host:any)=>host;
 h.plugin.sendPreviews={begin:(_view:any,offset:number)=>{previewOffsets.push(offset);return ()=>{};}};
 h.plugin.sendNote=async(...args:any[])=>{calls.push({kind:'note',args});};
 h.plugin.sendResolvedChat=async(...args:any[])=>{calls.push({kind:'chat',args});};
 h.plugin.recoverSmartReplies=async()=>{};h.plugin.smartData=()=>loadSmartSend(undefined);
 if(selected)h.select(0,'First paragraph.'.length);
 else h.cursor(3);
 const host=h.plugin.noteComposerHost(h.file,selected?'First paragraph.':'',{view:h.view,editor:h.editor});
 host.beginSend?.(jobOptions)();
 assert.equal(previewOffsets.length,1);
 if(selected)assert.ok(previewOffsets[0]<original.indexOf('Later paragraph.'));
 else assert.equal(previewOffsets[0],original.length);
 if(selected){h.plugin.hasSmartContent=()=>assert.fail('An explicit selection must stay sendable when the note is unchanged');assert.equal(await host.hasNewContent({}),true);}
 h.cursor(original.length);
 const destination={threadId:'chosen-thread',projectKey:'project',label:'Chosen'};
 await host.sendChat(ask,'project',()=>options,destination);
 assert.equal(calls.length,1);
 if(!selected&&!ask){assert.equal(calls[0].kind,'note');assert.equal(calls[0].args[1],'chosen-thread');assert.equal(calls[0].args[5],options);assert.equal(calls[0].args[6],undefined);}
 else{
  const [text,note,context,route]=calls[0].args;assert.equal(calls[0].kind,'chat');assert.equal(note.path,h.file.path);assert.equal(route.threadId,'chosen-thread');assert.equal(route.jobOptions,options);
  if(selected){assert.equal(text,ask?`Selected text:\nFirst paragraph.\n\n**USER ASKS:**\n${ask}`:'First paragraph.');assert.ok(context.anchor);}
  else {assert.equal(text,ask);assert.equal(context.insertion,undefined);}
 }
});

for(const kind of ['mention','skill'])for(const target of ['new','existing'])test(`feedback with a ${kind} reference cannot fall through to ${target} thread delivery`,async()=>{
 const h=await fixture();h.plugin.destinationContext=()=>({});h.plugin.withSendAvailability=(host:any)=>host;
 h.plugin.openManualAction=()=>assert.fail('Feedback must not become an ordinary agent message');h.plugin.sendNote=()=>assert.fail('Feedback must not send the note');h.plugin.existingTarget=()=>assert.fail('Unsupported feedback references must be rejected before resolving or dispatching');h.plugin.inlineThreadAccess=()=>assert.fail('Unsupported references must not upload feedback');
 const context={version:1,records:[{version:1,contextId:'selected-context',kind,label:'Reference',path:kind==='mention'?'README.md':'/skills/review/SKILL.md',...(kind==='skill'?{name:'review'}:{})}]};
 const options={version:1,providerCommand:'feedback',modelSelection:{instanceId:'codex',model:'model'},context,inline:{enabled:true,intermediateMode:'collapse',finalAnswerFormat:'formatted'}};
 const host=h.plugin.noteComposerHost(h.file,'',{view:h.view,editor:h.editor});const prompt='/feedback Test report '+(kind==='mention'?'@README.md':'$review');
 await assert.rejects(target==='new'?host.sendToNew(prompt,'project',()=>options):host.sendChat(prompt,'project',()=>options,{threadId:'existing-thread',projectKey:'project',label:'Existing'}),target==='new'?/Start a Codex thread first/:/do not support file or skill references/);
 assert.equal(h.plugin.settings.pending,undefined);assert.equal(options.context.records.length,1);
});

test('a renewed session of one machine keeps the retry pause of the others',async()=>{
 const {plugin}=await fixture();plugin.pairedSessions={};
 for(const machine of ['renewed','offline'])plugin.commandRetries.failed(machine);
 plugin.replacePairedSession('connection',{environmentId:'renewed'});
 assert.deepEqual(['renewed','offline'].map(machine=>plugin.commandRetries.ready(machine)),[true,false]);
});

test('noteComposerHost exposes canonical note content only for whole-note composers and inlineNote sends skip attachment and discard early uploads',async()=>{
 const h=await fixture();
 h.plugin.destinationContext=()=>({});h.plugin.withSendAvailability=(host:any)=>host;
 const wholeHost=h.plugin.noteComposerHost(h.file,'',{view:h.view,editor:h.editor});
 assert.equal(typeof wholeHost.getNoteContent,'function');
 assert.equal(await wholeHost.getNoteContent(),h.value());
 h.select(0,'First paragraph.'.length);
 const selectionHost=h.plugin.noteComposerHost(h.file,'First paragraph.',{view:h.view,editor:h.editor});
 assert.equal(selectionHost.getNoteContent,undefined);

 // Verify sendChat with inlineNote: true skips noteAttachment, discards any pre-uploaded attachment, and clears saved draft.
 let attachmentReads=0;const discarded:any[]=[],dispatched:any[]=[];const storage:Record<string,unknown>={[paletteKey]:'User question'};
 (h.app as any).loadLocalStorage=(key:string)=>storage[key];
 (h.app as any).saveLocalStorage=(key:string,value:unknown)=>{storage[key]=value;};
 h.plugin.noteAttachment=async()=>{attachmentReads++;return {type:'file',id:'note-1',name:'Note.md',mimeType:'text/markdown',sizeBytes:10,text:'Note',notePath:h.file.path};};
 h.plugin.discardUnusedUpload=(early:any,kept:any)=>{discarded.push({early,kept});};
 const early=Promise.resolve({environmentId:'env-1',origin:'https://synthetic.example',file:{type:'file',id:'note-1',name:'Note.md',mimeType:'text/markdown',sizeBytes:10,text:'Note',notePath:h.file.path}});
 h.plugin.earlyNoteUploads.set(h.file.path,early);
 h.plugin.settings={...h.plugin.settings,pending:[],directProjects:[],paired:[{id:'conn',environmentId:'env-1',url:'https://synthetic.example'}],noteThreads:[],folderLinks:[],vaultLocations:[],inlineStreaming:{enabled:true,keepIntermediate:false},threadTitleGeneration:'note-name'};
 h.plugin.chatTarget=async()=>({project:{id:'p',title:'P',workspaceRoot:'/',connectionId:'conn'},link:{id:'link'}});
 h.plugin.projectReadinessError=()=>undefined;
 h.plugin.connection=()=>({transport:'direct',host:'direct',url:'https://synthetic.example',connectionId:'conn',environmentId:'env-1'});
 h.plugin.assertNoteMode=async()=>{};
 h.plugin.sessionFor=async()=>({token:'tok',expiresAt:Date.now()+600_000,environmentId:'env-1'});
 h.plugin.vaultConnection=()=>undefined;
 h.plugin.requestTitle=async()=>'Note';
 h.plugin.prepareImages=async(markdown:string)=>({markdown,attachments:[]});
 h.plugin.prepareNoteSteering=async()=>{};
 h.plugin.save=async()=>{};
 h.plugin.dispatch=async(request:any)=>{dispatched.push(request);return 'thread-1';};
 await h.plugin.sendChat('Inline note body\n\nUser question',{path:h.file.path},{jobOptions:{version:1,inlineNote:true,inlineUserPrompt:'User question',inline:{enabled:true,intermediateMode:'collapse',finalAnswerFormat:'formatted'}}});
 assert.equal(attachmentReads,0);
 assert.equal(dispatched.length,1);
 assert.equal(dispatched[0].attachments,undefined);
 assert.equal(discarded.length,1);
 assert.equal(await discarded[0].kept.then((v:any)=>v?.file),undefined);
 assert.equal(storage[paletteKey],'User question','a message of the composer does not touch the command palette');

 // Only the question that was sent leaves the command palette.
 for(const [draft,left] of [['this','this'],['Summarize this ',null]] as const){
  storage[paletteKey]=draft;
  await h.plugin.sendChat('Summarize this ',{path:h.file.path},{jobOptions:{version:1,inline:{enabled:true,intermediateMode:'collapse',finalAnswerFormat:'formatted'}}});
  assert.equal(storage[paletteKey],left);
 }
});

for(const userAsk of ['Summarize this',''])test(`openAsk in inline-note mode dispatches note+ask but echoes ${userAsk?'only the user ask':'no You quote'} in the reply block`,async()=>{
 const {document,window}=parseHTML('<html><body></body></html>');
 const proto=window.HTMLElement.prototype as any;
 proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
 proto.createSvg=function(tag:string,o:any={}){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
 proto.createDiv=function(o:any){return this.createEl('div',o);};
 proto.createSpan=function(o:any){return this.createEl('span',o);};
 proto.empty=function(){this.replaceChildren();};
 proto.setText=function(t:string){this.textContent=t;};
 proto.setRangeText=function(text:string,start:number,end:number){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
 proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
 window.SVGElement.prototype.createSvg=proto.createSvg;
 class Base{}
 class Plugin extends Base{async loadData(){return null;}}
 class Modal{
  titleEl=document.createElement('h2');contentEl=document.createElement('div');modalEl=document.createElement('div');
  constructor(public app:any){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.titleEl,this.contentEl);}
  open(){document.body.append(this.modalEl);(this as any).onOpen?.();}
  close(){this.modalEl.remove();(this as any).onClose?.();}
  onOpen(){}onClose(){}setPlaceholder(){}
 }
 class Component{load(){}unload(){}registerDomEvent(){}}
 const notices:string[]=[];
 class Notice{constructor(text:string){notices.push(text);}}
 const api={Plugin,MarkdownView:Base,Modal,FuzzySuggestModal:Modal,Component,ItemView:Base,PluginSettingTab:Base,Notice,Platform:{isMobile:false,isMacOS:false},setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);}};
 const hostWindow={document,HTMLElement:window.HTMLElement,Event:window.Event,addEventListener:()=>{},removeEventListener:()=>{},setInterval,clearInterval};
 const module={exports:{} as any};
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?api:require(id),document,window:hostWindow,HTMLElement:window.HTMLElement,Event:window.Event,process,Buffer,Uint8Array,console,TextEncoder,TextDecoder,crypto:webcrypto,URL,URLSearchParams,setTimeout,clearTimeout,setInterval,clearInterval,performance,AbortController,DOMException,structuredClone});

 const noteText='# Secret Note\n\nBody paragraph that must not echo.';
 let value=noteText;
 const cursor=noteText.length,file={path:'Note.md',name:'Note.md',extension:'md'};
 const editor={getValue:()=>value,getCursor:()=>cursor,getSelection:()=>'',posToOffset:(p:number)=>p,offsetToPos:(o:number)=>o,replaceRange:(text:string,from:number,to=from)=>{value=value.slice(0,from)+text+value.slice(to);}};
 const view={file,editor,getViewData:()=>value,setViewData:(text:string)=>{value=text;},getMode:()=>'source',requestSave:()=>{},save:async()=>{}};
 const storage:Record<string,unknown>={};
 const app={loadLocalStorage:(key:string)=>storage[key],saveLocalStorage:(key:string,v:unknown)=>{storage[key]=v;},workspace:{getActiveFile:()=>file,getActiveViewOfType:()=>view,getLeavesOfType:()=>[{view}]},vault:{adapter:{getFullPath:(path:string)=>'/vault/'+path},getName:()=>'Synthetic',getFileByPath:()=>file,read:async()=>value}};
 const plugin=new module.exports.default();
 const manager=new module.exports.InlineChatManager(app,'jobs');
 manager.prepare=async()=>{};
 plugin.app=app;
 plugin.inlineChat=manager;
 plugin.sendPreviews={preparing:()=>()=>{},begin:()=>()=>{},hide:()=>{}};
 plugin.settings={pending:[],directProjects:[],paired:[{id:'conn',environmentId:'env-1',url:'https://synthetic.example'}],noteThreads:[],folderLinks:[],vaultLocations:[],inlineStreaming:{enabled:true,keepIntermediate:false},threadTitleGeneration:'note-name'};
 plugin.preUploadNote=()=>{};
 plugin.destinationContext=()=>({getNotePath:()=>file.path,getDefaultProjectKey:()=>'project',getProjectName:()=>'Project',getTargetDescription:()=>'Project',getProjectChoices:()=>[],getDefaultThread:()=>undefined,getModels:async()=>({selection:{instanceId:'p',model:'m'},models:[]})});
 plugin.chatTarget=async()=>({project:{id:'p',title:'P',workspaceRoot:'/',connectionId:'conn'},link:{id:'link'}});
 plugin.projectReadinessError=()=>undefined;
 plugin.connection=()=>({transport:'direct',host:'direct',url:'https://synthetic.example',connectionId:'conn',environmentId:'env-1'});
 plugin.assertNoteMode=async()=>{};
 plugin.sessionFor=async()=>({token:'tok',expiresAt:Date.now()+600_000,environmentId:'env-1'});
 plugin.vaultConnection=()=>undefined;
 plugin.requestTitle=async()=>'Note';
 plugin.prepareImages=async(markdown:string)=>({markdown,attachments:[]});
 plugin.prepareNoteSteering=async()=>{};
 plugin.save=async()=>{};
 const dispatched:any[]=[];
 plugin.dispatch=async(request:any)=>{dispatched.push(request);return 'thread-1';};

 plugin.openAsk(file,'',{editor,view});
 const composer=plugin.composerPanel;
 await composer.tab.modelReady;
 const toggle=Array.from(composer.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>el.getAttribute('aria-label')==='Insert Note.md contents into composer')!;
 assert.ok(toggle);
 toggle.click();
 await new Promise(resolve=>setImmediate(resolve));
 if(userAsk){
  composer.field.value+=userAsk;
  composer.field.dispatchEvent(new window.Event('input'));
 }
 await composer.choose();

 assert.equal(dispatched.length,1);
 assert.ok(dispatched[0].prompt.includes(noteText),'dispatched prompt must include note contents');
 if(userAsk)assert.ok(dispatched[0].prompt.includes(userAsk),'dispatched prompt must include user ask');
 assert.equal(dispatched[0].attachments,undefined);
 const startIdx=value.indexOf('<!-- t3-inline:start:');
 const endIdx=value.indexOf('<!-- t3-inline:end:');
 assert.ok(startIdx>=0&&endIdx>startIdx,'reply block must be reserved in the note');
 const replyBlock=value.slice(startIdx,endIdx);
 assert.equal(replyBlock.includes('Secret Note'),false,'reply block must never echo the note heading');
 assert.equal(replyBlock.includes('Body paragraph that must not echo.'),false,'reply block must never echo the note body');
 if(userAsk){
  assert.ok(replyBlock.includes('[!t3-steering] You'),'reply block should show the You quote for a non-empty ask');
  assert.ok(replyBlock.includes(userAsk),'reply block must contain the user ask');
 }else{
  assert.equal(replyBlock.includes('[!t3-steering] You'),false,'empty user ask must omit the You quote like whole-note sends');
 }
 manager.dispose();
});

test('inline-note send with cached Idle status rejects a live running thread in prepareNoteSteering and sendDirect before steering or echoing',async()=>{
 // 1. End-to-end composer cached as Idle while live thread is running with an active response block in the note.
 const {document,window}=parseHTML('<html><body></body></html>');
 const proto=window.HTMLElement.prototype as any;
 proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
 proto.createSvg=function(tag:string,o:any={}){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
 proto.createDiv=function(o:any){return this.createEl('div',o);};
 proto.createSpan=function(o:any){return this.createEl('span',o);};
 proto.empty=function(){this.replaceChildren();};
 proto.setText=function(t:string){this.textContent=t;};
 proto.setRangeText=function(text:string,start:number,end:number){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
 proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
 window.SVGElement.prototype.createSvg=proto.createSvg;
 class Base{}
 class Plugin extends Base{async loadData(){return null;}}
 class Modal{
  titleEl=document.createElement('h2');contentEl=document.createElement('div');modalEl=document.createElement('div');
  constructor(public app:any){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.titleEl,this.contentEl);}
  open(){document.body.append(this.modalEl);(this as any).onOpen?.();}
  close(){this.modalEl.remove();(this as any).onClose?.();}
  onOpen(){}onClose(){}setPlaceholder(){}
 }
 class Component{load(){}unload(){}registerDomEvent(){}}
 const notices:string[]=[];
 class Notice{constructor(text:string){notices.push(text);}}
 const api={Plugin,MarkdownView:Base,Modal,FuzzySuggestModal:Modal,Component,ItemView:Base,PluginSettingTab:Base,Notice,Platform:{isMobile:false,isMacOS:false},setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);}};
 const hostWindow={document,HTMLElement:window.HTMLElement,Event:window.Event,addEventListener:()=>{},removeEventListener:()=>{},setInterval,clearInterval};
 const module={exports:{} as any};
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?api:require(id),document,window:hostWindow,HTMLElement:window.HTMLElement,Event:window.Event,process,Buffer,Uint8Array,console,TextEncoder,TextDecoder,crypto:webcrypto,URL,URLSearchParams,setTimeout,clearTimeout,setInterval,clearInterval,performance,AbortController,DOMException,structuredClone});

 const responseId=randomUUID(),threadId='live-running-thread';
 const activeBlock=initialRegion(responseId).text;
 const initialDoc=`# Secret Note\n\nRemove this secret line.\nKeep this public line.\n\n${activeBlock}`;
 let value=initialDoc;
 const file={path:'Note.md',name:'Note.md',extension:'md'};
 const editor={getValue:()=>value,getCursor:()=>0,getSelection:()=>'',posToOffset:(p:number)=>p,offsetToPos:(o:number)=>o,replaceRange:(text:string,from:number,to=from)=>{value=value.slice(0,from)+text+value.slice(to);}};
 const view={file,editor,getViewData:()=>value,setViewData:(text:string)=>{value=text;},getMode:()=>'source',requestSave:()=>{},save:async()=>{}};
 const app={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},workspace:{getActiveFile:()=>file,getActiveViewOfType:()=>view,getLeavesOfType:()=>[{view}]},vault:{adapter:{getFullPath:(path:string)=>'/vault/'+path},getName:()=>'Synthetic',getFileByPath:()=>file,read:async()=>value}};
 const plugin=new module.exports.default();
 const manager=new module.exports.InlineChatManager(app,'jobs');
 manager.prepare=async()=>{};
 plugin.app=app;
 plugin.inlineChat=manager;
 plugin.sendPreviews={preparing:()=>()=>{},begin:()=>()=>{},hide:()=>{}};
 const bindingRequest={id:responseId,vaultId:'vault-1',notePath:file.path,threadId,projectId:'p',threadEnvironmentId:'env-1',finalAnswerFormat:'formatted'};
 plugin.settings={vaultId:'vault-1',pending:[],directProjects:[],paired:[{id:'conn',environmentId:'env-1',url:'https://synthetic.example'}],noteThreads:[],folderLinks:[],vaultLocations:[],inlineStreaming:{enabled:true,keepIntermediate:false},threadTitleGeneration:'note-name',responseBindings:{[responseId]:{request:bindingRequest}}};
 plugin.deviceInline={localResponse:(id:string)=>id===responseId?{host:{environmentId:'env-1',workspaceRoot:'/vault',directory:'.obsidian/inline'},record:{request:bindingRequest,state:{turnId:'turn-1',status:'streaming',notePath:file.path}}}:undefined};
 plugin.preUploadNote=()=>{};
 let defaultStatus:'Idle'|'Running'='Idle';
 plugin.destinationContext=()=>({getNotePath:()=>file.path,getDefaultProjectKey:()=>'conn:p',getProjectName:()=>'Project',getTargetDescription:()=>'Project',getProjectChoices:()=>[],getDefaultThread:()=>threadId,getDefaultDestination:async()=>({label:'Cached idle thread',threadId,projectKey:'conn:p',status:defaultStatus}),getModels:async()=>({selection:{instanceId:'p',model:'m'},models:[]})});
 plugin.chatTarget=async()=>({project:{id:'p',title:'P',workspaceRoot:'/',connectionId:'conn'},link:{id:'link'}});
 plugin.projectReadinessError=()=>undefined;
 plugin.connection=()=>({transport:'direct',host:'direct',url:'https://synthetic.example',connectionId:'conn',environmentId:'env-1'});
 plugin.assertNoteMode=async()=>{};
 plugin.sessionFor=async()=>({token:'tok',expiresAt:Date.now()+600_000,environmentId:'env-1'});
 plugin.vaultConnection=()=>undefined;
 plugin.requestTitle=async()=>'Cached idle thread';
 plugin.prepareImages=async(markdown:string)=>({markdown,attachments:[]});
 let liveThreadReads=0,liveStatus:'running'|'idle'='running';
 plugin.readChatThread=async()=>{liveThreadReads++;return {id:threadId,projectId:'p',title:'Cached idle thread',session:{status:liveStatus,...(liveStatus==='running'?{activeTurnId:'turn-1'}:{})}};};
 plugin.recordSendFailure=()=>{};
 plugin.save=async()=>{};
 const dispatched:any[]=[];
 plugin.dispatch=async(request:any)=>{dispatched.push(request);return threadId;};

 plugin.openAsk(file,'',{editor,view});
 const composer=plugin.composerPanel;
 await composer.tab.ready;
 await composer.tab.modelReady;
 const toggle=Array.from(composer.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>el.getAttribute('aria-label')==='Insert Note.md contents into composer')!;
 assert.ok(toggle&&!toggle.disabled,'cached Idle destination allows entering inline-note mode');
 toggle.click();
 await new Promise(resolve=>setImmediate(resolve));
 composer.field.value='# Secret Note\n\nKeep this public line.\n\nUser ask';
 composer.field.dispatchEvent(new window.Event('input'));
 // Reopening after the live refusal sees getDefaultDestination report Running while the run is still active.
 defaultStatus='Running';
 await composer.choose();

 assert.equal(liveThreadReads,1,'must read live thread in prepareNoteSteering');
 assert.equal(dispatched.length,0,'live running thread must reject before dispatch');
 assert.equal(plugin.settings.pending.length,0,'failed preparation must not leave a pending request');
 assert.equal(value,initialDoc,'must not echo the inline note or create a steering bubble');
 assert.ok(notices.some(text=>/Steering a running thread cannot send inline note contents/.test(text)),`must show actionable running-thread notice; got: ${notices.join(' | ')}`);
 // Confirmed refusal reopens the same inline-note composer; even when getDefaultDestination returns Running, edited text stays in inline mode.
 assert.equal(composer.opened,true,'same inline composer must reopen after confirmed refusal');
 await composer.tab.ready;
 assert.equal(composer.field.value,'# Secret Note\n\nKeep this public line.\n\nUser ask');
 const reopenedToggle=Array.from(composer.contentEl.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(el=>el.getAttribute('aria-label')==='Send note as attachment (Note.md)')!;
 assert.ok(reopenedToggle&&reopenedToggle.dataset.inlineNote==='true'&&!reopenedToggle.disabled,'reopened composer must keep inline-note mode active and chip clickable even when destination reports Running');
 // Retrying while still Running refuses without exiting inline-note mode.
 await composer.choose();
 assert.equal(dispatched.length,0,'still-running retry must not dispatch');
 assert.equal(reopenedToggle.dataset.inlineNote,'true','still-running retry must keep inline-note mode active');
 // Once the thread goes idle, Send re-checks the destination and dispatches with zero attachments.
 defaultStatus='Idle';
 liveStatus='idle';
 await composer.choose();
 assert.equal(dispatched.length,1,'retry after idle must dispatch');
 assert.equal(dispatched[0].attachments,undefined,'retry must send zero attachments so removed lines are not re-attached');
 assert.ok(dispatched[0].prompt.includes('Keep this public line.'));
 assert.equal(dispatched[0].prompt.includes('Remove this secret line.'),false,'removed lines must stay absent on retry');
 manager.dispose();

 // 2. Direct dispatch rejects a live running thread before saving a plan when no local steering block exists.
 let saves=0,dispatches=0;
 const directRequest:any={id:randomUUID(),project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url:'https://synthetic.example',environmentId:'env-1',host:'direct'},title:'Cached idle thread',prompt:'# Secret Note\n\nUser ask',threadId,jobOptions:resolveJobOptions({enabled:true},{inlineNote:true,inlineUserPrompt:'User ask'})};
 const directApi:any=async(path:string)=>{
  if(path.includes('controlOnly'))return {thread:{id:threadId,projectId:'p',title:'Cached idle thread',session:{status:'running',activeTurnId:'turn-1'}}};
  dispatches++;return {sequence:1};
 };
 await assert.rejects(sendDirect(directRequest,undefined,async()=>{saves++;},undefined,{api:directApi,origin:'https://synthetic.example'} as any),error=>{
  assert.match(String(error),/running.*inline note contents/i);
  assert.doesNotMatch(String(error),/choose another thread/i);
  return true;
 });
 assert.equal(directRequest.directPlan,undefined,'must reject before constructing or saving directPlan');
 assert.equal(saves,0,'must not persist a plan for a rejected inline-note send');
 assert.equal(dispatches,0,'must not dispatch a turn to a running thread');
});

const refusals=(results:any[])=>Array.from(results).filter((result:any)=>result.error!==undefined) as any[],refused=(results:any[])=>refusals(results).map(result=>result.item);

async function severalFixture(document:string,selected=''){
 const h=await fixture(document),manager=new h.exports.InlineChatManager(h.app,'jobs'),data=loadSmartSend(undefined),sent:any[]=[],steering:any[]=[],stored:Record<string,unknown>={},failing=new Map<string,Error>(),accepted:Array<(request:any)=>void>=[];
 manager.prepare=async()=>{};h.app.loadLocalStorage=((key:string)=>stored[key]) as any;h.app.saveLocalStorage=((key:string,value:unknown)=>{stored[key]=value;}) as any;
 Object.assign(h.plugin,{inlineChat:manager,sendPreviews:{preparing:()=>()=>{},begin:()=>()=>{},hide:()=>{}},preUploadNote:()=>{},smartData:()=>data,assertNoteMode:async()=>{},projectReadinessError:()=>undefined,folderLinkIntent:()=>({}),readChatThread:async()=>({title:'Existing'}),
  destinationContext:()=>({getNotePath:()=>h.file.path,getDefaultThread:()=>undefined,getDefaultProjectKey:()=>'project',getProjectName:()=>'Project'}),connection:()=>({connectionId:'connection',environmentId:'environment'}),
  chatTarget:async(_path:string,_preferred:unknown,_ignore:boolean,key:string)=>({project:{id:key,title:key,workspaceRoot:'/'+key,connectionId:''},link:{}}),
  prepareImages:async(markdown:string)=>({markdown,attachments:[]}),prepareNoteSteering:async(...args:any[])=>{steering.push(args[3]);return false;},
  dispatch:async(request:any,quiet:boolean)=>{
   const id=request.threadId??'created';sent.push({id,quiet,request});
   const error=failing.get(id);if(error)throw error;
   h.plugin.rememberNoteThread(request.noteThread,id);accepted.shift()?.(request);return id;
  }});
 h.plugin.settings.pending=[];if(selected)h.select(document.indexOf(selected),document.indexOf(selected)+selected.length);
 h.plugin.openAsk(h.file,selected,{editor:h.editor,view:h.view});
 const thread=(id:string,prompt='Compare')=>({prompt,text:prompt,projectKey:'project',options:jobOptions,destination:{threadId:id,projectKey:'project',label:'Thread '+id}}),fresh={prompt:'Compare',text:'Compare',projectKey:'other',options:jobOptions,titleSuffix:'Sol · other'};
 return {...h,sent,steering,failing,accepted,thread,fresh,stored,previous:()=>h.plugin.noteThread(h.file.path)?.threadId,send:async(sends:any[])=>{const results:any[]=[];await h.plugin.composerPanel.host.sendToSeveral(sends,sends.map(item=>item.prompt),(result:any)=>results.push(result));return results;},block:(index:number)=>h.value().indexOf(`t3-inline:start:${sent[index].request.id}`)};
}
test('several threads get the same prompt and note; no earlier reply enters a later message',async()=>{
 const document='First paragraph.\n\nLater paragraph.',h=await severalFixture(document);
 const results=await h.send([h.thread('a'),h.fresh,h.thread('c')]);assert.deepEqual(Array.from(results,(result:any)=>[result.error,result.thread.threadId,result.thread.projectKey,result.thread.label]),[[undefined,'a','project','Existing'],[undefined,'created','other','Note · Sol · other'],[undefined,'c','project','Existing']]);
 assert.deepEqual(h.sent.map(item=>[item.id,item.request.project.id,item.quiet]),[['a','project',true],['created','other',true],['c','project',true]]);
 assert.equal(new Set(h.sent.map(item=>item.request.id)).size,3);
 for(const {request} of h.sent){assert.equal(request.prompt,h.sent[0].request.prompt);assert.match(request.prompt,/^Compare/);assert.equal(request.attachments[0].text,document);assert.equal(request.draft,'Compare');}
 assert.ok(document.length<h.block(0)&&h.block(0)<h.block(1)&&h.block(1)<h.block(2),'replies follow the note in list order');
 assert.equal(h.previous(),'a','the next normal send continues the first thread');assert.deepEqual(h.sent.map(item=>item.request.title),['Existing','Note · Sol · other','Existing'],'a new thread has a title of its own');
});
test('replies to a selection keep list order below it when one reply is saved and another send fails',async()=>{
 const h=await severalFixture('First paragraph.\n\nLater paragraph.','First paragraph.');h.failing.set('b',Error('Synthetic refusal.'));
 h.accepted.push(request=>{
  // A saved reply is ordinary note text: its markers are gone before the next send.
  const end=`<!-- t3-inline:end:${request.id} -->`,from=h.value().indexOf(`<!-- t3-inline:start:${request.id} -->`);h.editor.replaceRange('Saved answer A',from,h.value().indexOf(end)+end.length);
 });
 const failed=refusals(await h.send([h.thread('a'),h.thread('b'),h.thread('c'),h.fresh]));
 assert.deepEqual(Array.from(failed,(failure:any)=>[failure.item.destination.threadId,failure.unconfirmed]),[['b',false]]);assert.match(failed[0].error,/Synthetic refusal\./);assert.deepEqual(h.sent.map(item=>item.id),['a','b','c','created']);
 const at=[h.value().indexOf('First paragraph.'),h.value().indexOf('Saved answer A'),h.block(2),h.block(3),h.value().indexOf('Later paragraph.')];
 assert.deepEqual([...at].sort((a,b)=>a-b),at);assert.ok(at.every(offset=>offset>=0));assert.equal(h.block(1),-1,'a refused send leaves no reply block');
 assert.ok(h.steering.every(context=>context.referenceSelection===true),'the selected text stays in the note for the next thread');
 assert.equal(h.previous(),'a');
 h.failing.clear();assert.equal(refusals(await h.send(refused(failed))).length,0,'the first replies do not stop a second send for the same selection');
 assert.ok(h.block(3)<h.block(4)&&h.block(4)<h.value().indexOf('Later paragraph.'),'the second send goes below the first replies');
});
test('a second send to a failed thread has the note from before the first replies',async()=>{
 const document='First paragraph.',h=await severalFixture(document);h.failing.set('b',Error('Synthetic refusal.'));
 const failed=await h.send([h.thread('a'),h.thread('b'),h.thread('c')]);h.failing.clear();assert.equal(refusals(await h.send(refused(failed))).length,0);
 assert.equal(h.sent[3].id,'b');assert.equal(h.sent[3].request.attachments[0].text,document);assert.ok(h.block(2)<h.block(3));
 assert.equal(h.previous(),'a','the next normal send continues the first thread');
});
test('after a send that no thread accepted, the next one has the current note',async()=>{
 const h=await severalFixture('First paragraph.');h.failing.set('a',Error('Offline.'));h.failing.set('b',Error('Offline.'));
 const failed=await h.send([h.thread('a'),h.thread('b')]);assert.equal(failed.length,2);h.failing.clear();
 h.editor.replaceRange('Corrected paragraph.',0,'First paragraph.'.length);const corrected=h.value();await h.send(refused(failed));
 assert.deepEqual(h.sent.slice(2).map(item=>item.request.attachments[0].text),[corrected,corrected]);assert.ok(h.block(2)<h.block(3));
});
test('a selection that no thread accepted can be sent again, but not after it changed',async()=>{
 const h=await severalFixture('First paragraph.\n\nLater paragraph.','First paragraph.'),both=[h.thread('a'),h.thread('b')];
 h.failing.set('a',Error('Waiting for approval.'));h.failing.set('b',Error('Waiting for approval.'));
 assert.equal(refusals(await h.send(both)).length,2);assert.equal(refusals(await h.send(both)).length,2);h.failing.clear();
 h.editor.replaceRange('Changed',0,'First'.length);await assert.rejects(h.send(both),/selected text moved or changed/);assert.equal(h.sent.length,4,'a changed selection is not sent');
 h.editor.replaceRange('First',0,'Changed'.length);assert.equal(refusals(await h.send(both)).length,0);
 assert.ok(h.value().indexOf('First paragraph.')<h.block(4)&&h.block(4)<h.block(5)&&h.block(5)<h.value().indexOf('Later paragraph.'),'the replies stay below the selected text');
});
test('another prompt from the same composer has the current note and its own first thread',async()=>{
 const h=await severalFixture('First paragraph. Private line.');h.failing.set('b',Error('Synthetic refusal.'));
 await h.send([h.thread('a'),h.thread('b')]);h.editor.replaceRange('',h.value().indexOf(' Private line.'),h.value().indexOf(' Private line.')+' Private line.'.length);
 const current=h.value();assert.equal(refusals(await h.send([h.thread('d','Something else'),h.thread('e','Something else')])).length,0);
 assert.deepEqual(h.sent.slice(2).map(item=>item.request.attachments[0].text),[current,current]);
 assert.equal(h.previous(),'d','the next normal send continues the first thread of the new list');assert.ok(h.block(0)<h.block(2)&&h.block(2)<h.block(3));
});
test('a missing delivery receipt is told apart from a refusal',async()=>{
 const h=await severalFixture('Note text.');h.plugin.failRequest=async()=>{};h.failing.set('b',new h.exports.RequestDeliveryError('T3 did not confirm delivery.',true,true));
 const results=await h.send([h.thread('a'),h.thread('b')]);assert.deepEqual(Array.from(results,(result:any)=>[result.item.destination.threadId,result.thread?.threadId,result.unconfirmed]),[['a','a',undefined],['b',undefined,true]]);
});
test('threads with their own prompts have the same note; a retry has it again only for the same prompt',async()=>{
 const document='First paragraph.',h=await severalFixture(document);h.failing.set('b',Error('Offline.'));h.failing.set('c',Error('Offline.'));
 const failed=refused(await h.send([h.thread('a','One'),h.thread('b','Two'),h.thread('c','Three')]));h.failing.clear();
 assert.deepEqual(h.sent.map(item=>[item.request.prompt.split('\n')[0],item.request.attachments[0].text]),[['One',document],['Two',document],['Three',document]]);
 const current=h.value();failed[1].prompt='Three, edited';await h.send(failed);
 assert.deepEqual(h.sent.slice(3).map(item=>item.request.attachments[0].text),[document,current]);assert.equal(h.previous(),'a');
});
test('a provider command of one thread keeps its place among the replies',async()=>{
 const h=await severalFixture('First paragraph.\n\nLater paragraph.','First paragraph.'),command={...h.thread('b','/compact'),options:{...jobOptions,providerCommand:'compact'}};
 assert.equal(refusals(await h.send([h.thread('a'),command,h.thread('c')])).length,0);
 assert.match(h.sent[1].request.prompt,/^\/compact/);assert.equal(h.sent[1].quiet,true);assert.ok(h.block(0)<h.block(1)&&h.block(1)<h.block(2)&&h.block(2)<h.value().indexOf('Later paragraph.'));
});
test('a running reply as the first tab belongs to the group: it is continued, and the selected text stays in the note',async()=>{
 const responseId=randomUUID(),h=await severalFixture('Selected text.\n\n'+initialRegion(responseId).text,'Selected text.'),contexts:any[]=[];
 const request={threadId:'live',projectId:'project',threadEnvironmentId:'environment',notePath:h.file.path,finalAnswerFormat:'raw-markdown'},project={id:'project',title:'project',workspaceRoot:'/project',connectionId:''};
 Object.assign(h.plugin,{deviceInline:{localResponse:(id:string)=>id===responseId?{host:{},record:{request,state:{turnId:'turn-1',notePath:h.file.path}}}:undefined},recoveryProject:async()=>project,projectForKey:async()=>project,sameMachineProject:()=>true,checkRecoveryBlock:async()=>{},titlePreparation:()=>undefined,
  readChatThread:async()=>({id:'live',title:'Existing',session:{status:'running',activeTurnId:'turn-1'}}),
  prepareNoteSteering:async(sent:any,_path:string,_prompt:string,context:any)=>{contexts.push(context);if(sent.threadId==='live')sent.inlineSteering={jobId:responseId};return false;}});
 const live=h.thread('live');assert.deepEqual(refusals(await h.send([{...live,destination:{...live.destination,responseId}},h.fresh])).map(result=>result.error),[]);
 assert.deepEqual(h.sent.map(item=>[item.id,item.quiet,item.request.draft]),[['live',true,'Compare'],['created',true,'Compare']]);assert.equal(h.previous(),'live','the next normal send continues the first tab');
 assert.deepEqual(contexts.map(context=>context.referenceSelection),[true,true]);
});
const composerOf=(h:any,file=h.file,extra={},question?:any)=>{h.plugin.openAsk(file,'',{editor:h.editor,view:h.view,...extra},question);return h.plugin.composerPanel;};
const prompts=(composer:any)=>Array.from(composer.tabs,(tab:any)=>tab.text.prompt),saved=(h:any,path=h.file.path)=>{const value=h.stored['send-to-t3-code-composer-v1:'+path];return value?Array.from(value.tabs,(tab:any)=>tab.text):undefined;};
/** Closes the composer with these texts, one for each tab. */
const closeWith=(composer:any,...texts:string[])=>{
 if(texts.length>1)composer.locked=false;
 composer.tabs=texts.map((prompt,index)=>({...composer.tabs[index]??composer.tab,text:{...composer.tab.text,prompt}}));composer.tab=composer.tabs[0];composer.field={value:texts[0]};composer.drawnTab=composer.tab;composer.close();
};
test('each note has its own composer, which follows the note and ends with it',async()=>{
 const h=await severalFixture('Note text.'),other={path:'Other.md',extension:'md'};
 closeWith(composerOf(h),'First','Second');assert.deepEqual(saved(h),['First','Second']);
 const next=composerOf(h,other);assert.deepEqual(prompts(next),['']);closeWith(next,'For the other note');
 assert.deepEqual(prompts(composerOf(h)),['First','Second']);assert.deepEqual(prompts(composerOf(h,other)),['For the other note']);
 h.plugin.composers.move(h.file.path,'Folder/Renamed.md');assert.deepEqual(prompts(composerOf(h)),[''],'another note with the old name has none');assert.deepEqual(prompts(composerOf(h,{path:'Folder/Renamed.md',extension:'md'})),['First','Second']);
 h.plugin.composers.delete('Folder/Renamed.md');assert.equal(saved(h,'Folder/Renamed.md'),undefined);assert.deepEqual(prompts(composerOf(h,{path:'Folder/Renamed.md',extension:'md'})),['']);
});
test('a message that waits for T3 follows its note, and a new note with the old path does not get it',async()=>{
 const h=await severalFixture('Note text.'),request=(notePath:string)=>({id:notePath,noteThread:{notePath}}),first=request('Untitled.md');let saves=0;
 Object.assign(h.plugin,{waitingSends:{items:[first]},saveDeviceState:async()=>{saves++;}});h.plugin.settings.pending=[first,request('Other.md')];
 h.plugin.moveMessages('Untitled.md','Idea.md');const later=request('Untitled.md');h.plugin.settings.pending.push(later);
 assert.deepEqual(Array.from(h.plugin.settings.pending,(item:any)=>item.noteThread.notePath),['Idea.md','Other.md','Untitled.md']);assert.equal(saves,1);
 // The same words from the renamed note are the same message, so T3 does not get it twice.
 assert.deepEqual(['Idea.md','Untitled.md'].map(path=>h.plugin.sameDestination(first,path)),[true,false]);
});
test('a composer that opens again has the words without the inserted note',async()=>{
 const h=await severalFixture('Note text.'),first=composerOf(h),text=first.tab.text;Object.assign(text,{prompt:'Note text.\n\nWords',inlineNote:true,insertedNote:'Note text.'});first.field={value:text.prompt};first.drawnTab=first.tab;
 const next=composerOf(h);first.close();assert.deepEqual(prompts(next),['Words']);assert.deepEqual(saved(h),['Words']);
});
test('the text of an earlier version goes to one composer',async()=>{
 const h=await severalFixture('Note text.'),old='send-to-t3-code-chat-draft-v1',other={path:'Other.md',extension:'md'};
 h.stored[old]=['One','Two'];assert.deepEqual(prompts(composerOf(h,other)),['One\n\nTwo']);assert.equal(h.stored[old],null);assert.deepEqual(saved(h,'Other.md'),['One\n\nTwo']);
 assert.deepEqual(prompts(composerOf(h)),['']);h.stored[old]='Three';assert.deepEqual(prompts(composerOf(h,other)),['One\n\nTwo']);assert.equal(h.stored[old],'Three','it waits for a composer without a text');
});
test('a composer for one thread has the text of the open tab and leaves the tabs',async()=>{
 const h=await severalFixture('Selected text.\n\nMore.','Selected text.');closeWith(composerOf(h),'First','Second');
 h.plugin.agentEdits.set(h.file,{edit:{activity:{running:true}}});assert.deepEqual(prompts(composerOf(h)),['First'],'an Inline agent edit is running');h.plugin.agentEdits.delete(h.file);
 h.plugin.settings.threadNoteMode='one-to-one';const composer=composerOf(h);assert.deepEqual(prompts(composer),['First']);composer.field={value:'First, edited'};composer.drawnTab=composer.tab;composer.close();assert.deepEqual(saved(h),['First, edited','Second']);
 composer.tab.ready=Promise.resolve(h.thread('a').destination);composer.tab.target='default';draw(composer).field=undefined;await composer.choose();assert.deepEqual(h.sent.map(item=>item.request.draft),['First, edited']);assert.deepEqual(saved(h),['','Second']);
 h.plugin.settings.threadNoteMode='many-to-many';assert.deepEqual(prompts(composerOf(h)),['','Second']);
});
test('Answer opens the composer at the tab of the thread that asks',async()=>{
 const h=await severalFixture('Note text.'),ids=(composer:any)=>Array.from(composer.tabs,(tab:any)=>tab.target==='existing'?tab.destination.threadId:tab.target);
 const known=(threadId:string,selectedAt:string)=>({notePath:h.file.path,noteId:'note',projectId:'project',workspaceRoot:'/project',connectionId:'',environmentId:'environment',threadId,selectedAt});
 Object.assign(h.plugin.settings,{directProjects:[{id:'project',title:'Project',workspaceRoot:'/project'}],paired:[],threadNoteMode:'many-to-many',noteThreads:[known('b','2026-10-01T00:00:00Z'),known('a','2026-10-02T00:00:00Z')]});h.plugin.orderedPaired=()=>[];
 const open=new Set(['a','b']),questions={openQuestions:(threadId:string)=>open.has(threadId)?[{environmentId:'environment',threadId,requestId:'later'}]:[],isHidden:({threadId}:any)=>!open.has(threadId),isDismissed:()=>false,subscribe:()=>()=>{}};h.plugin.questions=questions;
 h.plugin.destinationContext=()=>({getNotePath:()=>h.file.path,getDefaultThread:()=>h.previous(),getDefaultProjectKey:()=>'project',getProjectName:()=>'Project'});
 const answer=(threadId:string)=>{h.plugin.openAsk(h.file,'',undefined,{target:{environmentId:'environment',threadId,requestId:'request'},notePath:h.file.path});return h.plugin.composerPanel;};
 h.plugin.composerPanel.close();let composer=answer('a');assert.deepEqual(ids(composer),['default'],'the usual thread of the note');composer.close();
 composer=answer('b');assert.deepEqual(ids(composer),['b']);assert.equal(composer.host.pendingQuestion('b').target.requestId,'request');assert.equal(composer.host.pendingQuestion('b').explicit,true);assert.equal(composer.host.pendingQuestion('a').target.requestId,'later');composer.close();
 composer=answer('a');assert.deepEqual(ids(composer),['b','a'],'a chosen thread stays');assert.equal(composer.tab,composer.tabs[1]);composer.close();
 composer=answer('b');assert.deepEqual(ids(composer),['b','a']);assert.equal(composer.tab,composer.tabs[0]);open.delete('b');assert.equal(composer.host.pendingQuestion('b'),undefined);assert.equal(composer.host.pendingQuestion('a').closeOnFinish,true);composer.close();
 h.plugin.composers.delete(h.file.path);composer=composerOf(h);composer.tab.text.prompt='Unsent';composer.close();composer=answer('b');assert.deepEqual(ids(composer),['default','b'],'an unsent text keeps its thread');assert.deepEqual(prompts(composer),['Unsent','']);composer.close();
 composer=answer('unknown');assert.deepEqual(ids(composer),['default'],'without the thread the question has a composer of its own');assert.deepEqual(Array.from((h.stored['send-to-t3-code-composer-v1:'+h.file.path] as any).tabs,(tab:any)=>tab.thread?.threadId),[undefined,'b']);
});
test('a thread that waits for an answer can be chosen but gets no message',async()=>{
 const h=await severalFixture('Note text.'),project={id:'project',title:'Project',workspaceRoot:'/project'},loads:any[]=[],read=(thread:any)=>{h.plugin.readChatThread=async()=>({title:'Existing',...thread});return h.plugin.readDestination(h.file.path,project,'a');};
 let known=0;h.plugin.questions={openQuestions:()=>Array(known),load:async(...args:any[])=>{loads.push(args);}};
 const waiting=(await read({hasPendingUserInput:true})).destination;assert.deepEqual([waiting.threadId,waiting.unavailable,waiting.waiting],['a',true,true]);assert.match(waiting.detail,/waiting for an answer/);assert.deepEqual(loads,[['environment','a']]);
 const idle=(await read({})).destination;assert.deepEqual([idle.unavailable,idle.waiting,loads.length],[undefined,undefined,1]);
 known=1;await read({});assert.equal(loads.length,2,'another client can have answered');await assert.rejects(read({hasPendingUserInput:true,hasPendingApprovals:true}),/waiting for approval/);assert.equal(loads.length,3,'its question can be answered');
});
test('Answer finds the tab by the thread that it will have, and an added tab shares the empty text',async()=>{
 const h=await severalFixture('Note text.'),known=(threadId:string)=>({notePath:h.file.path,noteId:'note',projectId:'project',workspaceRoot:'/project',connectionId:'',environmentId:'environment',threadId,selectedAt:'2026-10-01T00:00:00Z'});
 Object.assign(h.plugin.settings,{directProjects:[{id:'project',title:'Project',workspaceRoot:'/project'}],paired:[],threadNoteMode:'many-to-many',noteThreads:['a','b','c'].map(known)});h.plugin.orderedPaired=()=>[];
 h.plugin.questions={openQuestions:()=>[],isHidden:()=>false,isDismissed:()=>false,subscribe:()=>()=>{}};
 let usual='a',steering=false;h.plugin.destinationContext=()=>({steering,getNotePath:()=>h.file.path,getDefaultThread:()=>usual,getDefaultProjectKey:()=>'project',getProjectName:()=>'Project'});
 const answer=(threadId:string)=>{h.plugin.openAsk(h.file,'',undefined,{target:{environmentId:'environment',threadId,requestId:'request'},notePath:h.file.path});return h.plugin.composerPanel;},shown=(composer:any)=>[Array.from(composer.tabs,(tab:any)=>tab.destination?.threadId??tab.target),composer.tabs.indexOf(composer.tab)];
 /** The first tab steered a reply of thread a, and nothing was sent. */
 const steered=()=>{h.plugin.composerPanel.close();h.plugin.composers.delete(h.file.path);const composer=composerOf(h);closeWith(composer,'','');const [first,second]=composer.tabs;composer.locked=true;second.text=first.text;
  Object.assign(first,{target:'default',destination:{...h.thread('a').destination,responseId:'response'}});Object.assign(second,{target:'existing',chosen:true,destination:h.thread('c').destination});};
 steered();steering=true;let composer=answer('a');assert.deepEqual(shown(composer),[['a','c'],0],'the reply still runs');
 steered();steering=false;usual='b';composer=answer('b');assert.deepEqual(shown(composer),[['a','c','b'],2],'another thread is the usual one now');
 assert.equal(new Set(Array.from(composer.tabs,(tab:any)=>tab.text)).size,1,'the lock is closed');composer.close();
 steered();composer=composerOf(h);composer.tab.text.prompt='Next';composer.close();composer=answer('b');assert.deepEqual(prompts(composer),['Next','Next',''],'an unsent text does not go to the added tab');composer.close();
 h.plugin.composers.delete(h.file.path);composer=composerOf(h);composer.tab.kept={...composer.tab.text,prompt:'Set aside'};composer.close();composer=answer('c');assert.deepEqual(Array.from(composer.tabs,(tab:any)=>tab.kept?.prompt),['Set aside',undefined],'a text behind the lock stays');composer.close();
});
test('the default thread of a composer for one response is the thread of that response',async()=>{
 const h=await severalFixture('Note text.');Object.assign(h.plugin,{defaultNoProjectMachine:()=>undefined,noteThread:()=>({projectId:'project',environmentId:'environment',threadId:'usual'}),steeringDestination:(id:string)=>id==='response'?{record:{request:{threadId:'answering'}}}:undefined});
 delete h.plugin.destinationContext;const host=(responseId?:string)=>h.plugin.destinationContext({path:h.file.path},responseId?{editor:h.editor,view:h.view,responseId}:undefined);assert.deepEqual([host().getDefaultThread(),host('response').getDefaultThread(),host('ended').getDefaultThread()],['usual','answering',undefined]);
});
test('a question about one response uses its thread, not the tabs or an earlier choice',async()=>{
 const h=await severalFixture('Note text.'),open=(responseId?:string)=>composerOf(h,h.file,responseId?{responseId}:{}),targets=(composer:any)=>Array.from(composer.tabs,(tab:any)=>[tab.text.prompt,tab.target]);
 const composer=open();for(const tab of composer.tabs)Object.assign(tab,{target:'existing',chosen:true,destination:h.thread('a').destination});closeWith(composer,'First','Second');
 h.plugin.settings.threadNoteMode='many-to-many';assert.deepEqual(targets(open('response')).map(([prompt])=>prompt),['First']);assert.notEqual(targets(open('response'))[0][1],'existing');
 assert.deepEqual(targets(open()),[['First','existing'],['Second','existing']],'the tabs wait for the next composer');
});
test('a question about one response has no plus, and the note keeps its own composer',async()=>{
 const h=await severalFixture('Note text.'),plus=(responseId?:string)=>composerOf(h,h.file,responseId?{responseId}:{}).canAddTab();h.plugin.settings.threadNoteMode='many-to-many';
 const check=(kind:string)=>assert.deepEqual([plus('response'),plus()],[false,true],kind);check('no choice');
 const asked=composerOf(h,h.file,{responseId:'response'});Object.assign(asked.tab,{chosen:true,overrides:{interactionMode:'plan'}});closeWith(asked,'Not sent yet');assert.equal(composerOf(h).tab.overrides.interactionMode,'plan','the choice stays with its text');
 Object.assign(composerOf(h).tab,{target:'existing',chosen:true,destination:h.thread('a').destination});check('one chosen thread');
 closeWith(composerOf(h),'First','Second');check('tabs');assert.deepEqual(prompts(composerOf(h)),['First','Second']);
});
/** Sends from a real composer. The window of the fixture is not drawn. */
const draw=(composer:any)=>Object.assign(composer,{opened:true,open(){this.opened=true;},close(){this.opened=false;}});
const sendTabs=async(composer:any,...tabs:any[])=>{
 draw(composer);if(tabs.length)Object.assign(composer,{tabs,tab:tabs[0],locked:false});await composer.sendTabs();
 return prompts(composer);
};
const tabOf=(h:any,id:string,prompt:string,note?:string)=>({projectKey:'project',target:'existing',destination:h.thread(id).destination,ready:Promise.resolve(h.thread(id).destination),overrides:{},models:[],text:{prompt,inlineNote:note!==undefined,insertedNote:note??null}});
test('sent texts leave their tabs, and a text that waits stays',async()=>{
 const h=await severalFixture('Note body.'),composer=composerOf(h);h.failing.set('c',Error('Offline.'));
 assert.deepEqual(await sendTabs(composer,tabOf(h,'a','Note body.','Note body.'),tabOf(h,'b','Two'),tabOf(h,'c','Three')),['','','Three']);
 assert.deepEqual(h.sent.map(item=>[item.id,item.request.draft]),[['a','Note body.'],['b','Two'],['c','Three']]);assert.equal(composer.opened,true);assert.deepEqual(saved(h),['','','Three']);
});
test('a tab that could not send yet has the note from before the first replies',async()=>{
 const document='First paragraph.',h=await severalFixture(document),composer=composerOf(h),waits=tabOf(h,'b','Two'),{ready}=waits;waits.ready=Promise.resolve({label:'Thread b',unavailable:true,detail:'Offline.'} as any);
 assert.deepEqual(await sendTabs(composer,tabOf(h,'a','One'),waits),['','Two']);assert.deepEqual(h.sent.map(item=>item.id),['a']);
 waits.ready=ready;await sendTabs(composer);assert.deepEqual(h.sent.map(item=>[item.id,item.request.prompt.split('\n')[0],item.request.attachments[0].text]),[['a','One',document],['b','Two',document]]);
 assert.equal(h.previous(),'a','the next normal send continues the first thread');assert.deepEqual(saved(h),['','']);
});
test('the command palette has a text of its own',async()=>{
 const h=await severalFixture('First paragraph.\n\nLater paragraph.');h.plugin.recoverSmartReplies=async()=>{};closeWith(composerOf(h),'Explain further','Second');
 for(const smart of [false,true]){
  h.plugin.settings.smartSendEnabled=smart;h.plugin.savePaletteDraft('Explain further');assert.equal(h.plugin.paletteDraft(),'Explain further');
  await h.plugin.openPaletteAction('Explain further','',false,{file:h.file,editor:{view:h.view,editor:h.editor}});assert.equal(h.plugin.paletteDraft(),'');assert.equal(h.stored[paletteKey],null);
 }
 assert.equal(h.sent.length,2);assert.deepEqual(saved(h),['Explain further','Second']);
});
test('the next reply goes below live, edited and removed replies',async()=>{
 const h=await fixture(),{nextReplyOffset,rememberReply}=h.exports,first=randomUUID(),second=randomUUID(),group={ids:[] as string[]};
 assert.equal(nextReplyOffset('Text',group),undefined);
 const below='Below the selection.',document='Selection\n'+initialRegion(first).text+below;rememberReply(document,first,group);
 assert.equal(nextReplyOffset(document,group),document.length-below.length);
 const changed=document.replace(below,'Below the selection, edited.');
 assert.equal(nextReplyOffset(changed,group),changed.indexOf('Below'),'the block places the next reply after a change below it');
 const third='Selection\n'+initialRegion(first).text+initialRegion(second).text+below;rememberReply(third,second,group);
 assert.equal(nextReplyOffset(third,group),third.indexOf(below));
 const saved='Selection\nSaved\n\n';assert.equal(nextReplyOffset(saved+below,group),saved.length);
 assert.equal(nextReplyOffset(saved+'New words. '+below,group),(saved+'New words. '+below).length,'a line that changed is not split');
 const last={ids:[] as string[]},end='Text\n'+initialRegion(first).text;rememberReply(end,first,last);
 assert.equal(nextReplyOffset(end+'Added later.',last),end.length,'text that was added at the end stays below');
 assert.throws(()=>nextReplyOffset('Text\nSaved\n\n```js\nopen',last),/code fence/);
 assert.equal(nextReplyOffset('Selection\nSaved\n\nOther text',group),'Selection\nSaved\n\nOther text'.length,'without any trace the reply goes to the end of the note');
});
