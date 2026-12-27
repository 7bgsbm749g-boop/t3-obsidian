import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeInboxFixture as fixture} from './native-inbox-fixture';
test('idle drag cleanup lets native folder observers finish and connection timers run',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());let refreshes=0,indicators:{dispose():void}|undefined;
 indicators=f.indicators(()=>{
  refreshes++;if(refreshes===20)indicators?.dispose();
  f.controller.refresh();
 });t.after(()=>indicators?.dispose());
 f.root.querySelector('.nav-files-container')!.classList.add('native-folder-update');
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.ok(refreshes<20,`Folder indicators and the disabled inbox must converge; got ${refreshes} refreshes.`);
 assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null);
});
test('the filter reuses native note rows and handlers and restores their native folder tree on exit',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());const row=f.rows.get('Docs/Regular.md'),icon=row.title.querySelector('.native-plugin-icon'),before=row.row.outerHTML;
 f.toggle();assert.equal(f.state().enabled,true);assert.deepEqual(f.visibleFiles(),['Docs/Pinned.md','Docs/Regular.md']);
 assert.equal(f.view.fileItems['Docs/Regular.md'].el,row.row);assert.equal(row.title.querySelectorAll('.t3-note-inbox-row-actions').length,1);assert.equal(row.title.querySelector('.native-plugin-icon'),icon);
 row.title.click();row.title.dispatchEvent(new f.window.Event('dragstart',{bubbles:true}));assert.deepEqual(f.opened,['Docs/Regular.md']);assert.deepEqual(f.dragged,['Docs/Regular.md']);
 assert.equal(f.document.querySelector('.t3-note-inbox-open,.t3-note-inbox-actions,.t3-note-inbox-detail,input'),null);
 assert.equal(row.item.file.parent.path,'Docs','the vault location is unchanged');assert.equal(row.item.parent,f.nativeRoot,'native navigation uses the filtered root');
 f.toggle();assert.equal(row.row.parentElement,f.folder.childrenEl);assert.equal(row.item.parent,f.folder);assert.equal(f.folder.collapsed,true);assert.equal(f.document.querySelector('.t3-note-inbox-row-actions'),null);assert.equal(row.row.outerHTML,before);
 f.toggle();f.controller.dispose();assert.equal(f.document.querySelector('.t3-note-inbox-heading'),null);assert.equal(f.document.querySelector('.t3-note-inbox-row-actions'),null);assert.equal(row.row.outerHTML,before);assert.equal(row.item.parent,f.folder);
});
test('T3 shelf geometry uses trailing chevrons with no regular or pinned state labels',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 const headers=Array.from(f.document.querySelectorAll<HTMLElement>('.t3-note-inbox-heading'));assert.deepEqual(headers.map(el=>el.dataset.t3InboxShelf),['working','snoozed','settled']);
 for(const header of headers){assert.equal(header.getAttribute('aria-expanded'),'false');assert.equal(header.lastElementChild!.className,'t3-note-inbox-chevron');assert.equal(header.children[header.children.length-2].className,'t3-note-inbox-count');}
 assert.equal(headers.some(el=>/Pinned|Inbox|Completed|Regular/.test(el.textContent!)),false);
 headers[0].click();assert.deepEqual(f.visibleFiles(),['Docs/Pinned.md','Docs/Regular.md','Docs/Working.md']);headers[1].click();headers[2].click();
 assert.deepEqual(f.visibleFiles(),['Docs/Pinned.md','Docs/Regular.md','Docs/Working.md','Docs/Snoozed.md','Docs/Settled.md']);
 assert.equal(f.rows.get('Docs/Regular.md').title.textContent,'native iconRegular');
});
test('each shelf retains its expanded and collapsed preference when the view is recreated',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
 const saved=JSON.parse(JSON.stringify(f.state()));f.controller.dispose();const restored=await fixture(saved);t.after(()=>restored.controller.dispose());
 assert.equal(restored.document.querySelector('[data-t3-inbox-shelf="working"]')!.getAttribute('aria-expanded'),'true');
 assert.equal(restored.document.querySelector('[data-t3-inbox-shelf="snoozed"]')!.getAttribute('aria-expanded'),'false');
 assert.deepEqual(Array.from(restored.ui.loadInboxViewState({collapsed:['regular','pinned','settled']}).collapsed),['settled']);
});
test('native menus retain ordinary note actions and append inbox choices only in this mode',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());assert.equal(f.menu('Docs/Regular.md').length,2);f.toggle();
 const items=f.menu('Docs/Regular.md');assert.deepEqual(items.slice(0,2).map(item=>item.title),['Rename','Delete']);items.find(item=>item.title==='Settle note').click();await Promise.resolve();assert.equal(f.changes[0].note.path,'Docs/Regular.md');assert.equal(f.changes[0].action.kind,'settled');
 assert.equal(f.menu('Docs/Unbound.md').length,2);assert.equal(f.menu('Docs/Regular.md','tab-header').length,2);
 f.controller.dispose();assert.equal(f.disconnected(),1);
});
test('collapsed shelf members and unbound notes are absent from native range selection and focus',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.view.tree.selectedDoms.add(f.rows.get('Docs/Unbound.md').item);f.view.tree.focusedItem=f.rows.get('Docs/Unbound.md').item;
 f.toggle();assert.equal(f.view.tree.selectedDoms.size,0);assert.equal(f.view.tree.focusedItem,null);
 for(const header of Array.from(f.document.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();
 assert.deepEqual(f.selectRange('Docs/Regular.md','Docs/Settled.md'),['Docs/Regular.md','Docs/Working.md','Docs/Snoozed.md','Docs/Settled.md']);
 f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();assert.equal(f.view.tree.selectedDoms.size,0);assert.equal(f.visibleFiles().includes('Docs/Settled.md'),false);
});
test('renames and native sorts retain the filter; repeated refreshes do not reset native rename or selection',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();const regular=f.rows.get('Docs/Regular.md').item,sorts=f.sorts();f.view.tree.selectedDoms.add(regular);f.view.fileBeingRenamed=regular.file;
 f.controller.refresh();assert.equal(f.sorts(),sorts);assert.ok(f.view.tree.selectedDoms.has(regular));assert.equal(f.view.fileBeingRenamed,regular.file);
 delete f.view.fileItems['Docs/Regular.md'];regular.file.path='Docs/Renamed.md';f.view.fileItems[regular.file.path]=regular;
 f.setNotes([{path:'Docs/Renamed.md',section:'regular'}]);f.controller.refresh();f.view.sort();await Promise.resolve();
 assert.deepEqual(f.visibleFiles(),['Docs/Renamed.md']);assert.equal(regular.parent,f.nativeRoot);assert.equal(f.view.fileItems[regular.file.path],regular);
 f.setLeaves([]);f.controller.refresh();assert.equal(regular.parent,f.folder);assert.equal(f.document.querySelector('.t3-note-inbox-toggle'),null);
});
test('empty and unsupported native trees cannot expose hidden notes as a filtered selection',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.setNotes([]);f.toggle();assert.deepEqual(f.projected(),[]);assert.equal(f.rows.size,6);assert.equal(f.view.tree.selectedDoms.size,0);
 assert.equal(f.native.nativeExplorerTree({fileItems:{}}),undefined);
});

test('the mode preserves normal folder folds and restores the exact native methods',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());
 const keys=['getSortedFolderItems','getNodeId','isItem'],before=keys.map(key=>Object.getOwnPropertyDescriptor(f.view,key)),save=f.view.tree.saveFolds,request=f.view.tree.requestSaveFolds;
 f.toggle();assert.deepEqual(f.folds(),{saves:1,requests:0,cancels:1});
 f.view.tree.saveFolds();f.view.tree.requestSaveFolds();f.view.tree.requestSaveFolds.run();assert.deepEqual(f.folds(),{saves:1,requests:0,cancels:1});
 f.toggle();assert.deepEqual(keys.map(key=>Object.getOwnPropertyDescriptor(f.view,key)),before);assert.equal(f.view.tree.saveFolds,save);assert.equal(f.view.tree.requestSaveFolds,request);
 f.view.tree.requestSaveFolds();assert.equal(f.folds().requests,1);
});
test('a failed native projection returns to the normal explorer with no stale selection',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());const sort=f.view.sort;let failed=false;
 f.view.sort=function(){if(!failed){failed=true;throw Error('Synthetic native failure');}sort.call(this);};
 f.view.tree.selectedDoms.add(f.rows.get('Docs/Unbound.md').item);f.toggle();
 assert.equal(f.state().enabled,false);assert.equal(f.view.tree.selectedDoms.size,0);assert.equal(f.rows.get('Docs/Regular.md').item.parent,f.folder);
 assert.equal(f.notices.length,1);assert.match(f.notices[0],/Synthetic native failure/);assert.equal(f.root.classList.contains('t3-note-inbox-mode'),false);
});

test('the inbox control is beside Codebase in the top mode row and Files restores the ordinary tree',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());const button=f.document.querySelector<HTMLButtonElement>('.t3-note-inbox-toggle')!;
 assert.equal(button.parentElement,f.tabs);assert.equal(button.previousElementSibling,f.codebaseTab);assert.equal(f.root.querySelector('.t3-note-inbox-toggle'),null);
 f.toggle();assert.equal(f.state().enabled,true);f.fileTab.click();assert.equal(f.state().enabled,false);assert.equal(f.rows.get('Docs/Regular.md').item.parent,f.folder);
 f.toggle();f.codebaseTab.click();f.controller.refresh();assert.equal(button.getAttribute('aria-pressed'),'false');
 f.toggle();await Promise.resolve();assert.equal(f.state().enabled,true,'selecting Inbox from another mode keeps the filter enabled');assert.equal(button.getAttribute('aria-pressed'),'true');assert.ok(f.revealed()>0);
});

test('native drags expose pin and settle targets without changing note rows, selection, or folder handlers',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();const row=f.rows.get('Docs/Regular.md').title,before=row.outerHTML,item=f.rows.get('Docs/Regular.md').item;
 const event=(type:string,target:any)=>{const e=new f.window.Event(type,{bubbles:true,cancelable:true});Object.defineProperty(e,'dataTransfer',{value:{dropEffect:'none'}});target.dispatchEvent(e);return e;};
 f.view.tree.selectedDoms.add(item);event('dragstart',row);assert.equal(row.outerHTML,before);assert.ok(f.view.tree.selectedDoms.has(item));assert.equal(f.document.querySelectorAll('[data-t3-inbox-drop]').length,2);assert.deepEqual(f.dragged,['Docs/Regular.md']);
 const pinned=f.document.querySelector('[data-t3-inbox-drop="pinned"]')!;assert.equal(event('dragover',pinned).defaultPrevented,true);event('drop',pinned);await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(f.changes[0].action.kind,'pin');assert.equal(f.changes[0].action.value,true);assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null);
 event('dragstart',row);event('drop',f.document.querySelector('[data-t3-inbox-drop="settled"]')!);await new Promise(resolve=>setTimeout(resolve,0));assert.equal(f.changes[1].action.kind,'settled');
 let nativeDrops=0;f.root.addEventListener('drop',()=>nativeDrops++);event('drop',row);assert.equal(nativeDrops,0,'an inbox drop must not move a physical file');
 f.toggle();event('drop',row);assert.equal(nativeDrops,1,'ordinary Files keeps its native drop behavior');
});
test('busy and stale drags cannot settle notes; Escape and mode changes remove transient targets',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
 const fire=(name:string,target:any)=>target.dispatchEvent(new f.window.Event(name,{bubbles:true,cancelable:true}));
 fire('dragstart',f.rows.get('Docs/Working.md').title);fire('drop',f.document.querySelector('[data-t3-inbox-drop="settled"]'));await Promise.resolve();assert.equal(f.changes.length,0);
 fire('dragstart',f.rows.get('Docs/Regular.md').title);f.setNotes([]);f.controller.refresh();assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null);assert.equal(f.changes.length,0);
});

test('hover row actions mount for each inbox section, enforce busy state, and isolate clicks and drags',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 for(const header of Array.from(f.document.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();
 const buttons=(path:string)=>Array.from(f.rows.get(path).title.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];

 const regular=buttons('Docs/Regular.md');
 assert.deepEqual(regular.map(b=>[b.getAttribute('data-icon'),b.getAttribute('aria-label'),b.getAttribute('title'),b.disabled]),[
  ['check','Settle note',null,false],
  ['alarm-clock','Snooze note',null,false],
 ]);
 assert.deepEqual(buttons('Docs/Pinned.md').map(b=>[b.getAttribute('data-icon'),b.disabled]),[['check',false],['alarm-clock',false]]);
 assert.deepEqual(buttons('Docs/Working.md').map(b=>[b.getAttribute('data-icon'),b.disabled]),[['check',true],['alarm-clock',true]]);
 assert.deepEqual(buttons('Docs/Snoozed.md').map(b=>[b.getAttribute('data-icon'),b.getAttribute('aria-label'),b.getAttribute('title'),b.disabled]),[['undo-2','Wake note',null,false]]);
 assert.deepEqual(buttons('Docs/Settled.md').map(b=>[b.getAttribute('data-icon'),b.getAttribute('aria-label'),b.getAttribute('title'),b.disabled]),[['undo-2','Reopen note',null,false]]);

 const rowEvents:string[]=[];
 for(const type of ['click','auxclick','dragstart'])f.rows.get('Docs/Regular.md').title.addEventListener(type,()=>rowEvents.push(type));
 const pointerDown=Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'});
 const mouseDown=new f.window.Event('mousedown',{bubbles:true,cancelable:true});
 regular[0].dispatchEvent(pointerDown);regular[0].dispatchEvent(mouseDown);
 assert.equal(mouseDown.defaultPrevented,true);
 regular[0].dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));await Promise.resolve();
 assert.deepEqual(rowEvents,[]);assert.deepEqual(f.opened,[]);
 assert.equal(f.changes.length,1);assert.equal(f.changes[0].note.path,'Docs/Regular.md');assert.equal(f.changes[0].action.kind,'settled');

 regular[1].getBoundingClientRect=()=>({left:120,bottom:64,top:42,right:142,width:22,height:22,x:120,y:42,toJSON(){return {};}});
 regular[1].click();
 assert.deepEqual(f.opened,[]);assert.equal(f.openedMenus.length,1);
 assert.deepEqual({...f.openedMenus[0].position},{x:120,y:64});
 assert.deepEqual(f.openedMenus[0].items.map((item:any)=>[item.title,item.icon,item.disabled]),[
  ['Snooze for 1 hour','alarm-clock',false],
  ['Snooze until tomorrow','alarm-clock',false],
  ['Snooze for 1 week','alarm-clock',false],
 ]);
 const beforeSnooze=Date.now();
 f.openedMenus[0].items[1].click();await Promise.resolve();
 assert.equal(f.changes.length,2);assert.equal(f.changes[1].note.path,'Docs/Regular.md');assert.equal(f.changes[1].action.kind,'snoozed');
 assert.ok(f.changes[1].action.until>=beforeSnooze+24*60*60_000-5000);

 const working=buttons('Docs/Working.md');
 working[0].click();working[1].click();await Promise.resolve();
 assert.equal(f.changes.length,2,'busy notes do not settle or snooze via hover buttons');
 assert.equal(f.openedMenus.length,1);assert.deepEqual(f.opened,[]);

 buttons('Docs/Snoozed.md')[0].click();buttons('Docs/Settled.md')[0].click();await Promise.resolve();
 assert.deepEqual(f.changes.slice(2).map(c=>[c.note.path,c.action.kind]),[['Docs/Snoozed.md','regular'],['Docs/Settled.md','regular']]);
 assert.deepEqual(f.opened,[]);

 const dragEvent=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
 regular[0].dispatchEvent(dragEvent);
 assert.equal(dragEvent.defaultPrevented,true);
 assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null,'dragging an action button must not start an inbox drag');
 assert.deepEqual(f.dragged,[]);assert.deepEqual(rowEvents,[]);
 const iconChild=regular[0].createSpan({cls:'svg-icon'});
 const childDrag=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
 iconChild.dispatchEvent(childDrag);
 assert.equal(childDrag.defaultPrevented,true);
 assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null);
 const containerDrag=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
 f.rows.get('Docs/Regular.md').title.querySelector('.t3-note-inbox-row-actions')!.dispatchEvent(containerDrag);
 assert.equal(containerDrag.defaultPrevented,true);
 assert.equal(f.document.querySelector('[data-t3-inbox-drop]'),null);
 assert.deepEqual(f.dragged,[]);
});

test('hover row actions diff idempotently, clean up when unprojected, and converge with MutationObservers',async(t)=>{
 const f=await fixture(undefined,{observeInbox:true});t.after(()=>f.controller.dispose());
 let refreshes=0,indicators:{dispose():void}|undefined;
 indicators=f.indicators(()=>{
  refreshes++;if(refreshes===20)indicators?.dispose();
  f.controller.refresh();
 });t.after(()=>indicators?.dispose());

 f.toggle();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.ok(refreshes<20,`Inbox and folder indicators must converge while enabled; got ${refreshes} refreshes.`);

 const row=f.rows.get('Docs/Regular.md');
 const container=row.title.querySelector('.t3-note-inbox-row-actions')!;
 const [settle,snooze]=Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
 f.controller.refresh();f.controller.refresh();
 assert.equal(row.title.querySelector('.t3-note-inbox-row-actions'),container);
 assert.equal(container.querySelectorAll('button')[0],settle);
 assert.equal(container.querySelectorAll('button')[1],snooze);

 f.setNotes([
  {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:2,section:'regular',pinned:false,indicator:{active:0,input:1,total:1,complete:0}},
  {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
 ]);
 f.controller.refresh();
 assert.equal(row.title.querySelector('.t3-note-inbox-row-actions'),container,'busy transition keeps exact DOM nodes');
 assert.equal(settle.disabled,true);assert.equal(snooze.disabled,true);

 f.setNotes([
  {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:3,section:'regular',pinned:false,indicator:{active:0,input:0,total:1,complete:1}},
  {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
 ]);
 f.controller.refresh();
 assert.equal(row.title.querySelector('.t3-note-inbox-row-actions'),container);
 assert.equal(settle.disabled,false);assert.equal(snooze.disabled,false);
 settle.click();await Promise.resolve();
 assert.equal(f.changes[0].note.activity,'updated-activity','reused buttons invoke change with latest note metadata');

 f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
 assert.equal(f.rows.get('Docs/Settled.md').title.querySelectorAll('.t3-note-inbox-row-actions').length,1);
 f.setNotes([
  {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:3,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:1}},
  {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
 ]);
 f.controller.refresh();
 assert.deepEqual(Array.from(row.title.querySelectorAll('.t3-note-inbox-row-actions button')).map((b:any)=>[b.getAttribute('data-icon'),b.getAttribute('aria-label')]),[['undo-2','Reopen note']]);
 f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
 assert.equal(f.rows.get('Docs/Settled.md').title.querySelector('.t3-note-inbox-row-actions'),null,'collapsing a shelf removes its row actions');
 assert.equal(row.title.querySelector('.t3-note-inbox-row-actions'),null);

 f.setNotes([]);f.controller.refresh();
 assert.equal(row.title.querySelector('.t3-note-inbox-row-actions'),null,'emptying the inbox removes all row actions');
});

test('hover row action styles gate hover reveal behind @media (hover: hover) and disable pointer events on disabled buttons',()=>{
 const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 const hoverMediaBlocks:string[]=[];
 let outsideHoverMedia='',cursor=0;
 for(const match of css.matchAll(/@media\s*\(\s*hover\s*:\s*hover\s*\)\s*\{/g)){
  const start=match.index!,bodyStart=start+match[0].length;
  let depth=1,i=bodyStart;
  while(i<css.length&&depth>0){if(css[i]==='{')depth++;else if(css[i]==='}')depth--;i++;}
  outsideHoverMedia+=css.slice(cursor,start);
  hoverMediaBlocks.push(css.slice(bodyStart,i-1));
  cursor=i;
 }
 outsideHoverMedia+=css.slice(cursor);
 assert.match(hoverMediaBlocks.join('\n'),/\.t3-note-inbox-mode\s+\.nav-file-title:hover\s*>\s*\.t3-note-inbox-row-actions\s*\{[^}]*opacity\s*:\s*1[^}]*pointer-events\s*:\s*auto/);
 assert.doesNotMatch(outsideHoverMedia,/:hover[^{]*\.t3-note-inbox-row-actions/,'hover reveal must stay inside @media (hover: hover)');
 assert.match(css,/\.t3-note-inbox-row-action:disabled\s*\{[^}]*pointer-events\s*:\s*none/);
});

test('hover row actions let touch taps open the note while allowing mouse and keyboard clicks',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 const overlay=f.rows.get('Docs/Regular.md').title.querySelector('.t3-note-inbox-row-actions') as HTMLElement;
 const [settle,snooze]=Array.from(overlay.querySelectorAll('button')) as HTMLButtonElement[];

 settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1}));
 snooze.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1}));
 await Promise.resolve();
 assert.equal(f.changes.length,0,'synthetic touch click without mouse pointerdown must not settle');
 assert.equal(f.openedMenus.length,0,'synthetic touch click without mouse pointerdown must not open snooze menu');
 assert.deepEqual(f.opened,['Docs/Regular.md','Docs/Regular.md'],'synthetic touch clicks on buttons must bubble and open the note');

 settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'touch'}));
 settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'touch'}));
 overlay.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'touch'}));
 overlay.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'touch'}));
 await Promise.resolve();
 assert.equal(f.changes.length,0,'touch pointerdown + click must not settle');
 assert.deepEqual(f.opened,['Docs/Regular.md','Docs/Regular.md','Docs/Regular.md','Docs/Regular.md'],'touch clicks on button and overlay must bubble and open the note');

 settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:0}));
 await Promise.resolve();
 assert.equal(f.changes.length,1,'keyboard Enter/Space click (detail 0) still triggers settle');
 assert.equal(f.opened.length,4,'keyboard click on action button must not open the note');

 snooze.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
 overlay.dispatchEvent(new f.window.Event('pointerleave',{bubbles:false}));
 snooze.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
 assert.equal(f.openedMenus.length,1,'mouse pointerdown + pointerleave + click still opens snooze menu');
 assert.equal(f.opened.length,4,'mouse click on action button must not open the note');
});

test('hover row actions suppress slide-off click and auxclick on row title without breaking normal clicks',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
 const regularTitle=f.rows.get('Docs/Regular.md').title as HTMLElement;
 const [settle]=Array.from(regularTitle.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];
 const workingTitle=f.rows.get('Docs/Working.md').title as HTMLElement;
 const [disabledSettle]=Array.from(workingTitle.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];

 const auxHits:string[]=[];
 regularTitle.addEventListener('auxclick',()=>auxHits.push('Docs/Regular.md'));
 workingTitle.addEventListener('auxclick',()=>auxHits.push('Docs/Working.md'));

 for(const [button,title] of [[settle,regularTitle],[disabledSettle,workingTitle]] as const){
  button.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  title.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  const click=Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'});
  title.dispatchEvent(click);
  assert.equal(click.defaultPrevented,true,'slide-off click on row title must be suppressed');

  button.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  title.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  const aux=Object.assign(new f.window.Event('auxclick',{bubbles:true,cancelable:true}),{button:1,pointerType:'mouse'});
  title.dispatchEvent(aux);
  assert.equal(aux.defaultPrevented,true,'slide-off auxclick on row title must be suppressed');
 }
 assert.deepEqual(f.opened,[],'slide-off clicks from enabled or disabled hover buttons must not open the note');
 assert.deepEqual(auxHits,[],'slide-off auxclicks from enabled or disabled hover buttons must not reach row title');
 assert.equal(f.changes.length,0,'slide-off releases must not trigger hover actions');

 regularTitle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
 workingTitle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
 assert.deepEqual(f.opened,['Docs/Regular.md','Docs/Working.md'],'subsequent normal clicks on row titles still open notes');

 settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
 f.document.body.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
 await new Promise(resolve=>setTimeout(resolve,0));
 regularTitle.click();
 assert.deepEqual(f.opened,['Docs/Regular.md','Docs/Working.md','Docs/Regular.md'],'releasing pointer outside the tree clears suppression on the next tick');
});

test('hover row actions prevent drag on mousedown while bubbling mousedown/pointerdown to window and stopping auxclick',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 f.document.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
 const regularTitle=f.rows.get('Docs/Regular.md').title as HTMLElement;
 const regularOverlay=regularTitle.querySelector<HTMLElement>('.t3-note-inbox-row-actions')!;
 const [settle]=Array.from(regularOverlay.querySelectorAll('button')) as HTMLButtonElement[];
 const workingTitle=f.rows.get('Docs/Working.md').title as HTMLElement;
 const workingOverlay=workingTitle.querySelector<HTMLElement>('.t3-note-inbox-row-actions')!;
 const [disabledSettle]=Array.from(workingOverlay.querySelectorAll('button')) as HTMLButtonElement[];

 const windowEvents:Array<{type:string;defaultPrevented:boolean}>=[];
 for(const type of ['pointerdown','mousedown'])f.window.addEventListener(type,(event:Event)=>windowEvents.push({type,defaultPrevented:event.defaultPrevented}));

 for(const target of [settle,regularOverlay,disabledSettle,workingOverlay]){
  const pd=Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'});
  const md=new f.window.Event('mousedown',{bubbles:true,cancelable:true});
  target.dispatchEvent(pd);target.dispatchEvent(md);
  assert.equal(md.defaultPrevented,true,'mousedown on overlay or button must call preventDefault to block drag and focus retention');
 }
 assert.deepEqual(windowEvents,[
  {type:'pointerdown',defaultPrevented:false},{type:'mousedown',defaultPrevented:true},
  {type:'pointerdown',defaultPrevented:false},{type:'mousedown',defaultPrevented:true},
  {type:'pointerdown',defaultPrevented:false},{type:'mousedown',defaultPrevented:true},
  {type:'pointerdown',defaultPrevented:false},{type:'mousedown',defaultPrevented:true},
 ],'pointerdown and mousedown must bubble to window so open Obsidian menus close');

 const titleAuxClicks:string[]=[];
 regularTitle.addEventListener('auxclick',()=>titleAuxClicks.push('regular'));
 workingTitle.addEventListener('auxclick',()=>titleAuxClicks.push('working'));
 for(const target of [settle,regularOverlay,disabledSettle,workingOverlay]){
  const aux=Object.assign(new f.window.Event('auxclick',{bubbles:true,cancelable:true}),{button:1});
  target.dispatchEvent(aux);
  assert.equal(aux.defaultPrevented,true,'auxclick must call preventDefault');
 }
 assert.deepEqual(titleAuxClicks,[],'auxclick on overlay or buttons must never reach .nav-file-title');
});

test('hover row actions handle delayed pen activation and delayed pen slide-off without timer expiry',async(t)=>{
 const f=await fixture();t.after(()=>f.controller.dispose());f.toggle();
 const regularTitle=f.rows.get('Docs/Regular.md').title as HTMLElement;
 const [settle,snooze]=Array.from(regularTitle.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];

 settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
 settle.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
 await new Promise(resolve=>setTimeout(resolve,0));
 settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'pen'}));
 await Promise.resolve();
 assert.equal(f.changes.length,1,'delayed pen click on Settle must trigger action');
 assert.deepEqual(f.opened,[],'delayed pen click on Settle must not open note');

 snooze.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
 regularTitle.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
 await new Promise(resolve=>setTimeout(resolve,0));
 const slideClick=Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'pen'});
 regularTitle.dispatchEvent(slideClick);
 assert.equal(slideClick.defaultPrevented,true,'delayed pen slide-off click on row title must be suppressed');
 assert.equal(f.openedMenus.length,0,'delayed pen slide-off must not trigger Snooze menu');
 assert.deepEqual(f.opened,[],'delayed pen slide-off must not open note');
});
