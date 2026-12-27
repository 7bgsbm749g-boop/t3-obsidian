import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {imageResultKey} from '../src/responses/image-results';
import {reconcileResponseDOM} from '../src/responses/response-dom';
import {installDomFactories,installElementHelpers} from './dom-factories';

const runtime=createRequire(import.meta.url);
const bundled=build({entryPoints:['src/responses/image-result-view.ts'],bundle:true,write:false,format:'cjs',platform:'node'});
const reference={version:1 as const,environmentId:'env',threadId:'thread',runId:'run',itemId:'tool',source:{kind:'file' as const,path:'/evidence/capture.png'}};
class Element {
 children:Element[]=[];text='';attrs:Record<string,string>={};events:Record<string,()=>void>={};
 isConnected?:boolean;naturalWidth?:number;naturalHeight?:number;
 constructor(public tag='div',public ownerDocument?:any){}
 addClass(){}empty(){this.children=[];}
 setAttribute(name:string,value:string){this.attrs[name]=value;}
 getAttribute(name:string){return name in this.attrs?this.attrs[name]:null;}
 createEl(tag:string,options:any={}){const element=new Element(tag,this.ownerDocument);element.text=options.text??'';element.attrs={...(options.attr??{})};this.children.push(element);return element;}
 addEventListener(event:string,callback:()=>void){this.events[event]=callback;}
}
function makeUrlApi(prefix='blob:image-'){
 const created:string[]=[],revoked:string[]=[];
 let closed=false;
 const urls={
  createObjectURL:()=>{if(closed)return '';const url=prefix+created.length;created.push(url);return url;},
  revokeObjectURL:(url:string)=>revoked.push(url),
 };
 return {urls,created,revoked,close:()=>{closed=true;}};
}
function makePopoutDocument(prefix='blob:popout-'){
 const api=makeUrlApi(prefix);
 const defaultView={URL:api.urls,Blob,closed:false};
 const document={defaultView};
 return {document,created:api.created,revoked:api.revoked,close:()=>{defaultView.closed=true;api.close();}};
}
async function fixture(get:(value:any)=>Promise<any>,invalidate:(value:any)=>Promise<void>=async()=>{},cacheOptions?:{maxEntries?:number;maxBytes?:number}){
 const cleanups:Array<()=>void>=[],children:any[]=[],modals:any[]=[],invalidated:any[]=[];
 const workspaceHandlers=new Map<string,Set<(...args:any[])=>void>>();
 let processor:any;
 class Child {callbacks:Array<()=>void>=[];register(callback:()=>void){this.callbacks.push(callback);}unload(){for(const callback of this.callbacks)callback();}}
 class Modal {contentEl=new Element();opened=false;closed=false;onClose?:()=>void;constructor(){modals.push(this);}setTitle(){}open(){this.opened=true;}close(){this.closed=true;this.onClose?.();}}
 const mainUrls=makeUrlApi('blob:image-');
 const module={exports:{} as any};runInNewContext((await bundled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{MarkdownRenderChild:Child,Modal}:runtime(id),URL:mainUrls.urls,Blob,TextEncoder,TextDecoder});
 const document={defaultView:{closed:false}};
 const {created,revoked}=mainUrls;
 let disposed=false;
 const workspace={
  on:(name:string,cb:(...args:any[])=>void)=>{let set=workspaceHandlers.get(name);if(!set){set=new Set();workspaceHandlers.set(name,set);}set.add(cb);return {name,cb};},
  offref:(ref:{name:string;cb:(...args:any[])=>void})=>{workspaceHandlers.get(ref.name)?.delete(ref.cb);},
  trigger:(name:string,...args:any[])=>{for(const cb of Array.from(workspaceHandlers.get(name)??[]))cb(...args);},
 };
 module.exports.installImageResults({workspace}, {register:(callback:()=>void)=>cleanups.push(callback),registerMarkdownCodeBlockProcessor:(language:string,callback:any)=>{assert.equal(language,'t3-image');processor=callback;}},{get,invalidate:(value:any)=>{invalidated.push(value);return invalidate(value);},dispose:()=>{disposed=true;}},cacheOptions);
 const mount=(ref:any=reference,doc:any=document,el:any=new Element('div',doc))=>{
  const mounted:any[]=[];
  processor(JSON.stringify(ref),el,{addChild:(child:any)=>{children.push(child);mounted.push(child);}});
  return {el,child:mounted[0]};
 };
 const first=mount();
 return {
  root:first.el,child:first.child,document,revoked,created,modals,invalidated,mount,workspace,
  unload:()=>{children.forEach(child=>child.unload());cleanups.forEach(cleanup=>cleanup());},
  disposePlugin:()=>{cleanups.forEach(cleanup=>cleanup());},
  get disposed(){return disposed;},
 };
}
const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
test('native processor displays a tool image, opens it, and releases its modal and URL',async()=>{
 const f=await fixture(async value=>{assert.deepEqual(JSON.parse(JSON.stringify(value)),reference);return {bytes:new ArrayBuffer(8),mimeType:'image/png'};});await flush();
 assert.equal(f.root.getAttribute('data-t3-image-key'),imageResultKey(reference));
 assert.equal(f.root.getAttribute('data-t3-image-state'),'ready');
 assert.equal(f.root.children[0].tag,'button');const button=f.root.children[0];assert.equal(button.children[0].attrs.src,'blob:image-0');assert.equal(button.children[0].attrs.alt,'capture.png');
 button.events.click();assert.equal(f.modals[0].opened,true);assert.equal(f.modals[0].contentEl.children[0].attrs.src,'blob:image-0');
 f.unload();assert.deepEqual(f.revoked,['blob:image-0']);assert.equal(f.modals[0].closed,true);assert.equal(f.disposed,true);
});
test('a failed image offers retry without rendering private errors',async()=>{
 let attempts=0;const f=await fixture(async()=>{if(++attempts===1)throw Error('private-token https://private.example');return {bytes:new ArrayBuffer(8),mimeType:'image/png'};});await flush();
 assert.equal(f.root.getAttribute('data-t3-image-state'),'error');
 assert.doesNotMatch(f.root.children[0].text,/private/);assert.equal(f.root.children[1].text,'Retry image');f.root.children[1].events.click();await flush();assert.equal(f.root.children[0].tag,'button');assert.equal(attempts,2);f.unload();
});
test('a render disposed during download never creates a URL or changes the removed view',async()=>{
 let resolve!:(result:any)=>void;const pending=new Promise(done=>{resolve=done;});const f=await fixture(()=>pending);f.unload();resolve({bytes:new ArrayBuffer(8),mimeType:'image/png'});await flush();assert.equal(f.created.length,0);assert.equal(f.root.children[0].text,'Loading image…');
});

test('decode failures show retry, evict cached bytes before reloading, and ignore stale image events',async()=>{
 let attempts=0,finishEviction!:()=>void;const eviction=new Promise<void>(resolve=>{finishEviction=resolve;});
 const f=await fixture(async()=>{attempts++;return {bytes:new ArrayBuffer(8),mimeType:'image/png'};},()=>eviction);await flush();
 const image=f.root.children[0].children[0];image.events.error();
 assert.equal(f.invalidated.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.invalidated[0])),reference);
 assert.deepEqual(f.revoked,['blob:image-0']);assert.match(f.root.children[0].text,/could not be displayed/);assert.equal(f.root.children[1].text,'Retry image');
 f.root.children[1].events.click();await flush();assert.equal(attempts,1,'Retry waits for eviction');
 finishEviction();await flush();assert.equal(attempts,2);assert.equal(f.root.children[0].children[0].attrs.src,'blob:image-1');
 image.events.error();assert.equal(f.invalidated.length,1);assert.deepEqual(f.revoked,['blob:image-0']);
 const newImage=f.root.children[0].children[0];f.unload();newImage.events.error();assert.equal(f.invalidated.length,1);assert.deepEqual(f.revoked,['blob:image-0','blob:image-1']);
});

test('remounting a cached t3-image renders synchronously with cached natural dimensions and without hitting the store',async()=>{
 let gets=0;
 const f=await fixture(async()=>{gets++;return {bytes:new ArrayBuffer(16),mimeType:'image/png'};});await flush();
 assert.equal(gets,1);assert.deepEqual(f.created,['blob:image-0']);
 const firstImage=f.root.children[0].children[0];
 firstImage.naturalWidth=1280;firstImage.naturalHeight=720;firstImage.events.load();
 assert.equal(firstImage.getAttribute('width'),'1280');assert.equal(firstImage.getAttribute('height'),'720');
 // Unload the first render child as happens during widget rebuild or scroll-out.
 f.child.unload();await flush();
 assert.deepEqual(f.revoked,[],'unloading a superseded render child keeps the cached URL alive');
 // Remounting synchronously populates <img> without flashing "Loading image…" or hitting store.get().
 const second=f.mount();
 assert.equal(gets,1,'cache hit avoids IndexedDB and SHA-256 verification');
 assert.equal(f.created.length,1,'reuses existing blob URL for the same URL owner');
 assert.equal(second.el.getAttribute('data-t3-image-state'),'ready');
 assert.equal(second.el.children[0].tag,'button');
 assert.equal(second.el.children[0].children[0].attrs.src,'blob:image-0');
 assert.equal(second.el.children[0].children[0].attrs.width,'1280');
 assert.equal(second.el.children[0].children[0].attrs.height,'720');
 f.unload();
 assert.deepEqual(f.revoked,['blob:image-0']);
});

test('popout images share the main URL API so moving a tab out of a closing popout preserves the live URL and Retry',async()=>{
 let gets=0;
 const popoutRef={...reference,itemId:'popout-tool'};
 const f=await fixture(async()=>{gets++;return {bytes:new ArrayBuffer(16),mimeType:'image/png'};});await flush();
 assert.equal(gets,1);assert.deepEqual(f.created,['blob:image-0']);

 const popout=makePopoutDocument('blob:popout-');
 const inPopout=f.mount(popoutRef,popout.document);await flush();
 assert.equal(gets,2);
 assert.deepEqual(popout.created,[],'popout image never uses the popout window URL API');
 assert.deepEqual(f.created,['blob:image-0','blob:image-1']);
 assert.equal(inPopout.el.children[0].children[0].attrs.src,'blob:image-1');

 // Moving the last tab out of a popout fires window-close before adoption into the main window.
 popout.close();
 f.workspace.trigger('window-close',null,popout.document.defaultView);
 inPopout.el.ownerDocument=f.document;
 assert.deepEqual(f.revoked,[],'closing the popout does not revoke the live moved image URL');
 assert.deepEqual(popout.revoked,[]);

 // A second pane in the main window reuses the cached URL synchronously.
 const inMain=f.mount(popoutRef,f.document);
 assert.equal(gets,2,'main window hits the shared cache synchronously');
 assert.equal(inMain.el.children[0].children[0].attrs.src,'blob:image-1');

 // After a decode failure in the moved tab, Retry creates a valid main-window URL rather than calling the closed popout URL.
 inPopout.el.children[0].children[0].events.error();
 assert.equal(inPopout.el.getAttribute('data-t3-image-state'),'error');
 inPopout.el.children[1].events.click();await flush();
 assert.equal(gets,3);
 assert.equal(inPopout.el.getAttribute('data-t3-image-state'),'ready');
 assert.equal(inPopout.el.children[0].children[0].attrs.src,'blob:image-2');
 assert.deepEqual(popout.created,[],'closed popout URL API is never invoked on Retry');

 f.unload();
 assert.equal(new Set(f.revoked).size,f.created.length,'plugin unload revokes every created URL');
});

test('LRU eviction preserves live connected images and revokes released disconnected entries without leaks',async()=>{
 const ref=(n:number)=>({...reference,itemId:`tool-${n}`});
 const f=await fixture(async()=>({bytes:new ArrayBuffer(16),mimeType:'image/png'}),async()=>{},{maxEntries:2});await flush();
 // Mark the first mount as still connected in the live DOM, then unload its render child.
 f.root.isConnected=true;f.root.children[0].children[0].isConnected=true;
 f.child.unload();await flush();
 // Mount two more images exceeding maxEntries=2; the still-connected first image must NOT be revoked.
 const second=f.mount(ref(2));await flush();
 second.el.isConnected=false;second.el.children[0].children[0].isConnected=false;
 second.child.unload();await flush();
 const third=f.mount(ref(3));await flush();
 const fourth=f.mount(ref(4));await flush();
 assert.equal(f.revoked.includes('blob:image-0'),false,'connected preserved <img> URL is never evicted');
 assert.equal(f.revoked.includes('blob:image-1'),true,'released disconnected entry is evicted and revoked');
 // Disconnect the first image and release the remaining mounts, then dispose plugin.
 f.root.isConnected=false;f.root.children[0].children[0].isConnected=false;
 third.child.unload();fourth.child.unload();await flush();
 assert.equal(f.revoked.includes('blob:image-0'),true,'once disconnected, evicted entry revokes cleanly');
 f.disposePlugin();
 assert.equal(new Set(f.revoked).size,f.created.length,'every created object URL is revoked on unload');
});

test('streaming reconciliation keeps the exact <img> node across tool call updates without revoking its blob URL',async()=>{
 const {document,window}=parseHTML('<!doctype html><html><body><div class="callout-content"></div></body></html>');
 installDomFactories(document);installElementHelpers(window);
 const mainUrls=makeUrlApi('blob:live-');
 const {created,revoked}=mainUrls;
 let gets=0,processor:any;
 const cleanups:Array<()=>void>=[],modals:any[]=[];
 class Child {callbacks:Array<()=>void>=[];register(callback:()=>void){this.callbacks.push(callback);}unload(){for(const callback of this.callbacks)callback();}}
 class Modal {contentEl=document.createElement('div');opened=false;closed=false;onClose?:()=>void;constructor(){modals.push(this);}setTitle(){}open(){this.opened=true;}close(){this.closed=true;this.onClose?.();}}
 const module={exports:{} as any};runInNewContext((await bundled).outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{MarkdownRenderChild:Child,Modal}:runtime(id),URL:mainUrls.urls,Blob,TextEncoder,TextDecoder,setTimeout,clearTimeout});
 module.exports.installImageResults({}, {register:(callback:()=>void)=>cleanups.push(callback),registerMarkdownCodeBlockProcessor:(_lang:string,cb:any)=>{processor=cb;}},{get:async()=>{gets++;return {bytes:new ArrayBuffer(16),mimeType:'image/png'};},invalidate:async()=>{},dispose:()=>{}});

 // Render initial live callout with a t3-image block.
 const content=document.querySelector('.callout-content')!;
 const block1=document.createElement('div');block1.className='block-language-t3-image';
 content.appendChild(block1);
 let child1:any;processor(JSON.stringify(reference),block1,{addChild:(child:any)=>{child1=child;}});
 await flush();
 const img1=block1.querySelector('img')!;
 assert.ok(img1);assert.equal(img1.getAttribute('src'),'blob:live-0');assert.equal(gets,1);

 // Simulate a Live Preview tool call update: old widget unloads while a fresh incoming callout mounts.
 child1.unload();
 const incoming=document.createElement('div');incoming.className='callout-content';
 const block2=document.createElement('div');block2.className='block-language-t3-image';
 incoming.appendChild(block2);
 const p=document.createElement('p');p.textContent='Tool call 2 running…';incoming.appendChild(p);
 let child2:any;processor(JSON.stringify(reference),block2,{addChild:(child:any)=>{child2=child;}});
 // Even before reconciling, block2 mounted synchronously from cache without hitting store.get().
 assert.equal(gets,1);assert.equal(block2.textContent!.includes('Loading image…'),false);

 reconcileResponseDOM(content,incoming);
 assert.ok(content.querySelector('img')===img1,'exact same <img> DOM node is preserved in place');
 assert.equal(revoked.length,0,'live blob URL is not revoked when superseded child unloads');
 assert.equal(content.textContent!.includes('Tool call 2 running…'),true);

 // Preserved image button remains interactive even after its original render child unloaded.
 content.querySelector<HTMLButtonElement>('button.send-to-t3-image-open')!.click();
 assert.equal(modals.length,1);assert.equal(modals[0].opened,true);
 assert.equal(modals[0].contentEl.querySelector('img')?.getAttribute('src'),'blob:live-0');

 // Clean teardown revokes the cached URL and closes modals.
 child2.unload();content.remove();cleanups.forEach(fn=>fn());
 assert.deepEqual(revoked,['blob:live-0']);assert.equal(modals[0].closed,true);
});

test('two panes showing one undecodable t3-image both transition to failure state with retry while invalidating once',async()=>{
 const f=await fixture(async()=>({bytes:new ArrayBuffer(8),mimeType:'image/png'}));await flush();
 const second=f.mount();
 assert.equal(f.root.getAttribute('data-t3-image-state'),'ready');
 assert.equal(second.el.getAttribute('data-t3-image-state'),'ready');
 const img1=f.root.children[0].children[0];
 const img2=second.el.children[0].children[0];

 img1.events.error();
 assert.equal(f.root.getAttribute('data-t3-image-state'),'error');
 assert.match(f.root.children[0].text,/could not be displayed/);
 assert.equal(f.root.children[1].text,'Retry image');
 assert.equal(f.invalidated.length,1);
 assert.deepEqual(f.revoked,['blob:image-0']);

 img2.events.error();
 assert.equal(second.el.getAttribute('data-t3-image-state'),'error','second pane also shows failure UI after entry is already revoked');
 assert.match(second.el.children[0].text,/could not be displayed/);
 assert.equal(second.el.children[1].text,'Retry image');
 assert.equal(f.invalidated.length,1,'store invalidation runs only once');
 assert.deepEqual(f.revoked,['blob:image-0']);
 f.unload();
});

test('remounting a failed t3-image renders the cached error and retry synchronously without flashing Loading image…',async()=>{
 let attempts=0;
 const f=await fixture(async()=>{if(++attempts===1)throw Error('network down');return {bytes:new ArrayBuffer(8),mimeType:'image/png'};});await flush();
 assert.equal(attempts,1);
 assert.equal(f.root.getAttribute('data-t3-image-state'),'error');

 // Remounting on a subsequent tool call update renders failure synchronously without hitting store.get().
 f.child.unload();
 const remounted=f.mount();
 assert.equal(attempts,1,'remount does not re-download a failed image on every update');
 assert.equal(remounted.el.getAttribute('data-t3-image-state'),'error');
 assert.equal(remounted.el.children[0].text,'Cannot load the image. Check your T3 connection, then retry.');
 assert.equal(remounted.el.children[1].text,'Retry image');

 // Explicit Retry clears the cached failure and loads the image cleanly.
 remounted.el.children[1].events.click();
 await flush();
 assert.equal(attempts,2);
 assert.equal(remounted.el.getAttribute('data-t3-image-state'),'ready');
 assert.equal(remounted.el.children[0].children[0].attrs.src,'blob:image-0');
 f.unload();
});

