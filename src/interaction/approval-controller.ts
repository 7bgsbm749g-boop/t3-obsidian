import {records} from '../shared/values';
import {readControlsSnapshot} from '../connection/wire-readers';
import {abortableRead} from '../connection/t3-api';
import {interactiveApproval,validApprovalDecision,pendingApprovals,closedThreadApprovals,type ApprovalTarget,type ApprovalDecision,type PendingApproval} from './approvals';
import {questionKey,targetsByThread} from './questions';
import type {InlineActivity} from '../conversations/inline-thread';
import type {ThreadAccess} from '../conversations/thread-stream';
import type {WireRuntimeRequest} from '../connection/wire-types';

interface ApprovalCommand {type:'thread.approval.respond';commandId:string;threadId:string;requestId:string;decision:ApprovalDecision;createdAt:string}
export interface ApprovalRecord {target:ApprovalTarget;command?:ApprovalCommand;uncertain?:boolean;resolved?:boolean}
interface ApprovalView {request?:PendingApproval;status:'loading'|'pending'|'submitting'|'resolved'|'unavailable'|'error';detail?:string;fresh?:boolean}
interface ApprovalStore {load():ApprovalRecord[];save(records:ApprovalRecord[]):void}
interface ApprovalReadBatch {targets:Map<string,ApprovalTarget>;work:Promise<void>}

/** Device-local write-ahead decisions. Refresh and reconnect never submit a command. */
export class ApprovalController {
  private records=new Map<string,ApprovalRecord>();
  private views=new Map<string,ApprovalView>();
  private listeners=new Set<()=>void>();
  private reads=new Map<string,ApprovalReadBatch>();
  private sends=new Map<string,Promise<void>>();
  private watched=new Map<string,{target:ApprovalTarget;count:number}>();
  private sequences=new Map<string,number>();
  private checkedAt=new Map<string,number>();
  private readControllers=new Set<AbortController>();
  private saved='';
  private dirty=false;
  private stopped=false;
  constructor(private access:(environmentId:string)=>Promise<ThreadAccess>,private store:ApprovalStore,private newId:()=>string,private now=()=>new Date().toISOString()){
    for(const record of store.load()){
      if(!record?.target||![record.target.environmentId,record.target.threadId,record.target.requestId].every(v=>typeof v==='string'&&v.length))continue;
      const command=record.command;
      if(command&&(command.type!=='thread.approval.respond'||command.threadId!==record.target.threadId||command.requestId!==record.target.requestId||!validApprovalDecision(command.decision)||typeof command.commandId!=='string'||!command.commandId||typeof command.createdAt!=='string'||!command.createdAt))continue;
      this.records.set(questionKey(record.target),record);
    }
    this.saved=JSON.stringify([...this.records.values()]);
  }
  dispose(){
    this.stopped=true;
    for(const controller of this.readControllers)controller.abort(Error('Approval controls closed.'));
    this.listeners.clear();
    this.watched.clear();
  }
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
  private persist(){
    const values=[...this.records.values()],bytes=JSON.stringify(values);
    if(bytes!==this.saved){this.store.save(values);this.saved=bytes;}
    this.dirty=false;
  }
  record(target:ApprovalTarget){const key=questionKey(target);let record=this.records.get(key);if(!record){record={target};this.records.set(key,record);}return record;}
  view(target:ApprovalTarget):ApprovalView{return this.views.get(questionKey(target))??(this.records.get(questionKey(target))?.resolved?{status:'resolved'}:{status:'loading'});}
  async refresh(targets:ApprovalTarget[],maxAge=0){
    await Promise.all([...targetsByThread(targets)].map(async([key,group])=>{
      const checked=this.checkedAt.get(key),age=checked===undefined?Infinity:Date.now()-checked;
      if(!this.dirty&&maxAge>0&&age>=0&&age<maxAge&&group.every(target=>this.view(target).fresh))return;
      const old=this.reads.get(key);
      if(old){for(const target of group)old.targets.set(questionKey(target),target);await old.work;return;}
      const batch:ApprovalReadBatch={targets:new Map(group.map(target=>[questionKey(target),target])),work:Promise.resolve()};
      batch.work=Promise.resolve().then(()=>this.read(batch.targets,batch,key));this.reads.set(key,batch);
      try{await batch.work;}finally{if(this.reads.get(key)===batch)this.reads.delete(key);}
    }));
  }
  private async readFresh(target:ApprovalTarget){
    const key=JSON.stringify([target.environmentId,target.threadId]),old=this.reads.get(key);
    const batch:ApprovalReadBatch={targets:new Map([[questionKey(target),target]]),work:Promise.resolve()};
    batch.work=Promise.resolve().then(async()=>{await old?.work;if(!this.stopped)await this.read(batch.targets,batch,key);});
    this.reads.set(key,batch);
    try{await batch.work;}finally{if(this.reads.get(key)===batch)this.reads.delete(key);}
  }
  private async read(targetMap:Map<string,ApprovalTarget>,batch:ApprovalReadBatch,threadKey:string){
    const controller=new AbortController();
    this.readControllers.add(controller);
    try{
      if(this.stopped)return;
      const first=targetMap.values().next().value;if(!first)return;
      const access=await abortableRead(this.access(first.environmentId),controller.signal);
      const snapshot=readControlsSnapshot(await abortableRead(access.api(`/api/orchestration/threads/${encodeURIComponent(first.threadId)}?controlOnly=true`,undefined,{signal:controller.signal}),controller.signal));
      if(snapshot.thread.id!==first.threadId)throw Error('T3 returned an invalid approval snapshot.');
      if(this.stopped)return;
      if(typeof snapshot.snapshotSequence==='number'&&Number.isSafeInteger(snapshot.snapshotSequence)){
        if(snapshot.snapshotSequence<(this.sequences.get(threadKey)??-1))return;
        this.sequences.set(threadKey,snapshot.snapshotSequence);
      }
      this.apply([...targetMap.values()],snapshot.thread);
      this.checkedAt.set(threadKey,Date.now());
    }catch(error){if(!this.stopped)for(const target of targetMap.values()){const old=this.view(target);if(old.status!=='resolved')this.views.set(questionKey(target),{...old,status:'error',fresh:false,detail:error instanceof Error?error.message:'Cannot refresh T3 approvals.'});}}
    finally{
      this.readControllers.delete(controller);
      if(this.reads.get(threadKey)===batch)this.reads.delete(threadKey);
      this.notify();
    }
  }
  /** Consume the existing direct response feed; never open a second tool stream. */
  observe(environmentId:string,threadId:string,activities:InlineActivity[],snapshotSequence?:number){
    if(this.stopped)return;
    const key=JSON.stringify([environmentId,threadId]);
    if(typeof snapshotSequence==='number'&&Number.isSafeInteger(snapshotSequence)){
      if(snapshotSequence<(this.sequences.get(key)??-1))return;
      this.sequences.set(key,snapshotSequence);
    }
    if(!Array.isArray(activities)||!activities.length)return;
    const observed=new Set(activities.filter(a=>a.kind==='approval.requested'||a.kind==='approval.resolved').map(activity=>activity.payload?.requestId));
    if(!observed.size)return;
    const targets=[...new Map([
      ...this.watchedTargets(),
      ...[...this.records.values()].map(record=>record.target),
      ...pendingApprovals(activities).filter(request=>interactiveApproval(request.kind)).map(request=>({environmentId,threadId,requestId:request.requestId})),
    ].filter(target=>target.environmentId===environmentId&&target.threadId===threadId&&observed.has(target.requestId)).map(target=>[questionKey(target),target])).values()];
    if(!targets.length)return;
    try{this.apply(targets,{activities});this.checkedAt.set(key,Date.now());}catch{this.checkedAt.delete(key);/* The next refresh reads these approvals again. */}
    this.notify();
  }
  private apply(targets:ApprovalTarget[],thread:{activities:InlineActivity[];session?:{status:string}|null;latestTurn?:{turnId:string;state:string}|null;v2Requests?:Record<string,WireRuntimeRequest>}){
    const activities=thread.activities,pending=pendingApprovals(activities),closed=closedThreadApprovals(thread);
    const stopped=thread.session?.status==='stopped'||thread.session?.status==='interrupted';
    const turn=thread.latestTurn,turnTerminal=!!turn&&['completed','interrupted','cancelled'].includes(turn.state);
    for(const target of targets){
      const key=questionKey(target),record=this.record(target),request=pending.find(a=>a.requestId===target.requestId&&interactiveApproval(a.kind));
      const remote=thread.v2Requests?.[target.requestId];
      const remotePending=!!remote&&remote.status==='pending'&&remote.responseCapability?.type!=='not_resumable';
      const remoteTerminal=!!remote&&(typeof remote.status==='string'&&(remote.status!=='pending'||remote.responseCapability?.type==='not_resumable')||stopped);
      const prior=this.view(target).request;
      const agedTurnClosed=!request&&remotePending&&!!prior&&turnTerminal&&prior.turnId===turn.turnId;
      const terminal=closed.has(target.requestId)||activities.some(a=>a.kind==='approval.resolved'&&a.payload?.requestId===target.requestId)||remoteTerminal||agedTurnClosed;
      if(terminal||record.resolved){
        if(!record.resolved||record.command||record.uncertain){record.resolved=true;delete record.command;delete record.uncertain;this.dirty=true;}
        this.views.set(key,{status:'resolved',fresh:true});
      }else{
        const current=request??(remotePending&&prior&&interactiveApproval(prior.kind)?prior:undefined);
        this.views.set(key,{request:current,fresh:true,status:current?(record.command?(record.uncertain&&!this.sends.has(key)?'error':'submitting'):'pending'):'unavailable',...(record.uncertain?{detail:'Connection lost during submission. Retry the saved decision.'}:!current?{detail:'This approval is unavailable. Check the thread in T3.'}:{})});
      }
    }
    if(this.dirty)this.persist();
  }
  submit(target:ApprovalTarget,decision:ApprovalDecision):Promise<void>{
    const key=questionKey(target),old=this.sends.get(key);if(old)return old;
    const work=this.send(target,decision);this.sends.set(key,work);
    void work.finally(()=>{if(this.sends.get(key)===work)this.sends.delete(key);}).catch(()=>{});return work;
  }
  private async send(target:ApprovalTarget,decision:ApprovalDecision){
    if(!validApprovalDecision(decision))throw Error('Unsupported approval decision.');
    await this.readFresh(target);if(this.stopped)return;
    const key=questionKey(target),view=this.view(target),record=this.record(target);
    if(view.status==='resolved')return;
    if(!view.request||!view.fresh)throw Error(view.detail??'Refresh this approval before responding.');
    if(!record.command&&!view.request.options.some(option=>option.decision===decision))throw Error('This approval option is no longer available.');
    if(record.command&&record.command.decision!==decision){
      if(record.uncertain){this.views.set(key,{request:view.request,fresh:true,status:'error',detail:'Connection lost during submission. Retry the saved decision.'});this.notify();}
      throw Error('Retry the saved decision before choosing a different response.');
    }
    if(record.command&&!record.uncertain)return;
    if(!record.command){
      try{
        record.command={type:'thread.approval.respond',commandId:this.newId(),threadId:target.threadId,requestId:target.requestId,decision,createdAt:this.now()};
        record.uncertain=true;
        this.persist();
      }catch(error){delete record.command;delete record.uncertain;throw error;}
    }
    if(this.stopped)return;
    this.views.set(key,{request:view.request,status:'submitting'});this.notify();
    try{
      const access=await this.access(target.environmentId);
      // A refresh may resolve the request while access is being established.
      if(this.stopped||record.resolved||!record.command)return;
      const command=record.command;
      await access.api('/api/orchestration/dispatch',command);
      if(record.command===command&&!record.resolved){delete record.uncertain;this.dirty=true;this.persist();}
    }
    catch(error){if(record.resolved)return;record.uncertain=true;this.dirty=true;try{this.persist();}catch{/* Preserve the exact command in memory. */}this.views.set(key,{request:view.request,status:'error',detail:`${error instanceof Error?error.message:'Submission failed.'} Retry the saved decision.`});this.notify();throw error;}
    await this.readFresh(target);
  }
}

export function loadApprovalRecords(value:unknown):ApprovalRecord[]{
  return records(value) as unknown as ApprovalRecord[];
}
