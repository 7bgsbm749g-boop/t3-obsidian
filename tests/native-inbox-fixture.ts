import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installElementHelpers} from './dom-factories';

const compiled=build({entryPoints:['src/notes/note-inbox-view.ts','src/projects/folder-indicator.ts'],bundle:true,platform:'browser',format:'cjs',outdir:'fixture',write:false});

export async function nativeInboxFixture(saved?:unknown,options?:{existingLeaf?:boolean;dragManager?:boolean}){
  const {document,window}=parseHTML('<html><body><div class="workspace-tab-header-container"><div class="workspace-tab-header is-active" data-type="file-explorer"></div><div class="workspace-tab-header" data-type="t3-codebase"></div></div><div data-type="file-explorer" class="workspace-leaf-content"><div class="nav-header"><div class="nav-buttons-container"><button>Native button</button></div></div><div class="nav-files-container"><div class="nav-folder mod-root"><div class="nav-file"><div class="nav-file-title" data-path="Docs/Unbound.md"><div class="nav-file-title-content">Unbound</div></div></div></div></div></div></body></html>');
  installElementHelpers(window);
  const captured=new WeakMap<object,Map<string,Set<any>>>(),proto=window.EventTarget.prototype as any,addListener=proto.addEventListener,removeListener=proto.removeEventListener,dispatch=proto.dispatchEvent;
  proto.addEventListener=function(type:string,fn:any,options?:any){const cap=options===true||!!options?.capture;if(!cap)return addListener.call(this,type,fn,options);let map=captured.get(this);if(!map)captured.set(this,map=new Map());let set=map.get(type);if(!set)map.set(type,set=new Set());set.add(fn);};
  proto.removeEventListener=function(type:string,fn:any,options?:any){const cap=options===true||!!options?.capture;if(!cap)return removeListener.call(this,type,fn,options);captured.get(this)?.get(type)?.delete(fn);};
  proto.dispatchEvent=function(event:any){
    const chain:any[]=[];for(let node:any=this;node;node=node._getParent?.())chain.push(node);
    event.target=this;
    for(let i=chain.length-1;i>=0&&!event.cancelBubble;i--){
      const node=chain[i],set=captured.get(node)?.get(event.type);if(!set)continue;
      event.currentTarget=node;event.eventPhase=i===0?2:1;
      for(const fn of [...set]){if(typeof fn==='function')fn.call(node,event);else fn.handleEvent(event);if(event._stopImmediatePropagationFlag)break;}
    }
    delete event.currentTarget;
    if(event.cancelBubble)return !event.defaultPrevented;
    return dispatch.call(this,event);
  };
  class TFile {
    basename:string;
    extension:string;
    constructor(public path:string){
      const name=path.split('/').at(-1)??path;
      const dot=name.lastIndexOf('.');
      this.basename=dot<0?name:name.slice(0,dot);
      this.extension=dot<0?'':name.slice(dot+1);
    }
  }
  class ItemView {
    app:any;
    leaf:any;
    containerEl:HTMLElement;
    contentEl:HTMLElement;
    constructor(leaf:any){
      this.leaf=leaf;
      this.app=leaf.app;
      this.containerEl=leaf.containerEl;
      this.contentEl=leaf.contentEl;
    }
  }
  const icons=new Map<string,string>();
  const views=new Map<string,(leaf:any)=>any>();
  const commands:any[]=[];
  const opened:Array<{path:string;mode:any}>=[];
  const menus:Array<{items:any[];shownAt:any}>=[];
  const changes:any[]=[];
  const notices:string[]=[];
  const renamed:TFile[]=[];
  const deleted:TFile[]=[];
  const copied:Array<{from:string;to:string}>=[];
  const dragRegistrations:Array<{el:HTMLElement;fn:(event:any)=>unknown}>=[];
  const draggedFiles:Array<{path:string;file:TFile}>=[];
  const draggedFileGroups:Array<{paths:string[];files:TFile[]}>=[];
  const onDragCalls:Array<{draggable:unknown}>=[];
  const workspaceEvents=new Map<string,Set<Function>>();
  let layoutReadyCallbacks:Array<()=>void>=[];
  let activeFile:TFile|null=null;
  let revealed=0,leftLeafCreates=0;

  class Menu {
    items:any[]=[];
    shownAt:any=null;
    addSeparator(){this.items.push({separator:true});return this;}
    addItem(fn:(item:any)=>void){
      const item:any={disabled:false,warning:false};
      item.setTitle=(title:string)=>{item.title=title;return item;};
      item.setIcon=(icon:string)=>{item.icon=icon;return item;};
      item.setDisabled=(disabled:boolean)=>{item.disabled=disabled;return item;};
      item.setWarning=(warning:boolean)=>{item.warning=warning;return item;};
      item.onClick=(fn:Function)=>{item.click=fn;return item;};
      fn(item);
      this.items.push(item);
      return this;
    }
    showAtMouseEvent(event:any){this.shownAt=event;menus.push({items:this.items,shownAt:event});return this;}
    showAtPosition(position:any){this.shownAt=position;menus.push({items:this.items,shownAt:position});return this;}
  }

  const tabs=document.querySelector<HTMLElement>('.workspace-tab-header-container')!;
  const fileTab=tabs.querySelector<HTMLElement>('[data-type="file-explorer"]')!;
  const codebaseTab=tabs.querySelector<HTMLElement>('[data-type="t3-codebase"]')!;
  const fileExplorerRoot=document.querySelector<HTMLElement>('.workspace-leaf-content[data-type="file-explorer"]')!;

  const filesByPath=new Map<string,TFile>();
  for(const name of ['Pinned','Working','Regular','Snoozed','Settled','Unbound']){
    const file=new TFile(`Docs/${name}.md`);
    filesByPath.set(file.path,file);
  }

  const fileExplorerLeaf={view:{containerEl:fileExplorerRoot,getViewType:()=>'file-explorer'},tabHeaderEl:fileTab,getViewState:()=>({type:'file-explorer'})};
  const codebaseLeaf={view:{getViewType:()=>'t3-codebase'},tabHeaderEl:codebaseTab,getViewState:()=>({type:'t3-codebase'})};
  const allLeaves:any[]=[fileExplorerLeaf,codebaseLeaf];
  const leavesByType=new Map<string,any[]>([
    ['file-explorer',[fileExplorerLeaf]],
    ['t3-codebase',[codebaseLeaf]],
  ]);

  const makeLeaf=(existing=false)=>{
    const containerEl=document.createElement('div');
    containerEl.className='workspace-leaf-content';
    const contentEl=document.createElement('div');
    contentEl.className='view-content';
    containerEl.appendChild(contentEl);
    document.body.appendChild(containerEl);
    const tabHeaderEl=document.createElement('div');
    tabHeaderEl.className='workspace-tab-header';
    tabs.appendChild(tabHeaderEl);
    const leaf:any={
      app:null,
      containerEl,
      contentEl,
      tabHeaderEl,
      view:null,
      viewState:null,
      getViewState(){return this.viewState??{type:'empty'};},
      async setViewState(state:any){
        this.viewState=state;
        containerEl.setAttribute('data-type',state.type);
        tabHeaderEl.setAttribute('data-type',state.type);
        const factory=views.get(state.type);
        if(!factory)throw Error(`View ${state.type} not registered`);
        this.view=factory(this);
        const list=leavesByType.get(state.type)??[];
        if(!list.includes(this))list.push(this);
        leavesByType.set(state.type,list);
        await this.view.onOpen();
      },
      async openFile(file:TFile){
        opened.push({path:file.path,mode:this.openMode});
        activeFile=file;
      },
    };
    allLeaves.push(leaf);
    if(!existing)leftLeafCreates++;
    return leaf;
  };

  const dragManager=options?.dragManager===false?undefined:{
    handleDrag:(el:HTMLElement,fn:(event:any)=>unknown)=>{
      dragRegistrations.push({el,fn});
      el.addEventListener('dragstart',(event:any)=>{
        const draggable=fn(event);
        if(draggable)dragManager!.onDrag(event,draggable);
      });
    },
    dragFile:(event:any,file:TFile)=>{
      draggedFiles.push({path:file.path,file});
      event.dataTransfer?.setData?.('text/plain',`obsidian://open?file=${encodeURIComponent(file.path)}`);
      return {type:'file',file};
    },
    dragFiles:(event:any,files:TFile[])=>{
      const list=Array.from(files);
      draggedFileGroups.push({paths:list.map(file=>file.path),files:list});
      event.dataTransfer?.setData?.('text/plain',list.map(file=>`obsidian://open?file=${encodeURIComponent(file.path)}`).join('\n'));
      return {type:'files',files:list};
    },
    onDrag:(_event:any,draggable:unknown)=>{
      onDragCalls.push({draggable});
    },
  };

  const app:any={
    vault:{
      getAbstractFileByPath:(path:string)=>filesByPath.get(path)??null,
      copy:async(file:TFile,newPath:string)=>{
        const copy=new TFile(newPath);
        filesByPath.set(newPath,copy);
        copied.push({from:file.path,to:newPath});
        return copy;
      },
    },
    fileManager:{
      promptForFileRename:(file:TFile)=>{renamed.push(file);},
      promptForDeletion:async(file:TFile)=>{deleted.push(file);return true;},
    },
    ...(dragManager?{dragManager}:{}),
    workspace:{
      layoutReady:false,
      iterateAllLeaves:(fn:(leaf:any)=>void)=>{for(const leaf of allLeaves)fn(leaf);},
      getLeavesOfType:(type:string)=>leavesByType.get(type)??[],
      getLeftLeaf:()=>{const leaf=makeLeaf();leaf.app=app;return leaf;},
      getLeaf:(mode:any)=>({openMode:mode,async openFile(file:TFile){opened.push({path:file.path,mode});activeFile=file;}}),
      getActiveFile:()=>activeFile,
      revealLeaf:async()=>{revealed++;},
      on:(name:string,fn:Function)=>{
        let set=workspaceEvents.get(name);
        if(!set){set=new Set();workspaceEvents.set(name,set);}
        set.add(fn);
        return {name,fn};
      },
      offref:(ref:any)=>{workspaceEvents.get(ref.name)?.delete(ref.fn);},
      trigger:(name:string,...args:any[])=>{for(const fn of workspaceEvents.get(name)??[])fn(...args);},
      onLayoutReady:(fn:()=>void)=>{
        if(app.workspace.layoutReady)fn();
        else layoutReadyCallbacks.push(fn);
      },
    },
  };

  const plugin:any={
    registerView:(type:string,factory:(leaf:any)=>any)=>{
      views.set(type,factory);
      if(app.workspace.layoutReady){
        const pending=allLeaves
          .filter(leaf=>leaf.getViewState?.().type===type&&leaf.view?.getViewType?.()!==type)
          .map(leaf=>({leaf,state:leaf.getViewState()}));
        if(pending.length){
          for(const {leaf} of pending){
            leaf.view={getViewType:()=>'empty'};
            leaf.viewState={type:'empty'};
          }
          void Promise.resolve().then(async()=>{
            for(const {leaf,state} of pending)await leaf.setViewState(state);
          });
        }
      }
    },
    addCommand:(command:any)=>{commands.push(command);},
    registerEvent:(ref:any)=>ref,
  };

  const Keymap={
    isModEvent:(event?:any)=>{
      if(!event)return false;
      if(event.button===1)return 'tab';
      if(event.ctrlKey||event.metaKey)return event.altKey?'split':'tab';
      return false;
    },
  };

  const files=await compiled;
  const load=(name:string)=>{
    const module={exports:{} as any};
    runInNewContext(files.outputFiles.find(file=>file.path.endsWith(name+'.js'))!.text,{
      module,exports:module.exports,
      require:()=>({
        ItemView,Keymap,Menu,TFile,
        addIcon:(id:string,svg:string)=>icons.set(id,svg),
        setIcon:(element:any,icon:string)=>element.setAttribute('data-icon',icon),
        Notice:class {constructor(text:string){notices.push(text);}},
      }),
      console,setTimeout,clearTimeout,Date,document,window,
      MutationObserver:window.MutationObserver,
    });
    return module.exports;
  };

  const ui=load('note-inbox-view');
  const make=(path:string,section='regular',extra:any={})=>({path,ids:[path],activity:'a',updatedAt:1,section,pinned:section==='pinned',indicator:{active:0,input:0,total:1,complete:section==='regular'?1:0},...extra});
  let notes:any[]=[
    make('Docs/Pinned.md','pinned'),
    make('Docs/Working.md','working',{indicator:{active:1,input:0,total:1,complete:0}}),
    make('Docs/Regular.md'),
    make('Docs/Snoozed.md','snoozed',{until:Date.now()+60_000}),
    make('Docs/Settled.md','settled'),
  ];
  let state=ui.loadInboxViewState(saved);
  let attachedCalls=0;
  const host={
    notes:()=>notes,
    change:async(note:any,action:any)=>{changes.push({note,action});},
    state:()=>state,
    saveState:(next:any)=>{state=next;},
    attached:()=>{attachedCalls++;},
  };
  let controller=new ui.NoteInboxController(app,plugin,host);
  controller.install();

  if(options?.existingLeaf){
    const leaf=makeLeaf(true);
    leaf.app=app;
    await leaf.setViewState({type:ui.NOTE_INBOX_VIEW,active:false});
  }
  app.workspace.layoutReady=true;
  for(const fn of layoutReadyCallbacks)fn();
  layoutReadyCallbacks=[];
  await Promise.resolve();
  await Promise.resolve();

  const reloadPlugin=async()=>{
    controller.dispose();
    const existing=[...(leavesByType.get(ui.NOTE_INBOX_VIEW)??[])];
    for(const item of existing){
      await item.view?.onClose?.();
      item.view={getViewType:()=>'empty'};
      item.viewState={type:ui.NOTE_INBOX_VIEW,active:false};
    }
    leavesByType.set(ui.NOTE_INBOX_VIEW,[]);
    views.delete(ui.NOTE_INBOX_VIEW);
    controller=new ui.NoteInboxController(app,plugin,host);
    controller.install();
    await new Promise(resolve=>setTimeout(resolve,0));
    return controller;
  };

  const leaf=()=>app.workspace.getLeavesOfType(ui.NOTE_INBOX_VIEW)[0];
  const view=()=>leaf()?.view as {contentEl:HTMLElement;containerEl:HTMLElement;getViewType():string;getDisplayText():string;getIcon():string;onClose():Promise<void>};
  const visiblePaths=()=>Array.from(view().contentEl.querySelectorAll<HTMLElement>('.nav-file-title[data-path]')).map(el=>el.getAttribute('data-path'));
  const indicators=(getNotes:()=>Map<string,any>,changed?:()=>void)=>load('folder-indicator').installFolderIndicators(()=>[document.body],()=>[],getNotes,()=>undefined,changed);

  return {
    get controller(){return controller;},
    host,ui,app,document,window,tabs,fileTab,codebaseTab,fileExplorerRoot,
    icons,views,commands,opened,menus,changes,notices,filesByPath,
    renamed,deleted,copied,dragRegistrations,draggedFiles,draggedFileGroups,onDragCalls,
    leaf,view,visiblePaths,indicators,reloadPlugin,
    revealed:()=>revealed,
    leftLeafCreates:()=>leftLeafCreates,
    attachedCalls:()=>attachedCalls,
    state:()=>state,
    setNotes:(value:any[])=>{notes=value;},
    setActiveFile:(path:string|null)=>{activeFile=path?filesByPath.get(path)??null:null;},
  };
}
