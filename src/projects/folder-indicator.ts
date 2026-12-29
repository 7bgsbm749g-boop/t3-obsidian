import {type FolderLink} from './folder-link';
import {type NoteIndicator} from '../responses/explorer-responses';
import {noteFolders,setActiveTitle} from '../ui/activity-titles';

const LINKED_FOLDER_BADGE_CLASS='send-to-t3-linked-folder-badge';
const NOTE_INDICATOR_CLASS='send-to-t3-note-indicator';
// Lucide link, matching Obsidian's Link to T3 Code menu icon.
const LINK_PATHS=['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71','M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'];

const noFolderNote=(_title:HTMLElement):string|undefined=>undefined;
const decoratedLinkedByRoot=new WeakMap<ParentNode,Set<HTMLElement>>();
const decoratedNotesByRoot=new WeakMap<ParentNode,Set<HTMLElement>>();

function cssString(value:string):string {
  let out='"';
  for(let i=0;i<value.length;i++){
    const code=value.charCodeAt(i);
    if(code===0x22||code===0x5c)out+='\\'+value[i];
    else if(code===0x0a||code===0x0d||code===0x0c||code===0x00)out+=`\\${code.toString(16)} `;
    else out+=value[i];
  }
  return out+'"';
}

function supportsQuerySelector(root:ParentNode):boolean {
  return typeof (root as {querySelector?:unknown}).querySelector==='function';
}

function applyLinkedFolder(title:HTMLElement,link:FolderLink|undefined):boolean {
  let badge=title.querySelector<HTMLElement>('.'+LINKED_FOLDER_BADGE_CLASS);
  if(!link){badge?.remove();return false;}
  if(!badge){
    const doc=title.ownerDocument;
    badge=doc.win.createSpan();badge.className=LINKED_FOLDER_BADGE_CLASS;
    badge.setAttribute('role','img');
    const icon=doc.win.createSvg('svg');
    for(const [key,value] of Object.entries({class:'send-to-t3-linked-folder-logo',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))icon.setAttribute(key,value);
    for(const d of LINK_PATHS){const path=doc.win.createSvg('path');path.setAttribute('d',d);icon.appendChild(path);}
    badge.appendChild(icon);title.appendChild(badge);
  }
  const label=`Linked to T3 Code project: ${link.projectTitle}`;
  if(badge.title!==label)badge.title=label;
  if(badge.getAttribute('aria-label')!==label)badge.setAttribute('aria-label',label);
  return true;
}

function applyNoteIndicator(
  title:HTMLElement,
  notes:Map<string,NoteIndicator>,
  folders:Set<string>,
  unreadFolders:Set<string>,
  folderNote:(title:HTMLElement)=>string|undefined,
):boolean {
  const folder=title.classList.contains('nav-folder-title');
  const dataPath=title.getAttribute('data-path')??'';
  const path=folder?folderNote(title):dataPath;
  const note=path?notes.get(path):undefined;
  const active=!!note?.active,input=!!note?.input;
  const unread=!!note?.unread,collapsed=folder&&title.parentElement?.classList.contains('is-collapsed');
  const glow=unread?'note':collapsed&&unreadFolders.has(dataPath)?'branch':undefined;
  if(glow){if(title.getAttribute('data-t3-completion-glow')!==glow)title.setAttribute('data-t3-completion-glow',glow);}
  else if(title.hasAttribute('data-t3-completion-glow'))title.removeAttribute('data-t3-completion-glow');
  const activeTitle=active||(folder&&folders.has(dataPath));
  setActiveTitle(title.querySelector<HTMLElement>(folder?'.nav-folder-title-content':'.nav-file-title-content'),activeTitle);
  let indicator=title.querySelector<HTMLElement>('.'+NOTE_INDICATOR_CLASS);
  if(!active&&!input){
    indicator?.remove();
    return Boolean(glow||activeTitle);
  }
  if(!indicator){indicator=title.ownerDocument.win.createSpan();indicator.className=NOTE_INDICATOR_CLASS;indicator.setAttribute('role','img');title.appendChild(indicator);}
  const label=[active?`${note.active} active T3 ${note.active===1?'response':'responses'}`:'',input?`${note.input} T3 ${note.input===1?'response needs':'responses need'} input`:''].filter(Boolean).join('; ');
  if(indicator.title!==label)indicator.title=label;
  if(indicator.getAttribute('aria-label')!==label)indicator.setAttribute('aria-label',label);
  return true;
}

/** Decorates exact linked folders without marking every descendant they route. */
export function decorateLinkedFolders(root:ParentNode,links:FolderLink[]):void{
  const linked=new Map<string,FolderLink>();
  for(const link of links)if(link.folderPath!=='/')linked.set(link.folderPath,link);
  if(!supportsQuerySelector(root)){
    for(const title of Array.from(root.querySelectorAll<HTMLElement>('.nav-folder-title[data-path]'))){
      applyLinkedFolder(title,linked.get(title.getAttribute('data-path')??''));
    }
    return;
  }
  let tracked=decoratedLinkedByRoot.get(root);
  if(!tracked){
    tracked=new Set<HTMLElement>();
    for(const badge of Array.from(root.querySelectorAll<HTMLElement>('.'+LINKED_FOLDER_BADGE_CLASS))){
      if(badge.parentElement)tracked.add(badge.parentElement);
    }
    decoratedLinkedByRoot.set(root,tracked);
  }
  const candidates=new Set<HTMLElement>();
  for(const title of tracked)if(title.isConnected!==false)candidates.add(title);
  if(linked.size>0){
    try{
      const selector=[...linked.keys()].map(folderPath=>`.nav-folder-title[data-path=${cssString(folderPath)}]`).join(',');
      for(const title of Array.from(root.querySelectorAll<HTMLElement>(selector)))candidates.add(title);
    }catch{
      for(const title of Array.from(root.querySelectorAll<HTMLElement>('.nav-folder-title[data-path]')))candidates.add(title);
    }
  }
  tracked.clear();
  for(const title of candidates){
    if(applyLinkedFolder(title,linked.get(title.getAttribute('data-path')??'')))tracked.add(title);
  }
}

export function decorateNoteIndicators(root:ParentNode,notes:Map<string,NoteIndicator>,folderNote:(title:HTMLElement)=>string|undefined=noFolderNote):void {
  const folders=noteFolders(notes,'active');
  const unreadFolders=noteFolders(notes,'unread');
  if(!supportsQuerySelector(root)){
    for(const title of Array.from(root.querySelectorAll<HTMLElement>('.nav-file-title[data-path], .nav-folder-title[data-path]'))){
      applyNoteIndicator(title,notes,folders,unreadFolders,folderNote);
    }
    return;
  }
  let tracked=decoratedNotesByRoot.get(root);
  if(!tracked){
    tracked=new Set<HTMLElement>();
    for(const el of Array.from(root.querySelectorAll<HTMLElement>('[data-t3-completion-glow], .'+NOTE_INDICATOR_CLASS+', [data-t3-active-title]'))){
      const title=el.hasAttribute('data-t3-completion-glow')?el:el.parentElement;
      if(title)tracked.add(title);
    }
    decoratedNotesByRoot.set(root,tracked);
  }
  const candidates=new Set<HTMLElement>();
  for(const title of tracked)if(title.isConnected!==false)candidates.add(title);
  const selectors:string[]=[];
  const folderPaths=new Set<string>();
  let hasSignal=false;
  for(const [path,note] of notes){
    if(!note.active&&!note.input&&!note.unread)continue;
    hasSignal=true;
    selectors.push(`.nav-file-title[data-path=${cssString(path)}]`);
  }
  for(const folderPath of folders)folderPaths.add(folderPath);
  for(const folderPath of unreadFolders)folderPaths.add(folderPath);
  for(const folderPath of folderPaths)selectors.push(`.nav-folder-title[data-path=${cssString(folderPath)}]`);
  if(selectors.length>0){
    try{
      for(const title of Array.from(root.querySelectorAll<HTMLElement>(selectors.join(','))))candidates.add(title);
    }catch{
      for(const title of Array.from(root.querySelectorAll<HTMLElement>('.nav-file-title[data-path], .nav-folder-title[data-path]')))candidates.add(title);
    }
  }
  if(hasSignal&&folderNote!==noFolderNote){
    for(const title of Array.from(root.querySelectorAll<HTMLElement>('.nav-folder-title[data-path]'))){
      const notePath=folderNote(title);
      if(notePath){
        const note=notes.get(notePath);
        if(note&&(note.active||note.input||note.unread))candidates.add(title);
      }
    }
  }
  tracked.clear();
  for(const title of candidates){
    if(applyNoteIndicator(title,notes,folders,unreadFolders,folderNote))tracked.add(title);
  }
}

interface IndicatorSnapshot {
  notes:Map<string,{active:number;input:number;complete:number;total:number;unread:number}>;
  links:Array<{folderPath:string;projectTitle:string}>;
}

interface ExplorerState {
  observer:MutationObserver;
  ownerRoot:HTMLElement;
  indexed:boolean;
  indexDirty:boolean;
  filesByPath:Map<string,HTMLElement[]>;
  foldersByPath:Map<string,HTMLElement[]>;
  allFolders:HTMLElement[];
  decoratedLinked:Set<HTMLElement>;
  decoratedNotes:Set<HTMLElement>;
}

function hasStructuralMutation(records:MutationRecord[]|undefined):boolean {
  if(!records)return true;
  for(const record of records){
    if(record.type==='childList'||record.attributeName==='data-path')return true;
  }
  return false;
}

function sameIndicatorSnapshot(prev:IndicatorSnapshot|undefined,notes:Map<string,NoteIndicator>,links:FolderLink[]):boolean {
  if(!prev||prev.notes.size!==notes.size||prev.links.length!==links.length)return false;
  for(const [path,note] of notes){
    const old=prev.notes.get(path);
    if(!old||old.active!==note.active||old.input!==note.input||old.complete!==note.complete||old.total!==note.total||old.unread!==(note.unread??0))return false;
  }
  for(let i=0;i<links.length;i++){
    const old=prev.links[i],next=links[i];
    if(old.folderPath!==next.folderPath||old.projectTitle!==next.projectTitle)return false;
  }
  return true;
}

function captureSnapshot(notes:Map<string,NoteIndicator>,links:FolderLink[]):IndicatorSnapshot {
  const savedNotes=new Map<string,{active:number;input:number;complete:number;total:number;unread:number}>();
  for(const [path,note] of notes){
    savedNotes.set(path,{active:note.active,input:note.input,complete:note.complete,total:note.total,unread:note.unread??0});
  }
  return {notes:savedNotes,links:links.map(link=>({folderPath:link.folderPath,projectTitle:link.projectTitle}))};
}

function hasActiveNote(notes:Map<string,NoteIndicator>):boolean {
  for(const note of notes.values())if(note.active>0)return true;
  return false;
}

function rebuildIndex(explorer:HTMLElement,entry:ExplorerState,seedExisting:boolean):void {
  entry.filesByPath.clear();
  entry.foldersByPath.clear();
  entry.allFolders.length=0;
  for(const title of Array.from(explorer.querySelectorAll<HTMLElement>('.nav-file-title[data-path], .nav-folder-title[data-path]'))){
    const path=title.getAttribute('data-path');
    if(!path)continue;
    if(title.classList.contains('nav-folder-title')){
      entry.allFolders.push(title);
      let list=entry.foldersByPath.get(path);
      if(!list){list=[];entry.foldersByPath.set(path,list);}
      list.push(title);
    }else{
      let list=entry.filesByPath.get(path);
      if(!list){list=[];entry.filesByPath.set(path,list);}
      list.push(title);
    }
  }
  if(seedExisting){
    for(const badge of Array.from(explorer.querySelectorAll<HTMLElement>('.'+LINKED_FOLDER_BADGE_CLASS))){
      if(badge.parentElement)entry.decoratedLinked.add(badge.parentElement);
    }
    for(const el of Array.from(explorer.querySelectorAll<HTMLElement>('[data-t3-completion-glow], .'+NOTE_INDICATOR_CLASS+', [data-t3-active-title]'))){
      const title=el.hasAttribute('data-t3-completion-glow')?el:el.parentElement;
      if(title)entry.decoratedNotes.add(title);
    }
  }
  entry.indexDirty=false;
}

function decorateLinkedIndexed(entry:ExplorerState,links:FolderLink[]):void {
  const linked=new Map<string,FolderLink>();
  for(const link of links)if(link.folderPath!=='/')linked.set(link.folderPath,link);
  const candidates=new Set<HTMLElement>();
  for(const title of entry.decoratedLinked)if(title.isConnected!==false)candidates.add(title);
  for(const folderPath of linked.keys()){
    const list=entry.foldersByPath.get(folderPath);
    if(list)for(const title of list)candidates.add(title);
  }
  entry.decoratedLinked.clear();
  for(const title of candidates){
    if(applyLinkedFolder(title,linked.get(title.getAttribute('data-path')??'')))entry.decoratedLinked.add(title);
  }
}

function decorateNotesIndexed(
  entry:ExplorerState,
  notes:Map<string,NoteIndicator>,
  folderNote:(title:HTMLElement)=>string|undefined,
):void {
  const folders=noteFolders(notes,'active');
  const unreadFolders=noteFolders(notes,'unread');
  const candidates=new Set<HTMLElement>();
  for(const title of entry.decoratedNotes)if(title.isConnected!==false)candidates.add(title);
  let hasSignal=false;
  for(const [path,note] of notes){
    if(!note.active&&!note.input&&!note.unread)continue;
    hasSignal=true;
    const files=entry.filesByPath.get(path);
    if(files)for(const title of files)candidates.add(title);
  }
  for(const folderPath of folders){
    const list=entry.foldersByPath.get(folderPath);
    if(list)for(const title of list)candidates.add(title);
  }
  for(const folderPath of unreadFolders){
    const list=entry.foldersByPath.get(folderPath);
    if(list)for(const title of list)candidates.add(title);
  }
  if(hasSignal&&folderNote!==noFolderNote){
    for(const title of entry.allFolders){
      const notePath=folderNote(title);
      if(notePath){
        const note=notes.get(notePath);
        if(note&&(note.active||note.input||note.unread))candidates.add(title);
      }
    }
  }
  entry.decoratedNotes.clear();
  for(const title of candidates){
    if(applyNoteIndicator(title,notes,folders,unreadFolders,folderNote))entry.decoratedNotes.add(title);
  }
}

/** refresh() redraws now. poll() redraws only when the indicator state
 * changed, or while a response is active: tab bars owned by Obsidian or other
 * plugins can re-render their titles without an event. poll() reports
 * whether it redrew. */
export interface FolderIndicatorController {refresh():void;poll():boolean;dispose():void}
export function installFolderIndicators(roots:()=>Iterable<HTMLElement>,getLinks:()=>FolderLink[],getNotes:()=>Map<string,NoteIndicator>=()=>new Map(),folderNote:(title:HTMLElement)=>string|undefined=noFolderNote,decorateTabs:(notes:Map<string,NoteIndicator>)=>void=()=>{}):FolderIndicatorController{
  let stopped=false,scheduled=false;
  const explorers=new Map<HTMLElement,ExplorerState>(),ownedRoots=new Set<HTMLElement>();
  const clearRoot=(element:HTMLElement)=>{
    for(const title of Array.from(element.querySelectorAll<HTMLElement>('[data-t3-completion-glow]')))title.removeAttribute('data-t3-completion-glow');
    for(const title of Array.from(element.querySelectorAll<HTMLElement>('.nav-file-title-content[data-t3-active-title], .nav-folder-title-content[data-t3-active-title]')))setActiveTitle(title,false);
    for(const badge of Array.from(element.querySelectorAll('.'+LINKED_FOLDER_BADGE_CLASS+', .'+NOTE_INDICATOR_CLASS)))badge.remove();
  };
  const schedule=()=>{if(stopped||scheduled)return;scheduled=true;void Promise.resolve().then(()=>{scheduled=false;refresh();}).catch(()=>{scheduled=false;});};
  let applied:IndicatorSnapshot|undefined;
  const refresh=(force=true):boolean=>{
    if(stopped)return false;
    const currentRoots=new Set(roots()),notes=getNotes(),links=getLinks();
    const stateChanged=!sameIndicatorSnapshot(applied,notes,links);
    const active=hasActiveNote(notes);
    const sameRoots=ownedRoots.size===currentRoots.size&&[...currentRoots].every(current=>ownedRoots.has(current));
    if(!force&&!active&&!stateChanged&&sameRoots)return false;

    const explorersConnected=():boolean=>{
      if(!explorers.size)return false;
      for(const [explorer,entry] of explorers){
        if(!currentRoots.has(entry.ownerRoot)||explorer.isConnected===false)return false;
      }
      return true;
    };

    // Active 1s polling only needs to keep tab bars in sync; explorer containers
    // already observe DOM changes via MutationObserver.
    if(!force&&!stateChanged&&sameRoots&&explorersConnected()){
      decorateTabs(notes);
      return true;
    }

    applied=captureSnapshot(notes,links);
    if(!sameRoots){
      for(const previous of ownedRoots)if(!currentRoots.has(previous)){clearRoot(previous);ownedRoots.delete(previous);}
      for(const current of currentRoots)ownedRoots.add(current);
    }

    decorateTabs(notes);

    const activeExplorers=new Map<HTMLElement,HTMLElement>();
    if(!force&&sameRoots&&explorersConnected()){
      for(const [explorer,entry] of explorers)activeExplorers.set(explorer,entry.ownerRoot);
    }else{
      for(const current of currentRoots){
        for(const explorer of Array.from(current.querySelectorAll<HTMLElement>('.nav-files-container'))){
          activeExplorers.set(explorer,current);
        }
      }
    }

    for(const [explorer,entry] of explorers)if(!activeExplorers.has(explorer)){entry.observer.disconnect();explorers.delete(explorer);}
    for(const [explorer,ownerRoot] of activeExplorers){
      let entry=explorers.get(explorer);
      let seedExisting=false;
      if(!entry){
        const created:ExplorerState={
          observer:undefined as unknown as MutationObserver,
          ownerRoot,
          indexed:false,
          indexDirty:true,
          filesByPath:new Map(),
          foldersByPath:new Map(),
          allFolders:[],
          decoratedLinked:new Set(),
          decoratedNotes:new Set(),
        };
        const observer=new MutationObserver(records=>{
          if(Array.isArray(records)&&records.length===0)return;
          if(hasStructuralMutation(records))created.indexDirty=true;
          schedule();
        });
        observer.observe(explorer,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-path']});
        created.observer=observer;
        created.indexed=supportsQuerySelector(explorer)&&typeof observer.takeRecords==='function';
        explorers.set(explorer,created);
        entry=created;
        seedExisting=true;
      }else{
        entry.ownerRoot=ownerRoot;
      }

      if(entry.indexed){
        const pending=entry.observer.takeRecords?.();
        if(pending?.length&&hasStructuralMutation(pending))entry.indexDirty=true;
        if(entry.indexDirty)rebuildIndex(explorer,entry,seedExisting);
        decorateLinkedIndexed(entry,links);
        decorateNotesIndexed(entry,notes,folderNote);
        entry.observer.takeRecords?.();
      }else{
        decorateLinkedFolders(explorer,links);
        decorateNoteIndicators(explorer,notes,folderNote);
        entry.observer.takeRecords?.();
      }
    }
    return true;
  };
  refresh();
  return {refresh:()=>refresh(),poll:()=>refresh(false),dispose(){stopped=true;decorateTabs(new Map());for(const entry of explorers.values())entry.observer.disconnect();explorers.clear();for(const current of ownedRoots)clearRoot(current);ownedRoots.clear();}};
}
