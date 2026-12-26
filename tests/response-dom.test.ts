import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {reconcileResponseDOM} from '../src/responses/response-dom';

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
