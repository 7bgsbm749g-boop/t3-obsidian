import {moveSmartNotes,rememberResponse,prepareSmartSend} from '../src/notes/smart-send';
import {contextBindingIds} from '../src/notes/note-context';
import {commandId,sendDirect} from '../src/connection/direct';
import {PLUGIN_PERMISSIONS} from '../src/connection/environment-permissions';
import {applyThreadItem} from '../src/conversations/inline-thread';
import {responseAnchor} from '../src/responses/native-response-projection';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from './obsidian-context';
import {webcrypto,randomUUID} from 'node:crypto';
import {indexedDB} from 'fake-indexeddb';

async function folderMenuHarness(initial?:any,customFetch?:(url:string,options:any)=>Promise<Response>){
  let local:any={deviceId:randomUUID(),pairedSessions:{c:{url:'https://folder.example',environmentId:'env',token:'test',expiresAt:Date.now()+600000}}};
  const project={id:'project',title:'Writing',workspaceRoot:'/writing',connectionId:'c',connectionName:'Laptop'};
  const shared:any[]=initial?[initial]:[],modals:any[]=[],notices:string[]=[];
  let threadsReply:any[]|undefined,projectsReply:any[]|undefined;
  let fileMenu:(...args:any[])=>void=()=>{},editorMenu:(...args:any[])=>void=()=>{},failSave=false,networkRequests=0;
  class Element {
    text='';cls='';tag='';settings:any[]=[];children:Element[]=[];disabled=false;onclick?:()=>any;oninput?:()=>any;value='';
    attrs:Record<string,string>={};
    addClass(){}setAttribute(key:string,value:string){this.attrs[key]=value;}
    createDiv(options?:any){return this.createEl('div',options);}
    querySelector(tag:string):Element|undefined{return this.children.find(child=>child.tag===tag)??this.children.map(child=>child.querySelector(tag)).find(Boolean);}
    empty(){this.settings=[];this.children=[];}
    setText(value:string){this.text=value;}
    events:Record<string,Function>={};
    addEventListener(name:string,callback:Function){this.events[name]=callback;}
    click(){if(!this.disabled)return this.onclick?.()??this.events.click?.();}
    createEl(_tag:string,options?:{text?:string;cls?:string;attr?:Record<string,string>}){const child=new Element();child.attrs={...options?.attr};child.tag=_tag;child.text=options?.text??'';child.cls=options?.cls??'';this.children.push(child);return child;}createSpan(options:any={}){return Reflect.apply(this.createEl,this,['span',options]);}
  }
  class Control {
    value:any;disabled=false;text='';handler:(value?:any)=>any=()=>{};
    inputEl={addEventListener:()=>{}};
    setValue(value:any){this.value=value;return this;}
    setPlaceholder(_value:string){return this;}
    addOption(_key:string,_value:string){return this;}
    setDisabled(value:boolean){this.disabled=value;return this;}
    setButtonText(text:string){this.text=text;return this;}
    setCta(){return this;}
    onChange(handler:(value:any)=>any){this.handler=handler;return this;}
    onClick(handler:()=>any){this.handler=handler;return this;}
    change(value:any){this.value=value;return this.handler(value);}
    async click(){if(!this.disabled)await this.handler();}
  }
  class Setting {
    name='';controls:Control[]=[];
    constructor(element:Element){element.settings.push(this);}
    setClass(_value:string){return this;}
    setName(name:string){this.name=name;return this;}
    setDesc(_value:string){return this;}
    setDisabled(value:boolean){for(const control of this.controls)control.disabled=value;return this;}
    private add(callback:(control:Control)=>void){const control=new Control();this.controls.push(control);callback(control);return this;}
    addToggle(callback:(control:Control)=>void){return this.add(callback);}
    addText(callback:(control:Control)=>void){return this.add(callback);}
    addDropdown(callback:(control:Control)=>void){return this.add(callback);}
    addButton(callback:(control:Control)=>void){return this.add(callback);}
  }
  class Modal {
    contentEl=new Element();titleEl=new Element();modalEl=new Element();closed=false;
    constructor(public app:any){}
    open(){modals.push(this);(this as any).onOpen?.();}
    close(){this.closed=true;(this as any).onClose?.();}
    onClose(){}
    setPlaceholder(_value:string){return this;}
  }
  class Base {}
  const commands=new Map<string,any>();
  class Folder {path='Notes';name='Notes';}
  class File {extension='md';constructor(public path:string){}}
  const folder=new Folder();
  const folders=new Map([[folder.path,folder]]);
  const addFolder=(path:string)=>{const item=new Folder();item.path=path;item.name=path.split('/').at(-1)!;folders.set(path,item);return item;};
  class Plugin {
    manifest={id:'t-three-code'};
    app={loadLocalStorage:()=>local,saveLocalStorage:(_:string,value:any)=>{local=value;},
      workspace:{getActiveViewOfType:()=>undefined,getLeavesOfType:()=>[],onLayoutReady:()=>{},on:(name:string,callback:(...args:any[])=>void)=>{if(name==='file-menu')fileMenu=callback;if(name==='editor-menu')editorMenu=callback;}},
      vault:{getName:()=> 'Notes',read:async()=> '# Synthetic note',getAbstractFileByPath:(path:string)=>folders.get(path),getFileByPath:(path:string)=>({path})},
    };
    async loadData(){return {...(shared.at(-1)??{}),paired:[{id:'c',name:'Laptop',url:'https://folder.example',environmentId:'env'}],directProjects:[project]};}
    async saveData(data:any){if(failSave)throw Error('Simulated settings storage failure');shared.push(data);}
    addSettingTab(){}registerEvent(){}addCommand(command:any){commands.set(command.id,command);}register(_cleanup:()=>void){}
  }
  class MenuItem {
    title='';disabled=false;submenu?:Menu;callback:(event?:{ctrlKey?:boolean})=>any=()=>{};
    setTitle(title:string){this.title=title;return this;}
    setIcon(_icon:string){return this;}
    setDisabled(value:boolean){this.disabled=value;return this;}
    setSubmenu(){return this.submenu=new Menu();}
    onClick(callback:(event?:{ctrlKey?:boolean})=>any){this.callback=callback;return this;}
  }
  class Menu {
    items:MenuItem[]=[];
    addItem(callback:(item:MenuItem)=>void){const item=new MenuItem();this.items.push(item);callback(item);return this;}
    addSeparator(){return this;}
  }
  const api={setIcon:()=>{},Plugin,Menu,Platform:{isMobile:true},TFolder:Folder,TFile:File,Modal,FuzzySuggestModal:Modal,ItemView:Base,PluginSettingTab:Base,Setting,Notice:class{constructor(text:string){notices.push(text);}hide(){}}};
  const module={exports:{} as any};
  runInNewContext(await readFile('dist/main.js','utf8'),{
    module,exports:module.exports,window:{},require:(name:string)=>{assert.equal(name,'obsidian');return api;},indexedDB,
    document:{createElement:()=>({})},
    fetch:async(url:string,options:any)=>{if(customFetch)return customFetch(url,options);networkRequests++;assert.equal(options?.method??'GET','GET','Folder linking must never dispatch T3 commands');if(threadsReply===undefined&&projectsReply===undefined)throw Error('Link configuration must not dispatch or scan T3');return new Response(JSON.stringify(url.endsWith('/environment')?{environmentId:'env',label:'Laptop',orchestrationProtocolVersion:2}:{threads:threadsReply,projects:projectsReply}));},
    Headers,Response,AbortController,DOMException,URLSearchParams,URL,TextEncoder,TextDecoder,structuredClone,crypto:webcrypto,setTimeout,clearTimeout,console,
  },{timeout:5000});
  const plugin=new module.exports.default();await plugin.onload();
  // Folder tests isolate routing from the machine catalog, which has its own checks.
  const destinationContext=plugin.destinationContext.bind(plugin);
  plugin.destinationContext=(...args:any[])=>({...destinationContext(...args),getModels:async()=>({selection:{instanceId:'fixture',model:'fixture-model'},models:[{selection:{instanceId:'fixture',model:'fixture-model'},label:'Fixture model',provider:'Fixture',options:[],commands:[],skills:[]}]})});
  const open=async()=>{
    const menu=new Menu();fileMenu(menu,folder,'file-explorer-context-menu');
    const entry=menu.items.find(item=>item.title==='Link to T3 Code');assert.ok(entry?.submenu);
    const target=entry.submenu.items.find(item=>item.title.startsWith('Link to Writing · Laptop'));assert.ok(target);
    await target.callback();return modals.at(-1);
  };
  const setting=(modal:Modal,name:string)=>{const item=descendants(modal.contentEl).flatMap(el=>el.settings).find(item=>item.name===name);assert.ok(item);return item as Setting;};
  const button=(modal:Modal,text:string)=>{const item=descendants(modal.contentEl).flatMap(el=>[el,...el.settings.flatMap((setting:Setting)=>setting.controls)]).find(control=>control.text===text);assert.ok(item);return item as Control;};
  return {rawDestinationContext:destinationContext,plugin,commands,open,setting,button,shared,notices,project,modals,addFolder,setProjects:(value:any[])=>{projectsReply=value;},setThreads:(value:any[])=>{threadsReply=value;},folderMenu:(root=false)=>{const menu=new Menu();const selected=new Folder();if(root){selected.path='/';selected.name='Notes';}fileMenu(menu,selected,'file-explorer-context-menu');return menu;},fileMenu:(path:string,mobile:boolean)=>{api.Platform.isMobile=mobile;const menu=new Menu();const file=new File(path);fileMenu(menu,file,'file-explorer-context-menu');return {menu,file};},editorMenu:(editor:any,view:any)=>{const menu=new Menu();editorMenu(menu,editor,view);return menu;},networkRequests:()=>networkRequests,setFailSave:(value:boolean)=>{failSave=value;}};
}

test('agent folder commands use verified metadata, UI persistence, and the subsequent note send route',async()=>{
  const h=await folderMenuHarness();
  try{
    const live={...h.project,title:'Live repository title',workspaceRoot:'/live/repository'};h.setProjects([live]);
    let refreshes=0;h.plugin.folderIndicators={refresh:()=>{refreshes++;},dispose:()=>{}};
    const remembered={notePath:'Notes/A.md',projectId:'previous',threadId:'previous-thread',connectionId:'c',workspaceRoot:'/previous',selectedAt:new Date().toISOString()};
    h.plugin.settings.noteThreads=[remembered];await h.plugin.save();
    const command={version:1,id:randomUUID(),kind:'link-folder',folderPath:'Notes',projectId:'project',connectionId:'c',environmentId:'env',mode:'project',relink:false};
    const result=await h.plugin.executeAgentCommand(command);
    assert.equal(result.directLink.projectTitle,live.title);assert.equal(result.directLink.workspaceRoot,live.workspaceRoot);
    assert.equal(h.shared.at(-1).folderLinks[0].environmentId,'env');assert.ok(refreshes>0);
    assert.equal(h.plugin.settings.pending.length,0);assert.equal(h.modals.length,0);assert.equal(h.plugin.settings.noteThreads[0].threadId,remembered.threadId);
    const requests=h.networkRequests(),saves=h.shared.length;
    assert.equal(JSON.stringify(await h.plugin.executeAgentCommand(command)),JSON.stringify(result));assert.equal(h.networkRequests(),requests);assert.equal(h.shared.length,saves);
    const file={path:'Notes/A.md'};h.plugin.app.vault.getFileByPath=()=>file;
    const sent:any[]=[];h.plugin.send=async(_file:any,project:any,options:any)=>{sent.push({project,options});return {threadId:'new-thread',request:{id:options.id,project}};};
    await h.plugin.executeNoteCommand({version:1,id:randomUUID(),kind:'send-note',notePath:file.path,destinations:[],streamReply:false});
    assert.equal(sent[0].project.workspaceRoot,live.workspaceRoot);assert.equal(sent[0].options.folderLink.id,result.directLink.id);
    assert.equal(h.plugin.settings.noteThreads[0].threadId,remembered.threadId);
    const inspect=await h.plugin.executeAgentCommand({version:1,id:randomUUID(),kind:'inspect-folder',folderPath:'Notes'});assert.equal(inspect.effectiveLink.projectId,'project');
    const unlinked=await h.plugin.executeAgentCommand({version:1,id:randomUUID(),kind:'unlink-folder',folderPath:'Notes'});assert.equal(unlinked.directLink,null);assert.equal(h.shared.at(-1).folderLinks.length,0);
  }finally{h.plugin.onunload();}
});

test('agent failures preserve UI-created links and do not create missing self projects',async()=>{
  const h=await folderMenuHarness();
  try{
    const modal=await h.open();await h.button(modal,'Link').click();const saved=JSON.stringify(h.plugin.settings.folderLinks);
    const make=(extra:any={})=>({version:1,id:randomUUID(),kind:'link-folder',folderPath:'Notes',projectId:'project',connectionId:'c',environmentId:'env',mode:'project',relink:true,...extra});
    await assert.rejects(h.plugin.executeAgentCommand(make({environmentId:'wrong'})),/exact folder destination/);assert.equal(JSON.stringify(h.plugin.settings.folderLinks),saved);
    h.setProjects([]);await assert.rejects(h.plugin.executeAgentCommand(make()),/project is unavailable/);assert.equal(JSON.stringify(h.plugin.settings.folderLinks),saved);
    h.setProjects([h.project]);await assert.rejects(h.plugin.executeAgentCommand(make({mode:'self'})),/verified vault connection machine/);assert.equal(JSON.stringify(h.plugin.settings.folderLinks),saved);
    h.setProjects([{...h.project,id:'other'}]);h.setFailSave(true);
    const request=make({projectId:'other'});await assert.rejects(h.plugin.executeAgentCommand(request),/storage failure/);assert.equal(JSON.stringify(h.plugin.settings.folderLinks),saved);assert.equal(h.plugin.settings.directProjects[0].id,'project');
    h.setFailSave(false);const result=await h.plugin.executeAgentCommand(request);assert.equal(result.directLink.projectId,'other');
    assert.equal(h.plugin.settings.pending.length,0);assert.equal(h.plugin.settings.noteThreads.length,0);
  }finally{h.plugin.onunload();}
});

test('folder menu opens an inactive link dialog; cancel is inert and Link alone persists',{timeout:5000},async()=>{
  const h=await folderMenuHarness();
  try{
    const saves=h.shared.length;
    const cancelled=await h.open();
    assert.equal(h.plugin.settings.folderLinks.length,0);
    assert.equal(h.shared.length,saves);
    await h.button(cancelled,'Cancel').click();
    assert.equal(cancelled.closed,true);assert.equal(h.shared.length,saves);
    const modal=await h.open();
    await h.button(modal,'Link').click();
    assert.equal(modal.closed,true);
    assert.equal(h.plugin.settings.folderLinks.length,1);
    assert.equal(h.shared.at(-1).folderLinks[0].environmentId,'env');
    assert.equal(h.networkRequests(),0);
  }finally{h.plugin.onunload();}
});

for(const mobile of [false,true])test(`choosing a destination in a linked folder offers new and existing threads on ${mobile?'mobile':'desktop'}`,async()=>{
  const h=await folderMenuHarness();
  try{
    const nested={...h.project,id:'nested',title:'Nested'};
    h.plugin.settings.directProjects.push(nested);
    h.plugin.settings.folderLinks=[{id:'parent',folderPath:'Notes',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot,connectionId:'c',self:false},
      {id:'inner',folderPath:'Notes/Inner',projectId:nested.id,projectTitle:nested.title,workspaceRoot:nested.workspaceRoot,connectionId:'c',self:false}];
    const sent:any[]=[];h.plugin.send=async(file:any,project:any,options:any)=>{sent.push({file,project,options});};
    const {file}=h.fileMenu('Notes/Inner/note.md',mobile),choose=()=>h.plugin.openPaletteAction('','',true,{file});
    await choose();
    const choices=h.modals.at(-1);assert.ok(choices);
    assert.equal(choices.constructor.name,'NoteSendDestination');
    assert.equal(choices.titleEl.text,'Send to T3');
    assert.equal(choices.destination,undefined);assert.equal(sent.length,0);
    await choices.choose();
    assert.equal(sent.length,1);assert.equal(sent[0].file,file);assert.equal(sent[0].project.id,'nested');assert.equal(sent[0].options.threadId,undefined);
    h.plugin.settings.noteThreads.push({notePath:'Notes/Inner/note.md',threadId:'previous-parent-thread',projectId:h.project.id,workspaceRoot:h.project.workspaceRoot,connectionId:'c',selectedAt:'2026-09-28T00:00:00Z'});
    h.setThreads([{id:'thread',projectId:'nested',title:'Existing',updatedAt:'2026-09-19',session:{status:'running',activeTurnId:'turn'},latestTurn:{state:'running'}},
      {id:'foreign',projectId:h.project.id,title:'Remembered project',updatedAt:'2026-09-20'},
      {id:'archived',projectId:'nested',title:'Archived',archivedAt:'2026-09-19'}]);
    await choose();const composer=h.modals.at(-1);await composer.pickExisting();
    const picker=h.modals.at(-1);assert.equal(picker.getItems().length,1);
    assert.equal(picker.getItems()[0].id,'foreign');
    assert.match(picker.getItemText(picker.getItems()[0]),/Remembered project · Idle/);
    await picker.onChooseItem(picker.getItems()[0]);await idle();
    assert.equal(sent.length,1,'Choosing an existing thread must not send');assert.equal(composer.destination.threadId,'foreign');
    h.plugin.settings.folderLinks[1].projectId=h.project.id;
    await composer.choose();
    assert.equal(sent.length,2,'The explicit send keeps the displayed project choice after folder links change');
    assert.equal(sent[1].options.threadId,'foreign');assert.equal(sent[1].project.id,h.project.id);
  }finally{h.plugin.onunload();}
});

test('unlinked and root notes open the project-name destination dialog on desktop',async()=>{
  const h=await folderMenuHarness(),choose=(path:string)=>h.plugin.openPaletteAction('','',true,{file:h.fileMenu(path,false).file});
  try{
    await choose('Unlinked/note.md');
    let modal=h.modals.at(-1);
    assert.equal(modal.host.getProjectName(),'No project');
    // The guessed machine is fixed for this composer, so its No project row names that machine.
    assert.equal(modal.host.getProjectChoices().slice(0,2).map((item:any)=>item.key).join(','),'folder:new,thread:no-project:c');
    modal.close();
    h.plugin.settings.folderLinks=[{id:'root',folderPath:'/',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot,connectionId:'c',self:false}];
    await choose('note.md');
    modal=h.modals.at(-1);assert.equal(modal.host.getProjectName(),'No project');
  }finally{h.plugin.onunload();}
});

for(const mobile of [false,true])test(`note and selection menus on ${mobile?'mobile':'desktop'} open the composer and offer no direct send`,async()=>{
  const h=await folderMenuHarness(),asked:any[]=[];h.plugin.openAsk=(...args:any[])=>{asked.push(args);};
  try{
    const {menu,file}=h.fileMenu('Notes/note.md',mobile),text='First instruction.';let selected='';
    const editor={getValue:()=>text,getSelection:()=>selected,getCursor:(which?:string)=>which==='from'?0:selected.length,posToOffset:(offset:number)=>offset,offsetToPos:(offset:number)=>offset};
    const view={file,editor,getMode:()=>'source',getViewData:()=>text};
    const check=async(items:ReturnType<typeof h.editorMenu>['items'],selection:string|undefined)=>{
      assert.equal(items.filter(item=>/send/i.test(item.title)).map(item=>item.title).join(),'');
      const ask=items.filter(item=>item.title==='Ask agent…');assert.equal(ask.length,1);
      const count=asked.length;await ask[0].callback();
      assert.equal(asked.length,count+1);assert.equal(asked.at(-1)[0],file);assert.equal(asked.at(-1)[1],selection);
    };
    await check(menu.items,undefined);
    await check(h.editorMenu(editor,view).items,'');
    selected='First';await check(h.editorMenu(editor,view).items,'First');
    assert.ok(asked.at(-1)[2].anchor,'The composer receives the captured selection');
    h.plugin.busy=true;
    for(const items of [h.fileMenu('Notes/note.md',mobile).menu.items,h.editorMenu(editor,view).items])assert.equal(items.find(item=>item.title==='Ask agent…')!.disabled,true);
  }finally{h.plugin.onunload();}
});

test('folder Unlink follows Create T3 project and removes only the direct link',async()=>{
  const h=await folderMenuHarness();
  try{
    const modal=await h.open();await h.button(modal,'Link').click();
    const direct=h.plugin.settings.folderLinks[0];
    const parent={...direct,id:'parent',folderPath:'/'};
    const nested={...direct,id:'nested',folderPath:'Notes/Inner'};
    const unrelated={...direct,id:'unrelated',folderPath:'Other'};
    h.plugin.settings.folderLinks=[parent,direct,nested,unrelated];
    const remembered={notePath:'Notes/note.md',projectId:'project',threadId:'remembered',connectionId:'c',workspaceRoot:'/writing',selectedAt:new Date().toISOString()};
    h.plugin.settings.noteThreads=[remembered];await h.plugin.save();
    let refreshes=0;h.plugin.folderIndicators={refresh:()=>{refreshes++;},dispose:()=>{}};
    h.plugin.projects=()=>[]; // A saved link remains removable while T3 is unavailable.
    const submenu=h.folderMenu().items[0].submenu!;
    const createIndex=submenu.items.findIndex(item=>item.title==='Create T3 project…');
    const unlink=submenu.items[createIndex+1];assert.equal(unlink.title,'Unlink');assert.equal(unlink.disabled,false);
    const requests=h.networkRequests(),modalCount=h.modals.length;
    await unlink.callback();
    assert.equal(h.plugin.settings.folderLinks.map((link:any)=>link.folderPath).join(','),'/,Notes/Inner,Other');
    assert.equal(h.shared.at(-1).folderLinks.map((link:any)=>link.folderPath).join(','),'/,Notes/Inner,Other');
    assert.equal(h.shared.at(-1).folderLinkChanges.find((change:any)=>change.folderPath==='Notes').link,null);
    assert.equal(h.plugin.settings.noteThreads[0].threadId,remembered.threadId);
    assert.equal(h.networkRequests(),requests);assert.equal(h.modals.length,modalCount);assert.ok(refreshes>0);
    assert.equal(h.plugin.settings.pending.length,0);assert.equal(h.notices.at(-1),'Notes unlinked from T3 Code.');
    assert.equal(h.folderMenu().items[0].submenu!.items.find(item=>item.title==='Unlink')!.disabled,true,'An inherited link is not a direct link');
  }finally{h.plugin.onunload();}
});

test('folder Unlink affects direct child links while the legacy vault connection stays out of the menu',async()=>{
  const h=await folderMenuHarness();
  try{
    const unlink=(root=false)=>h.folderMenu(root).items[0].submenu!.items.find(item=>item.title==='Unlink')!;
    assert.equal(unlink().disabled,true);assert.equal(h.folderMenu(true).items.length,0);
    const modal=await h.open();await h.button(modal,'Link').click();
    const direct=h.plugin.settings.folderLinks[0];
    h.plugin.settings.folderLinks=[{...direct,id:'root',folderPath:'/'},direct];await h.plugin.save();
    assert.equal(h.folderMenu(true).items.length,0);await unlink().callback();
    assert.equal(h.plugin.settings.folderLinks.length,1);assert.equal(h.plugin.settings.folderLinks[0].folderPath,'/');
    assert.equal(h.folderMenu(true).items.length,0);assert.equal(unlink().disabled,true);
    assert.equal(h.networkRequests(),0);
  }finally{h.plugin.onunload();}
});

test('mobile resolves a legacy local vault location through its exact discovered project and authenticated machine',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.settings.folderLinks=[{id:'root',folderPath:'/',projectId:h.project.id,projectTitle:'Old vault',workspaceRoot:h.project.workspaceRoot,connectionId:'',self:true}];
    assert.equal(h.plugin.vaultConnection().connectionId,'c');assert.equal(h.plugin.defaultNoProjectMachine(),'c');
    h.plugin.settings.vaultHost={connectionId:'offline',environmentId:'offline-env',workspaceRoot:h.project.workspaceRoot};
    assert.equal(h.plugin.defaultNoProjectMachine(),'offline','An explicit unknown host must not be replaced by a same-path project on a different machine');
  }finally{h.plugin.onunload();}
});

test('default No project uses a paired loopback API and stages in its exact project workspace',async()=>{
 const h=await folderMenuHarness();
 try{
  const local={id:'loopback',name:'Local T3',environmentId:'local-env',url:'http://127.0.0.1:3773'};h.plugin.settings.paired.push(local);
  const reads:any[]=[];h.plugin.readNoProjectProject=async(connection:any)=>{reads.push(connection);return {id:'local-scratch',title:'No project',workspaceRoot:'/local-scratch'};};
  const target=await h.plugin.noProjectTarget();assert.equal(target.project.connectionId,local.id);assert.equal(h.plugin.defaultNoProjectMachine(),local.id);
  assert.equal(reads.length,1);assert.equal(reads[0].transport,'direct');assert.equal(reads[0].environmentId,local.environmentId);
  const host=await h.plugin.localResponseTarget({project:target.project,connection:reads[0]});assert.equal(host.workspaceRoot,'/local-scratch');assert.equal(host.environmentId,local.environmentId);
 }finally{h.plugin.onunload();}
});

test('No project never opens a machine-chooser modal, even with multiple machines',async()=>{
 const h=await folderMenuHarness(),notices=h.notices.length;
 try{
  const bundle=await readFile('dist/main.js','utf8');
  assert.equal(bundle.includes('ConnectedMachineModal'),false);
  assert.equal(bundle.includes('Choose a connected T3 machine'),false);
  const reads:any[]=[];h.plugin.readNoProjectProject=async(connection:any)=>{reads.push(connection);return {id:'remote-scratch',title:'No project',workspaceRoot:'/remote-scratch'};};
  const result=await h.plugin.noProjectTarget();assert.equal(result.project.connectionId,'c');assert.equal(reads.length,1);assert.equal(reads[0].transport,'direct');assert.equal(h.modals.length,0);assert.equal(h.notices.length,notices);
  await assert.rejects(h.plugin.noProjectTarget('thread:no-project:local'),/selected local T3/);assert.equal(reads.length,1);
  // Even with multiple machines and no prior choice, the real defaultNoProjectMachine selects deterministically without a modal.
  h.plugin.cloudMachines=[{environmentId:'other',name:'Other',url:'https://other.example'}];
  assert.equal(h.plugin.defaultNoProjectMachine(),'c');
  assert.equal((await h.plugin.noProjectTarget()).project.connectionId,'c');
  assert.equal(h.modals.length,0);assert.equal(reads.length,1,'Selecting the same machine reuses only its verified catalog identity');
  h.plugin.cloudMachines=[];
  h.plugin.settings.paired.push({id:'other',name:'Other',url:'https://other.example',environmentId:'other'});
  assert.equal(h.plugin.defaultNoProjectMachine(),'c');
  assert.equal((await h.plugin.noProjectTarget()).project.connectionId,'c');
  assert.equal(h.modals.length,0);assert.equal(reads.length,1);
 }finally{h.plugin.onunload();}
});

test('an explicit or default selected machine failure never falls through to a different environment',async()=>{
 const h=await folderMenuHarness();
 try{
  h.plugin.settings.paired.push({id:'loopback',name:'Local',environmentId:'local-env',url:'http://127.0.0.1:3773'});
  const reads:string[]=[];h.plugin.readNoProjectProject=async(connection:any)=>{reads.push(connection.environmentId);if(connection.environmentId==='local-env')throw Error('Selected machine unavailable');return {id:'remote-scratch',title:'No project',workspaceRoot:'/remote-scratch'};};
  await assert.rejects(h.plugin.noProjectTarget(),/Selected machine unavailable/);assert.deepEqual(reads,['local-env']);
  assert.equal((await h.plugin.noProjectTarget('thread:no-project:c')).project.connectionId,'c');assert.deepEqual(reads,['local-env','env']);
  h.plugin.settings.vaultHost={connectionId:'offline',environmentId:'offline-env',workspaceRoot:'/unknown'};h.plugin.settings.paired=h.plugin.settings.paired.filter((connection:any)=>connection.id!=='loopback');
  await assert.rejects(h.plugin.noProjectTarget(),/Reconnect the selected T3 machine/);assert.equal(reads.length,2);
  assert.throws(()=>h.plugin.connection({...h.project,connectionId:'offline'}),/Reconnect the selected project machine/);
 }finally{h.plugin.onunload();}
});

test('vault connection setup saves the verified path without registering or linking a T3 project',async()=>{
  const h=await folderMenuHarness();
  try{
    const pending=h.plugin.configureVaultConnection(),modal=h.modals.at(-1);
    modal.machine={id:'c',name:'Laptop',environmentId:'env'};
    modal.remote={closed:false,browse:async()=>({parentPath:'/synced/vault',entries:[]}),matches:async()=>true,ensureProject:()=>assert.fail('Vault connection must not register a project'),close:()=>{}};
    await modal.use('/synced/vault');
    const host=await pending;
    assert.deepEqual(JSON.parse(JSON.stringify(host)),{connectionId:'c',environmentId:'env',workspaceRoot:'/synced/vault'});
    assert.equal(h.plugin.settings.folderLinks.length,0);assert.equal(h.networkRequests(),0);
    assert.equal(h.shared.at(-1).vaultHost.workspaceRoot,'/synced/vault');
  }finally{h.plugin.onunload();}
});

test('folder Unlink reports a save failure and preserves the link',async()=>{
  const h=await folderMenuHarness();
  try{
    const modal=await h.open();await h.button(modal,'Link').click();
    const before=JSON.stringify(h.plugin.settings.folderLinks),saves=h.shared.length;
    h.setFailSave(true);
    await h.folderMenu().items[0].submenu!.items.find(item=>item.title==='Unlink')!.callback();
    assert.equal(JSON.stringify(h.plugin.settings.folderLinks),before);assert.equal(h.shared.length,saves);
    assert.match(h.notices.at(-1)!,/T3 folder links:.*storage failure/);
    assert.equal(h.folderMenu().items[0].submenu!.items.find(item=>item.title==='Unlink')!.disabled,false);
    assert.equal(h.networkRequests(),0);
  }finally{h.plugin.onunload();}
});

test('Create T3 project browses outside the vault and only links on confirmation',async()=>{
  const h=await folderMenuHarness();
  try{
    const calls:any[]=[];
    h.plugin.projectLocation=async(machine:any)=>({
      browse:async(path:string)=>{calls.push(['browse',machine.id,path]);return {parentPath:path==='~'?'/home/person':path,entries:[]};},
      create:async(path:string,title:string)=>{calls.push(['create',path,title]);return {...h.project,workspaceRoot:path};},
      close:()=>calls.push(['close']),
    });
    const entry=h.folderMenu().items.find(item=>item.title==='Link to T3 Code')!.submenu!.items.find(item=>item.title==='Create T3 project…')!;
    assert.equal(entry.disabled,false);await entry.callback();let modal=h.modals.at(-1);
    assert.equal(modal.titleEl.text,'Create T3 project');await idle();assert.equal(calls.filter(c=>c[0]==='create').length,0);
    assert.equal(h.setting(modal,'Project name').controls[0].value,'Notes');
    await h.button(modal,'Home').click();assert.equal(calls.filter(c=>c[0]==='create').length,0);
    await h.button(modal,'Cancel').click();assert.equal(h.plugin.settings.folderLinks.length,0);
    h.plugin.createFolderProject(h.plugin.app.vault.getAbstractFileByPath('Notes'));modal=h.modals.at(-1);
    await idle();await h.button(modal,'Existing folder').click();h.setting(modal,'Workspace folder').controls[0].change('/workspaces/app');
    await h.button(modal,'Create and link').click();
    assert.equal(modal.closed,true);
    assert.deepEqual(calls.find(c=>c[0]==='create'),['create','/workspaces/app','Notes']);
    assert.equal(h.plugin.settings.folderLinks[0].folderPath,'Notes');
    assert.equal(h.plugin.settings.folderLinks[0].workspaceRoot,'/workspaces/app');
    assert.equal(h.plugin.settings.folderLinks[0].self,false);
  }finally{h.plugin.onunload();}
});

test('project location errors leave the dialog open without linking',async()=>{
  const h=await folderMenuHarness();
  try{
    let creates=0;
    h.plugin.projectLocation=async()=>({browse:async()=>{throw Error('Folder does not exist');},create:async()=>{creates++;},close:()=>{}});
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);
    await idle();await h.button(modal,'Existing folder').click();h.setting(modal,'Workspace folder').controls[0].change('/missing');
    await h.button(modal,'Create and link').click();
    assert.equal(modal.closed,false);assert.equal(creates,0);assert.equal(h.plugin.settings.folderLinks.length,0);
    assert.ok(descendants(modal.contentEl).some((el:any)=>el.text==='Cannot create this project. Try again.'));
    await h.button(modal,'Cancel').click();
  }finally{h.plugin.onunload();}
});

test('new-project choices use a neutral name for linked, root and unlinked notes',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.settings.folderLinks=[{id:'link',folderPath:'Notes',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot,connectionId:'c',self:false}];
    for(const path of ['Notes/A.md','Unlinked/A.md','A.md']){
      const context=h.plugin.destinationContext({path});
      assert.equal(context.getProjectName('folder:new'),'New project…');
      assert.equal(context.getProjectChoices().find((item:any)=>item.key==='folder:new').label,'New project…');
    }
    assert.equal(await h.plugin.existingTarget('Notes/A.md','folder:new'),undefined);
    assert.equal(h.modals.length,0,'Listing existing threads must not create a project');
  }finally{h.plugin.onunload();}
});

test('new-project send lets the user name the project and link a higher Obsidian folder after delivery',async()=>{
  const h=await folderMenuHarness();
  try{
    h.addFolder('Work');h.addFolder('Work/later');
    const creates:any[]=[];
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/projects',entries:[]}),create:async(path:string,title:string)=>{creates.push({path,title});return {...h.project,title,workspaceRoot:path};},close:()=>{}});
    const pending=h.plugin.chatTarget('Work/later/A.md',undefined,true,'folder:new');const modal=h.modals.at(-1);await idle();
    assert.equal(h.setting(modal,'Obsidian folder').controls[0].value,'Work/later');
    h.setting(modal,'Project name').controls[0].change('Writing tools');
    h.setting(modal,'Obsidian folder').controls[0].change('Work');
    assert.equal(h.setting(modal,'Project name').controls[0].value,'Writing tools');
    assert.equal(h.setting(modal,'Obsidian folder').controls[0].value,'Work');
    assert.equal(creates.length,0);assert.equal(h.plugin.settings.folderLinks.length,0);
    await h.button(modal,'Create and link').click();const target=await pending;
    assert.deepEqual(creates,[{path:'/projects/Writing tools',title:'Writing tools'}]);
    assert.equal(target.link.folderPath,'Work');assert.equal(h.plugin.settings.folderLinks.length,0);
    h.plugin.rememberStarted({id:randomUUID(),project:target.project,connection:{transport:'direct',connectionId:'c'},...h.plugin.folderLinkIntent(target.link)},'new-thread');
    assert.equal(h.plugin.settings.folderLinks[0].folderPath,'Work');
    assert.equal((await h.plugin.chatTarget('Work/other/A.md')).project.title,'Writing tools');
  }finally{h.plugin.onunload();}
});

test('new-project choices bake each machine into project selection and pin workspace creation without a modal',async()=>{
 const h=await folderMenuHarness();
 try{
  const second={id:'other',name:'VPS',url:'https://other.example',environmentId:'other-env'};h.plugin.settings.paired.push(second);
  const context=h.rawDestinationContext({path:'Notes/A.md'});
  assert.deepEqual(JSON.parse(JSON.stringify(context.getProjectChoices().filter((item:any)=>item.key.startsWith('folder:new')))),[
    {key:'folder:new:c',label:'New project · Laptop'},
    {key:'folder:new:other',label:'New project · VPS'},
  ]);
  const key=await context.chooseProject('folder:new:other');assert.equal(key,'folder:new:other');assert.equal(h.modals.length,0);assert.match(context.getProjectName(key),/VPS/);
  let modelTarget:string|undefined;h.plugin.existingTarget=async(_path:string,key:string)=>{modelTarget=key;throw Error('Selected catalog route inspected');};
  await assert.rejects(context.getModels(key),/Selected catalog route inspected/);assert.equal(modelTarget,'thread:no-project:other');
  await assert.rejects(context.getModels('folder:new'),/Choose a machine/);
  await assert.rejects(context.searchFiles('read',key),/Choose an existing project/);
  const creates:string[]=[];h.plugin.projectLocation=async(machine:any)=>{creates.push(machine.id);return {browse:async()=>({parentPath:'/projects',entries:[]}),create:async(root:string,title:string)=>({...h.project,id:'new-on-vps',connectionId:machine.id,connectionName:machine.name,title,workspaceRoot:root}),close:()=>{}};};
  const pending=h.plugin.chatTarget('Notes/A.md',undefined,true,key);const workspace=h.modals.at(-1);await idle();
  assert.equal(workspace.host.machines().map((machine:any)=>machine.id).join(','),'other');assert.equal(h.setting(workspace,'Machine').controls[0].value,'other');
  await h.button(workspace,'Create and link').click();const target=await pending;assert.equal(target.project.connectionId,'other');assert.deepEqual(creates,['other']);assert.equal(h.plugin.settings.folderLinks.length,0,'Folder linking still waits for delivery');
 }finally{h.plugin.onunload();}
});

test('unpaired cloud machines choose New project and open the composer without popups or settings redirects',async()=>{
 const h=await folderMenuHarness();
 try{
  let settingsOpened=0;h.plugin.openSettings=()=>{settingsOpened++;};
  h.plugin.settings.paired=[];h.plugin.settings.directProjects=[];
  h.plugin.cloudMachines=[
    {environmentId:'alpha',name:'Alpha',url:'https://alpha.example'},
    {environmentId:'beta',name:'Beta',url:'https://beta.example'},
  ];
  const context=h.rawDestinationContext({path:'Notes/A.md'});
  assert.equal(context.getDefaultProjectKey(),'thread:no-project:environment:alpha');
  assert.equal(context.getProjectName(),'No project · Alpha');
  assert.deepEqual(JSON.parse(JSON.stringify(context.getProjectChoices())),[
    {key:'folder:new:environment:alpha',label:'New project · Alpha'},
    {key:'folder:new:environment:beta',label:'New project · Beta'},
    {key:'thread:no-project:environment:alpha',label:'No project · Alpha'},
    {key:'thread:no-project:environment:beta',label:'No project · Beta'},
  ]);
  await assert.rejects(context.chooseProject('folder:new'),/Choose a machine for the new project/);
  assert.equal(h.modals.length,0);assert.equal(h.networkRequests(),0);
  // Opening models on an unpaired cloud machine never opens a machine-chooser modal or settings.
  await assert.rejects(context.getModels(context.getDefaultProjectKey()),/Sign in with your T3 email/);
  assert.equal(h.modals.length,0);assert.equal(settingsOpened,0);
  // Selecting New project · Beta pairs Beta directly and returns its pinned new-project key with no modal.
  const connected:string[]=[];
  h.plugin.connectAccountMachine=async(machine:any)=>{
    connected.push(machine.environmentId);
    const paired={id:'paired-'+machine.environmentId,name:machine.name,url:machine.url,environmentId:machine.environmentId,managed:true};
    h.plugin.settings.paired.push(paired);
    return paired;
  };
  const key=await context.chooseProject('folder:new:environment:beta');
  assert.deepEqual(connected,['beta']);assert.equal(key,'folder:new:paired-beta');assert.equal(h.modals.length,0);
  assert.equal(context.getProjectName(key),'New project · Beta');
  // Opening models with zero machines also never forces settings open.
  h.plugin.settings.paired=[];h.plugin.cloudMachines=[];
  const empty=h.rawDestinationContext({path:'Notes/A.md'});
  await assert.rejects(empty.getModels(empty.getDefaultProjectKey()),/Sign in or pair T3/);
  assert.equal(h.modals.length,0);assert.equal(settingsOpened,0);
 }finally{h.plugin.onunload();}
});

test('new-project workspace creation still matches a selected machine after its preferred route changes',async()=>{
 const h=await folderMenuHarness();
 try{
  const alternate={id:'c-connect',name:'Laptop',url:'https://connect.example',environmentId:'env'};
  const second={id:'other',name:'VPS',url:'https://other.example',environmentId:'other-env'};
  h.plugin.settings.paired.push(alternate,second);
  h.plugin.settings.projectCreationLocations=[{connectionId:'c',environmentId:'env',parentPath:'/saved/laptop',selectedAt:'2026-10-20T12:00:00Z'}];
  const context=h.rawDestinationContext({path:'Notes/A.md'});
  const key=await context.chooseProject('folder:new:c');
  assert.equal(key,'folder:new:c');
  // Route score changes while composing so c-connect becomes the top route for env.
  h.plugin.pairedSessions.c.expiresAt=0;
  h.plugin.pairedSessions['c-connect']={url:'https://connect.example',environmentId:'env',token:'connect-token',expiresAt:Date.now()+600_000};
  assert.equal(h.plugin.vaultMachines().find((machine:any)=>machine.environmentId==='env').id,'c-connect');
  const creates:string[]=[];
  h.plugin.projectLocation=async(machine:any)=>{
   creates.push(machine.id);
   return {browse:async(path:string)=>({parentPath:path,entries:[]}),create:async(root:string,title:string)=>({...h.project,id:'new-on-connect',connectionId:machine.id,connectionName:machine.name,title,workspaceRoot:root}),close:()=>{}};
  };
  const pending=h.plugin.chatTarget('Notes/A.md',undefined,true,key);
  const workspace=h.modals.at(-1);await idle();
  assert.equal(workspace.host.machines().map((machine:any)=>machine.id).join(','),'c-connect');
  assert.equal(h.setting(workspace,'Machine').controls[0].value,'c-connect');
  assert.equal(h.setting(workspace,'Parent folder').controls[0].value,'/saved/laptop');
  await h.button(workspace,'Create and link').click();
  const target=await pending;
  assert.equal(target.project.connectionId,'c-connect');
  assert.deepEqual(creates,['c-connect']);
 }finally{h.plugin.onunload();}
});

test('concurrent preUploadNote and getModels on an unpaired account machine deduplicate pairing',async()=>{
 let connects=0,releaseConnect:(()=>void)|undefined,signalConnect:(()=>void)|undefined;
 const waitConnect=()=>new Promise<void>(resolve=>{signalConnect=resolve;});
 const response=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
 const h=await folderMenuHarness(undefined,async(url:string)=>{
  if(url.endsWith('/dpop-token'))return response({token_type:'DPoP',access_token:'relay-token',scope:'environment:connect'});
  if(url.endsWith('/connect')){
   connects++;
   const env=url.includes('/beta/')?'beta':'alpha';
   if(signalConnect){const notify=signalConnect;signalConnect=undefined;notify();await new Promise<void>(resolve=>{releaseConnect=resolve;});}
   return response({environmentId:env,endpoint:{httpBaseUrl:`https://${env}.example`},credential:'bootstrap-token'});
  }
  if(url.endsWith('/environment')){const env=url.includes('beta.example')?'beta':'alpha';return response({environmentId:env,label:env==='beta'?'Beta':'Alpha',orchestrationProtocolVersion:2});}
  if(url.endsWith('/oauth/token'))return response({token_type:'DPoP',access_token:'env-token',expires_in:600,scope:PLUGIN_PERMISSIONS.join(' ')});
  throw Error(`Unexpected fetch: ${url}`);
 });
 try{
  h.plugin.loadData=async()=>h.shared.at(-1)??{paired:[],directProjects:[]};
  h.plugin.settings.paired=[];h.plugin.settings.directProjects=[];
  await h.plugin.save(true);
  h.plugin.cloudMachines=[
   {environmentId:'alpha',name:'Alpha',url:'https://alpha.example'},
   {environmentId:'beta',name:'Beta',url:'https://beta.example'},
  ];
  h.plugin.nativeAccount={userId:'user-1',sessionId:'sess-1',identity:'user@example.com',clientToken:'secret'};
  h.plugin.nativeToken={accessToken:'relay-jwt',expiresAt:Date.now()+600_000,identity:'user@example.com'};
  h.plugin.readNoProjectProject=async()=>({id:'scratch-alpha',title:'No project',workspaceRoot:'/scratch'});
  h.plugin.inlineThreadAccess=async()=>{throw Error('Stop after pairing');};
  const firstStarted=waitConnect();
  const context=h.rawDestinationContext({path:'Notes/A.md'});
  h.plugin.preUploadNote('Notes/A.md');
  const models=context.getModels(context.getDefaultProjectKey());
  await firstStarted;await idle();
  releaseConnect?.();
  await h.plugin.earlyNoteUploads.get('Notes/A.md');
  await assert.rejects(models,/Stop after pairing/);
  assert.equal(connects,1,'Concurrent composer initialization must call connectMachine only once');
  assert.equal(h.plugin.settings.paired.length,1);
  assert.equal(h.plugin.settings.paired[0].environmentId,'alpha');
  assert.equal(h.shared.at(-1).paired.length,1);
  // If a matching route appears in settings.paired while connectMachine is in-flight, reuse it instead of pushing a duplicate.
  const secondStarted=waitConnect();
  const betaConnect=h.plugin.connectAccountMachine(h.plugin.cloudMachines[1]);
  await secondStarted;
  h.plugin.settings.paired.push({id:'external-beta',name:'Beta old',url:'https://beta.example',environmentId:'beta'});
  releaseConnect?.();
  const pairedBeta=await betaConnect;
  assert.equal(pairedBeta.id,'external-beta');
  assert.equal(pairedBeta.managed,true);
  assert.equal(pairedBeta.name,'Beta');
  assert.equal(h.plugin.settings.paired.filter((c:any)=>c.environmentId==='beta').length,1);
 }finally{h.plugin.onunload();}
});

for(const path of ['Notes/A.md','A.md',undefined])test(`new project without a folder link from ${path??'chat without a note'}`,async()=>{
  const h=await folderMenuHarness();
  try{
    const existing={id:'link',folderPath:'Notes',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot,connectionId:'c',self:false};
    h.plugin.settings.folderLinks=[existing];
    let creates=0;
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/projects',entries:[]}),create:async(root:string,title:string)=>{creates++;return {...h.project,id:'new-project',title,workspaceRoot:root};},close:()=>{}});
    const pending=h.plugin.chatTarget(path,undefined,true,'folder:new');const modal=h.modals.at(-1);await idle();
    assert.equal(h.setting(modal,'Link an Obsidian folder').controls[0].value,false);
    h.setting(modal,'Project name').controls[0].change('Independent project');
    await h.button(modal,'Create project').click();const target=await pending;
    assert.equal(creates,1);assert.equal(target.project.id,'new-project');
    assert.equal(Object.keys(h.plugin.folderLinkIntent(target.link)).length,0);
    h.plugin.rememberStarted({id:randomUUID(),project:target.project,connection:{transport:'direct',connectionId:'c'},...h.plugin.folderLinkIntent(target.link)},'thread');
    assert.deepEqual(JSON.parse(JSON.stringify(h.plugin.settings.folderLinks)),[existing]);
    assert.equal(h.plugin.settings.projectCreationLocations[0].parentPath,'/projects');
  }finally{h.plugin.onunload();}
});

test('folder menu can create an independently named project with no Obsidian link',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/projects',entries:[]}),create:async(root:string,title:string)=>({...h.project,id:'new',title,workspaceRoot:root}),close:()=>{}});
    const pending=h.plugin.createFolderProject(h.plugin.app.vault.getAbstractFileByPath('Notes'));const modal=h.modals.at(-1);await idle();
    h.setting(modal,'Project name').controls[0].change('Different title');
    h.setting(modal,'Link an Obsidian folder').controls[0].change(false);
    await h.button(modal,'Create project').click();await pending;
    assert.equal(modal.closed,true);assert.equal(h.plugin.settings.folderLinks.length,0);
    assert.equal(h.plugin.settings.directProjects.find((project:any)=>project.id==='new').title,'Different title');
  }finally{h.plugin.onunload();}
});

test('invalid or already linked Obsidian folders are refused before remote creation',async()=>{
  const h=await folderMenuHarness();
  try{
    let creates=0;
    h.plugin.settings.folderLinks=[{id:'existing',folderPath:'Notes',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot,connectionId:'c',self:false}];
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/projects',entries:[]}),create:async()=>{creates++;return h.project;},close:()=>{}});
    const pending=h.plugin.chatTarget('A.md',undefined,true,'folder:new');const modal=h.modals.at(-1);await idle();
    h.setting(modal,'Link an Obsidian folder').controls[0].change(true);
    await h.button(modal,'Create and link').click();assert.equal(creates,0);
    assert.ok(descendants(modal.contentEl).some(el=>el.text.includes('Choose an Obsidian folder')));
    h.setting(modal,'Obsidian folder').controls[0].change('Notes');
    await h.button(modal,'Create and link').click();assert.equal(creates,0);
    assert.ok(descendants(modal.contentEl).some(el=>el.text.includes('already linked to Writing')));
    h.setting(modal,'Obsidian folder').controls[0].change('Removed');
    await h.button(modal,'Create and link').click();assert.equal(creates,0);
    assert.ok(descendants(modal.contentEl).some(el=>el.text.includes('no longer exists')));
    const rejected=assert.rejects(pending,/Project creation cancelled/);modal.close();await rejected;
    assert.equal(h.plugin.settings.folderLinks.length,1);
  }finally{h.plugin.onunload();}
});

test('project creation refuses a browser result that falls back to a parent folder',async()=>{
  const h=await folderMenuHarness();
  try{
    let creates=0;
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/workspaces',entries:[]}),create:async()=>{creates++;},close:()=>{}});
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);
    await idle();await h.button(modal,'Existing folder').click();h.setting(modal,'Workspace folder').controls[0].change('/workspaces/missing');
    await h.button(modal,'Create and link').click();
    assert.equal(creates,0);assert.equal(modal.closed,false);assert.equal(h.plugin.settings.folderLinks.length,0);
    await h.button(modal,'Cancel').click();
  }finally{h.plugin.onunload();}
});

test('closing project creation during connection never creates or links',async()=>{
  const h=await folderMenuHarness();
  try{
    let connect!:(value:any)=>void,creates=0,closes=0;
    h.plugin.projectLocation=()=>new Promise(resolve=>{connect=resolve;});
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);
    const pending=h.button(modal,'Create and link').click();
    modal.close();connect({browse:async()=>({parentPath:'/workspaces/app',entries:[]}),create:async()=>{creates++;},close:()=>{closes++;}});
    await pending;await idle();assert.equal(creates,0);assert.equal(closes,1);assert.equal(h.plugin.settings.folderLinks.length,0);
  }finally{h.plugin.onunload();}
});

for(const cancelled of [true,false])test(`explicit new-project routing ${cancelled?'cancels without sending':'waits for external workspace confirmation'}`,async()=>{
  const h=await folderMenuHarness();
  try{
    const external={...h.project,title:'Chosen workspace',workspaceRoot:'/workspaces/chosen'};
    h.addFolder('Unlinked');
    const creates:any[]=[];
    h.plugin.projectLocation=async()=>({browse:async(path:string)=>({parentPath:path,entries:[]}),create:async(path:string)=>{creates.push(path);return external;},close:()=>{}});
    const pending=h.plugin.chatTarget('Unlinked/note.md',undefined,true,'folder:new');
    const modal=h.modals.at(-1);assert.equal(modal.constructor.name,'ProjectCreateModal');
    assert.equal(h.plugin.settings.pending.length,0);assert.equal(creates.length,0);assert.equal(h.plugin.settings.folderLinks.length,0);
    if(cancelled){
      const rejected=assert.rejects(pending,/Project creation cancelled/);
      await h.button(modal,'Cancel').click();await rejected;
      assert.equal(creates.length,0);assert.equal(h.plugin.settings.folderLinks.length,0);
    }else{
      await idle();await h.button(modal,'Existing folder').click();h.setting(modal,'Workspace folder').controls[0].change('/workspaces/chosen');
      await h.button(modal,'Create and link').click();const target=await pending;
      assert.deepEqual(creates,['/workspaces/chosen']);assert.equal(target.link.self,false);assert.equal(target.project.workspaceRoot,external.workspaceRoot);
      assert.equal(h.plugin.settings.folderLinks.length,0,'The send link is saved only after delivery');
      h.plugin.rememberStarted({id:randomUUID(),project:external,connection:{transport:'direct',connectionId:'c'},folderLinkIntent:target.link},'thread');
      assert.equal(h.plugin.settings.folderLinks[0].workspaceRoot,external.workspaceRoot);
    }
  }finally{h.plugin.onunload();}
});

test('agent sends from unlinked folders use No project without opening a picker or adding a folder link',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.app.vault.getFileByPath=()=>({path:'Unlinked/note.md'});
    const project={...h.project,id:'scratch',title:'No project',workspaceRoot:'/scratch'},link={id:'no-project',folderPath:'/',connectionId:'c',projectId:'scratch',projectTitle:'No project',workspaceRoot:'/scratch',self:false};
    h.plugin.noProjectTarget=async(_key:string,interactive:boolean)=>{assert.equal(interactive,false);return {project,link};};
    let sends=0;
    h.plugin.send=async(_file:any,target:any,options:any)=>{
      sends++;assert.equal(target.id,'scratch');assert.equal(options.folderLink.id,'no-project');
      const request={id:options.id,project,connection:h.plugin.connection(project),title:'Note',prompt:'Source'};
      await options.onPrepared(request);return {threadId:'new-thread',request};
    };
    const result=await h.plugin.executeNoteCommand({version:1,id:randomUUID(),kind:'send-note',notePath:'Unlinked/note.md',destinations:[],streamReply:false});
    assert.equal(result.threadId,'new-thread');assert.equal(sends,1);
    assert.equal(h.modals.length,0);assert.equal(h.plugin.settings.pending.length,0);assert.equal(h.plugin.settings.folderLinks.length,0);
  }finally{h.plugin.onunload();}
});

test('workspace exclusion respects Windows case, separators and directory boundaries',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.settings.vaultLocations=[{environmentId:'env',workspaceRoot:'C:\\Users\\Person\\Vault'}];
    assert.throws(()=>h.plugin.checkProjectWorkspace({id:'c'},'c:/users/person/vault/Code'),/outside/);
    assert.throws(()=>h.plugin.checkProjectWorkspace({id:'c'},'C:/Users/Person/Other/../Vault/Code'),/outside/);
    assert.doesNotThrow(()=>h.plugin.checkProjectWorkspace({id:'c'},'C:/Users/Person/Vault-code'));
    assert.doesNotThrow(()=>h.plugin.checkProjectWorkspace({id:'another-machine'},'C:/Users/Person/Vault/Code'));
  }finally{h.plugin.onunload();}
});

const descendants=(el:any):any[]=>[el,...el.children.flatMap(descendants)];
const idle=()=>new Promise(resolve=>setImmediate(resolve));

test('linking remembers the parent and machine across restart, browsing and cancellation',async()=>{
  const h=await folderMenuHarness();
  try{
    const project={...h.project,workspaceRoot:'C:\\Projects\\Writing'};
    await h.plugin.saveFolderLink(h.plugin.app.vault.getAbstractFileByPath('Notes'),project);
    assert.equal(h.shared.at(-1).projectCreationLocations[0].parentPath,'C:\\Projects');
    const restarted=await folderMenuHarness(h.shared.at(-1));
    try{
      const browsed:any[]=[];
      restarted.plugin.projectLocation=async(machine:any)=>({browse:async(path:string)=>{browsed.push([machine.id,path]);return {parentPath:path,entries:[]};},close:()=>{}});
      restarted.plugin.createFolderProject({path:'Notes',name:'Notes'});let modal=restarted.modals.at(-1);await idle();
      assert.deepEqual(browsed,[['c','C:\\Projects']]);
      const before=JSON.stringify(restarted.plugin.settings.projectCreationLocations);
      await modal.browse('C:\\Elsewhere');modal.close();
      assert.equal(JSON.stringify(restarted.plugin.settings.projectCreationLocations),before);
      restarted.plugin.createFolderProject({path:'Notes',name:'Notes'});modal=restarted.modals.at(-1);await idle();
      assert.equal(restarted.setting(modal,'Parent folder').controls[0].value,'C:\\Projects');modal.close();
    }finally{restarted.plugin.onunload();}
    const previous=JSON.stringify(h.plugin.settings.projectCreationLocations);h.setFailSave(true);
    await assert.rejects(h.plugin.saveFolderLink(h.plugin.app.vault.getAbstractFileByPath('Notes'),{...project,workspaceRoot:'D:\\Other\\Writing'}),/storage failure/);
    assert.equal(JSON.stringify(h.plugin.settings.projectCreationLocations),previous);
  }finally{h.plugin.onunload();}
});

test('existing external links supply the first default without migration writes',async()=>{
  const h=await folderMenuHarness({vaultId:'existing',folderLinks:[{id:'old',folderPath:'Notes',projectId:'project',projectTitle:'Writing',workspaceRoot:'/projects/writing',connectionId:'c',environmentId:'env',self:false}]});
  try{
    assert.deepEqual(JSON.parse(JSON.stringify(h.plugin.projectWorkspaceDefaults())),{machineId:'c',parentPath:'/projects'});
    assert.equal(h.plugin.settings.projectCreationLocations.length,0);
  }finally{h.plugin.onunload();}
});

test('a failed link retries the created project without making another folder',async()=>{
  const h=await folderMenuHarness();
  try{
    let creates=0;
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/work',entries:creates?[{name:'Notes',fullPath:'/work/Notes'}]:[]}),create:async(path:string)=>{creates++;return {...h.project,workspaceRoot:path};},close:()=>{}});
    h.plugin.createFolderProject(h.plugin.app.vault.getAbstractFileByPath('Notes'));const modal=h.modals.at(-1);await idle();
    h.setFailSave(true);await h.button(modal,'Create and link').click();
    assert.equal(creates,1);assert.equal(modal.closed,false);assert.equal(h.plugin.settings.projectCreationLocations.length,0);
    h.setFailSave(false);await h.button(modal,'Create and link').click();assert.equal(creates,1);assert.equal(modal.closed,true);
  }finally{h.plugin.onunload();}
});

test('folder search filters compact rows without requests or replacing the search input',async()=>{
  const h=await folderMenuHarness();
  try{
    let browses=0;
    h.plugin.projectLocation=async()=>({browse:async(path:string)=>{browses++;return {parentPath:path==='~'?'/work':path,entries:['Alpha','beta','alphabet','.hidden'].map(name=>({name,fullPath:'/work/'+name}))};},close:()=>{}});
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);await idle();
    const search=descendants(modal.contentEl).find(el=>el.tag==='input'&&el.value==='');
    const list=descendants(modal.contentEl).find(el=>el.cls==='send-to-t3-workspace-folders');
    const names=()=>list.children.map((row:any)=>row.children[1]?.text).filter(Boolean);
    assert.deepEqual(names(),['Alpha','alphabet','beta']);
    search.value='ALP';search.oninput();assert.deepEqual(names(),['Alpha','alphabet']);
    assert.ok(descendants(modal.contentEl).includes(search));
    search.value='missing';search.oninput();assert.equal(list.children[0].text,'No matching folders');
    search.value='';search.oninput();assert.equal(browses,1);
    await h.button(modal,'Show hidden').click();assert.ok(names().includes('.hidden'));
    modal.close();
  }finally{h.plugin.onunload();}
});

for(const cancel of [true,false])test(`new workspace folder is ${cancel?'cancelled without creation':'created only on final confirmation'}`,async()=>{
  const h=await folderMenuHarness();
  try{
    const creates:any[]=[];
    h.plugin.projectLocation=async()=>({browse:async()=>({parentPath:'/work',entries:[{name:'existing',fullPath:'/work/existing'}]}),create:async(path:string,title:string,newFolder:any)=>{creates.push({path,title,newFolder});return {...h.project,workspaceRoot:path};},close:()=>{}});
    h.plugin.createFolderProject(h.plugin.app.vault.getAbstractFileByPath('Notes'));const modal=h.modals.at(-1);await idle();
    h.setting(modal,'Project name').controls[0].change('My project');
    const folderInput=()=>descendants(modal.contentEl).find(el=>el.tag==='input'&&el.value==='My project');
    assert.ok(folderInput(),'Folder name follows the project name');
    const firstInput=folderInput();firstInput.value='../escape';firstInput.oninput();await h.button(modal,'Create and link').click();assert.equal(creates.length,0);
    let input=descendants(modal.contentEl).find(el=>el.tag==='input'&&el.value==='../escape');input.value='existing';input.oninput();await h.button(modal,'Create and link').click();assert.equal(creates.length,0);
    assert.ok(descendants(modal.contentEl).some((el:any)=>el.text.includes('already exists')));
    input=descendants(modal.contentEl).find(el=>el.tag==='input'&&el.value==='existing');input.value='New workspace';input.oninput();
    assert.equal(creates.length,0);
    if(cancel){await h.button(modal,'Cancel').click();assert.equal(creates.length,0);assert.equal(h.plugin.settings.folderLinks.length,0);assert.equal(h.plugin.settings.projectCreationLocations.length,0);}
    else{await h.button(modal,'Create and link').click();assert.deepEqual(JSON.parse(JSON.stringify(creates)),[{path:'/work/New workspace',title:'My project',newFolder:{parentPath:'/work',name:'New workspace'}}]);assert.equal(modal.closed,true);assert.equal(h.plugin.settings.folderLinks[0].workspaceRoot,'/work/New workspace');assert.equal(h.plugin.settings.projectCreationLocations[0].parentPath,'/work');}
  }finally{h.plugin.onunload();}
});

test('switching machines restores that machine’s parent and clears the search',async()=>{
  const h=await folderMenuHarness();
  try{
    h.plugin.vaultMachines=()=>[{id:'c',name:'Laptop',environmentId:'env'},{id:'other',name:'Other',environmentId:'other-env'}];
    h.plugin.settings.projectCreationLocations=[{connectionId:'c',environmentId:'env',parentPath:'C:\\Projects',selectedAt:'2026-10-20T12:00:00Z'},{connectionId:'other',environmentId:'other-env',parentPath:'/work',selectedAt:'2026-10-20T11:00:00Z'}];
    const browsed:any[]=[];
    h.plugin.projectLocation=async(machine:any)=>({browse:async(path:string)=>{browsed.push([machine.id,path]);return {parentPath:path,entries:[]};},close:()=>{}});
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);await idle();
    assert.equal(h.setting(modal,'Machine').controls[0].value,'c');assert.equal(h.setting(modal,'Parent folder').controls[0].value,'C:\\Projects');
    const search=descendants(modal.contentEl).find(el=>el.tag==='input'&&el.value==='');search.value='test';search.oninput();
    h.setting(modal,'Machine').controls[0].change('other');await idle();
    assert.equal(h.setting(modal,'Parent folder').controls[0].value,'/work');assert.equal(modal.query,'');
    assert.deepEqual(browsed,[['c','C:\\Projects'],['other','/work']]);modal.close();
  }finally{h.plugin.onunload();}
});

test('newly paired machines keep their selection when their discovery ID becomes a connection ID',async()=>{
  const h=await folderMenuHarness();
  try{
    let paired=false;
    h.plugin.vaultMachines=()=>[{id:paired?'new-connection':'environment:new-env',environmentId:'new-env',name:'New machine'}];
    h.plugin.projectLocation=async()=>{paired=true;return {browse:async()=>({parentPath:'/projects',entries:[]}),close:()=>{}};};
    h.plugin.createFolderProject({path:'Notes',name:'Notes'});const modal=h.modals.at(-1);await idle();
    assert.equal(h.setting(modal,'Machine').controls[0].value,'new-connection');
    assert.ok(modal.contentEl.children.some((el:any)=>el.cls==='send-to-t3-project-body'));
    assert.ok(modal.contentEl.settings.some((setting:any)=>setting.controls.some((control:any)=>control.text==='Create and link')),'Actions stay outside the scrolling form');
    modal.close();
  }finally{h.plugin.onunload();}
});

/** A note in a linked folder. Its sends are captured before delivery to T3. */
async function noteSendHarness(path:string,text:string,threadId:string){
 const h=await folderMenuHarness(),{file}=h.fileMenu(path,false),{vault}=h.plugin.app,note={text,running:false},sent:any[]=[];
 Object.assign(file,{basename:path.split('/').at(-1)!.replace('.md',''),stat:{ctime:123}});
 vault.read=async()=>note.text;vault.getFileByPath=(path:string)=>path===file.path?file:undefined;
 vault.process=async(_file:any,change:(text:string)=>string)=>note.text=change(note.text);
 // These sends check the prompt and its thread. The reply has its own tests.
 h.plugin.inlineDefaults=(enabled=false)=>({...h.plugin.settings.inlineStreaming,enabled});
 h.plugin.settings.folderLinks=[{id:'link',folderPath:'Notes',connectionId:'c',environmentId:'env',projectId:h.project.id,projectTitle:h.project.title,workspaceRoot:h.project.workspaceRoot}];
 h.plugin.readChatThread=async()=>({id:threadId,projectId:h.project.id,title:'Thread',session:{status:note.running?'running':'ready',activeTurnId:note.running?'turn':null},latestTurn:{turnId:'turn',state:note.running?'running':'completed'}});
 h.plugin.dispatch=async(request:any)=>{sent.push(request);h.plugin.rememberStarted(request,threadId);await h.plugin.save();return threadId;};
 return {...h,note,file,sent};
}

for(const entry of ['hotkey','palette'])for(const selected of ['','First instruction.'])test(`the ${entry} T3 command opens the composer for ${selected?'a selection':'a fresh note'} and sends at once only with Smart Send`,async()=>{
 const h=await noteSendHarness('Notes/Fresh.md','First instruction.\n\nLater text.','confirmed-thread'),{file,note,sent,plugin}=h;
 try{
  const editor={getValue:()=>note.text,getSelection:()=>selected,getCursor:(which?:string)=>which==='from'?0:selected.length,posToOffset:(offset:number)=>offset,offsetToPos:(offset:number)=>offset};
  const view={file,editor,getMode:()=>'source',getViewData:()=>note.text},asked:any[]=[];
  plugin.openAsk=(...args:any[])=>{asked.push(args);};
  const run=async(done:()=>boolean,showSelector=false)=>{
   if(entry==='palette')await plugin.openPaletteAction('',selected,showSelector,{file,editor:{editor,view}});
   else assert.equal(h.commands.get(showSelector?'send-or-ask-choose':'send-or-ask').editorCheckCallback(false,editor,view),true);
   for(let tries=0;tries<200&&!(done()&&!plugin.busy&&!plugin.defaultSending);tries++)await new Promise(resolve=>setTimeout(resolve,5));
  };
  await run(()=>asked.length===1);
  assert.equal(sent.length,0,'Nothing is sent before the user submits the composer');
  assert.equal(asked.length,1);assert.equal(asked[0][0],file);assert.equal(asked[0][1],selected);assert.equal(asked[0][2].editor,editor);
  await run(()=>h.modals.length===1,true);assert.equal(sent.length,0);assert.equal(asked.length,1);assert.equal(h.modals.length,1,'Choose destination keeps its own panel');
  plugin.settings.smartSendEnabled=true;
  await run(()=>sent.length===1);assert.equal(asked.length,1);assert.equal(sent.length,1);assert.match(sent[0].prompt,/First instruction/);assert.ok(sent[0].smartSend);
 }finally{plugin.onunload();}
});

test('note sends are independent by default and opt-in Smart Send follows a renamed note',async()=>{
 const h=await noteSendHarness('Notes/Fresh.md','First instruction.','confirmed-thread'),{file,note,sent}=h;
 try{
  await h.plugin.openNoteSend(file);assert.equal(h.modals.length,0);assert.equal(sent.length,1);
  assert.equal(sent[0].smartSend,undefined);
  await h.plugin.openNoteSend(file);assert.equal(sent.length,2);assert.match(sent[1].prompt,/First instruction/);
  h.plugin.settings.smartSendEnabled=true;
  await h.plugin.openNoteSend(file);assert.ok(sent[2].smartSend);
  moveSmartNotes(h.plugin.smartData(),file.path,'Notes/Renamed.md');file.path='Notes/Renamed.md';note.text+='\nFollow-up.';
  await h.plugin.openNoteSend(file);assert.equal(sent.length,4);assert.equal(sent[3].threadId,'confirmed-thread');assert.match(sent[3].prompt,/Follow-up/);assert.doesNotMatch(sent[3].prompt,/First instruction/);
  await h.plugin.openNoteSend(file);assert.equal(sent.length,4);assert.equal(h.modals.length,0);
 }finally{h.plugin.onunload();}
});

test('whole-note sends, command-bar asks and confirmed receipts use one Smart Send history',async()=>{
 const h=await noteSendHarness('Notes/Smart.md','First instruction.','smart-thread'),{file,note,sent}=h;h.plugin.settings.smartSendEnabled=true;
 try{
  await h.plugin.send(file,h.project,{streamReply:false});assert.equal(sent.length,1);assert.match(sent[0].prompt,/First instruction/);
  const response='Agent final answer.';await rememberResponse(h.plugin.smartData(),file.path,'reply',response,'First instruction.\n','',19);
  note.text+='\n'+response+'\nSecond instruction.';
  await h.plugin.send(file,h.project,{streamReply:false});assert.equal(sent.length,2);assert.match(sent[1].prompt,/Second instruction/);assert.doesNotMatch(sent[1].prompt,/First instruction|Agent final/);
  await h.plugin.send(file,h.project,{streamReply:false});assert.equal(sent.length,2);assert.ok(h.notices.includes('Nothing new to send.'));
  const editor={getValue:()=>note.text,getSelection:()=>'',getCursor:()=>({line:0,ch:0}),posToOffset:()=>0},view={file,editor};
  h.plugin.app.workspace.getActiveViewOfType=()=>view;
  await h.plugin.openManualAction(file,'Why?', '',{editor,view},false);
  assert.equal(sent.length,3);assert.match(sent[2].prompt,/\*\*USER ASKS:\*\*\nWhy\?/);assert.doesNotMatch(sent[2].prompt,/First instruction|Second instruction|Agent final/);
  const selected='First instruction.',firstAnchor={text:selected,start:0,end:selected.length,before:'',after:note.text.slice(selected.length,selected.length+80)};
  await h.plugin.openManualAction(file,'Which passage?',selected,{editor,view,anchor:firstAnchor,canonicalAnchor:firstAnchor,snapshot:note.text},false);
  assert.equal(sent.length,4);assert.match(sent[3].prompt,/First instruction\./);assert.doesNotMatch(sent[3].prompt,/Selection reference:|Second instruction|Agent final/);
  const start=note.text.indexOf(response),replyAnchor={text:response,start,end:start+response.length,before:note.text.slice(Math.max(0,start-80),start),after:note.text.slice(start+response.length,start+response.length+80)};
  await h.plugin.openManualAction(file,'Explain this reply.',response,{editor,view,anchor:replyAnchor,canonicalAnchor:replyAnchor,snapshot:note.text},false);
  assert.equal(sent.length,5);assert.match(sent[4].prompt,/Selected text:\nAgent final answer\./);assert.doesNotMatch(sent[4].prompt,/First instruction|Second instruction/);
 }finally{h.plugin.onunload();}
});

for(const confirmed of [false,true])test(`import selects its source but only confirmed sends permit automatic Smart Send (existing coverage=${confirmed})`,async()=>{
 const threadId=randomUUID(),h=await noteSendHarness('Notes/Import.md',confirmed?'Earlier instruction.':'',threadId),{file,note,sent}=h;h.plugin.settings.smartSendEnabled=true;h.plugin.settings.folderLinks=[];
 try{
  const registered:any[]=[];
  const messageId=randomUUID(),source={environmentId:'env',projectId:h.project.id,threadId};
  if(confirmed)await h.plugin.send(file,h.project,{threadId,streamReply:false});
  h.plugin.rememberNoteThread(h.plugin.noteThreadIntent(file.path,h.project,{environmentId:'env'}),'other-thread');
  const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[{id:messageId,role:'user',text:'Imported prompt',createdAt:'2026-10-20T00:00:00Z',turnId:'run',streaming:false},{id:'answer',role:'assistant',text:'Imported answer',createdAt:'2026-10-20T00:01:00Z',turnId:'run',streaming:false}],activities:[],latestTurn:{turnId:'run',messageId,requestedAt:'2026-10-20T00:00:00Z',state:'completed'},session:{status:'ready',activeTurnId:null}}}}).state;
  h.plugin.readImportHistory=async()=>({source,state,title:'Imported thread'});
  const originalInline=h.plugin.deviceInline;
  h.plugin.deviceInline={register:async(request:any)=>{registered.push(request);},waitForSave:async(id:string)=>{
   const body='Imported prompt\n\nImported answer',at=note.text.indexOf(responseAnchor(id));
   await rememberResponse(h.plugin.smartData(),file.path,id,body,note.text.slice(0,at),note.text.slice(at+responseAnchor(id).length),at);
   note.text=note.text.replace(responseAnchor(id),body);return {saved:true};
  },dispose:()=>originalInline?.dispose()};
  const before=sent.length;await h.plugin.importRun(file.path,h.project,threadId,messageId,false);
  assert.equal(sent.length,before,'import must not send input');assert.equal(registered.length,1);
  assert.equal(h.plugin.noteThread(file.path).threadId,threadId);assert.equal(h.plugin.noteThread(file.path).connectionId,'c');
  assert.equal(h.shared.at(-1).noteThreads.find((entry:any)=>entry.threadId===threadId).environmentId,'env');
  note.text+='\nFresh follow-up.';const modalCount=h.modals.length;
  await h.plugin.openNoteSend(file);
  assert.equal(h.modals.length,modalCount);
  assert.equal(sent.length,before+1);
  assert.equal(sent.at(-1).threadId,threadId);assert.equal(sent.at(-1).project.id,h.project.id);
  assert.match(sent.at(-1).prompt,/Fresh follow-up/);assert.doesNotMatch(sent.at(-1).prompt,/Earlier instruction|Imported prompt|Imported answer|t3-run-import/);
  const heads=JSON.stringify(h.plugin.smartData().heads);
  await h.plugin.importRun(file.path,h.project,threadId,messageId,false);
  assert.equal(JSON.stringify(h.plugin.smartData().heads),heads,'reimport must preserve confirmed coverage');
  note.text+='\nSecond follow-up.';await h.plugin.openNoteSend(file);
  assert.match(sent.at(-1).prompt,/Second follow-up/);assert.doesNotMatch(sent.at(-1).prompt,/Fresh follow-up|Earlier instruction|Imported prompt|Imported answer/);
 }finally{h.plugin.onunload();}
});

test('delete/create without an observed rename starts fresh coverage without scanning the vault',async()=>{
 const original='Notes/Untitled.md',h=await noteSendHarness(original,'First instruction.','smart-thread'),{file,note,sent}=h;h.plugin.settings.smartSendEnabled=true;
 try{
  const renamed='Notes/Named.md',requestId=randomUUID(),binding=commandId(requestId,`binding:${original}`);
  h.plugin.app.vault.getAbstractFileByPath=h.plugin.app.vault.getFileByPath;
  await h.plugin.send(file,h.project,{id:requestId,streamReply:false});
  const oldId=sent[0].smartSend.noteId;
  moveSmartNotes(h.plugin.smartData(),original);file.path=renamed;
  note.text+=` Added detail.\n:::send-to-t3-response data-t3-response="${binding}"\n\n\n\n:::/send-to-t3-response`;
  note.text+=`\n<!-- t3-note-id:${oldId} -->\n`;await h.plugin.ensureNoteIdentity(renamed);
  // The explicit current path starts fresh; no vault-wide history recovery.
  await rememberResponse(h.plugin.smartData(),renamed,'unrelated-reply','Other response.','','',0);
  await h.plugin.send(file,h.project,{threadId:'smart-thread',streamReply:false});
  assert.equal(sent.length,2);assert.match(sent[1].prompt,/Added detail/);assert.match(sent[1].prompt,/First instruction/);
  assert.ok(h.plugin.smartData().notes[oldId].deleted);assert.notEqual(sent[1].smartSend.noteId,oldId);
  const editor={getValue:()=>note.text,getSelection:()=>'',getCursor:()=>({line:0,ch:0}),posToOffset:()=>0},view={file,editor};
  note.text=note.text.replace('Added detail.','Added detail. Another detail.');
  await h.plugin.sendChat(note.text,{path:renamed},{threadId:'smart-thread',sourceContext:{editor,view,smartDocument:note.text,smartQuestion:'Why?'}});
  assert.match(sent[2].prompt,/Another detail/);assert.match(sent[2].prompt,/\*\*USER ASKS:\*\*\nWhy\?/);assert.doesNotMatch(sent[2].prompt,/First instruction|Added detail/);
 }finally{h.plugin.onunload();}
});

test('explicit selections always send in full while automatic note context keeps its coverage',async()=>{
 const selected='**Repeat this complete selected passage.** '.repeat(9)+'Final selected sentence.';
 const h=await noteSendHarness('Notes/Selections.md','Unsent opening outside the selection.\n\n'+selected+'\n\nUnsent ending outside the selection.','selection-thread'),{file,note,sent}=h;h.plugin.settings.smartSendEnabled=true;
 try{
  const editor={getValue:()=>note.text,getSelection:()=>selected,getCursor:()=>({line:0,ch:0}),posToOffset:()=>0},view={file,editor};
  h.plugin.app.workspace.getActiveViewOfType=()=>view;
  const select=async(text:string,question='')=>{
   const start=note.text.indexOf(text),end=start+text.length,anchor={text,start,end,before:note.text.slice(Math.max(0,start-80),start),after:note.text.slice(end,end+80)};
   await h.plugin.openManualAction(file,question,text,{editor,view,anchor,canonicalAnchor:anchor,snapshot:note.text},false);
  };
  await select(selected);assert.equal(sent.length,1);
  const modals=h.modals.length;
  await select(selected);assert.equal(sent.length,2);assert.equal(h.modals.length,modals,'Repeated selection must not be treated as an empty send');
  await select(selected,'Explain the final selected sentence.');assert.equal(sent.length,3);assert.equal(h.modals.length,modals);
  for(const request of sent){assert.equal(request.prompt.slice(0,selected.length),selected);assert.doesNotMatch(request.prompt,/Unsent opening|Unsent ending|Selection reference:/);}
  assert.match(sent[2].prompt,/\*\*USER ASKS:\*\*\nExplain the final selected sentence\./);
  const extended=selected+'\nA newly selected addition.';note.text=note.text.replace(selected,extended);
  await select(extended);assert.equal(sent.length,4);assert.equal(sent[3].prompt.slice(0,extended.length),extended);
  await h.plugin.send(file,h.project,{streamReply:false});assert.equal(sent.length,5);
  assert.match(sent[4].prompt,/Unsent opening/);assert.match(sent[4].prompt,/Unsent ending/);assert.doesNotMatch(sent[4].prompt,/Repeat this|Final selected|newly selected/);
  await h.plugin.send(file,h.project,{streamReply:false});assert.equal(sent.length,5);
  await select(extended,'Repeat the explanation.');assert.equal(sent.length,6);assert.equal(sent[5].prompt.slice(0,extended.length),extended);
 }finally{h.plugin.onunload();}
});

async function runningSmartSendHarness(){
 const h=await noteSendHarness('Notes/Steering.md','First instruction.','smart-thread'),{file,note}=h;let newBlocks=0;
 h.plugin.settings.smartSendEnabled=true;delete h.plugin.inlineDefaults;note.running=true;
 const editor={getValue:()=>note.text,getSelection:()=>'',getCursor:()=>({line:0,ch:0}),posToOffset:(pos:any)=>pos.offset??0,offsetToPos:(offset:number)=>({line:0,ch:0,offset}),replaceRange:(text:string,from:any,to:any)=>{note.text=note.text.slice(0,from.offset)+text+note.text.slice(to.offset);}};
 const view={file,editor,getMode:()=> 'source',getViewData:()=>note.text,save:async()=>{}};
 h.plugin.app.workspace.getActiveViewOfType=()=>view;h.plugin.app.workspace.getLeavesOfType=()=>[{view}];
 h.plugin.editorForNoteSend=async()=>view;h.plugin.recoverSmartReplies=async()=>{};
 await h.plugin.send(file,h.project,{newThread:true,streamReply:false});
 const id=randomUUID(),host={environmentId:'env',workspaceRoot:'/writing',directory:'.obsidian/t3-code'};
 const binding={version:4,localOnly:true,nativeProjection:true,responseContainer:true,id,vaultId:h.plugin.settings.vaultId,host,notePath:file.path,threadId:'smart-thread',messageId:randomUUID(),projectId:h.project.id,threadEnvironmentId:'env',initialOwner:randomUUID(),initialHash:'a'.repeat(64),createdAt:new Date().toISOString(),keepIntermediate:true,intermediateMode:'collapse',finalAnswerFormat:'raw-markdown'};
 const record={request:binding,state:{turnId:'turn',status:'running',notePath:file.path}};
 h.plugin.settings.responseBindings={[id]:{version:1,clock:1,actor:'test',request:binding}};
 h.plugin.deviceInline={localResponse:(target:string)=>target===id?{record,host}:undefined,dispose:()=>{}};
 const prepare=h.plugin.prepareStreamBindings.bind(h.plugin);
 h.plugin.prepareStreamBindings=async(...args:any[])=>{await prepare(...args);newBlocks+=args[0].inlineBindings?.length??0;};
 const originalInline=h.plugin.inlineChat;
 h.plugin.inlineChat={activeFor:()=>[],find:()=>undefined,reserve:()=>{throw Error('Steering must not reserve a block');},reserveAtEnd:()=>{throw Error('Steering must not reserve a block');},dispose:()=>originalInline?.dispose()};
 const anchor=`:::send-to-t3-response data-t3-response="${id}"\n\n\n\n:::/send-to-t3-response`;
 note.text+='\n'+anchor+'\nSecond instruction.';
 return {...h,editor,view,id,record,newBlocks:()=>newBlocks};
}

test('whole-note Smart Send steers the running response without a new stream',async()=>{
 const h=await runningSmartSendHarness();
 try{
  await h.plugin.openManualAction(h.file,'','',{editor:h.editor,view:h.view},false);
  const request=h.sent.at(-1);assert.equal(h.sent.length,2);assert.equal(request.inlineSteering.jobId,h.id);
  assert.equal(h.newBlocks(),0);assert.equal(request.inlineHost,undefined);assert.equal(request.inlineBindings.length,0);
  assert.match(request.prompt,/Second instruction/);assert.doesNotMatch(request.prompt,/First instruction/);
  assert.match(request.inlineSteering.input.text,/Second instruction/);assert.doesNotMatch(request.inlineSteering.input.text,/First instruction|Sent from Obsidian/);
  assert.equal(request.inlineSteering.input.selection.text.trim(),'Second instruction.');assert.equal(request.inlineSteering.input.sourceResponseId,h.id);
  assert.equal(request.jobOptions.inline.intermediateMode,'collapse');assert.equal(request.jobOptions.inline.finalAnswerFormat,'raw-markdown');
  assert.deepEqual(Array.from(contextBindingIds(request)),[h.id]);
 }finally{h.plugin.onunload();}
});

for(const enabled of [true,false])test(`explicit existing-thread Ask reuses the stream with draft streaming ${enabled?'on':'off'}`,async()=>{
 const h=await runningSmartSendHarness();
 try{
  const context={editor:h.editor,view:h.view,smartDocument:h.note.text,smartQuestion:'Why this change?'};
  await h.plugin.sendResolvedChat('outdated unfiltered draft',{path:h.file.path},context,{threadId:'smart-thread',expectedProjectKey:'c:project',jobOptions:{inline:{enabled,intermediateMode:'remove',keepIntermediate:false,finalAnswerFormat:'formatted'}}});
  const request=h.sent.at(-1);assert.equal(h.sent.length,2);assert.equal(h.newBlocks(),0);
  assert.equal(request.inlineSteering.jobId,h.id);assert.equal(request.jobOptions.inline.enabled,true);
  assert.match(request.inlineSteering.input.text,/Second instruction/);assert.match(request.inlineSteering.input.text,/\*\*USER ASKS:\*\*\nWhy this change\?/);
  assert.doesNotMatch(request.inlineSteering.input.text,/First instruction|outdated unfiltered draft/);
 }finally{h.plugin.onunload();}
});

for(const entry of ['existing-ask','response-steer'])test(`${entry} retains composer model, mode and references through running-response preparation and delivery`,async()=>{
 const h=await runningSmartSendHarness();
 try{
  const modelSelection={instanceId:'chosen-provider',model:'chosen-model',options:[{id:'reasoningEffort',value:'high'}]};
  const context={version:1 as const,records:[{version:1,contextId:'selected-context',kind:'mention',label:'README.md',path:'README.md'}]};
  const jobOptions={version:1,modelSelection,interactionMode:'plan',context,inline:{enabled:false,intermediateMode:'remove',finalAnswerFormat:'formatted'}};
  if(entry==='response-steer')await h.plugin.sendInlineSteering(h.id,'Explain this change',{path:h.file.path},{editor:h.editor,view:h.view},{jobOptions});
  else await h.plugin.sendResolvedChat('Explain this change',{path:h.file.path},{editor:h.editor,view:h.view},{threadId:'smart-thread',expectedProjectKey:'c:project',jobOptions});
  const request=h.sent.at(-1);assert.equal(h.sent.length,2);assert.equal(request.inlineSteering.jobId,h.id);assert.equal(h.newBlocks(),0);
  assert.equal(request.jobOptions.modelSelection.model,'chosen-model');assert.equal(request.jobOptions.modelSelection.options[0].value,'high');assert.equal(request.jobOptions.interactionMode,'plan');assert.equal(request.jobOptions.context.records[0].path,'README.md');
  assert.equal(request.jobOptions.inline.enabled,true);assert.equal(request.jobOptions.inline.finalAnswerFormat,'raw-markdown');assert.equal(jobOptions.inline.enabled,false);assert.equal(jobOptions.inline.finalAnswerFormat,'formatted');
  const commands:any[]=[];await sendDirect(request,undefined,async()=>{},undefined,{origin:'https://synthetic.example',api:async(path:string,payload?:any)=>{
   if(path.includes('/threads/'))return {thread:{id:'smart-thread',projectId:h.project.id,session:{status:'running',activeTurnId:'turn'},latestTurn:{turnId:'turn',state:'running'}}};
   assert.equal(path,'/api/orchestration/dispatch');commands.push(payload);return {sequence:1};
  }});
  const turn=commands.find(command=>command.type==='thread.turn.start');assert.ok(turn);assert.deepEqual(turn.modelSelection,modelSelection);assert.equal(turn.interactionMode,'plan');assert.equal(turn.message.context.records[0].path,'README.md');
  assert.ok(commands.some(command=>command.type==='thread.interaction-mode.set'&&command.interactionMode==='plan'));assert.equal(request.directPlan.observedActiveTurnId,'turn');
 }finally{h.plugin.onunload();}
});

test('a full-note steer leaves out the running reply and every response marker',async()=>{
 const h=await runningSmartSendHarness();
 try{
  const otherId=randomUUID(),block=(id:string,body:string)=>`:::send-to-t3-response data-t3-response="${id}"\n\n${body}\n\n:::/send-to-t3-response`;
  h.plugin.settings.smartSendEnabled=false;
  h.note.text='First instruction.\n'+block(h.id,'> Partial own reply')+'\n'+block(otherId,'> Reply of another thread')+'\nStop';
  await h.plugin.send(h.file,h.project);
  const request=h.sent.at(-1);assert.equal(request.inlineSteering.jobId,h.id);assert.equal(h.newBlocks(),0);
  assert.equal(request.inlineSteering.input.text,'First instruction.\n\n\n> Reply of another thread\n\nStop');
  assert.ok(request.prompt.startsWith(request.inlineSteering.input.text+'\n\nSent from Obsidian.'));
 }finally{h.plugin.onunload();}
});

test('a selection across a running reply is sent without its response markers',async()=>{
 const h=await runningSmartSendHarness();
 try{
  h.plugin.settings.smartSendEnabled=false;
  const document=h.note.text,anchor={text:document,start:0,end:document.length,before:'',after:''};
  await h.plugin.openManualAction(h.file,'',document,{editor:h.editor,view:h.view,anchor,canonicalAnchor:anchor,snapshot:document});
  const request=h.sent.at(-1);assert.equal(request.inlineSteering.jobId,h.id);
  assert.match(request.prompt,/First instruction\.[\s\S]*Second instruction\./);assert.doesNotMatch(request.prompt+request.inlineSteering.input.text,/send-to-t3-response/);
 }finally{h.plugin.onunload();}
});

test('selected source uses the same text in steering and delivery',async()=>{
 const h=await runningSmartSendHarness();
 try{
  const document=h.note.text,start=document.indexOf('Second instruction.'),end=start+'Second instruction.'.length;
  const anchor={text:'Second instruction.',start,end,before:document.slice(Math.max(0,start-24),start),after:document.slice(end,end+24)};
  const context={editor:h.editor,view:h.view,anchor,canonicalAnchor:anchor,smartDocument:document,smartScope:[start,end],smartQuestion:''};
  await h.plugin.sendResolvedChat('First instruction.\nSecond instruction.',{path:h.file.path},context,{threadId:'smart-thread',expectedProjectKey:'c:project'});
  const request=h.sent.at(-1);assert.equal(request.inlineSteering.jobId,h.id);assert.equal(request.inlineSteering.input.text,'Second instruction.');
  assert.equal(request.inlineSteering.input.selection.text,'Second instruction.');assert.equal(h.newBlocks(),0);
 }finally{h.plugin.onunload();}
});

for(const question of ['', 'Explain this again.'])test(`already-sent selection steers in full ${question?'with':'without'} a question without removing its old source`,async()=>{
 const h=await runningSmartSendHarness();
 try{
  const document=h.note.text,start=document.indexOf('First instruction.'),end=start+'First instruction.'.length;
  const anchor={text:'First instruction.',start,end,before:'',after:document.slice(end,end+24)};
  await h.plugin.openManualAction(h.file,question,anchor.text,{editor:h.editor,view:h.view,anchor,canonicalAnchor:anchor,snapshot:document});
  const request=h.sent.at(-1);assert.equal(h.sent.length,2);assert.equal(request.inlineSteering.jobId,h.id);assert.equal(h.newBlocks(),0);
  assert.equal(request.inlineSteering.input.text,'First instruction.'+(question?'\n\n**USER ASKS:**\n'+question:''));
  assert.match(request.prompt,/First instruction\./);assert.doesNotMatch(request.prompt,/Second instruction|Selection reference:/);
  assert.equal(request.inlineSteering.input.selection,undefined);assert.equal(h.note.text,document);
 }finally{h.plugin.onunload();}
});

test('a mixed old/new selection sends all selected text while steering cleanup targets only new source',async()=>{
 const h=await runningSmartSendHarness();
 try{
  const frame=h.note.text.slice(h.note.text.indexOf(':::send-to-t3-response'),h.note.text.indexOf(':::/send-to-t3-response')+':::/send-to-t3-response'.length);
  const selected='First instruction.\nSecond instruction.';h.note.text=selected+'\n'+frame;
  const document=h.note.text,anchor={text:selected,start:0,end:selected.length,before:'',after:document.slice(selected.length)};
  await h.plugin.openManualAction(h.file,'',selected,{editor:h.editor,view:h.view,anchor,canonicalAnchor:anchor,snapshot:document});
  const request=h.sent.at(-1);assert.equal(request.inlineSteering.input.text,selected);assert.equal(request.inlineSteering.input.selection.text.trim(),'Second instruction.');
  assert.equal(h.newBlocks(),0);
 }finally{h.plugin.onunload();}
});

test('a reloaded unbound response blocks a second stream until its turn is known',async()=>{
 const h=await runningSmartSendHarness();
 try{
  h.record.state.turnId=undefined as any;
  await assert.rejects(h.plugin.send(h.file,h.project),/reconnecting/);
  assert.equal(h.sent.length,1);assert.equal(h.newBlocks(),0);
  h.record.state.turnId='turn';
  await h.plugin.send(h.file,h.project);
  assert.equal(h.sent.length,2);assert.equal(h.sent.at(-1).inlineSteering.jobId,h.id);
 }finally{h.plugin.onunload();}
});

test('a completed response permits a new stream and explicit New remains independent',async()=>{
 for(const newThread of [false,true]){
  const h=await runningSmartSendHarness();
  try{
   if(!newThread){h.note.running=false;h.note.text='First instruction.\nSaved final reply.\nSecond instruction.';}
   await h.plugin.send(h.file,h.project,{newThread});
   const request=h.sent.at(-1);assert.equal(request.inlineSteering,undefined);assert.equal(h.newBlocks(),1);
   assert.notEqual(request.inlineBindings[0].id,h.id);
  }finally{h.plugin.onunload();}
 }
});

for(const sourceFirst of [true,false])test(`mirrored destinations retain the source removal receipt with source ${sourceFirst?'first':'last'}`,async()=>{
 const h=await runningSmartSendHarness();
 try{
  const mirror={...h.record.request,id:randomUUID(),notePath:'Notes/Mirror.md'},fresh={path:'Notes/Fresh.md'};
  const mirrorFile={path:mirror.notePath};const docs=new Map([[mirror.notePath,`:::send-to-t3-response data-t3-response="${mirror.id}"\n\n\n\n:::/send-to-t3-response`],[fresh.path,'A fresh destination.']]);
  const host=h.record.request.host;
  h.plugin.settings.responseBindings[mirror.id]={version:1,clock:1,actor:'test',request:mirror};
  h.plugin.deviceInline.localResponse=(id:string)=>id===h.id?{record:h.record,host}:id===mirror.id?{record:{request:mirror,state:{turnId:'turn',status:'running',notePath:mirror.notePath}},host}:undefined;
  h.plugin.app.vault.getFileByPath=(path:string)=>path===h.file.path?h.file:path===mirror.notePath?mirrorFile:path===fresh.path?fresh:undefined;
  h.plugin.app.vault.read=async(file:any)=>file.path===h.file.path?h.note.text:docs.get(file.path);
  h.plugin.app.vault.process=async(file:any,change:Function)=>{const next=change(docs.get(file.path));docs.set(file.path,next);return next;};
  await h.plugin.send(h.file,h.project,{threadId:'smart-thread',destinations:sourceFirst?[h.file.path,mirror.notePath,fresh.path]:[mirror.notePath,fresh.path,h.file.path]});
  const request=h.sent.at(-1);assert.equal(h.newBlocks(),1);assert.equal(request.inlineBindings[0].notePath,fresh.path);
  const targets=sourceFirst?[h.id,mirror.id]:[mirror.id,h.id];
  assert.deepEqual(Array.from(request.inlineSteering.targets,(target:any)=>target.jobId),targets);
  assert.deepEqual(Array.from(contextBindingIds(request)),[request.inlineBindings[0].id,...targets]);
  assert.equal(request.inlineSteering.input.sourceResponseId,h.id);assert.equal(request.inlineSteering.input.selection.text.trim(),'Second instruction.');
  assert.equal((docs.get(mirror.notePath)!.match(/data-t3-response=/g)??[]).length,1);
 }finally{h.plugin.onunload();}
});

test('a failed preparation neither stops the old stream nor confirms its added text',async()=>{
 const h=await runningSmartSendHarness();
 try{
  let discarded=0,stopped=0;
  h.plugin.deviceInline.discardSteering=async()=>{discarded++;};
  h.plugin.deviceInline.stopLocally=()=>{stopped++;};
  const before=h.note.text;
  await assert.rejects(h.plugin.send(h.file,h.project,{onPrepared:async()=>{throw Error('Synthetic preparation failure');}}),/Synthetic preparation failure/);
  assert.equal(discarded,1);assert.equal(stopped,0);assert.equal(h.note.text,before);assert.equal(h.sent.length,1);
  await h.plugin.send(h.file,h.project);
  assert.equal(h.sent.length,2);assert.equal(h.sent.at(-1).inlineSteering.jobId,h.id);assert.match(h.sent.at(-1).inlineSteering.input.text,/Second instruction/);
 }finally{h.plugin.onunload();}
});

test('mobile note send preserves YAML task IDs and adds the shared vault identity',async()=>{
 const h=await folderMenuHarness();
 try{
  const {file}=h.fileMenu('Notes/Associated.md',true);Object.assign(file,{basename:'Associated',stat:{ctime:123}});
  const properties='---\ntaskflow-task-ids:\n  - 12345678-1234-4234-8234-123456789abc\naliases: [Example]\n---';
  const document=properties+'\n\nDo the assigned work.';const sent:any[]=[];
  h.plugin.app.vault.read=async()=>document;
  h.plugin.app.vault.getName=()=> 'Synthetic Phone Copy';
  h.plugin.settings.vaultId='shared-copy-id';
  h.plugin.dispatch=async(request:any)=>{sent.push(request);return 'associated-thread';};
  await h.plugin.send(file,h.project,{streamReply:false});
  assert.equal(sent.length,1);assert.ok(sent[0].prompt.startsWith(properties));
  assert.match(sent[0].prompt,/Do the assigned work\./);
  assert.equal(sent[0].prompt.split('12345678-1234-4234-8234-123456789abc').length-1,1);
  assert.ok(sent[0].prompt.endsWith('\nVault: Synthetic Phone Copy\nNote: Notes/Associated.md\nShared vault ID: shared-copy-id'));
 }finally{h.plugin.onunload();}
});

/** A note with an old saved reply that must still be matched with its thread. */
async function recoveryHarness(path:string){
 const h=await folderMenuHarness(),p=h.plugin,thread='history-thread';
 const document=`User request\n\n<!-- send-to-t3-fold-key ${thread} -->\n\n> Synthetic reply\n`;
 const source={note:document,reads:0,release:()=>{}};
 const snapshot={snapshotSequence:1,thread:{id:thread,projectId:'project',messages:[{id:'answer',role:'assistant',text:'Synthetic reply',streaming:false}]}};
 p.app.vault.getFileByPath=()=>({path});p.app.vault.read=async()=>source.note;
 p.settings.noteThreads=[{notePath:path,threadId:thread,projectId:'project',environmentId:'env',connectionId:'c',workspaceRoot:'/writing',selectedAt:new Date().toISOString()}];
 p.inlineThreadAccess=async()=>({origin:'https://fixture',api:async()=>{source.reads++;await new Promise<void>(resolve=>{source.release=resolve;});return snapshot;}});
 return {h,p,document,source};
}
const microtasks=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};

test('historical recovery stages obsolete work, joins the send gate, and reuses only checked receipts after reload',async()=>{
 const path='History.md',{h,p,document,source}=await recoveryHarness(path);
 // The next save reads a canonical key order from disk. It must not look
 // like changed source membership after provenance is published.
 await p.save(true);
 const originalFence=p.smartRecoveryFence(path);
 const recovery=p.recoverSmartReplies(path,document,true);await microtasks();
 const sendGate=p.recoverSmartReplies(path,document);let passed=false;void sendGate.then(()=>{passed=true;});
 await Promise.resolve();assert.equal(passed,false);assert.equal(source.reads,1);assert.equal(Object.keys(p.smartData().responses).length,0);
 source.release();await Promise.all([recovery,sendGate]);assert.equal(p.smartRecoveryFence(path),originalFence,'Settings key order is not a source change');assert.equal(source.reads,1);assert.equal(Object.keys(p.smartData().responses).length,1);
 assert.ok(h.notices.some(text=>text.includes('Checking saved replies')));
 const plan=await prepareSmartSend(p.smartData(),path,'target',document);assert.equal(plan.text.includes('Synthetic reply'),false);assert.ok(plan.text.includes('User request'));
 const saved=JSON.parse(JSON.stringify(p.smartData()));p.smartReplica=saved;p.settings.smartSend=saved;
 await p.recoverSmartReplies(path,document);assert.equal(source.reads,1,'Reloaded checked bytes need no source read');
 source.note+='\nNew instruction';const obsolete=p.recoverSmartReplies(path,source.note,true);await microtasks();
 const before=JSON.stringify(p.smartData());p.smartRecovering.get(path).controller.abort();
 await assert.rejects(obsolete,{name:'AbortError'});source.release();await Promise.resolve();
 assert.equal(JSON.stringify(p.smartData()),before,'Canceled work must not publish provenance');
});

test('a note changed without an editor event refuses late historical provenance',async()=>{
 const path='Changed history.md',{p,document,source}=await recoveryHarness(path);
 const work=p.recoverSmartReplies(path,document,true);await microtasks();
 source.note='New user draft';source.release();await assert.rejects(work,/note changed/);
 assert.equal(Object.keys(p.smartData().responses).length,0);assert.equal(Object.keys(p.smartData().recoveries??{}).length,0);
});

test('historical recovery discards changed ownership and source membership during an awaited canonical read',async()=>{
 for(const change of ['account','vault','device','source','session'] as const){
  const path='Fenced history.md',{p,document,source}=await recoveryHarness(path);
  const work=p.recoverSmartReplies(path,document,true);await microtasks();
  if(change==='account')p.nativeAccount={userId:'other',sessionId:'new'};
  if(change==='vault')p.settings.vaultId='other';
  if(change==='device')p.deviceId='other';
  if(change==='source')p.settings.noteThreads[0].environmentId='other';
  if(change==='session')p.pairedSessions.c.expiresAt++;
  source.release();await assert.rejects(work,/preparation changed/);
  assert.equal(Object.keys(p.smartData().responses).length,0,change);
  assert.equal(Object.keys(p.smartData().recoveries??{}).length,0,change);
  p.onunload();
 }
});

test('Stop unload cancels historical access setup without publishing provenance',async()=>{
 const path='Stopped history.md',{p,document}=await recoveryHarness(path);let release:(value:any)=>void=()=>{},reads=0;
 p.inlineThreadAccess=()=>new Promise(resolve=>{release=resolve;});
 const work=p.recoverSmartReplies(path,document,true);await microtasks();
 p.onunload();await assert.rejects(work,{name:'AbortError'});
 release({origin:'https://fixture',api:async()=>{reads++;}});await microtasks();
 assert.equal(reads,0);assert.equal(Object.keys(p.smartData().responses).length,0);
});
