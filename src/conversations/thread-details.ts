import {requestAborted,withDeadline} from '../connection/t3-api';
import {acquireT3UnaryRpc} from '../connection/t3-rpc';
import {isRecord,optionalString,records} from '../shared/values';
import type {ThreadAccess} from './thread-stream';
import type {ThreadTarget} from './thread-target';
import type {SidebarTarget} from './sidebar-thread-model';

export interface DetailsSource extends ThreadTarget {
  machine:string;
  local:boolean;
  workspaceRoot?:string;
  scratch:boolean;
}
interface Link {url:string;label:string;title:string;icon:string;state:string}
interface Totals {insertions:number;deletions:number}
interface Changes extends Totals {base?:string;files?:Array<Totals&{path:string}>}
export interface ThreadDetails {
  source:DetailsSource;
  worktree?:string;
  branch?:string;
  links:Link[];
  changes?:Changes;
  unavailable?:boolean;
  relations:{target:SidebarTarget;running:boolean}[];
}

function webLink(value:unknown){
  if(typeof value!=='string')return;
  try{
    const url=new URL(value);
    if(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password)return url.href;
  }catch{/* An invalid tracker link must never become a navigation target. */}
}

function linksFor(thread:Record<string,unknown>,branchPr?:unknown){
  const links=new Map<string,Link>();
  const prs=records(thread.pullRequests);
  const dismissed=new Set(prs.filter(pr=>pr.source==='stack-dismissed').map(pr=>webLink(pr.url)));
  for(const pr of [...prs,thread.linkedPullRequest,thread.branchPullRequest,branchPr]){
    if(!isRecord(pr)||pr.source==='stack-dismissed'||typeof pr.number!=='number'||!Number.isSafeInteger(pr.number)||pr.number<1)continue;
    const url=webLink(pr.url);
    if(!url||dismissed.has(url)||links.has(url))continue;
    const info=isRecord(pr.snapshot)?pr.snapshot:pr;
    const state=info.isDraft&&info.state==='open'?'draft':optionalString(info.state)??'';
    const icon=state==='merged'?'git-merge':state==='closed'?'git-pull-request-closed':state==='draft'?'git-pull-request-draft':'git-pull-request';
    links.set(url,{url,label:'#'+String(pr.number),title:optionalString(info.title)??'',state,icon});
  }
  for(const issue of records(thread.issues)){
    const url=webLink(issue.url);
    if(url&&typeof issue.displayKey==='string')links.set(url,{url,label:issue.displayKey,title:optionalString(issue.title)??'',state:'',icon:'circle-dot'});
  }
  return [...links.values()];
}

function totals(value:unknown):Totals|undefined{
  if(!isRecord(value))return;
  const {insertions,deletions}=value;
  if(typeof insertions==='number'&&Number.isSafeInteger(insertions)&&insertions>=0&&typeof deletions==='number'&&Number.isSafeInteger(deletions)&&deletions>=0)return {insertions,deletions};
}

/** Match the card's comparison. Zero branch totals must not hide a dirty checkout. */
export function changeSummary(status:Record<string,unknown>):Changes|undefined{
  const tree=status.workingTree,branch=status.branchChanges;
  const local=totals(tree),range=totals(branch);
  if(range&&isRecord(branch)&&(range.insertions||range.deletions||!(local?.insertions||local?.deletions))){
    return {...range,base:optionalString(branch.baseRef)};
  }
  if(!local||!isRecord(tree))return;
  const files=records(tree.files).flatMap(file=>{
    const counts=totals(file);
    return counts&&typeof file.path==='string'?[{path:file.path,...counts}]:[];
  });
  const complete=Array.isArray(tree.files)&&files.length===tree.files.length&&!tree.filesOmitted&&
    (files.length>0||!local.insertions&&!local.deletions)&&
    (tree.fileCount===undefined||tree.fileCount===files.length);
  return {...local,files:complete?files:undefined};
}

function relatives(source:DetailsSource,thread:Record<string,unknown>,family:Record<string,unknown>[]):ThreadDetails['relations']{
  const lineage=isRecord(thread.lineage)?thread.lineage:{};
  const result:ThreadDetails['relations']=[];
  for(const row of family){
    if(row.id===thread.id||typeof row.id!=='string'||!row.id||row.projectId!==source.projectId||row.deletedAt||row.archivedAt)continue;
    const relation=isRecord(row.lineage)?row.lineage:{};
    const parent=row.id===lineage.parentThreadId;
    if(!parent&&relation.parentThreadId!==thread.id)continue;
    const kind=relation.sideChat?'side-chat':relation.relationshipToParent==='subagent'?'subagent':'thread';
    const target:SidebarTarget={kind,environmentId:source.environmentId,projectId:source.projectId,threadId:row.id,title:optionalString(row.title)||'Untitled thread'};
    if(kind!=='thread'){
      if(typeof relation.parentThreadId!=='string')continue;
      target.parent={environmentId:source.environmentId,projectId:source.projectId,threadId:relation.parentThreadId};
    }
    const item={target,running:!!row.activeRunId};
    if(parent)result.unshift(item);else result.push(item);
  }
  return result;
}

type Access=(environmentId:string)=>Promise<ThreadAccess>;
function read<T>(source:DetailsSource,access:Access,signal:AbortSignal,work:(call:(name:string,input:unknown)=>Promise<unknown>)=>Promise<T>){
  return withDeadline(15_000,()=>Error('T3 took too long to respond.'),async limited=>{
    const {api,origin}=await access(source.environmentId);
    requestAborted(limited);
    const rpc=await acquireT3UnaryRpc(api,origin,undefined,limited);
    try{return await work((name,input)=>rpc.call(name,input));}finally{rpc.close();}
  },signal);
}

/** A family contains shell metadata, without the transcript or unrelated projects. */
export function readDetails(source:DetailsSource,access:Access,signal:AbortSignal):Promise<ThreadDetails>{
  return read(source,access,signal,async call=>{
    const result=await call('orchestration.getThreadFamily',{threadId:source.threadId});
    const family=isRecord(result)?records(result.threads):[];
    const thread=family.find(row=>row.id===source.threadId);
    if(!thread||thread.projectId!==source.projectId||thread.archivedAt||thread.deletedAt)throw Error('This thread is unavailable in its original project.');
    const worktree=optionalString(thread.worktreePath);
    const data:ThreadDetails={source,worktree,links:linksFor(thread),relations:relatives(source,thread,family)};
    if(source.scratch)return data;
    const cwd=worktree??source.workspaceRoot;
    if(!cwd||thread.worktreePath!==null&&!worktree)return {...data,unavailable:true};
    try{
      const status=await call('vcs.refreshStatus',{cwd,localOnly:true});
      if(!isRecord(status)||typeof status.isRepo!=='boolean')throw Error('Invalid repository status.');
      if(status.isRepo){
        data.branch=optionalString(status.refName)||'Detached HEAD';
        data.links=linksFor(thread,status.pr);
        data.changes=changeSummary(status);
        if(!data.changes)data.unavailable=true;
      }
    }catch{
      requestAborted(signal);
      data.unavailable=true;
    }
    return data;
  });
}

/** Branch totals and working-tree files cover different comparisons. Ask for
 * matching metadata only when the list is opened. */
export function readChangedFiles(data:ThreadDetails,access:Access,signal:AbortSignal){
  return read(data.source,access,signal,async call=>{
    const cwd=data.worktree??data.source.workspaceRoot,baseRef=data.changes?.base;
    const sourceKind=baseRef?'branch-range':'working-tree';
    const result=await call('review.getDiffPreview',{cwd,sourceKind,baseRef,metadataOnly:true});
    if(!isRecord(result)||result.cwd!==cwd||result.incomplete)throw Error('File list unavailable.');
    const preview=records(result.sources).find(row=>row.kind===sourceKind);
    if(!preview||!Array.isArray(preview.files)||preview.truncated)throw Error('File list unavailable.');
    return records(preview.files).flatMap(file=>{
      const counts=totals({insertions:file.additions,deletions:file.deletions});
      return counts&&typeof file.path==='string'?[{path:file.path,...counts}]:[];
    });
  });
}
