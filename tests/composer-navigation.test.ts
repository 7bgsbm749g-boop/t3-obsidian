import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {installElementHelpers} from './dom-factories';
import {loadPlugin} from './plugin-fixture';

const defaults=['app:show-tab-switcher','switcher:open','app:go-back','app:go-forward'];
const ask='t-three-code:ask-agent';

async function fixture(initial:unknown=defaults,platform={}) {
  const {document,window}=parseHTML('<html><body class="is-mobile"><main></main></body></html>');
  installElementHelpers(window);
  const containerEl=document.querySelector('main')!;
  const registrations=new Map<string,any>(),storage=new Map<string,unknown>(),events=new Map<string,(key?:string)=>void>();
  const calls:unknown[][]=[],writes:string[][]=[];
  let order=initial,native=true;
  class Base {}
  class MarkdownView {
    file={path:'A.md'};
    containerEl=containerEl;
    editor={getSelection:()=>'selection'};
    getMode=()=>'source';
  }
  const view=new MarkdownView();
  const on=(name:string,callback:()=>void)=>events.set(name,callback);
  const vault={
    getConfig(key:string):unknown{assert.equal(key,'mobileNavbarCommands');return order;},
    setConfig(key:string,next:string[]){
      assert.equal(key,'mobileNavbarCommands');
      writes.push([...next]);order=next;events.get('config-changed')?.(key);
    },
    on,
  };
  const app={
    vault,hasNativeNavbar:()=>native,
    workspace:{getLeavesOfType:()=>[{view}],on,onLayoutReady:(fn:()=>void)=>fn()},
    loadLocalStorage:(key:string)=>storage.get(key),
    saveLocalStorage:(key:string,value:unknown)=>storage.set(key,value),
  };
  class Plugin {
    manifest={id:'t-three-code'};
    app=app;
    cleanups:Array<()=>void>=[];
    register(fn:()=>void){this.cleanups.push(fn);}
    registerEvent(){}
    addCommand(command:any){command.id=this.manifest.id+':'+command.id;registrations.set(command.id,command);return command;}
  }
  const api={Plugin,MarkdownView,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice:Base,
    Platform:{isMobile:true,isPhone:true,isIosApp:true,...platform},setIcon(){}};
  const module=await loadPlugin(api,{document});
  const start=()=>{
    const plugin=new module.exports.default();
    plugin.openAsk=(...args:unknown[])=>calls.push(args);
    plugin.installComposerButtons();
    return plugin;
  };
  return {start,view,app,writes,calls,command:()=>registrations.get(ask),
    launcher:()=>containerEl.querySelector<HTMLButtonElement>('.t3-composer-launcher'),
    layout:()=>events.get('layout-change')?.(),
    setNative(value:boolean){native=value;events.get('config-changed')?.('mobileNativeInterface');},
    setOrder(value:string[]){order=value;events.get('config-changed')?.('mobileNavbarCommands');}};
}

test('iPhone places Ask agent next to Search once and respects later removal',async()=>{
  const h=await fixture(Object.freeze([...defaults]));
  const first=h.start();
  assert.deepEqual(h.writes,[[...defaults.slice(0,2),ask,...defaults.slice(2)]]);
  assert.ok(!h.launcher());
  h.layout();h.setOrder([...defaults]);h.layout();
  for(const fn of first.cleanups)fn();
  h.start();
  assert.equal(h.writes.length,1);
  assert.ok(!h.launcher());
  h.setNative(false);
  assert.ok(h.launcher());
  h.setNative(true);
  assert.ok(!h.launcher());
  assert.equal(h.writes.length,1);
});

test('an existing position and custom order survive initialization and repeated layouts',async()=>{
  const custom=['third-party:one','app:go-forward','missing:command','switcher:open'];
  const existing=await fixture([...custom,ask]);
  existing.app.saveLocalStorage=()=>{throw Error('Storage full');};
  existing.start();existing.layout();
  assert.deepEqual(existing.writes,[]);
  assert.ok(!existing.launcher());
  const h=await fixture(custom);
  h.setNative(false);h.start();
  assert.ok(h.launcher());assert.deepEqual(h.writes,[]);
  h.setNative(true);h.layout();
  assert.ok(!h.launcher());
  assert.deepEqual(h.writes,[[...custom.slice(0,2),ask,...custom.slice(2)]]);
});

test('the native command toggles the active note and ignores hidden editor selections in reading view',async()=>{
  const h=await fixture([]),plugin=h.start(),command=h.command();
  assert.deepEqual(h.writes,[[ask]]);
  assert.equal(command.icon,'message-circle');
  assert.equal(command.allowPreview,true);
  const {editor,containerEl}=h.view;
  const run=(checking=false)=>command.editorCheckCallback(checking,editor,h.view);
  assert.equal(run(true),true);assert.equal(h.calls.length,0);
  run();
  assert.equal(h.calls[0][0],h.view.file);
  assert.equal(h.calls[0][1],'selection');
  const panel=containerEl.ownerDocument.createElement('div');
  containerEl.appendChild(panel);
  plugin.composerPanel={modalEl:panel,close:()=>panel.remove()};
  run();assert.equal(panel.isConnected,false);assert.equal(h.calls.length,1);
  h.view.getMode=()=>'preview';h.view.file={path:'B.md'};
  run();assert.equal(h.calls[1][1],'');assert.equal(h.calls[1][0],h.view.file);
  plugin.busy=true;assert.equal(run(),false);assert.equal(h.calls.length,2);
});

test('unsupported platforms, unavailable settings and rejected changes keep the floating launcher',async()=>{
  for(const platform of [{isPhone:false},{isIosApp:false},{isFoldable:true},{isIosApp:false,isMobile:false}]){
    const h=await fixture(defaults,platform);
    h.start();assert.deepEqual(h.writes,[]);assert.ok(h.launcher());
    h.launcher()!.click();assert.equal(h.calls.length,1);
  }
  for(const initial of [null,{},['valid',false]]){
    const h=await fixture(initial);
    h.start();assert.deepEqual(h.writes,[]);assert.ok(h.launcher());
  }
  for(const fail of [()=>{},()=>{throw Error('Unavailable');}]){
    const h=await fixture();
    h.app.vault.setConfig=fail;
    h.start();assert.ok(h.launcher());
  }
});

test('the iPhone panel and fallback launcher clear the native toolbar',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const rules=css.split('\n').filter(line=>line.startsWith('body.is-ios.is-phone.has-native-chrome:not(.has-native-bar)'));
  assert.ok(rules.some(rule=>rule.includes('--t3-launcher-bottom: calc(var(--native-toolbar-clearance,')));
  assert.ok(rules.some(rule=>rule.includes('--t3-send-bottom: calc(var(--native-toolbar-clearance,')));
  assert.ok(rules.some(rule=>rule.includes('.t3-composer-launcher ~ .modal')&&rule.includes('+ 3rem')));
});

test('the iPhone composer keeps a full-size tap target without the raised modal button',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const rule=css.match(/body\.is-ios\.is-phone \.t3-send-panel > :is\(\.modal-header-button, \.modal-close-button\)\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule,'cover the current and legacy Obsidian close controls');
  assert.match(rule,/--raised:\s*none/);
  assert.match(rule,/--icon-size:\s*16px/);
  assert.match(rule,/width:\s*var\(--touch-size-m, 44px\)/);
  assert.match(rule,/height:\s*var\(--touch-size-m, 44px\)/);
  assert.match(css,/\.t3-send-panel \.t3-send-context\s*\{[^}]*min-height:\s*var\(--touch-size-m, 44px\)[^}]*padding-inline-end:[^;]*--touch-size-m/);
  assert.match(css,/\.t3-send-panel\.t3-has-question-drawer > \.modal-header-button\s*\{\s*display:\s*none/);
});

test('the native iPhone composer clears the dismiss button above the keyboard and the dock when hidden',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const rule=[...css.matchAll(/body\.is-ios\.is-phone\.has-native-chrome:not\(\.has-native-bar\) \.modal\.send-to-t3-tab-panel\.t3-send-panel\s*\{([^}]+)\}/g)]
    .map(match=>match[1]).find(text=>text.includes('--keyboard-height'));
  assert.ok(rule,'respond to Obsidian keyboard height independently of focus');
  assert.match(rule,/--t3-keyboard-up:\s*max\(0, sign\(var\(--keyboard-height, 0px\) - 100px\)\)/);
  assert.match(rule,/--t3-dismiss-clearance:\s*calc\(max\(44px, var\(--native-button-size, 44px\)\) \+ 2 \* var\(--size-4-2\)\)/);
  assert.match(rule,/--t3-panel-bottom:\s*calc\(\(1 - var\(--t3-keyboard-up\)\) \* var\(--t3-send-bottom\) \+ var\(--t3-keyboard-up\) \* var\(--t3-dismiss-clearance\)\)/);
  assert.match(rule,/bottom:\s*var\(--t3-panel-bottom\)/);
  assert.doesNotMatch(rule,/inset-inline|width:/,'keep the normal composer margins');
});

test('the iPhone sidebar composer adds no bottom space to the room Obsidian keeps for its toolbar and keyboard',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const rule=css.match(/(body\.is-sidebar-web-view[^{]*)\{\s*margin-bottom:\s*0;?\s*\}/);
  assert.ok(rule,'drop the composer margin in the native phone sidebar');
  for(const selector of rule[1].split(',')){
    assert.match(selector,/\.has-native-chrome\.is-phone:not\(\.is-android\) \.workspace-drawer(?:\.is-docking)? \.t3-chat-composer/,'only where Obsidian pads the view itself');
  }
  assert.match(css,/^\.t3-chat-composer\s*\{[^}]*margin:[^;]*env\(safe-area-inset-bottom, 0px\)/m,'every other layout still clears the safe area');
});

test('without the native interface, the iPhone sidebar ends at the keyboard while its composer has focus',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const rules=css.split('\n').filter(line=>line.startsWith('body.is-ios.is-phone:not(.has-native-chrome) .workspace-drawer'));
  assert.ok(rules.some(rule=>rule.endsWith('.workspace-drawer .t3-chat-composer { margin-bottom: var(--size-4-2); }')));
  assert.ok(rules.some(rule=>/\.t3-composer-focused:not\(\.is-collapsed\) \.workspace-drawer-inner:focus-within \{ padding-bottom: max\(var\(--keyboard-height, 0px\),/.test(rule)));
  assert.ok(rules.some(rule=>/\.t3-composer-focused \.workspace-drawer-inner:focus-within :is\(\.workspace-drawer-header, \.workspace-drawer-tab-bar\) \{ display: none; \}/.test(rule)));
});

test('narrow iPhones keep the menu arrows and the full footer width',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/\.t3-send-controls\s*\{[^}]*--t3-keyboard-up/);
  assert.match(css,/\.is-ios\.is-phone \.t3-send-panel :is\(\.t3-send-project, \.t3-send-model, \.t3-send-thread\) > span:last-child\s*\{\s*flex-shrink: 0/);
  assert.match(css,/\.is-ios\.is-phone \.t3-send-panel \.t3-send-controls\s*\{[^}]*flex-wrap: wrap/);
  assert.doesNotMatch(css,/\.is-ios\.is-phone [^{\n]*\.t3-send-(?:model|thread|streaming)[^{\n]*> span[^{\n]*\{[^}]*display:\s*none/);
});
