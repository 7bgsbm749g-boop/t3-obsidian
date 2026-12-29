import {FuzzySuggestModal,Notice,type App,type FuzzyMatch} from 'obsidian';
import {scheduleTimeout} from '../shared/clock';
import {errorText} from '../shared/values';
import type {ThreadChoice} from './thread-target';

export interface ExistingThreadModalOptions {
  emptyText:string;
  loading?:boolean;
  loadingOlder?:boolean;
  back:()=>void;
  onError?:(error:unknown)=>void;
  onClose?:()=>void;
}

export interface ExistingThreadListState {
  loading?:boolean;
  loadingOlder?:boolean;
  error?:string;
  emptyText?:string;
}

function sameDisplayedThreads(left:readonly ThreadChoice[],right:readonly ThreadChoice[]):boolean {
  if(left===right)return true;
  if(left.length!==right.length)return false;
  for(let i=0;i<left.length;i++){
    const a=left[i],b=right[i];
    if(a.id!==b.id||a.title!==b.title||a.status!==b.status)return false;
  }
  return true;
}

/** Progressive existing-thread picker. Opens immediately from cache or in a
 * loading state, keeps typed filters and selection across background updates,
 * and avoids fuzzy-scoring thousands of rows when the query is empty. */
export class ExistingThreadModal extends FuzzySuggestModal<ThreadChoice>{
  private selected=false;
  private disposed=false;
  private opened=false;
  private suppressBack=false;
  private loading=false;
  private loadingOlder=false;
  private statusError?:string;
  private emptyText:string;
  private status?:HTMLElement;
  private observer?:MutationObserver;
  private restoreSelection?:{id:string;query:string};
  private labels=new WeakMap<ThreadChoice,string>();
  constructor(app:App,private threads:ThreadChoice[],private choose:(thread:ThreadChoice)=>Promise<void>,private options:ExistingThreadModalOptions){
    super(app);
    this.setPlaceholder('Choose an existing thread');
    this.emptyText=options.emptyText;
    this.loading=options.loading===true;
    this.loadingOlder=options.loadingOlder===true;
    this.syncEmptyText();
  }
  private syncEmptyText(){
    this.emptyStateText=this.loading?'Loading existing threads…':this.loadingOlder?'Loading older threads…':this.emptyText;
  }
  private updateStatus(){
    if(!this.status)return;
    if(this.loading){this.status.hidden=true;this.status.setText('');return;}
    if(this.loadingOlder){this.status.hidden=false;this.status.setText(this.threads.length?'Showing recent threads · loading older threads…':'Loading older threads…');return;}
    if(this.statusError){this.status.hidden=false;this.status.setText(this.statusError);return;}
    this.status.hidden=true;this.status.setText('');
  }
  private restoreSelected(){
    const saved=this.restoreSelection;
    if(!saved)return;
    if((this.inputEl?.value??'')!==saved.query){this.restoreSelection=undefined;return;}
    const rows=Array.from(this.modalEl?.querySelectorAll<HTMLElement>('[data-t3-existing-thread]')??[]);
    const index=rows.findIndex(row=>row.dataset.t3ExistingThread===saved.id);
    if(index<0)return;
    const chooser=(this as unknown as {chooser?:{setSelectedItem?:(index:number,scroll:boolean)=>void}}).chooser;
    if(typeof chooser?.setSelectedItem==='function')chooser.setSelectedItem(index,false);
    this.restoreSelection=undefined;
  }
  private refreshInput(){
    if(this.opened&&typeof this.inputEl?.dispatchEvent==='function'&&typeof Event==='function'){
      this.inputEl.dispatchEvent(new Event('input'));
    }
  }
  setThreads(threads:ThreadChoice[],state:ExistingThreadListState={}){
    if(this.disposed)return;
    const previousEmpty=this.emptyStateText;
    const changed=!sameDisplayedThreads(this.threads,threads);
    const selected=this.modalEl?.querySelector<HTMLElement>('.suggestion-item.is-selected')?.dataset?.t3ExistingThread;
    this.restoreSelection=changed&&selected?{id:selected,query:this.inputEl?.value??''}:undefined;
    this.threads=threads;
    if(state.loading!==undefined)this.loading=state.loading;
    if(state.loadingOlder!==undefined)this.loadingOlder=state.loadingOlder;
    if(state.emptyText!==undefined)this.emptyText=state.emptyText;
    if(state.error!==undefined)this.statusError=state.error||undefined;
    else if(state.loading===false&&state.loadingOlder===false)this.statusError=undefined;
    this.syncEmptyText();
    this.updateStatus();
    if(changed||!this.threads.length&&previousEmpty!==this.emptyStateText)this.refreshInput();
  }
  setStatus(loadingOlder:boolean,error?:string){
    if(this.disposed)return;
    const previousEmpty=this.emptyStateText;
    this.loading=false;
    this.loadingOlder=loadingOlder;
    this.statusError=error;
    this.syncEmptyText();
    this.updateStatus();
    if(!this.threads.length&&previousEmpty!==this.emptyStateText)this.refreshInput();
  }
  /** Close programmatically without refocusing the composer (e.g. parent abort or error). */
  dismiss(){
    this.suppressBack=true;
    this.close();
  }
  onOpen(){
    this.opened=true;
    void super.onOpen?.();
    if(typeof this.modalEl?.createDiv==='function'){
      this.status=this.modalEl.createDiv({cls:'send-to-t3-import-status',attr:{role:'status','aria-live':'polite'}});
      this.updateStatus();
    }
    const win=this.modalEl?.ownerDocument?.defaultView;
    if(win&&typeof win.MutationObserver==='function'){
      this.observer=new win.MutationObserver(()=>this.restoreSelected());
      this.observer.observe(this.modalEl,{childList:true,subtree:true});
    }
  }
  onClose(){
    if(this.disposed)return;
    this.disposed=true;
    this.observer?.disconnect();
    this.observer=undefined;
    this.options.onClose?.();
    super.onClose?.();
    if(!this.suppressBack)scheduleTimeout(()=>{if(!this.selected)this.options.back();},0);
  }
  getItems(){return this.threads;}
  getItemText(thread:ThreadChoice){
    let label=this.labels.get(thread);
    if(label===undefined){
      label=`${thread.title} · ${thread.status} · ${thread.id.slice(0,8)}`;
      this.labels.set(thread,label);
    }
    return label;
  }
  getSuggestions(query:string){
    if(!query){
      const limit=typeof this.limit==='number'&&this.limit>0?this.limit:100;
      const count=Math.min(this.threads.length,limit);
      const matches:FuzzyMatch<ThreadChoice>[]=[];
      for(let i=0;i<count;i++)matches.push({item:this.threads[i],match:{score:0,matches:[]}});
      return matches;
    }
    return super.getSuggestions(query);
  }
  renderSuggestion(match:FuzzyMatch<ThreadChoice>,el:HTMLElement){
    super.renderSuggestion(match,el);
    if(el?.dataset)el.dataset.t3ExistingThread=match.item.id;
  }
  onChooseItem(thread:ThreadChoice){
    this.selected=true;
    void this.choose(thread).catch(error=>{
      if(this.options.onError)this.options.onError(error);
      else new Notice(`T3 Code: ${errorText(error)}`,10000);
      this.options.back();
    });
  }
}
