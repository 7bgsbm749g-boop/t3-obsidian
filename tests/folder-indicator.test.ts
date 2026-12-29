import {installDomFactories,installElementHelpers} from './dom-factories';
import {parseHTML} from 'linkedom';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decorateLinkedFolders,decorateNoteIndicators,installFolderIndicators} from '../src/projects/folder-indicator';

class FakeElement{
  className='';title='';parent?:FakeElement;children:FakeElement[]=[];attrs=new Map<string,string>();
  classList={contains:(value:string)=>this.className.split(' ').includes(value)};
  get parentElement(){return this.parent;}
  ownerDocument=installDomFactories({createElement:()=>new FakeElement(),createElementNS:()=>new FakeElement()});
  constructor(path?:string){if(path)this.attrs.set('data-path',path);}
  getAttribute(name:string){return this.attrs.get(name)??null;}
  hasAttribute(name:string){return this.attrs.has(name);}
  removeAttribute(name:string){this.attrs.delete(name);}
  setAttribute(name:string,value:string){this.attrs.set(name,value);if(name==='class')this.className=value;}
  appendChild(child:FakeElement){child.parent=this;this.children.push(child);return child;}
  querySelector<T>(selector:string):T|null{return (this.children.find(child=>child.className===selector.slice(1))??null) as T|null;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);}
}

test('file explorer badges mark exact linked folders, update labels, and never duplicate',()=>{
  const linked=new FakeElement('Projects/App'),descendant=new FakeElement('Projects/App/Nested'),other=new FakeElement('Other');
  const root={querySelectorAll:()=>[linked,descendant,other]};
  const link:any={id:'link',folderPath:'Projects/App',projectId:'p',projectTitle:'App project',workspaceRoot:'/app',connectionId:'c',self:false};
  decorateLinkedFolders(root as any,[link]);decorateLinkedFolders(root as any,[link]);
  assert.equal(linked.children.length,1);
  const badge=linked.children[0],logo=badge.children[0];
  assert.equal(logo.getAttribute('aria-hidden'),'true');
  assert.equal(badge.children.length,1);assert.equal(logo.getAttribute('viewBox'),'0 0 24 24');
  assert.equal(linked.children[0].title,'Linked to T3 Code project: App project');
  assert.equal(descendant.children.length,0);assert.equal(other.children.length,0);
  decorateLinkedFolders(root as any,[{...link,projectTitle:'Renamed project'}]);
  assert.equal(badge.children.length,1);
  assert.equal(badge.children[0],logo);
  assert.equal(linked.children[0].title,'Linked to T3 Code project: Renamed project');
  decorateLinkedFolders(root as any,[]);assert.equal(linked.children.length,0);
  assert.equal(descendant.children.length,0);
});

test('completion glow follows collapsed branches and exact folder-note adapters, then clears on viewing',()=>{
  const file=new FakeElement('App/Nested/Note.md'),folder=new FakeElement('App'),nested=new FakeElement('App/Nested'),sibling=new FakeElement('Application');
  file.className='nav-file-title';
  for(const title of [folder,nested,sibling]){title.className='nav-folder-title';title.parent=new FakeElement();title.parent.className='nav-folder is-collapsed';}
  const root={querySelectorAll:()=>[file,folder,nested,sibling]};
  const notes=new Map([['App/Nested/Note.md',{active:0,input:0,complete:1,total:1,unread:1}]]);
  decorateNoteIndicators(root as any,notes);
  assert.equal(file.getAttribute('data-t3-completion-glow'),'note');
  for(const title of [folder,nested])assert.equal(title.getAttribute('data-t3-completion-glow'),'branch');
  assert.equal(sibling.hasAttribute('data-t3-completion-glow'),false);
  folder.parent!.className='nav-folder';decorateNoteIndicators(root as any,notes);
  assert.equal(folder.hasAttribute('data-t3-completion-glow'),false,'Expanded ancestors leave the signal on visible descendants');
  decorateNoteIndicators(root as any,notes,title=>title===folder as any?'App/Nested/Note.md':undefined);
  assert.equal(folder.getAttribute('data-t3-completion-glow'),'note','Hidden folder notes paint the folder label even when expanded');
  notes.get('App/Nested/Note.md')!.unread=0;decorateNoteIndicators(root as any,notes);
  for(const title of [file,folder,nested,sibling])assert.equal(title.hasAttribute('data-t3-completion-glow'),false);
});

test('badge observers bind only explorer containers and rebind after layout changes',async()=>{
  const previous=globalThis.MutationObserver,instances:any[]=[];
  class Observer{
    target:any;disconnected=false;
    constructor(public callback:()=>void){instances.push(this);}
    observe(target:any){this.target=target;}
    disconnect(){this.disconnected=true;}
  }
  globalThis.MutationObserver=Observer as any;
  let queries=0;
  const explorer={querySelectorAll:()=>{queries++;return [];}};
  let containers=[explorer];
  const body={querySelectorAll:(selector:string)=>selector==='.nav-files-container'?containers:[]};
  try{
    const controller=installFolderIndicators(()=>[body as any],()=>[]);
    assert.equal(instances.length,1);assert.equal(instances[0].target,explorer);
    assert.notEqual(instances[0].target,body,'Editor mutations are outside the observed subtree');
    const before=queries;instances[0].callback();instances[0].callback();await Promise.resolve();
    assert.equal(queries,before+2,'Explorer mutations coalesce');
    const replacement={querySelectorAll:()=>[]};containers=[replacement];controller.refresh();
    assert.equal(instances[0].disconnected,true);assert.equal(instances[1].target,replacement);
    controller.dispose();assert.equal(instances[1].disconnected,true);
    const count=queries;instances[0].callback();await Promise.resolve();assert.equal(queries,count);
  }finally{globalThis.MutationObserver=previous;}
});

test('note decorations follow transitions, coexist with links, and project folder notes only through the adapter',()=>{
  const file=new FakeElement('App/App.md'),folder=new FakeElement('App'),other=new FakeElement('Other');
  file.className='nav-file-title';folder.className=other.className='nav-folder-title';
  const root={querySelectorAll:()=>[file,folder,other]};
  const notes=new Map([['App/App.md',{active:2,input:1,complete:1,total:3}]]);
  const resolve=(title:any)=>title===folder?'App/App.md':undefined;
  decorateNoteIndicators(root as any,notes,resolve);decorateNoteIndicators(root as any,notes,resolve);
  for(const title of [file,folder]){
    assert.equal(title.children.length,1);
    assert.equal(title.children[0].getAttribute('aria-label'),'2 active T3 responses; 1 T3 response needs input');
  }
  assert.equal(other.children.length,0);
  notes.set('App/App.md',{active:0,input:1,complete:2,total:3});decorateNoteIndicators(root as any,notes,resolve);
  assert.equal(folder.children[0].getAttribute('aria-label'),'1 T3 response needs input');
  notes.set('App/App.md',{active:0,input:0,complete:3,total:3});decorateNoteIndicators(root as any,notes,resolve);
  assert.equal(file.children.length,0,'Completion removes the old badge; unread attention uses only the title glow');
  assert.equal(folder.children.length,0,'Folder notes do not retain a completed badge');
  decorateNoteIndicators(root as any,notes);assert.equal(folder.children.length,0,'Optional integration can disappear');
  notes.clear();decorateNoteIndicators(root as any,notes,resolve);assert.equal(file.children.length,0);
});

test('explorer activity covers added workspace roots and releases only the closed window',()=>{
  const previous=globalThis.MutationObserver,observed:unknown[]=[],disconnected:unknown[]=[];
  class Observer {target:unknown;observe(target:unknown){this.target=target;observed.push(target);}disconnect(){disconnected.push(this.target);}}
  globalThis.MutationObserver=Observer as any;
  function window(){
    const row=new FakeElement('Project/Note.md');row.className='nav-file-title';
    const label=new FakeElement();label.className='nav-file-title-content';row.appendChild(label);
    const explorer={querySelectorAll:(selector:string)=>selector==='.nav-folder-title[data-path]'?[]:[row]};
    const root={querySelectorAll:(selector:string)=>{
      if(selector==='.nav-files-container')return [explorer];
      if(selector==='[data-t3-completion-glow]')return row.hasAttribute('data-t3-completion-glow')?[row]:[];
      if(selector.includes('data-t3-active-title'))return label.hasAttribute('data-t3-active-title')?[label]:[];
      return row.children.filter(child=>child.className==='send-to-t3-note-indicator');
    }};
    return {root,explorer,row,label};
  }
  const main=window(),popout=window(),roots=new Set([main.root]);let reads=0;
  try{
    const controller=installFolderIndicators(()=>roots as any,()=>[],()=>{reads++;return new Map([['Project/Note.md',{active:1,input:0,complete:0,total:1}]]);});
    assert.equal(main.label.getAttribute('data-t3-active-title'),'true');assert.equal(popout.label.hasAttribute('data-t3-active-title'),false);
    roots.add(popout.root);controller.refresh();assert.equal(reads,2,'One activity snapshot covers all windows');
    assert.equal(popout.label.getAttribute('data-t3-active-title'),'true');assert.equal(main.row.children.length,2);assert.equal(popout.row.children.length,2);
    roots.delete(popout.root);controller.refresh();
    assert.equal(popout.label.hasAttribute('data-t3-active-title'),false);assert.equal(popout.row.children.length,1);
    assert.equal(main.label.getAttribute('data-t3-active-title'),'true');assert.deepEqual(disconnected,[popout.explorer]);
    controller.dispose();assert.equal(main.label.hasAttribute('data-t3-active-title'),false);assert.equal(main.row.children.length,1);
    assert.deepEqual(observed,[main.explorer,popout.explorer]);assert.deepEqual(disconnected,[popout.explorer,main.explorer]);
  }finally{globalThis.MutationObserver=previous;}
});

test('the indicator poll redraws only for changed state or active responses',()=>{
  const previous=globalThis.MutationObserver;
  class Observer {observe(){}disconnect(){}}
  globalThis.MutationObserver=Observer as any;
  let tabs=0,scans=0,notes=new Map([['Note.md',{active:0,input:0,complete:30,total:30}]]),links:any[]=[];
  const explorer={querySelectorAll:()=>{scans++;return [];}};
  const body={querySelectorAll:(selector:string)=>selector==='.nav-files-container'?[explorer]:[]};
  try{
    const controller=installFolderIndicators(()=>[body as any],()=>links,()=>notes,()=>undefined,()=>{tabs++;});
    assert.equal(tabs,1);const scanned=scans;
    for(let i=0;i<5;i++)assert.equal(controller.poll(),false,'An unchanged poll reports no redraw');
    assert.equal(tabs,1,'Completed streams need no tab redraw each second');assert.equal(scans,scanned);
    controller.refresh();assert.equal(tabs,2,'Events still redraw immediately');
    notes=new Map([['Note.md',{active:1,input:0,complete:29,total:30}]]);assert.equal(controller.poll(),true);assert.equal(tabs,3,'A state change redraws');
    controller.poll();controller.poll();assert.equal(tabs,5,'Active responses keep their titles decorated');
    notes=new Map([['Note.md',{active:0,input:0,complete:30,total:30}]]);controller.poll();controller.poll();assert.equal(tabs,6);
    links=[{folderPath:'App',projectTitle:'App'}];controller.poll();assert.equal(tabs,7,'A folder link change redraws');
    controller.dispose();
  }finally{globalThis.MutationObserver=previous;}
});

test('active poll updates tabs without rescanning explorer DOM and drains self-triggered MutationObserver records',async()=>{
  const html=`<html><body><div class="nav-files-container"><div class="nav-folder mod-root">
    <div class="nav-folder is-collapsed">
      <div class="nav-folder-title" data-path="Projects/App &quot;1&quot;"><div class="nav-folder-title-content">App</div></div>
      <div class="nav-folder-children">
        <div class="nav-file"><div class="nav-file-title" data-path="Projects/App &quot;1&quot;/Note.md"><div class="nav-file-title-content">Note</div></div></div>
      </div>
    </div>
    <div class="nav-folder">
      <div class="nav-folder-title has-folder-note" data-path="Hidden"><div class="nav-folder-title-content">Hidden</div></div>
    </div>
    <div class="nav-file"><div class="nav-file-title" data-path="Idle.md"><div class="nav-file-title-content">Idle</div></div></div>
  </div></div></body></html>`;
  const {document,window}=parseHTML(html);
  installDomFactories(document);
  installElementHelpers(window);
  const explorer=document.querySelector<HTMLElement>('.nav-files-container')!;
  const origQSA=explorer.querySelectorAll.bind(explorer);
  let explorerScans=0;
  explorer.querySelectorAll=((selector:string)=>{explorerScans++;return origQSA(selector);}) as typeof explorer.querySelectorAll;
  const origBodyQSA=document.body.querySelectorAll.bind(document.body);
  let bodyScans=0;
  document.body.querySelectorAll=((selector:string)=>{bodyScans++;return origBodyQSA(selector);}) as typeof document.body.querySelectorAll;

  const previous=globalThis.MutationObserver;
  globalThis.MutationObserver=window.MutationObserver as any;
  let tabs=0;
  let notes=new Map<string,any>([
    ['Projects/App "1"/Note.md',{active:1,input:0,complete:0,total:1}],
    ['Hidden/Hidden.md',{active:0,input:0,complete:1,total:1,unread:1}],
  ]);
  let links:any[]=[{id:'l1',folderPath:'Projects/App "1"',projectId:'p1',projectTitle:'App 1',workspaceRoot:'/a',connectionId:'c1',self:false}];
  try{
    const controller=installFolderIndicators(
      ()=>[document.body],
      ()=>links,
      ()=>notes,
      title=>title.getAttribute('data-path')==='Hidden'?'Hidden/Hidden.md':undefined,
      ()=>{tabs++;},
    );
    for(let i=0;i<5;i++)await Promise.resolve();
    assert.equal(tabs,1,'initial badge/indicator creation must not trigger a duplicate MutationObserver scan');
    const folderTitle=document.querySelector<HTMLElement>('.nav-folder-title[data-path="Projects/App \\"1\\""]')!;
    const fileTitle=document.querySelector<HTMLElement>('.nav-file-title[data-path="Projects/App \\"1\\"/Note.md"]')!;
    const hiddenFolder=document.querySelector<HTMLElement>('.nav-folder-title[data-path="Hidden"]')!;
    assert.ok(folderTitle.querySelector('.send-to-t3-linked-folder-badge'),'linked folder with quotes in path gets badge');
    assert.ok(fileTitle.querySelector('.send-to-t3-note-indicator'),'active file gets indicator');
    assert.equal(hiddenFolder.getAttribute('data-t3-completion-glow'),'note','folder-note adapter paints expanded folder');

    const scansBeforeActivePoll=explorerScans,bodyBeforeActivePoll=bodyScans;
    for(let i=0;i<5;i++){
      assert.equal(controller.poll(),true);
      for(let j=0;j<3;j++)await Promise.resolve();
    }
    assert.equal(tabs,6,'active poll refreshes tab bars each tick');
    assert.equal(explorerScans,scansBeforeActivePoll,'active poll must perform zero explorer DOM scans');
    assert.equal(bodyScans,bodyBeforeActivePoll,'active poll must not rescan document.body for containers');

    // Transition active -> unread: removes indicator badge and paints collapsed ancestor branch glow with zero explorer scans and zero MO double-scan.
    tabs=0;
    notes=new Map([
      ['Projects/App "1"/Note.md',{active:0,input:0,complete:1,total:1,unread:1}],
      ['Hidden/Hidden.md',{active:0,input:0,complete:1,total:1,unread:0}],
    ]);
    assert.equal(controller.poll(),true);
    for(let i=0;i<5;i++)await Promise.resolve();
    assert.equal(tabs,1,'indicator transition drains self-generated badge removal without a duplicate MO refresh');
    assert.equal(explorerScans,scansBeforeActivePoll,'indexed transition touches only affected elements without full-vault querySelectorAll');
    assert.equal(fileTitle.querySelector('.send-to-t3-note-indicator'),null);
    assert.equal(fileTitle.getAttribute('data-t3-completion-glow'),'note');
    assert.equal(folderTitle.getAttribute('data-t3-completion-glow'),'branch','collapsed unread ancestor gets branch glow');
    assert.equal(hiddenFolder.hasAttribute('data-t3-completion-glow'),false,'cleared folder-note glow is removed');

    // Expanding the collapsed folder clears branch glow via MutationObserver without rebuilding index.
    folderTitle.parentElement!.classList.remove('is-collapsed');
    for(let i=0;i<5;i++)await Promise.resolve();
    assert.equal(folderTitle.hasAttribute('data-t3-completion-glow'),false,'expanding folder clears branch glow');
    assert.equal(explorerScans,scansBeforeActivePoll,'class-only mutation does not rebuild explorer index');

    // Unlinking removes the folder badge cleanly.
    links=[];
    assert.equal(controller.poll(),true);
    for(let i=0;i<5;i++)await Promise.resolve();
    assert.equal(folderTitle.querySelector('.send-to-t3-linked-folder-badge'),null);
    controller.dispose();
  }finally{globalThis.MutationObserver=previous;}
});
