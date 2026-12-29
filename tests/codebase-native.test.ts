import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RECENT_THREAD_LIST} from '../src/connection/thread-list';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {virtualPath,type CodebaseIO} from '../src/projects/codebase-core';
const bundled=build({entryPoints:['src/projects/codebase-native.ts'],bundle:true,write:false,platform:'browser',format:'cjs'});
class Base{}class File{constructor(public vault:any,public path:string){}}
class MockNotice {messageEl={classList:{add(){}},setAttribute(){}};hide(){}}
const scope={environmentId:'env',projectId:'project',root:'/outside',title:'Project'};
async function load(obsidian:any={},globals:any={}){
 const module={exports:{} as any};runInNewContext((await bundled).outputFiles[0].text,{module,exports:module.exports,require:()=>({ItemView:Base,MarkdownView:Base,FuzzySuggestModal:Base,TFile:File,TFolder:File,Notice:MockNotice,...obsidian}),window:{setInterval:()=>0},document:{createElement:()=>({})},TextEncoder,URL,setTimeout,clearTimeout,performance,...globals});
 return module.exports;
}
test('archived reply links survive reload, prefer remaining physical files and fail closed without a connected machine',async()=>{
 const {CodebaseBridge}=await load();
 const alias='T3 Code Attachments/12345678-1234-1234-1234-123456789abc/0123456789abcdef-report.json',path='evidence/old-replies/'+alias,key=virtualPath(scope,path),physical={path:alias};let physicalPresent=false,delegated=0,saved:any,connected=['env'];
 const links=[{folderPath:'Linked',environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'}],app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{},getFileByPath:(p:string)=>physicalPresent&&p===alias?physical:null,getAbstractFileByPath:(p:string)=>physicalPresent&&p===alias?physical:null},metadataCache:{getFirstLinkpathDest:(p:string)=>physicalPresent&&p===alias?physical:null},workspace:{openLinkText:async()=>{delegated++;},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[],getLeaf:()=>({})}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
 const bridge=new CodebaseBridge(app,plugin,{},()=>links,'aliases',{environments:()=>connected,load:()=>({version:1,references:{[key]:{scope,path,note:'',name:'report.json'}},choices:{},vaultAliases:{[alias]:key}}),save:async(state:any)=>{saved=JSON.parse(JSON.stringify(state));}});await bridge.install();
 let opened:any;bridge.open=async(item:any)=>{opened=item;};
 assert.equal(app.vault.getFileByPath(alias).path,key);assert.equal(app.metadataCache.getFirstLinkpathDest(alias,'Any/Note.md').path,key);await app.workspace.openLinkText(alias+'#Heading','Any/Note.md');assert.equal(opened.path,path);assert.equal(delegated,0);
 await bridge.persist();assert.equal(saved.vaultAliases[alias],key);
 physicalPresent=true;assert.equal(app.vault.getFileByPath(alias),physical);assert.equal(app.metadataCache.getFirstLinkpathDest(alias,'Any/Note.md'),physical);await app.workspace.openLinkText(alias,'Any/Note.md');assert.equal(delegated,1);
 physicalPresent=false;connected=[];assert.equal(app.vault.getFileByPath(alias),null);assert.equal(app.metadataCache.getFirstLinkpathDest(alias,'Any/Note.md'),null);await app.workspace.openLinkText(alias,'Any/Note.md');assert.equal(delegated,1,'Unavailable archives cannot create blank vault notes');bridge.dispose();
});
test('reply files register project references without creating vault attachment folders',async()=>{
 const {CodebaseBridge}=await load();
 const mutations:string[]=[];const forbidden=(name:string)=>async()=>{mutations.push(name);throw Error('Reply files must stay outside the vault');};
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');},mkdir:forbidden('adapter.mkdir'),write:forbidden('adapter.write'),writeBinary:forbidden('adapter.writeBinary')},createFolder:forbidden('vault.createFolder'),create:forbidden('vault.create'),createBinary:forbidden('vault.createBinary'),trigger:()=>mutations.push('vault event')},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{openLinkText:async()=>{},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
 const bridge=new CodebaseBridge(app,plugin,{resource:async()=>({url:'',expiresAt:0})},()=>[{folderPath:'Linked',...scope,workspaceRoot:scope.root,projectTitle:scope.title}],'reply-files',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();
 const access={api:async(path:string)=>{assert.equal(path,RECENT_THREAD_LIST);return {projects:[{id:'project',title:'Project',workspaceRoot:'/outside'}],threads:[{id:'thread',projectId:'project',worktreePath:'/worktree'}]};}};
 try{
  for(const path of ['docs/report.md','chart.png','manual.pdf','bundle.zip']){
   const source='/worktree/'+path,reference={source,original:`[file](${source})`,label:'file',image:path.endsWith('.png'),offset:0},request={id:'old-job',projectId:'project',threadId:'thread',threadEnvironmentId:'env',notePath:'Linked/Note.md'};
   assert.equal(await bridge.reply(reference,request,access),undefined);
   assert.equal(reference.source,source);
   assert.equal(app.metadataCache.getFirstLinkpathDest(source,request.notePath).path,virtualPath({...scope,root:'/worktree',threadId:'thread'},path));
  }
  assert.deepEqual(mutations,[]);
 }finally{bridge.dispose();}
});
test('large candidate catalogs use one current link snapshot and immediately honor a disconnected machine',async()=>{
 const {CodebaseBridge}=await load();
 const app={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{}},link={folderPath:'Linked',environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'};let reads=0,connected=['env'];
 const bridge=new CodebaseBridge(app,{}, {},()=>{reads++;return [link];},'snapshot',{environments:()=>connected,load:()=>undefined,save:async()=>{}});
 try{
  for(let i=0;i<600;i++)bridge.register(scope,`docs/file-${i}.md`);bridge.register(scope,'docs/report.md');reads=0;
  assert.equal(bridge.candidates('report.md','Linked/Note.md').length,1);assert.equal(reads,1,'scope discovery must not repeat for every registered file');
  connected=[];reads=0;assert.equal(bridge.candidates('report.md','Linked/Note.md').length,0);assert.equal(reads,1);
 }finally{bridge.dispose();}
});
test('native bridge leaves vault enumeration and events physical, preserves vault links, and blocks unsafe writes',async()=>{
  const {CodebaseBridge}=await load();
  let physicalWrites=0,events=0,remote='original',connected=['env'],physicalText='physical',searches=0,resources=0;const physical={path:'report.md',name:'report.md'},physicalFiles=[physical],root={path:'/',children:physicalFiles};
  const adapter={read:async()=>{throw Error('missing');},write:async(_path?:string,_text?:string)=>{physicalWrites++;},exists:async()=>false,stat:async()=>null,list:async()=>({files:['report.md'],folders:[]}),remove:async(_path?:string)=>{physicalWrites++;}};
  const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter,getFiles:()=>physicalFiles,getAllLoadedFiles:()=>physicalFiles,getRoot:()=>root,getFileByPath:(path:string)=>path==='report.md'?physical:null,getAbstractFileByPath:(path:string)=>path==='report.md'?physical:null,read:async()=> physicalText,cachedRead:async()=> physicalText,modify:async()=>{physicalWrites++;},delete:async()=>{physicalWrites++;},trigger:()=>{events++;}},metadataCache:{getFirstLinkpathDest:(name:string)=>name==='report.md'?physical:null,fileToLinktext:(file:any)=>file.path,getFileCache:()=>null,getCache:()=>null},workspace:{openLinkText:async()=>{},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
  const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
  const io:CodebaseIO={read:async()=>remote,write:async(_scope,_path,text)=>{remote=text;},list:async()=>({entries:[],truncated:false}),search:async()=>{searches++;return [];},resource:async()=>{resources++;return {url:'https://example.invalid/preview',expiresAt:Date.now()+60000};}};
  const links=[{id:'link',folderPath:'Linked',connectionId:'local',projectId:'project',environmentId:'env',workspaceRoot:'/outside',projectTitle:'Project',self:false}];
  const originals={read:app.vault.read,lookup:app.vault.getFileByPath,list:adapter.list,files:app.vault.getFiles,root:app.vault.getRoot};
  const bridge=new CodebaseBridge(app,plugin,io,()=>links,'vault',{environments:()=>connected,load:()=>undefined,save:async()=>{}});await bridge.install();
  for(const size of [757367,392584,1567794,757367]){
    physicalText='![background](uncached-project-chart.png)\n'+'ordinary prose '.repeat(Math.ceil(size/15));
    assert.equal(await app.vault.read(physical),physicalText);assert.equal(await app.vault.cachedRead(physical),physicalText);
  }
  await new Promise(resolve=>setTimeout(resolve,0));assert.equal(searches,0,'background reads must not search for image files');assert.equal(resources,0,'background reads must not renew image resources');physicalText='physical';
  const item=bridge.register(scope,'docs/report.md');assert.equal(app.vault.getFileByPath(virtualPath(scope,'docs/report.md')),item.file);
  assert.equal(app.metadataCache.getFirstLinkpathDest('report.md','Linked/Note.md'),physical,'Existing vault links retain their destination');
  assert.equal(await app.vault.read(item.file),'original');await app.vault.modify(item.file,'edited');assert.equal(remote,'edited');assert.equal(physicalWrites,0);assert.equal(events,0);
  assert.equal(app.vault.getFiles,originals.files);assert.equal(app.vault.getRoot,originals.root);assert.equal(adapter.list,originals.list);assert.deepEqual(app.vault.getAllLoadedFiles(),physicalFiles);
  assert.throws(()=>app.vault.delete(item.file),/not supported/);assert.throws(()=>adapter.remove(item.file.path),/not supported/);assert.equal(physicalWrites,0);
  links[0].workspaceRoot='/moved';const moved=bridge.register({...scope,root:'/moved'},'docs/report.md');assert.notEqual(moved.file.path,item.file.path);
  connected=[];await assert.rejects(app.vault.modify(item.file,'late old editor save'),/disconnected/);await assert.rejects(app.vault.read(item.file),/disconnected/);
  bridge.dispose();assert.throws(()=>adapter.write(item.file.path,'late autosave'),/bridge is stopped/);assert.equal(physicalWrites,0);assert.equal(app.vault.read,originals.read);assert.equal(app.vault.getFileByPath,originals.lookup);
});
for(const type of ['markdown','typescript'])test(`two ${type} leaves refresh together and a stale directly opened editor cannot overwrite a newer base`,async()=>{
  class View{file:any;value='original';editor={getValue:()=>this.value};getViewData(){return this.value;}setViewData(text:string){this.value=text;}}
  const {CodebaseBridge}=await load({MarkdownView:View});
  const callbacks=new Map<string,Function>(),leaves:Array<{view:View}>=[],local=new Map<string,any>();let remote='original',writes=0;const io:CodebaseIO={read:async()=>remote,write:async(_s,_p,text)=>{writes++;remote=text;},list:async()=>({entries:[],truncated:false}),search:async()=>[],resource:async()=>({url:'',expiresAt:0})};
  const app:any={loadLocalStorage:(k:string)=>local.get(k),saveLocalStorage:(k:string,v:any)=>local.set(k,v),vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}},read:async()=> 'physical',modify:async()=>{},getFileByPath:()=>null,getAbstractFileByPath:()=>null},metadataCache:{getFirstLinkpathDest:()=>null,fileToLinktext:()=>'',getFileCache:()=>null,getCache:()=>null},workspace:{on:(name:string,callback:Function)=>{callbacks.set(name,callback);return {};},onLayoutReady:()=>{},getLeavesOfType:(requested:string)=>requested===type?leaves:[],openLinkText:async()=>{}}};const creators=new Map<string,any>();app.viewRegistry={getViewCreatorByType:(name:string)=>creators.get(name)};const plugin={registerEvent:()=>{},registerView:(name:string,factory:any)=>creators.set(name,factory),registerInterval:()=>{},addCommand:()=>{}};
  const bridge=new CodebaseBridge(app,plugin,io,()=>[{folderPath:'Linked',projectId:'project',environmentId:'env',workspaceRoot:'/outside',projectTitle:'Project'}],'test',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();const item=bridge.register(scope,type==='markdown'?'report.md':'report.ts');await app.vault.read(item.file);
  const a=new View(),b=new View();a.file=b.file=item.file;leaves.push({view:a},{view:b});callbacks.get('file-open')!(item.file);remote='agent update';await bridge.refresh();assert.equal(a.value,remote);assert.equal(b.value,remote);b.value='edited after update';callbacks.get('editor-change')!(b.editor,b);await app.vault.modify(item.file,b.value);assert.equal(remote,'edited after update');assert.equal(a.value,remote);
  // Direct native leaf was loaded through Vault.read/file-open, not bridge.open.
  remote='second agent update';await item.document.read(true);b.value='edit from stale leaf';callbacks.get('editor-change')!(b.editor,b);await assert.rejects(app.vault.modify(item.file,b.value),/not confirmed/);assert.equal(remote,'second agent update');assert.equal(writes,1);assert.equal(local.get('t3-codebase-drafts:test')[item.file.path],'edit from stale leaf');bridge.dispose();
});
test('legacy native paths, source choices and conflicting local drafts survive the root-identity upgrade',async()=>{
  const {CodebaseBridge}=await load();
  const oldA='__t3_codebase__/env/project/main/a/report.md',oldB='__t3_codebase__/env/project/main/b/report.md',newA=virtualPath(scope,'a/report.md'),newB=virtualPath(scope,'b/report.md');const drafts={[oldA]:'older unsaved text',[newA]:'newer unsaved text'},local=new Map<string,any>([['t3-codebase-drafts:legacy',drafts]]),commands:any[]=[];const links=[{folderPath:'Linked',projectId:'project',environmentId:'env',workspaceRoot:'/outside',projectTitle:'Project'}];
  let connected=['env'];const state={version:1,references:{[oldA]:{scope,path:'a/report.md',note:'',name:'report.md'},[oldB]:{scope,path:'b/report.md',note:'',name:'report.md'}},choices:{[JSON.stringify([oldA,'report.md'])]:oldB}};
  const app:any={loadLocalStorage:(k:string)=>local.get(k),saveLocalStorage:(k:string,v:any)=>local.set(k,v),vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}},read:async()=>'',modify:async()=>{throw Error('physical write');},getFileByPath:()=>null,getAbstractFileByPath:()=>null},metadataCache:{getFirstLinkpathDest:()=>null,fileToLinktext:()=>'',getFileCache:()=>null,getCache:()=>null},workspace:{on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[],openLinkText:async()=>{}}};const plugin={registerEvent:()=>{},registerView:()=>{},registerInterval:()=>{},addCommand:(command:any)=>commands.push(command)};
  const io:CodebaseIO={read:async()=> 'remote',write:async()=>{},list:async()=>({entries:[],truncated:false}),search:async()=>[],resource:async()=>({url:'',expiresAt:0})};const bridge=new CodebaseBridge(app,plugin,io,()=>links,'legacy',{environments:()=>connected,load:()=>state,save:async()=>{}});await bridge.install();assert.equal(app.vault.getFileByPath(oldA).path,newA);assert.equal(app.metadataCache.getFirstLinkpathDest('report.md',newA).path,newB);assert.equal(drafts[oldA],'older unsaved text');assert.equal(drafts[newA],'newer unsaved text');const item=bridge.register(scope,'a/report.md');await app.vault.read(item.file);await assert.rejects(app.vault.modify(item.file,'retry'),/not confirmed/);connected=[];assert.equal(commands.find(c=>c.id==='review-codebase-edits').checkCallback(true),true);assert.equal(drafts[oldA],'older unsaved text');await assert.rejects(app.vault.modify(item.file,'late save'),/disconnected/);bridge.dispose();
});
test('duplicate-name picker returns the chosen file when native close runs before selection',async()=>{
  let cancel=false,closes=0;class Fuzzy{setPlaceholder(){}onClose(){closes++;}open(){(this as any).onClose();if(!cancel)(this as any).onChooseItem((this as any).getItems()[1]);}}
  const {CodebaseBridge}=await load({FuzzySuggestModal:Fuzzy});const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{}};const bridge=new CodebaseBridge(app,{}, {},()=>[],'picker',{environments:()=>['env'],load:()=>undefined,save:async()=>{}}),items=[{file:{path:'a/report.md'}},{file:{path:'b/report.md'}}];assert.equal(await bridge.choose(items,'report.md','Note.md'),items[1]);await new Promise(r=>setTimeout(r,10));assert.equal(closes,1);cancel=true;assert.equal(await bridge.choose(items,'report.md','Note.md'),undefined);assert.equal(closes,2);bridge.dispose();
});
test('native recent-file decoration preserves targets, modal this, other apps and inherited cleanup',async()=>{
  const {CodebaseBridge}=await load();
  class Element {text='';children=new Map<string,Element>();setText(text:string){this.text=text;}querySelector(selector:string):Element|undefined{return this.children.get(selector.slice(1))??[...this.children.values()].map(child=>child.querySelector(selector)).find(Boolean);}createDiv({cls}:{cls:string}){const child=new Element();this.children.set(cls,child);return child;}}
  let renders=0;class Parent {constructor(public app:any){}renderSuggestion(suggestion:any,el:Element){assert.ok(this instanceof Switcher);renders++;const content=el.createDiv({cls:'suggestion-content'});content.createDiv({cls:'suggestion-title'}).setText(suggestion.file.path);return 'native';}}class Switcher extends Parent{}
  const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{},internalPlugins:{getPluginById:()=>({instance:{QuickSwitcherModal:Switcher}})}};const bridge=new CodebaseBridge(app,{}, {},()=>[],'test');bridge.nativeSwitcher();const item=bridge.register(scope,'docs/report.md'),suggestion={type:'file',file:item.file,match:null},el=new Element();assert.equal(new Switcher(app).renderSuggestion(suggestion,el),'native');assert.equal(el.querySelector('.suggestion-content')!.querySelector('.suggestion-title')!.text,'report');assert.equal(el.querySelector('.suggestion-content')!.querySelector('.suggestion-note')!.text,'Project / docs');assert.equal(suggestion.file,item.file);
  const physical=new Element();new Switcher(app).renderSuggestion({type:'file',file:{path:'Vault note.md'}},physical);assert.equal(physical.querySelector('.suggestion-content')!.querySelector('.suggestion-title')!.text,'Vault note.md');const foreign=new Element();new Switcher({}).renderSuggestion(suggestion,foreign);assert.equal(foreign.querySelector('.suggestion-content')!.querySelector('.suggestion-title')!.text,item.file.path);assert.equal(renders,3);bridge.dispose();assert.equal(Object.hasOwn(Switcher.prototype,'renderSuggestion'),false);
});
test('native external text reopening preserves view state and leaves physical and media dispatch intact',async()=>{
  class View {file:any;editor={getValue:()=> 'project text',setValue:()=>{}};setEphemeralState(_state:any){}}const delegated:any[]=[];
  class Leaf {view=new View();state:any;ephemeral:any;constructor(public app:any){}openFile(file:any,...args:any[]){delegated.push({leaf:this,file,args});return Promise.resolve('native');}setViewState(state:any,ephemeral:any){this.state=state;this.ephemeral=ephemeral;this.view.file=this.app.vault.getFileByPath(state.state.file);return Promise.resolve();}}
  const {CodebaseBridge}=await load({MarkdownView:View,WorkspaceLeaf:Leaf});
  let previews=0;const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',getFileByPath:()=>null,read:async()=>''},workspace:{getLeavesOfType:()=>[]}};const io={read:async()=> 'project text',resource:async()=>{previews++;return {url:'https://example.invalid/asset',expiresAt:Date.now()+60000};}};const creators=new Map<string,any>();app.viewRegistry={getViewCreatorByType:(name:string)=>creators.get(name)};const plugin={registerView:(name:string,factory:any)=>creators.set(name,factory)};const bridge=new CodebaseBridge(app,plugin,io,()=>[{environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'}],'native-open',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});const original=Leaf.prototype.openFile;bridge.languageViews.install();bridge.nativeFileOpen();const text=bridge.register(scope,'sample.ts'),media=bridge.register(scope,'image.svg');app.vault.getFileByPath=(path:string)=>bridge.files.get(path)?.file;app.vault.read=async(file:any)=>bridge.files.get(file.path).document.read();const leaf=new Leaf(app);app.workspace.getMostRecentLeaf=()=>leaf;const options={active:false,group:'native-group',state:{line:4},eState:{scroll:12}};await leaf.openFile(text.file,options);assert.deepEqual(JSON.parse(JSON.stringify(leaf.state)),{type:'typescript',state:{line:4,file:text.file.path,mode:'source',source:true},active:false,group:'native-group'});assert.equal(leaf.ephemeral,options.eState);assert.equal(delegated.length,0);await leaf.openFile(text.file);assert.equal(leaf.state.active,true);
  const physical={path:'Physical.ts'};await leaf.openFile(physical,options);assert.equal(delegated[0].file,physical);assert.equal(delegated[0].args[0],options);await leaf.openFile(media.file,options);assert.equal(previews,1);assert.equal(delegated[1].file,media.file);assert.equal(delegated[1].args[0],options);assert.ok(media.resource);const audio=bridge.register(scope,'audio.flac');await leaf.openFile(audio.file,options);assert.equal(previews,2);assert.equal(delegated[2].file,audio.file);app.viewRegistry={getTypeByExtension:(extension:string)=>extension==='canvas'?'canvas':undefined};const canvas=bridge.register(scope,'drawing.canvas');await leaf.openFile(canvas.file,options);assert.equal(delegated[3].file,canvas.file);assert.equal(delegated[3].args[0],options);const foreign=new Leaf({});await foreign.openFile(text.file,options);assert.equal(delegated[4].leaf,foreign);await leaf.openFile(undefined);assert.equal(delegated[5].file,undefined);bridge.dispose();assert.equal(Leaf.prototype.openFile,original);
});
test('absolute routing wins over accidental vault copies, preserves replies and never creates unavailable project notes',async()=>{
 const {CodebaseBridge}=await load();
 const delegated:string[]=[],opened:any[]=[],physical={path:'home/outside/docs/report.md'},links=[{folderPath:'Linked',environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'}];let discoveries=0,connected=['env'];
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}}},metadataCache:{getFirstLinkpathDest:(name:string)=>name==='/outside/docs/report.md'?physical:null},workspace:{openLinkText:async(link:string)=>{delegated.push(link);},getLeaf:()=>({}),on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};const bridge=new CodebaseBridge(app,plugin,{catalog:async()=>{discoveries++;return [scope,{...scope,root:'/worktree',threadId:'t'}];},search:async()=>[]},()=>links,'routing',{environments:()=>connected,load:()=>undefined,save:async()=>{}});await bridge.install();bridge.open=async(item:any,_leaf:any,state:any,subpath:any)=>{if(item.path==='missing.md')throw Error('not found');opened.push({item,state,subpath});};
 assert.notEqual(app.metadataCache.getFirstLinkpathDest('/outside/docs/report.md','Linked/Note.md'),physical);
 await app.workspace.openLinkText('/outside/docs/report.md:12:2#Heading','Linked/Note.md');assert.equal(opened[0].item.path,'docs/report.md');assert.equal(opened[0].state.eState.line,11);assert.equal(opened[0].subpath,'#Heading');
 await app.workspace.openLinkText('/outside/missing.md','Linked/Note.md');await app.workspace.openLinkText('/outside/../escape.md','Linked/Note.md');assert.equal(delegated.length,0);
 await app.workspace.openLinkText('/worktree/a.ts','Linked/Note.md');await app.workspace.openLinkText('/worktree/b.ts','Linked/Note.md');assert.equal(discoveries,1);assert.equal(opened.at(-1).item.scope.threadId,'t');
 const reference={source:'/outside/docs/report.md',label:'report',image:false};assert.equal(await bridge.reply(reference,{projectId:'project',threadId:'t',threadEnvironmentId:'env',notePath:'Linked/Note.md'},{api:async()=>({projects:[{id:'project',title:'Project',workspaceRoot:'/outside'}],threads:[{id:'t',worktreePath:'/worktree'}]})}),undefined);assert.equal(reference.source,'/outside/docs/report.md');
 const request={projectId:'project',threadId:'t',threadEnvironmentId:'env',notePath:'Linked/Note.md'},access={api:async()=>({projects:[{id:'project',title:'Project',workspaceRoot:'/outside'}],threads:[]})};await bridge.reply({source:'docs/my%20report.md:4',label:'encoded',image:false},request,access);const previousSearch=bridge.io.search;bridge.io.search=async()=>{throw Error('Known links must not search');};await app.workspace.openLinkText('docs/my%20report.md:4','Linked/Note.md');bridge.io.search=previousSearch;assert.equal(opened.at(-1).item.path,'docs/my report.md');assert.equal(opened.at(-1).state.eState.line,3);
 links.push({folderPath:'Elsewhere',environmentId:'other',projectId:'other',workspaceRoot:'/outside/nested',projectTitle:'Other'});await app.workspace.openLinkText('/outside/nested/report.md','Linked/Note.md');assert.equal(opened.at(-1).item.scope.environmentId,'env');assert.equal(opened.at(-1).item.path,'nested/report.md');
 await app.workspace.openLinkText('Vault Note.md','Linked/Note.md');assert.deepEqual(delegated,['Vault Note.md']);connected=[];const beforeOpen=opened.length;assert.equal(app.metadataCache.getFirstLinkpathDest('/outside/docs/report.md','Linked/Note.md'),null);await app.workspace.openLinkText('/outside/docs/report.md','Linked/Note.md');assert.equal(delegated.length,1);assert.equal(opened.length,beforeOpen);connected=['other'];assert.equal(app.metadataCache.getFirstLinkpathDest('/outside/fresh.md','Linked/Note.md'),null);await app.workspace.openLinkText('/outside/fresh.md','Linked/Note.md');assert.equal(opened.length,beforeOpen);bridge.dispose();
});
test('vault wiki links retain native creation, aliases and headings even with project collisions or offline search',async()=>{
 const documentEvents=new Map<string,Function[]>(),browserDocument:any={createElement:()=>({}),addEventListener:(name:string,callback:Function)=>documentEvents.set(name,[...documentEvents.get(name)??[],callback]),removeEventListener:()=>{}};const {CodebaseBridge}=await load({},{document:browserDocument,queueMicrotask});
 const source='Linked/Note.md',opened:any[]=[],nativeLookups:string[]=[],links=[{folderPath:'Linked',environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'}];let searches=0,discoveries=0;
 const wikiLinks=[{link:'report.md#Heading',original:'[[report.md#Heading|Report]]'},{link:'/outside/docs/report.md',original:'[[/outside/docs/report.md]]'},{link:'Folder/New note',original:'[[Folder/New note|New]]'}];
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}}},metadataCache:{getCache:()=>({links:wikiLinks}),getFirstLinkpathDest:(name:string)=>{nativeLookups.push(name);return null;}},workspace:{containerEl:{ownerDocument:browserDocument},iterateAllLeaves:(visit:Function)=>visit({view:{file:{path:source},containerEl:{ownerDocument:browserDocument,contains:()=>true}}}),offref:()=>{},openLinkText:async(...args:any[])=>{opened.push(args);assert.equal(app.metadataCache.getFirstLinkpathDest(args[0].split('#')[0],source),null);},getLeaf:()=>({}),on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
 const plugin={registerDomEvent:()=>{},registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
 const bridge=new CodebaseBridge(app,plugin,{search:async()=>{searches++;throw Error('offline');},catalog:async()=>{discoveries++;throw Error('offline');}},()=>links,'wiki',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();bridge.register(scope,'docs/report.md');bridge.open=async()=>{assert.fail('Wiki links must not open a project file');};
 try{
  const state={eState:{line:3}};
  for(const link of ['report.md#Heading','/outside/docs/report.md','Folder/New note','Uncached new note'])await app.workspace.openLinkText(link,source,'tab',state);
  assert.deepEqual(opened.map(args=>args[0]),['report.md#Heading','/outside/docs/report.md','Folder/New note','Uncached new note']);
  for(const args of opened){assert.equal(args[1],source);assert.equal(args[2],'tab');assert.equal(args[3],state);}
  wikiLinks.length=0;const target:any={ownerDocument:browserDocument,closest:(selector:string)=>selector==='.cm-hmd-internal-link'?target:null};for(const listener of documentEvents.get('click')??[])listener({type:'click',target});
  await app.workspace.openLinkText('report.md',source,'tab',state);assert.equal(opened.at(-1)[0],'report.md','A new Live Preview wiki link bypasses a colliding project file before metadata catches up');await Promise.resolve();assert.equal(bridge.wikiGesture.owns(source),false);
  const beforeStale=opened.length;await app.workspace.openLinkText(virtualPath(scope,'stale.md'),source);assert.equal(opened.length,beforeStale,'Stale virtual project references must not create vault notes');
  assert.equal(searches,0);assert.equal(discoveries,0);assert.ok(nativeLookups.includes('report.md'));
 }finally{bridge.dispose();}
});
test('first-use native file URL clicks and images discover worktrees; unowned URLs replay native dispatch',async()=>{
 let click:any,postprocess:any;const browserDocument={addEventListener:(name:string,handler:Function)=>{if(name==='click')click=handler;},removeEventListener:()=>{},createElement:()=>({})};
 const {CodebaseBridge}=await load({},{document:browserDocument,queueMicrotask,MouseEvent:class{constructor(public type:string,public options:any){}}});
 let discoveries=0,resources=0;const dispatched:string[]=[],opened:string[]=[];const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');},getResourcePath:()=>''}},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{containerEl:{ownerDocument:browserDocument},offref:()=>{},openLinkText:async(link:string)=>{opened.push(link);},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[],iterateAllLeaves:(run:any)=>run({view:{file:{path:'Linked/Note.md'},containerEl:{contains:()=>true}}})}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{},registerDomEvent:()=>{},registerMarkdownPostProcessor:(handler:any)=>{postprocess=handler;}};
 const io={catalog:async()=>{discoveries++;return [scope,{...scope,root:'/cold-worktree',threadId:'cold'}];},resource:async()=>{resources++;return {url:'https://signed.invalid/image',expiresAt:Date.now()+300000};}};const bridge=new CodebaseBridge(app,plugin,io,()=>[{folderPath:'Linked',environmentId:'env',projectId:'project',workspaceRoot:'/outside',projectTitle:'Project'},{folderPath:'Deep',environmentId:'env',projectId:'deep',workspaceRoot:'/deep/project',projectTitle:'Deep'}],'cold',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();app.workspace.openLinkText=async(link:string)=>{opened.push(link);};
 function anchor(link:string):any{return {getAttribute:(name:string)=>name==='href'?link:null,closest(){return this;},dispatchEvent(event:any){dispatched.push(link);click({...event,target:this,preventDefault:()=>{},stopImmediatePropagation:()=>{}});}};}
 const wiki=anchor('/outside/docs/uncreated.md');wiki.classList={contains:(name:string)=>name==='internal-link'};click({target:wiki,preventDefault:()=>assert.fail('Native wiki clicks must not be canceled'),stopImmediatePropagation:()=>assert.fail('Native wiki clicks must propagate')});assert.equal(discoveries,0);assert.deepEqual(opened,[]);
 let prevented=0;click({target:anchor('file:///cold-worktree/a.ts'),preventDefault:()=>{prevented++;},stopImmediatePropagation:()=>{}});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(prevented,1);assert.deepEqual(opened,['file:///cold-worktree/a.ts']);assert.equal(discoveries,1);
 click({target:anchor('deep/unrelated/a.ts'),preventDefault:()=>{},stopImmediatePropagation:()=>{}});await new Promise(resolve=>setTimeout(resolve,20));assert.deepEqual(dispatched,['deep/unrelated/a.ts']);assert.equal(discoveries,1);bridge.observeSource({id:'origin',notePath:'Linked/Note.md',threadEnvironmentId:'env',projectId:'project'});click({target:anchor('deep/unavailable-origin/a.ts'),preventDefault:()=>{},stopImmediatePropagation:()=>{}});await new Promise(resolve=>setTimeout(resolve,20));assert.deepEqual(dispatched,['deep/unrelated/a.ts']);
 const attrs:any={src:'file:///cold-worktree/chart.png'},image:any={getAttribute:(key:string)=>attrs[key],setAttribute:(key:string,value:string)=>{attrs[key]=value;},removeAttribute:(key:string)=>{delete attrs[key];},closest:()=>null};postprocess({querySelectorAll:(selector:string)=>selector==='img'?[image]:[]},{sourcePath:'Linked/Note.md'});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(attrs.src,'https://signed.invalid/image');assert.equal(resources,1);
 const physicalAttrs:any={src:'app://vault/vault-root/chart.png',alt:'Vault chart'},physicalImage:any={...image,getAttribute:(key:string)=>physicalAttrs[key],setAttribute:(key:string,value:string)=>{physicalAttrs[key]=value;},removeAttribute:(key:string)=>{delete physicalAttrs[key];}};app.vault.adapter.getResourcePath=()=> 'app://vault/vault-root';bridge.physicalFileLookup=(path:string)=>path==='chart.png'?{path}:null;postprocess({querySelectorAll:(selector:string)=>selector==='img'?[physicalImage]:[]},{sourcePath:'Linked/Note.md'});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(physicalAttrs.src,'app://vault/vault-root/chart.png');assert.equal(physicalAttrs.alt,'Vault chart');
 bridge.dispose();
});
test('automatic machine choices persist ambiguity and preserve explicit native chooser decisions',async()=>{
 class Fuzzy{setPlaceholder(){}open(){(this as any).onChooseItem((this as any).getItems()[1]);}}
 const {CodebaseBridge}=await load({FuzzySuggestModal:Fuzzy});
 const b={...scope,environmentId:'other'},links=[scope,b].map(s=>({folderPath:'Linked',environmentId:s.environmentId,projectId:s.projectId,workspaceRoot:s.root,projectTitle:s.title}));let saved:any;const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{}};const storage={environments:()=>['env','other'],load:()=>saved,save:async(state:any)=>{saved=JSON.parse(JSON.stringify(state));}};
 const bridge=new CodebaseBridge(app,{}, {},()=>links,'choices',storage),first=bridge.register(scope,'report.md'),second=bridge.register(b,'report.md');bridge.pin(first,'Linked/Note.md');bridge.pin(second,'Linked/Note.md');bridge.automaticChoice('Linked/Note.md','/outside/report.md',first.file.path);await bridge.persist();
 const restored=new CodebaseBridge(app,{}, {},()=>links,'restored',storage);restored.adopt(saved);restored.observeSource({id:'b',notePath:'Linked/Note.md',threadEnvironmentId:'other',projectId:'project'});restored.automaticChoice('Linked/Note.md','/outside/report.md',second.file.path);assert.equal(restored.pathRoute('/outside/report.md','Linked/Note.md').items.length,2);assert.equal(await restored.choose([first,second],'/outside/report.md','Linked/Note.md'),second);restored.automaticChoice('Linked/Note.md','/outside/report.md',first.file.path);assert.equal(restored.pathRoute('/outside/report.md','Linked/Note.md').items[0].scope.environmentId,'other');restored.dispose();bridge.dispose();
});
test('replyAll batches 40 project file links into one thread-list request, matches reply state, and falls back on catalog failure',async()=>{
 const {CodebaseBridge}=await load();
 const makeHarness=async(id:string)=>{
  const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}}},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{openLinkText:async()=>{},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
  const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
  const bridge=new CodebaseBridge(app,plugin,{resource:async()=>({url:'https://signed.invalid/asset',expiresAt:Date.now()+60000})},()=>[{folderPath:'Linked',...scope,workspaceRoot:scope.root,projectTitle:scope.title}],id,{environments:()=>['env'],load:()=>undefined,save:async()=>{}});
  await bridge.install();
  return {app,bridge};
 };
 const batched=await makeHarness('batched'),single=await makeHarness('single'),fallback=await makeHarness('fallback');
 try{
  const references=Array.from({length:40},(_,i)=>{
   const source=i===0?'/worktree/src/a/index.ts':i===1?'/worktree/src/b/index.ts':i<25?`/worktree/src/file-${i}.ts`:i<35?`/outside/docs/doc-${i}.md`:`lib/util-${i}.ts`;
   return {source,original:`[f${i}](${source})`,label:`f${i}`,image:false,offset:i*20};
  });
  const request={id:'job-40',projectId:'project',threadId:'thread',threadEnvironmentId:'env',notePath:'Linked/Note.md'};
  const shell={projects:[{id:'project',title:'Project',workspaceRoot:'/outside'}],threads:[{id:'thread',projectId:'project',worktreePath:'/worktree'}]};
  let batchedRequests=0,batchedAccess=0,singleRequests=0;
  await batched.bridge.replyAll(references,request,async()=>{batchedAccess++;return {api:async(path:string)=>{assert.equal(path,RECENT_THREAD_LIST);batchedRequests++;return shell;}};});
  for(const ref of references)await single.bridge.reply(ref,request,{api:async(path:string)=>{assert.equal(path,RECENT_THREAD_LIST);singleRequests++;return shell;}});
  assert.equal(batchedAccess,1);assert.equal(batchedRequests,1);assert.equal(singleRequests,40);
  assert.deepEqual([...batched.bridge.files.keys()],[...single.bridge.files.keys()]);
  assert.deepEqual(batched.bridge.choices,single.bridge.choices);
  assert.equal(batched.bridge.choices[JSON.stringify([request.notePath,'index.ts'])],undefined,'Colliding basenames must preserve ambiguity identically');
  for(const ref of references){
   const actual=batched.app.metadataCache.getFirstLinkpathDest(ref.source,request.notePath)?.path;
   const expected=single.app.metadataCache.getFirstLinkpathDest(ref.source,request.notePath)?.path;
   assert.equal(actual,expected);
  }
  let failedRequests=0;
  const fallbackRefs=[
   {source:'/srv/reports/a.md',original:'[a](/srv/reports/a.md)',label:'a',image:false,offset:0},
   {source:'file:///srv/reports/b.md',original:'[b](file:///srv/reports/b.md)',label:'b',image:false,offset:30},
   {source:'relative/skipped.md',original:'[r](relative/skipped.md)',label:'r',image:false,offset:70},
  ];
  await fallback.bridge.replyAll(fallbackRefs,request,{api:async()=>{failedRequests++;throw Error('catalog unavailable');}});
  assert.equal(failedRequests,1);
  assert.equal(fallback.app.metadataCache.getFirstLinkpathDest('/srv/reports/a.md',request.notePath)?.path,virtualPath({environmentId:'env',projectId:'',title:'/srv/reports',root:'/srv/reports',filesystem:true},'a.md'));
  assert.equal(fallback.app.metadataCache.getFirstLinkpathDest('file:///srv/reports/b.md',request.notePath)?.path,virtualPath({environmentId:'env',projectId:'',title:'/srv/reports',root:'/srv/reports',filesystem:true},'b.md'));
  assert.equal(fallback.app.metadataCache.getFirstLinkpathDest('relative/skipped.md',request.notePath),null);
 }finally{batched.bridge.dispose();single.bridge.dispose();fallback.bridge.dispose();}
});
test('replyAll skips network access for empty or non-project references while still observing the source',async()=>{
 const {CodebaseBridge}=await load();
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}}},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{openLinkText:async()=>{},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
 const bridge=new CodebaseBridge(app,plugin,{},()=>[],'non-project',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();
 try{
  let accessCalls=0,apiCalls=0;
  const lazyAccess=async()=>{accessCalls++;return {api:async()=>{apiCalls++;return {projects:[],threads:[]};}};};
  const emptyReq={id:'empty-job',projectId:'project',threadId:'thread',threadEnvironmentId:'env',notePath:'Note.md'};
  await bridge.replyAll([],emptyReq,lazyAccess);
  assert.equal(accessCalls,0);assert.equal(apiCalls,0);
  const emptyOrigin=bridge.sourceOrigins.get('Note.md')?.get('empty-job');
  assert.equal(emptyOrigin?.environmentId,'env');assert.equal(emptyOrigin?.projectId,'project');
  const nonProjectRefs=['#heading','#section-2','https://example.com/file.ts','http://localhost:8080/a.md','mailto:user@example.invalid','obsidian://open?vault=test','//cdn.example.invalid/a.png','../escape.md','./local.md'].map((source,i)=>({source,original:`[x](${source})`,label:'x',image:false,offset:i*20}));
  const nonProjReq={id:'non-project-job',projectId:'project',threadId:'thread',threadEnvironmentId:'env',notePath:'Other.md'};
  await bridge.replyAll(nonProjectRefs,nonProjReq,lazyAccess);
  assert.equal(accessCalls,0);assert.equal(apiCalls,0);
  const nonProjOrigin=bridge.sourceOrigins.get('Other.md')?.get('non-project-job');
  assert.equal(nonProjOrigin?.environmentId,'env');assert.equal(nonProjOrigin?.projectId,'project');
 }finally{bridge.dispose();}
});
test('replyAll prepares multiple media references concurrently with bounded concurrency and isolated failure handling',async()=>{
 const {CodebaseBridge}=await load();
 let active=0,maxActive=0,calls=0;
 const release:Array<()=>void>=[];
 const io={resource:async(_scope:any,path:string)=>{
  calls++;active++;maxActive=Math.max(maxActive,active);
  try{
   await new Promise<void>(resolve=>{release.push(resolve);if(release.length===6)while(release.length)release.shift()!();setTimeout(resolve,15);});
   if(path==='img-2.png')throw Error('media unavailable');
   return {url:`https://signed.invalid/${path}`,expiresAt:Date.now()+60000};
  }finally{active--;}
 }};
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{read:async()=>{throw Error('missing');}}},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{openLinkText:async()=>{},on:()=>({}),onLayoutReady:()=>{},getLeavesOfType:()=>[]}};
 const plugin={registerView:()=>{},registerInterval:()=>{},registerEvent:()=>{},addCommand:()=>{}};
 const bridge=new CodebaseBridge(app,plugin,io,()=>[{folderPath:'Linked',...scope,workspaceRoot:scope.root,projectTitle:scope.title}],'reply-media',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});await bridge.install();
 try{
  const refs=[...Array.from({length:8},(_,i)=>({source:`/worktree/img-${i}.png`,original:`![](img-${i}.png)`,label:`img-${i}`,image:true,offset:i*20})),{source:'/worktree/img-0.png',original:'![](img-0.png)',label:'dup',image:true,offset:999}];
  const request={id:'media-job',projectId:'project',threadId:'thread',threadEnvironmentId:'env',notePath:'Linked/Note.md'};
  let listCalls=0;
  await bridge.replyAll(refs,request,{api:async()=>{listCalls++;return {projects:[{id:'project',title:'Project',workspaceRoot:'/outside'}],threads:[{id:'thread',projectId:'project',worktreePath:'/worktree'}]};}});
  assert.equal(listCalls,1);assert.equal(calls,8,'Duplicate media links in one reply must prepare only once');
  assert.equal(maxActive,6,'Media preparation must run concurrently up to the concurrency bound of 6');
  const worktreeScope={...scope,root:'/worktree',threadId:'thread'};
  for(let i=0;i<8;i++){
   const item=bridge.files.get(virtualPath(worktreeScope,`img-${i}.png`));
   assert.ok(item);
   if(i===2)assert.equal(item.resource,undefined);
   else assert.equal(item.resource?.url,`https://signed.invalid/img-${i}.png`);
  }
 }finally{bridge.dispose();}
});
test('discoverWorkspaces queries multiple machines concurrently and tolerates a failing machine',async()=>{
 const {CodebaseBridge}=await load();
 let active=0,maxActive=0,failEnv2=true;
 const started:string[]=[],release:Array<()=>void>=[];
 const io={catalog:async(environmentId:string)=>{
  started.push(environmentId);active++;maxActive=Math.max(maxActive,active);
  try{
   await new Promise<void>(resolve=>{release.push(resolve);if(release.length===4)while(release.length)release.shift()!();setTimeout(resolve,30);});
   if(failEnv2&&environmentId==='env-2')throw Error('machine offline');
   return [{environmentId,projectId:`proj-${environmentId}`,title:`Proj ${environmentId}`,root:`/${environmentId}/repo`}];
  }finally{active--;}
 }};
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{}};
 const bridge=new CodebaseBridge(app,{},io,()=>[],'discover',{environments:()=>['env-1','env-2','env-3','env-4'],load:()=>undefined,save:async()=>{}});
 try{
  const complete=await bridge.discoverWorkspaces();
  assert.equal(complete,false);
  assert.equal(maxActive,4,'All 4 environments must be discovered concurrently');
  assert.deepEqual(started.sort(),['env-1','env-2','env-3','env-4']);
  for(const id of ['env-1','env-3','env-4']){
   const route=bridge.pathRoute(`/${id}/repo/a.ts`,'Note.md',true);
   const match=route.items.find((item:any)=>item.scope.environmentId===id);
   assert.equal(route.owned,true);assert.equal(match?.scope.projectId,`proj-${id}`);assert.equal(match?.path,'a.ts');
  }
  assert.equal(bridge.workspaceScopes.get('environment:env-2')?.error,true);
  assert.equal(bridge.pathRoute('/env-2/repo/a.ts','Note.md',true).items.find((item:any)=>item.scope.environmentId==='env-2')?.scope.filesystem,true);
  failEnv2=false;bridge.workspaceScopes.clear();active=0;maxActive=0;started.length=0;
  assert.equal(await bridge.discoverWorkspaces(),true);
  assert.equal(maxActive,4);
  assert.equal(bridge.pathRoute('/env-2/repo/a.ts','Note.md',true).items.find((item:any)=>item.scope.environmentId==='env-2')?.scope.projectId,'proj-env-2');
 }finally{bridge.dispose();}
});
test('renderMedia hydrates multiple images concurrently while preserving DOM staleness guards and error isolation',async()=>{
 const {CodebaseBridge}=await load();
 let active=0,maxActive=0;
 const release:Array<()=>void>=[];
 let mutateRecycled:(()=>void)|undefined;
 const io={resource:async(_scope:any,path:string)=>{
  active++;maxActive=Math.max(maxActive,active);
  try{
   await new Promise<void>(resolve=>{
    release.push(resolve);
    if(release.length===6){mutateRecycled?.();while(release.length)release.shift()!();}
    setTimeout(resolve,30);
   });
   if(path==='img-1.png')throw Error('broken image');
   return {url:`https://signed.invalid/${path}`,expiresAt:Date.now()+60000};
  }finally{active--;}
 }};
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian',adapter:{getResourcePath:()=>''}},metadataCache:{getFirstLinkpathDest:()=>null},workspace:{}};
 const bridge=new CodebaseBridge(app,{},io,()=>[{folderPath:'Linked',...scope,workspaceRoot:scope.root,projectTitle:scope.title}],'render-media',{environments:()=>['env'],load:()=>undefined,save:async()=>{}});
 try{
  const images=Array.from({length:6},(_,i)=>{
   const attrs:Record<string,string>={src:`file:///outside/img-${i}.png`};
   return {attrs,getAttribute:(k:string)=>attrs[k]??null,setAttribute:(k:string,v:string)=>{attrs[k]=v;},removeAttribute:(k:string)=>{delete attrs[k];},closest:()=>null};
  });
  mutateRecycled=()=>{images[2].attrs.src='https://ordinary.invalid/recycled.png';};
  await bridge.renderMedia({querySelectorAll:(selector:string)=>selector==='img'?images:[]},'Linked/Note.md');
  assert.equal(maxActive,6,'Images must prepare concurrently up to concurrency bound');
  assert.equal(images[0].attrs.src,'https://signed.invalid/img-0.png');
  assert.equal(images[1].attrs.src,'file:///outside/img-1.png','A failing image retains its source without blocking others');
  assert.equal(images[2].attrs.src,'https://ordinary.invalid/recycled.png','A recycled DOM node must not be overwritten');
  for(const i of [3,4,5])assert.equal(images[i].attrs.src,`https://signed.invalid/img-${i}.png`);
 }finally{bridge.dispose();}
});
test('searchUncached searches scopes concurrently with deterministic order, error tolerance, and preferred early exit',async()=>{
 const {CodebaseBridge}=await load();
 const scopes=[
  {environmentId:'env-1',projectId:'p1',root:'/r1',title:'P1'},
  {environmentId:'env-2',projectId:'p2',root:'/r2',title:'P2'},
  {environmentId:'env-3',projectId:'p3',root:'/r3',title:'P3'},
 ];
 const links=scopes.map((s,i)=>({folderPath:`Folder-${i}`,environmentId:s.environmentId,projectId:s.projectId,workspaceRoot:s.root,projectTitle:s.title}));
 let active=0,maxActive=0;const searched:string[]=[];
 const release:Array<()=>void>=[];
 const io={search:async(s:any)=>{
  searched.push(s.projectId);active++;maxActive=Math.max(maxActive,active);
  try{
   if(s.projectId==='p1'){await new Promise<void>(resolve=>{release.push(resolve);setTimeout(resolve,25);});return [{path:'from-p1/target.md',kind:'file'}];}
   if(s.projectId==='p2'){await new Promise<void>(resolve=>setTimeout(resolve,5));throw Error('offline');}
   await new Promise<void>(resolve=>setTimeout(resolve,1));
   return [{path:'from-p3/target.md',kind:'file'}];
  }finally{active--;}
 }};
 const app:any={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},vault:{configDir:'.obsidian'},workspace:{}};
 const bridge=new CodebaseBridge(app,{},io,()=>links,'search-concurrent',{environments:()=>['env-1','env-2','env-3'],load:()=>undefined,save:async()=>{}});
 try{
  await bridge.search('target.md','Unlinked/Note.md');
  assert.equal(maxActive,3,'Unlinked search must query scopes concurrently');
  assert.deepEqual([...bridge.files.keys()],[virtualPath(scopes[0],'from-p1/target.md'),virtualPath(scopes[2],'from-p3/target.md')],'Results must register in deterministic scope order even when later scopes resolve faster');
  // Preferred linked folder must exit early without querying unrelated scopes.
  searched.length=0;bridge.files.clear();bridge.searchAt.clear();
  await bridge.search('target.md','Folder-0/Note.md');
  assert.deepEqual(searched,['p1']);
  assert.deepEqual([...bridge.files.keys()],[virtualPath(scopes[0],'from-p1/target.md')]);
 }finally{bridge.dispose();}
});
