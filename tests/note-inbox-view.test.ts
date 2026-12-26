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
  assert.equal(f.tabs.firstElementChild,inboxTab);
  f.controller.refresh();
  assert.equal(f.tabs.firstElementChild,inboxTab,'reordered inbox tab stays where the user moved it');
});

test('layout-ready preserves an existing restored inbox leaf and Open T3 inbox reveals it',async(t)=>{
  const f=await fixture(undefined,{existingLeaf:true});t.after(()=>f.controller.dispose());
  assert.equal(f.leftLeafCreates(),0,'must not open a second leaf when layout already restored one');
  assert.equal(f.app.workspace.getLeavesOfType('t3-note-inbox').length,1);
  await f.controller.show(true);
  assert.equal(f.revealed(),1);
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

test('context menu provides inbox actions, triggers file-menu, and respects busy state',async(t)=>{
  const f=await fixture();t.after(()=>f.controller.dispose());
  f.app.workspace.on('file-menu',(menu:any,_file:any,source:string)=>{
    assert.equal(source,'t3-note-inbox');
    menu.addItem((item:any)=>item.setTitle('Native action').setIcon('file'));
  });
  for(const header of Array.from(f.view().contentEl.querySelectorAll<HTMLButtonElement>('.t3-note-inbox-heading')))header.click();

  const openMenu=(path:string)=>{
    const row=f.view().contentEl.querySelector<HTMLElement>(`.nav-file-title[data-path="${path}"]`)!;
    const event=new f.window.Event('contextmenu',{bubbles:true,cancelable:true});
    row.dispatchEvent(event);
    return f.menus.at(-1)!;
  };

  // Regular note: Open actions + Pin + Settle + 3 Snooze + file-menu extension.
  const regularMenu=openMenu('Docs/Regular.md');
  assert.ok(regularMenu.shownAt);
  const titles=regularMenu.items.filter(item=>!item.separator).map(item=>item.title);
  assert.ok(titles.includes('Open in new tab'));
  assert.ok(titles.includes('Pin note'));
  assert.ok(titles.includes('Settle note'));
  assert.ok(titles.includes('Snooze for 1 hour'));
  assert.ok(titles.includes('Snooze until tomorrow'));
  assert.ok(titles.includes('Snooze for 1 week'));
  assert.ok(titles.includes('Native action'));
  assert.equal(regularMenu.items.find(item=>item.title==='Settle note').disabled,false);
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
  assert.equal(started.transferred['text/plain'],'Docs/Regular.md');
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
  assert.equal(f.view().contentEl.querySelector('.nav-file-title[data-path="Docs/Working.md"]'),workingRow);
  assert.equal(regularRow.getAttribute('data-t3-completion-glow'),'note');

  // Closing the view detaches cleanly.
  await f.view().onClose();
  assert.equal(f.view().contentEl.children.length,0);
});
