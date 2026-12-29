import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {indexedDB} from 'fake-indexeddb';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {cachedThreadCatalog,environmentApi} from '../src/connection/direct';
import {FULL_THREAD_LIST,RECENT_THREAD_LIST} from '../src/connection/thread-list';

const realRequire=createRequire(import.meta.url);
const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
async function waitFor(check:()=>boolean,timeoutMs=2000){
  const deadline=Date.now()+timeoutMs;
  while(!check()){
    if(Date.now()>=deadline)break;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}

const modalBundle=build({stdin:{contents:"export * from './src/conversations/existing-thread-modal';",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'cjs',write:false});

async function loadModalModule(obsidian:object){
  const module={exports:{} as any};
  runInNewContext((await modalBundle).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?obsidian:realRequire(id),setTimeout,clearTimeout,Event});
  return module.exports;
}

test('ExistingThreadModal skips fuzzy scoring on empty query, searches all items on non-empty query, and preserves selection across live updates',async()=>{
  const selections:Array<[number,boolean]>=[],notices:string[]=[];
  let observe!:()=>void,refreshes=0,superSuggestCalls=0,itemTextCalls=0;
  const selectedRow={dataset:{t3ExistingThread:'t-2'}},renderedRows=[{dataset:{t3ExistingThread:'t-3'}},{dataset:{t3ExistingThread:'t-4'}},selectedRow,{dataset:{t3ExistingThread:'t-1'}}];
  const statusEl={hidden:false,text:'',setText(value:string){this.text=value;}};
  const win={MutationObserver:class{constructor(callback:()=>void){observe=callback;}observe(){}disconnect(){}}};
  const modalEl={ownerDocument:{defaultView:win},createDiv:()=>statusEl,querySelector:(sel:string)=>sel.includes('is-selected')?selectedRow:null,querySelectorAll:()=>renderedRows};
  class FuzzySuggestModal {
    modalEl=modalEl;
    inputEl={value:'',dispatchEvent(){refreshes++;}};
    chooser={setSelectedItem:(index:number,scroll:boolean)=>selections.push([index,scroll])};
    emptyStateText='';placeholder='';limit=100;
    setPlaceholder(value:string){this.placeholder=value;}
    onOpen(){}onClose(){}close(){this.onClose();}
    getSuggestions(query:string){
      superSuggestCalls++;
      const q=query.toLowerCase();
      return (this as any).getItems().filter((item:any)=>(this as any).getItemText(item).toLowerCase().includes(q)).map((item:any)=>({item,match:{score:0,matches:[]}}));
    }
    renderSuggestion(_match:any,_el:any){}
  }
  const mod=await loadModalModule({FuzzySuggestModal,Notice:class{constructor(text:string){notices.push(text);}}});
  const threads=Array.from({length:500},(_,i)=>({id:`t-${i}`,projectId:'p',title:`Thread ${i}`,updatedAt:`2026-12-${String(28-Math.floor(i/24)).padStart(2,'0')}T00:00:00Z`,status:'Idle' as const}));
  let backs=0,closed=0;
  const modal=new mod.ExistingThreadModal({},threads,async()=>{},{emptyText:'No threads',loading:false,loadingOlder:true,back:()=>{backs++;},onClose:()=>{closed++;}});
  const origGetItemText=modal.getItemText.bind(modal);
  modal.getItemText=(thread:any)=>{itemTextCalls++;return origGetItemText(thread);};
  modal.onOpen();
  assert.equal(statusEl.hidden,false);
  assert.match(statusEl.text,/loading older threads/i);

  // Empty query returns only the first `limit` items without running super.getSuggestions or formatting all 500 labels.
  const emptyMatches=modal.getSuggestions('');
  assert.equal(emptyMatches.length,100);
  assert.equal(emptyMatches[0].item.id,'t-0');
  assert.equal(superSuggestCalls,0);
  assert.equal(itemTextCalls,0);

  // Non-empty query searches all 500 items, including the oldest thread.
  const oldMatches=modal.getSuggestions('Thread 499');
  assert.equal(oldMatches.length,1);
  assert.equal(oldMatches[0].item.id,'t-499');
  assert.equal(superSuggestCalls,1);

  // Live update preserves typed query and restores selected row; unchanged update skips input dispatch.
  modal.inputEl.value='Thread';
  const beforeRefreshes=refreshes;
  modal.setThreads(threads,{loading:false,loadingOlder:true});
  assert.equal(refreshes,beforeRefreshes,'unchanged list must not force a redundant redraw');
  modal.setThreads([{...threads[0],id:'t-3',title:'Thread 3'},...threads],{loading:false,loadingOlder:false});
  assert.equal(refreshes,beforeRefreshes+1);
  assert.equal(modal.inputEl.value,'Thread');
  assert.equal(statusEl.hidden,true);
  observe();
  assert.deepEqual(selections,[[2,false]]);

  // renderSuggestion stamps data-t3-existing-thread for selection tracking.
  const rowEl={dataset:{} as Record<string,string>};
  modal.renderSuggestion({item:threads[0],match:{score:0,matches:[]}},rowEl);
  assert.equal(rowEl.dataset.t3ExistingThread,'t-0');

  // dismiss() closes without calling back(), and onClose fires once.
  modal.dismiss();
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(closed,1);
  assert.equal(backs,0);
  assert.deepEqual(notices,[]);
});

test('cachedThreadCatalog isolates credentials, environments, origins, and expired sessions',async()=>{
  const url='https://peek.example',otherUrl='https://other-peek.example';
  const session={url,environmentId:'env',token:'tok-1',expiresAt:Date.now()+600_000};
  const connection={transport:'direct' as const,host:'direct',url,environmentId:'env'};
  const fetcher=async(target:RequestInfo|URL)=>{
    const path=new URL(String(target)).pathname;
    if(path.endsWith('/environment'))return new Response(JSON.stringify({environmentId:'env',label:'Peek',orchestrationProtocolVersion:2,capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}));
    return new Response(JSON.stringify({projects:[{id:'p',title:'P',workspaceRoot:'/p'}],threads:[{id:'t1',projectId:'p',title:'Recent',updatedAt:'2026-12-28T00:00:00Z',lineage:{relationshipToParent:'subagent',sideChat:false}}],olderSettled:{counts:[]}}));
  };
  const api=await environmentApi(connection,session,fetcher);
  await api(RECENT_THREAD_LIST);
  const hit=cachedThreadCatalog(connection,session,'p',fetcher);
  assert.ok(hit);
  assert.equal(hit.partial,true);
  assert.equal(hit.threads.length,1);
  assert.equal(hit.threads[0].id,'t1');
  assert.deepEqual(hit.threads[0].lineage,{relationshipToParent:'subagent',sideChat:false});
  assert.equal(cachedThreadCatalog(connection,{...session,token:'tok-2'},'p',fetcher),undefined);
  assert.equal(cachedThreadCatalog(connection,{...session,expiresAt:Date.now()+1000},'p',fetcher),undefined);
  assert.equal(cachedThreadCatalog({...connection,environmentId:'other'},session,'p',fetcher),undefined);
  assert.equal(cachedThreadCatalog({...connection,url:otherUrl},session,'p',fetcher),undefined);
});

async function pluginHarness(customFetch:(path:string)=>Promise<Response>,options:{oneToOne?:boolean;noteThreads?:any[]}={}){
  const project={id:'proj',title:'Writing',workspaceRoot:'/writing',connectionId:'c',connectionName:'VPS'};
  let local:any={deviceId:randomUUID(),pairedSessions:{c:{url:'https://existing.example',environmentId:'env',token:'tok',expiresAt:Date.now()+600_000}}};
  const modals:any[]=[],notices:string[]=[],requests:string[]=[];
  class Element {
    children:Element[]=[];attrs:Record<string,string>={};text='';hidden=false;dataset:Record<string,string>={};
    ownerDocument:any={defaultView:{setTimeout,clearTimeout,MutationObserver:class{observe(){}disconnect(){}}}};
    addClass(){}removeClass(){}setText(value:string){this.text=value;}setAttribute(k:string,v:string){this.attrs[k]=v;}
    createDiv(o:any={}){const el=new Element();el.text=o.text??'';this.children.push(el);return el;}
    createSpan(o:any={}){return this.createDiv(o);}
    createEl(_t:string,o:any={}){return this.createDiv(o);}
    querySelector(){return null;}querySelectorAll(){return [];}empty(){this.children=[];}
    addEventListener(){}
  }
  class Modal {
    contentEl=new Element();titleEl=new Element();modalEl=new Element();
    inputEl={value:'',dispatchEvent(){}};
    emptyStateText='';closed=false;limit=100;
    constructor(public app:any){}
    open(){modals.push(this);(this as any).onOpen?.();}
    close(){this.closed=true;(this as any).onClose?.();}
    onOpen(){}onClose(){}setPlaceholder(){}
  }
  class Base{}
  class Plugin {
    manifest={id:'t-three-code'};
    app={
      loadLocalStorage:()=>local,
      saveLocalStorage:(_:string,v:any)=>{local=v;},
      workspace:{getActiveViewOfType:()=>undefined,getLeavesOfType:()=>[],onLayoutReady:()=>{},on:()=>{}},
      vault:{getName:()=>'Synthetic',read:async()=>'',getAbstractFileByPath:()=>null,getFileByPath:(path:string)=>({path})},
    };
    async loadData(){
      return {
        paired:[{id:'c',name:'VPS',url:'https://existing.example',environmentId:'env'}],
        directProjects:[project],
        threadNoteMode:options.oneToOne?'one-to-one':'free',
        noteThreads:options.noteThreads??[],
      };
    }
    async saveData(){}
    addSettingTab(){}registerEvent(){}addCommand(){}register(){}registerView(){}registerEditorExtension(){}
  }
  const api={setIcon:()=>{},Plugin,Menu:Base,Platform:{isMobile:true},TFolder:Base,TFile:Base,Modal,FuzzySuggestModal:Modal,ItemView:Base,PluginSettingTab:Base,Setting:Base,Notice:class{constructor(text:string){notices.push(text);}hide(){}}};
  const module={exports:{} as any};
  runInNewContext(await readFile('dist/main.js','utf8'),{
    module,exports:module.exports,window:{},require:(name:string)=>name==='obsidian'?api:realRequire(name),indexedDB,
    document:{createElement:()=>({})},Uint8Array,ArrayBuffer,
    fetch:async(target:string)=>{const u=new URL(target),path=u.pathname+u.search;requests.push(path);return customFetch(path);},
    Headers,Response,AbortController,DOMException,URLSearchParams,URL,TextEncoder,TextDecoder,Event,structuredClone,crypto:webcrypto,setTimeout,clearTimeout,console,
  },{timeout:10_000});
  const plugin=new module.exports.default();
  await plugin.onload();
  return {plugin,project,modals,notices,requests,dispose:()=>plugin.onunload()};
}

const envResponse=()=>new Response(JSON.stringify({environmentId:'env',label:'VPS',orchestrationProtocolVersion:2,capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}));
const sessionResponse=()=>new Response(JSON.stringify({authenticated:true,permissions:['orchestration:read','orchestration:operate','filesystem:read','filesystem:write']}));

test('chooseExisting opens immediately on cold cache, loads RECENT_THREAD_LIST first, and streams older threads in background',async()=>{
  const recentGate=deferred<Response>(),fullGate=deferred<Response>();
  const recentRows=[{id:'recent-1',projectId:'proj',title:'Recent work',updatedAt:'2026-12-28T10:00:00Z',activeRunId:'run-1',status:'running'}];
  const fullRows=[...recentRows,{id:'older-1',projectId:'proj',title:'Older settled',updatedAt:'2026-12-01T10:00:00Z',activeRunId:null,status:'completed'}];
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST)return recentGate.promise;
    if(path===FULL_THREAD_LIST)return fullGate.promise;
    throw Error('Unexpected path: '+path);
  });
  try{
    const ctx=h.plugin.destinationContext({path:'Notes/A.md'});
    const chosen:any[]=[];
    const opening=ctx.chooseExisting('c:proj',async(dest:any)=>{chosen.push(dest);},()=>{});
    await drain();

    // Modal is ALREADY open before RECENT_THREAD_LIST returns!
    assert.equal(h.modals.length,1);
    const modal=h.modals[0];
    assert.equal(modal.emptyStateText,'Loading existing threads…');
    assert.equal(modal.getItems().length,0);
    modal.inputEl.value='Older';

    // RECENT_THREAD_LIST returns -> modal populates and chooseExisting resolves BEFORE FULL_THREAD_LIST!
    recentGate.resolve(new Response(JSON.stringify({projects:[h.project],threads:recentRows,olderSettled:{counts:[{projectId:'proj',count:1}]}})));
    await opening;
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>[t.id,t.status]),[['recent-1','Active']]);
    assert.equal(modal.inputEl.value,'Older');
    assert.ok(h.requests.includes(RECENT_THREAD_LIST));

    // Background FULL_THREAD_LIST resolves -> older thread appears in the open modal!
    await waitFor(()=>h.requests.includes(FULL_THREAD_LIST));
    assert.ok(h.requests.includes(FULL_THREAD_LIST),'older threads load in the background');
    fullGate.resolve(new Response(JSON.stringify({projects:[h.project],threads:fullRows})));
    await waitFor(()=>modal.getItems().length===2);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t.id),['recent-1','older-1']);
    assert.equal(modal.inputEl.value,'Older');
    modal.close();

    // Reopening immediately after full catalog hit requires ZERO network requests!
    h.requests.length=0;
    await ctx.chooseExisting('c:proj',async(dest:any)=>{chosen.push(dest);},()=>{});
    assert.equal(h.requests.length,0,'fresh full catalog needs zero network requests');
    assert.deepEqual(Array.from(h.modals.at(-1).getItems(),(t:any)=>t.id),['recent-1','older-1']);
    h.modals.at(-1).close();
  }finally{h.dispose();}
});

test('chooseExisting opens instantly from recent cache, keeps recent threads if older fetch fails, and filters 1:1 mode live',async()=>{
  const fullGate=deferred<Response>();
  const recentRows=[
    {id:'taken',projectId:'proj',title:'Taken by B',updatedAt:'2026-12-28T11:00:00Z'},
    {id:'free-recent',projectId:'proj',title:'Free recent',updatedAt:'2026-12-28T10:00:00Z'},
  ];
  const fullRows=[
    ...recentRows,
    {id:'free-older',projectId:'proj',title:'Free older',updatedAt:'2026-12-01T10:00:00Z'},
  ];
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST)return new Response(JSON.stringify({projects:[h.project],threads:recentRows,olderSettled:{counts:[{projectId:'proj',count:1}]}}));
    if(path===FULL_THREAD_LIST)return fullGate.promise;
    throw Error('Unexpected path: '+path);
  },{oneToOne:true,noteThreads:[{notePath:'Notes/B.md',threadId:'taken',projectId:'proj',workspaceRoot:'/writing',connectionId:'c',environmentId:'env',selectedAt:'2026-12-20T00:00:00Z'}]});
  try{
    // Warm up cache with RECENT_THREAD_LIST (simulating startup project discovery)
    const access=await h.plugin.inlineThreadAccess('env');
    await access.api(RECENT_THREAD_LIST);
    h.requests.length=0;

    // Even if verifiedConnections cache expired, chooseExisting opens synchronously from ThreadCatalogCache!
    h.plugin.verifiedConnections.entries.clear();
    const ctx=h.plugin.destinationContext({path:'Notes/A.md'});
    await ctx.chooseExisting('c:proj',async()=>{},()=>{});
    const modal=h.modals.at(-1);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t.id),['free-recent'],'1:1 mode excludes thread linked to Notes/B.md immediately');
    assert.match(modal.emptyStateText,/Loading older threads/);

    // Older fetch arrives and updates modal with 1:1 filter applied
    await waitFor(()=>h.requests.includes(FULL_THREAD_LIST));
    fullGate.resolve(new Response(JSON.stringify({projects:[h.project],threads:fullRows})));
    await waitFor(()=>modal.getItems().length===2);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t.id),['free-recent','free-older']);
    modal.close();
  }finally{h.dispose();}
});

test('chooseExisting handles close during cold load, parent abort, cold error, and background older-thread failure cleanly',async()=>{
  let mode:'hang'|'fail-recent'|'fail-full'='hang';
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST){
      if(mode==='fail-recent')return new Response('err',{status:500});
      if(mode==='hang')return new Promise<Response>(()=>{});
      return new Response(JSON.stringify({projects:[h.project],threads:[{id:'r1',projectId:'proj',title:'Recent',updatedAt:'2026-12-28T00:00:00Z'}],olderSettled:{counts:[{projectId:'proj',count:1}]}}));
    }
    if(path===FULL_THREAD_LIST)return new Response('err',{status:500});
    throw Error('Unexpected path: '+path);
  });
  try{
    const ctx=h.plugin.destinationContext({path:'Notes/A.md'});
    // 1. User closes loading modal during cold load -> resolves cleanly without throwing.
    let backs=0;
    const p1=ctx.chooseExisting('c:proj',async()=>{},()=>{backs++;});
    await drain();
    const m1=h.modals.at(-1);assert.equal(m1.closed,false);
    m1.close();
    await p1;
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(backs,1);

    // 2. Parent signal aborts -> dismisses modal without calling back().
    backs=0;
    const controller=new AbortController();
    const p2=ctx.chooseExisting('c:proj',async()=>{},()=>{backs++;},controller.signal);
    await drain();
    const m2=h.modals.at(-1);assert.equal(m2.closed,false);
    controller.abort(Error('Composer closed'));
    await p2;
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(m2.closed,true);
    assert.equal(backs,0);

    // 3. Cold load fails -> dismisses empty loading modal and rejects with error.
    mode='fail-recent';
    await assert.rejects(ctx.chooseExisting('c:proj',async()=>{},()=>{backs++;}),/HTTP 500/);
    assert.equal(h.modals.at(-1).closed,true);

    // 4. Background older-thread failure keeps recent threads open and reports status.
    mode='fail-full';
    await ctx.chooseExisting('c:proj',async()=>{},()=>{});
    const m4=h.modals.at(-1);
    assert.deepEqual(Array.from(m4.getItems(),(t:any)=>t.id),['r1']);
    await waitFor(()=>m4.emptyStateText.includes('No existing threads')||m4.modalEl.children.some((c:any)=>c.text.includes('could not be loaded')));
    assert.equal(m4.closed,false);
    assert.deepEqual(Array.from(m4.getItems(),(t:any)=>t.id),['r1']);
    m4.close();
  }finally{h.dispose();}
});

test('sidebar chooseProjectThread opens from cache, excludes subagents and side chats, and receives older threads',async()=>{
  const fullGate=deferred<Response>();
  const recentRows=[
    {id:'main-1',projectId:'proj',title:'Main thread',updatedAt:'2026-12-28T11:00:00Z'},
    {id:'sub-1',projectId:'proj',title:'Subagent',updatedAt:'2026-12-28T10:30:00Z',lineage:{relationshipToParent:'subagent'}},
    {id:'side-1',projectId:'proj',title:'Side chat',updatedAt:'2026-12-28T10:00:00Z',lineage:{sideChat:true}},
  ];
  const fullRows=[...recentRows,{id:'main-old',projectId:'proj',title:'Older main',updatedAt:'2026-12-01T10:00:00Z'}];
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST)return new Response(JSON.stringify({projects:[h.project],threads:recentRows,olderSettled:{counts:[{projectId:'proj',count:1}]}}));
    if(path===FULL_THREAD_LIST)return fullGate.promise;
    throw Error('Unexpected path: '+path);
  });
  try{
    const access=await h.plugin.inlineThreadAccess('env');
    await access.api(RECENT_THREAD_LIST);
    const sidebarProject=h.plugin.sidebarProjects()[0];
    await h.plugin.sidebarThreads.chooseProjectThread(sidebarProject);
    const modal=h.modals.at(-1);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t?.id),[undefined,'main-1']);
    fullGate.resolve(new Response(JSON.stringify({projects:[h.project],threads:fullRows})));
    await waitFor(()=>modal.getItems().length===3);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t?.id),[undefined,'main-1','main-old']);
    modal.close();
  }finally{h.dispose();}
});

test('concurrent noProjectTarget calls deduplicate readNoProjectProject',async()=>{
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    throw Error('Unexpected path: '+path);
  });
  try{
    let reads=0;
    const gate=deferred<any>();
    h.plugin.readNoProjectProject=()=>{reads++;return gate.promise;};
    const a=h.plugin.noProjectTarget(),b=h.plugin.noProjectTarget();
    gate.resolve({id:'scratch',title:'No project',workspaceRoot:'/scratch'});
    const [ra,rb]=await Promise.all([a,b]);
    assert.equal(reads,1);
    assert.equal(ra.project.id,'scratch');
    assert.equal(rb.project.id,'scratch');
  }finally{h.dispose();}
});

test('warmExisting and sidebar chooseThread pre-warm RECENT_THREAD_LIST and deduplicate with picker open',async()=>{
  const recentGate=deferred<Response>();
  let recentCalls=0;
  const h=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST){recentCalls++;return recentGate.promise;}
    if(path===FULL_THREAD_LIST)return new Response(JSON.stringify({projects:[h.project],threads:[{id:'r1',projectId:'proj',title:'Recent',updatedAt:'2026-12-28T11:00:00Z'}]}));
    throw Error('Unexpected path: '+path);
  });
  try{
    const ctx=h.plugin.destinationContext({path:'Notes/A.md'});
    ctx.warmExisting('c:proj');
    await waitFor(()=>recentCalls===1);
    const choosing=ctx.chooseExisting('c:proj',async()=>{},()=>{});
    await drain();
    assert.equal(recentCalls,1,'chooseExisting joins the in-flight warmExisting RECENT_THREAD_LIST fetch');
    recentGate.resolve(new Response(JSON.stringify({projects:[h.project],threads:[{id:'r1',projectId:'proj',title:'Recent',updatedAt:'2026-12-28T11:00:00Z'}]})));
    await choosing;
    const modal=h.modals.at(-1);
    assert.deepEqual(Array.from(modal.getItems(),(t:any)=>t.id),['r1']);
    modal.close();
    // Second warmExisting is a no-op once cache is populated
    ctx.warmExisting('c:proj');
    await drain();
    assert.equal(recentCalls,1);
  }finally{h.dispose();}

  // Sidebar chooseThread warms recent catalog while project chooser is open
  let sidebarRecent=0;
  const h2=await pluginHarness(async path=>{
    if(path.endsWith('/environment'))return envResponse();
    if(path==='/api/auth/session')return sessionResponse();
    if(path===RECENT_THREAD_LIST){sidebarRecent++;return new Response(JSON.stringify({projects:[h2.project],threads:[{id:'s1',projectId:'proj',title:'Sidebar thread',updatedAt:'2026-12-28T11:00:00Z'}]}));}
    throw Error('Unexpected path: '+path);
  });
  try{
    h2.plugin.sidebarThreads.chooseThread();
    await waitFor(()=>Boolean(h2.plugin.peekCachedProjectThreads(h2.project)));
    const projectModal=h2.modals.at(-1);
    projectModal.close();
    const cached=h2.plugin.peekCachedProjectThreads(h2.project);
    assert.equal(sidebarRecent,1);
    assert.deepEqual(Array.from(cached?.threads??[],(t:any)=>t.id),['s1']);
  }finally{h2.dispose();}
});
