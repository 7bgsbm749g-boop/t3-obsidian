import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeInboxFixture as fixture} from './native-inbox-fixture';

test('registers t3-note-inbox as an independent ItemView with custom icon and zero file-explorer coupling',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  assert.equal(f.ui.NOTE_INBOX_VIEW,'t3-note-inbox');
  assert.ok(f.views.has('t3-note-inbox'));
  assert.ok(f.icons.has('t3-note-inbox'));
  assert.match(f.icons.get('t3-note-inbox')!,/<path\b/);
  assert.equal(f.commands.some(command=>command.id==='note-inbox-view'&&command.name==='Open T3 inbox'),true);

  const view=f.view();
  assert.equal(view.getViewType(),'t3-note-inbox');
  assert.equal(view.getDisplayText(),'T3 inbox');
  assert.equal(view.getIcon(),'t3-note-inbox');
  assert.equal(f.leftLeafCreates(),1);
  assert.equal(f.revealed(),0,'layout-ready open should not steal focus');

  // No DOM button injection into file-explorer toolbar and file-explorer tree stays untouched.
  assert.equal(f.document.querySelector('.t3-note-inbox-toggle'),null);
  assert.equal(f.fileExplorerRoot.classList.contains('t3-note-inbox-mode'),false);
  assert.equal(f.fileExplorerRoot.querySelector('.nav-file-title[data-path="Docs/Unbound.md"]')?.textContent,'Unbound');

  // Reordering sidebar tabs is never overridden on refresh (no placeButton glue to t3-codebase).
  const inboxTab=f.leaf().tabHeaderEl;
  f.tabs.insertBefore(inboxTab,f.fileTab);
  assert.ok(f.tabs.firstElementChild===inboxTab);
  f.controller.refresh();
  assert.ok(f.tabs.firstElementChild===inboxTab,'reordered inbox tab stays where the user moved it');
});

test('layout-ready preserves an existing restored inbox leaf and Open T3 inbox reveals it',async(t)=>{
  const f=await fixture(undefined,{existingLeaf:true});t.after(()=>f.controller.dispose());
  assert.equal(f.leftLeafCreates(),0,'must not open a second leaf when layout already restored one');
  assert.equal(f.app.workspace.getLeavesOfType('t3-note-inbox').length,1);
  await f.controller.show(true);
  assert.equal(f.revealed(),1);
});

test('reloading plugin while layoutReady is true restores existing placeholder leaf without creating a duplicate',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  assert.equal(f.leftLeafCreates(),1);
  assert.equal(f.app.workspace.getLeavesOfType('t3-note-inbox').length,1);
  const originalLeaf=f.leaf();

  // Simulates disablePlugin -> enablePlugin while workspace.layoutReady === true.
  await f.reloadPlugin();

  assert.equal(f.leftLeafCreates(),1,'plugin reload must not create a second inbox leaf');
  assert.equal(f.app.workspace.getLeavesOfType('t3-note-inbox').length,1);
  assert.ok(f.leaf()===originalLeaf,'reloaded view must reuse the restored placeholder leaf');
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md']);
});

test('renders sections in order with collapsible shelves and persists shelf state',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md']);
  const headers=Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading'));
  assert.deepEqual(headers.map(el=>el.dataset.t3InboxShelf),['working','snoozed','settled']);
  for(const header of headers){
    assert.equal(header.getAttribute('aria-expanded'),'false');
    assert.equal(header.lastElementChild!.className,'t3-note-inbox-chevron');
    assert.equal(header.children[header.children.length-2].className,'t3-note-inbox-count');
    assert.equal(header.querySelector('.t3-note-inbox-count')!.textContent,'1');
  }
  assert.equal(headers.some(el=>/Pinned|Inbox|Completed|Regular/.test(el.textContent!)),false);

  headers[0].click();
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md','Docs/Working.md']);
  headers[1].click();
  headers[2].click();
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md','Docs/Working.md','Docs/Snoozed.md','Docs/Settled.md']);

  const saved=JSON.parse(JSON.stringify(f.state()));
  const restored=await fixture({enabled:true,...saved});t.after(()=>restored.controller.dispose());
  assert.equal(restored.view().contentEl.querySelector('[data-t3-inbox-shelf="working"]')!.getAttribute('aria-expanded'),'true');
  assert.equal(restored.view().contentEl.querySelector('[data-t3-inbox-shelf="settled"]')!.getAttribute('aria-expanded'),'true');
  assert.deepEqual(Array.from(restored.ui.loadInboxViewState({enabled:true,collapsed:['regular','pinned','settled']}).collapsed),['settled']);
});

test('shows empty state when no inbox notes exist and hides it when notes arrive',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const empty=f.view().contentEl.querySelector<HTMLElement>('.t3-note-inbox-empty')!;
  const list=f.view().contentEl.querySelector<HTMLElement>('.t3-note-inbox-list')!;
  assert.equal(empty.hidden,true);
  assert.equal(list.hidden,false);

  f.setNotes([]);
  f.controller.refresh();
  assert.equal(empty.hidden,false);
  assert.equal(list.hidden,true);
  assert.deepEqual(f.visiblePaths(),[]);
  assert.equal(f.view().contentEl.querySelector('.t3-note-inbox-heading'),null);
});

test('clicking, mod-clicking, middle-clicking, and keyboard open notes and track active state',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const regular=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  const pinned=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Pinned.md"]')!;

  regular.click();
  await Promise.resolve();
  assert.deepEqual(f.opened[0],{path:'Docs/Regular.md',mode:false});

  const modClick=Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{ctrlKey:true});
  pinned.dispatchEvent(modClick);
  await Promise.resolve();
  assert.deepEqual(f.opened[1],{path:'Docs/Pinned.md',mode:'tab'});

  const middleClick=Object.assign(new f.window.Event('auxclick',{bubbles:true,cancelable:true}),{button:1});
  regular.dispatchEvent(middleClick);
  await Promise.resolve();
  assert.deepEqual(f.opened[2],{path:'Docs/Regular.md',mode:'tab'});

  // Active note highlighting updates on file-open / active-leaf-change.
  f.setActiveFile('Docs/Regular.md');
  f.app.workspace.trigger('file-open',f.filesByPath.get('Docs/Regular.md'));
  assert.equal(regular.classList.contains('is-active'),true);
  assert.equal(pinned.classList.contains('is-active'),false);

  // Keyboard navigation and Enter to open.
  const key=(el:HTMLElement,name:string)=>el.dispatchEvent(Object.assign(new f.window.Event('keydown',{bubbles:true,cancelable:true}),{key:name}));
  key(pinned,'ArrowDown');
  key(regular,'Enter');
  await Promise.resolve();
  assert.deepEqual(f.opened[3],{path:'Docs/Regular.md',mode:false});
});

test('context menu provides native file actions, inbox actions, file-explorer-context-menu source, and respects busy state',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const sources:string[]=[];
  f.app.workspace.on('file-menu',(menu:any,_file:any,source:string)=>{
    sources.push(source);
    menu.addItem((item:any)=>item.setTitle('Native action').setIcon('file'));
  });
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();

  const openMenu=(path:string)=>{
    const row=f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
    const event=new f.window.Event('contextmenu',{bubbles:true,cancelable:true});
    row.dispatchEvent(event);
    return f.menus.at(-1)!;
  };

  // Regular note: Open actions + Inbox actions + Rename/Make a copy/Delete + file-explorer-context-menu source.
  const regularMenu=openMenu('Docs/Regular.md');
  assert.ok(regularMenu.shownAt);
  assert.deepEqual(sources,['file-explorer-context-menu']);
  const titles=regularMenu.items.filter(item=>!item.separator).map(item=>item.title);
  assert.ok(titles.includes('Open in new tab'));
  assert.ok(titles.includes('Pin note'));
  assert.ok(titles.includes('Settle note'));
  assert.ok(titles.includes('Snooze for 1 hour'));
  assert.ok(titles.includes('Snooze until tomorrow'));
  assert.ok(titles.includes('Snooze for 1 week'));
  assert.ok(titles.includes('Rename'));
  assert.ok(titles.includes('Make a copy'));
  assert.ok(titles.includes('Delete'));
  assert.ok(titles.includes('Native action'));
  assert.equal(regularMenu.items.find(item=>item.title==='Settle note').disabled,false);
  assert.equal(regularMenu.items.find(item=>item.title==='Delete').warning,true);

  regularMenu.items.find(item=>item.title==='Rename').click();
  assert.equal(f.renamed.length,1);
  assert.equal(f.renamed[0].path,'Docs/Regular.md');

  regularMenu.items.find(item=>item.title==='Make a copy').click();
  await Promise.resolve();
  assert.deepEqual(f.copied,[{from:'Docs/Regular.md',to:'Docs/Regular 1.md'}]);

  regularMenu.items.find(item=>item.title==='Delete').click();
  await Promise.resolve();
  assert.equal(f.deleted.length,1);
  assert.equal(f.deleted[0].path,'Docs/Regular.md');

  regularMenu.items.find(item=>item.title==='Settle note').click();
  await Promise.resolve();
  assert.equal(f.changes[0].note.path,'Docs/Regular.md');
  assert.equal(f.changes[0].action.kind,'settled');

  // Pinned note: Unpin note.
  const pinnedMenu=openMenu('Docs/Pinned.md');
  pinnedMenu.items.find(item=>item.title==='Unpin note').click();
  await Promise.resolve();
  assert.deepEqual({...f.changes[1].action},{kind:'pin',value:false});

  // Working (busy) note: Settle & Snooze disabled.
  const workingMenu=openMenu('Docs/Working.md');
  assert.equal(workingMenu.items.find(item=>item.title==='Settle note').disabled,true);
  assert.equal(workingMenu.items.find(item=>item.title==='Snooze for 1 hour').disabled,true);

  // Settled note: Reopen note.
  const settledMenu=openMenu('Docs/Settled.md');
  settledMenu.items.find(item=>item.title==='Reopen note').click();
  await Promise.resolve();
  assert.deepEqual({...f.changes[2].action},{kind:'regular'});

  // Snoozed note: Wake note.
  const snoozedMenu=openMenu('Docs/Snoozed.md');
  snoozedMenu.items.find(item=>item.title==='Wake note').click();
  await Promise.resolve();
  assert.deepEqual({...f.changes[3].action},{kind:'regular'});
});

test('drag-and-drop pins, settles, reopens, blocks busy settles, and cleans up transient targets',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();
  const row=(path:string)=>f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
  const fire=(type:string,target:HTMLElement)=>{
    const e=new f.window.Event(type,{bubbles:true,cancelable:true});
    const transferred:Record<string,string>={};
    Object.defineProperty(e,'dataTransfer',{value:{dropEffect:'none',effectAllowed:'none',setData:(k:string,v:string)=>{transferred[k]=v;}}});
    target.dispatchEvent(e);
    return {event:e,transferred};
  };

  // Drag regular to Pinned drop target.
  const started=fire('dragstart',row('Docs/Regular.md'));
  assert.equal(started.transferred['text/plain'],'obsidian://open?file=Docs%2FRegular.md');
  assert.equal(f.view().contentEl.querySelectorAll('[data-t3-inbox-drop]').length,2);
  const pinZone=f.view().contentEl.querySelector<HTMLElement>('[data-t3-inbox-drop="pinned"]')!;
  assert.equal(fire('dragover',pinZone).event.defaultPrevented,true);
  fire('drop',pinZone);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual({...f.changes[0].action},{kind:'pin',value:true});
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null);

  // Drag regular to Settled drop target.
  fire('dragstart',row('Docs/Regular.md'));
  fire('drop',f.view().contentEl.querySelector<HTMLElement>('[data-t3-inbox-drop="settled"]')!);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual({...f.changes[1].action},{kind:'settled'});

  // Drag pinned note onto regular note unpins + reopens.
  fire('dragstart',row('Docs/Pinned.md'));
  fire('drop',row('Docs/Regular.md'));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual({...f.changes[2].action},{kind:'pin',value:false});
  assert.deepEqual({...f.changes[3].action},{kind:'regular'});

  // Busy (working) note cannot be dropped onto settled.
  fire('dragstart',row('Docs/Working.md'));
  fire('drop',f.view().contentEl.querySelector<HTMLElement>('[data-t3-inbox-drop="settled"]')!);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,4);

  // Escape and stale note removal clear transient drop targets.
  fire('dragstart',row('Docs/Regular.md'));
  assert.equal(f.view().contentEl.querySelectorAll('[data-t3-inbox-drop]').length,2);
  f.document.dispatchEvent(Object.assign(new f.window.Event('keydown',{bubbles:true}),{key:'Escape'}));
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null);

  fire('dragstart',row('Docs/Regular.md'));
  f.setNotes([]);
  f.controller.refresh();
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null);
});

test('wires Obsidian dragManager without hardcoding draggable or overwriting dataTransfer',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const regular=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  assert.equal(regular.getAttribute('draggable'),null,'rows must not hardcode raw draggable="true"');
  assert.ok(f.dragRegistrations.some(entry=>entry.el===regular),'row must be registered via app.dragManager.handleDrag');

  // Verify NoteInboxDrag.start does not overwrite existing dataTransfer payload or effectAllowed,
  // and that dragManager.dragFile receives the live TFile looked up by path.
  const event=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
  const setDataCalls:Array<[string,string]>=[];
  const dt={dropEffect:'none',effectAllowed:'copyMove',setData:(k:string,v:string)=>{setDataCalls.push([k,v]);}};
  Object.defineProperty(event,'dataTransfer',{value:dt});
  regular.dispatchEvent(event);

  assert.equal(dt.effectAllowed,'copyMove','NoteInboxDrag must not overwrite dataTransfer.effectAllowed');
  assert.deepEqual(setDataCalls,[['text/plain','obsidian://open?file=Docs%2FRegular.md']],'only dragManager.dragFile should populate dataTransfer');
  assert.equal(f.draggedFiles.length,1);
  assert.ok(f.draggedFiles[0].file===f.filesByPath.get('Docs/Regular.md'));
  assert.equal(f.onDragCalls.length,1);

  // Clean fallback when app.dragManager is unavailable.
  const noDrag=await fixture(undefined,{dragManager:false});t.after(()=>noDrag.controller.dispose());
  const fallbackRow=noDrag.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  assert.equal(fallbackRow.getAttribute('draggable'),null);
  const fallbackEvent=new noDrag.window.Event('dragstart',{bubbles:true,cancelable:true});
  const fallbackCalls:Array<[string,string]>=[];
  const fallbackDt={dropEffect:'none',effectAllowed:'uninitialized',setData:(k:string,v:string)=>{fallbackCalls.push([k,v]);}};
  Object.defineProperty(fallbackEvent,'dataTransfer',{value:fallbackDt});
  fallbackRow.dispatchEvent(fallbackEvent);
  assert.equal(fallbackDt.effectAllowed,'uninitialized');
  assert.deepEqual(fallbackCalls,[]);
});

test('supports Alt-click toggle, Shift-click visible range excluding collapsed shelves, and multi-select drag',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  // Expand Settled only so Working and Snoozed remain collapsed between Regular and Settled.
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md','Docs/Settled.md']);

  const row=(path:string)=>f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
  const click=(path:string,mods:Record<string,boolean>={})=>{
    const event=Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),mods);
    row(path).dispatchEvent(event);
  };
  const fireDrag=(type:string,target:HTMLElement)=>{
    const event=new f.window.Event(type,{bubbles:true,cancelable:true});
    Object.defineProperty(event,'dataTransfer',{value:{dropEffect:'none',effectAllowed:'none',setData:()=>{}}});
    target.dispatchEvent(event);
  };

  // Alt-click toggles selection without opening notes.
  click('Docs/Regular.md',{altKey:true});
  click('Docs/Pinned.md',{altKey:true});
  await Promise.resolve();
  assert.equal(f.opened.length,0,'Alt-click must not open notes');
  assert.equal(row('Docs/Regular.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Pinned.md').classList.contains('is-selected'),true);

  click('Docs/Regular.md',{altKey:true});
  assert.equal(row('Docs/Regular.md').classList.contains('is-selected'),false);
  assert.equal(row('Docs/Pinned.md').classList.contains('is-selected'),true);

  // Plain click clears multi-selection, sets anchor, and opens the note.
  click('Docs/Pinned.md');
  await Promise.resolve();
  assert.equal(f.opened.length,1);
  assert.equal(f.opened[0].path,'Docs/Pinned.md');
  assert.equal(row('Docs/Pinned.md').classList.contains('is-selected'),false);

  // Shift-click selects the visible rendered range (excluding collapsed Working/Snoozed shelves) without opening.
  click('Docs/Settled.md',{shiftKey:true});
  await Promise.resolve();
  assert.equal(f.opened.length,1,'Shift-click must not open notes');
  assert.equal(row('Docs/Pinned.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Regular.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Settled.md').classList.contains('is-selected'),true);

  // Dragging any selected row calls dragManager.dragFiles with all selected TFiles and moves them to Settled.
  fireDrag('dragstart',row('Docs/Regular.md'));
  assert.equal(f.draggedFiles.length,0,'multi-selection drag should use dragFiles instead of dragFile');
  assert.equal(f.draggedFileGroups.length,1);
  assert.deepEqual(f.draggedFileGroups[0].paths,['Docs/Pinned.md','Docs/Regular.md','Docs/Settled.md']);
  assert.ok(f.draggedFileGroups[0].files[0]===f.filesByPath.get('Docs/Pinned.md'));
  assert.ok(f.draggedFileGroups[0].files[1]===f.filesByPath.get('Docs/Regular.md'));
  assert.ok(f.draggedFileGroups[0].files[2]===f.filesByPath.get('Docs/Settled.md'));
  fireDrag('drop',f.view().contentEl.querySelector<HTMLElement>('[data-t3-inbox-drop="settled"]')!);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(
    f.changes.map(entry=>({path:entry.note.path,kind:entry.action.kind})),
    [
      {path:'Docs/Pinned.md',kind:'settled'},
      {path:'Docs/Regular.md',kind:'settled'},
      {path:'Docs/Settled.md',kind:'settled'},
    ],
  );

  // Collapsing Settled prunes Settled from selectedPaths; dragging Pinned pins only remaining selected notes.
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
  fireDrag('dragstart',row('Docs/Pinned.md'));
  assert.equal(f.draggedFileGroups.length,2);
  assert.deepEqual(f.draggedFileGroups[1].paths,['Docs/Pinned.md','Docs/Regular.md']);
  fireDrag('drop',f.view().contentEl.querySelector<HTMLElement>('[data-t3-inbox-drop="pinned"]')!);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(
    f.changes.slice(3).map(entry=>({path:entry.note.path,action:{...entry.action}})),
    [
      {path:'Docs/Pinned.md',action:{kind:'pin',value:true}},
      {path:'Docs/Regular.md',action:{kind:'pin',value:true}},
    ],
  );

  // Shift-click adds the range to an existing Alt-click selection instead of clearing it.
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading'))){
    if(header.getAttribute('aria-expanded')==='false')header.click();
  }
  click('Docs/Pinned.md');
  click('Docs/Pinned.md',{altKey:true});
  click('Docs/Snoozed.md',{altKey:true});
  click('Docs/Settled.md',{shiftKey:true});
  assert.equal(row('Docs/Pinned.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Snoozed.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Settled.md').classList.contains('is-selected'),true);
  assert.equal(row('Docs/Regular.md').classList.contains('is-selected'),false);
});

test('context menu on multi-selected notes triggers files-menu and applies bulk settle, busy guard, and delete',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  f.setNotes([
    ...f.controller.host.notes(),
    {path:'Docs/Unbound.md',ids:['Docs/Unbound.md'],activity:'a',updatedAt:1,section:'regular',pinned:false,indicator:{active:0,input:0,total:1,complete:1}},
  ]);
  f.controller.refresh();
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();

  const fileMenuCalls:string[]=[];
  const filesMenuCalls:Array<{files:any[];source:string;leaf:any}>=[];
  f.app.workspace.on('file-menu',(_menu:any,file:any)=>{fileMenuCalls.push(file.path);});
  f.app.workspace.on('files-menu',(_menu:any,files:any[],source:string,leaf:any)=>{filesMenuCalls.push({files,source,leaf});});

  const row=(path:string)=>f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
  const click=(path:string,mods:Record<string,boolean>={})=>{
    row(path).dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),mods));
  };
  const openMenu=(path:string)=>{
    row(path).dispatchEvent(new f.window.Event('contextmenu',{bubbles:true,cancelable:true}));
    return f.menus.at(-1)!;
  };

  // Select 3 notes and right-click one of them.
  click('Docs/Pinned.md',{altKey:true});
  click('Docs/Regular.md',{altKey:true});
  click('Docs/Unbound.md',{altKey:true});
  const bulkMenu=openMenu('Docs/Regular.md');

  assert.equal(fileMenuCalls.length,0,'bulk context menu must trigger files-menu, not file-menu');
  assert.equal(filesMenuCalls.length,1);
  assert.equal(filesMenuCalls[0].source,'file-explorer-context-menu');
  assert.ok(filesMenuCalls[0].leaf===f.leaf());
  assert.equal(filesMenuCalls[0].files.length,3);
  assert.ok(filesMenuCalls[0].files[0]===f.filesByPath.get('Docs/Pinned.md'));
  assert.ok(filesMenuCalls[0].files[1]===f.filesByPath.get('Docs/Regular.md'));
  assert.ok(filesMenuCalls[0].files[2]===f.filesByPath.get('Docs/Unbound.md'));

  const titles=bulkMenu.items.filter(item=>!item.separator).map(item=>item.title);
  assert.ok(titles.includes('Pin notes'));
  assert.ok(titles.includes('Settle notes'));
  assert.ok(titles.includes('Delete'));
  assert.equal(titles.includes('Rename'),false);
  assert.equal(titles.includes('Make a copy'),false);

  bulkMenu.items.find(item=>item.title==='Settle notes').click();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(
    f.changes.map(entry=>({path:entry.note.path,kind:entry.action.kind})),
    [
      {path:'Docs/Pinned.md',kind:'settled'},
      {path:'Docs/Regular.md',kind:'settled'},
      {path:'Docs/Unbound.md',kind:'settled'},
    ],
  );

  bulkMenu.items.find(item=>item.title==='Delete').click();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(f.deleted.map(file=>file.path),['Docs/Pinned.md','Docs/Regular.md','Docs/Unbound.md']);

  // Mixed selection with a busy note skips the busy note on bulk Settle.
  click('Docs/Regular.md');
  click('Docs/Regular.md',{altKey:true});
  click('Docs/Working.md',{altKey:true});
  const mixedMenu=openMenu('Docs/Working.md');
  mixedMenu.items.find(item=>item.title==='Settle notes').click();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(
    f.changes.slice(3).map(entry=>({path:entry.note.path,kind:entry.action.kind})),
    [{path:'Docs/Regular.md',kind:'settled'}],
  );
});

test('folder indicators decorate inbox rows and converge without infinite refresh loops',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
  const workingRow=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Working.md"]')!;
  const regularRow=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;

  let refreshes=0;
  const notesMap=new Map([
    ['Docs/Working.md',{active:1,input:0,complete:0,total:1}],
    ['Docs/Regular.md',{active:0,input:0,complete:1,total:1,unread:true}],
  ]);
  let controller:{dispose():void}|undefined;
  controller=f.indicators(()=>notesMap,()=>{
    refreshes++;
    if(refreshes===20)controller?.dispose();
    f.controller.refresh();
  });
  t.after(()=>controller?.dispose());

  await new Promise(resolve=>setTimeout(resolve,0));
  assert.ok(refreshes<20,`Folder indicators and inbox view must converge; got ${refreshes} refreshes.`);
  assert.equal(workingRow.querySelector('.nav-file-title-content')!.getAttribute('data-t3-active-title'),'true');
  assert.equal(regularRow.getAttribute('data-t3-completion-glow'),'note');
  // Unchanged refresh preserves DOM node identity and indicator decorations.
  f.controller.refresh();
  assert.ok(f.view().contentEl.querySelector('.nav-file-title[data-path="Docs/Working.md"]')===workingRow);
  assert.equal(regularRow.getAttribute('data-t3-completion-glow'),'note');

  // Closing the view detaches cleanly.
  await f.view().onClose();
  assert.equal(f.view().contentEl.children.length,0);
});
test('optimistic settle hides the row immediately before host persistence settles and snaps back on rejection',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md']);
  let rejectPending!:(error:Error)=>void;
  const baseNotes=f.host.notes();
  let optimistic:string|undefined;
  f.host.notes=()=>baseNotes.map((note:any)=>note.path===optimistic?{...note,section:'settled'}:note);
  f.host.change=(note:any,action:any)=>{
    if(action.kind==='settled'){optimistic=note.path;f.controller.refresh();}
    return new Promise<void>((_resolve,reject)=>{rejectPending=error=>{optimistic=undefined;f.controller.refresh();reject(error);};});
  };
  const row=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  row.dispatchEvent(new f.window.Event('contextmenu',{bubbles:true,cancelable:true}));
  const menu=f.menus.at(-1)!;
  menu.items.find(item=>item.title==='Settle note').click();
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md'],'note leaves active section immediately before promise settles');
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-shelf="settled"] .t3-note-inbox-count')!.textContent,'2');
  rejectPending(Error('network failed'));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(f.visiblePaths(),['Docs/Pinned.md','Docs/Regular.md'],'failed settle snaps row back into active section');
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-shelf="settled"] .t3-note-inbox-count')!.textContent,'1');
  assert.match(f.notices[0],/network failed/);
});

test('hover row actions mount for each inbox section, enforce busy state, and isolate clicks and drags',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();
  const row=(path:string)=>f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
  const buttons=(path:string)=>Array.from(row(path).querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];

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
  for(const type of ['click','auxclick','dragstart'])row('Docs/Regular.md').addEventListener(type,()=>rowEvents.push(type));
  const pointerDown=Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'});
  const mouseDown=new f.window.Event('mousedown',{bubbles:true,cancelable:true});
  regular[0].dispatchEvent(pointerDown);regular[0].dispatchEvent(mouseDown);
  assert.equal(mouseDown.defaultPrevented,true);
  regular[0].dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(rowEvents,[]);assert.deepEqual(f.opened,[]);
  assert.equal(f.changes.length,1);assert.equal(f.changes[0].note.path,'Docs/Regular.md');assert.equal(f.changes[0].action.kind,'settled');

  regular[1].getBoundingClientRect=()=>({left:120,bottom:64,top:42,right:142,width:22,height:22,x:120,y:42,toJSON(){return {};}});
  regular[1].click();
  assert.deepEqual(f.opened,[]);assert.equal(f.menus.length,1);
  assert.deepEqual({...f.menus[0].shownAt},{x:120,y:64});
  assert.deepEqual(f.menus[0].items.map((item:any)=>[item.title,item.icon,item.disabled]),[
    ['Snooze for 1 hour','alarm-clock',false],
    ['Snooze until tomorrow','alarm-clock',false],
    ['Snooze for 1 week','alarm-clock',false],
  ]);
  const beforeSnooze=Date.now();
  f.menus[0].items[1].click();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,2);assert.equal(f.changes[1].note.path,'Docs/Regular.md');assert.equal(f.changes[1].action.kind,'snoozed');
  assert.ok(f.changes[1].action.until>=beforeSnooze+24*60*60_000-5000);

  const working=buttons('Docs/Working.md');
  working[0].click();working[1].click();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,2,'busy notes do not settle or snooze via hover buttons');
  assert.equal(f.menus.length,1);assert.deepEqual(f.opened,[]);

  buttons('Docs/Snoozed.md')[0].click();buttons('Docs/Settled.md')[0].click();await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(f.changes.slice(2).map(c=>[c.note.path,c.action.kind]),[['Docs/Snoozed.md','regular'],['Docs/Settled.md','regular']]);
  assert.deepEqual(f.opened,[]);

  const dragEvent=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
  regular[0].dispatchEvent(dragEvent);
  assert.equal(dragEvent.defaultPrevented,true);
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null,'dragging an action button must not start an inbox drag');
  assert.deepEqual(f.draggedFiles,[]);assert.deepEqual(rowEvents,[]);
  const iconChild=regular[0].createSpan({cls:'svg-icon'});
  const childDrag=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
  iconChild.dispatchEvent(childDrag);
  assert.equal(childDrag.defaultPrevented,true);
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null);
  const containerDrag=new f.window.Event('dragstart',{bubbles:true,cancelable:true});
  row('Docs/Regular.md').querySelector('.t3-note-inbox-row-actions')!.dispatchEvent(containerDrag);
  assert.equal(containerDrag.defaultPrevented,true);
  assert.equal(f.view().contentEl.querySelector('[data-t3-inbox-drop]'),null);
  assert.deepEqual(f.draggedFiles,[]);
});

test('hover row actions diff idempotently and clean up when rows leave the view',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const row=(path:string)=>f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
  const container=row('Docs/Regular.md').querySelector('.t3-note-inbox-row-actions')!;
  const [settle,snooze]=Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
  f.controller.refresh();f.controller.refresh();
  assert.equal(row('Docs/Regular.md').querySelector('.t3-note-inbox-row-actions'),container);
  assert.equal(container.querySelectorAll('button')[0],settle);
  assert.equal(container.querySelectorAll('button')[1],snooze);

  f.setNotes([
    {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:2,section:'regular',pinned:false,indicator:{active:0,input:1,total:1,complete:0}},
    {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
  ]);
  f.controller.refresh();
  assert.equal(row('Docs/Regular.md').querySelector('.t3-note-inbox-row-actions'),container,'busy transition keeps exact DOM nodes');
  assert.equal(settle.disabled,true);assert.equal(snooze.disabled,true);

  f.setNotes([
    {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:3,section:'regular',pinned:false,indicator:{active:0,input:0,total:1,complete:1}},
    {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
  ]);
  f.controller.refresh();
  assert.equal(row('Docs/Regular.md').querySelector('.t3-note-inbox-row-actions'),container);
  assert.equal(settle.disabled,false);assert.equal(snooze.disabled,false);
  settle.click();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes[0].note.activity,'updated-activity','reused buttons invoke change with latest note metadata');

  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
  assert.equal(row('Docs/Settled.md').querySelectorAll('.t3-note-inbox-row-actions').length,1);
  f.setNotes([
    {path:'Docs/Regular.md',ids:['Docs/Regular.md'],activity:'updated-activity',updatedAt:3,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:1}},
    {path:'Docs/Settled.md',ids:['Docs/Settled.md'],activity:'a',updatedAt:1,section:'settled',pinned:false,indicator:{active:0,input:0,total:1,complete:0}},
  ]);
  f.controller.refresh();
  assert.deepEqual(Array.from(row('Docs/Regular.md').querySelectorAll('.t3-note-inbox-row-actions button')).map((b:any)=>[b.getAttribute('data-icon'),b.getAttribute('aria-label')]),[['undo-2','Reopen note']]);
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="settled"]')!.click();
  assert.equal(f.view().contentEl.querySelector('.t3-note-inbox-row-actions'),null,'collapsing a shelf removes its row actions');

  f.setNotes([]);f.controller.refresh();
  assert.equal(f.view().contentEl.querySelector('.t3-note-inbox-row-actions'),null,'emptying the inbox removes all row actions');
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
  assert.match(hoverMediaBlocks.join('\n'),/\.t3-note-inbox-explorer\s+\.nav-file-title:hover\s*>\s*\.t3-note-inbox-row-actions\s*\{[^}]*opacity\s*:\s*1[^}]*pointer-events\s*:\s*auto/);
  assert.doesNotMatch(outsideHoverMedia,/:hover[^{]*\.t3-note-inbox-row-actions/,'hover reveal must stay inside @media (hover: hover)');
  assert.match(css,/\.t3-note-inbox-row-action:disabled\s*\{[^}]*pointer-events\s*:\s*none/);
});

test('hover row actions let touch taps open the note while allowing mouse and keyboard clicks',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const overlay=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"] .t3-note-inbox-row-actions')!;
  const [settle,snooze]=Array.from(overlay.querySelectorAll('button')) as HTMLButtonElement[];

  settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1}));
  snooze.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1}));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,0,'synthetic touch click without mouse pointerdown must not settle');
  assert.equal(f.menus.length,0,'synthetic touch click without mouse pointerdown must not open snooze menu');
  assert.deepEqual(f.opened.map(entry=>entry.path),['Docs/Regular.md','Docs/Regular.md'],'synthetic touch clicks on buttons must bubble and open the note');

  settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'touch'}));
  settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'touch'}));
  overlay.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'touch'}));
  overlay.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'touch'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,0,'touch pointerdown + click must not settle');
  assert.deepEqual(f.opened.map(entry=>entry.path),['Docs/Regular.md','Docs/Regular.md','Docs/Regular.md','Docs/Regular.md'],'touch clicks on button and overlay must bubble and open the note');

  settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:0}));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,1,'keyboard Enter/Space click (detail 0) still triggers settle');
  assert.equal(f.opened.length,4,'keyboard click on action button must not open the note');

  snooze.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  overlay.dispatchEvent(new f.window.Event('pointerleave',{bubbles:false}));
  snooze.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
  assert.equal(f.menus.length,1,'mouse pointerdown + pointerleave + click still opens snooze menu');
  assert.equal(f.opened.length,4,'mouse click on action button must not open the note');
});

test('hover row actions suppress slide-off click and auxclick on row title without breaking normal clicks',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
  const regularTitle=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  const [settle]=Array.from(regularTitle.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];
  const workingTitle=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Working.md"]')!;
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
  assert.equal(f.opened.length,0,'slide-off clicks from enabled or disabled hover buttons must not open the note');
  assert.deepEqual(auxHits,[],'slide-off auxclicks from enabled or disabled hover buttons must not reach row title');
  assert.equal(f.changes.length,0,'slide-off releases must not trigger hover actions');

  regularTitle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
  workingTitle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'mouse'}));
  assert.deepEqual(f.opened.map(entry=>entry.path),['Docs/Regular.md','Docs/Working.md'],'subsequent normal clicks on row titles still open notes');

  settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  f.document.body.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'mouse'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  regularTitle.click();
  assert.deepEqual(f.opened.map(entry=>entry.path),['Docs/Regular.md','Docs/Working.md','Docs/Regular.md'],'releasing pointer outside the tree clears suppression on the next tick');
});

test('hover row actions prevent drag on mousedown while bubbling mousedown/pointerdown to window and stopping auxclick',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  f.view().contentEl.querySelector<HTMLButtonElement>('[data-t3-inbox-shelf="working"]')!.click();
  const regularTitle=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  const regularOverlay=regularTitle.querySelector<HTMLElement>('.t3-note-inbox-row-actions')!;
  const [settle]=Array.from(regularOverlay.querySelectorAll('button')) as HTMLButtonElement[];
  const workingTitle=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Working.md"]')!;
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
  const f=await fixture();t.after(()=>f.controller.dispose());
  const regularTitle=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Regular.md"]')!;
  const [settle,snooze]=Array.from(regularTitle.querySelectorAll('.t3-note-inbox-row-actions button')) as HTMLButtonElement[];

  settle.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
  settle.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  settle.dispatchEvent(Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'pen'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.changes.length,1,'delayed pen click on Settle must trigger action');
  assert.deepEqual(f.opened,[],'delayed pen click on Settle must not open note');

  snooze.dispatchEvent(Object.assign(new f.window.Event('pointerdown',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
  regularTitle.dispatchEvent(Object.assign(new f.window.Event('pointerup',{bubbles:true,cancelable:true}),{pointerType:'pen'}));
  await new Promise(resolve=>setTimeout(resolve,0));
  const slideClick=Object.assign(new f.window.Event('click',{bubbles:true,cancelable:true}),{detail:1,pointerType:'pen'});
  regularTitle.dispatchEvent(slideClick);
  assert.equal(slideClick.defaultPrevented,true,'delayed pen slide-off click on row title must be suppressed');
  assert.equal(f.menus.length,0,'delayed pen slide-off must not trigger Snooze menu');
  assert.deepEqual(f.opened,[],'delayed pen slide-off must not open note');
});

test('large-list render keeps exact order and unchanged refresh skips DOM churn and wake timer resets',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  const snoozeAt=Date.now()+60_000;
  const large=Array.from({length:400},(_,i)=>({
    path:`Docs/Note-${String(i).padStart(3,'0')}.md`,
    ids:[`id-${i}`],
    activity:`act-${i}`,
    updatedAt:1_700_000_000_000-i*1000,
    section:i<40?'pinned':i===399?'snoozed':'regular',
    pinned:i<40,
    indicator:{active:0,input:0,total:1,complete:1},
    ...(i===399?{until:snoozeAt}:{}),
  }));
  f.setNotes(large);
  f.controller.refresh();
  assert.equal(f.visiblePaths().length,399,'all 399 pinned+regular notes render while collapsed snoozed shelf stays hidden');
  assert.equal(f.visiblePaths()[0],'Docs/Note-000.md');
  assert.equal(f.visiblePaths()[398],'Docs/Note-398.md');
  const firstRow=f.view().contentEl.querySelector<HTMLElement>('.nav-file-title[data-path="Docs/Note-000.md"]')!;

  // Count DOM mutations and setTimeout calls during unchanged refreshes.
  let mutations=0;
  const observer=new f.window.MutationObserver((recs:any)=>{if(recs.length)mutations+=recs.length;});
  observer.observe(f.view().contentEl,{childList:true,subtree:true,attributes:true});
  const win=f.window as any;
  const origSetTimeout=win.setTimeout;
  let timerResets=0;
  win.setTimeout=(...args:any[])=>{timerResets++;return origSetTimeout(...args);};
  try{
    for(let i=0;i<5;i++){
      f.setNotes(large.map(n=>({...n,ids:[...n.ids],indicator:{...n.indicator}})));
      f.controller.refresh();
    }
    await Promise.resolve();
    assert.equal(mutations,0,'unchanged refreshes perform zero DOM mutations');
    assert.equal(timerResets,0,'unchanged snooze deadline does not churn wake setTimeout');
    assert.equal(f.view().contentEl.querySelector('.nav-file-title[data-path="Docs/Note-000.md"]'),firstRow);
  }finally{
    win.setTimeout=origSetTimeout;
    observer.disconnect();
  }
});
