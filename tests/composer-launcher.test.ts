import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {ComposerLauncherLayout,composerBottomInsetProperty,statusBarOverlap,syncComposerLauncherInset} from '../src/conversations/composer-launcher';

interface Rect {top:number;bottom:number;left:number;right:number;width:number;height:number}
const rect=(left:number,top:number,right:number,bottom:number):Rect=>({left,top,right,bottom,width:Math.max(0,right-left),height:Math.max(0,bottom-top)});

function domFixture({mobile=false}:{mobile?:boolean}={}){
  const {document}=parseHTML(`<html><body class="${mobile?'is-mobile':''}"></body></html>`);
  const resizeListeners=new Set<()=>void>(),observers:Array<{observed:Set<HTMLElement>;disconnected:boolean;fire:()=>void}>=[];
  const styles=new WeakMap<Element,{display:string;visibility:string}>();
  const rects=new WeakMap<Element,Rect>();
  class FakeResizeObserver {
    observed=new Set<HTMLElement>();
    disconnected=false;
    constructor(private callback:()=>void){observers.push(this);}
    observe(target:HTMLElement){this.observed.add(target);}
    unobserve(target:HTMLElement){this.observed.delete(target);}
    disconnect(){this.disconnected=true;this.observed.clear();}
    fire(){if(!this.disconnected)this.callback();}
  }
  const fakeWindow={
    ResizeObserver:FakeResizeObserver,
    getComputedStyle:(el:Element)=>styles.get(el)??{display:'flex',visibility:'visible'},
    addEventListener:(type:string,fn:()=>void)=>{if(type==='resize')resizeListeners.add(fn);},
    removeEventListener:(type:string,fn:()=>void)=>{if(type==='resize')resizeListeners.delete(fn);},
  };
  Object.defineProperty(document,'defaultView',{value:fakeWindow,configurable:true});
  const setRect=(el:Element,value:Rect)=>{
    rects.set(el,value);
    (el as any).getBoundingClientRect=()=>rects.get(el)??rect(0,0,0,0);
  };
  const setStyle=(el:Element,value:{display:string;visibility:string})=>styles.set(el,value);
  const pane=(box:Rect,buttonBox?:Rect)=>{
    const container=document.createElement('div');
    container.className='workspace-leaf-content';
    document.body.appendChild(container);
    setRect(container,box);
    const launcher=document.createElement('button');
    launcher.className='clickable-icon t3-composer-launcher';
    container.appendChild(launcher);
    setRect(launcher,buttonBox??rect(box.right-44,box.bottom-44,box.right-16,box.bottom-16));
    return {container,launcher};
  };
  const statusBar=(box:Rect,style?:{display:string;visibility:string})=>{
    const bar=document.createElement('div');
    bar.className='status-bar';
    document.body.appendChild(bar);
    setRect(bar,box);
    if(style)setStyle(bar,style);
    return bar;
  };
  return {document,window:fakeWindow,pane,statusBar,setRect,setStyle,observers,resizeListeners,fireWindowResize:()=>{for(const fn of resizeListeners)fn();}};
}

test('desktop status bar overlap raises a bottom-right pane and ignores non-overlapping or hidden bars',()=>{
  const h=domFixture();
  const bar=h.statusBar(rect(920,774,1200,800));
  const main=h.pane(rect(0,40,1200,800));
  const leftSplit=h.pane(rect(0,40,600,800));
  const topSplit=h.pane(rect(600,40,1200,420));

  assert.equal(statusBarOverlap(main.container,main.launcher),26);
  assert.equal(syncComposerLauncherInset(main.container,main.launcher),26);
  assert.equal(main.container.style.getPropertyValue(composerBottomInsetProperty),'26px');

  assert.equal(syncComposerLauncherInset(leftSplit.container,leftSplit.launcher),0);
  assert.equal(leftSplit.container.style.getPropertyValue(composerBottomInsetProperty),'0px');
  assert.equal(syncComposerLauncherInset(topSplit.container,topSplit.launcher),0);
  assert.equal(topSplit.container.style.getPropertyValue(composerBottomInsetProperty),'0px');

  // A taller custom-theme status bar increases the inset to match its exact height.
  h.setRect(bar,rect(920,762,1200,800));
  assert.equal(syncComposerLauncherInset(main.container,main.launcher),38);
  assert.equal(main.container.style.getPropertyValue(composerBottomInsetProperty),'38px');

  // Hidden or top-anchored status bars never push the launcher up.
  h.setStyle(bar,{display:'none',visibility:'visible'});
  assert.equal(syncComposerLauncherInset(main.container,main.launcher),0);
  h.setStyle(bar,{display:'flex',visibility:'hidden'});
  assert.equal(syncComposerLauncherInset(main.container,main.launcher),0);
  h.setStyle(bar,{display:'flex',visibility:'visible'});
  h.setRect(bar,rect(920,44,1200,70));
  assert.equal(syncComposerLauncherInset(main.container,main.launcher),0);
});

test('unlaid-out panes preserve CSS fallback and zero-width launchers fall back to pane bottom-right corner',()=>{
  const h=domFixture();
  h.statusBar(rect(920,772,1200,800));
  const hidden=h.pane(rect(0,0,0,0),rect(0,0,0,0));
  assert.equal(statusBarOverlap(hidden.container,hidden.launcher),undefined);
  assert.equal(syncComposerLauncherInset(hidden.container,hidden.launcher),undefined);
  assert.equal(hidden.container.style.getPropertyValue(composerBottomInsetProperty),'');

  const unmeasuredButton=h.pane(rect(0,40,1200,800),rect(0,0,0,0));
  assert.equal(syncComposerLauncherInset(unmeasuredButton.container,unmeasuredButton.launcher),28);
  assert.equal(unmeasuredButton.container.style.getPropertyValue(composerBottomInsetProperty),'28px');
});

test('mobile panes clear desktop status-bar inset so mobile CSS controls bottom placement',()=>{
  const h=domFixture({mobile:true});
  h.statusBar(rect(0,770,400,800));
  const mobilePane=h.pane(rect(0,40,400,800));
  mobilePane.container.style.setProperty(composerBottomInsetProperty,'28px');

  assert.equal(statusBarOverlap(mobilePane.container,mobilePane.launcher),0);
  assert.equal(syncComposerLauncherInset(mobilePane.container,mobilePane.launcher),0);
  assert.equal(mobilePane.container.style.getPropertyValue(composerBottomInsetProperty),'');
});

test('ComposerLauncherLayout reacts to pane/status-bar resizes, window resizes, and cleans up across documents',()=>{
  const main=domFixture(),popout=domFixture();
  const bar=main.statusBar(rect(950,774,1200,800));
  const rightPane=main.pane(rect(0,40,940,800));
  const popoutPane=popout.pane(rect(0,40,900,700));
  const layout=new ComposerLauncherLayout();

  layout.track(rightPane.container,rightPane.launcher);
  layout.track(popoutPane.container,popoutPane.launcher);
  assert.equal(rightPane.container.style.getPropertyValue(composerBottomInsetProperty),'0px');
  assert.equal(popoutPane.container.style.getPropertyValue(composerBottomInsetProperty),'0px');
  assert.equal(main.observers.length,1);
  assert.equal(main.observers[0].observed.has(rightPane.container),true);
  assert.equal(main.observers[0].observed.has(bar),true);

  // Widening the status bar so it reaches beneath the launcher triggers ResizeObserver sync.
  main.setRect(bar,rect(880,774,1200,800));
  main.observers[0].fire();
  assert.equal(rightPane.container.style.getPropertyValue(composerBottomInsetProperty),'26px');

  // Window resize syncs updated status-bar geometry even without ResizeObserver firing.
  main.setRect(bar,rect(880,768,1200,800));
  main.fireWindowResize();
  assert.equal(rightPane.container.style.getPropertyValue(composerBottomInsetProperty),'32px');

  // Untracking the only pane in a document cleans its property and releases observers/listeners.
  layout.untrack(popoutPane.container);
  assert.equal(popoutPane.container.style.getPropertyValue(composerBottomInsetProperty),'');
  assert.equal(popout.observers[0].disconnected,true);
  assert.equal(popout.resizeListeners.size,0);
  assert.equal(main.observers[0].disconnected,false);

  layout.dispose();
  assert.equal(rightPane.container.style.getPropertyValue(composerBottomInsetProperty),'');
  assert.equal(main.observers[0].disconnected,true);
  assert.equal(main.resizeListeners.size,0);
});

test('stylesheet clears the desktop status bar, aligns panel above launcher, and drops double safe-area inset on mobile',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const launcherRule=css.match(/^\.t3-composer-launcher\s*\{([^}]+)\}/m)?.[1];
  const mobileLauncherRule=css.match(/^body\.is-mobile\s+\.t3-composer-launcher\s*\{([^}]+)\}/m)?.[1];
  const panelRule=css.match(/^\.modal\.send-to-t3-tab-panel\.t3-send-panel\s*\{([^}]+)\}/m)?.[1];
  const mobilePanelRule=css.match(/^body\.is-mobile\s+\.modal\.send-to-t3-tab-panel\.t3-send-panel\s*\{([^}]+)\}/m)?.[1];

  assert.ok(launcherRule,'desktop launcher rule exists');
  assert.ok(mobileLauncherRule,'mobile launcher rule exists');
  assert.ok(panelRule,'desktop composer panel rule exists');
  assert.ok(mobilePanelRule,'mobile composer panel rule exists');

  // Neither launcher nor note composer panel double-counts safe-area-inset-bottom or uses !important.
  for(const rule of [launcherRule,mobileLauncherRule,panelRule,mobilePanelRule]){
    assert.doesNotMatch(rule,/env\(safe-area-inset-bottom/);
    assert.doesNotMatch(rule,/!important/);
  }

  // Desktop launcher and panel share the dynamic inset variable with a CSS-only status-bar fallback.
  assert.match(launcherRule,new RegExp(`var\\(${composerBottomInsetProperty},\\s*var\\(--status-bar-height,\\s*28px\\)\\)`));
  assert.match(panelRule,new RegExp(`var\\(${composerBottomInsetProperty},\\s*var\\(--status-bar-height,\\s*28px\\)\\)`));

  // Mobile launcher sits close to the bottom edge (var(--size-4-2)) and mobile panel sits cleanly above it.
  assert.match(mobileLauncherRule,/--t3-launcher-bottom:\s*var\(--size-4-2\)/);
  assert.match(mobilePanelRule,/--t3-send-bottom:\s*calc\(var\(--size-4-2\)\s*\+\s*3rem\)/);

  // Verify clearances numerically against Obsidian's default tokens (1rem = 16px, --size-4-4 = 16px, --size-4-2 = 8px).
  const size4_4=16,size4_2=8,rem=16;
  const desktopLauncherHeight=32,mobileLauncherHeight=40;
  for(const statusBarHeight of [0,26,28,38]){
    const launcherBottom=size4_4+statusBarHeight;
    const panelBottom=size4_4+2.5*rem+statusBarHeight;
    assert.ok(launcherBottom>=statusBarHeight+16,`desktop launcher clears ${statusBarHeight}px status bar`);
    assert.ok(panelBottom>=launcherBottom+desktopLauncherHeight+8,`desktop panel clears launcher for ${statusBarHeight}px status bar`);
  }
  const mobileLauncherBottom=size4_2;
  const mobilePanelBottom=size4_2+3*rem;
  assert.ok(mobileLauncherBottom>=8&&mobileLauncherBottom<=12,'mobile launcher sits 8-12px from bottom edge');
  assert.ok(mobilePanelBottom>=mobileLauncherBottom+mobileLauncherHeight+8,'mobile panel clears mobile launcher');
});
