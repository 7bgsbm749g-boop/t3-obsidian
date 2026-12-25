import {records} from '../shared/values';
import {readControlsSnapshot} from '../connection/wire-readers';
import {interactiveApproval,validApprovalDecision,pendingApprovals,closedThreadApprovals,type ApprovalTarget,type ApprovalDecision,type PendingApproval} from './approvals';
import {questionKey,targetsByThread} from './questions';
import type {InlineActivity} from '../conversations/inline-thread';
import type {ThreadAccess} from '../conversations/thread-stream';

interface ApprovalCommand {type:'thread.approval.respond';commandId:string;threadId:string;requestId:string;decision:ApprovalDecision;createdAt:string}
export interface ApprovalRecord {target:ApprovalTarget;command?:ApprovalCommand;uncertain?:boolean;resolved?:boolean}
interface ApprovalView {request?:PendingApproval;status:'loading'|'pending'|'submitting'|'resolved'|'unavailable'|'error';detail?:string;fresh?:boolean}
interface ApprovalStore {load():ApprovalRecord[];save(records:ApprovalRecord[]):void}

/** Device-local write-ahead decisions. Refresh and reconnect never submit a command. */
export class ApprovalController {
  private records=new Map<string,ApprovalRecord>();
  private views=new Map<string,ApprovalView>();
  private listeners=new Set<()=>void>();
  private reads=new Map<string,Promise<void>>();
  private sends=new Map<string,Promise<void>>();
  private watched=new Map<string,{target:ApprovalTarget;count:number}>();
  private stopped=false;
  constructor(private access:(environmentId:string)=>Promise<ThreadAccess>,private store:ApprovalStore,private newId:()=>string,private now=()=>new Date().toISOString()){
    for(const record of store.load()){
      if(!record?.target||![record.target.environmentId,record.target.threadId,record.target.requestId].every(v=>typeof v==='string'&&v.length))continue;
      const command=record.command;
      if(command&&(command.type!=='thread.approval.respond'||command.threadId!==record.target.threadId||command.requestId!==record.target.requestId||!validApprovalDecision(command.decision)||typeof command.commandId!=='string'||!command.commandId||typeof command.createdAt!=='string'||!command.createdAt))continue;
      this.records.set(questionKey(record.target),record);
    }
  }
  dispose(){this.stopped=true;this.listeners.clear();this.watched.clear();}
  subscribe(listener:()=>void){this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
  /** Native response projections need controls refreshed before their text reaches disk. */
  watch(target:ApprovalTarget){
    const key=questionKey(target),old=this.watched.get(key);
    if(old)old.count++;
    else{this.watched.set(key,{target,count:1});void this.refresh([target]);}
    let closed=false;
    return ()=>{if(closed)return;closed=true;const entry=this.watched.get(key);if(entry&&--entry.count===0)this.watched.delete(key);};
  }
  watchedTargets(){return [...this.watched.values()].map(entry=>entry.target);}
  private notify(){if(!this.stopped)for(const listener of this.listeners)listener();}
  private persist(){this.store.save([...this.records.values()]);}
  record(target:ApprovalTarget){const key=questionKey(target);let record=this.records.get(key);if(!record){record={target};this.records.set(key,record);}return record;}
  view(target:ApprovalTarget):ApprovalView{return this.views.get(questionKey(target))??(this.records.get(questionKey(target))?.resolved?{status:'resolved'}:{status:'loading'});}
  async refresh(targets:ApprovalTarget[]){
    await Promise.all([...targetsByThread(targets)].map(async([key,group])=>{
      const old=this.reads.get(key),work=(async()=>{await old;if(!this.stopped)await this.read(group);})();this.reads.set(key,work);
      try{await work;}finally{if(this.reads.get(key)===work)this.reads.delete(key);}
    }));
  }
  private async read(targets:ApprovalTarget[]){
    try{
      const first=targets[0],access=await this.access(first.environmentId);
      const snapshot=readControlsSnapshot(await access.api(`/api/orchestration/threads/${encodeURIComponent(first.threadId)}`));
      if(snapshot.thread.id!==first.threadId)throw Error('T3 returned an invalid approval snapshot.');
      if(this.stopped)return;
      const activities:InlineActivity[]=snapshot.thread.activities,pending=pendingApprovals(activities),closed=closedThreadApprovals(snapshot.thread);
      for(const target of targets){
        const key=questionKey(target),record=this.record(target),request=pending.find(a=>a.requestId===target.requestId&&interactiveApproval(a.kind));
        const terminal=closed.has(target.requestId)||activities.some(a=>a.kind==='approval.resolved'&&a.payload?.requestId===target.requestId);
        if(terminal||record.resolved){record.resolved=true;delete record.command;delete record.uncertain;this.views.set(key,{status:'resolved',fresh:true});}
        else this.views.set(key,{request,fresh:true,status:request?(record.command?(record.uncertain&&!this.sends.has(key)?'error':'submitting'):'pending'):'unavailable',...(record.uncertain?{detail:'Connection lost during submission. Retry the saved decision.'}:!request?{detail:'This approval is unavailable. Check the thread in T3.'}:{})});
      }
      this.persist();
    }catch(error){if(!this.stopped)for(const target of targets){const old=this.view(target);if(old.status!=='resolved')this.views.set(questionKey(target),{...old,status:'error',fresh:false,detail:error instanceof Error?error.message:'Cannot refresh T3 approvals.'});}}
    finally{this.notify();}
  }
  submit(target:ApprovalTarget,decision:ApprovalDecision):Promise<void>{
    const key=questionKey(target),old=this.sends.get(key);if(old)return old;
    const work=this.send(target,decision);this.sends.set(key,work);
    void work.finally(()=>{if(this.sends.get(key)===work)this.sends.delete(key);}).catch(()=>{});return work;
  }
  private async send(target:ApprovalTarget,decision:ApprovalDecision){
    if(!validApprovalDecision(decision))throw Error('Unsupported approval decision.');
    await this.refresh([target]);if(this.stopped)return;
    const view=this.view(target),record=this.record(target);
    if(view.status==='resolved')return;
    if(!view.request||!view.fresh)throw Error(view.detail??'Refresh this approval before responding.');
    if(!record.command&&!view.request.options.some(option=>option.decision===decision))throw Error('This approval option is no longer available.');
    if(record.command&&record.command.decision!==decision)throw Error('Retry the saved decision before choosing a different response.');
    if(record.command&&!record.uncertain)return;
    if(!record.command){
      try{
        const access=await this.access(target.environmentId);
        const snapshot=readControlsSnapshot(await access.api(`/api/orchestration/threads/${encodeURIComponent(target.threadId)}`));
        if(snapshot.thread.id!==target.threadId)throw Error('T3 returned an invalid approval snapshot.');
        const current=pendingApprovals(snapshot.thread.activities).find(a=>a.requestId===target.requestId);
        if(this.stopped||record.resolved||closedThreadApprovals(snapshot.thread).has(target.requestId)||!current){await this.refresh([target]);return;}
        if(!interactiveApproval(current.kind)||!current.options.some(option=>option.decision===decision))throw Error('This approval option is no longer available.');
        record.command={type:'thread.approval.respond',commandId:this.newId(),threadId:target.threadId,requestId:target.requestId,decision,createdAt:this.now()};
        record.uncertain=true;
        this.persist();
      }catch(error){delete record.command;delete record.uncertain;throw error;}
    }
    if(this.stopped)return;
    this.views.set(questionKey(target),{request:view.request,status:'submitting'});this.notify();
    try{
      const access=await this.access(target.environmentId);
      // A refresh may resolve the request while access is being established.
      if(this.stopped||record.resolved||!record.command)return;
      const command=record.command;
      await access.api('/api/orchestration/dispatch',command);
      if(record.command===command&&!record.resolved){delete record.uncertain;this.persist();}
    }
    catch(error){if(record.resolved)return;record.uncertain=true;try{this.persist();}catch{/* Preserve the exact command in memory. */}this.views.set(questionKey(target),{request:view.request,status:'error',detail:`${error instanceof Error?error.message:'Submission failed.'} Retry the saved decision.`});this.notify();throw error;}
    await this.refresh([target]);
  }
}

export function loadApprovalRecords(value:unknown):ApprovalRecord[]{
  return records(value) as unknown as ApprovalRecord[];
}
