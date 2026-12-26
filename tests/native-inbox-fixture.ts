import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installElementHelpers} from './dom-factories';
const compiled=build({entryPoints:['src/notes/note-inbox-view.ts','src/notes/native-inbox-tree.ts','src/projects/folder-indicator.ts'],bundle:true,platform:'browser',format:'cjs',outdir:'fixture',write:false});
export async function nativeInboxFixture(saved?:unknown,options?:{observeInbox?:boolean}){
 const {document,window}=parseHTML('<html><body><div class="workspace-tab-header-container"><div class="workspace-tab-header is-active" data-type="file-explorer"></div><div class="workspace-tab-header" data-type="t3-codebase"></div></div><div data-type="file-explorer" class="workspace-leaf-content"><div class="nav-header"><div class="nav-buttons-container"><button>Native button</button></div></div><div class="nav-files-container"></div></div></body></html>');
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
 window.requestAnimationFrame=()=>1;window.cancelAnimationFrame=()=>{};
 class TFile {parent:any;constructor(public path:string){this.parent={path:'Docs'};}}
 const opened:string[]=[],dragged:string[]=[],changes:any[]=[],notices:string[]=[],openedMenus:any[]=[],handlers=new Map<string,Function>();let disconnected=0,sorts=0,foldSaves=0,foldRequests=0,foldCancels=0;
 const root=document.querySelector<HTMLElement>('.workspace-leaf-content[data-type=file-explorer]')!,treeEl=root.querySelector<HTMLElement>('.nav-files-container')!;
 class FileItem {
  el:any;selfEl:any;info={height:25,hidden:false,computed:true};parent:any;selectable=true;rendered=true;
  constructor(public file:any){this.el=document.createElement('div');this.el.className='nav-file tree-item';this.selfEl=this.el.createDiv({cls:'nav-file-title tree-item-self is-clickable',attr:{'data-path':file.path,draggable:'true'}});this.selfEl.createSpan({cls:'native-plugin-icon',text:'native icon'});this.selfEl.createSpan({cls:'nav-file-title-content',text:file.path.split('/').at(-1)!.slice(0,-3)});this.selfEl.addEventListener('click',()=>opened.push(this.file.path));this.selfEl.addEventListener('dragstart',()=>dragged.push(this.file.path));}
 }
 const makeChildren=(owner:any)=>({children:[] as any[],setChildren(children:any[]){this.children=children;for(const child of children)child.parent=owner;}});
 const folder:any={file:{path:'Docs',parent:{path:'/'}},el:document.createElement('div'),selfEl:document.createElement('div'),collapsed:true,info:{height:25},selectable:true};folder.el.className='nav-folder is-collapsed';folder.selfEl.className='nav-folder-title';folder.selfEl.textContent='Docs';folder.el.appendChild(folder.selfEl);folder.childrenEl=folder.el.createDiv({cls:'nav-folder-children'});folder.vChildren=makeChildren(folder);
 const nativeRoot:any={file:{path:'/'},el:document.createElement('div'),selfEl:document.createElement('div'),info:{height:0},selectable:false};nativeRoot.el.className='nav-folder mod-root';nativeRoot.childrenEl=nativeRoot.el.createDiv({cls:'nav-folder-children'});nativeRoot.vChildren=makeChildren(nativeRoot);treeEl.appendChild(nativeRoot.el);
 const fileItems:any={Docs:folder},rows=new Map<string,any>();
 for(const name of ['Pinned','Working','Regular','Snoozed','Settled','Unbound']){const file=new TFile(`Docs/${name}.md`),item=new FileItem(file);fileItems[file.path]=item;rows.set(file.path,{row:item.el,title:item.selfEl,item});}
 const view:any={containerEl:root,fileItems,getNodeId:(item:any)=>item.file.path,isItem:(item:any)=>item instanceof FileItem||item===folder,
  getSortedFolderItems:(file:any)=>file.path==='/'?[folder]:file.path==='Docs'?[...rows.values()].map(row=>row.item).filter(item=>fileItems[item.file.path]===item):[],
  sort(){sorts++;folder.vChildren.setChildren(this.getSortedFolderItems(folder.file));nativeRoot.vChildren.setChildren(this.getSortedFolderItems(nativeRoot.file));this.render();},
  render(){folder.childrenEl.replaceChildren(...folder.vChildren.children.map((item:any)=>item.el));nativeRoot.childrenEl.replaceChildren(...nativeRoot.vChildren.children.map((item:any)=>item.el));},
  tree:{root:nativeRoot,saveFolds(){foldSaves++;},requestSaveFolds:Object.assign(()=>{foldRequests++;},{cancel:()=>{foldCancels++;},run:()=>{foldRequests++;}}),selectedDoms:new Set(),focusedItem:null,clearSelectedDoms(){this.selectedDoms.clear();},deselectItem(item:any){this.selectedDoms.delete(item);},infinityScroll:{invalidateAll(){view.render();}}}};
 view.sort();
 const tabs=document.querySelector<HTMLElement>('.workspace-tab-header-container')!,fileTab=tabs.querySelector<HTMLElement>('[data-type=file-explorer]')!,codebaseTab=tabs.querySelector<HTMLElement>('[data-type=t3-codebase]')!,leaf={view,tabHeaderEl:fileTab};
 let leaves:any[]=[leaf];let revealed=0;
 const activate=(tab:HTMLElement)=>{fileTab.classList.toggle('is-active',tab===fileTab);codebaseTab.classList.toggle('is-active',tab===codebaseTab);};fileTab.addEventListener('click',()=>activate(fileTab));codebaseTab.addEventListener('click',()=>activate(codebaseTab));
 const app:any={workspace:{getLeavesOfType:(type:string)=>type==='file-explorer'?leaves:type==='t3-codebase'?[{tabHeaderEl:codebaseTab}]:[],revealLeaf:async()=>{revealed++;activate(fileTab);},on:(name:string,fn:Function)=>{handlers.set(name,fn);return {name};},offref:(ref:any)=>{handlers.delete(ref.name);disconnected++;}},vault:{}};
 class Menu {
  items:any[]=[];position:any;
  addSeparator(){}
  addItem(fn:Function){const item:any={};for(const name of ['setTitle','setIcon','setDisabled','onClick'])item[name]=(value:any)=>{item[name==='onClick'?'click':name.slice(3).toLowerCase()]=value;return item;};fn(item);this.items.push(item);return this;}
  showAtPosition(position:any){this.position=position;openedMenus.push(this);return this;}
 }
 const files=await compiled,load=(name:string)=>{const module={exports:{} as any};runInNewContext(files.outputFiles.find(file=>file.path.endsWith(name+'.js'))!.text,{module,exports:module.exports,require:()=>({Menu,TFile,setIcon:(element:any,icon:string)=>element.setAttribute('data-icon',icon),Notice:class {constructor(text:string){notices.push(text);}}}),console,setTimeout,clearTimeout,Date,document,window,MutationObserver:name==='folder-indicator'||options?.observeInbox?window.MutationObserver:class {observe(){}disconnect(){}}});return module.exports;};
 const ui=load('note-inbox-view'),native=load('native-inbox-tree');
 const make=(path:string,section='regular',extra:any={})=>({path,ids:[path],activity:'a',updatedAt:1,section,pinned:section==='pinned',indicator:{active:0,input:0,total:1,complete:section==='regular'?1:0},...extra});
 let notes:any[]=[make('Docs/Pinned.md','pinned'),make('Docs/Working.md','working',{indicator:{active:1,input:0,total:1,complete:0}}),make('Docs/Regular.md'),make('Docs/Snoozed.md','snoozed',{until:Date.now()+60_000}),make('Docs/Settled.md','settled')],state=ui.loadInboxViewState(saved);
 const host={notes:()=>notes,change:async(note:any,action:any)=>{changes.push({note,action});},state:()=>state,saveState:(next:any)=>{state=next;}};
 const controller=new ui.NoteInboxView(app,host);controller.refresh();
 const indicators=(changed:()=>void)=>load('folder-indicator').installFolderIndicators(()=>[root],()=>[],()=>new Map(),()=>undefined,changed);
 const menu=(path:string,source='file-explorer-context-menu')=>{const items:any[]=[{title:'Rename'},{title:'Delete'}],result:any={addSeparator:()=>{},addItem:(fn:Function)=>{const item:any={};for(const name of ['setTitle','setIcon','setDisabled','onClick'])item[name]=(value:any)=>{item[name==='onClick'?'click':name.slice(3).toLowerCase()]=value;return item;};fn(item);items.push(item);}};handlers.get('file-menu')!(result,new TFile(path),source);return items;};
 const toggle=()=>tabs.querySelector<HTMLButtonElement>('.t3-note-inbox-toggle')!.click();
 const projected=()=>Array.from(nativeRoot.vChildren.children) as any[];
 const visibleFiles=()=>projected().filter((item:any)=>view.isItem(item)).map((item:any)=>item.file.path);
 const selectRange=(from:string,to:string)=>{const list=projected().filter((item:any)=>view.isItem(item)),a=list.findIndex((item:any)=>item.file.path===from),b=list.findIndex((item:any)=>item.file.path===to);for(const item of list.slice(Math.min(a,b),Math.max(a,b)+1))view.tree.selectedDoms.add(item);return [...view.tree.selectedDoms].map((item:any)=>item.file.path);};
 return {controller,indicators,ui,native,view,document,window,root,tabs,fileTab,codebaseTab,revealed:()=>revealed,opened,dragged,changes,notices,openedMenus,rows,folder,nativeRoot,menu,toggle,projected,visibleFiles,selectRange,state:()=>state,setNotes:(value:any[])=>{notes=value;},setLeaves:(value:any[])=>{leaves=value;},sorts:()=>sorts,folds:()=>({saves:foldSaves,requests:foldRequests,cancels:foldCancels}),disconnected:()=>disconnected};
}
