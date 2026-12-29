import {ItemView,Keymap,Menu,Notice,TFile,addIcon,setIcon,type App,type FileManager,type PaneType,type Plugin,type UserEvent,type WorkspaceLeaf} from 'obsidian';
import {NoteInboxDrag} from './note-inbox-drag';
import {errorText} from '../shared/values';
import {INBOX_SECTIONS,type InboxAction,type InboxNote,type InboxSection} from './note-inbox';

export const NOTE_INBOX_VIEW='t3-note-inbox';
export const NOTE_INBOX_ICON='t3-note-inbox';
const SHELVES=['working','snoozed','settled'] as const;
type Shelf=typeof SHELVES[number];
const labels:Record<Shelf,string>={working:'Working',snoozed:'Snoozed',settled:'Settled'};
const SNOOZE_PRESETS=[['Snooze for 1 hour',60*60_000],['Snooze until tomorrow',24*60*60_000],['Snooze for 1 week',7*24*60*60_000]] as const;
type RowActionMode='active'|'settled'|'snoozed';
interface RowActions {el:HTMLElement;path:string;mode:RowActionMode;busy:boolean;note:InboxNote;buttons:HTMLButtonElement[]}
// T3 Code's wordmark, MIT © 2026 T3 Tools Inc. See THIRD_PARTY_NOTICES.md.
const T3_PATH='M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z';
const T3_ICON_SVG=`<g transform="translate(-8.09 -10.63) scale(0.926)"><path d="${T3_PATH}" fill="currentColor" stroke="none"/></g>`;

export interface InboxViewState {collapsed:InboxSection[]}
export function loadInboxViewState(value:unknown):InboxViewState {
  const raw=value as Partial<InboxViewState>|null;
  return {collapsed:Array.isArray(raw?.collapsed)?SHELVES.filter(section=>raw.collapsed?.includes(section)):[...SHELVES]};
}
export interface InboxHost {
  notes():InboxNote[];
  change(note:InboxNote,action:InboxAction):Promise<void>;
  state():InboxViewState;
  saveState(state:InboxViewState):void;
  attached?():void;
}
interface Row {path:string;note:InboxNote;node:HTMLElement;title:HTMLElement;content:HTMLElement}
interface ShelfHeader {button:HTMLButtonElement;count:HTMLElement}
interface RenderedNoteSnapshot {
  path:string;
  section:InboxSection;
  activity:string;
  ids:string[];
  pinned:boolean;
  until:number|undefined;
  active:number;
  input:number;
}
interface RenderSnapshot {
  collapsedMask:number;
  activePath:string|undefined;
  notes:RenderedNoteSnapshot[];
}
const sameStringArray=(a:readonly string[],b:readonly string[])=>{
  if(a===b)return true;
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
};
const collapsedMaskFor=(collapsed:readonly InboxSection[])=>
  (collapsed.includes('working')?1:0)|(collapsed.includes('snoozed')?2:0)|(collapsed.includes('settled')?4:0);
const preventActionMouseDown=(event:Event)=>{event.preventDefault();};
const blockActionDragStart=(event:Event)=>{event.preventDefault();event.stopPropagation();};
const elementFromTarget=(raw:EventTarget|null):HTMLElement|null=>{
  const node=raw as (HTMLElement&{parentElement?:HTMLElement|null})|null;
  return typeof node?.closest==='function'?node:node?.parentElement??null;
};
type ObsidianDragManager={
  handleDrag?:(el:HTMLElement,fn:(event:DragEvent)=>unknown)=>void;
  dragFile?:(event:DragEvent,file:TFile)=>unknown;
  dragFiles?:(event:DragEvent,files:TFile[])=>unknown;
  onDrag?:(event:DragEvent,draggable:unknown)=>void;
};

/** Native Obsidian sidebar view for T3 inbox notes and collapsible shelves. */
export class NoteInboxView extends ItemView {
  private rows=new Map<string,Row>();
  private headers=new Map<Shelf,ShelfHeader>();
  private rowActions=new Map<HTMLElement,RowActions>();
  private lastRender?:RenderSnapshot;
  private pressed?:HTMLElement;
  private disposePress?:()=>void;
  private selectedPaths=new Set<string>();
  private anchorPath?:string;
  private list?:HTMLElement;
  private spacer?:HTMLElement;
  private empty?:HTMLElement;
  private drag?:NoteInboxDrag;
  private closed=true;
  constructor(leaf:WorkspaceLeaf,private owner:NoteInboxController){super(leaf);}
  getViewType(){return NOTE_INBOX_VIEW;}
  getDisplayText(){return 'T3 inbox';}
  getIcon(){return NOTE_INBOX_ICON;}
  onOpen():Promise<void>{
    this.closed=false;
    this.setup();
    const notes=this.owner.host.notes();
    this.owner.attach(this,notes);
    this.render(notes);
    this.owner.host.attached?.();
    return Promise.resolve();
  }
  onClose():Promise<void>{
    this.closed=true;
    this.owner.detach(this);
    this.drag?.dispose();
    this.drag=undefined;
    this.disposePress?.();
    this.disposePress=undefined;
    this.clearRowActions();
    this.lastRender=undefined;
    this.rows.clear();
    this.headers.clear();
    this.selectedPaths.clear();
    this.anchorPath=undefined;
    this.list=undefined;
    this.spacer=undefined;
    this.empty=undefined;
    this.contentEl.empty();
    return Promise.resolve();
  }
  private setup(){
    if(this.list)return;
    this.contentEl.empty();
    this.contentEl.addClass('nav-files-container');
    this.contentEl.addClass('t3-note-inbox-explorer');
    this.contentEl.setAttribute('role','tree');
    this.contentEl.setAttribute('aria-label','T3 inbox');
    this.list=this.contentEl.createDiv({cls:'nav-folder mod-root t3-note-inbox-list'});
    this.empty=this.contentEl.createDiv({cls:'t3-note-inbox-empty',text:'Notes with T3 streams appear here.'});
    const rowFromEvent=(event:Event):Row|undefined=>{
      const path=elementFromTarget(event.target)?.closest<HTMLElement>('.nav-file-title[data-path]')?.getAttribute('data-path');
      return path?this.rows.get(path):undefined;
    };
    this.list.addEventListener('click',event=>{const row=rowFromEvent(event);if(row)this.onRowClick(event,row);});
    this.list.addEventListener('auxclick',event=>{if(event.button!==1)return;const row=rowFromEvent(event);if(row){event.preventDefault();void this.openFile(row.path,event);}});
    this.list.addEventListener('contextmenu',event=>{const row=rowFromEvent(event);if(row){event.preventDefault();this.openMenu(row.note,event);}});
    this.list.addEventListener('keydown',event=>{const row=rowFromEvent(event);if(row)this.onRowKeydown(event,row);});
    this.drag=new NoteInboxDrag(this.containerEl,this.contentEl,{
      enabled:()=>!this.closed,
      notes:()=>this.owner.host.notes(),
      selected:path=>this.selectedPathsFor(path),
      change:async(note,action)=>{await this.owner.host.change(note,action);this.owner.refresh();},
      error:error=>this.owner.report(error),
    });
    const tree=this.contentEl,doc=tree.ownerDocument;
    const onPointerDown=(event:PointerEvent)=>{
      const raw=event.target as (HTMLElement&{parentElement?:HTMLElement|null})|null;
      const target=typeof raw?.closest==='function'?raw:raw?.parentElement;
      this.pressed=event.pointerType==='touch'?undefined:target?.closest<HTMLElement>('.t3-note-inbox-row-actions')??undefined;
    };
    const onPointerUp=(event:PointerEvent)=>{if(this.pressed&&(!event.target||!tree.contains(event.target as Node)))this.clearPress();};
    const onPointerCancel=()=>{this.clearPress();};
    const suppressRowClick=(event:MouseEvent&{pointerType?:string})=>{
      const pressed=this.pressed;
      if(!pressed||event.pointerType==='touch'||event.detail===0||(!!event.target&&pressed.contains(event.target as Node)))return;
      this.clearPress();event.preventDefault();event.stopPropagation();
    };
    tree.addEventListener('pointerdown',onPointerDown,true);
    for(const name of ['click','auxclick'] as const)tree.addEventListener(name,suppressRowClick,true);
    doc.addEventListener('pointerup',onPointerUp,true);
    doc.addEventListener('pointercancel',onPointerCancel,true);
    this.disposePress=()=>{
      this.clearPress();
      tree.removeEventListener('pointerdown',onPointerDown,true);
      for(const name of ['click','auxclick'] as const)tree.removeEventListener(name,suppressRowClick,true);
      doc.removeEventListener('pointerup',onPointerUp,true);
      doc.removeEventListener('pointercancel',onPointerCancel,true);
    };
  }
  private clearPress(){this.pressed=undefined;}
  private clearRowActions(){
    this.clearPress();
    for(const entry of this.rowActions.values())entry.el.remove();
    this.rowActions.clear();
    for(const stale of Array.from(this.contentEl.querySelectorAll('.t3-note-inbox-row-actions')))stale.remove();
  }
  private snoozeMenu(note:InboxNote,button:HTMLElement){
    const busy=!!note.indicator?.active||!!note.indicator?.input,menu=new Menu();
    for(const [label,delay] of SNOOZE_PRESETS)menu.addItem(item=>item.setTitle(label).setIcon('alarm-clock').setDisabled(busy).onClick(()=>this.owner.runChange([note],{kind:'snoozed',until:Date.now()+delay})));
    const rect=button.getBoundingClientRect();
    menu.showAtPosition({x:rect.left,y:rect.bottom});
  }
  private readonly onActionsAuxClick=(event:Event)=>{
    this.clearPress();
    event.preventDefault();
    event.stopPropagation();
  };
  private readonly onActionsClick=(event:MouseEvent&{pointerType?:string})=>{
    const el=(event.currentTarget as HTMLElement|null)??elementFromTarget(event.target)?.closest<HTMLElement>('.t3-note-inbox-row-actions')??null;
    const allowed=!!el&&event.pointerType!=='touch'&&(!(event.detail>0)||this.pressed===el);
    this.clearPress();
    if(!allowed)return;
    event.stopPropagation();
    const button=elementFromTarget(event.target)?.closest<HTMLButtonElement>('button');
    if(!button||button.disabled)return;
    const entry=el.parentElement?this.rowActions.get(el.parentElement):undefined;
    if(!entry)return;
    const action=button.getAttribute('data-t3-row-action');
    if(action==='settle')this.owner.runChange([entry.note],{kind:'settled'});
    else if(action==='snooze')this.snoozeMenu(entry.note,button);
    else if(action==='restore')this.owner.runChange([entry.note],{kind:'regular'});
  };
  private syncRowActions(visibleRows:Row[]){
    const seen=new Set<HTMLElement>();
    for(const row of visibleRows){
      const elParent=row.title,note=row.note;seen.add(elParent);
      const mode:RowActionMode=note.section==='settled'?'settled':note.section==='snoozed'?'snoozed':'active';
      const busy=mode==='active'&&(!!note.indicator?.active||!!note.indicator?.input);
      const existing=this.rowActions.get(elParent);
      if(existing&&existing.el.parentElement===elParent&&existing.mode===mode){
        existing.note=note;existing.path=note.path;
        if(existing.busy!==busy){
          existing.busy=busy;
          for(const button of existing.buttons)if(button.disabled!==busy)button.disabled=busy;
        }
        continue;
      }
      if(existing){existing.el.remove();this.rowActions.delete(elParent);}
      if(elParent.children.length>1){
        for(const stale of Array.from(elParent.querySelectorAll('.t3-note-inbox-row-actions')))stale.remove();
      }
      const el=elParent.ownerDocument.win.createDiv({cls:'t3-note-inbox-row-actions'});
      el.addEventListener('mousedown',preventActionMouseDown);
      el.addEventListener('click',this.onActionsClick);
      el.addEventListener('auxclick',this.onActionsAuxClick);
      el.addEventListener('dragstart',blockActionDragStart);
      const entry:RowActions={el,path:note.path,mode,busy,note,buttons:[]};
      const addButton=(icon:string,label:string,action:string,disabled:boolean)=>{
        const button=el.createEl('button',{cls:'clickable-icon t3-note-inbox-row-action',attr:{type:'button','aria-label':label,'data-t3-row-action':action,draggable:'false'}});
        button.disabled=disabled;
        setIcon(button,icon);
        entry.buttons.push(button);
      };
      if(mode==='active'){
        addButton('check','Settle note','settle',busy);
        addButton('alarm-clock','Snooze note','snooze',busy);
      }else addButton('undo-2',mode==='snoozed'?'Wake note':'Reopen note','restore',false);
      elParent.appendChild(el);
      this.rowActions.set(elParent,entry);
    }
    if(this.rowActions.size!==seen.size){
      for(const [elParent,entry] of this.rowActions){
        if(seen.has(elParent))continue;
        entry.el.remove();this.rowActions.delete(elParent);
      }
    }
  }
  private attribute(element:HTMLElement,name:string,value:string){
    if(element.getAttribute(name)!==value)element.setAttribute(name,value);
  }
  private noteLabel(path:string){
    const name=path.split('/').at(-1)??path;
    return name.toLowerCase().endsWith('.md')?name.slice(0,-3):name;
  }
  private async openFile(path:string,target?:UserEvent|PaneType|boolean){
    const file=this.app.vault.getAbstractFileByPath(path);
    if(!(file instanceof TFile))return;
    const mode:PaneType|boolean=typeof target==='boolean'||typeof target==='string'?target:target?Keymap.isModEvent(target):false;
    try{await this.app.workspace.getLeaf(mode).openFile(file);}
    catch(error){this.owner.report(error);}
  }
  private selectedPathsFor(path:string){
    return this.selectedPaths.has(path)?[...this.selectedPaths]:[path];
  }
  private syncSelection(){
    for(const [path,row] of this.rows){
      const selected=this.selectedPaths.has(path);
      if(row.title.classList.contains('is-selected')!==selected)row.title.classList.toggle('is-selected',selected);
    }
  }
  private visibleRowPaths(){
    return this.visibleRowTitles().map(el=>el.getAttribute('data-path')).filter((path):path is string=>!!path);
  }
  private onRowClick(event:MouseEvent,row:Row){
    const path=row.path;
    if(!event.ctrlKey&&!event.metaKey){
      if(event.altKey){
        event.preventDefault();
        if(this.selectedPaths.has(path))this.selectedPaths.delete(path);
        else this.selectedPaths.add(path);
        this.anchorPath=path;
        this.syncSelection();
        return;
      }
      if(event.shiftKey){
        event.preventDefault();
        const visible=this.visibleRowPaths();
        const to=visible.indexOf(path);
        if(to<0)return;
        const from=this.anchorPath?visible.indexOf(this.anchorPath):-1;
        if(from<0){
          this.anchorPath=path;
          this.selectedPaths.add(path);
        }else{
          const [start,end]=from<=to?[from,to]:[to,from];
          for(let i=start;i<=end;i++)this.selectedPaths.add(visible[i]);
        }
        this.syncSelection();
        return;
      }
    }
    if(this.selectedPaths.size){
      this.selectedPaths.clear();
      this.syncSelection();
    }
    this.anchorPath=path;
    void this.openFile(path,event);
  }
  private copyPath(file:TFile){
    const slash=file.path.lastIndexOf('/'),dir=slash>0?`${file.path.slice(0,slash)}/`:'',ext=file.extension?`.${file.extension}`:'';
    let index=1,target=`${dir}${file.basename} ${index}${ext}`;
    while(this.app.vault.getAbstractFileByPath(target)){index++;target=`${dir}${file.basename} ${index}${ext}`;}
    return target;
  }
  private async copyFile(file:TFile){
    try{await this.app.vault.copy(file,this.copyPath(file));}
    catch(error){this.owner.report(error);}
  }
  private wireDrag(title:HTMLElement,row:Row){
    const dragManager=(this.app as App&{dragManager?:ObsidianDragManager}).dragManager;
    if(!dragManager?.handleDrag||!dragManager.dragFile)return;
    dragManager.handleDrag(title,event=>{
      const raw=event.target as (HTMLElement&{parentElement?:HTMLElement|null})|null;
      const target=typeof raw?.closest==='function'?raw:raw?.parentElement;
      if(target?.closest('button,.t3-note-inbox-row-actions'))return null;
      const paths=this.selectedPathsFor(row.path);
      if(paths.length>1&&dragManager.dragFiles){
        const files=paths.map(path=>this.app.vault.getAbstractFileByPath(path)).filter((item):item is TFile=>item instanceof TFile);
        if(files.length>1)return dragManager.dragFiles(event,files);
      }
      const file=this.app.vault.getAbstractFileByPath(row.path);
      return file instanceof TFile?dragManager.dragFile!(event,file):null;
    });
  }
  private openMenu(note:InboxNote,event:MouseEvent){
    const paths=this.selectedPathsFor(note.path);
    const fileManager=this.app.fileManager as (FileManager&{promptForFileRename?:(file:TFile)=>void})|undefined;
    if(paths.length>1){
      const notes=paths.map(path=>this.rows.get(path)?.note).filter((item):item is InboxNote=>!!item);
      const files=paths.map(path=>this.app.vault.getAbstractFileByPath(path)).filter((item):item is TFile=>item instanceof TFile);
      if(notes.length>1&&files.length>1){
        const menu=new Menu();
        this.owner.addMenuItems(menu,notes);
        if(fileManager?.promptForDeletion){
          menu.addSeparator();
          menu.addItem(item=>item.setTitle('Delete').setIcon('trash-2').setWarning(true).onClick(()=>{
            void (async()=>{for(const target of files)if(await fileManager.promptForDeletion(target)===false)break;})().catch(error=>this.owner.report(error));
          }));
        }
        this.app.workspace.trigger('files-menu',menu,files,'file-explorer-context-menu',this.leaf);
        menu.showAtMouseEvent(event);
        return;
      }
    }
    const file=this.app.vault.getAbstractFileByPath(note.path);
    if(!(file instanceof TFile))return;
    const menu=new Menu();
    menu.addItem(item=>item.setTitle('Open in new tab').setIcon('file-plus').onClick(()=>{void this.openFile(note.path,'tab');}));
    menu.addItem(item=>item.setTitle('Open to the right').setIcon('separator-vertical').onClick(()=>{void this.openFile(note.path,'split');}));
    menu.addSeparator();
    this.owner.addMenuItems(menu,note);
    menu.addSeparator();
    if(fileManager?.promptForFileRename)menu.addItem(item=>item.setTitle('Rename').setIcon('pencil').onClick(()=>{fileManager.promptForFileRename!(file);}));
    menu.addItem(item=>item.setTitle('Make a copy').setIcon('copy').onClick(()=>{void this.copyFile(file);}));
    if(fileManager?.promptForDeletion)menu.addItem(item=>item.setTitle('Delete').setIcon('trash-2').setWarning(true).onClick(()=>{void fileManager.promptForDeletion(file).catch(error=>this.owner.report(error));}));
    this.app.workspace.trigger('file-menu',menu,file,'file-explorer-context-menu',this.leaf);
    menu.showAtMouseEvent(event);
  }
  private visibleRowTitles(){
    return Array.from(this.list?.querySelectorAll<HTMLElement>('.nav-file-title[role="treeitem"]')??[]);
  }
  private onRowKeydown(event:KeyboardEvent,row:Row){
    const raw=event.target as (HTMLElement&{parentElement?:HTMLElement|null})|null;
    const el=typeof raw?.closest==='function'?raw:raw?.parentElement;
    if(el?.closest('.t3-note-inbox-row-actions'))return;
    const items=this.visibleRowTitles(),index=items.indexOf(row.title);
    let target:HTMLElement|undefined;
    if(event.key==='ArrowDown')target=items[index+1];
    else if(event.key==='ArrowUp')target=items[index-1];
    else if(event.key==='Home')target=items[0];
    else if(event.key==='End')target=items.at(-1);
    else if(event.key==='Enter'||event.key===' '){event.preventDefault();void this.openFile(row.path,event);return;}
    else return;
    event.preventDefault();
    if(target)target.focus();
  }
  private matchesLastRender(notes:InboxNote[],collapsedMask:number,activePath:string|undefined):boolean {
    const previous=this.lastRender;
    if(!previous||previous.collapsedMask!==collapsedMask||previous.activePath!==activePath||previous.notes.length!==notes.length)return false;
    for(let i=0;i<notes.length;i++){
      const note=notes[i],prev=previous.notes[i];
      if(
        note.path!==prev.path
        ||note.section!==prev.section
        ||note.activity!==prev.activity
        ||note.pinned!==prev.pinned
        ||note.until!==prev.until
        ||(note.indicator?.active??0)!==prev.active
        ||(note.indicator?.input??0)!==prev.input
        ||!sameStringArray(note.ids,prev.ids)
      )return false;
    }
    return true;
  }
  render(notes:InboxNote[]){
    if(this.closed)return;
    this.setup();
    const activePath=this.app.workspace.getActiveFile?.()?.path;
    const state=this.owner.host.state();
    const collapsedMask=collapsedMaskFor(state.collapsed);
    if(this.matchesLastRender(notes,collapsedMask,activePath))return;
    this.lastRender={
      collapsedMask,
      activePath,
      notes:notes.map(note=>({
        path:note.path,
        section:note.section,
        activity:note.activity,
        ids:[...note.ids],
        pinned:note.pinned,
        until:note.until,
        active:note.indicator?.active??0,
        input:note.indicator?.input??0,
      })),
    };
    this.drag?.refresh();
    const hasNotes=notes.length>0;
    if(this.empty!.hidden!==hasNotes)this.empty!.hidden=hasNotes;
    if(this.list!.hidden!==!hasNotes)this.list!.hidden=!hasNotes;
    const desired:HTMLElement[]=[],visibleRows:Row[]=[],seenPaths=new Set<string>(),seenShelves=new Set<Shelf>();
    let usedSpacer=false;
    if(hasNotes){
      const bySection:Record<InboxSection,InboxNote[]>={pinned:[],working:[],regular:[],snoozed:[],settled:[]};
      for(const note of notes)bySection[note.section].push(note);
      const firstShelf=SHELVES.find(shelf=>bySection[shelf].length>0||shelf==='settled');
      for(const section of INBOX_SECTIONS){
        const members=bySection[section],shelf=SHELVES.find(candidate=>candidate===section);
        const collapsed=shelf?state.collapsed.includes(shelf):false;
        if(shelf&&(members.length||shelf==='settled')){
          if(shelf===firstShelf){
            this.spacer??=this.list!.createDiv({cls:'t3-note-inbox-spacer',attr:{'aria-hidden':'true'}});
            desired.push(this.spacer);
            usedSpacer=true;
          }
          seenShelves.add(shelf);
          let header=this.headers.get(shelf);
          if(!header){
            const button=this.list!.createEl('button',{cls:'clickable-icon t3-note-inbox-heading',attr:{type:'button','data-t3-inbox-shelf':shelf}});
            button.createSpan({text:labels[shelf]});
            button.createSpan({cls:'t3-note-inbox-rule',attr:{'aria-hidden':'true'}});
            const count=button.createSpan({cls:'t3-note-inbox-count'});
            setIcon(button.createSpan({cls:'t3-note-inbox-chevron'}),'chevron-down');
            button.addEventListener('click',event=>{
              event.stopPropagation();
              const current=this.owner.host.state();
              this.owner.host.saveState({...current,collapsed:current.collapsed.includes(shelf)?current.collapsed.filter(item=>item!==shelf):[...current.collapsed,shelf]});
              this.owner.refresh();
            });
            header={button,count};
            this.headers.set(shelf,header);
          }
          this.attribute(header.button,'aria-expanded',String(!collapsed));
          this.attribute(header.button,'aria-label',`${labels[shelf]}, ${members.length} notes`);
          const countText=String(members.length);
          if(header.count.textContent!==countText)header.count.textContent=countText;
          desired.push(header.button);
        }
        if(!shelf||!collapsed){
          for(const note of members){
            seenPaths.add(note.path);
            let row=this.rows.get(note.path);
            const label=this.noteLabel(note.path);
            const active=note.path===activePath;
            const selected=this.selectedPaths.has(note.path);
            if(!row){
              const node=this.list!.createDiv({cls:'nav-file tree-item'});
              const title=node.createDiv({cls:'nav-file-title tree-item-self is-clickable',attr:{'data-path':note.path,role:'treeitem',tabindex:'-1',title:note.path}});
              const content=title.createDiv({cls:'nav-file-title-content tree-item-inner',text:label});
              row={path:note.path,note,node,title,content};
              this.rows.set(note.path,row);
              this.wireDrag(title,row);
              if(active)title.classList.add('is-active');
              if(selected)title.classList.add('is-selected');
            }else{
              row.note=note;
              if(row.content.textContent!==label)row.content.setText(label);
              if(row.title.classList.contains('is-active')!==active)row.title.classList.toggle('is-active',active);
              if(row.title.classList.contains('is-selected')!==selected)row.title.classList.toggle('is-selected',selected);
            }
            desired.push(row.node);
            visibleRows.push(row);
          }
        }
      }
    }
    if(this.rows.size!==seenPaths.size){
      for(const [path,row] of this.rows)if(!seenPaths.has(path)){row.node.remove();this.rows.delete(path);}
    }
    if(this.selectedPaths.size){
      for(const path of [...this.selectedPaths])if(!seenPaths.has(path))this.selectedPaths.delete(path);
    }
    if(this.anchorPath&&!seenPaths.has(this.anchorPath))this.anchorPath=undefined;
    if(this.headers.size!==seenShelves.size){
      for(const [shelf,header] of this.headers)if(!seenShelves.has(shelf)){header.button.remove();this.headers.delete(shelf);}
    }
    if(this.spacer&&!usedSpacer)this.spacer.remove();
    let previous:HTMLElement|undefined;
    for(const element of desired){
      const expected:ChildNode|null=previous?previous.nextSibling:this.list!.firstChild;
      if(expected!==element)this.list!.insertBefore(element,expected);
      previous=element;
    }
    this.syncRowActions(visibleRows);
    const tabTarget=visibleRows.find(row=>row.path===activePath)??visibleRows[0];
    for(const row of visibleRows){
      const index=row===tabTarget?0:-1;
      if(row.title.tabIndex!==index)row.title.tabIndex=index;
    }
  }
}

export class NoteInboxController {
  private views=new Set<NoteInboxView>();
  private stopped=false;
  private wake?:number;
  private wakeAt?:number;
  constructor(readonly app:App,private plugin:Plugin,readonly host:InboxHost){}
  private findInboxLeaf(){
    const existing=this.app.workspace.getLeavesOfType(NOTE_INBOX_VIEW)[0];
    if(existing)return existing;
    let found:WorkspaceLeaf|undefined;
    this.app.workspace.iterateAllLeaves?.(leaf=>{
      if(found)return;
      const type=leaf.getViewState?.().type;
      const viewType=(leaf.view as {getViewType?:()=>string}|undefined)?.getViewType?.();
      if(type===NOTE_INBOX_VIEW||viewType===NOTE_INBOX_VIEW)found=leaf;
    });
    return found;
  }
  install(){
    if(typeof addIcon==='function')addIcon(NOTE_INBOX_ICON,T3_ICON_SVG);
    const restoreExisting=!!this.app.workspace.layoutReady&&!!this.findInboxLeaf();
    this.plugin.registerView(NOTE_INBOX_VIEW,leaf=>new NoteInboxView(leaf,this));
    this.plugin.addCommand({id:'note-inbox-view',name:'Open T3 inbox',callback:()=>void this.show()});
    this.plugin.registerEvent(this.app.workspace.on('file-open',()=>this.refresh()));
    this.plugin.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.refresh()));
    if(!restoreExisting)this.app.workspace.onLayoutReady(()=>void this.show(false));
  }
  async show(active=true){
    if(this.stopped)return;
    let leaf=this.findInboxLeaf();
    if(!leaf){
      leaf=this.app.workspace.getLeftLeaf?.(false)??undefined;
      if(!leaf)return;
      await leaf.setViewState({type:NOTE_INBOX_VIEW,active});
    }
    if(active)await this.app.workspace.revealLeaf(leaf);
  }
  attach(view:NoteInboxView,notes=this.host.notes()){
    this.views.add(view);
    this.scheduleWake(notes);
  }
  detach(view:NoteInboxView){
    this.views.delete(view);
    if(!this.views.size&&this.wake!==undefined){window.clearTimeout(this.wake);this.wake=undefined;this.wakeAt=undefined;}
  }
  refresh(){
    if(this.stopped||!this.views.size)return;
    const notes=this.host.notes();
    for(const view of this.views)view.render(notes);
    this.scheduleWake(notes);
  }
  private scheduleWake(notes:InboxNote[]){
    if(this.stopped){
      if(this.wake!==undefined){window.clearTimeout(this.wake);this.wake=undefined;this.wakeAt=undefined;}
      return;
    }
    const now=Date.now();
    let next=Infinity;
    for(const note of notes)if(note.until&&note.until>now&&note.until<next)next=note.until;
    if(!Number.isFinite(next)){
      if(this.wake!==undefined){window.clearTimeout(this.wake);this.wake=undefined;this.wakeAt=undefined;}
      return;
    }
    if(this.wake!==undefined&&this.wakeAt===next)return;
    if(this.wake!==undefined)window.clearTimeout(this.wake);
    this.wakeAt=next;
    this.wake=window.setTimeout(()=>{this.wake=undefined;this.wakeAt=undefined;this.refresh();},Math.min(2_147_483_647,Math.max(1,next-now+1)));
  }
  runChange(notes:InboxNote[],action:InboxAction){
    void (async()=>{for(const note of notes)await this.host.change(note,action);})().then(()=>this.refresh(),error=>{this.refresh();this.report(error);});
  }
  addMenuItems(menu:Menu,target:InboxNote|InboxNote[]){
    const notes=Array.isArray(target)?target:[target],unit=notes.length>1?'notes':'note';
    const allPinned=notes.every(note=>note.pinned);
    const restorable=notes.filter(note=>note.section==='settled'||note.section==='snoozed');
    const active=notes.filter(note=>note.section!=='settled'&&note.section!=='snoozed');
    const eligible=active.filter(note=>!note.indicator?.active&&!note.indicator?.input);
    menu.addItem(item=>item.setTitle(allPinned?`Unpin ${unit}`:`Pin ${unit}`).setIcon(allPinned?'pin-off':'pin').onClick(()=>this.runChange(notes,{kind:'pin',value:!allPinned})));
    if(restorable.length)menu.addItem(item=>item.setTitle(restorable.every(note=>note.section==='snoozed')?`Wake ${unit}`:`Reopen ${unit}`).setIcon('undo-2').onClick(()=>this.runChange(restorable,{kind:'regular'})));
    if(active.length){
      const disabled=!eligible.length;
      menu.addItem(item=>item.setTitle(`Settle ${unit}`).setIcon('check').setDisabled(disabled).onClick(()=>this.runChange(eligible,{kind:'settled'})));
      for(const [label,delay] of SNOOZE_PRESETS)menu.addItem(item=>item.setTitle(label).setIcon('alarm-clock').setDisabled(disabled).onClick(()=>this.runChange(eligible,{kind:'snoozed',until:Date.now()+delay})));
    }
  }
  report(error:unknown){new Notice(errorText(error));}
  dispose(){
    if(this.stopped)return;
    this.stopped=true;
    if(this.wake!==undefined)window.clearTimeout(this.wake);
    this.wake=undefined;
    this.wakeAt=undefined;
    this.views.clear();
  }
}
