import {readThreadList} from './wire-readers';
import {projectThreads,type ThreadChoice} from '../conversations/thread-target';

/** Picker metadata only. Never retains message bodies or authorizes a send or
 * checked save. Credentials and environment identity select separate entries. */
export class ThreadCatalogCache {
 private entries=new Map<string,{until:number;refreshAt?:number;projects:Map<string,ThreadChoice[]>}>();
 private identities=new Map<string,object>();
 /** Each resolves to whether the list was read. */
 private refreshing=new Map<string,Promise<boolean>>();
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
  const threads=readThreadList(shell),groups=new Map<string,typeof threads>(),projects=new Map<string,ThreadChoice[]>();
  for(const thread of threads)if(typeof thread.projectId==='string'){const rows=groups.get(thread.projectId);if(rows)rows.push(thread);else groups.set(thread.projectId,[thread]);}
  for(const [projectId,rows] of groups)projects.set(projectId,projectThreads({threads:rows},projectId).map(({id,projectId,title,updatedAt,status,branch})=>({id,projectId,title,updatedAt,status,...(typeof branch==='string'&&branch?{branch}: {})})));
  const held=recent?this.entries.get(identity):undefined;
  if(held){
   const listed=new Set(threads.map(thread=>thread.id));
   for(const [projectId,rows] of held.projects){
    const older=rows.filter(row=>!listed.has(row.id));if(!older.length)continue;
    projects.set(projectId,[...projects.get(projectId)??[],...older.map(row=>({...row,status:'Idle' as const}))].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)));
   }
  }
  this.entries.delete(identity);this.entries.set(identity,{until:expiresAt-5000,...(recent?{}:{refreshAt:this.now()+300_000}),projects});
  while(this.entries.size>16)this.entries.delete(this.entries.keys().next().value!);
  this.notify(identity);
 }
 read(identity:string,projectId:string):ThreadChoice[]|undefined{
  const entry=this.entries.get(identity);if(!entry)return;
  if(entry.until<=this.now()){this.entries.delete(identity);return;}
  return (entry.projects.get(projectId)??[]).map(thread=>({...thread}));
 }
 /** Choices are available, but threads can be missing from them. */
 partial(identity:string){const entry=this.entries.get(identity);return !!entry&&entry.refreshAt===undefined;}
 needsRefresh(identity:string){const entry=this.entries.get(identity);return !entry||entry.refreshAt===undefined||entry.refreshAt<=this.now()||entry.until<=this.now();}
 observe(identity:string,read:Promise<unknown>){
  if(this.refreshing.has(identity))return;
  const work=read.then(()=>true,()=>false).finally(()=>{if(this.refreshing.get(identity)===work)this.refreshing.delete(identity);});
  this.refreshing.set(identity,work);
 }
 async prepare(identity:string,read:()=>Promise<unknown>):Promise<void>{
  // Another owner's read can fail for its own reason, so it does not count as an
  // attempt. The callers of one attempt share its failure.
  while(this.needsRefresh(identity)){
   const pending=this.refreshing.get(identity);if(pending){if(await pending)return;continue;}
   const work=Promise.resolve().then(read).then(()=>true).finally(()=>{if(this.refreshing.get(identity)===work)this.refreshing.delete(identity);});
   this.refreshing.set(identity,work);await work;return;
  }
 }
 watch(identity:string,changed:()=>void){
  const listeners=this.listeners.get(identity)??new Set<()=>void>();listeners.add(changed);this.listeners.set(identity,listeners);
  return ()=>{listeners.delete(changed);if(!listeners.size)this.listeners.delete(identity);};
 }
 private notify(identity:string){for(const changed of this.listeners.get(identity)??[])try{changed();}catch{/* A closed picker cannot fail a catalog read. */}}
 delete(identity:string){this.entries.delete(identity);this.identities.delete(identity);this.notify(identity);}
}
