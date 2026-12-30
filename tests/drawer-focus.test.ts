import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {drawerFocusClass,markDrawerFocus} from '../src/conversations/drawer-focus';

function fixture(){
  const {document,Event}=parseHTML('<!doctype html><html><body><div class="workspace-drawer"><div id="composer"><textarea></textarea><button></button></div></div></body></html>') as any;
  const composer=document.querySelector('#composer'),drawer=document.querySelector('.workspace-drawer');
  const send=(type:string,relatedTarget:unknown=null)=>{const event=new Event(type,{bubbles:true});Object.defineProperty(event,'relatedTarget',{value:relatedTarget});composer.querySelector('textarea').dispatchEvent(event);};
  return {document,composer,send,marked:()=>drawer.classList.contains(drawerFocusClass)};
}

test('the sidebar is marked while its composer has focus',()=>{
  const h=fixture();markDrawerFocus(h.composer);
  assert.equal(h.marked(),false);
  h.send('focusin');assert.equal(h.marked(),true);
  h.send('focusout',h.composer.querySelector('button'));assert.equal(h.marked(),true,'focus moved within the composer');
  h.send('focusout');assert.equal(h.marked(),false);
});

test('closing a focused composer removes the mark and stops watching',()=>{
  const h=fixture(),stop=markDrawerFocus(h.composer);
  h.send('focusin');stop();assert.equal(h.marked(),false);
  h.send('focusin');assert.equal(h.marked(),false);
});

test('a composer outside a sidebar is left alone',()=>{
  const h=fixture();h.document.body.append(h.composer);markDrawerFocus(h.composer);
  assert.doesNotThrow(()=>h.send('focusin'));assert.equal(h.marked(),false);
});
