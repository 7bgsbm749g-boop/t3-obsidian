import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {ResponseHeightGuard,responseHeightProperty} from '../src/responses/response-height';
import {heightFixture} from './fixtures/response-height';
import {EditorView} from '@codemirror/view';
import {StateEffect} from '@codemirror/state';

const display='> [!t3-progress]+ Working <span data-t3-fold="thread:active"></span>\n> Growing response';

test('a disappearing native widget cannot clamp the viewport to a temporary bottom',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view),selection=h.cm.state.selection;
  guard.begin(display);h.rendered(false);h.height(6500);guard.changed();h.advance(900);
  assert.equal(h.scroller.scrollTop,7000);assert.equal(h.scroller.scrollHeight,10000);assert.equal(h.guarded(),true);
  h.rendered(true);h.height(10600);guard.changed();h.advance(700);
  assert.equal(h.guarded(),false);assert.equal(h.scroller.scrollTop,7000);assert.equal(h.scroller.scrollHeight,10600);assert.equal(h.cm.state.selection,selection);assert.equal(h.jobs.size,0);
});

test('manual scrolling stays free while an incomplete native render retains its height',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);guard.begin(display);h.rendered(false);h.height(6500);
  h.scroller.scrollTop=6200;guard.changed();h.advance(700);assert.equal(h.scroller.scrollTop,6200);
  h.scroller.scrollTop=7400;h.rendered(true);h.height(11000);guard.changed();h.advance(700);
  assert.equal(h.scroller.scrollTop,7400);assert.equal(h.guarded(),false);
});

test('an empty native viewport is recovered without scrolling or moving the selection',()=>{
  const h=heightFixture('Ordinary retained text'),guard=new ResponseHeightGuard(h.view),selection=h.cm.state.selection;let reveals=0;
  guard.begin(display);h.rendered(false);h.height(6500);
  h.cm.onDispatch=(spec:any)=>{if(spec.effects?.value?.range){reveals++;h.rendered(true);h.height(11000);guard.changed();}};
  h.advance(1400);assert.ok(reveals>0);assert.equal(h.scroller.scrollTop,7000);assert.equal(h.cm.state.selection,selection);assert.equal(h.guarded(),false);
  // The installed dormant handler must leave normal explicit scroll requests
  // available to CodeMirror after the guard has finished.
  const handlers=h.cm.state.facet(EditorView.scrollHandler),effect=EditorView.scrollIntoView(0,{y:'end',yMargin:8});
  assert.ok(handlers.every((handler:any)=>handler(h.cm,(effect.value as any).range,effect.value)===false));
});

test('guarded updates map the viewport through earlier growth and suppress only their own target',()=>{
  const h=heightFixture('Before and after'),guard=new ResponseHeightGuard(h.view);h.cm.viewport.from=12;
  const changes=h.cm.state.changes({from:0,insert:'A much longer earlier response. '});
  const effect=guard.begin(display,changes)!;
  assert.equal((effect.value as any).range.head,changes.mapPos(12,-1));
  const handlers=h.cm.state.facet(EditorView.scrollHandler),range=(effect.value as any).range;
  assert.ok(handlers.every((handler:any)=>handler(h.cm,range,{...effect.value as any,y:'end',yMargin:8})===false));
  assert.ok(handlers.some((handler:any)=>handler(h.cm,range,effect.value)===true));
  guard.clear();
  h.advance(6000);
  assert.ok(handlers.some((handler:any)=>handler(h.cm,range,effect.value)===true),'a delayed own request must remain suppressed after cancellation');
  assert.ok(handlers.every((handler:any)=>handler(h.cm,range,{...effect.value as any,xMargin:0})===false),'an ordinary request at the same source position must pass through');
});

test('background parsing and overlapping updates must settle before releasing the floor',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);guard.begin(display);h.parsing(true);h.advance(900);assert.equal(h.guarded(),true);
  h.height(12000);guard.begin(display+'\n> More output');assert.equal(h.style.getPropertyValue(responseHeightProperty),'12000px');
  h.parsing(false);h.advance(300);assert.equal(h.guarded(),true);h.advance(400);assert.equal(h.guarded(),false);
});

test('a shorter active projection keeps protection until its real smaller height settles',()=>{
  const h=heightFixture('Before\n\nA long response\n\nAfter'),guard=new ResponseHeightGuard(h.view);
  guard.begin(display);h.rendered(false);h.height(6500);assert.equal(h.guarded(),true);
  const changes=h.cm.state.changes({from:8,to:24,insert:''});
  guard.begin(display,changes);assert.equal(h.guarded(),true);
  assert.equal(h.scroller.scrollTop,7000);assert.equal(h.scroller.scrollHeight,10000);
  h.rendered(true);guard.changed();h.advance(700);
  assert.equal(h.guarded(),false);assert.equal(h.jobs.size,0);
  assert.equal(h.style.getPropertyValue(responseHeightProperty),'');
});

test('a shorter status cannot expose a false native bottom between stream frames',()=>{
  const h=heightFixture('inProgress'),guard=new ResponseHeightGuard(h.view);
  const changes=h.cm.state.changes({from:0,to:10,insert:'completed'});
  guard.begin(display,changes);h.rendered(false);h.height(6500);guard.changed();h.advance(900);
  assert.equal(h.guarded(),true);assert.equal(h.scroller.scrollTop,7000);assert.equal(h.scroller.scrollHeight,10000);
  h.rendered(true);h.height(10000);guard.changed();h.advance(700);
  assert.equal(h.guarded(),false);assert.equal(h.scroller.scrollTop,7000);
});

test('a virtualized widget does not cause unlimited polling and later DOM work can release its guard',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);guard.begin(display);h.rendered(false);h.height(6500);h.advance(6000);
  assert.equal(h.jobs.size,0);assert.equal(h.guarded(),true);assert.equal(h.scroller.scrollTop,7000);
  h.rendered(true);h.height(10500);guard.changed();h.advance(700);assert.equal(h.guarded(),false);assert.equal(h.jobs.size,0);
});

test('manual reading elsewhere supplies the next viewport target without revealing an offscreen response',()=>{
  const h=heightFixture('Before and after'),guard=new ResponseHeightGuard(h.view);guard.begin(display);h.rendered(false);
  h.cm.viewport={from:3,to:7};let reveals=0;h.cm.onDispatch=()=>reveals++;
  h.advance(6000);assert.equal(reveals,0);assert.equal(h.jobs.size,0);
  assert.equal((guard.begin(display)!.value as any).range.head,3);
  guard.clear();
});

test('native editor reconfiguration does not lose suppression for later viewport-only requests',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);guard.begin(display);
  h.cm.dispatch({effects:StateEffect.reconfigure.of([])});assert.equal(h.cm.state.facet(EditorView.scrollHandler).length,0);
  const effect=guard.begin(display)!;
  assert.ok(h.cm.state.facet(EditorView.scrollHandler).some((handler:any)=>handler(h.cm,(effect.value as any).range,effect.value)));
  guard.clear();
});

test('completion, note/mode changes, resize, disconnection and disposal release the temporary minimum',()=>{
  for(const change of ['completion','file','reading','source','width','height','disconnected','dispose']){
    const h=heightFixture(),guard=new ResponseHeightGuard(h.view);guard.begin(display);assert.equal(h.guarded(),true);
    if(change==='completion')guard.begin('Completed answer');
    if(change==='file')h.view.file={path:'Another note.md'};
    if(change==='reading')h.mode('preview');
    if(change==='source')h.live(false);
    if(change==='width')h.scroller.clientWidth=400;
    if(change==='height')h.scroller.clientHeight=400;
    if(change==='disconnected')h.content.isConnected=false;
    if(change==='dispose')guard.clear();
    h.advance(100);assert.equal(h.guarded(),false,change);assert.equal(h.style.getPropertyValue(responseHeightProperty),'',change);assert.equal(h.jobs.size,0,change);
  }
});

test('clearing the guard does not remove a height variable that a later owner set',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);
  guard.begin(display);h.style.setProperty(responseHeightProperty,'24000px');guard.clear();assert.equal(h.style.getPropertyValue(responseHeightProperty),'24000px');
});

test('Reading and documents without a retained active response do not acquire a height guard',()=>{
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);h.mode('preview');guard.begin(display);assert.equal(h.guarded(),false);
  h.mode('source');guard.begin('Ordinary note text');assert.equal(h.guarded(),false);assert.equal(h.jobs.size,0);
});

test('native title and scroller space remains in the floor without growing on repeated updates',()=>{
  const h=heightFixture('Retained text',108),guard=new ResponseHeightGuard(h.view);
  for(let i=0;i<4;i++){guard.begin(display);assert.equal(h.style.getPropertyValue(responseHeightProperty),'10108px');}
  h.rendered(false);h.height(6500);h.advance(900);
  assert.equal(h.scroller.scrollHeight,10108);assert.equal(h.scroller.scrollTop,7000);
  h.rendered(true);h.height(11000);guard.begin(display);
  assert.equal(h.style.getPropertyValue(responseHeightProperty),'11108px');guard.clear();assert.equal(h.jobs.size,0);
});


test('a short document does not turn unused viewport space into a growing scroll floor',()=>{
  const h=heightFixture('Short note',108),guard=new ResponseHeightGuard(h.view);h.height(300);
  guard.begin(display);assert.equal(h.style.getPropertyValue(responseHeightProperty),'600px');
  h.height(400);guard.begin(display);assert.equal(h.style.getPropertyValue(responseHeightProperty),'600px');
  h.height(700);guard.begin(display);assert.equal(h.style.getPropertyValue(responseHeightProperty),'808px');guard.clear();
});

test('the stylesheet gives the height spacer the height of the guard and disables scroll anchoring without !important',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  assert.match(css,new RegExp(`\\.cm-scroller > \\.send-to-t3-response-height-spacer \\{[^}]*height: var\\(${responseHeightProperty}\\)`));
  assert.doesNotMatch(css,/\.callout\[data-callout="t3-progress"\]\s*\{[^}]*overflow-anchor:\s*none;/);
  assert.match(css,/\.cm-scroller\[data-t3-response-height-guard="true"\],\s*\.cm-content\[data-t3-response-height-guard="true"\]\s*\{\s*overflow-anchor:\s*none;\s*\}/);
  assert.doesNotMatch(css,/!important/);
});

test('height guard holds while open tool groups, images, or HTML embeds inside the active fold hydrate, and releases within a bounded timeout',()=>{
  for(const kind of ['tool','image','img-decode','html'] as const){
    const h=heightFixture(),guard=new ResponseHeightGuard(h.view);
    const {document}=parseHTML('<html><body><div class="callout" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="thread:active"></span></div><div class="callout-content"></div></div></body></html>');
    const fold=document.querySelector('.callout') as any;
    fold.getBoundingClientRect=()=>({height:8000,top:100-h.scroller.scrollTop,bottom:8100-h.scroller.scrollTop});
    const content=fold.querySelector('.callout-content')!;
    if(kind==='tool'){
      content.innerHTML='<details open data-t3-tool-ref="ref-2" data-t3-tool-loading="true"><summary>Working</summary><div class="send-to-t3-tool-group-content"></div></details>';
    }else if(kind==='image'){
      content.innerHTML='<div class="send-to-t3-image-result"><p>Loading image…</p></div>';
    }else if(kind==='img-decode'){
      content.innerHTML='<div class="send-to-t3-image-result"><button class="send-to-t3-image-open"><img src="blob:synthetic"></button></div>';
      (content.querySelector('img') as any).complete=false;
    }else{
      content.innerHTML='<div class="send-to-t3-html-result" data-t3-html-state="loading"></div>';
    }
    h.scroller.querySelectorAll=(selector:string)=>!selector.includes('is-collapsed')?[fold]:[];

    guard.begin(display);
    h.advance(900);
    assert.equal(h.guarded(),true,`${kind} keeps height guard active while loading`);

    // Finish hydrating before the bounded async hold expires.
    if(kind==='tool'){
      const details=content.querySelector('details')!;
      details.removeAttribute('data-t3-tool-loading');
      details.setAttribute('data-t3-tool-settled','ref-2');
      details.querySelector('.send-to-t3-tool-group-content')!.innerHTML='<div class="send-to-t3-tool">Done</div>';
    }else if(kind==='image'){
      content.querySelector('.send-to-t3-image-result')!.innerHTML='<button class="send-to-t3-image-open"><img src="blob:synthetic"></button>';
    }else if(kind==='img-decode'){
      (content.querySelector('img') as any).complete=true;
    }else{
      content.querySelector('.send-to-t3-html-result')!.setAttribute('data-t3-html-state','ready');
    }
    h.advance(300);
    assert.equal(h.guarded(),false,`${kind} releases cleanly once hydrated`);
    assert.equal(h.jobs.size,0);
  }

  // Bounded release: even if an async child stays stuck loading forever, the spacer releases cleanly.
  const h=heightFixture(),guard=new ResponseHeightGuard(h.view);
  const {document}=parseHTML('<html><body><div class="callout" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="thread:active"></span></div><div class="callout-content"><div class="send-to-t3-image-result"><p>Loading image…</p></div></div></div></body></html>');
  const fold=document.querySelector('.callout') as any;
  fold.getBoundingClientRect=()=>({height:8000,top:100-h.scroller.scrollTop,bottom:8100-h.scroller.scrollTop});
  h.scroller.querySelectorAll=(selector:string)=>!selector.includes('is-collapsed')?[fold]:[];
  guard.begin(display);
  h.advance(1500);
  assert.equal(h.guarded(),true,'holds during async window');
  h.advance(1500);
  assert.equal(h.guarded(),false,'releases within bounded timeout so spacer never sticks');
  assert.equal(h.jobs.size,0);
});
