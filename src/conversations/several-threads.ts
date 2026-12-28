import {setIcon,type App,type FuzzyMatch} from 'obsidian';
import {projectKey,RequestDeliveryError} from '../app/bridge';
import type {NoteFileAttachment} from '../connection/note-attachment';
import {errorText} from '../shared/values';
import {responseRegion} from '../responses/native-response-projection';
import type {ChatDestination} from './chat-ui';
import {endInsertionOffset} from './inline-thread';
import {ImportThreadPicker,type ImportThread,type ThreadListHost} from './run-import-ui';

/** Where the replies of one prompt are in the note. `tail` is the text below the
 * newest one. A saved reply has no markers left, so its ID alone cannot place the next. */
export interface ReplyGroup {tail?:string;ids:string[]}
/** What the sends of one composer share. `noteFile` and `accepted` belong to `prompt`, which at least one thread got. */
export interface SeveralSend {replies:ReplyGroup;prompt?:string;noteFile?:NoteFileAttachment;accepted:string[]}

export function rememberReply(document:string,id:string,group:ReplyGroup):void {
  const end=responseRegion(document,id)?.to;
  if(end===undefined)return;
  group.ids.push(id);group.tail=document.slice(end).replace(/^\n{1,2}/,'');
}
/** The place directly below the earlier replies, or undefined before the first one. */
export function nextReplyOffset(document:string,group:ReplyGroup|undefined):number|undefined {
  if(group?.tail===undefined)return;
  const below=(ids:string[])=>{for(const id of [...ids].reverse()){
    let end:number|undefined;
    try{end=responseRegion(document,id)?.to;}catch{/* An edited block cannot place the next reply. */}
    if(end!==undefined)return end+(/^\n{0,2}/.exec(document.slice(end))?.[0].length??0);
  }return undefined;};
  const newest=below(group.ids.slice(-1));if(newest!==undefined)return newest;
  const tail=document.length-group.tail.length;
  // Text that was typed directly before the tail must not be split.
  if(group.tail&&document.endsWith(group.tail)&&(tail===0||document[tail-1]==='\n'))return tail;
  return (group.tail?below(group.ids):undefined)??endInsertionOffset(document);
}

export interface FailedSend {destination:ChatDestination;error:string;unconfirmed:boolean}
/** One send at a time, in list order. A failure does not stop the other threads. */
export async function sendToEach(destinations:readonly ChatDestination[],send:(destination:ChatDestination)=>Promise<void>):Promise<FailedSend[]>{
  const failures:FailedSend[]=[];
  for(const destination of destinations)try{await send(destination);}
  catch(error){failures.push({destination,error:errorText(error),unconfirmed:error instanceof RequestDeliveryError&&error.deliveryUnconfirmed});}
  return failures;
}
export function severalSendNotice(total:number,failures:readonly FailedSend[]):string {
  const threads=total===1?'thread':'threads';
  if(!failures.length)return `Sent to ${total} ${threads}.`;
  return [`Sent to ${total-failures.length} of ${total} ${threads}.`,...failures.map(failure=>`${failure.destination.label}: ${failure.error}`)].join('\n');
}

const destinationKey=(destination:Pick<ChatDestination,'threadId'>)=>destination.threadId??'new';
interface SeveralThreadsOptions {
  newThread:ChatDestination;newThreadProject:string;
  /** Threads that the note used before, newest first. */
  previous:readonly string[];selected:readonly ChatDestination[];
  choose(destinations:ChatDestination[]):void;back():void;
}
/** The native fuzzy picker with check marks. A choice keeps the picker open. */
export class SeveralThreadsPicker extends ImportThreadPicker {
  private chosen=new Map<string,ChatDestination>();
  private fresh:ImportThread;
  private confirmed=false;
  private summary?:HTMLElement;
  private confirmButton?:HTMLButtonElement;
  constructor(app:App,host:ThreadListHost,private options:SeveralThreadsOptions){
    super(app,host,new AbortController(),async()=>{},()=>{});
    this.reopen='Reopen this list';
    // The message box gets the focus, not the menu button that had it before.
    this.shouldRestoreSelection=false;
    this.setPlaceholder('Select threads by name, project or machine…');
    this.fresh={id:'new',projectId:'',title:options.newThread.label,updatedAt:'',status:'Idle',project:{id:'',title:options.newThreadProject,workspaceRoot:''},projectLabel:options.newThreadProject};
    for(const destination of options.selected)this.chosen.set(destinationKey(destination),destination);
    this.scope.register(['Mod'],'Enter',event=>{event.preventDefault();this.confirm();return false;});
  }
  getItems(){
    const threads=super.getItems(),used=this.options.previous.flatMap(id=>threads.find(thread=>thread.id===id)??[]);
    return [...used,this.fresh,...threads.filter(thread=>!used.includes(thread))];
  }
  renderSuggestion(match:FuzzyMatch<ImportThread>,el:HTMLElement){
    const item=match.item;
    if(item===this.fresh){
      el.addClass('send-to-t3-import-thread');el.dataset.t3ImportThread='new';
      el.createDiv({cls:'send-to-t3-import-project',text:item.projectLabel});
      el.createDiv({cls:'send-to-t3-import-title',text:item.title});
    }else{
      super.renderSuggestion(match,el);
      if(this.options.previous.includes(item.id))el.querySelector('.send-to-t3-import-meta')?.createSpan({text:'Used in this note'});
    }
    el.addClass('send-to-t3-several-row');
    // A click on a row keeps the focus in the search box, so the next search can start.
    el.addEventListener('mousedown',event=>event.preventDefault());
    setIcon(el.createSpan({cls:'send-to-t3-several-check',attr:{'aria-hidden':'true'}}),'check');
    el.setAttribute('aria-checked',String(this.chosen.has(item.id)));
  }
  selectSuggestion(match:FuzzyMatch<ImportThread>){
    const item=match.item;
    if(!this.chosen.delete(item.id))this.chosen.set(item.id,this.destination(item));
    const key=item===this.fresh?'new':`${projectKey(item.project)}:${item.id}`;
    for(const row of Array.from(this.modalEl.querySelectorAll<HTMLElement>('[data-t3-import-thread]')))if(row.dataset.t3ImportThread===key)row.setAttribute('aria-checked',String(this.chosen.has(item.id)));
    this.update();
  }
  private destination(item:ImportThread):ChatDestination {
    return item===this.fresh?this.options.newThread:{threadId:item.id,projectKey:projectKey(item.project),label:item.title,status:item.status,detail:`${item.title} · ${item.status}`};
  }
  /** Selected threads in the order of the list. A thread that is not listed now stays selected, last. */
  private selectedThreads():ChatDestination[]{
    const listed=this.getItems().flatMap(item=>this.chosen.get(item.id)??[]);
    return [...listed,...[...this.chosen.values()].filter(destination=>!listed.includes(destination))];
  }
  private update(){
    const selected=this.selectedThreads();
    this.summary?.setText(selected.length?selected.map(destination=>destination.label).join(' · '):'Select the threads that get this prompt.');
    if(this.confirmButton){this.confirmButton.disabled=!selected.length;this.confirmButton.setText(selected.length===1?'Use 1 thread':`Use ${selected.length} threads`);}
  }
  onOpen(){
    super.onOpen();
    const footer=this.modalEl.createDiv({cls:'send-to-t3-several-footer'});
    this.summary=footer.createDiv({cls:'send-to-t3-several-summary',attr:{role:'status','aria-live':'polite'}});
    this.confirmButton=footer.createEl('button',{cls:'mod-cta',attr:{type:'button'}});
    this.confirmButton.addEventListener('click',()=>this.confirm());
    this.update();
  }
  private confirm(){
    const selected=this.selectedThreads();if(!selected.length||this.confirmed)return;
    this.confirmed=true;this.close();this.options.choose(selected);
  }
  onClose(){super.onClose();if(!this.confirmed)this.options.back();}
}
