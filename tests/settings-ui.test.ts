import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from './obsidian-context';
import {webcrypto} from 'node:crypto';
import {EventJournal,connectionDiagnosticPolicy} from '../src/app/diagnostics';

// Exercise the shipped settings tab with Obsidian's small DOM/component surface.
const testDocument:{activeElement:Element|null}={activeElement:null};
class Element {
  children:Element[]=[];attrs:Record<string,string>={};dataset:Record<string,string>={};readOnly=false;value='';text='';tabIndex=0;open=false;parentElement:Element|null=null;scrollTop=0;
  listeners:Record<string,(event:any)=>void>={};controls:any[]=[];focused=false;
  constructor(readonly tag='div'){}
  isConnected=true;ownerDocument=testDocument;
  get textContent(){return this.text;}
  set textContent(value:string){this.text=value;}
  createEl(tag:string,options:any={}){const el=new Element(tag);el.parentElement=this;el.text=options.text??'';el.attrs={...options.attr};this.children.push(el);return el;}
  createDiv(options:any={}){return this.createEl('div',options);}
  // Emptying shrinks the content, so scrolled ancestors lose their position.
  addClass(){}removeClass(){}empty(){this.children=[];this.controls=[];for(let parent=this.parentElement;parent;parent=parent.parentElement)parent.scrollTop=0;}
  setAttribute(name:string,value:string){this.attrs[name]=value;}
  addEventListener(name:string,callback:any){this.listeners[name]=callback;}
  focus(){this.focused=true;testDocument.activeElement=this;}
  all():Element[]{return [this,...this.children.flatMap(child=>child.all())];}
  fire(name:string,event:any={}){this.listeners[name]?.(event);}createSpan(options:any={}){return Reflect.apply(this.createEl,this,['span',options]);}
}
const notices:string[]=[];
async function harness(mobile=false){
  let updates=0,modalOpens=0;const timers:(()=>void)[]=[];
  class Base{}
  class Modal {titleEl={setText:(_text:string)=>{}};contentEl=new Element();constructor(_app:unknown){}open(){modalOpens++;}}
  class Tab{containerEl=new Element();constructor(public app:any){}}
  Object.defineProperty(Tab.prototype,'update',{value(){updates++;}});
  class Setting {
    el:Element;get settingEl(){return this.el;}
    constructor(parent:Element){this.el=parent.createEl('setting');}
    get descEl(){return this.el;}
    description='';setName(text:string){this.el.text=text;return this;}setDesc(text:string){this.description=text;return this;}setHeading(){return this;}
    add(callback:any){const control:any={inputEl:this.el.createEl('input'),selectEl:this.el.createEl('select'),options:{} as Record<string,string>,setPlaceholder(){return this;},setValue(value:any){this.value=value;return this;},setButtonText(text:string){this.text=text;return this;},setCta(){return this;},setDisabled(){return this;},addOption(key:string,value:string){this.options[key]=value;return this;},addOptions(options:any){Object.assign(this.options,options);return this;},onChange(run:any){this.change=run;return this;},onClick(run:any){this.click=run;return this;}};callback(control);this.el.controls.push(control);return this;}
    addText(callback:any){return this.add(callback);}addDropdown(callback:any){return this.add(callback);}
    addButton(callback:any){return this.add(callback);}addToggle(callback:any){return this.add(callback);}
  }
  const api={Plugin:Base,PluginSettingTab:Tab,Setting,Platform:{isMobile:mobile},Modal,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,Notice:class{constructor(text:string){notices.push(text);}}};
  const module={exports:{} as any};
  runInNewContext(await readFile('dist/main.js','utf8'),{module,exports:module.exports,require:(name:string)=>{assert.equal(name,'obsidian');return api;},crypto:webcrypto,TextEncoder,TextDecoder,document:{createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML;}})},console,
   // Scheduled background scans are recorded but never run, so tests decide when work happens.
   setTimeout:(callback:()=>void)=>timers.push(callback),clearTimeout:()=>{}},{timeout:5000});
  let saves=0,refreshes=0;
  const plugin:any={mode:'direct',manifest:{id:'t-three-code'},settings:{connection:{executable:'',baseDir:''},paired:[],folderLinks:[],completion:{action:'keep',archiveFolder:'Archive/T3 Code'},completionJobs:[],inlineStreaming:{enabled:true,finalAnswerFormat:'formatted'},threadTitleGeneration:'untitled-only',autoSettleThreads:true,settlementJobs:[{id:'pending'}]},save:async()=>{saves++;},refreshMachines:async()=>{refreshes++;},vaultConnection:()=>undefined,paletteChatStatus:()=> 'active'};
  const tab=new module.exports.T3Settings({},plugin);
  plugin.threadVisibilityStatus=()=> '';
  return {tab,plugin,Setting,Plugin:module.exports.default,runTimers:async()=>{for(const callback of timers.splice(0))callback();await new Promise(resolve=>setImmediate(resolve));},modalOpens:()=>modalOpens,updates:()=>updates,saves:()=>saves,refreshes:()=>refreshes};
}
test('native settings definitions expose the supported pages without credential writes or legacy renderers',async()=>{
 const h=await harness(),pages=h.tab.getSettingDefinitions();assert.deepEqual(Array.from(pages,(page:any)=>page.name),['Connection','Replies','Projects','Advanced']);
 const names:string[]=[],aliases:string[]=[];const scan=(items:any[])=>{for(const item of items){names.push(item.name);aliases.push(...item.aliases??[]);if(item.items)scan(item.items);}};scan(pages);
 for(const name of ['Connections','Agent note editing','Stream replies into the editor','Final answer format','Thread title generation','Settle completed threads','Beta','Thread and note mode'])assert.ok(names.includes(name),name);
 assert.equal(names.includes('Connect with'),false);assert.equal(aliases.includes('Archive folder'),false);assert.equal(h.saves(),0);assert.equal(h.refreshes(),0);assert.equal(Object.hasOwn(Object.getPrototypeOf(h.tab),'display'),false);
});
test('native controls save their values and refresh through the supported index API',async()=>{
 const h=await harness(),pages=h.tab.getSettingDefinitions(),replies=pages.find((page:any)=>page.name==='Replies').items;
 const format=replies.find((row:any)=>row.name==='Final answer format'),setting=new h.Setting(new Element());format.render(setting);await setting.el.controls[0].change('raw-markdown');assert.equal(h.plugin.settings.inlineStreaming.finalAnswerFormat,'raw-markdown');assert.equal(h.saves(),1);
 h.plugin.cloudChanged();assert.equal(h.updates(),1);assert.equal(h.plugin.nativeAccount,undefined);
 const settle=replies.find((row:any)=>row.name==='Settle completed threads'),toggle=new h.Setting(new Element());settle.render(toggle);await toggle.el.controls[0].change(false);assert.equal(h.plugin.settings.settlementJobs.length,0);
});
test('the visibility row shows pending status and clears it in place',async()=>{
 const h=await harness(),replies=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Replies').items;
 let status='Waiting for Test laptop.';
 h.plugin.threadVisibilityStatus=()=>status;
 const row=new h.Setting(new Element());
 replies.find((item:any)=>item.name==='Hide Obsidian threads in T3').render(row);
 const live=row.descEl.children.find(child=>child.attrs.role==='status');
 assert.equal(live?.text,status);
 const toggle=row.el.controls[0];status='';
 h.tab.refreshThreadVisibilityStatus();
 assert.equal(live?.text,'');
 assert.equal(row.el.controls[0],toggle);
 assert.equal(h.updates(),0);
});
test('Smart Send defaults off and saves each toggle',async()=>{
 const h=await harness(),row=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Replies').items.find((row:any)=>row.name==='Beta').items.find((row:any)=>row.name==='Smart Send');
 const setting=new h.Setting(new Element());row.render(setting);
 const toggle=setting.el.controls[0];assert.equal(toggle.value,false);
 await toggle.change(true);assert.equal(h.plugin.settings.smartSendEnabled,true);
 await toggle.change(false);assert.equal(h.plugin.settings.smartSendEnabled,false);
 assert.equal(h.saves(),2);
 const plugin=Object.assign(Object.create(h.Plugin.prototype),{settings:h.plugin.settings});
 assert.equal(plugin.sharedData({smartSendEnabled:true}).smartSendEnabled,true);
 assert.equal(plugin.sharedData({}).smartSendEnabled,false);
});

test('thread and note mode changes preserve links and reply streaming',async()=>{
 const h=await harness(true);h.plugin.settings.noteThreads=[{notePath:'A.md',threadId:'thread'}];const before=JSON.stringify(h.plugin.settings.noteThreads),pages=h.tab.getSettingDefinitions(),beta=pages.find((page:any)=>page.name==='Replies').items.find((item:any)=>item.name==='Beta');
 const setting=new h.Setting(new Element());beta.items[0].render(setting);assert.equal(setting.el.controls[0].value,'free');await setting.el.controls[0].change('one-to-one');assert.equal(h.plugin.settings.threadNoteMode,'one-to-one');assert.equal(JSON.stringify(h.plugin.settings.noteThreads),before);assert.equal(h.plugin.settings.inlineStreaming.enabled,true);
});

test('thread hiding starts off and saves only through its explicit cross-environment action',async()=>{
 const h=await harness(),row=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Replies').items.find((row:any)=>row.name==='Hide Obsidian threads in T3');
 const setting=new h.Setting(new Element()),changes:boolean[]=[];h.plugin.setThreadHiding=async(value:boolean)=>{changes.push(value);};row.render(setting);
 assert.equal(setting.el.controls[0].value,false);assert.match(row.desc,/all connected T3 environments/);assert.deepEqual(changes,[]);
 await setting.el.controls[0].change(true);assert.deepEqual(changes,[true]);
});

test('route text updates in place and detached rows stop receiving updates',async()=>{
 const h=await harness(),root=new Element(),setting=new h.Setting(root);let text='Active · Connected';
 const input=root.createEl('input');input.focus();Object.assign(setting.settingEl,{isConnected:true});
 h.plugin.routeDescription=()=>text;h.tab.routeRows.set('route',{setting,description:text});
 text='Disconnected · machine offline';h.tab.refreshRouteStatus();assert.equal(setting.description,text);assert.equal(input.focused,true);assert.equal(h.updates(),0);
 Object.assign(setting.settingEl,{isConnected:false});text='Active · Connected';h.tab.refreshRouteStatus();assert.equal(setting.description,'Disconnected · machine offline');assert.equal(h.tab.routeRows.size,0);
});

test('diagnostic switches save only device-specific local preferences and retain separate categories',async()=>{
 const h=await harness(),stored=new Map<string,unknown>(),shared={vaultId:'same-vault'};
 const device=(deviceId:string)=>Object.assign(Object.create(h.Plugin.prototype),{settings:shared,deviceId,diagnosticLogging:{connection:false,follow:false},app:{saveLocalStorage:(key:string,value:unknown)=>stored.set(key,value)},save:()=>assert.fail('Diagnostic settings must not write synced settings')});
 const phone=device('phone'),laptop=device('laptop');phone.setDiagnosticLogging('connection',true);
 assert.equal(phone.diagnosticLogging.connection,true);assert.equal(phone.diagnosticLogging.follow,false);assert.equal(laptop.diagnosticLogging.connection,false);
 assert.equal(stored.size,1);assert.ok(stored.has('t3-diagnostic-preferences-v1:same-vault:phone'));assert.equal(stored.has(laptop.diagnosticPreferenceKey()),false);
 phone.setDiagnosticLogging('follow',true);phone.setDiagnosticLogging('connection',false);
 assert.equal(phone.diagnosticLogging.follow,true);assert.equal(phone.diagnosticLogging.connection,false);assert.deepEqual(shared,{vaultId:'same-vault'});
 h.plugin.diagnosticLogging=phone.diagnosticLogging;h.plugin.setDiagnosticLogging=(category:string,enabled:boolean)=>phone.setDiagnosticLogging(category,enabled);
 const page=h.tab.getSettingDefinitions().find((item:any)=>item.name==='Advanced'),root=new Element(),setting=new h.Setting(root);page.items[0].render(setting);
 const rows=setting.el.children,connection=rows.find((row:any)=>row.text==='Connection logging'),follow=rows.find((row:any)=>row.text==='Follow logging');
 assert.ok(connection&&follow);assert.equal(connection.controls[0].value,false);assert.equal(follow.controls[0].value,true);
 connection.controls[0].change(true);assert.equal(phone.diagnosticLogging.connection,true);assert.equal(laptop.diagnosticLogging.connection,false);
});

test('the existing failure-log command exports both send failures and correlated diagnostics with since filtering',async()=>{
 const h=await harness(),at='2026-11-07T12:00:00.000Z';
 const journal=new EventJournal({load:async()=>undefined,save:async()=>{},id:()=> 'instance',now:()=>Date.parse(at),context:{deviceId:'phone'}},connectionDiagnosticPolicy);
 journal.record('stream.reconnecting',{threadId:'thread',bindingId:'binding',cause:'socket-close',closeCode:1006});
 const plugin=Object.assign(Object.create(h.Plugin.prototype),{settings:{vaultId:'vault'},deviceId:'phone',diagnosticLogging:{connection:true,follow:false},diagnostics:journal,clientMaintenance:{client:{loadedVersion:'test'}},app:{loadLocalStorage:()=>[{at,stage:'dispatch',elapsedMs:1,delivery:'accepted',threadId:'thread',error:{message:'failed'}}]}});
 try{
  const command={version:1,id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',kind:'send-failure-log',since:at};
  const result=await plugin.executeAgentCommand(command);assert.equal(result.client.loadedVersion,'test');assert.equal(result.failureLog.failures.length,1);assert.equal(result.failureLog.diagnostics.events.length,1);assert.equal(result.failureLog.diagnostics.events[0].fields.threadId,'thread');assert.equal(result.failureLog.diagnostics.enabled.connection,true);
  const later=await plugin.executeAgentCommand({...command,since:'2026-11-07T12:01:00.000Z'});assert.equal(later.failureLog.failures.length,0);assert.equal(later.failureLog.diagnostics.events.length,0);
  await plugin.exportDiagnostics();assert.equal(h.modalOpens(),1);
 }finally{await journal.close();}
});

test('Verify and connect keeps the typed code and focus instead of opening the route picker',async()=>{
 const h=await harness(true);let release:()=>void=()=>{};const codes:string[]=[];
 Object.assign(h.plugin,{connectionMethod:'connect',connectionGroups:()=>[],nativeAccount:null,emailLogin:{email:'user@example.com'},signInRetryAt:0,emailSignInPending:null,cloudError:'',signInExpired:false,
  finishEmailSignIn:async(code:string)=>{codes.push(code);h.plugin.emailSignInPending='verifying';h.plugin.cloudChanged();await new Promise<void>(resolve=>{release=resolve;});h.plugin.emailSignInPending=null;h.plugin.cloudError='Incorrect code.';h.plugin.cloudChanged();throw Error('Incorrect code.');}});
 const page=new Element(),row=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection').items[0],setting=new h.Setting(page);row.render(setting);page.scrollTop=640;
 const controls=()=>setting.settingEl.all().flatMap(el=>el.controls),code=()=>controls().find(control=>control.inputEl===h.tab.emailCodeInput);
 code().change('123456');code().inputEl.focus();
 const pending=controls().find(control=>control.text==='Verify and connect').click();
 assert.ok(controls().some(control=>control.text==='Verifying and connecting…'));
 assert.equal(code().value,'123456','A redraw keeps the typed code');assert.equal(page.scrollTop,640,'A redraw keeps the scroll position');assert.equal(testDocument.activeElement,code().inputEl,'Focus returns to the code box, not the route dropdown');
 release();await pending;
 assert.deepEqual(codes,['123456']);assert.equal(code().value,'123456','A failed code stays editable');assert.equal(testDocument.activeElement,code().inputEl);assert.equal(h.updates(),0,'Obsidian update() would focus the route dropdown');
 h.plugin.emailLogin={email:'user@example.com'};h.tab.refresh();assert.equal(code().value,'','A new code request starts with an empty box');
 Object.assign(setting.settingEl,{isConnected:false});h.tab.refresh();assert.equal(h.updates(),1,'A hidden section uses the supported full refresh');
 Object.assign(setting.settingEl,{isConnected:true});h.plugin.emailLogin=null;row.render(setting);assert.equal(h.tab.emailCode.value,'','The code is cleared once no code is pending');assert.equal(h.tab.emailCodeInput,undefined);
});

test('a route change returns focus to the route dropdown only on desktop',async()=>{
 for(const mobile of [false,true]){
  const h=await harness(mobile),choices:string[]=[];
  Object.assign(h.plugin,{connectionMethod:'connect',connectionGroups:()=>[],nativeAccount:null,emailLogin:null,signInRetryAt:0,emailSignInPending:null,cloudError:'',signInExpired:false,connectionChoice:async(value:string)=>{choices.push(value);}});
  const setting=new h.Setting(new Element());h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection').items[0].render(setting);
  const route=()=>setting.settingEl.all().flatMap(el=>el.controls).find(control=>control.selectEl===h.tab.routeSelect);
  route().selectEl.focus();await route().change('https');
  assert.deepEqual(choices,['https']);assert.equal(h.updates(),0);
  h.tab.emailCode={login:{},value:'123456'};h.plugin.connectionMethod='https';h.tab.refresh();assert.equal(h.tab.emailCode.value,'','Another route clears a pending code');
  assert.equal(testDocument.activeElement===route().selectEl,!mobile,mobile?'Focus would open the picker on a phone':'Keyboard focus returns to the route dropdown');
 }
});

test('setup stays offered until each computer has its shared tools; a refresh that reports a failure starts no setup',async()=>{
 const h=await harness(),installs:string[]=[];let prepared=0,cloudError='';
 Object.assign(h.plugin,{connectionMethod:'connect',connectionGroups:()=>[],nativeAccount:{identity:'user@example.com'},emailLogin:null,signInRetryAt:0,emailSignInPending:null,signInExpired:false,connecting:false,connectionSyncComplete:true,cloudMachines:[{environmentId:'env'}],machineErrors:{},cloudError:'',
  refreshMachines:async()=>{h.plugin.cloudError=cloudError;},
  agentToolMachines:()=>[{id:'env',name:'Server'}],
  agentToolsInspect:async()=>({providers:[{id:'codex',driver:'codex',name:'Codex'}],unsupported:[],windows:false,...(prepared?{manual:{path:'/scratch/mcp.json',config:'{}'}}:{})}),
  agentToolsStatus:async()=>({installed:false,owned:false}),
  agentToolsPrepare:async()=>{prepared++;return {path:'/scratch/mcp.json',config:'{}'};},
  agentToolsInstall:async(id:string,provider:any)=>{installs.push(id+':'+provider.id);},
  agentToolsRemove:async()=>{}});
 const page=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection'),connection=new h.Setting(new Element()),agents=new h.Setting(new Element());
 page.items[0].render(connection);page.items[1].render(agents);
 const button=(setting:any,text:string)=>setting.settingEl.all().flatMap((el:any)=>el.controls).find((control:any)=>control.text===text);
 cloudError='The T3 sign-in expired.';await button(connection,'Refresh connections').click();
 assert.deepEqual(installs,[],'A refresh that reports a failure does not start agent setup');assert.equal(prepared,0);
 // A computer whose agents use only a manual MCP client still needs the shared tools.
 h.plugin.agentToolsStatus=async()=>({installed:true,owned:true});await h.runTimers();page.items[1].render(agents);
 assert.ok(button(agents,'Set up agent tools'),'Setup stays available while the shared tools are missing');
 await button(agents,'Set up agent tools').click();await new Promise(resolve=>setImmediate(resolve));assert.equal(prepared,1);assert.deepEqual(installs,[]);
 page.items[1].render(agents);assert.equal(button(agents,'Set up agent tools'),undefined,'Nothing left to set up');
});
test('vault folders keep an unsaved change through redraws and a failed save',async()=>{
 const h=await harness(),saves:unknown[]=[];let folders=['/vaults/Notes'],fail=true;testDocument.activeElement=null;
 Object.assign(h.plugin,{agentToolMachines:()=>[{id:'env',name:'Server'}],
  agentToolsInspect:async()=>({providers:[],unsupported:[],windows:false,vaults:{folders}}),
  agentToolsSaveVaultFolders:async(id:string,shown:string[],input:string)=>{saves.push([id,[...shown],input]);if(fail)throw Error('Check the path.');folders=input.split('\n');return {folders,unlikely:[]};}});
 const agents=new h.Setting(new Element()),row=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection').items[1];
 row.render(agents);await h.runTimers();
 const area=()=>agents.settingEl.all().find((el:any)=>el.attrs['aria-label']==='Server vault folders')!;
 const save=()=>agents.settingEl.all().flatMap((el:any)=>el.controls).find((control:any)=>control.text==='Save folders').click();
 assert.equal(area().value,'/vaults/Notes');area().value='/vaults/Notes\n/vaults/Work';area().fire('input');row.render(agents);
 assert.equal(area().value,'/vaults/Notes\n/vaults/Work');
 save();await new Promise(resolve=>setImmediate(resolve));assert.equal(area().value,'/vaults/Notes\n/vaults/Work');assert.deepEqual(folders,['/vaults/Notes']);
 fail=false;save();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(folders,['/vaults/Notes','/vaults/Work']);
 assert.deepEqual(saves,[['env',['/vaults/Notes'],'/vaults/Notes\n/vaults/Work'],['env',['/vaults/Notes'],'/vaults/Notes\n/vaults/Work']]);
 assert.equal(area().value,'/vaults/Notes\n/vaults/Work');
 // Another device adds a folder while this device has a draft and the cursor.
 const editing=area();editing.value='/vaults/Notes';editing.fire('input');editing.focus();folders=[...folders,'/vaults/Phone'];
 await h.runTimers();assert.equal(area(),editing,'A scan does not replace the box that the user types in');
 testDocument.activeElement=null;await h.runTimers();assert.notEqual(area(),editing);assert.equal(area().value,'/vaults/Notes');
 save();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(saves.at(-1),['env',['/vaults/Notes','/vaults/Work'],'/vaults/Notes'],'The save compares with the list that the draft started from');
 let finish=()=>{};Object.assign(h.plugin,{agentToolsSaveVaultFolders:()=>new Promise(resolve=>{finish=()=>{resolve({folders,unlikely:[]});};})});
 area().focus();const clicked=area();save();const typing=area();assert.notEqual(typing,clicked,'The start of a save draws the locked box');assert.equal((typing as any).disabled,true);typing.focus();finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(area(),typing,'The end of a save does not replace the box that the user types in');
 testDocument.activeElement=null;await h.runTimers();assert.notEqual(area(),typing);
});
test('agent setup does not replace the vault folder box while the user types',async()=>{
 const h=await harness(),setups:(()=>void)[]=[];testDocument.activeElement=null;
 Object.assign(h.plugin,{connectionMethod:'connect',connectionGroups:()=>[],nativeAccount:{identity:'user@example.com'},emailLogin:null,signInRetryAt:0,emailSignInPending:null,cloudError:'',signInExpired:false,connecting:false,connectionSyncComplete:true,cloudMachines:[{environmentId:'env'}],machineErrors:{},
  refreshMachines:async()=>{},agentToolMachines:()=>[{id:'env',name:'Server'}],
  agentToolsInspect:async()=>({providers:[{id:'codex',driver:'codex',name:'Codex'}],unsupported:[],windows:false,vaults:{folders:['/vaults/Notes']}}),
  agentToolsStatus:async()=>({installed:false,owned:false}),
  agentToolsPrepare:()=>new Promise(resolve=>{setups.push(()=>{resolve({path:'/scratch/mcp.json',config:'{}'});});}),
  agentToolsInstall:async()=>{},agentToolsRemove:async()=>{}});
 const page=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection'),connection=new h.Setting(new Element()),agents=new h.Setting(new Element());
 page.items[0].render(connection);page.items[1].render(agents);await h.runTimers();
 const area=()=>agents.settingEl.all().find((el:any)=>el.attrs['aria-label']==='Server vault folders')!;
 const connect=()=>{connection.settingEl.all().flatMap((el:any)=>el.controls).find((control:any)=>control.text==='Refresh connections').click();};
 const until=async(done:()=>boolean)=>{for(let turn=0;turn<50&&!done();turn++)await new Promise(resolve=>setImmediate(resolve));assert.ok(done());};
 const typing=area();typing.focus();connect();await until(()=>setups.length===1);
 assert.equal(area(),typing,'The start of a setup keeps the box');
 connect();await new Promise(resolve=>setImmediate(resolve));setups[0]!();await until(()=>setups.length===2);
 assert.equal(area(),typing,'The setup of a computer that was connected during a setup keeps the box');
 setups[1]!();await new Promise(resolve=>setImmediate(resolve));assert.equal(area(),typing);
 testDocument.activeElement=null;await h.runTimers();assert.notEqual(area(),typing,'The page is drawn again after the user leaves the box');
});
test('the save notice does not promise the folders to agents that are disabled',async()=>{
 const h=await harness(),codex={id:'codex',driver:'codex',name:'Codex'};let enabled=false;testDocument.activeElement=null;
 Object.assign(h.plugin,{agentToolMachines:()=>[{id:'env',name:'Server'}],
  agentToolsInspect:async()=>({providers:enabled?[codex]:[],inactive:enabled?[]:[codex],unsupported:[],windows:false,vaults:{folders:[]}}),
  agentToolsStatus:async()=>({installed:true,owned:true}),
  agentToolsSaveVaultFolders:async()=>({folders:['/vaults/Work'],unlikely:['/vaults/Work']})});
 const agents=new h.Setting(new Element()),row=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection').items[1];
 const save=async()=>{const before=notices.length;row.render(agents);await h.runTimers();row.render(agents);agents.settingEl.all().flatMap((el:any)=>el.controls).find((control:any)=>control.text==='Save folders').click();for(let turn=0;turn<20&&notices.length===before;turn++)await new Promise(resolve=>setImmediate(resolve));assert.equal(notices.length,before+1);return notices.at(-1)!;};
 const text=await save();assert.match(text,/Others need the current tools/);assert.match(text,/no settings folder there with the name that this vault uses/);
 enabled=true;assert.match(await save(),/Agents can use them now/);
 Object.assign(h.plugin,{agentToolsSaveVaultFolders:async()=>({folders:[],unlikely:[]})});assert.match(await save(),/folders cleared.*no longer read/);
});
test('an unreachable computer stays visible in Vault folders with its error',async()=>{
 const h=await harness();testDocument.activeElement=null;Object.assign(h.plugin,{agentToolMachines:()=>[{id:'env',name:'Server'}],agentToolsInspect:async()=>{throw Error('Computer is offline');}});
 const agents=new h.Setting(new Element());h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection').items[1].render(agents);await h.runTimers();
 const details=agents.settingEl.all().find((el:any)=>el.tag==='details'&&el.children[0].text==='Vault folders');assert.ok(details?.all().some((el:any)=>el.text==='Server'));
});
test('connecting a computer also sets up its agent tools; failures and background redraws change nothing',async()=>{
 const h=await harness(),installs:string[]=[];let refreshFails=false;const installed=new Set<string>();
 Object.assign(h.plugin,{connectionMethod:'connect',connectionGroups:()=>[],nativeAccount:{identity:'user@example.com'},emailLogin:null,signInRetryAt:0,emailSignInPending:null,cloudError:'',signInExpired:false,connecting:false,connectionSyncComplete:true,cloudMachines:[{environmentId:'env'}],machineErrors:{},
  refreshMachines:async()=>{if(refreshFails)throw Error('Offline.');h.plugin.cloudError='';},
  agentToolMachines:()=>[{id:'env',name:'Server'}],
  agentToolsInspect:async()=>({providers:[{id:'codex',driver:'codex',name:'Codex'}],unsupported:[],windows:false}),
  agentToolsStatus:async(id:string,provider:any)=>({installed:installed.has(id+':'+provider.id),owned:installed.has(id+':'+provider.id)}),
  agentToolsPrepare:async()=>({path:'/scratch/mcp.json',config:'{}'}),
  agentToolsInstall:async(id:string,provider:any,runtime:string)=>{installs.push(id+':'+provider.id+':'+runtime);installed.add(id+':'+provider.id);},
  agentToolsRemove:async()=>{}});
 const page=h.tab.getSettingDefinitions().find((page:any)=>page.name==='Connection'),connection=new h.Setting(new Element()),agents=new h.Setting(new Element());
 assert.deepEqual(Array.from(page.items,(row:any)=>row.name),['Connections','Agent note editing']);
 page.items[0].render(connection);page.items[1].render(agents);
 const button=(setting:any,text:string)=>setting.settingEl.all().flatMap((el:any)=>el.controls).find((control:any)=>control.text===text);
 assert.equal(button(agents,'Connect MCP'),undefined,'One flow: no separate Connect MCP button');
 h.plugin.cloudChanged();h.tab.refresh();assert.deepEqual(installs,[],'Background redraws never change agent settings');
 refreshFails=true;await button(connection,'Refresh connections').click();assert.deepEqual(installs,[],'A failed connection does not start agent setup');
 refreshFails=false;await button(connection,'Refresh connections').click();assert.deepEqual(installs,['env:codex:python3']);
 const status=agents.settingEl.all().find((el:any)=>el.attrs.role==='status');assert.equal(status?.children[0]?.text,'Agent tools are set up');
 await button(connection,'Refresh connections').click();assert.deepEqual(installs,['env:codex:python3'],'Current setups are kept');
});
