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
