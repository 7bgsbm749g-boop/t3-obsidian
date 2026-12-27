import {RECENT_THREAD_LIST,omitsThreads,readThreadRows} from '../connection/thread-list';
import {isRecord,optionalString,records} from '../shared/values';
import type {ExplorerResponse} from '../responses/explorer-responses';
import type {ResponseRequest} from '../responses/response-model';
import type {ThreadAccess} from '../conversations/thread-stream';
import {ThreadAccessCache} from '../conversations/thread-access-cache';
import type {ThreadTarget} from '../conversations/thread-target';
import type {ThreadDisplay} from '../conversations/thread-display';
import type {SettlementShellEvent} from '../conversations/thread-settlement-events';
import {isDisplayInboxId,type InboxNote} from './note-inbox';
import {noteThreadLinks} from './note-inbox-threads';

export const SETTLE_SYNC_INTERVAL_MS=15_000;
export const UNLISTED_SETTLE_INTERVAL_MS=300_000;
const UNLISTED_SETTLE_CHECKS=16;

export type ReconcileDecision='settled'|'regular';

export interface ObservedThreadSettleState {
  kind:'live'|'parked';
  projectId?:string;
  settled:boolean;
  busy:boolean;
  observedSeq:number;
  mutatedEpoch:number;
  snapshotSequence?:number;
  minSnapshotSequence?:number;
}

export interface TrackedInboxNote {
  note:InboxNote;
  targets:ThreadTarget[];
  complete:boolean;
  busy:boolean;
  actionPending:boolean;
  freshAfterSeq:number;
}

export interface InboxSettleChange {
  note:InboxNote;
  kind:ReconcileDecision;
}

export interface NoteInboxSnapshot {
  notes:readonly InboxNote[];
  bindings:readonly ResponseRequest[];
  responses:readonly ExplorerResponse[];
  displays?:readonly ThreadDisplay[];
}

export interface NoteInboxSettleSyncIO {
  access(environmentId:string):Promise<ThreadAccess>;
  readNotes():NoteInboxSnapshot;
  apply(changes:readonly InboxSettleChange[]):Promise<void>;
  isActionPending?(path:string):boolean;
}

interface EnvironmentSettleState {
  threads:Map<string,ObservedThreadSettleState>;
  nextRead:number;
  checked:Map<string,number>;
  work?:Promise<void>;
  unlistedWork?:Promise<void>;
}

const threadPairKey=(target:Pick<ThreadTarget,'environmentId'|'threadId'>)=>JSON.stringify([target.environmentId,target.threadId]);

export function isRemoteThreadBusy(thread:Record<string,unknown>):boolean {
  const session=isRecord(thread.session)?thread.session:undefined;
  const latestTurn=isRecord(thread.latestTurn)?thread.latestTurn:undefined;
  const status=optionalString(thread.status);
  const activityStatus=optionalString(thread.activityRunStatus);
  const pendingRequest=isRecord(thread.pendingRuntimeRequest)?thread.pendingRuntimeRequest:undefined;
  const pendingTasks=Array.isArray(thread.pendingBackgroundTasks)?thread.pendingBackgroundTasks:undefined;
  return Boolean(
    optionalString(thread.activeRunId)
    ||optionalString(session?.activeTurnId)
    ||latestTurn?.state==='running'
    ||(status&&['preparing','starting','running','waiting'].includes(status))
    ||(activityStatus&&['preparing','starting','running','waiting'].includes(activityStatus))
    ||thread.hasPendingApprovals===true
    ||thread.hasPendingUserInput===true
    ||(pendingRequest&&(!pendingRequest.status||pendingRequest.status==='pending'))
    ||thread.backgroundLiveness===true
    ||(pendingTasks&&pendingTasks.length>0),
  );
}

/** Decide whether T3's confirmed remote thread state should transition an Obsidian inbox note. */
export function reconcileNoteDecision(
  tracked:TrackedInboxNote,
  lookup:(target:ThreadTarget)=>ObservedThreadSettleState|undefined,
):ReconcileDecision|undefined {
  if(tracked.actionPending||!tracked.targets.length)return undefined;
  let anyLiveUnsettledAndFresh=false;
  let allObserved=tracked.complete;
  let liveCount=0;
  let allLiveSettledAndFresh=true;
  for(const target of tracked.targets){
    const state=lookup(target);
    if(!state||(state.projectId&&state.projectId!==target.projectId)){
      allObserved=false;
      continue;
    }
    if(state.kind==='parked')continue;
    liveCount++;
    if(!state.settled){
      if(state.observedSeq>=tracked.freshAfterSeq)anyLiveUnsettledAndFresh=true;
      allLiveSettledAndFresh=false;
    }else if(state.busy||state.observedSeq<tracked.freshAfterSeq){
      allLiveSettledAndFresh=false;
    }
  }
  if(tracked.note.section==='settled'){
    return anyLiveUnsettledAndFresh?'regular':undefined;
  }
  if(tracked.busy||tracked.note.indicator.active>0||tracked.note.indicator.input>0)return undefined;
  if(allObserved&&liveCount>0&&allLiveSettledAndFresh)return 'settled';
  return undefined;
}

/** Reconciles T3 thread settledOverride state with Obsidian's note inbox without full thread downloads. */
export class NoteInboxSettleSync {
  private environments=new Map<string,EnvironmentSettleState>();
  private access:ThreadAccessCache;
  private tracked=new Map<string,TrackedInboxNote>();
  private previousNote=new Map<string,{activity:string;settled:boolean}>();
  private appliedSettled=new Map<string,boolean>();
  private freshAfterSeq=new Map<string,number>();
  private activeActionPaths=new Map<string,number>();
  private activeActionTargets=new Map<string,number>();
  private epoch=0;
  private seq=0;
  private applying=false;
  private reconcileAgain=false;
  private applyWork?:Promise<void>;
  private stopped=false;

  constructor(private io:NoteInboxSettleSyncIO,private now=Date.now){
    this.access=new ThreadAccessCache(environmentId=>io.access(environmentId),now);
  }

  private env(environmentId:string):EnvironmentSettleState {
    let entry=this.environments.get(environmentId);
    if(!entry){entry={threads:new Map(),nextRead:0,checked:new Map()};this.environments.set(environmentId,entry);}
    return entry;
  }

  private lookup(target:ThreadTarget):ObservedThreadSettleState|undefined {
    return this.environments.get(target.environmentId)?.threads.get(target.threadId);
  }

  private syncTracked():Set<string> {
    const snapshot=this.io.readNotes();
    const displays=snapshot.displays??[];
    const seen=new Set<string>();
    const nextTracked=new Map<string,TrackedInboxNote>();
    const changedIdleEnvs=new Set<string>();
    for(const note of snapshot.notes){
      seen.add(note.path);
      const previous=this.previousNote.get(note.path);
      const settled=note.section==='settled';
      const activityChanged=previous!==undefined&&previous.activity!==note.activity;
      const applied=this.appliedSettled.get(note.path);
      const shelfChanged=previous!==undefined
        ?previous.settled!==settled&&applied!==settled
        :settled&&this.seq>0&&applied!==settled;
      if(applied===settled)this.appliedSettled.delete(note.path);
      if(activityChanged||shelfChanged)this.freshAfterSeq.set(note.path,++this.seq);
      this.previousNote.set(note.path,{activity:note.activity,settled});
      const {targets,complete}=noteThreadLinks(note,snapshot.bindings,snapshot.responses,note.ids.length>0&&note.ids.every(isDisplayInboxId)?displays:[]);
      const busy=note.indicator.active>0||note.indicator.input>0;
      if(activityChanged&&!busy)for(const target of targets)changedIdleEnvs.add(target.environmentId);
      nextTracked.set(note.path,{
        note,targets,complete,busy,
        actionPending:false,
        freshAfterSeq:this.freshAfterSeq.get(note.path)??0,
      });
    }
    for(const path of [...this.previousNote.keys()])if(!seen.has(path)){
      this.previousNote.delete(path);
      this.appliedSettled.delete(path);
      this.freshAfterSeq.delete(path);
    }
    this.tracked=nextTracked;
    return changedIdleEnvs;
  }

  private linkedThreadIds(environmentId:string):Set<string> {
    const ids=new Set<string>();
    for(const tracked of this.tracked.values()){
      for(const target of tracked.targets)if(target.environmentId===environmentId)ids.add(target.threadId);
    }
    return ids;
  }

  private linkedEnvironments():Set<string> {
    const envs=new Set<string>();
    for(const tracked of this.tracked.values()){
      for(const target of tracked.targets)envs.add(target.environmentId);
    }
    return envs;
  }

  beginRead(environmentId?:string):number {
    if(environmentId)this.env(environmentId).nextRead=this.now()+SETTLE_SYNC_INTERVAL_MS;
    return this.epoch;
  }

  /** Prevent races with in-flight polls while Obsidian is settling or reopening a note. */
  beginLocalAction(path:string,targets:readonly ThreadTarget[]):()=>void {
    this.activeActionPaths.set(path,(this.activeActionPaths.get(path)??0)+1);
    const keys=targets.map(threadPairKey);
    for(const key of keys)this.activeActionTargets.set(key,(this.activeActionTargets.get(key)??0)+1);
    let released=false;
    return ()=>{
      if(released)return;
      released=true;
      const count=(this.activeActionPaths.get(path)??1)-1;
      if(count<=0)this.activeActionPaths.delete(path);else this.activeActionPaths.set(path,count);
      for(const key of keys){
        const targetCount=(this.activeActionTargets.get(key)??1)-1;
        if(targetCount<=0)this.activeActionTargets.delete(key);else this.activeActionTargets.set(key,targetCount);
      }
    };
  }

  /** Record a confirmed Obsidian-initiated settle/unsettle so stale polls cannot revert it and shared notes update immediately. */
  recordLocalMutation(
    live:ReadonlyArray<ThreadTarget&{minSnapshotSequence?:number}>,
    settled:boolean,
    parked:readonly ThreadTarget[]=[],
  ):void {
    if(this.stopped)return;
    this.syncTracked();
    const mutatedEpoch=++this.epoch;
    const observedSeq=++this.seq;
    for(const target of live){
      const entry=this.env(target.environmentId),previous=entry.threads.get(target.threadId);
      const minSnapshotSequence=target.minSnapshotSequence!==undefined
        ?Math.max(target.minSnapshotSequence,previous?.minSnapshotSequence??-Infinity)
        :previous?.minSnapshotSequence;
      entry.threads.set(target.threadId,{
        kind:'live',projectId:target.projectId,settled,busy:false,observedSeq,mutatedEpoch,
        ...(previous?.snapshotSequence!==undefined?{snapshotSequence:previous.snapshotSequence}:{}),
        ...(minSnapshotSequence!==undefined&&Number.isFinite(minSnapshotSequence)?{minSnapshotSequence}:{}),
      });
    }
    for(const target of parked){
      const entry=this.env(target.environmentId),previous=entry.threads.get(target.threadId);
      entry.threads.set(target.threadId,{
        kind:'parked',projectId:target.projectId,settled:false,busy:false,observedSeq,mutatedEpoch,
        ...(previous?.snapshotSequence!==undefined?{snapshotSequence:previous.snapshotSequence}:{}),
      });
    }
    this.reconcile();
  }

  private applyThreadRow(
    entry:EnvironmentSettleState,
    row:Record<string,unknown>,
    readEpoch:number,
    snapshotSequence?:number,
  ):boolean {
    const id=optionalString(row.id);if(!id)return false;
    const previous=entry.threads.get(id);
    if(previous&&readEpoch<previous.mutatedEpoch)return false;
    if(snapshotSequence!==undefined){
      if(previous?.minSnapshotSequence!==undefined&&snapshotSequence<previous.minSnapshotSequence)return false;
      if(previous?.snapshotSequence!==undefined&&snapshotSequence<previous.snapshotSequence)return false;
    }
    const parked=Boolean(row.archivedAt||row.deletedAt);
    const projectId=optionalString(row.projectId)??previous?.projectId;
    const settled=!parked&&row.settledOverride==='settled';
    const busy=!parked&&isRemoteThreadBusy(row);
    const minSeq=previous?.minSnapshotSequence;
    const keepMin=minSeq!==undefined&&(snapshotSequence===undefined||snapshotSequence<minSeq);
    entry.threads.set(id,{
      kind:parked?'parked':'live',
      projectId,
      settled,
      busy,
      observedSeq:++this.seq,
      mutatedEpoch:previous?.mutatedEpoch??0,
      ...(snapshotSequence!==undefined?{snapshotSequence}:previous?.snapshotSequence!==undefined?{snapshotSequence:previous.snapshotSequence}:{}),
      ...(keepMin?{minSnapshotSequence:minSeq}:{}),
    });
    return true;
  }

  private markAbsent(entry:EnvironmentSettleState,id:string,readEpoch:number):void {
    const previous=entry.threads.get(id);
    if(previous&&readEpoch<previous.mutatedEpoch)return;
    entry.threads.set(id,{
      kind:'parked',
      projectId:previous?.projectId,
      settled:false,
      busy:false,
      observedSeq:++this.seq,
      mutatedEpoch:previous?.mutatedEpoch??0,
      ...(previous?.snapshotSequence!==undefined?{snapshotSequence:previous.snapshotSequence}:{}),
    });
  }

  /** Observe rows already fetched from RECENT_THREAD_LIST (e.g. shared with CompletionGlow). */
  async observeRecentRows(
    environmentId:string,
    rows:readonly Record<string,unknown>[],
    omits:boolean,
    readEpoch=this.epoch,
    forceUnlisted=false,
  ):Promise<void> {
    if(this.stopped)return;
    const entry=this.env(environmentId);
    entry.nextRead=this.now()+SETTLE_SYNC_INTERVAL_MS;
    this.syncTracked();
    const ids=this.linkedThreadIds(environmentId);
    if(!ids.size)return;
    const listed=new Set<string>();
    for(const row of rows){
      const id=optionalString(row.id);
      if(!id||!ids.has(id))continue;
      listed.add(id);
      this.applyThreadRow(entry,row,readEpoch);
    }
    if(!omits){
      for(const id of ids)if(!listed.has(id))this.markAbsent(entry,id,readEpoch);
    }
    this.reconcile();
    if(omits){
      await this.readUnlisted(environmentId,entry,ids,listed,readEpoch,forceUnlisted);
    }
    await this.applyWork;
  }

  private async readUnlisted(
    environmentId:string,
    entry:EnvironmentSettleState,
    ids:ReadonlySet<string>,
    listed:ReadonlySet<string>,
    readEpoch:number,
    force:boolean,
  ):Promise<void> {
    if(this.stopped)return;
    if(entry.unlistedWork){await entry.unlistedWork;if(!force||this.stopped)return;}
    const missing=[...ids].filter(id=>!listed.has(id));
    if(!missing.length)return;
    const now=this.now();
    const age=(id:string)=>now-(entry.checked.get(id)??-Infinity);
    const needsCheck=new Set<string>();
    for(const tracked of this.tracked.values()){
      for(const target of tracked.targets){
        if(target.environmentId!==environmentId||!missing.includes(target.threadId))continue;
        const state=entry.threads.get(target.threadId);
        if(!entry.checked.has(target.threadId)||tracked.note.section!=='settled'||!state||state.observedSeq<tracked.freshAfterSeq){
          needsCheck.add(target.threadId);
        }
      }
    }
    const due=new Set([...needsCheck,...missing.filter(id=>age(id)>=UNLISTED_SETTLE_INTERVAL_MS)]);
    const wanted=new Set([...due].sort((a,b)=>(Number(needsCheck.has(b))-Number(needsCheck.has(a)))||(age(b)-age(a))).slice(0,UNLISTED_SETTLE_CHECKS));
    if(!wanted.size)return;
    const work=Promise.resolve().then(async()=>{
      const access=await this.access.get(environmentId);
      if(this.stopped)return;
      const answered=new Set(wanted);
      const read=await readThreadRows(access,[...wanted],undefined,id=>answered.delete(id));
      if(this.stopped)return;
      const returned=new Set<string>();
      for(const row of read){
        const id=optionalString(row.id);
        if(!id||!wanted.has(id))continue;
        returned.add(id);
        this.applyThreadRow(entry,row,readEpoch);
      }
      for(const id of answered)if(!returned.has(id))this.markAbsent(entry,id,readEpoch);
      const checkedAt=this.now();
      const nextChecked=new Map<string,number>();
      for(const id of missing){
        const prev=entry.checked.get(id);
        if(answered.has(id))nextChecked.set(id,checkedAt);
        else if(prev!==undefined)nextChecked.set(id,prev);
      }
      entry.checked=nextChecked;
      this.reconcile();
    }).catch(()=>{/* Keep last confirmed server state when offline. */});
    entry.unlistedWork=work;
    try{await work;}finally{if(entry.unlistedWork===work)entry.unlistedWork=undefined;}
  }

  /** React immediately to orchestration.subscribeShell events when a shell subscription is active. */
  observeShellEvent(environmentId:string,event:SettlementShellEvent):void {
    if(this.stopped)return;
    if(event.kind==='snapshot'){
      void this.observeRecentRows(environmentId,event.threads,event.omits,this.epoch,false);
      return;
    }
    this.syncTracked();
    const ids=this.linkedThreadIds(environmentId);
    const entry=this.env(environmentId);
    if(event.kind==='thread.removed'){
      if(!ids.has(event.threadId))return;
      this.markAbsent(entry,event.threadId,this.epoch);
      this.reconcile();
      return;
    }
    const id=optionalString(event.thread.id);
    if(!id||!ids.has(id))return;
    if(this.applyThreadRow(entry,event.thread,this.epoch))this.reconcile();
  }

  /** React immediately to live thread snapshots (from ThreadDisplays or SharedThreadStreams). */
  observeThread(environmentId:string,thread:Record<string,unknown>,snapshotSequence?:number,readEpoch=this.epoch):void {
    if(this.stopped)return;
    const id=optionalString(thread.id);
    if(!id)return;
    this.syncTracked();
    if(!this.linkedThreadIds(environmentId).has(id))return;
    const entry=this.env(environmentId);
    if(this.applyThreadRow(entry,thread,readEpoch,snapshotSequence))this.reconcile();
  }

  /** Sync current note/thread topology and schedule background reads for any due environments. */
  sync():void {
    if(this.stopped)return;
    const changedIdleEnvs=this.syncTracked();
    this.reconcile();
    void this.refreshEnvironments(changedIdleEnvs);
  }

  private async refreshEnvironments(forceEnvironments:ReadonlySet<string>):Promise<void> {
    if(this.stopped)return;
    this.syncTracked();
    const environments=this.linkedEnvironments();
    for(const environmentId of environments){
      if(this.stopped)return;
      await this.readEnvironment(environmentId,forceEnvironments.has(environmentId));
    }
    await this.applyWork;
  }

  private async readEnvironment(environmentId:string,force:boolean):Promise<void> {
    const entry=this.env(environmentId);
    if(entry.work){
      const previous=entry.work;
      await previous;
      if(!force||this.stopped)return;
      if(entry.work!==undefined&&entry.work!==previous){await entry.work;return;}
    }
    if(this.stopped||(!force&&this.now()<entry.nextRead))return;
    entry.nextRead=this.now()+SETTLE_SYNC_INTERVAL_MS;
    const readEpoch=this.beginRead();
    const work=Promise.resolve().then(async()=>{
      const access=await this.access.get(environmentId);
      const shell:unknown=await access.api(RECENT_THREAD_LIST);
      if(!isRecord(shell)||!Array.isArray(shell.threads))throw Error('T3 did not return thread settle state.');
      if(this.stopped)return;
      await this.observeRecentRows(environmentId,records(shell.threads),omitsThreads(shell),readEpoch,force);
    }).catch(()=>{/* Keep last confirmed server state when offline. */});
    entry.work=work;
    try{await work;}finally{if(entry.work===work)entry.work=undefined;}
  }

  /** Refresh any linked environments not already refreshed within the current interval. */
  async refresh(force=false,skipEnvironments?:ReadonlySet<string>):Promise<void> {
    if(this.stopped)return;
    this.syncTracked();
    if(skipEnvironments)for(const environmentId of skipEnvironments){
      this.env(environmentId).nextRead=Math.max(this.env(environmentId).nextRead,this.now()+SETTLE_SYNC_INTERVAL_MS);
    }
    const environments=this.linkedEnvironments();
    for(const environmentId of environments){
      if(this.stopped)return;
      if(skipEnvironments?.has(environmentId))continue;
      await this.readEnvironment(environmentId,force);
    }
    await this.applyWork;
  }

  private reconcile():void {
    if(this.stopped)return;
    if(this.applying){this.reconcileAgain=true;return;}
    this.syncTracked();
    const changes:InboxSettleChange[]=[];
    for(const tracked of this.tracked.values()){
      const actionPending=Boolean(
        this.io.isActionPending?.(tracked.note.path)
        ||this.activeActionPaths.has(tracked.note.path)
        ||tracked.targets.some(target=>this.activeActionTargets.has(threadPairKey(target))),
      );
      const decision=reconcileNoteDecision({...tracked,actionPending},target=>this.lookup(target));
      if(decision)changes.push({note:tracked.note,kind:decision});
    }
    if(!changes.length)return;
    this.applying=true;
    for(const change of changes)this.appliedSettled.set(change.note.path,change.kind==='settled');
    const trackedWork=(async()=>{await this.io.apply(changes);})().catch(()=>{/* Keep local state consistent; next observation retries. */}).finally(()=>{
      if(!this.stopped)this.syncTracked();
      this.appliedSettled.clear();
      this.applying=false;
      if(this.applyWork===trackedWork)this.applyWork=undefined;
      if(this.reconcileAgain&&!this.stopped){
        this.reconcileAgain=false;
        this.reconcile();
      }
    });
    this.applyWork=trackedWork;
  }

  dispose():void {
    this.stopped=true;
    this.environments.clear();
    this.tracked.clear();
    this.previousNote.clear();
    this.appliedSettled.clear();
    this.freshAfterSeq.clear();
    this.activeActionPaths.clear();
    this.activeActionTargets.clear();
    this.access.dispose();
  }
}
