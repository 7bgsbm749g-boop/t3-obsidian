import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {reconcileResponseDOM} from '../src/responses/response-dom';
import {responseActivityRow} from '../src/responses/response-activity';

class Element {
  tagName='STRONG';attrs=new Map<string,string>();childNodes=[];children=[];firstChild=null;
  get attributes(){return [...this.attrs].map(([name,value])=>({name,value}));}
  isEqualNode(){return false;}
  hasAttribute(name:string){return this.attrs.has(name);}
  getAttribute(name:string){return this.attrs.get(name)??null;}
  removeAttribute(name:string){this.attrs.delete(name);}
  setAttribute(name:string,value:string){this.attrs.set(name,value);}
  toggleAttribute(name:string,value:boolean){if(value)this.attrs.set(name,'');else this.attrs.delete(name);}
}
test('token reconciliation preserves client animation phase and removes obsolete rendered attributes',()=>{
  const current=new Element(),incoming=new Element();
  for(const [name,value] of [['data-t3-shine','true'],['style','--send-to-t3-shine-state: running;'],['title','old'],['data-old','old']])current.setAttribute(name,value);
  incoming.setAttribute('title','new');
  reconcileResponseDOM(current as any,incoming as any);
  assert.equal(current.getAttribute('data-t3-shine'),'true');
  assert.equal(current.getAttribute('style'),'--send-to-t3-shine-state: running;');assert.equal(current.getAttribute('title'),'new');assert.equal(current.hasAttribute('data-old'),false);
  current.setAttribute('style','color: red; --send-to-t3-shine-state: running;');
  reconcileResponseDOM(current as any,incoming as any);assert.equal(current.hasAttribute('style'),false,'Unrelated rendered styles still reconcile');
});

test('an unchanged compact reference keeps its already expanded canonical children',()=>{
  const current=new Element(),incoming=new Element();current.tagName=incoming.tagName='DETAILS';
  current.setAttribute('data-t3-tool-ref','same-content-hash');incoming.setAttribute('data-t3-tool-ref','same-content-hash');
  current.setAttribute('open','');current.setAttribute('data-loaded','retained');
  reconcileResponseDOM(current as any,incoming as any);
  assert.equal(current.hasAttribute('data-loaded'),true);assert.equal(current.hasAttribute('open'),true);
  incoming.setAttribute('data-t3-tool-ref','changed-hash');reconcileResponseDOM(current as any,incoming as any);
  assert.equal(current.getAttribute('data-t3-tool-ref'),'changed-hash');assert.equal(current.hasAttribute('data-loaded'),false);
});

test('an open tool group keeps its rendered content when a newer compact ref arrives, while a closed group clears',()=>{
  const {document}=parseHTML('<html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<details class="send-to-t3-tool-group" data-t3-tool-group="batch-1" data-t3-tool-summary="Ran 1 command" data-t3-tool-ref="ref-1" data-t3-tool-settled="ref-1" open><summary>Ran 1 command</summary><div class="send-to-t3-tool-group-content"><div class="send-to-t3-tool" data-t3-tool-key="t1">First tool</div></div></details>';
  const details=current.querySelector('details')!,summary=details.querySelector('summary')!,existingRow=details.querySelector('.send-to-t3-tool')!;
  incoming.innerHTML='<details class="send-to-t3-tool-group" data-t3-tool-group="batch-1" data-t3-tool-summary="Ran 2 commands" data-t3-tool-ref="ref-2"><summary>Ran 2 commands</summary><div class="send-to-t3-tool-group-content"></div></details>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('details')===details);
  assert.equal(details.hasAttribute('open'),true);
  assert.equal(details.getAttribute('data-t3-tool-ref'),'ref-2');
  assert.equal(details.getAttribute('data-t3-tool-settled'),'ref-1');
  assert.ok(details.querySelector('summary')===summary);
  assert.equal(summary.textContent,'Ran 2 commands');
  assert.ok(details.querySelector('.send-to-t3-tool')===existingRow,'open tool group must keep rendered rows until reload');

  // Completed history groups keep content only for the same ref, never across a different reply ref.
  current.innerHTML='<details class="send-to-t3-response-history" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="h-1" open><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Reply X history</p></div></details>';
  const renderedHistory=current.querySelector('.send-to-t3-tool-group-content p')!;
  incoming.innerHTML='<details class="send-to-t3-response-history" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="h-1"><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Loading history…</p></div></details>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('.send-to-t3-tool-group-content p')===renderedHistory,'same history ref retains rendered body');
  incoming.innerHTML='<details class="send-to-t3-response-history" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="h-2"><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Loading history…</p></div></details>';
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('.send-to-t3-tool-group-content p')?.textContent,'Loading history…','different history ref must not retain another reply body');

  // Closed tool group does not retain stale children across a new ref.
  current.innerHTML='<details class="send-to-t3-tool-group" data-t3-tool-group="batch-1" data-t3-tool-summary="Ran 1 command" data-t3-tool-ref="ref-1"><summary>Ran 1 command</summary><div class="send-to-t3-tool-group-content"><div class="send-to-t3-tool" data-t3-tool-key="t1">Stale tool</div></div></details>';
  incoming.innerHTML='<details class="send-to-t3-tool-group" data-t3-tool-group="batch-1" data-t3-tool-summary="Ran 2 commands" data-t3-tool-ref="ref-2"><summary>Ran 2 commands</summary><div class="send-to-t3-tool-group-content"></div></details>';
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('.send-to-t3-tool-group-content')?.childNodes.length,0);
});

test('reconcileResponseDOM preserves hydrated thought and notification timestamps when their timestamp attribute is unchanged',()=>{
  const {document}=parseHTML('<html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<span class="send-to-t3-thought-time" data-t3-thought-at="1700000000000" title="Full thought time">10:13 PM</span><time class="send-to-t3-notification-time" data-t3-notification-at="1700000005000" title="Full note time">10:14 PM</time>';
  incoming.innerHTML='<span class="send-to-t3-thought-time" data-t3-thought-at="1700000000000"></span><time class="send-to-t3-notification-time" data-t3-notification-at="1700000005000"></time>';
  const thoughtTime=current.querySelector<HTMLElement>('.send-to-t3-thought-time')!,noteTime=current.querySelector<HTMLElement>('.send-to-t3-notification-time')!;
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('.send-to-t3-thought-time')===thoughtTime);
  assert.equal(thoughtTime.textContent,'10:13 PM');
  assert.equal(thoughtTime.title,'Full thought time');
  assert.ok(current.querySelector('.send-to-t3-notification-time')===noteTime);
  assert.equal(noteTime.textContent,'10:14 PM');
  assert.equal(noteTime.title,'Full note time');

  // A changed timestamp attribute clears the stale text so presentation formats the new time.
  incoming.innerHTML='<span class="send-to-t3-thought-time" data-t3-thought-at="1700000060000"></span><time class="send-to-t3-notification-time" data-t3-notification-at="1700000065000"></time>';
  reconcileResponseDOM(current,incoming);
  assert.equal(thoughtTime.getAttribute('data-t3-thought-at'),'1700000060000');
  assert.equal(thoughtTime.textContent,'');
  assert.equal(noteTime.getAttribute('data-t3-notification-at'),'1700000065000');
  assert.equal(noteTime.textContent,'');
});

test('reconcileResponseDOM preserves a rendered t3-image block against an incoming loading placeholder',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<p>Step 1</p><div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-hash-1" data-t3-image-state="ready"><button class="send-to-t3-image-open" aria-label="Open shot.png"><img src="blob:shot-1" alt="shot.png"></button></div>';
  const block=current.querySelector('[data-t3-image-key="img-hash-1"]')!;
  const img=current.querySelector('img')!;

  // Incoming callout update adds a tool step and resets the t3-image block to "Loading image…".
  incoming.innerHTML='<p>Step 1</p><p>Step 2</p><div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-hash-1" data-t3-image-state="loading"><p>Loading image…</p></div><p>Step 3</p>';
  reconcileResponseDOM(current,incoming);

  assert.equal(current.querySelector('[data-t3-image-key="img-hash-1"]'),block,'same t3-image container is kept in place');
  assert.equal(current.querySelector('img'),img,'exact same <img> node identity is preserved');
  assert.equal(img.getAttribute('src'),'blob:shot-1');
  assert.equal(block.getAttribute('data-t3-image-state'),'ready');
  assert.equal(current.textContent!.includes('Loading image…'),false,'zero Loading image… flashes');
  assert.equal(current.querySelectorAll('p').length,3);
});

test('reconcileResponseDOM replaces t3-image blocks when in error/loading state, key changes, or removed',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  // Error state is replaced by incoming mount.
  current.innerHTML='<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-1" data-t3-image-state="error"><p>Failed</p><button>Retry image</button></div>';
  const errored=current.firstElementChild!;
  incoming.innerHTML='<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-1" data-t3-image-state="loading"><p>Loading image…</p></div>';
  reconcileResponseDOM(current,incoming);
  assert.notEqual(current.firstElementChild,errored,'error state block is replaced cleanly');
  assert.equal(current.textContent,'Loading image…');

  // Loading state is also replaced by incoming ready block.
  const loadingEl=current.firstElementChild!;
  incoming.innerHTML='<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-1" data-t3-image-state="ready"><button class="send-to-t3-image-open" aria-label="Open a.png"><img src="blob:a" alt="a.png"></button></div>';
  reconcileResponseDOM(current,incoming);
  assert.notEqual(current.firstElementChild,loadingEl);
  const readyA=current.querySelector('img')!;

  // Different image key replaces cleanly.
  incoming.innerHTML='<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="img-2" data-t3-image-state="ready"><button class="send-to-t3-image-open" aria-label="Open b.png"><img src="blob:b" alt="b.png"></button></div>';
  reconcileResponseDOM(current,incoming);
  assert.notEqual(current.querySelector('img'),readyA);
  assert.equal(current.querySelector('[data-t3-image-key]')?.getAttribute('data-t3-image-key'),'img-2');

  // Removal from incoming stream deletes the block cleanly.
  incoming.innerHTML='<p>Done</p>';
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('[data-t3-image-key]'),null);
  assert.equal(current.textContent,'Done');
});

test('reconcileResponseDOM preserves unchanged loaded .internal-embed images and replaces changed or unloaded embeds',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<p><span class="internal-embed media-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png" alt="Screen"></span></p>';
  const embed=current.querySelector('.internal-embed')!;
  const img=current.querySelector('img')!;

  // Incoming update contains an unloaded embed placeholder with matching src and alt.
  incoming.innerHTML='<p><span class="internal-embed" src="captures/screen.png" alt="Screen"></span></p><p>More streaming text</p>';
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('.internal-embed'),embed,'unchanged loaded .internal-embed is preserved');
  assert.equal(current.querySelector('img'),img,'exact <img> inside .internal-embed is preserved');
  assert.equal(embed.classList.contains('is-loaded'),true);

  // Changed alt or src replaces the embed cleanly.
  incoming.innerHTML='<p><span class="internal-embed" src="captures/screen.png" alt="Updated caption"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.notEqual(current.querySelector('.internal-embed'),embed,'changed alt replaces the embed');
  assert.equal(current.querySelector('.internal-embed')?.getAttribute('alt'),'Updated caption');

  // Unloaded embed (no rendered <img>) is replaced by incoming embed.
  const unloaded=current.querySelector('.internal-embed')!;
  incoming.innerHTML='<p><span class="internal-embed is-loaded" src="captures/screen.png" alt="Updated caption"><img src="app://local/screen.png" alt="Updated caption"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.notEqual(current.querySelector('.internal-embed'),unloaded,'unloaded embed is replaced when incoming arrives');
  assert.ok(current.querySelector('img'));
});

test('reconcileResponseDOM replaces .internal-embed when the incoming img src changes while preserving same or unloaded incoming embeds',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<p><span class="internal-embed media-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png?100" alt="Screen"></span></p>';
  const embed=current.querySelector('.internal-embed')!;
  const img=current.querySelector('img')!;

  incoming.innerHTML='<p><span class="internal-embed media-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png?100" alt="Screen"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('.internal-embed')===embed,'same incoming img src preserves the embed');
  assert.ok(current.querySelector('img')===img,'same incoming img src preserves the img node');

  incoming.innerHTML='<p><span class="internal-embed media-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png?200" alt="Screen"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('.internal-embed')!==embed,'overwritten screenshot with new mtime src replaces the embed');
  assert.equal(current.querySelector('img')?.getAttribute('src'),'app://local/screen.png?200');
});

test('reconcileResponseDOM does not freeze markdown, canvas, pdf, or nested-img non-image embeds',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  for(const [cls,inner] of [
    ['markdown-embed','<div class="markdown-embed-content"><p>Old</p><img src="app://local/a.png"></div>'],
    ['canvas-embed','<img src="app://local/canvas.png">'],
    ['pdf-embed','<img src="app://local/page.png">'],
    ['','<div class="nested-content"><img src="app://local/nested.png"></div>'],
  ] as const){
    const current=document.createElement('div'),incoming=document.createElement('div');
    const classes=['internal-embed',cls,'is-loaded'].filter(Boolean).join(' ');
    current.innerHTML=`<p><span class="${classes}" src="Doc" alt="Doc">${inner}</span></p>`;
    const oldEmbed=current.querySelector('.internal-embed')!;
    incoming.innerHTML=`<p><span class="${classes}" src="Doc" alt="Doc"><p>Fresh</p></span></p>`;
    reconcileResponseDOM(current,incoming);
    assert.ok(current.querySelector('.internal-embed')!==oldEmbed,`non-image embed (${cls||'nested'}) is replaced instead of frozen`);
    assert.equal(current.textContent,'Fresh');
  }
});

test('reconcileResponseDOM replaces broken .internal-embed images while preserving loading and loaded images',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const current=document.createElement('div'),incoming=document.createElement('div');
  current.innerHTML='<p><span class="internal-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png?1" alt="Screen"></span></p>';
  const loadingImg=current.querySelector('img') as any;
  loadingImg.complete=false;loadingImg.naturalWidth=0;
  incoming.innerHTML='<p><span class="internal-embed" src="captures/screen.png" alt="Screen"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('img')===loadingImg,'in-progress image is still preserved');

  loadingImg.complete=true;loadingImg.naturalWidth=800;
  incoming.innerHTML='<p><span class="internal-embed" src="captures/screen.png" alt="Screen"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('img')===loadingImg,'loaded image with pixels is preserved');

  loadingImg.complete=true;loadingImg.naturalWidth=0;
  incoming.innerHTML='<p><span class="internal-embed image-embed is-loaded" src="captures/screen.png" alt="Screen"><img src="app://local/screen.png?1" alt="Screen"></span></p>';
  reconcileResponseDOM(current,incoming);
  assert.ok(current.querySelector('img')!==loadingImg,'broken image with complete=true and naturalWidth=0 is replaced for recovery');
});

test('reconciliation keeps the activity indicator button, icon and shine phase in place across updates',()=>{
  const {document}=parseHTML('<html><body></body></html>');
  const current=document.createElement('p'),incoming=document.createElement('p');
  current.innerHTML=responseActivityRow('Running cat','terminal','group-1');
  const button=current.querySelector('button.send-to-t3-response-activity')!;
  const icon=button.querySelector('[data-t3-tool-icon]')!;
  const svg=document.createElement('svg');icon.appendChild(svg);
  const label=button.querySelector('span:nth-child(2)')!;
  label.setAttribute('data-t3-shine','true');
  label.setAttribute('style','--send-to-t3-shine-state: running;');

  incoming.innerHTML=responseActivityRow('Running rg','terminal','group-2');
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('button.send-to-t3-response-activity'),button);
  assert.equal(button.getAttribute('data-t3-open-tool-group'),'group-2');
  assert.equal(icon.firstChild,svg);
  assert.equal(label.textContent,'Running rg');
  assert.equal(label.getAttribute('data-t3-shine'),'true');
  assert.equal(label.getAttribute('style'),'--send-to-t3-shine-state: running;');

  incoming.innerHTML=responseActivityRow('Thinking','brain');
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelector('button.send-to-t3-response-activity'),null);
  assert.equal(current.querySelector('span.send-to-t3-response-activity[role="status"]')?.textContent?.trim(),'Thinking');
});
