import {FULL_THREAD_LIST,RECENT_THREAD_LIST,omitsThreads,readThreadRows} from '../connection/thread-list';
import {hasControlCharacters,isRecord,parseJson,records,toError} from '../shared/values';
import {connectT3Rpc} from '../connection/t3-rpc';
import {ThreadAccessCache} from '../conversations/thread-access-cache';
import type {ThreadAccess,ThreadAccessCloseReason} from '../conversations/thread-stream';
import type {CodebaseIO,CodebaseScope,CodebaseEntry} from './codebase-core';
import {relativeCodebasePath,catalogCodebases} from './codebase-core';
import {validFilesystemScope} from './codebase-links';

export interface CodebaseTiming {operation:string;milliseconds:number}
export interface CodebaseTransport extends CodebaseIO {timings:CodebaseTiming[]}
interface Options {connect?:typeof connectT3Rpc;now?:()=>number}
/** One credential owner and multiplexed socket per machine. No file bytes persist. */
export function codebaseTransport(createAccess:(environmentId:string,reason?:ThreadAccessCloseReason)=>Promise<ThreadAccess>,options:Options={}):CodebaseTransport {
  const now=options.now??Date.now,connect=options.connect??connectT3Rpc;
  const access=new ThreadAccessCache(createAccess,now),timings:CodebaseTiming[]=[];
  type Rpc=Awaited<ReturnType<typeof connectT3Rpc>>;
  const sockets=new Map<string,{rpc:Rpc;origin:string;until:number}>(),opening=new Map<string,Promise<{rpc:Rpc;origin:string;until:number}>>();
  let stopped=false;
  async function measured<T>(operation:string,work:()=>Promise<T>):Promise<T>{const start=now();try{return await work();}finally{timings.push({operation,milliseconds:now()-start});if(timings.filter(value=>value.operation===operation).length>200)timings.splice(timings.findIndex(value=>value.operation===operation),1);}}
  async function active<T>(work:Promise<T>,late?:(value:T)=>void):Promise<T>{
    const value=await work;if(stopped){late?.(value);throw Error('The project connection is stopped.');}return value;
  }
  async function connection(environmentId:string){
    if(stopped)throw Error('The project connection is stopped.');
    const cached=sockets.get(environmentId);if(cached&&!cached.rpc.closed&&cached.until>now())return cached;
    const pending=opening.get(environmentId);if(pending)return pending;
    const work=measured('connect',async()=>{
      cached?.rpc.close();sockets.delete(environmentId);
      const borrowed=await active(access.get(environmentId));
      const rpc=await active(connect((path,payload)=>active(borrowed.api(path,payload)),borrowed.origin),late=>late.close());
      if(stopped){rpc.close();throw Error('The project connection is stopped.');}
      const result={rpc,origin:borrowed.origin,until:now()+170000};sockets.set(environmentId,result);return result;
    });
    opening.set(environmentId,work);try{return await work;}finally{if(opening.get(environmentId)===work)opening.delete(environmentId);}
  }
  const worktree=(thread:Record<string,unknown>)=>typeof thread.worktreePath==='string'&&!thread.deletedAt?{id:thread.id,projectId:thread.projectId,title:thread.title,worktreePath:thread.worktreePath}:undefined;
  const lastCatalog=new Map<string,number>();
  const reads={
    /** Projects and recent threads. Also the whole list on an older server. */
    recent:sharedRead(15_000,16,now,environmentId=>measured('catalog',async()=>{
      const borrowed=await active(access.get(environmentId)),at=now(),shell:unknown=await active(borrowed.api(RECENT_THREAD_LIST));
      if(!isRecord(shell))throw Error('T3 returned an invalid project catalog.');return {shell,at};
    })),
    /** Worktrees of every thread, including those that a recent list leaves out. */
    worktrees:sharedRead(300_000,16,now,environmentId=>measured('worktrees',async()=>{
      const borrowed=await active(access.get(environmentId)),at=now(),value:unknown=await active(borrowed.api(FULL_THREAD_LIST));
      if(!isRecord(value))throw Error('T3 returned an invalid project catalog.');
      return {threads:new Map(records(value.threads).flatMap(thread=>{const found=worktree(thread);return found?[[found.id,found] as const]:[];})),at};
    })),
    exact:sharedRead(15_000,64,now,key=>measured('thread',async()=>{
      const [environmentId,threadId]=parseJson(key) as [string,string];
      return active(readThreadRows(await active(access.get(environmentId)),[threadId]));
    }))
  };
  /** Every project and thread workspace. */
  async function catalog(environmentId:string,since?:number){
    const {shell,at}=await reads.recent.get(environmentId);
    // A list that leaves nothing out is the full list itself.
    if(!omitsThreads(shell))return since===undefined?shell:(await reads.recent.get(environmentId,undefined,since)).shell;
    // Regular reads see each subagent while it runs. After a pause, one can
    // have started and stopped unseen, so only a new full list is complete.
    // A view reads every 30 seconds, or every minute in a background window.
    const paused=now()-(lastCatalog.get(environmentId)??-Infinity)>75_000;
    // The projects of one requested refresh share the first full list after it.
    const {threads,at:listed}=await reads.worktrees.get(environmentId,paused?15_000:undefined,since);
    // Rows of an earlier read can hold a thread that was archived since then.
    if(at>=listed)for(const thread of records(shell.threads)){const found=worktree(thread);if(found)threads.set(found.id,found);else threads.delete(thread.id);}
    lastCatalog.set(environmentId,now());
    return {...shell,threads:[...threads.values()]};
  }
  /** The project and thread of one scope. */
  async function located(scope:CodebaseScope,fresh:boolean){
    const {shell}=await reads.recent.get(scope.environmentId,undefined,fresh?FRESH:undefined);
    if(!scope.threadId||!omitsThreads(shell)||records(shell.threads).some(thread=>thread.id===scope.threadId))return shell;
    return {...shell,threads:await reads.exact.get(JSON.stringify([scope.environmentId,scope.threadId]),undefined,fresh?FRESH:undefined)};
  }
  async function verify(scope:CodebaseScope,fresh=false,allowMissing=false){const shell=await located(scope,fresh),project=records(shell.projects).find(p=>p.id===scope.projectId&&!p.deletedAt),thread=scope.threadId?records(shell.threads).find(t=>t.id===scope.threadId&&t.projectId===scope.projectId&&!t.deletedAt):undefined;if(!project&&allowMissing)return undefined;const known=catalogCodebases(scope.environmentId,shell).some(value=>value.projectId===scope.projectId&&value.threadId===scope.threadId&&value.root===scope.root);if(!project||!known||scope.threadId&&!thread)throw Error('The project workspace changed or is unavailable. Refresh project locations before opening files.');return project;}
  async function call(scope:CodebaseScope,tag:string,payload:unknown){return measured(tag,async()=>{
    if(scope.filesystem&&!validFilesystemScope(scope))throw Error('Invalid machine file location.');
    const [socket]=await Promise.all([connection(scope.environmentId),scope.filesystem?Promise.resolve():verify(scope,tag==='projects.writeFile')]);
    const value=await active(socket.rpc.call(tag,payload));if(!isRecord(value))throw Error('T3 returned an invalid project file response.');return value;
  });}
  async function projectCommand(scope:CodebaseScope,change:{title:string}|{deleted:true}){
    if(scope.threadId||scope.filesystem)throw Error('Choose the project root to change a project.');
    const current=await verify(scope,true,'deleted' in change);
    if('deleted' in change&&!current||'title' in change&&current?.title===change.title)return;
    if(stopped)throw Error('The project connection is stopped.');
    const borrowed=await active(access.get(scope.environmentId));
    const command={commandId:crypto.randomUUID(),projectId:scope.projectId,...('title' in change?{type:'project.meta.update',title:change.title}:{type:'project.delete',force:true})};
    // One attempt only. A lost reply is reconciled by the fresh project catalog.
    let failure:unknown;
    try{await active(borrowed.api('/api/orchestration/dispatch',command));}catch(error){failure=error;}
    const {shell}=await reads.recent.get(scope.environmentId,undefined,FRESH),project=records(shell.projects).find(p=>p.id===scope.projectId);
    const confirmed='title' in change?project?.workspaceRoot===scope.root&&project?.title===change.title:!project;
    if(!confirmed)throw failure===undefined?Error('The project change could not be confirmed. Refresh before trying again.'):toError(failure);
  }
  return {
    timings,
    async catalog(environmentId){return catalogCodebases(environmentId,await catalog(environmentId));},
    dispose(){stopped=true;for(const socket of sockets.values())socket.rpc.close();sockets.clear();for(const read of Object.values(reads))read.clear();void access.dispose();},
    async workspaces(scope,since){await verify(scope);const shell=await catalog(scope.environmentId,since);return records(shell.threads).flatMap(t=>t.projectId===scope.projectId&&typeof t.worktreePath==='string'&&typeof t.id==='string'?[{...scope,root:t.worktreePath,threadId:t.id,title:typeof t.title==='string'?t.title:t.id}]:[]);},
    list:async(scope,directory)=>{if(directory)relativeCodebasePath(directory);const result=await call(scope,'projects.listEntries',{cwd:scope.root,directoryPath:directory});if(typeof result.truncated!=='boolean')throw Error('T3 returned an invalid folder completeness flag.');return {entries:readEntries(result.entries),truncated:result.truncated};},
    async search(scope,name){const result=await call(scope,'projects.searchEntries',{cwd:scope.root,query:name,limit:200,kind:'file'});if(result.truncated)throw Error('T3 returned incomplete file matches. Use Codebase view to choose the file.');return readEntries(result.entries??[]);},
    async read(scope,path){relativeCodebasePath(path);const result=await call(scope,'projects.readFile',{cwd:scope.root,relativePath:path});if(result.truncated||typeof result.contents!=='string'||new TextEncoder().encode(result.contents).length!==result.byteLength)throw Error('T3 cannot return the complete text file. Editing is disabled.');return result.contents;},
    async write(scope,path,contents){relativeCodebasePath(path);await call(scope,'projects.writeFile',{cwd:scope.root,relativePath:path,contents});},
    async resource(scope,path){relativeCodebasePath(path);const result=await call(scope,'assets.createUrl',{resource:{_tag:'draft-workspace-file',cwd:scope.root,path}});if(typeof result.relativeUrl!=='string'||!result.relativeUrl.startsWith('/api/assets/'))throw Error('T3 did not return a file preview.');const socket=await connection(scope.environmentId);return {url:new URL(result.relativeUrl,socket.origin).href,expiresAt:Number(result.expiresAt)};},
    async renameProject(scope,title){title=title.trim();if(!title||hasControlCharacters(title))throw Error('Enter a project name.');await projectCommand(scope,{title});},
    async deleteProject(scope){await projectCommand(scope,{deleted:true});}
  };
}

/** Only a read that starts after the request counts. Waiting requests share it. */
const FRESH=Infinity;
/** One read per key at a time, reused for a short age. With `since`, a read that
 * began before that time does not count: a new one starts after it ends. */
function sharedRead<T>(age:number,limit:number,now:()=>number,read:(key:string)=>Promise<T>){
  const held=new Map<string,{value:T;from:number;order:number;at:number}>(),pending=new Map<string,{work:Promise<T>;from:number;order:number}>();
  let started=0;
  return {
    async get(key:string,maximumAge=age,since=-Infinity):Promise<T>{
      const earlier=started,counts=(read:{from:number;order:number})=>since===FRESH?read.order>earlier:read.from>=since;
      for(;;){
        const cached=held.get(key);if(cached&&counts(cached)&&now()-cached.at<maximumAge)return cached.value;
        if(since===FRESH)held.delete(key);
        const active=pending.get(key);if(!active)break;
        if(counts(active))return active.work;
        try{await active.work;}catch{/* The next read replaces the failed one. */}
      }
      const from=now(),order=++started,work=read(key).then(value=>{held.delete(key);held.set(key,{value,from,order,at:now()});while(held.size>limit)held.delete(held.keys().next().value!);return value;}).finally(()=>{pending.delete(key);});
      pending.set(key,{work,from,order});return work;
    },
    clear(){held.clear();}
  };
}

function readEntries(value:unknown):CodebaseEntry[]{
  if(!Array.isArray(value))throw Error('T3 returned an invalid folder list.');
  return value.map((entry:unknown)=>{
    if(!isRecord(entry)||typeof entry.path!=='string'||entry.kind!=='file'&&entry.kind!=='directory')throw Error('T3 returned an invalid folder entry.');
    relativeCodebasePath(entry.path);return {path:entry.path,kind:entry.kind};
  });
}
