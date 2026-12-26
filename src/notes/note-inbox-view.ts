import {ItemView,Keymap,Menu,Notice,TFile,addIcon,setIcon,type App,type PaneType,type Plugin,type UserEvent,type WorkspaceLeaf} from 'obsidian';
import {NoteInboxDrag} from './note-inbox-drag';
import {errorText} from '../shared/values';
import {INBOX_SECTIONS,type InboxAction,type InboxNote,type InboxSection} from './note-inbox';

export const NOTE_INBOX_VIEW='t3-note-inbox';
export const NOTE_INBOX_ICON='t3-note-inbox';
const SHELVES=['working','snoozed','settled'] as const;
type Shelf=typeof SHELVES[number];
const labels:Record<Shelf,string>={working:'Working',snoozed:'Snoozed',settled:'Settled'};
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

/** Native Obsidian sidebar view for T3 inbox notes and collapsible shelves. */
export class NoteInboxView extends ItemView {
  private rows=new Map<string,Row>();
  private headers=new Map<Shelf,HTMLButtonElement>();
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
    this.owner.attach(this);
    this.render(this.owner.host.notes());
    this.owner.host.attached?.();
    return Promise.resolve();
  }
  onClose():Promise<void>{
    this.closed=true;
    this.owner.detach(this);
    this.drag?.dispose();
    this.drag=undefined;
    this.rows.clear();
    this.headers.clear();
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
    this.drag=new NoteInboxDrag(this.containerEl,this.contentEl,{
      enabled:()=>!this.closed,
      notes:()=>this.owner.host.notes(),
      selected:path=>[path],
      change:async(note,action)=>{await this.owner.host.change(note,action);this.owner.refresh();},
      error:error=>this.owner.report(error),
    });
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
  private openMenu(note:InboxNote,event:MouseEvent){
    const file=this.app.vault.getAbstractFileByPath(note.path);
    if(!(file instanceof TFile))return;
    const menu=new Menu();
    menu.addItem(item=>item.setTitle('Open in new tab').setIcon('file-plus').onClick(()=>{void this.openFile(note.path,'tab');}));
    menu.addItem(item=>item.setTitle('Open to the right').setIcon('separator-vertical').onClick(()=>{void this.openFile(note.path,'split');}));
    this.owner.addMenuItems(menu,note);
    this.app.workspace.trigger('file-menu',menu,file,NOTE_INBOX_VIEW,this.leaf);
    menu.showAtMouseEvent(event);
  }
  private visibleRowTitles(){
    return Array.from(this.list?.querySelectorAll<HTMLElement>('.nav-file-title[role="treeitem"]')??[]);
  }
  private onRowKeydown(event:KeyboardEvent,row:Row){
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
  render(notes:InboxNote[]){
    if(this.closed)return;
    this.setup();
    this.drag?.refresh();
    const hasNotes=notes.length>0;
    if(this.empty!.hidden!==hasNotes)this.empty!.hidden=hasNotes;
    if(this.list!.hidden!==!hasNotes)this.list!.hidden=!hasNotes;
    const desired:HTMLElement[]=[],seenPaths=new Set<string>(),seenShelves=new Set<Shelf>();
    const activePath=this.app.workspace.getActiveFile?.()?.path;
    if(hasNotes){
      const state=this.owner.host.state();
      const firstShelf=SHELVES.find(shelf=>notes.some(note=>note.section===shelf)||shelf==='settled');
      for(const section of INBOX_SECTIONS){
        const members=notes.filter(note=>note.section===section),shelf=SHELVES.find(candidate=>candidate===section);
        if(shelf&&(members.length||shelf==='settled')){
          if(shelf===firstShelf){
            this.spacer??=this.list!.createDiv({cls:'t3-note-inbox-spacer',attr:{'aria-hidden':'true'}});
            desired.push(this.spacer);
          }
          seenShelves.add(shelf);
          let header=this.headers.get(shelf);
          if(!header){
            header=this.list!.createEl('button',{cls:'clickable-icon t3-note-inbox-heading',attr:{type:'button','data-t3-inbox-shelf':shelf}});
            header.createSpan({text:labels[shelf]});
            header.createSpan({cls:'t3-note-inbox-rule',attr:{'aria-hidden':'true'}});
            header.createSpan({cls:'t3-note-inbox-count'});
            setIcon(header.createSpan({cls:'t3-note-inbox-chevron'}),'chevron-down');
            header.addEventListener('click',event=>{
              event.stopPropagation();
              const current=this.owner.host.state();
              this.owner.host.saveState({...current,collapsed:current.collapsed.includes(shelf)?current.collapsed.filter(item=>item!==shelf):[...current.collapsed,shelf]});
              this.owner.refresh();
            });
            this.headers.set(shelf,header);
          }
          this.attribute(header,'aria-expanded',String(!state.collapsed.includes(shelf)));
          this.attribute(header,'aria-label',`${labels[shelf]}, ${members.length} notes`);
          const count=header.querySelector<HTMLElement>('.t3-note-inbox-count')!;
          if(count.textContent!==String(members.length))count.textContent=String(members.length);
          desired.push(header);
        }
        if(!shelf||!state.collapsed.includes(shelf)){
          for(const note of members){
            seenPaths.add(note.path);
            let row=this.rows.get(note.path);
            if(!row){
              const node=this.list!.createDiv({cls:'nav-file tree-item'});
              const title=node.createDiv({cls:'nav-file-title tree-item-self is-clickable',attr:{'data-path':note.path,draggable:'true',role:'treeitem',tabindex:'-1',title:note.path}});
              const content=title.createDiv({cls:'nav-file-title-content tree-item-inner'});
              row={path:note.path,note,node,title,content};
              this.rows.set(note.path,row);
              title.addEventListener('click',event=>{void this.openFile(row!.path,event);});
              title.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();void this.openFile(row!.path,event);}});
              title.addEventListener('contextmenu',event=>{event.preventDefault();this.openMenu(row!.note,event);});
              title.addEventListener('keydown',event=>this.onRowKeydown(event,row!));
            }
            row.note=note;
            const label=this.noteLabel(note.path);
            if(row.content.textContent!==label)row.content.setText(label);
            const active=note.path===activePath;
            if(row.title.classList.contains('is-active')!==active)row.title.classList.toggle('is-active',active);
            desired.push(row.node);
          }
        }
      }
    }
    for(const [path,row] of this.rows)if(!seenPaths.has(path)){row.node.remove();this.rows.delete(path);}
    for(const [shelf,header] of this.headers)if(!seenShelves.has(shelf)){header.remove();this.headers.delete(shelf);}
    if(this.spacer&&!desired.includes(this.spacer))this.spacer.remove();
    let previous:HTMLElement|undefined;
    for(const element of desired){
      const expected:ChildNode|null=previous?previous.nextSibling:this.list!.firstChild;
      if(expected!==element)this.list!.insertBefore(element,expected);
      previous=element;
    }
    const visibleRows=[...this.rows.values()].filter(row=>desired.includes(row.node));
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
  constructor(readonly app:App,private plugin:Plugin,readonly host:InboxHost){}
  install(){
    if(typeof addIcon==='function')addIcon(NOTE_INBOX_ICON,T3_ICON_SVG);
    this.plugin.registerView(NOTE_INBOX_VIEW,leaf=>new NoteInboxView(leaf,this));
    this.plugin.addCommand({id:'note-inbox-view',name:'Open T3 inbox',callback:()=>void this.show()});
    this.plugin.registerEvent(this.app.workspace.on('file-open',()=>this.refresh()));
    this.plugin.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.refresh()));
    this.app.workspace.onLayoutReady(()=>void this.show(false));
  }
  async show(active=true){
    if(this.stopped)return;
    let leaf:WorkspaceLeaf|undefined=this.app.workspace.getLeavesOfType(NOTE_INBOX_VIEW)[0];
    if(!leaf){
      leaf=this.app.workspace.getLeftLeaf?.(false)??undefined;
      if(!leaf)return;
      await leaf.setViewState({type:NOTE_INBOX_VIEW,active});
    }
    if(active)await this.app.workspace.revealLeaf(leaf);
  }
  attach(view:NoteInboxView){
    this.views.add(view);
    this.scheduleWake(this.host.notes());
  }
  detach(view:NoteInboxView){
    this.views.delete(view);
    if(!this.views.size&&this.wake){window.clearTimeout(this.wake);this.wake=undefined;}
  }
  refresh(){
    if(this.stopped||!this.views.size)return;
    const notes=this.host.notes();
    for(const view of this.views)view.render(notes);
    this.scheduleWake(notes);
  }
  private scheduleWake(notes:InboxNote[]){
    if(this.wake)window.clearTimeout(this.wake);
    this.wake=undefined;
    if(this.stopped)return;
    const now=Date.now(),next=Math.min(...notes.flatMap(note=>note.until&&note.until>now?[note.until]:[]));
    if(Number.isFinite(next))this.wake=window.setTimeout(()=>this.refresh(),Math.min(2_147_483_647,Math.max(1,next-now+1)));
  }
  private runChange(note:InboxNote,action:InboxAction){
    void this.host.change(note,action).then(()=>this.refresh()).catch(error=>this.report(error));
  }
  addMenuItems(menu:Menu,note:InboxNote){
    menu.addSeparator();
    menu.addItem(item=>item.setTitle(note.pinned?'Unpin note':'Pin note').setIcon(note.pinned?'pin-off':'pin').onClick(()=>this.runChange(note,{kind:'pin',value:!note.pinned})));
    if(note.section==='settled'||note.section==='snoozed')menu.addItem(item=>item.setTitle(note.section==='settled'?'Reopen note':'Wake note').setIcon('undo-2').onClick(()=>this.runChange(note,{kind:'regular'})));
    else {
      const busy=!!note.indicator.active||!!note.indicator.input;
      menu.addItem(item=>item.setTitle('Settle note').setIcon('check').setDisabled(busy).onClick(()=>this.runChange(note,{kind:'settled'})));
      for(const [label,delay] of [['Snooze for 1 hour',60*60_000],['Snooze until tomorrow',24*60*60_000],['Snooze for 1 week',7*24*60*60_000]] as const)menu.addItem(item=>item.setTitle(label).setIcon('alarm-clock').setDisabled(busy).onClick(()=>this.runChange(note,{kind:'snoozed',until:Date.now()+delay})));
    }
  }
  report(error:unknown){new Notice(errorText(error));}
  dispose(){
    if(this.stopped)return;
    this.stopped=true;
    if(this.wake)window.clearTimeout(this.wake);
    this.wake=undefined;
    this.views.clear();
  }
}
