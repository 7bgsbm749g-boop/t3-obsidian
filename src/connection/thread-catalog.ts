import {isRecord} from '../shared/values';
import {abortableRead,requestAborted} from './t3-api';
import {readThreadList} from './wire-readers';
import {compareUpdatedAtDesc,threadIsActive,type ThreadChoice} from '../conversations/thread-target';

interface RefreshAttempt {work:Promise<boolean>;controller?:AbortController;users:number;settled:boolean}

const EMPTY_THREADS:readonly ThreadChoice[]=[];
function threadLineage(value:unknown):ThreadChoice['lineage']{
 if(!isRecord(value))return undefined;
 const relationshipToParent=typeof value.relationshipToParent==='string'?value.relationshipToParent:undefined;
 const sideChat=typeof value.sideChat==='boolean'?value.sideChat:undefined;
 if(relationshipToParent===undefined&&sideChat===undefined)return undefined;
 return {...(relationshipToParent!==undefined?{relationshipToParent}:{}),...(sideChat!==undefined?{sideChat}:{})};
}
function cloneChoice(thread:ThreadChoice):ThreadChoice{
 return {...thread,...(thread.lineage?{lineage:{...thread.lineage}}:{})};
}
function sameThreadChoices(left:readonly ThreadChoice[]|undefined,right:readonly ThreadChoice[]|undefined):boolean{
 if(left===right)return true;
 if(!left||!right||left.length!==right.length)return false;
 for(let i=0;i<left.length;i++){
  const a=left[i],b=right[i];
  if(a.id!==b.id||a.projectId!==b.projectId||a.title!==b.title||a.updatedAt!==b.updatedAt||a.status!==b.status||a.branch!==b.branch||a.lineage?.relationshipToParent!==b.lineage?.relationshipToParent||a.lineage?.sideChat!==b.lineage?.sideChat)return false;
 }
 return true;
}
function mergeDesc(fresh:readonly ThreadChoice[],older:readonly ThreadChoice[]):ThreadChoice[]{
 const merged:ThreadChoice[]=[];let i=0,j=0;
 while(i<fresh.length&&j<older.length){
  if(compareUpdatedAtDesc(fresh[i].updatedAt,older[j].updatedAt)<=0)merged.push(fresh[i++]);
  else merged.push(older[j++]);
 }
 while(i<fresh.length)merged.push(fresh[i++]);
 while(j<older.length)merged.push(older[j++]);
 return merged;
}

/** Picker metadata only. Never retains message bodies or authorizes a send or
 * checked save. Credentials and environment identity select separate entries. */
export class ThreadCatalogCache {
 private entries=new Map<string,{until:number;updatedAt:number;refreshAt?:number;projects:Map<string,ThreadChoice[]>}>();
 private identities=new Map<string,object>();
 /** Each resolves to whether the list was read. */
 private refreshing=new Map<string,RefreshAttempt>();
 private refreshingRecent=new Map<string,RefreshAttempt>();
 private listeners=new Map<string,Set<()=>void>>();
 constructor(private now=()=>Date.now()){}
 scope(identity:string){
  let scope=this.identities.get(identity);if(!scope){scope={};this.identities.set(identity,scope);}
  while(this.identities.size>16)this.identities.delete(this.identities.keys().next().value!);
  return scope;
 }
 /** A recent list updates the rows it holds. Threads that it leaves out are idle
  * and stay as the last full list gave them. It cannot show a subagent that ran
  * between two reads, so the next use of the choices asks for a full list. */
 remember(identity:string,shell:unknown,expiresAt:number,recent=false){
  const threads=readThreadList(shell),projects=new Map<string,ThreadChoice[]>();
  const held=recent?this.entries.get(identity):undefined;
  const listed=held?new Set<string>():undefined;
  for(let i=0;i<threads.length;i++){
   const thread=threads[i];
   if(listed)listed.add(thread.id);
   if(typeof thread.projectId!=='string'||thread.archivedAt||thread.deletedAt||typeof thread.title!=='string')continue;
   const branch=typeof thread.branch==='string'&&thread.branch?thread.branch:undefined;
   const lineage=threadLineage((thread as {lineage?:unknown}).lineage);
   const choice:ThreadChoice={id:thread.id,projectId:thread.projectId,title:thread.title,updatedAt:typeof thread.updatedAt==='string'?thread.updatedAt:'',status:threadIsActive(thread)?'Active':'Idle',...(branch?{branch}:{}),...(lineage?{lineage}:{})};
   const rows=projects.get(thread.projectId);
   if(rows)rows.push(choice);else projects.set(thread.projectId,[choice]);
  }
  for(const rows of projects.values())rows.sort((a,b)=>compareUpdatedAtDesc(a.updatedAt,b.updatedAt));
  if(held&&listed){
   for(const [projectId,rows] of held.projects){
    const older:ThreadChoice[]=[];
    for(let i=0;i<rows.length;i++){
     const row=rows[i];
     if(listed.has(row.id))continue;
     older.push(row.status==='Idle'?row:{...row,status:'Idle'});
    }
    if(!older.length)continue;
    const fresh=projects.get(projectId);
    projects.set(projectId,fresh?mergeDesc(fresh,older):older);
   }
  }
  const at=this.now();
  this.entries.delete(identity);this.entries.set(identity,{until:expiresAt-5000,updatedAt:at,...(recent?{}:{refreshAt:at+300_000}),projects});
  while(this.entries.size>16)this.entries.delete(this.entries.keys().next().value!);
  this.notify(identity);
 }
 private peek(identity:string,projectId:string):readonly ThreadChoice[]|undefined{
  const entry=this.entries.get(identity);if(!entry)return;
  if(entry.until<=this.now()){this.entries.delete(identity);return;}
  return entry.projects.get(projectId)??EMPTY_THREADS;
 }
 read(identity:string,projectId:string):ThreadChoice[]|undefined{
  const rows=this.peek(identity,projectId);
  if(!rows)return;
  return rows.map(cloneChoice);
 }
 has(identity:string){
  const entry=this.entries.get(identity);if(!entry)return false;
  if(entry.until<=this.now()){this.entries.delete(identity);return false;}
  return true;
 }
 age(identity:string):number|undefined{
  const entry=this.entries.get(identity);if(!entry)return;
  if(entry.until<=this.now()){this.entries.delete(identity);return;}
  return Math.max(0,this.now()-entry.updatedAt);
 }
 /** Choices are available, but threads can be missing from them. */
 partial(identity:string){const entry=this.entries.get(identity);return !!entry&&entry.until>this.now()&&entry.refreshAt===undefined;}
 needsRefresh(identity:string){const entry=this.entries.get(identity);return !entry||entry.refreshAt===undefined||entry.refreshAt<=this.now()||entry.until<=this.now();}
 observe(identity:string,read:Promise<unknown>){
  if(this.refreshing.has(identity))return;
  const attempt:RefreshAttempt={users:0,settled:false,work:undefined!};
  attempt.work=read.then(()=>true,()=>false).finally(()=>{attempt.settled=true;if(this.refreshing.get(identity)===attempt)this.refreshing.delete(identity);});
  this.refreshing.set(identity,attempt);
 }
 observeRecent(identity:string,read:Promise<unknown>){
  if(this.refreshingRecent.has(identity))return;
  const attempt:RefreshAttempt={users:0,settled:false,work:undefined!};
  attempt.work=read.then(()=>true,()=>false).finally(()=>{attempt.settled=true;if(this.refreshingRecent.get(identity)===attempt)this.refreshingRecent.delete(identity);});
  this.refreshingRecent.set(identity,attempt);
 }
 private async joinAttempt(map:Map<string,RefreshAttempt>,identity:string,attempt:RefreshAttempt,signal?:AbortSignal):Promise<boolean>{
  attempt.users++;
  try{return await abortableRead(attempt.work,signal);}
  finally{
   if(--attempt.users===0&&!attempt.settled&&attempt.controller){
    attempt.settled=true;
    if(map.get(identity)===attempt)map.delete(identity);
    attempt.controller.abort(signal?.reason);
   }
  }
 }
 async prepareRecent(identity:string,read:(signal:AbortSignal)=>Promise<unknown>,signal?:AbortSignal):Promise<void>{
  requestAborted(signal);
  while(!this.has(identity)){
   const pendingRecent=this.refreshingRecent.get(identity);
   if(pendingRecent){if(await this.joinAttempt(this.refreshingRecent,identity,pendingRecent,signal))return;continue;}
   const pendingFull=this.refreshing.get(identity);
   if(pendingFull){if(await this.joinAttempt(this.refreshing,identity,pendingFull,signal))return;continue;}
   const controller=new AbortController();
   const attempt:RefreshAttempt={controller,users:0,settled:false,work:undefined!};
   attempt.work=Promise.resolve().then(()=>read(controller.signal)).then(()=>true).finally(()=>{attempt.settled=true;if(this.refreshingRecent.get(identity)===attempt)this.refreshingRecent.delete(identity);});
   void attempt.work.catch(()=>{});
   this.refreshingRecent.set(identity,attempt);
   await this.joinAttempt(this.refreshingRecent,identity,attempt,signal);
   return;
  }
 }
 async prepare(identity:string,read:(signal:AbortSignal)=>Promise<unknown>,signal?:AbortSignal):Promise<void>{
  requestAborted(signal);
  // Another owner's read can fail for its own reason, so it does not count as an
  // attempt. The callers of one attempt share its failure.
  while(this.needsRefresh(identity)){
   const pending=this.refreshing.get(identity);
   if(pending){if(await this.joinAttempt(this.refreshing,identity,pending,signal))return;continue;}
   const controller=new AbortController();
   const attempt:RefreshAttempt={controller,users:0,settled:false,work:undefined!};
   attempt.work=Promise.resolve().then(()=>read(controller.signal)).then(()=>true).finally(()=>{attempt.settled=true;if(this.refreshing.get(identity)===attempt)this.refreshing.delete(identity);});
   void attempt.work.catch(()=>{});
   this.refreshing.set(identity,attempt);
   await this.joinAttempt(this.refreshing,identity,attempt,signal);
   return;
  }
 }
 watch(identity:string,changed:()=>void){
  const listeners=this.listeners.get(identity)??new Set<()=>void>();listeners.add(changed);this.listeners.set(identity,listeners);
  return ()=>{listeners.delete(changed);if(!listeners.size)this.listeners.delete(identity);};
 }
 watchProject(identity:string,projectId:string,changed:()=>void){
  let previous=this.peek(identity,projectId);
  return this.watch(identity,()=>{
   const next=this.peek(identity,projectId);
   if(sameThreadChoices(previous,next))return;
   previous=next;changed();
  });
 }
 private notify(identity:string){for(const changed of this.listeners.get(identity)??[])try{changed();}catch{/* A closed picker cannot fail a catalog read. */}}
 delete(identity:string){this.entries.delete(identity);this.identities.delete(identity);this.notify(identity);}
}
