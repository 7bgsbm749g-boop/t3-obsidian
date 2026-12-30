import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {drawerFocusClass,markDrawerFocus} from '../src/conversations/drawer-focus';

function fixture(){
  const {document,Event}=parseHTML('<!doctype html><html><body><div class="workspace-drawer"><input id="search"><div id="composer"><textarea></textarea><button></button></div><div id="sibling"><textarea></textarea></div></div></body></html>') as any;
  const find=(selector:string)=>document.querySelector(selector),drawer=find('.workspace-drawer'),composer=find('#composer'),field=composer.querySelector('textarea');
  let active=document.body;Object.defineProperty(document,'activeElement',{get:()=>active,configurable:true});
  const send=(target:any,type:string,relatedTarget:unknown=null)=>{const event=new Event(type,{bubbles:true});Object.defineProperty(event,'relatedTarget',{value:relatedTarget});target.dispatchEvent(event);};
  return {document,composer,field,find,
    focus(target:any){active=target;send(target,'focusin');},
    blur(relatedTarget:unknown=null){active=document.body;send(field,'focusout',relatedTarget);},
    leaveApp(){send(field,'focusout');},
    marked:()=>drawer.classList.contains(drawerFocusClass)};
}

test('the sidebar is marked while its composer has focus',()=>{
  const h=fixture();markDrawerFocus(h.composer);
  assert.equal(h.marked(),false);
  h.focus(h.field);assert.equal(h.marked(),true);
  h.blur(h.composer.querySelector('button'));assert.equal(h.marked(),true,'focus moved within the composer');
  h.blur();assert.equal(h.marked(),false);
});

test('switching apps keeps the mark, because the composer is still the active element',()=>{
  const h=fixture();markDrawerFocus(h.composer);
  h.focus(h.field);h.leaveApp();assert.equal(h.marked(),true);
});

test('a composer removed without focusout gives up the mark when another field gets focus',()=>{
  const h=fixture();markDrawerFocus(h.composer);
  h.focus(h.field);h.composer.remove();
  h.focus(h.find('#search'));assert.equal(h.marked(),false);
});

test('closing a removed composer leaves the mark of the chat that has focus now',()=>{
  const h=fixture(),stop=markDrawerFocus(h.composer),sibling=h.find('#sibling');markDrawerFocus(sibling);
  h.focus(h.field);h.composer.remove();
  h.focus(sibling.querySelector('textarea'));assert.equal(h.marked(),true);
  stop();assert.equal(h.marked(),true);
});

test('closing a focused composer removes the mark and stops watching',()=>{
  const h=fixture(),stop=markDrawerFocus(h.composer);
  h.focus(h.field);stop();assert.equal(h.marked(),false);
  h.focus(h.field);assert.equal(h.marked(),false);
});

test('a composer outside a sidebar is left alone',()=>{
  const h=fixture();h.document.body.append(h.composer);markDrawerFocus(h.composer);
  assert.doesNotThrow(()=>h.focus(h.field));assert.equal(h.marked(),false);
});
