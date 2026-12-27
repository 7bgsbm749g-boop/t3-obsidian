import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {installResponsePresentation} from '../src/responses/response-presentation';
import {installToolGroupMounting,mountToolGroups,presentToolGroups,canonicalToolGroup} from '../src/responses/response-tool-presentation';
import {renderResponseToolGroup,type ResponseTool,type ResponseToolGroup} from '../src/responses/response-tools';
import {NativeResponseView} from '../src/responses/native-response-view';
import {OBSERVED_ATTRIBUTES} from '../src/ui/dom-changes';
import {heightFixture} from './fixtures/response-height';
import {historyFixture} from './fixtures/stream-history';

function browserDetails(root:Document,details:HTMLDetailsElement){
  const EventCtor=(root.defaultView as unknown as {Event:typeof Event}).Event;
  if(Object.prototype.hasOwnProperty.call(details,'open'))return;
  Object.defineProperty(details,'open',{
    configurable:true,
    get(){return details.hasAttribute('open');},
    set(value:boolean){
      const next=Boolean(value),previous=details.hasAttribute('open');
      details.toggleAttribute('open',next);
      if(next!==previous)queueMicrotask(()=>{details.dispatchEvent(new EventCtor('toggle',{bubbles:true}));});
    },
  });
}

function installNativeFoldClicks(root:Document,deliver:(records:MutationRecord[])=>void){
  const listener=(event:Event)=>{
    const title=(event.target as Element|null)?.closest?.('.callout-title');
    const fold=title?.closest<HTMLElement>('.callout[data-callout="t3-progress"]');
    if(!fold||title!==fold.querySelector(':scope > .callout-title'))return;
    const before=fold.getAttribute('class')??'';
    fold.classList.toggle('is-collapsed');
    deliver([{type:'attributes',target:fold,attributeName:'class',oldValue:before} as unknown as MutationRecord]);
  };
  root.addEventListener('click',listener);
  return ()=>root.removeEventListener('click',listener);
}

function flush(){return new Promise(resolve=>setTimeout(resolve,10));}

function createHarness(
  html:string,
  resolve:(ref:string)=>string|undefined|Promise<string|undefined>,
  onFailure?:(error:unknown)=>void,
  renderHistory?:(body:string,target:HTMLElement,prepare:(scope:ParentNode)=>void)=>void,
){
  const {document}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${html}</div></div></body></html>`);
  const root=document as unknown as Document;
  (root as unknown as {win:{createDiv:()=>HTMLElement}}).win={createDiv:()=>root.createElement('div')};
  const view=root.defaultView as unknown as {Element:unknown;MutationObserver?:unknown};
  const savedObserver=globalThis.MutationObserver,savedViewObserver=view.MutationObserver,savedElement=(globalThis as unknown as {Element?:unknown}).Element;
  (globalThis as unknown as {Element:unknown}).Element=view.Element;
  const observers:Array<{target:Node;options:MutationObserverInit;callback:(records:MutationRecord[])=>void;disconnected:boolean}>=[];
  class MockObserver {
    private entry:{target:Node;options:MutationObserverInit;callback:(records:MutationRecord[])=>void;disconnected:boolean};
    constructor(callback:(records:MutationRecord[])=>void){this.entry={target:root.body,options:{},callback,disconnected:false};observers.push(this.entry);}
    observe(target:Node,options:MutationObserverInit){this.entry.target=target;this.entry.options=options;}
    disconnect(){this.entry.disconnected=true;}
  }
  (globalThis as unknown as {MutationObserver:unknown}).MutationObserver=MockObserver;
  view.MutationObserver=MockObserver;
  const deliver=(records:MutationRecord[])=>{
    for(const observer of [...observers]){
      if(observer.disconnected)continue;
      const matching=records.filter(record=>{
        if(record.type==='childList')return !!observer.options.childList&&(observer.target===record.target||observer.options.subtree&&observer.target.contains(record.target));
        if(record.type==='attributes')return !!observer.options.attributes&&(!observer.options.attributeFilter||observer.options.attributeFilter.includes(record.attributeName!))&&(observer.target===record.target||observer.options.subtree&&observer.target.contains(record.target));
        return false;
      });
      if(matching.length)observer.callback(matching);
    }
  };
  const prepare=(scope:ParentNode)=>{
    for(const details of Array.from(scope.querySelectorAll<HTMLDetailsElement>('details')))browserDetails(root,details);
  };
  prepare(root);
  let mounts=0,disposals=0;
  const stopPresentation=installResponsePresentation(root);
  const stopNativeFolds=installNativeFoldClicks(root,deliver);
  const stopMounting=installToolGroupMounting(root,{
    mount:details=>{
      mounts++;
      const dispose=mountToolGroups(details,resolve,(body,target)=>{
        if(details.classList.contains('send-to-t3-response-history')){
          if(renderHistory){renderHistory(body,target,prepare);return;}
          const p=root.createElement('p');p.className='rendered-history';p.textContent=body;target.append(p);
          return;
        }
        target.innerHTML=body;prepare(target);
      },onFailure);
      return ()=>{disposals++;dispose();};
    },
  });
  return {
    root,
    content:root.querySelector('.cm-content')!,
    deliver,
    prepare,
    counts:()=>({mounts,disposals}),
    dispose:()=>{stopMounting();stopNativeFolds();stopPresentation();globalThis.MutationObserver=savedObserver;view.MutationObserver=savedViewObserver;(globalThis as unknown as {Element?:unknown}).Element=savedElement;},
  };
}

const blockMarkup=(id:string,ref:string,options:{collapsed?:boolean;open?:boolean;extraClass?:string}={})=>
  `<div class="cm-embed-block" id="${id}"><div class="callout${options.collapsed!==false?' is-collapsed':''}" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="${id}:complete"></span>Done ${id}</div><div class="callout-content"><details class="send-to-t3-response-history${options.extraClass?` ${options.extraClass}`:''}" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="${ref}"${options.open?' open':''}><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Loading history…</p></div></details></div></div></div>`;

test('multiple imported stream boxes load independently and reload cleanly after viewport virtualization or note switch',async()=>{
  const firstBody=historyFixture().body.replace('Checking.','First stream history.');
  const secondBody=historyFixture().body.replace('Checking.','Second stream history.');
  const firstPresented=presentToolGroups(firstBody),secondPresented=presentToolGroups(secondBody);
  const firstRef=firstPresented.groups[0].ref,secondRef=secondPresented.groups[0].ref;
  const byRef=new Map<string,string>([[firstRef,canonicalToolGroup(firstPresented,firstRef)!],[secondRef,canonicalToolGroup(secondPresented,secondRef)!]]);
  const h=createHarness(blockMarkup('box-1',firstRef)+blockMarkup('box-2',secondRef),ref=>byRef.get(ref));
  try{
    // Both start collapsed: neither loads eagerly.
    assert.equal(h.counts().mounts,0);
    // Expand first stream box.
    h.root.getElementById('box-1')!.querySelector<HTMLElement>('.callout-title')!.click();
    await flush();
    assert.match(h.root.getElementById('box-1')!.querySelector('.send-to-t3-tool-group-content')!.textContent!,/First stream history\./);
    assert.match(h.root.getElementById('box-2')!.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Loading history…/);
    assert.equal(h.root.getElementById('box-2')!.querySelector<HTMLDetailsElement>('details')!.open,false);

    // Unload first stream box (simulating CodeMirror viewport virtualization / note switch).
    const oldFirst=h.root.getElementById('box-1')!;
    oldFirst.remove();
    h.deliver([{type:'childList',target:h.content,addedNodes:[],removedNodes:[oldFirst]} as unknown as MutationRecord]);
    await flush();
    assert.equal(h.counts().disposals,1,'unloaded history rendering is disposed');

    // Expand second stream box while first is detached: must load its own history.
    h.root.getElementById('box-2')!.querySelector<HTMLElement>('.callout-title')!.click();
    await flush();
    assert.match(h.root.getElementById('box-2')!.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Second stream history\./);

    // Remount first stream box (initially collapsed in fresh DOM; presentation restores its expanded fold choice).
    const holder=h.root.createElement('div');holder.innerHTML=blockMarkup('box-1',firstRef);
    const remounted=holder.firstElementChild!;h.prepare(remounted);h.content.prepend(remounted);
    h.deliver([{type:'childList',target:h.content,addedNodes:[remounted],removedNodes:[]} as unknown as MutationRecord]);
    await flush();
    assert.equal(remounted.querySelector('.callout')!.classList.contains('is-collapsed'),false,'restored fold stays expanded');
    assert.match(remounted.querySelector('.send-to-t3-tool-group-content')!.textContent!,/First stream history\./);
  }finally{h.dispose();}
});

test('already-open history details in an expanded callout still mounts and reloads when its ref changes',async()=>{
  const firstBody=historyFixture().body.replace('Checking.','Original history.');
  const secondBody=historyFixture().body.replace('Checking.','Updated history.');
  const firstPresented=presentToolGroups(firstBody),secondPresented=presentToolGroups(secondBody);
  const firstRef=firstPresented.groups[0].ref,secondRef=secondPresented.groups[0].ref;
  const byRef=new Map<string,string>([[firstRef,canonicalToolGroup(firstPresented,firstRef)!],[secondRef,canonicalToolGroup(secondPresented,secondRef)!]]);
  // Expand the callout, then insert a fresh history details that already has
  // the `open` attribute set (so no toggle event fires).
  const h=createHarness(blockMarkup('box-open',firstRef,{collapsed:true}),ref=>byRef.get(ref));
  try{
    const block=h.root.getElementById('box-open')!;
    block.querySelector<HTMLElement>('.callout-title')!.click();
    await flush();
    const content=block.querySelector('.callout-content')!;
    const oldDetails=content.querySelector('details')!;
    oldDetails.remove();
    h.deliver([{type:'childList',target:content,addedNodes:[],removedNodes:[oldDetails]} as unknown as MutationRecord]);
    await flush();
    assert.equal(h.counts().disposals,1);

    const holder=h.root.createElement('div');
    holder.innerHTML=`<details class="send-to-t3-response-history extra" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="${firstRef}" open><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Loading history…</p></div></details>`;
    const details=holder.firstElementChild as HTMLDetailsElement;
    h.prepare(holder);
    content.append(details);
    h.deliver([{type:'childList',target:content,addedNodes:[details],removedNodes:[]} as unknown as MutationRecord]);
    await flush();
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Original history\./);
    assert.equal(h.counts().mounts,2);

    // Update data-t3-tool-ref in place while already open.
    details.setAttribute('data-t3-tool-ref',secondRef);
    h.deliver([{type:'attributes',target:details,attributeName:'data-t3-tool-ref',oldValue:firstRef} as unknown as MutationRecord]);
    await flush();
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Updated history\./);
    assert.equal(h.counts().disposals,1,'in-place ref change reloads without tearing down the mounted renderer');
    assert.equal(h.counts().mounts,2);
  }finally{h.dispose();}
});

test('collapsing and re-expanding a callout resets open state, cancels in-flight loads, and retries after transient failure',async()=>{
  const body=historyFixture().body.replace('Checking.','Recovered history.');
  const presented=presentToolGroups(body),ref=presented.groups[0].ref,canonical=canonicalToolGroup(presented,ref)!;
  let attempt=0;const errors:unknown[]=[];
  let releasePending:((value:string|undefined)=>void)|undefined;
  const h=createHarness(blockMarkup('box-retry',ref),key=>{
    assert.equal(key,ref);
    attempt++;
    if(attempt===1)return undefined; // transient failure
    if(attempt===2)return new Promise<string|undefined>(resolve=>{releasePending=resolve;}); // cancelled mid-flight
    return canonical;
  },error=>errors.push(error));
  try{
    const block=h.root.getElementById('box-retry')!;
    const title=block.querySelector<HTMLElement>('.callout-title')!;
    const details=block.querySelector<HTMLDetailsElement>('details')!;

    // Attempt 1: transient failure leaves placeholder and records error.
    title.click();
    await flush();
    assert.equal(attempt,1);assert.equal(errors.length,1);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Loading history…/);

    // Collapse disposes rendering and resets details.open = false.
    title.click();
    await flush();
    assert.equal(details.open,false);assert.equal(h.counts().disposals,1);

    // Attempt 2: expand starts an in-flight resolve, then collapse before it finishes.
    title.click();
    await flush();
    assert.equal(attempt,2);assert.ok(releasePending);
    title.click();
    await flush();
    assert.equal(details.open,false);assert.equal(h.counts().disposals,2);
    releasePending!(canonical);
    await flush();
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Loading history…/,'cancelled load must not mutate collapsed details');

    // Attempt 3: re-expand mounts fresh and succeeds.
    title.click();
    await flush();
    assert.equal(attempt,3);assert.equal(details.open,true);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Recovered history\./);
  }finally{h.dispose();}
});

test('persisted imported stream blocks resolve their history ref in a fresh NativeResponseView after unload',()=>{
  const first=historyFixture().body.replace('Checking.','Imported run one.');
  const second=historyFixture().body.replace('Checking.','Imported run two.');
  const saved=`${first}\n\n${second}\n`;
  const presented=presentToolGroups(saved);
  assert.equal(presented.groups.length,2);
  const openAndCheck=()=>{
    const {view}=heightFixture(saved);
    const adapter=new NativeResponseView(view,saved,record=>{throw Error(record.reason);},async()=>saved);
    try{
      for(const group of presented.groups){
        const resolved=adapter.toolGroup(group.ref);
        assert.equal(resolved,canonicalToolGroup(presented,group.ref));
      }
      assert.ok(adapter.toolGroup(presented.groups[0].ref)!.includes('Imported run one.'));
      assert.ok(adapter.toolGroup(presented.groups[1].ref)!.includes('Imported run two.'));
    }finally{adapter.dispose();}
  };
  openAndCheck();
  // Simulate unloading and reopening the note in a fresh view.
  openAndCheck();
});

const toolRow=(id:string,label:string,status:ResponseTool['status']='completed'):ResponseTool=>({
  id,turnId:'turn',key:JSON.stringify(['turn',id]),status,label,activeLabel:label,icon:'terminal',action:'command',sequence:1,
});
const toolGroupHtml=(id:string,tools:ResponseTool[])=>renderResponseToolGroup({id,turnId:'turn',tools} as ResponseToolGroup);

test('open live tool group stays populated across detached widget reconciliation, ref updates, and completion',async()=>{
  const first=toolGroupHtml('live-group',[toolRow('1','Ran step one','inProgress')]);
  const second=toolGroupHtml('live-group',[toolRow('1','Ran step one'),toolRow('2','Ran step two','inProgress')]);
  const complete=toolGroupHtml('live-group',[toolRow('1','Ran step one'),toolRow('2','Ran step two'),toolRow('3','Ran step three')]);
  const p1=presentToolGroups(first),p2=presentToolGroups(second),p3=presentToolGroups(complete);
  const ref1=p1.groups[0].ref,ref2=p2.groups[0].ref,ref3=p3.groups[0].ref;
  const byRef=new Map<string,string>([[ref1,first],[ref2,second],[ref3,complete]]);
  const h=createHarness(`<div class="cm-embed-block" id="live-1">${p1.display}</div>`,ref=>byRef.get(ref));
  try{
    const block1=h.root.getElementById('live-1')!;
    const details=block1.querySelector<HTMLDetailsElement>('details')!;
    details.open=true;
    await flush();
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Ran step one/);

    const replaceWidget=async(oldBlock:Element,id:string,placeholder:string,expectedRef:string)=>{
      oldBlock.remove();
      h.deliver([{type:'childList',target:h.content,addedNodes:[],removedNodes:[oldBlock]} as unknown as MutationRecord]);
      await flush();

      const holder=h.root.createElement('div');
      holder.innerHTML=`<div class="cm-embed-block" id="${id}">${placeholder}</div>`;
      const nextBlock=holder.firstElementChild!;
      const freshDetails=nextBlock.querySelector<HTMLDetailsElement>('details')!;
      h.prepare(nextBlock);
      h.content.append(nextBlock);
      h.deliver([{type:'childList',target:h.content,addedNodes:[nextBlock],removedNodes:[]} as unknown as MutationRecord]);
      await flush();

      assert.ok(nextBlock.querySelector('details')===details,'presentation swaps retained open tool group into replacement widget');
      assert.equal(details.open,true);
      assert.equal(details.getAttribute('data-t3-tool-ref'),expectedRef);

      h.deliver([{type:'childList',target:nextBlock,addedNodes:[details],removedNodes:[freshDetails]} as unknown as MutationRecord]);
      await flush();
      return nextBlock;
    };

    const block2=await replaceWidget(block1,'live-2',p2.display,ref2);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Ran step one/);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Ran step two/);

    await replaceWidget(block2,'live-3',p3.display,ref3);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Ran step three/);
  }finally{h.dispose();}
});

test('collapsing an expanded history box while a nested tool group loads mounts and renders it on re-expand',async()=>{
  const nestedCanonical=toolGroupHtml('nested-group',[toolRow('1','Nested step one'),toolRow('2','Nested step two')]);
  const nestedPresented=presentToolGroups(nestedCanonical);
  const nestedRef=nestedPresented.groups[0].ref;
  const historyBody=historyFixture().body.replace('Checking.',nestedCanonical);
  const historyPresented=presentToolGroups(historyBody);
  const historyRef=historyPresented.groups[0].ref;
  const historyCanonical=canonicalToolGroup(historyPresented,historyRef)!;
  let nestedAttempts=0;
  let releaseNested:((value:string|undefined)=>void)|undefined;
  const h=createHarness(
    blockMarkup('box-nested',historyRef),
    ref=>{
      if(ref===historyRef)return historyCanonical;
      if(ref===nestedRef){
        nestedAttempts++;
        if(nestedAttempts===1)return new Promise<string|undefined>(resolve=>{releaseNested=resolve;});
        return nestedCanonical;
      }
      return undefined;
    },
    undefined,
    (body,target,prepare)=>{
      target.innerHTML=presentToolGroups(body).display;
      prepare(target);
    },
  );
  try{
    const block=h.root.getElementById('box-nested')!;
    const title=block.querySelector<HTMLElement>('.callout-title')!;
    const historyDetails=block.querySelector<HTMLDetailsElement>('details')!;
    const historyContent=historyDetails.querySelector('.send-to-t3-tool-group-content')!;

    title.click();
    await flush();
    const nestedDetails=historyContent.querySelector<HTMLDetailsElement>('details[data-t3-tool-group="nested-group"]')!;
    assert.ok(nestedDetails);
    h.deliver([{type:'childList',target:historyContent,addedNodes:Array.from(historyContent.children),removedNodes:[]} as unknown as MutationRecord]);
    await flush();

    // Open nested group so its load is in-flight, then collapse the outer history box.
    nestedDetails.open=true;
    await flush();
    assert.equal(nestedAttempts,1);
    assert.ok(releaseNested);

    title.click();
    await flush();
    assert.equal(historyDetails.open,false);
    releaseNested!(nestedCanonical);
    await flush();
    assert.equal(nestedDetails.open,true);
    assert.equal(nestedDetails.querySelector('.send-to-t3-tool-group-content')!.textContent,'');

    // Re-expand the outer history box; presentation swaps the retained open empty nested group back in.
    title.click();
    await flush();
    const freshNested=historyContent.querySelector<HTMLDetailsElement>('details[data-t3-tool-group="nested-group"]')!;
    assert.ok(freshNested&&freshNested!==nestedDetails);
    const nestedParent=freshNested.parentElement!;
    h.deliver([{type:'childList',target:historyContent,addedNodes:Array.from(historyContent.children),removedNodes:[nestedDetails]} as unknown as MutationRecord]);
    await flush();

    assert.ok(nestedParent.querySelector('details[data-t3-tool-group="nested-group"]')===nestedDetails,'presentation restores retained open nested group');
    assert.equal(nestedDetails.open,true);
    h.deliver([{type:'childList',target:nestedParent,addedNodes:[nestedDetails],removedNodes:[freshNested]} as unknown as MutationRecord]);
    await flush();

    assert.equal(nestedAttempts,2);
    assert.match(nestedDetails.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Nested step one/);
    assert.match(nestedDetails.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Nested step two/);
  }finally{h.dispose();}
});

test('reattaching the same open history element remounts cleanly after scroll away and back',async()=>{
  const body=historyFixture().body.replace('Checking.','Scrolled history.');
  const presented=presentToolGroups(body),ref=presented.groups[0].ref,canonical=canonicalToolGroup(presented,ref)!;
  const h=createHarness(blockMarkup('box-scroll',ref),key=>key===ref?canonical:undefined);
  try{
    const block=h.root.getElementById('box-scroll')!;
    const title=block.querySelector<HTMLElement>('.callout-title')!;
    const details=block.querySelector<HTMLDetailsElement>('details')!;

    title.click();
    await flush();
    assert.equal(details.open,true);
    assert.equal(h.counts().mounts,1);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Scrolled history\./);

    // Scroll away: detach the expanded block while keeping the same open details element.
    block.remove();
    h.deliver([{type:'childList',target:h.content,addedNodes:[],removedNodes:[block]} as unknown as MutationRecord]);
    await flush();
    assert.equal(h.counts().disposals,1);
    assert.equal(details.open,true);

    // Reset placeholder text before reattaching to confirm remount renders fresh content.
    details.querySelector('.send-to-t3-tool-group-content')!.innerHTML='<p>Loading history…</p>';

    // Scroll back: reattach the same block with the same already-open history element.
    h.content.append(block);
    h.deliver([{type:'childList',target:h.content,addedNodes:[block],removedNodes:[]} as unknown as MutationRecord]);
    await flush();
    assert.ok(block.querySelector('details')===details,'same open history element is reattached');
    assert.equal(details.open,true);
    assert.equal(h.counts().mounts,2);
    assert.match(details.querySelector('.send-to-t3-tool-group-content')!.textContent!,/Scrolled history\./);

    // Collapsing after reattach disposes cleanly.
    title.click();
    await flush();
    assert.equal(details.open,false);
    assert.equal(h.counts().disposals,2);
  }finally{h.dispose();}
});

test('document observer does not watch data-t3-tool-ref globally',()=>{
  assert.equal((OBSERVED_ATTRIBUTES as readonly string[]).includes('data-t3-tool-ref'),false);
});
