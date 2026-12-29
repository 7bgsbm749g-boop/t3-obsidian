import {confirmSmartSend,loadSmartSend,prepareSmartSend,rememberResponse,smartDestination} from '../src/notes/smart-send';
import {applyThreadItem} from '../src/conversations/inline-thread';
import {updateResponseBindingData} from '../src/responses/response-binding-data';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {randomUUID} from 'node:crypto';
import {indexedDB,IDBObjectStore} from 'fake-indexeddb';
async function harness(initial:any,deviceId=randomUUID(),globals:Record<string,unknown>={}){
  let current=initial,saves=0,local:any={deviceId};
  const notices:Array<{message:string}>=[],layoutReady:Array<()=>void>=[];
  class Notice {constructor(message:string){notices.push({message});}}
  class TFile {constructor(public path='') {}}
  class Base{}
  class Plugin {
    app={loadLocalStorage:()=>local,saveLocalStorage:(_:string,value:any)=>{local=value;},workspace:{onLayoutReady:(cb:()=>void)=>{layoutReady.push(cb);},on:()=>({}),getActiveViewOfType:()=>undefined,getLeavesOfType:()=>[]},vault:{configDir:'.obsidian',getAbstractFileByPath:(_path:string)=>null as any,adapter:{exists:async()=>true,read:async()=>'',mkdir:async()=>{},write:async()=>{}}}};
    async loadData(){return current;}
    async saveData(value:any){current=value;saves++;}
    addSettingTab(){}registerEvent(){}addCommand(){}register(_cleanup:()=>void){}
  }
  const api={Plugin,TFile,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice};
  const module=await loadPlugin(api,{indexedDB,setTimeout,clearTimeout,...globals});
  const plugin=new module.exports.default();await plugin.onload();
  return {plugin,TFile,deviceId,notices,layoutReady,saves:()=>saves,current:()=>current,setCurrent:(value:any)=>{current=value;}};
}

async function noteRoutingHarness(){
  const h=await harness({vaultId:randomUUID()}),p=h.plugin;
  const project={id:'project',title:'Synthetic project',workspaceRoot:'/synthetic/project',connectionId:'connection'};
  const notePath='Synthetic/Discussion.md',threadId='previous-thread';
  p.app.vault={adapter:{}};
  p.settings.directProjects=[project];p.settings.paired=[{id:'connection',name:'Synthetic machine',url:'https://synthetic.invalid',environmentId:'environment'}];
  const data=loadSmartSend(undefined),plan=await prepareSmartSend(data,notePath,smartDestination('environment',project.id,threadId),'Original request.');
  p.settings.smartSend=data;
  const request={id:randomUUID(),project,connection:{connectionId:'connection',environmentId:'environment'},noteThread:p.noteThreadIntent(notePath,project,{environmentId:'environment'}),smartSend:plan.capture};
  p.rememberStarted(request,threadId);
  p.settings.noteThreads[0].selectedAt='2026-01-01T00:00:00.000Z';
  await p.save();
  p.readChatThread=async(_connection:unknown,_project:unknown,id:string)=>({id,projectId:project.id,title:'Existing discussion'});
  const sends:Array<{threadId?:string;projectKey?:string;newThread:boolean;overrideKey?:string}>=[];
  p.sendNote=async(_file:unknown,threadId:string|undefined,projectKey:string|undefined,newThread:boolean,overrideKey:string|undefined)=>{sends.push({threadId,projectKey,newThread,overrideKey});};
  return {...h,notePath,threadId,request,sends};
}

function pauseIdentityPublication(plugin:any){
  let release!:()=>void,entered!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve;}),ready=new Promise<void>(resolve=>{entered=resolve;});
  plugin.publishVaultIdentity=async()=>{entered();await waiting;};
  return {ready,release};
}

test('a direct note send keeps its previous thread while a stale Sync settings refresh is waiting',async()=>{
  const h=await noteRoutingHarness(),p=h.plugin;
  const other={...p.settings.noteThreads[0],notePath:'Synthetic/Other.md',noteId:'a'.repeat(64),threadId:'remote-thread'};
  h.setCurrent({...h.current(),noteThreads:[other]});
  const pause=pauseIdentityPublication(p),refresh=p.onExternalSettingsChange();
  try{
    await pause.ready;
    await p.openNoteSend({path:h.notePath},false,null);
    assert.deepEqual(h.sends,[{threadId:h.threadId,projectKey:'connection:project',newThread:false,overrideKey:'connection:project'}]);
    assert.equal(p.noteThread('Synthetic/Other.md')?.threadId,other.threadId,'new remote links are available during the refresh');
  }finally{pause.release();await refresh;}
  assert.equal(h.current().noteThreads.some((entry:any)=>entry.threadId===h.threadId),true);
  assert.equal(h.current().noteThreads.some((entry:any)=>entry.threadId===other.threadId),true);
});

test('a send confirmed during a Sync settings refresh stays remembered after refresh and restart',async()=>{
  const h=await noteRoutingHarness(),p=h.plugin;
  h.setCurrent({...h.current(),noteThreads:[]});
  const pause=pauseIdentityPublication(p),refresh=p.onExternalSettingsChange();
  try{
    await pause.ready;
    p.rememberStarted({...h.request,id:randomUUID()},'newly-selected-thread');
  }finally{pause.release();await refresh;}
  assert.equal(p.noteThread(h.notePath)?.threadId,'newly-selected-thread');
  await p.openNoteSend({path:h.notePath},false,null);
  assert.equal(h.sends[0]?.threadId,'newly-selected-thread');assert.equal(h.sends[0]?.newThread,false);
  const restarted=await harness(h.current(),h.deviceId);
  assert.equal(restarted.plugin.noteThread(h.notePath)?.threadId,'newly-selected-thread');
});

test('established vault startup and device-only saves do not rewrite synced settings',async()=>{
  const h=await harness({vaultId:'vault'});
  assert.equal(h.saves(),0,'startup must not save an established shared file');
  h.plugin.settings.pending.push({id:'device-only'});await h.plugin.save();
  assert.equal(h.saves(),0,'device-local request state must not touch data.json');
  h.plugin.settings.threadTitleGeneration='always';await h.plugin.save();
  assert.equal(h.saves(),1,'an actual shared setting change is persisted');
});

test('closing settled chats requires an explicit saved opt-in and follows Sync',async()=>{
  for(const value of [undefined,false,'true',1,true]){
    const h=await harness(value===undefined?{vaultId:'vault'}:{vaultId:'vault',closeSettledChats:value});
    assert.equal(h.plugin.settings.closeSettledChats,value===true);assert.equal(h.saves(),0);
    h.plugin.settings.closeSettledChats=value!==true;await h.plugin.save();
    assert.equal(h.saves(),1,'the change alone is saved');assert.equal(h.current().closeSettledChats,value!==true);
    h.setCurrent({...h.current(),closeSettledChats:value===true});await h.plugin.onExternalSettingsChange();
    assert.equal(h.plugin.settings.closeSettledChats,value===true);
  }
});
test('legacy server background close allows one quick retry then throttles before access, and startup layout-ready defers while connecting',async()=>{
  let clock=10_000;
  const h=await harness({vaultId:'vault',closeSettledChats:true},undefined,{performance:{now:()=>clock}}),p=h.plugin;
  let accessCalls=0,shellCalls=0,failAccess=true,failShell=true;
  p.inlineThreadAccess=async()=>{
    accessCalls++;
    if(failAccess)throw Error('still connecting');
    return {origin:'https://legacy',api:Object.assign(async(path:string)=>{
      shellCalls++;
      if(failShell)throw Error('temporary failure');
      assert.equal(path,'/api/orchestration/shell');
      return {threads:[{id:'t1',settledOverride:'settled'},{id:'t2',settledOverride:null}]};
    },{capabilities:{}})};
  };
  const host=p.sidebarThreads.host;
  let uncapped=0;
  // Access failure does not burn the one quick retry.
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/still connecting/);
  assert.equal(accessCalls,1);assert.equal(shellCalls,0);
  failAccess=false;
  // First FULL_THREAD_LIST failure allows one quick retry.
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/temporary failure/);
  assert.equal(uncapped,1,'legacy server switches to uncapped on the first round');
  assert.equal(accessCalls,2);assert.equal(shellCalls,1);
  // Second consecutive FULL_THREAD_LIST failure arms the 295s performance.now throttle window.
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/temporary failure/);
  assert.equal(accessCalls,3);assert.equal(shellCalls,2);
  assert.equal(p.legacyCloseSettledAt.get('legacy-env')?.until,clock+295_000,'second failure arms exact 295s performance.now throttle window');
  // Throttled calls just before 295s short-circuit before inlineThreadAccess.
  clock+=294_000;
  assert.equal(await host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),undefined,'repeated failures obey 5-minute throttle');
  assert.equal(accessCalls,3,'throttled check skips inlineThreadAccess');assert.equal(shellCalls,2);
  // Advancing the monotonic clock past 295s expires the throttle; a successful read resets retry state and arms a new 295s window.
  clock+=1_000;
  failShell=false;
  const rows=await host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;});
  assert.equal(rows?.length,2,'legacy server reads allIds rather than capped ids');assert.equal(accessCalls,4);assert.equal(shellCalls,3);
  assert.equal(p.legacyCloseSettledAt.get('legacy-env')?.until,clock+295_000,'successful read arms exact 295s performance.now throttle window');
  clock+=294_000;
  assert.equal(await host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),undefined,'successful read throttles subsequent legacy checks');
  assert.equal(accessCalls,4,'post-success throttle skips inlineThreadAccess');assert.equal(shellCalls,3);
  // Advance past the post-success throttle naturally and verify success cleared retried so a later failure gets one quick retry again.
  clock+=1_000;failShell=true;
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/temporary failure/);
  assert.equal(shellCalls,4);
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/temporary failure/);
  assert.equal(shellCalls,5,'successful read cleared retried so a later transient failure gets one quick retry again');
  // A legacy server that keeps failing after a 295s throttle window expires re-arms the 295s window immediately without another quick retry.
  clock+=295_000;
  await assert.rejects(host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),/temporary failure/);
  assert.equal(shellCalls,6);
  assert.equal(await host.threadRows('legacy-env',['t1'],undefined,['t1','t2'],()=>{uncapped++;}),undefined,'continuously failing legacy server re-arms 295s throttle immediately');
  assert.equal(shellCalls,6);
  // Modern servers (shellThreadFamilies:true) use exact capped family reads, forward refused, never invoke onUncapped, clear prior legacy entries, and are never throttled.
  let modernAccess=0,modernUncapped=0;
  const familyCalls:string[]=[],refusedIds:string[]=[];
  p.legacyCloseSettledAt.set('modern-env',{until:0,retried:true});
  p.inlineThreadAccess=async(env:string)=>{
    assert.equal(env,'modern-env');modernAccess++;
    return {origin:'https://modern',api:Object.assign(async(path:string)=>{throw Error('unexpected shell read '+path);},{
      capabilities:{shellThreadFamilies:true},
      acquireUnaryRpc:async()=>({closed:false,close(){},call:async(tag:string,payload:any)=>{
        assert.equal(tag,'orchestration.getThreadFamily');
        familyCalls.push(payload.threadId);
        if(payload.threadId==='refused-id')throw Error('refused');
        return {threads:[{id:payload.threadId,settledOverride:null}]};
      }}),
    })};
  };
  const modernRows=await host.threadRows('modern-env',['t1'],(id:string)=>refusedIds.push(id),['t1','t2'],()=>{modernUncapped++;});
  assert.equal(modernRows?.length,1,'modern server returns exact family row');
  assert.deepEqual(familyCalls,['t1'],'modern server requests only capped ids via getThreadFamily, never allIds or FULL_THREAD_LIST');
  assert.equal(modernUncapped,0,'modern server never invokes onUncapped');
  assert.equal(p.legacyCloseSettledAt.has('modern-env'),false,'modern server clears legacy throttle entry');
  const modernRows2=await host.threadRows('modern-env',['refused-id'],(id:string)=>refusedIds.push(id),['refused-id','t2'],()=>{modernUncapped++;});
  assert.equal(modernRows2?.length,0);
  assert.equal(modernAccess,2,'modern server runs consecutive reads without 5-minute throttling');
  assert.deepEqual(familyCalls,['t1','refused-id']);
  assert.deepEqual(refusedIds,['refused-id'],'modern server forwards refused callback for failed family reads');
  assert.equal(modernUncapped,0);
  // onLayoutReady sets startupCloseSettledPending for both connecting=true and chatReadinessError(), then refreshMachines re-runs with recheck=true.
  const bgArgs:boolean[]=[];
  p.sidebarThreads.closeSettledInBackground=async(recheck=false)=>{bgArgs.push(recheck);};
  const startupReady=h.layoutReady.find((cb:()=>void)=>String(cb).includes('startupCloseSettledPending'));
  assert.ok(startupReady,'onload registers the closeSettled onLayoutReady callback');
  p.connecting=false;p.chatReadinessError=()=>'Not connected';p.startupCloseSettledPending=false;
  startupReady();
  assert.equal(p.startupCloseSettledPending,true,'onLayoutReady marks deferred startup check when chatReadinessError() is non-empty');
  assert.deepEqual(bgArgs,[],'onLayoutReady skips immediate check when not ready');
  p.chatReadinessError=()=>undefined;p.connecting=true;p.startupCloseSettledPending=false;
  startupReady();
  assert.equal(p.startupCloseSettledPending,true,'onLayoutReady marks deferred startup check while connecting');
  assert.deepEqual(bgArgs,[false],'onLayoutReady still runs immediate check for already-ready machines');
  p.initializeProjectCatalog=async()=>{};
  p.syncProjectSources=()=>{};
  await p.refreshMachines(true);
  assert.deepEqual(bgArgs,[false,true],'refreshMachines runs deferred startup check with recheck=true');
  assert.equal(p.startupCloseSettledPending,false);
});
test('automatic thread settlement requires an explicit saved opt-in on startup and Sync refresh',async()=>{
  for(const value of [undefined,false,'true',1,true]){
    const initial=value===undefined?{vaultId:'vault'}:{vaultId:'vault',autoSettleThreads:value};
    const h=await harness(initial);
    assert.equal(h.plugin.settings.autoSettleThreads,value===true);
    assert.equal(h.saves(),0,'loading a default must not rewrite synced settings');
    h.plugin.settings.threadTitleGeneration='always';await h.plugin.save();
    assert.equal(h.current().autoSettleThreads,value===true);
    const restarted=await harness(h.current());assert.equal(restarted.plugin.settings.autoSettleThreads,value===true);
    h.setCurrent({...h.current(),autoSettleThreads:true});await h.plugin.onExternalSettingsChange();
    assert.equal(h.plugin.settings.autoSettleThreads,true);
    h.plugin.settings.settlementJobs.push({requestId:'pending'});
    const incoming={...h.current()};delete incoming.autoSettleThreads;h.setCurrent(incoming);
    await h.plugin.onExternalSettingsChange();
    assert.equal(h.plugin.settings.autoSettleThreads,false);assert.equal(h.plugin.settings.settlementJobs.length,0);
  }
});

test('disabled automatic settlement does not restore device jobs or settle a new send',async()=>{
  const h=await harness({vaultId:'vault',autoSettleThreads:true});
  h.plugin.settings.settlementJobs.push({requestId:'pending',messageId:'message',threadId:'thread',projectId:'project',connection:{host:'',transport:'direct',environmentId:'environment'}});await h.plugin.saveDeviceState();
  const enabled=await harness(h.current(),h.deviceId);assert.equal(enabled.plugin.settings.settlementJobs.length,1);
  const restarted=await harness({vaultId:'vault'},h.deviceId);
  assert.equal(restarted.plugin.settings.settlementJobs.length,0);
  restarted.plugin.rememberSettlement({connection:{}},'thread');
  assert.equal(restarted.plugin.settings.settlementJobs.length,0);
});

for(const queued of [false,true])for(const missing of [false,true])test(`a shared save adopting disabled settlement discards persisted jobs (queued=${queued}, missing=${missing})`,async()=>{
  const h=await harness({vaultId:'vault',autoSettleThreads:true});
  h.plugin.settings.pending.push({id:'keep-device-work',project:{id:'p',title:'P',workspaceRoot:'/'},title:'Old note',prompt:'Keep me',connection:{transport:'direct',host:'direct'}});
  h.plugin.settings.settlementJobs.push({requestId:'old',messageId:'message',threadId:'thread',projectId:'project',connection:{transport:'direct',environmentId:'environment'}});
  await h.plugin.saveDeviceState();
  const incoming={...h.current(),autoSettleThreads:false};if(missing)delete incoming.autoSettleThreads;h.setCurrent(incoming);
  h.plugin.settings.threadTitleGeneration='always';
  const saving=h.plugin.save();if(queued)await Promise.all([saving,h.plugin.save()]);else await saving;
  assert.equal(h.plugin.settings.autoSettleThreads,false);
  assert.equal(h.current().autoSettleThreads,false);
  assert.equal(h.plugin.settings.settlementJobs.length,0,'the save must clear jobs without waiting for a separate Sync refresh');
  assert.equal(h.plugin.settings.pending[0]?.id,'keep-device-work','clearing settlement must preserve unrelated device work');
  const restarted=await harness({...h.current(),autoSettleThreads:true},h.deviceId);
  assert.equal(restarted.plugin.settings.settlementJobs.length,0,'re-enabling on another device must not restore old jobs');
});

test('saved job changes and reply completion drive settlement without waiting for a timer',async()=>{
  const h=await harness({vaultId:'vault',autoSettleThreads:true}),synced:unknown[][]=[],wakes:Array<string|undefined>=[];
  h.plugin.settlementEvents={sync:(jobs:unknown[])=>synced.push([...jobs]),wake:(id?:string)=>wakes.push(id)};
  const job={requestId:'pending',messageId:'message',threadId:'thread',projectId:'project',connection:{host:'',transport:'direct',environmentId:'environment'}};
  h.plugin.settings.settlementJobs.push(job);await h.plugin.save();assert.equal(synced.at(-1)?.[0],job);
  h.plugin.busy=true;h.plugin.busy=false;assert.deepEqual(wakes,[undefined]);
  h.plugin.deviceInline.io.localCompleted('binding','Note.md');assert.deepEqual(wakes,[undefined,'binding']);
  h.setCurrent({...h.current(),autoSettleThreads:false});await h.plugin.onExternalSettingsChange();assert.equal(synced.at(-1)?.length,0);
});

test('thread hiding leaves T3 unchanged by default and syncs explicit hide and show choices',async()=>{
  const h=await harness({vaultId:'vault'});assert.equal(h.plugin.settings.hideObsidianThreads,undefined);assert.equal(h.saves(),0);
  h.plugin.settings.threadTitleGeneration='always';await h.plugin.save();assert.equal(Object.hasOwn(h.current(),'hideObsidianThreads'),false);
  h.setCurrent({...h.current(),hideObsidianThreads:true});await h.plugin.onExternalSettingsChange();assert.equal(h.plugin.settings.hideObsidianThreads,true);
  await h.plugin.setThreadHiding(false);assert.equal(h.current().hideObsidianThreads,false);
  const restarted=await harness(h.current());assert.equal(restarted.plugin.settings.hideObsidianThreads,false);
});

test('project creation locations sync as complete machine/path choices and persist through restart',async()=>{
  const h=await harness({vaultId:'vault'});
  const locations=[{connectionId:'laptop',environmentId:'windows',parentPath:'C:\\Projects',selectedAt:'2026-10-20T12:00:00Z'}];
  h.setCurrent({...h.current(),projectCreationLocations:locations});await h.plugin.onExternalSettingsChange();
  assert.deepEqual(JSON.parse(JSON.stringify(h.plugin.settings.projectCreationLocations)),locations);
  h.plugin.settings.smartSendEnabled=true;await h.plugin.save();
  const restarted=await harness(h.current());assert.deepEqual(JSON.parse(JSON.stringify(restarted.plugin.settings.projectCreationLocations)),locations);
  h.plugin.settings.projectCreationLocations=[{connectionId:'vps',environmentId:'linux',parentPath:'/work',selectedAt:'2026-10-20T13:00:00Z'}];
  const newer=[{connectionId:'laptop',environmentId:'windows',parentPath:'D:\\Projects',selectedAt:'2026-10-20T14:00:00Z'}];
  h.setCurrent({...h.current(),projectCreationLocations:newer});await h.plugin.save();
  assert.deepEqual(JSON.parse(JSON.stringify(h.plugin.settings.projectCreationLocations)),newer);
});

test('shared saves preserve a disk folder link not edited in the local snapshot',async()=>{
  const h=await harness({vaultId:'vault'});
  const link={id:'link',folderPath:'Remote',projectId:'project',projectTitle:'Repository',connectionId:'c',workspaceRoot:'/repo',self:false};
  h.setCurrent({...h.current(),folderLinks:[link]});
  h.plugin.settings.threadTitleGeneration='always';await h.plugin.save();
  assert.deepEqual(JSON.parse(JSON.stringify(h.current().folderLinks)),[link]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.plugin.settings.folderLinks)),[link]);
});

test('rapid folder move and reverse move survive queued saves, a stale Sync file and restart',async()=>{
  const link={id:'link',folderPath:'Projects/Side/App',projectId:'project',projectTitle:'Repository',connectionId:'c',workspaceRoot:'/repo',self:false};
  const h=await harness({vaultId:'vault',folderLinks:[link]});
  const out=h.plugin.renameLinkedFolder('Projects/Side','Projects/Moved/Side');
  const back=h.plugin.renameLinkedFolder('Projects/Moved/Side','Projects/Side');
  await Promise.all([out,back]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.current().folderLinks)),[link]);
  const changes=JSON.parse(JSON.stringify(h.current().folderLinkChanges));
  assert.equal(changes.find((c:any)=>c.folderPath==='Projects/Side/App').link.projectId,'project');
  assert.equal(changes.find((c:any)=>c.folderPath==='Projects/Moved/Side/App').link,null);
  h.setCurrent({...h.current(),folderLinks:[{...link,folderPath:'Projects/Moved/Side/App'}],folderLinkChanges:[]});
  await h.plugin.onExternalSettingsChange();await h.plugin.save();
  const restarted=await harness(h.current(),h.deviceId);
  assert.deepEqual(JSON.parse(JSON.stringify(restarted.plugin.settings.folderLinks)),[link]);
});

test('external refresh preserves shared preferences but cannot reactivate retired note cleanup',async()=>{
  const h=await harness({vaultId:'vault'});
  h.setCurrent({...h.current(),inlineStreaming:{enabled:false,keepIntermediate:true,intermediateMode:'collapse',finalAnswerFormat:'raw-markdown'},vaultHost:{connectionId:'c',environmentId:'env',workspaceRoot:'/vault'},completion:{action:'archive',archiveFolder:'Remote'}});
  await h.plugin.onExternalSettingsChange();
  assert.equal(h.plugin.settings.inlineStreaming.keepIntermediate,true);assert.equal(h.plugin.settings.vaultHost.workspaceRoot,'/vault');
  h.plugin.settings.smartSendEnabled=true;await h.plugin.save();
  assert.equal(h.current().inlineStreaming.keepIntermediate,true);assert.equal(h.current().inlineStreaming.finalAnswerFormat,'raw-markdown');assert.equal(Object.hasOwn(h.current(),'completion'),false);
  assert.equal(Object.hasOwn(h.current().inlineStreaming,'enabled'),false);
});

for(const saved of [{enabled:false},{askT3:false,sendToT3:false}])test(`a saved ${Object.keys(saved)[0]} value of the retired stream setting no longer keeps replies out of the note`,async()=>{
  const h=await harness({vaultId:'vault',inlineStreaming:saved});
  assert.equal(h.plugin.inlineDefaults().enabled,true);assert.equal(h.plugin.inlineDefaults(false).enabled,false);assert.equal(h.saves(),0);
});

test('title generation defaults safely and follows synced settings without losing local edits',async()=>{
  const h=await harness({vaultId:'vault',threadTitleGeneration:'invalid'});
  assert.equal(h.plugin.settings.threadTitleGeneration,'untitled-only');
  h.setCurrent({...h.current(),threadTitleGeneration:'always'});
  await h.plugin.onExternalSettingsChange();
  assert.equal(h.plugin.settings.threadTitleGeneration,'always');
  h.plugin.settings.smartSendEnabled=true;await h.plugin.save();
  assert.equal(h.current().threadTitleGeneration,'always');
  h.plugin.settings.threadTitleGeneration='untitled-only';await h.plugin.save();
  const restarted=await harness(h.current());
  assert.equal(restarted.plugin.settings.threadTitleGeneration,'untitled-only');
});

test('concurrent distinct nested edits merge while a same-field conflict prefers disk',async()=>{
  const h=await harness({vaultId:'vault',inlineStreaming:{keepIntermediate:false,finalAnswerFormat:'formatted',intermediateMode:'remove'}});
  h.plugin.settings.inlineStreaming.finalAnswerFormat='raw-markdown';
  h.setCurrent({...h.current(),inlineStreaming:{keepIntermediate:true,finalAnswerFormat:'formatted',intermediateMode:'collapse'}});
  await h.plugin.save();
  assert.equal(h.current().inlineStreaming.keepIntermediate,true);assert.equal(h.current().inlineStreaming.intermediateMode,'collapse');assert.equal(h.current().inlineStreaming.finalAnswerFormat,'raw-markdown');
  h.plugin.settings.inlineStreaming.intermediateMode='keep';
  h.setCurrent({...h.current(),inlineStreaming:{...h.current().inlineStreaming,intermediateMode:'remove'}});
  await h.plugin.save();assert.equal(h.current().inlineStreaming.intermediateMode,'remove');assert.equal(h.plugin.settings.inlineStreaming.intermediateMode,'remove');
});

test('queued local saves preserve the latest intent even when it returns to the original value',async()=>{
  const h=await harness({vaultId:'vault'});
  h.plugin.settings.inlineStreaming.keepIntermediate=true;const first=h.plugin.save();
  h.plugin.settings.inlineStreaming.keepIntermediate=false;const second=h.plugin.save();
  await Promise.all([first,second]);assert.equal(h.current().inlineStreaming.keepIntermediate,false);assert.equal(h.plugin.settings.inlineStreaming.keepIntermediate,false);
});

test('UI folder edits and unlink tombstones survive stale Sync snapshots and accept newer remote edits',async()=>{
  const h=await harness({vaultId:'vault'}),stale={...h.current()};
  const link={id:'link',folderPath:'Notes',projectId:'project',projectTitle:'Repository',connectionId:'c',workspaceRoot:'/repo',self:false};
  h.plugin.settings.folderLinks=[link];await h.plugin.save();
  const created=h.current().folderLinkChanges[0];assert.equal(created.link.id,'link');
  h.setCurrent({...stale});await h.plugin.onExternalSettingsChange();
  assert.equal(h.current().folderLinks[0].id,'link');assert.equal(h.current().folderLinkChanges[0].id,created.id);
  await h.plugin.unlinkFolder('Notes');const removed=h.current().folderLinkChanges[0];assert.equal(removed.link,null);
  h.setCurrent({...stale,folderLinks:[link],folderLinkChanges:[created]});await h.plugin.onExternalSettingsChange();
  assert.equal(h.current().folderLinks.length,0);assert.equal(h.current().folderLinkChanges[0].id,removed.id);
  const replacement={...link,id:'new',projectTitle:'New repository'};
  const remote={folderPath:'Notes',id:'remote',at:new Date(Date.parse(removed.at)+1000).toISOString(),link:replacement};
  h.setCurrent({...h.current(),folderLinks:[replacement],folderLinkChanges:[remote]});await h.plugin.onExternalSettingsChange();
  assert.equal(h.plugin.settings.folderLinks[0].id,'new');
});

test('failed settings save does not publish a ghost folder mutation on the next refresh',async()=>{
  const h=await harness({vaultId:'vault'});
  const save=h.plugin.saveData;h.plugin.saveData=async()=>{throw Error('storage failure');};
  h.plugin.settings.folderLinks=[{id:'new',folderPath:'Notes',projectId:'p',projectTitle:'P',workspaceRoot:'/repo',connectionId:'c',self:false}];
  await assert.rejects(h.plugin.save(),/storage failure/);h.plugin.settings.folderLinks=[];
  h.plugin.saveData=save;await h.plugin.onExternalSettingsChange();
  assert.equal(h.plugin.settings.folderLinks.length,0);assert.equal(h.plugin.settings.folderLinkChanges.length,0);assert.equal(h.saves(),0);
});

test('a reloaded client restores its durable unlink record when Sync drops the change history',async()=>{
  const h=await harness({vaultId:'vault'});
  const link={id:'link',folderPath:'Notes',projectId:'project',projectTitle:'Repository',connectionId:'c',workspaceRoot:'/repo',self:false};
  h.plugin.settings.folderLinks=[link];await h.plugin.save();await h.plugin.unlinkFolder('Notes');
  const removed=h.current().folderLinkChanges[0];
  const restarted=await harness({vaultId:'vault',folderLinks:[link]},h.deviceId);
  assert.equal(restarted.current().folderLinks.length,0);
  assert.equal(restarted.current().folderLinkChanges[0].id,removed.id);assert.equal(restarted.saves(),1);
});

for(const format of [undefined,'formatted','raw-markdown','invalid'])test(`legacy final answer setting ${format} loads safely without corrupting data and new jobs use T3 style`,async()=>{
  const h=await harness({vaultId:'vault',inlineStreaming:{intermediateMode:'collapse',...(format?{finalAnswerFormat:format}:{})}});
  assert.equal(h.plugin.settings.inlineStreaming.finalAnswerFormat,format===undefined?undefined:format==='formatted'?'formatted':'raw-markdown');
  assert.equal(h.plugin.settings.inlineStreaming.intermediateMode,'collapse');assert.equal(h.saves(),0);
  h.plugin.settings.inlineStreaming.keepIntermediate=true;await h.plugin.save();
  assert.equal(h.current().inlineStreaming.keepIntermediate,true);
  assert.equal(h.current().inlineStreaming.intermediateMode,'collapse');
  if(format==='formatted')assert.equal(h.current().inlineStreaming.finalAnswerFormat,'formatted');
});

test('Smart Send-only Sync adoption notifies pending peer-save proof without a binding or note change',async()=>{
 const h=await harness({vaultId:'vault'});let proofs=0,bindings=0;
 h.plugin.deviceInline.savedResponsesChanged=()=>proofs++;h.plugin.deviceInline.resume=()=>bindings++;
 const incoming=loadSmartSend(undefined);await rememberResponse(incoming,'Synthetic.md',randomUUID(),'Stored peer output','','',0);
 h.setCurrent({...h.current(),smartSend:incoming});await h.plugin.onExternalSettingsChange();assert.equal(proofs,1);assert.equal(bindings,0);
 await h.plugin.onExternalSettingsChange();assert.equal(proofs,1,'Identical settings do not restart proof checks');
});

test('reply provenance is durable locally before one combined shared publication',async()=>{
 const h=await harness({vaultId:randomUUID()}),p=h.plugin;
 for(let n=0;n<2;n++)await p.retainSmartChange(()=>rememberResponse(p.smartData(),'Synthetic.md','reply-'+n,'Generated '+n,'','',0));
 assert.equal(h.saves(),0,'Pre-write provenance must not rewrite the whole shared file');
 const restarted=await harness(h.current(),h.deviceId);assert.equal(Object.keys(restarted.plugin.smartData().responses).length,2,'Local provenance survives restart before shared publication');
 await p.checkExternalSettings();assert.equal(h.saves(),1);assert.equal(Object.keys(h.current().smartSend.responses).length,2);
});
test('a new provenance record during shared IO remains pending for the next publication',async()=>{
 const h=await harness({vaultId:randomUUID()}),p=h.plugin;
 await p.retainSmartChange(()=>rememberResponse(p.smartData(),'Synthetic.md','first','First body.','','',0));
 const save=p.saveData.bind(p);let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>entered=resolve),gate=new Promise<void>(resolve=>release=resolve);
 p.saveData=async(value:any)=>{entered();await gate;await save(value);};
 const saving=p.save(true);await ready;
 await p.retainSmartChange(()=>rememberResponse(p.smartData(),'Synthetic.md','second','Second body.','','',0));
 release();await saving;assert.ok(p.smartHistoryRevision>p.smartHistoryPublished);
 p.saveData=save;await p.checkExternalSettings();assert.equal(Object.keys(h.current().smartSend.responses).length,2);
});
test('shared snapshots keep immutable receipt membership while later history grows',async()=>{
 const h=await harness({vaultId:randomUUID()}),p=h.plugin;
 await p.retainSmartChange(()=>rememberResponse(p.smartData(),'Synthetic.md','first','First body.','','',0));
 const snapshot=p.sharedSnapshot();await p.retainSmartChange(()=>rememberResponse(p.smartData(),'Synthetic.md','later','Later body.','','',0));
 assert.equal(Object.keys(snapshot.smartSend.responses).length,1);assert.equal(Object.keys(p.smartData().responses).length,2);
});

async function storedDevice(key:string){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('send-to-t3-code',3);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  try{return await new Promise<any>((resolve,reject)=>{const tx=db.transaction('devices'),r=tx.objectStore('devices').get(key);tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error);});}
  finally{db.close();}
}

test('queued send checkpoints own their snapshots and commit before compatible replicas and shared publication',async t=>{
  const h=await harness({vaultId:randomUUID()}),p=h.plugin,transactions=new Map<IDBTransaction,string[]>(),published:string[]=[];
  const put=IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore,value:unknown,key?:IDBValidKey){
    const keys=transactions.get(this.transaction)??[];keys.push(String(key));transactions.set(this.transaction,keys);return put.call(this,value,key);
  });
  const save=p.saveData.bind(p);
  p.saveData=async(value:any)=>{
    const state=await storedDevice(h.deviceId);published.push(state.pending[0].directPlan.phase);
    assert.deepEqual(await storedDevice(`smart-send:${h.deviceId}:${p.settings.vaultId}`),JSON.parse(JSON.stringify(value.smartSend)));
    assert.deepEqual(await storedDevice(`response-bindings:${h.deviceId}:${p.settings.vaultId}`),JSON.parse(JSON.stringify(value.responseBindings)));
    await save(value);
  };
  const pending={id:randomUUID(),directPlan:{phase:'prepared',turn:{commandId:'stable-command',messageId:'stable-message',text:'Immutable prompt'}}};
  p.settings.pending=[pending];const first=p.save(true);
  pending.directPlan.phase='created';pending.directPlan.turn.text='Later snapshot';const second=p.save(true);
  await Promise.all([first,second]);assert.deepEqual(published,['prepared','created']);
  const groups=[...transactions.values()];
  assert.equal(groups.filter(keys=>keys.includes(h.deviceId)).every(keys=>keys.length===1),true,'Pending checkpoints stay separate');
  const replicas=groups.filter(keys=>keys.some(key=>key.startsWith('smart-send:')));
  assert.equal(replicas.length,2);assert.ok(replicas.every(keys=>keys.length===3&&keys[1].startsWith('response-bindings:')&&keys[2].startsWith('note-inbox:')));
  assert.equal((await storedDevice(h.deviceId)).pending[0].directPlan.turn.commandId,'stable-command');
});

test('a failed replica batch retains the durable uncertain plan and rolls back provenance before publication',async t=>{
  const h=await harness({vaultId:randomUUID()}),p=h.plugin;
  await p.save(true);const previous=await storedDevice(`smart-send:${h.deviceId}:${p.settings.vaultId}`),saves=h.saves();
  await rememberResponse(p.smartData(),'Synthetic.md','new-receipt','Unsaved body.','','',0);
  p.settings.pending=[{id:'uncertain',directPlan:{phase:'prepared',turn:{commandId:'same-command',messageId:'same-message'}}}];
  const put=IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,'put',function(this:IDBObjectStore,value:unknown,key?:IDBValidKey){if(String(key).startsWith('response-bindings:'))throw Error('injected replica failure');return put.call(this,value,key);});
  await assert.rejects(p.save(true),/injected replica failure/);
  assert.equal(h.saves(),saves,'No shared proof is published after an aborted batch');
  assert.deepEqual(await storedDevice(`smart-send:${h.deviceId}:${p.settings.vaultId}`),previous,'Earlier puts in the batch roll back');
  assert.equal((await storedDevice(h.deviceId)).pending[0].directPlan.turn.commandId,'same-command');
  t.mock.restoreAll();await p.save(true);
  assert.equal(Object.keys(h.current().smartSend.responses).length,1,'A later save can retry without losing provenance');
});

test('rapid unrelated state saves skip settlement regrouping but additions, replacements and disable still synchronize',async()=>{
  const h=await harness({vaultId:'vault',autoSettleThreads:true}),p=h.plugin,synced:unknown[][]=[];
  p.settlementEvents={sync:(jobs:unknown[])=>synced.push([...jobs]),wake:()=>{}};
  const job={requestId:'pending',messageId:'message',threadId:'thread',projectId:'project',connection:{host:'',transport:'direct',environmentId:'environment'}};
  p.settings.settlementJobs.push(job);await p.save();assert.equal(synced.length,1);
  await Promise.all(Array.from({length:40},()=>p.save()));assert.equal(synced.length,1);
  p.settings.settlementJobs=[...p.settings.settlementJobs];await p.save();assert.equal(synced.length,1,'array replacement with the same targets is unchanged');
  p.settings.settlementJobs[0]={...job,messageId:'new-turn'};await p.save();assert.equal(synced.length,2);
  p.settings.settlementJobs.push({...job,requestId:'another'});await p.save();assert.equal(synced.length,3);
  p.settings.autoSettleThreads=false;await p.save();assert.equal(synced.length,4);assert.equal(synced.at(-1)?.length,0);
});

test('plugin visibility saves share completion and collapse force requests to the latest preference',async()=>{
  const h=await harness({vaultId:'vault'}),p=h.plugin,calls:Array<{enabled:boolean;force:boolean}>=[];
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  p.threadVisibility={};p.settings.hideObsidianThreads=true;
  p.applyThreadVisibility=async(enabled:boolean,force:boolean)=>{calls.push({enabled,force});if(calls.length===1)await gate;return [];};
  const first=p.syncThreadVisibility(true);
  await Promise.all(Array.from({length:40},()=>p.save()));assert.equal(calls.length,1);
  const waiting=[];for(let i=0;i<40;i++){p.settings.hideObsidianThreads=i%2===0;waiting.push(p.syncThreadVisibility(true));}
  assert.ok(waiting.every(work=>work===first));release();await Promise.all([first,...waiting]);
  assert.deepEqual(calls,[{enabled:true,force:true},{enabled:false,force:true}]);
  await p.save();assert.equal(calls.length,2);
  p.settings.paired=[{id:'new',environmentId:'remote',url:'https://fixture',name:'new'}];await p.save();await p.visibilityWork;
  assert.deepEqual(calls.at(-1),{enabled:false,force:false},'route changes still synchronize');
});

async function failedVisibilityHarness(){
  const h=await harness({vaultId:randomUUID()}),p=h.plugin;
  p.threadVisibility={};p.settings.hideObsidianThreads=true;
  p.settings.paired=[{id:'offline',environmentId:'offline',url:'https://offline.invalid',name:'Offline machine'}];
  let attempts=0;
  p.sessionFor=async()=>{attempts++;throw Error('T3 connection setup timed out.');};
  return {...h,attempts:()=>attempts};
}

test('repeated background visibility failures stay silent and keep retrying',async()=>{
  const h=await failedVisibilityHarness(),p=h.plugin;
  for(let i=0;i<3;i++){
    const failures=await p.syncThreadVisibility(true);
    assert.equal(failures[0].environmentId,'offline');
    assert.match(failures[0].message,/T3 connection setup timed out/);
  }
  assert.equal(h.attempts(),3,'silencing the notice must not disable retries');
  assert.deepEqual(h.notices,[],'foreground, reconnect and send retries must not show popups');
  await p.save();await p.visibilityWork;assert.deepEqual(h.notices,[]);
});

test('visibility status survives a retry and clears when the setting is confirmed',async()=>{
  const h=await failedVisibilityHarness(),p=h.plugin;
  await p.syncThreadVisibility(true);
  assert.match(p.threadVisibilityStatus(),/^Waiting for Offline machine\./);
  let confirm!:()=>void;
  const pending=new Promise<void>(resolve=>{confirm=resolve;});
  p.applyThreadVisibility=async()=>{await pending;return [];};
  const check=p.syncThreadVisibility(true);
  assert.match(p.threadVisibilityStatus(),/^Waiting for Offline machine\./);
  confirm();await check;
  assert.equal(p.threadVisibilityStatus(),'');
  assert.deepEqual(h.notices,[]);
});

test('a visibility timeout records the active shared renewal step with no request data',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const h=await failedVisibilityHarness(),p=h.plugin;
  p.diagnosticLogging.connection=true;
  const renewal=new Promise(()=>{});
  p.sessionFor=()=>renewal;
  p.sessionRefreshing.set('offline',{work:renewal,stage:()=> 'relay-connect'});
  const check=p.syncThreadVisibility(true);
  await Promise.resolve();
  t.mock.timers.tick(8000);
  await check;
  const events=p.diagnostics.snapshot().events;
  const setup=events.find((event:any)=>event.event==='thread.visibility.setup.failed')?.fields;
  assert.equal(setup?.stage,'relay-connect');
  assert.equal(setup?.outcome,'timeout');
  assert.equal(setup?.routeId,'offline');
  assert.equal(setup?.environmentId,'offline');
  assert.equal(typeof setup?.elapsedMs,'number');
  assert.equal(setup?.error,undefined);
  const failure=events.find((event:any)=>event.event==='thread.visibility.failed')?.fields;
  assert.equal(failure?.phase,'setup');
  assert.equal(failure?.outcome,'timeout');
});

test('an explicit visibility change reports failure once and later background retries stay silent',async()=>{
  const h=await failedVisibilityHarness(),p=h.plugin;
  await p.setThreadHiding(false);
  assert.equal(h.current().hideObsidianThreads,false,'the user choice remains saved for recovery');
  assert.equal(h.notices.length,1);assert.match(h.notices[0].message,/Thread visibility is waiting on Offline machine/);
  await p.syncThreadVisibility(true);await p.syncThreadVisibility(true);
  assert.equal(h.notices.length,1);
  p.applyThreadVisibility=async()=>[];
  await p.setThreadHiding(true);assert.equal(h.notices.length,1,'a successful explicit change needs no warning');
});

test('a pending background retry still reports an explicit change, but unload suppresses its notice',async()=>{
  for(const stopped of [false,true]){
    const h=await failedVisibilityHarness(),p=h.plugin;
    let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let attempts=0;
    p.sessionFor=async()=>{attempts++;if(attempts===1)await gate;throw Error('T3 connection setup timed out.');};
    const background=p.syncThreadVisibility(true),explicit=p.setThreadHiding(false);
    await p.saving;
    p.stopped=stopped;release();await Promise.all([background,explicit]);
    assert.equal(h.notices.length,stopped?0:1);
  }
});

test('inbox choices survive stale settings saves, external changes, and restart without losing independent fields',async()=>{
  const h=await harness({vaultId:randomUUID()}),p=h.plugin;
  const pin={value:true,clock:10,actor:'local'};
  p.settings.noteInbox={stream:{pinned:pin}};
  h.setCurrent({...h.current(),noteInbox:{stream:{shelf:{value:{kind:'settled',activity:'fixture'},clock:11,actor:'remote'}}}});
  await p.save();
  assert.equal(h.current().noteInbox.stream.pinned.value,true);
  assert.equal(h.current().noteInbox.stream.shelf.value.kind,'settled');
  const restarted=await harness(h.current());
  assert.equal(restarted.plugin.settings.noteInbox.stream.shelf.value.kind,'settled');
  h.setCurrent({...h.current(),noteInbox:{stream:{pinned:{value:false,clock:20,actor:'remote'}}}});
  await p.onExternalSettingsChange();
  assert.equal(p.settings.noteInbox.stream.pinned.value,false);
  assert.equal(p.settings.noteInbox.stream.shelf.value.kind,'settled','a stale field cannot delete a different register');
  assert.equal(h.current().noteInbox.stream.shelf.value.kind,'settled','compatible local state is republished');
  const staleRestart=await harness({...h.current(),noteInbox:{}},h.deviceId);
  assert.equal(staleRestart.plugin.settings.noteInbox.stream.pinned.value,false,'the local replica survives stale Sync at startup');
  assert.equal(staleRestart.current().noteInbox.stream.shelf.value.kind,'settled');
});

test('inbox settlement updates every attached T3 thread before saving local state and preserves failures',async()=>{
 const h=await harness({vaultId:randomUUID()}),p=h.plugin,actions:any[]=[],path='Synthetic/Inbox.md';let fail=false;
 const note:any={path,ids:['one','duplicate','two'],activity:'activity',section:'regular',pinned:false,indicator:{active:0,input:0,total:3,complete:3}};
 p.inboxNotes=()=>[note];p.settings.noteInbox={};
 p.settings.responseBindings=Object.fromEntries(note.ids.map((id:string)=>[id,{request:{id,threadEnvironmentId:id==='two'?'remote':'local',threadId:id==='two'?'second':'first',projectId:'project'}}]));
 p.inlineThreadAccess=async(env:string)=>({origin:'http://synthetic',api:async(_path:string,body:any)=>{if(body){actions.push({env,...body});if(fail)throw Error('offline');return {};}return {thread:{id:env==='remote'?'second':'first',projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}}};}});
 p.save=async()=>{actions.push({local:true});};
 await p.changeInboxNote(note,{kind:'settled'});assert.deepEqual(actions.map(action=>action.type??'local'),['thread.settle','thread.settle','local']);assert.equal(p.settings.noteInbox.one.shelf.value.kind,'settled');
 note.section='settled';actions.length=0;await p.changeInboxNote(note,{kind:'regular'});assert.deepEqual(actions.map(action=>action.type??'local'),['thread.unsettle','thread.unsettle','local']);assert.equal(actions[0].reason,'user');
 note.section='regular';const before=JSON.stringify(p.settings.noteInbox);fail=true;await assert.rejects(p.changeInboxNote(note,{kind:'settled'}),/offline/);assert.equal(JSON.stringify(p.settings.noteInbox),before);
});

test('plugin inbox settle sync reconciles T3 settle/unsettle and shared threads while follows alone stay out of the inbox',async()=>{
 const vaultId=randomUUID(),h=await harness({vaultId}),p=h.plugin;
 const files=new Set(['NoteA.md','NoteB.md','FollowOnly.md']);
 p.app.vault.getAbstractFileByPath=(path:string)=>files.has(path)?Object.assign(new h.TFile(),{path}):null;
 p.save=async()=>{};
 p.settings.noteInbox={};
 p.settings.responseBindings={
  a:{request:{id:'a',vaultId,notePath:'NoteA.md',createdAt:'2026-01-01T00:00:00Z',messageId:'m-a',threadEnvironmentId:'env',projectId:'proj',threadId:'shared'}},
  b:{request:{id:'b',vaultId,notePath:'NoteB.md',createdAt:'2026-01-01T00:00:00Z',messageId:'m-b',threadEnvironmentId:'env',projectId:'proj',threadId:'shared'}},
 };
 const followDisplay={id:'sub-1',scope:'thread',enabled:true,createdAt:'2026-01-01T00:00:00Z',boundary:[],environmentId:'env',projectId:'proj',threadId:'future',destinations:[{id:'dest-1',path:'FollowOnly.md'}],bindings:[]};
 p.threadDisplays={active:true,stop(){},activeDisplays:()=>[followDisplay]};
 const threads:Record<string,any>={
  shared:{id:'shared',projectId:'proj',status:'completed',settledOverride:null,messages:[],activities:[],session:{status:'ready',activeTurnId:null}},
  future:{id:'future',projectId:'proj',status:'idle',settledOverride:'settled',messages:[],activities:[],session:{status:'ready',activeTurnId:null}},
 };
 p.inlineThreadAccess=async()=>({origin:'http://synthetic',api:async(path:string,body?:any)=>{
  if(path.startsWith('/api/orchestration/shell'))return {threads:Object.values(threads).map(thread=>structuredClone(thread))};
  if(path==='/api/orchestration/dispatch'){
   if(body.type==='thread.settle')threads[body.threadId].settledOverride='settled';
   if(body.type==='thread.unsettle')threads[body.threadId].settledOverride='unsettled';
   return {};
  }
  const threadId=decodeURIComponent(path.slice('/api/orchestration/threads/'.length).split('?')[0]);
  return {snapshotSequence:5,thread:structuredClone(threads[threadId])};
 }});
 const section=(path:string)=>p.inboxNotes().find((note:any)=>note.path===path)?.section;
 await p.inboxSettleSync.refresh(true);
 assert.equal(section('NoteA.md'),'regular');
 assert.equal(section('NoteB.md'),'regular');
 assert.equal(section('FollowOnly.md'),undefined,'a follow alone creates no inbox row');

 // Settling NoteA settles shared thread in T3 and immediately carries settled state to NoteB.
 await p.changeInboxNote(p.inboxNotes().find((note:any)=>note.path==='NoteA.md'),{kind:'settled'});
 await p.inboxSettleSync.refresh();
 assert.equal(threads.shared.settledOverride,'settled');
 assert.equal(section('NoteA.md'),'settled');
 assert.equal(section('NoteB.md'),'settled');

 // Unsettling shared thread in T3 reopens both notes on refresh.
 threads.shared.settledOverride='unsettled';
 await p.inboxSettleSync.refresh(true);
 assert.equal(section('NoteA.md'),'regular');
 assert.equal(section('NoteB.md'),'regular');

 // Once a reply binding attaches to FollowOnly.md, it enters the inbox and syncs settlement both ways.
 p.settings.responseBindings={
  ...p.settings.responseBindings,
  f:{request:{id:'f',vaultId,notePath:'FollowOnly.md',createdAt:'2026-01-01T00:00:01Z',messageId:'m-f',threadEnvironmentId:'env',projectId:'proj',threadId:'future'}},
 };
 await p.inboxSettleSync.refresh(true);
 assert.equal(section('FollowOnly.md'),'settled','bound note settles from T3');
 await p.changeInboxNote(p.inboxNotes().find((note:any)=>note.path==='FollowOnly.md'),{kind:'regular'});
 assert.equal(threads.future.settledOverride,'unsettled');
 assert.equal(section('FollowOnly.md'),'regular');
});

test('window focus triggers at most one recent thread list read per environment across CompletionGlow and settle sync',async()=>{
 const vaultId=randomUUID(),layoutCallbacks:Array<()=>void>=[],windowListeners=new Map<string,Array<()=>void>>();
 let current:any={vaultId};
 class Notice {constructor(_message:string){}}
 class Base{}
 class TFile {path='';}
 const files=new Set(['Env1.md','Env2.md']);
 class Plugin {
  manifest={id:'t-three-code'};
  app={
   loadLocalStorage:()=>({deviceId:randomUUID()}),
   saveLocalStorage:()=>{},
   workspace:{
    onLayoutReady:(fn:()=>void)=>{layoutCallbacks.push(fn);},
    on:()=>({}),
    getActiveViewOfType:()=>undefined,
    getActiveFile:()=>null,
    getLeavesOfType:()=>[],
    iterateAllLeaves:()=>{},
   },
   vault:{
    configDir:'.obsidian',
    on:()=>({}),
    getAbstractFileByPath:(path:string)=>files.has(path)?Object.assign(new TFile(),{path}):null,
    getFileByPath:(path:string)=>files.has(path)?Object.assign(new TFile(),{path}):null,
    adapter:{exists:async()=>true,read:async()=>'',mkdir:async()=>{},write:async()=>{}},
   },
  };
  async loadData(){return current;}
  async saveData(value:any){current=value;}
  addSettingTab(){}registerEvent(){}addCommand(){}register(){}registerInterval(){}
  registerDomEvent(target:unknown,type:string,callback:()=>void){
   if(target===fakeWindow){const list=windowListeners.get(type)??[];list.push(callback);windowListeners.set(type,list);}
  }
 }
 const fakeWindow:any={setInterval:()=>0,clearInterval:()=>{},setTimeout,clearTimeout,addEventListener(){},removeEventListener(){}};
 const fakeDocument:any={
  hidden:false,
  visibilityState:'visible',
  hasFocus:()=>true,
  defaultView:fakeWindow,
  addEventListener(){},
  removeEventListener(){},
  createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML;},set textContent(v:string){this.innerHTML=v;},addEventListener(){},removeEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],classList:{add(){},remove(){},toggle(){},contains:()=>false},setAttribute(){},removeAttribute(){},appendChild(){},remove(){}}),
  querySelector:()=>null,
  querySelectorAll:()=>[],
  body:{querySelector:()=>null,querySelectorAll:()=>[]},
 };
 const api={Plugin,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice,TFile,MarkdownView:Base,TFolder:Base,FileSystemAdapter:Base};
 const module=await loadPlugin(api,{indexedDB,setTimeout,clearTimeout,window:fakeWindow,document:fakeDocument});
 const p=new module.exports.default();
 await p.onload();
 p.refreshProjectsInBackground=()=>{};
 p.syncThreadVisibility=async()=>[];
 p.prepareConnectionRenewal=()=>{};
 p.startPluginUpdates=()=>{};
 p.save=async()=>{};
 p.settings.responseBindings={
  b1:{request:{id:'b1',vaultId,notePath:'Env1.md',createdAt:'2026-01-01T00:00:00Z',messageId:'m1',threadEnvironmentId:'env1',projectId:'proj1',threadId:'t1'}},
  b2:{request:{id:'b2',vaultId,notePath:'Env2.md',createdAt:'2026-01-01T00:00:00Z',messageId:'m2',threadEnvironmentId:'env2',projectId:'proj2',threadId:'t2'}},
 };
 p.completionGlow.observe([{
  id:'b1',notePath:'Env1.md',active:false,input:false,complete:true,
  completionId:JSON.stringify(['m1','r1']),
  completion:{environmentId:'env1',projectId:'proj1',threadId:'t1',runId:'r1',completedAt:'2026-10-20T10:01:00.000Z'},
 }]);
 const readsByEnv:Record<string,number>={};
 let settledOverride:string|null=null;
 p.inlineThreadAccess=async(env:string)=>({origin:'https://synthetic.invalid',api:async(path:string)=>{
  if(path.startsWith('/api/orchestration/shell')){
   readsByEnv[env]=(readsByEnv[env]??0)+1;
   return {threads:[{id:env==='env1'?'t1':'t2',projectId:env==='env1'?'proj1':'proj2',status:'completed',settledOverride,latestRunId:'r1',latestRunCompletedAt:'2026-10-20T10:01:00.000Z',lastVisitedAt:'2026-10-20T10:00:00.000Z'}]};
  }
  return {};
 }});
 // Run the indicator/focus and settlement/return layout-ready handlers, then drain startup reads.
 for(const fn of layoutCallbacks)if(fn.toString().includes('refreshThreadReads')||fn.toString().includes('settlementEvents'))fn();
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(p.inboxNotes().find((n:any)=>n.path==='Env1.md')?.section,'regular');
 assert.equal(p.inboxNotes().find((n:any)=>n.path==='Env2.md')?.section,'regular');
 settledOverride='settled';
 readsByEnv.env1=0;readsByEnv.env2=0;
 const focusHandlers=windowListeners.get('focus')??[];
 assert.ok(focusHandlers.length>=2,'focus and return handlers should be registered');
 for(const handler of focusHandlers)handler();
 await p.threadReadRefresh;
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(readsByEnv.env1,1,'env1 covered by CompletionGlow must be read once on window focus');
 assert.equal(readsByEnv.env2,1,'env2 linked only in settle sync must be read once on window focus');
 assert.equal(p.inboxNotes().find((n:any)=>n.path==='Env1.md')?.section,'settled');
 assert.equal(p.inboxNotes().find((n:any)=>n.path==='Env2.md')?.section,'settled');

 // Online recovery reconnects settlement events without forcing extra recent thread list reads.
 let reconnects=0,visibilitySyncs=0;
 p.settlementEvents.reconnect=()=>{reconnects++;};
 p.syncThreadVisibility=async()=>{visibilitySyncs++;return [];};
 readsByEnv.env1=0;readsByEnv.env2=0;
 const onlineHandlers=windowListeners.get('online')??[];
 assert.ok(onlineHandlers.length>=1,'online recovery handler should be registered');
 for(const handler of onlineHandlers)handler();
 await p.threadReadRefresh;
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(reconnects,1,'online recovery reconnects settlement events');
 assert.equal(visibilitySyncs,1,'online recovery syncs thread visibility');
 assert.equal(readsByEnv.env1,0,'online recovery must not force an extra recent thread list read for env1');
 assert.equal(readsByEnv.env2,0,'online recovery must not force an extra recent thread list read for env2');
 p.onunload();
});

test('importing a run with follow registers its reply binding before starting the follow',async()=>{
 const vaultId=randomUUID(),h=await harness({vaultId}),p=h.plugin;
 const source={threadId:randomUUID(),projectId:'proj1',environmentId:'env1'},messageId=randomUUID();
 const file=Object.assign(new h.TFile(),{path:'Import.md'});
 let document='Synthetic note.\n';
 p.app.vault.getAbstractFileByPath=(path:string)=>path===file.path?file:null;
 p.app.vault.getFileByPath=(path:string)=>path===file.path?file:null;
 p.app.vault.read=async()=>document;
 p.app.vault.process=async(_file:any,change:(value:string)=>string)=>document=change(document);
 p.save=async()=>{};
 p.settings.noteInbox={};
 p.settings.responseBindings={};
 p.settings.noteThreads=[];
 const order:string[]=[];
 p.deviceInline={
  explorerResponses:()=>[],
  register:async(request:any)=>{
   order.push('register');
   p.settings.responseBindings=updateResponseBindingData(p.settings.responseBindings,request,'synthetic');
  },
  waitForSave:async()=>({saved:true}),
  dispose(){},
 };
 p.connection=()=>({environmentId:source.environmentId});
 p.localResponseTarget=async()=>({environmentId:source.environmentId,workspaceRoot:'/synthetic',directory:'.obsidian/inline'});
 const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[
  {id:messageId,role:'user',text:'Synthetic prompt',createdAt:'2026-10-16T00:00:00Z',turnId:'turn-1',streaming:false},
  {id:'answer',role:'assistant',text:'Synthetic answer',createdAt:'2026-10-16T00:00:01Z',turnId:'turn-1',streaming:false},
 ],activities:[],latestTurn:{turnId:'turn-1',messageId,requestedAt:'2026-10-16T00:00:00Z',state:'completed'},session:{status:'ready',activeTurnId:null}}}}).state;
 p.readImportHistory=async()=>({source,state,title:'Synthetic run'});
 p.executeAgentCommand=async(command:any)=>{
  order.push(command.kind);
  if(command.kind==='stream-thread'){
   assert.ok(order.includes('register'),'reply binding must be registered before starting the follow');
   assert.equal(p.inboxNotes().some((note:any)=>note.path===file.path),true,'imported note is already linked in the inbox before follow starts');
  }
  return {id:command.id,ok:true,displays:[]};
 };
 const result=await p.importRun(file.path,{id:source.projectId},source.threadId,messageId,true);
 assert.equal(result.following,true);
 assert.deepEqual(order,['register','thread-streams','stream-thread']);
 p.onunload();
});

test('autoSettleThreads records its dispatch sequence so a late pre-dispatch snapshot does not reopen the note',async()=>{
 const vaultId=randomUUID();
 let current:any={vaultId,autoSettleThreads:true};
 class Notice {constructor(_message:string){}}
 class Base{}
 class TFile {path='';}
 class Plugin {
  manifest={id:'t-three-code'};
  app={
   loadLocalStorage:()=>({deviceId:randomUUID()}),
   saveLocalStorage:()=>{},
   workspace:{onLayoutReady:()=>{},on:()=>({}),getActiveViewOfType:()=>undefined,getLeavesOfType:()=>[]},
   vault:{
    configDir:'.obsidian',
    getAbstractFileByPath:(path:string)=>path==='Auto.md'?Object.assign(new TFile(),{path}):null,
    adapter:{exists:async()=>true,read:async()=>'',mkdir:async()=>{},write:async()=>{}},
   },
  };
  async loadData(){return current;}
  async saveData(value:any){current=value;}
  addSettingTab(){}registerEvent(){}addCommand(){}register(){}
 }
 class FakeWebSocket {
  readyState=1;
  onopen:(()=>void)|null=null;
  onmessage:((event:{data:string})=>void)|null=null;
  onerror:(()=>void)|null=null;
  onclose:(()=>void)|null=null;
  constructor(){queueMicrotask(()=>this.onopen?.());}
  send(raw:string){
   const frame=JSON.parse(raw);
   if(frame._tag==='Request'&&frame.tag==='orchestration.dispatchCommand'){
    queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Exit',requestId:frame.id,exit:{_tag:'Success',value:{sequence:15}}})}));
   }
  }
  close(){this.readyState=3;this.onclose?.();}
 }
 const fakeFetch=async(url:string)=>{
  if(url.endsWith('/.well-known/t3/environment'))return {ok:true,status:200,text:async()=>JSON.stringify({environmentId:'env1',label:'Synthetic',orchestrationProtocolVersion:2})};
  if(url.endsWith('/api/auth/websocket-ticket'))return {ok:true,status:200,text:async()=>JSON.stringify({ticket:'ws-ticket'})};
  throw Error(`Unexpected fetch: ${url}`);
 };
 const api={Plugin,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice,TFile};
 const module=await loadPlugin(api,{indexedDB,setTimeout,clearTimeout,fetch:fakeFetch,WebSocket:FakeWebSocket});
 const p=new module.exports.default();
 await p.onload();
 p.save=async()=>{};
 p.settings.noteInbox={};
 p.settings.responseBindings={
  b1:{request:{id:'b1',vaultId,notePath:'Auto.md',createdAt:'2026-01-01T00:00:00Z',messageId:'msg-1',threadEnvironmentId:'env1',projectId:'proj1',threadId:'t1'}},
 };
 p.sessionFor=async()=>({token:'tok',expiresAt:Date.now()+60_000,environmentId:'env1',url:'https://synthetic.invalid'});
 const thread={
  id:'t1',projectId:'proj1',status:'completed',settledOverride:null,
  messages:[
   {id:'msg-1',role:'user',turnId:'turn-1',text:'hello',createdAt:'2026-01-01T00:00:00Z'},
   {id:'asst-1',role:'assistant',turnId:'turn-1',text:'done',streaming:false,createdAt:'2026-01-01T00:00:01Z'},
  ],
  activities:[],
  session:{status:'ready',activeTurnId:null},
  latestTurn:{turnId:'turn-1',state:'completed',messageId:'msg-1',requestedAt:'2026-01-01T00:00:00Z',assistantMessageId:'asst-1'},
 };
 p.inlineThreadAccess=async()=>({origin:'https://synthetic.invalid',api:async(path:string)=>{
  if(path.startsWith('/api/orchestration/shell'))return {threads:[structuredClone(thread)]};
  if(path.startsWith('/api/orchestration/threads/'))return {snapshotSequence:10,thread:structuredClone(thread)};
  return {};
 }});
 const job={
  requestId:randomUUID(),
  messageId:'msg-1',
  threadId:'t1',
  projectId:'proj1',
  connection:{host:'direct',transport:'direct',connectionId:'conn-1',environmentId:'env1',url:'https://synthetic.invalid'},
 };
 p.settings.settlementJobs=[job];
 await p.monitorSettlement(job);
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 const section=()=>p.inboxNotes().find((n:any)=>n.path==='Auto.md')?.section;
 assert.equal(section(),'settled','autoSettleThreads settles linked note via recordLocalMutation');

 // Late unsettled snapshot at seq 13 (< dispatch seq 15) must NOT reopen Auto.md.
 p.inboxSettleSync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:null},13);
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(section(),'settled','late snapshot below autoSettleThreads dispatch sequence must not reopen note');

 // Newer unsettled snapshot at seq 16 (>= 15) DOES reopen Auto.md.
 p.inboxSettleSync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:'unsettled'},16);
 for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(section(),'regular','post-dispatch unsettle snapshot reopens Auto.md');
 p.onunload();
});

test('inbox settle updates view optimistically at 0ms, isolates Sync settings, rolls back on error, and handles rapid reopen',async()=>{
 const vaultId=randomUUID(),streamId=randomUUID(),path='Synthetic/Optimistic.md';
 const responseBindings={[streamId]:{version:1,clock:1,actor:'test',request:{version:4,localOnly:true,nativeProjection:true,responseContainer:true,initialOwner:randomUUID(),id:streamId,vaultId,notePath:path,createdAt:'2026-01-01T00:00:00Z',messageId:'m1',threadEnvironmentId:'local',projectId:'project',threadId:'thread-1',initialHash:'a'.repeat(64),host:{environmentId:'local',workspaceRoot:'/vault',directory:'.t3'}}}};
 const h=await harness({vaultId,responseBindings}),p=h.plugin,file=new h.TFile(path);
 p.app.vault.getAbstractFileByPath=(requested:string)=>requested===path?file:null;
 p.settings.noteInbox={};
 const refreshes:string[]=[];
 p.noteInboxView={refresh(){refreshes.push(p.inboxNotes().find((item:any)=>item.path===path)?.section??'missing');}};
 const pending:Array<{body?:any;resolve:(value:any)=>void;reject:(error:Error)=>void}>=[];
 p.inlineThreadAccess=async()=>({origin:'http://synthetic',api:(_path:string,body?:any)=>new Promise((resolve,reject)=>{pending.push({body,resolve,reject});})});

 const initial=p.inboxNotes()[0];assert.equal(initial.section,'regular');

 // 1. Immediate 0ms visual transition before any network promise resolves, without touching settings.noteInbox or Sync data.json.
 const settling=p.changeInboxNote(initial,{kind:'settled'});
 assert.equal(p.inboxNotes()[0].section,'settled','visual state moves to settled synchronously before network settles');
 assert.equal(refreshes.at(-1),'settled','view refreshes synchronously before awaiting network');
 assert.deepEqual(p.settings.noteInbox,{},'unconfirmed settle must not enter settings.noteInbox');
 await p.save();
 assert.equal(h.current().noteInbox?.[streamId],undefined,'unrelated save during in-flight settle must not leak into data.json');

 // 2. Rejecting network rolls back optimistic overlay cleanly and leaves settings.noteInbox untouched.
 while(!pending.length)await Promise.resolve();
 pending.shift()!.reject(Error('offline'));
 await assert.rejects(settling,/offline/);
 assert.equal(p.inboxNotes()[0].section,'regular','failed settle snaps visual state back to regular');
 assert.equal(refreshes.at(-1),'regular','view refreshes on rollback');
 assert.deepEqual(p.settings.noteInbox,{},'failed settle never writes to settings.noteInbox');

 // 3. Rapid back-to-back settle then reopen does not clobber the second optimistic overlay or break base wake logic.
 const first=p.changeInboxNote(p.inboxNotes()[0],{kind:'settled'});
 assert.equal(p.inboxNotes()[0].section,'settled');
 const second=p.changeInboxNote(p.inboxNotes()[0],{kind:'regular'});
 assert.equal(p.inboxNotes()[0].section,'regular','reopen immediately overrides in-flight settle visually');

 // Complete first action (preflight + thread.settle dispatch).
 while(!pending.length)await Promise.resolve();
 pending.shift()!.resolve({thread:{id:'thread-1',projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}}});
 while(!pending.length)await Promise.resolve();
 const settleDispatch=pending.shift()!;assert.equal(settleDispatch.body.type,'thread.settle');
 settleDispatch.resolve({});
 await first;

 // First action committed settled to settings.noteInbox, but second optimistic overlay keeps UI in regular!
 assert.equal(p.settings.noteInbox[streamId].shelf.value.kind,'settled');
 assert.equal(p.inboxNotes()[0].section,'regular','committing first action must not clobber queued reopen overlay');

 // Complete second action (preflight + thread.unsettle dispatch proves base state was read accurately!).
 while(!pending.length)await Promise.resolve();
 pending.shift()!.resolve({thread:{id:'thread-1',projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null},settledOverride:'settled'}});
 while(!pending.length)await Promise.resolve();
 const unsettleDispatch=pending.shift()!;
 assert.equal(unsettleDispatch.body.type,'thread.unsettle');assert.equal(unsettleDispatch.body.reason,'user');
 unsettleDispatch.resolve({});
 await second;

 assert.equal(p.settings.noteInbox[streamId].shelf.value.kind,'regular');
 assert.equal(p.inboxNotes()[0].section,'regular');
});

test('queued reopen after a partly failed multi-thread settle still sends thread.unsettle',async()=>{
 const vaultId=randomUUID(),s1=randomUUID(),s2=randomUUID(),path='Synthetic/PartialSettle.md';
 const makeBinding=(id:string,threadId:string)=>({version:1,clock:1,actor:'test',request:{version:4,localOnly:true,nativeProjection:true,responseContainer:true,initialOwner:randomUUID(),id,vaultId,notePath:path,createdAt:'2026-01-01T00:00:00Z',messageId:'m1',threadEnvironmentId:'local',projectId:'project',threadId,initialHash:'a'.repeat(64),host:{environmentId:'local',workspaceRoot:'/vault',directory:'.t3'}}});
 const h=await harness({vaultId,responseBindings:{[s1]:makeBinding(s1,'idle-thread'),[s2]:makeBinding(s2,'busy-thread')}}),p=h.plugin,file=new h.TFile(path);
 p.app.vault.getAbstractFileByPath=(requested:string)=>requested===path?file:null;
 p.settings.noteInbox={};
 p.noteInboxView={refresh(){}};
 const log:string[]=[];
 p.inlineThreadAccess=async()=>({
  origin:'http://synthetic',
  api:async(url:string,body?:any)=>{
   if(!body){
    const threadId=decodeURIComponent(url.split('/threads/')[1].split('?')[0]);
    return {thread:{id:threadId,projectId:'project',messages:[],activities:[],session:{status:'ready',activeTurnId:null}}};
   }
   log.push(`${body.type}:${body.threadId}`);
   if(body.type==='thread.settle'&&body.threadId==='busy-thread')throw Error('Thread has running background command');
   return {};
  },
 });

 const settling=p.changeInboxNote(p.inboxNotes()[0],{kind:'settled'});
 const reopening=p.changeInboxNote(p.inboxNotes()[0],{kind:'regular'});
 await assert.rejects(settling,/running background command/);
 await reopening;
 assert.ok(log.includes('thread.unsettle:idle-thread'),'queued reopen must unsettle threads after a partly failed settle');
 assert.ok(log.includes('thread.unsettle:busy-thread'));
 assert.equal(p.inboxNotes()[0].section,'regular');
});

test('question discovery reads only changed notes and keeps polling known targets',async()=>{
  const {plugin}=await harness({vaultId:'vault'});
  const path='Note.md',file={path};
  const target={environmentId:'test',threadId:'test-thread',requestId:'test-question'};
  const link='> [Answer](t3-question:'+encodeURIComponent(JSON.stringify(target))+')';
  let disk='Plain text.',reads=0,polled:string[]=[];
  plugin.app.vault={getFileByPath:(name:string)=>name===path?file:null,read:async()=>{reads++;return disk;}};
  plugin.questions.refresh=async(targets:Array<{requestId:string}>)=>{polled=Array.from(targets,value=>value.requestId);};
  plugin.changedPromptNotes.add(path);
  await plugin.refreshQuestions();
  await plugin.refreshQuestions();
  assert.equal(reads,1);
  assert.deepEqual(polled,[]);
  disk=link;plugin.changedPromptNotes.add(path);
  await plugin.refreshQuestions();
  await plugin.refreshQuestions();
  assert.equal(reads,2);
  assert.deepEqual(polled,[target.requestId]);
  disk='Question removed.';plugin.changedPromptNotes.add(path);
  await plugin.refreshQuestions();
  assert.equal(reads,3);
  assert.deepEqual(polled,[]);
});

test('the next Smart Send leaves out text that Inline agent typed and keeps the text of the user',async()=>{
  const h=await harness({vaultId:'vault'}),p=h.plugin,path='Synthetic/Trip.md',destination=smartDestination('environment','project','thread');
  let text='Plan the trip.\n\nPack a bag.\n';const at=text.indexOf('Pack');
  const editor={getValue:()=>text,getCursor:()=>at,posToOffset:(offset:number)=>offset,offsetToPos:(offset:number)=>offset,replaceRange:(value:string,from:number,to=from)=>{text=text.slice(0,from)+value+text.slice(to);}};
  const file={path},view={file,editor,getMode:()=>'source'};let host:any;
  p.app.workspace={...p.app.workspace,getLeavesOfType:()=>[{view}]};
  p.captureChatContext=()=>({editor,view});p.noteComposerHost=()=>({});p.localDraft=()=>'';
  p.withSendAvailability=(value:any)=>{host=value;throw Error('captured');};
  assert.throws(()=>p.openAsk(file),/captured/);
  const first=await prepareSmartSend(p.smartData(),path,destination,text);confirmSmartSend(p.smartData(),'first',destination,first.capture!);
  p.sendChat=async()=>{};await host.sendChat('Add a step',undefined,()=>({inline:{enabled:false}}),{threadId:'thread'});
  const {edit}=p.agentEdits.get(file),tag=/<(edit-[^>]+)>/.exec(edit.prompt('Add a step'))![1],turnId='turn';
  const message=(id:string,role:string,value:string)=>({id,role,text:value,streaming:false,turnId});
  edit.receive({kind:'snapshot',snapshot:{snapshotSequence:1,thread:{latestTurn:{turnId,state:'completed',messageId:'user'},messages:[message('user','user','Add a step'),message('answer','assistant',`<${tag}>Book the early train.\n\n</${tag}>`)],activities:[]}}},'user');
  assert.equal(edit.activity.status,'Edit complete');assert.match(text,/Book the early train/);
  for(let n=0;n<50&&!Object.keys(h.current().smartSend?.noteEdits??{}).length;n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(Object.keys(h.current().smartSend.noteEdits).length,1,'The record is saved with the shared settings');
  text+='\nMy new line.\n';
  assert.equal((await prepareSmartSend(p.smartData(),path,destination,text)).text.trim(),'My new line.');
});

test('device-only save(false) after save(true) skips data.json rewrites even with bindings and smartSend, while shared edits persist',async()=>{
  const vaultId=randomUUID(),id=randomUUID();
  const binding={version:1,clock:1,actor:'A',request:{version:4,localOnly:true,nativeProjection:true,responseContainer:true,initialOwner:randomUUID(),id,vaultId,notePath:'Note.md',createdAt:'2026-01-01T00:00:00Z',messageId:randomUUID(),threadEnvironmentId:'env',projectId:randomUUID(),threadId:randomUUID(),initialHash:'a'.repeat(64),host:{environmentId:'env',workspaceRoot:'/vault',directory:'.t3'}}};
  const h=await harness({vaultId,responseBindings:{[id]:binding}}),p=h.plugin;
  await rememberResponse(p.smartData(),'Note.md','r1','Saved reply body.','','',0);
  await p.save(true);
  const savesAfterShared=h.saves();
  // Device-only mutations must not trigger shared writes even after save(true) reordered snapshot keys.
  p.settings.pending.push({id:'device-local-1'});
  await p.save(false);
  p.settings.pending.push({id:'device-local-2'});
  await p.save();
  assert.equal(h.saves(),savesAfterShared,'device-only saves after save(true) must not rewrite data.json');
  // An actual shared change still persists cleanly.
  p.settings.inlineStreaming.keepIntermediate=true;
  await p.save();
  assert.equal(h.saves(),savesAfterShared+1);
  assert.equal(h.current().inlineStreaming.keepIntermediate,true);
  assert.equal(Object.keys(h.current().responseBindings).length,1);
  assert.equal(Object.keys(h.current().smartSend.responses).length,1);
});

test('save(true) preserves concurrent local binding/smartSend updates during saveData and merges external disk changes',async()=>{
  const vaultId=randomUUID(),idA=randomUUID(),idB=randomUUID(),idRemote=randomUUID();
  const makeReq=(id:string,notePath:string)=>({version:4 as const,localOnly:true as const,nativeProjection:true as const,responseContainer:true as const,initialOwner:randomUUID(),id,vaultId,notePath,createdAt:'2026-01-01T00:00:00Z',messageId:randomUUID(),threadEnvironmentId:'env',projectId:randomUUID(),threadId:randomUUID(),initialHash:'a'.repeat(64),host:{environmentId:'env',workspaceRoot:'/vault',directory:'.t3'}});
  const h=await harness({vaultId}),p=h.plugin;
  const reqA=makeReq(idA,'A.md'),reqB=makeReq(idB,'B.md'),reqRemote=makeReq(idRemote,'Remote.md');
  p.responseBindingReplica=updateResponseBindingData(p.responseBindingReplica,reqA,'local',10);
  p.settings.responseBindings=p.responseBindingReplica;
  // External peer writes idRemote to disk before our save(true) reads disk.
  h.setCurrent({...h.current(),responseBindings:updateResponseBindingData({},reqRemote,'remote',12)});
  const origSave=p.saveData.bind(p);
  let entered!:()=>void,release!:()=>void;
  const ready=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  p.saveData=async(value:any)=>{entered();await gate;await origSave(value);};
  const firstSave=p.save(true);
  await ready;
  // Concurrent local binding mutation while saveData is in flight must not be lost.
  p.responseBindingReplica=updateResponseBindingData(p.responseBindingReplica,reqB,'local',20);
  p.settings.responseBindings=p.responseBindingReplica;
  release();
  await firstSave;
  assert.ok(p.settings.responseBindings[idA],'local binding A survives');
  assert.ok(p.settings.responseBindings[idRemote],'disk binding Remote is merged');
  assert.ok(p.settings.responseBindings[idB],'concurrent local binding B survives post-save adoption');
  p.saveData=origSave;
  await p.save(true);
  assert.ok(h.current().responseBindings[idA]&&h.current().responseBindings[idB]&&h.current().responseBindings[idRemote]);
});

test('checkExternalSettings uses adapter.stat to skip idle reads and falls back cleanly when stat is missing, zeroed, or failing',async()=>{
  const vaultId=randomUUID(),h=await harness({vaultId}),p=h.plugin;
  p.manifest={id:'t-three-code',version:'0.1.2'};
  let loadCalls=0,mtime=1_700_000_000_000,size=128;
  const origLoad=p.loadData.bind(p);
  p.loadData=async()=>{loadCalls++;return origLoad();};
  p.app.vault.adapter.stat=async()=>({type:'file',ctime:1_700_000_000_000,mtime,size});

  await p.save(true);
  loadCalls=0;
  await p.checkExternalSettings();
  await p.checkExternalSettings();
  assert.equal(loadCalls,0,'unchanged mtime/size skips loadData completely while idle');

  // External Sync write bumps mtime/size -> checkExternalSettings loads and adopts it.
  h.setCurrent({...h.current(),threadTitleGeneration:'always'});
  mtime+=1000;size+=16;
  await p.checkExternalSettings();
  assert.equal(loadCalls,1);
  assert.equal(p.settings.threadTitleGeneration,'always');

  // Unchanged again after adopting -> 0 reads.
  await p.checkExternalSettings();
  assert.equal(loadCalls,1);

  // Zeroed stub stat falls back to loadSettings().
  p.app.vault.adapter.stat=async()=>({type:'file',ctime:0,mtime:0,size:0});
  h.setCurrent({...h.current(),threadTitleGeneration:'untitled-only'});
  await p.checkExternalSettings();
  assert.equal(p.settings.threadTitleGeneration,'untitled-only');

  // Throwing stat falls back to loadSettings().
  p.app.vault.adapter.stat=async()=>{throw Error('stat unsupported');};
  h.setCurrent({...h.current(),smartSendEnabled:true});
  await p.checkExternalSettings();
  assert.equal(p.settings.smartSendEnabled,true);
});
