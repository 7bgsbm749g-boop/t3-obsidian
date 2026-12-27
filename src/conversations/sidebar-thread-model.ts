import {RECENT_THREAD_LIST} from '../connection/thread-list';
import {acquireT3UnaryRpc} from '../connection/t3-rpc';
import {uploadNoteFiles,type NoteFileAttachment} from '../connection/note-attachment';
import {speechService,transcribeSpeech,type SpeechService} from '../connection/speech';
import {delegatedWork,turnsFor} from './inline-delegation';
import {readNewThreadDefaults} from './model-defaults';
import {readComposerModels,searchWorkspaceFiles,type ComposerSettings} from './composer-models';
import type {OutgoingAttachment,OutgoingContext} from '../connection/send-contracts';
import {isRecord,optionalString,records} from '../shared/values';
import {readInlineSnapshot,type ThreadAccess} from './thread-stream';
import {existingThreadTurn,threadIsActive,type ThreadTarget} from './thread-target';
import type {InlineSubagent,InlineThreadState,InlineTurn} from './inline-thread';

export interface SidebarProject {key:string;label:string;projectId:string;environmentId:string;workspaceRoot?:string}
/** T3's limit for one message. */
export const MAX_MESSAGE=120_000;
/** The note that the first message refers to. Without `file`, the agent has only the path. */
export interface SidebarNote {path:string;footer:string;file?:NoteFileAttachment}
export interface SidebarSendOptions extends ComposerSettings {attachments?:OutgoingAttachment[];context?:OutgoingContext;delivery?:{intent:'auto'|'steer';mode:{type:'start_immediately'}|{type:'steer_active';targetRunId:string}}}
export type SidebarKind='thread'|'side-chat'|'subagent';
export interface SidebarTarget extends ThreadTarget {title:string;kind:SidebarKind;parent?:ThreadTarget&{title?:string}}
export function sidebarTarget(value:unknown):SidebarTarget|undefined {
  if(!isRecord(value)||!['thread','side-chat','subagent'].includes(String(value.kind))||typeof value.title!=='string'||![value.threadId,value.projectId,value.environmentId].every(id=>typeof id==='string'&&id.length>0&&id.length<=200))return;
  const parent=value.parent;
  if(value.kind!=='thread'&&(!isRecord(parent)||![parent.threadId,parent.projectId,parent.environmentId].every(id=>typeof id==='string'&&id.length>0&&id.length<=200)||value.kind==='side-chat'&&parent.environmentId!==value.environmentId||parent.title!==undefined&&typeof parent.title!=='string'))return;
  return value as unknown as SidebarTarget;
}
export function subagentTarget(parent:ThreadTarget,child:InlineSubagent):SidebarTarget|undefined {
  if(!child.childThreadId||child.remoteChild)return;
  return {...parent,threadId:child.childThreadId,title:child.title||'Subagent',kind:'subagent',parent};
}
export function sidebarRunning(state:InlineThreadState){
  const turns=turnsFor(state);
  const work=delegatedWork(state,[...new Set([...Object.keys(turns),...Object.values(state.subagents??{}).map(child=>child.runId)])]);
  return threadIsActive(state)||Object.values(turns).some(turn=>['running','starting','preparing','waiting'].includes(turn.state))||work.waiting||work.running;
}

/** Older T3 versions ignore the side chat mark: they would list the fork as a thread, and delete a side chat that is in use. */
const hasSideChats=(access:ThreadAccess)=>access.api.capabilities?.sideChats===true;
/** T3 takes side chats only from ordinary threads. */
export function nestedThread(thread:object):boolean{
  const {lineage,delegatedFrom}=thread as {lineage?:unknown;delegatedFrom?:unknown};
  return isRecord(lineage)&&(lineage.sideChat===true||lineage.relationshipToParent==='subagent')||!!delegatedFrom;
}
/** The thread asked for a worktree that is not there. T3 refuses a side chat until it exists, or until a later run has started. */
export function worktreePending(state:InlineThreadState,worktreePath?:string|null):boolean{
  if(worktreePath)return false;
  // Work without an end is the latest, as in T3's own rule.
  const end=(run:InlineTurn)=>run.completedAt?Date.parse(run.completedAt):Infinity,later=(a:InlineTurn,b:InlineTurn)=>end(a)===end(b)?(a.ordinal??0)>(b.ordinal??0):end(a)>end(b);
  let latest:InlineTurn|undefined;
  for(const run of Object.values(turnsFor(state)))if(run.state!=='queued'&&!run.skipped&&(!latest||later(run,latest)))latest=run;
  return latest?.awaitsWorktree===true;
}
/** Where `text` refers to the note at `path`. A quoted line has the words of another text, and `@A.md.txt` is another file. */
export function noteReferences(text:string,path:string):number[]{
  const found:number[]=[],name='@'+path;
  for(let at=text.indexOf(name);at>=0;at=text.indexOf(name,at+name.length)){
    const end=at+name.length;
    if(!/^\s*>/.test(text.slice(text.lastIndexOf('\n',at)+1,at))&&!/^(?:[\w/-]|\.\w)/.test(text.slice(end,end+2)))found.push(at);
  }
  return found;
}

/** All mutations check fresh canonical identity. This transport has no note IO,
 * response reservations, or stream registrations. */
export class SidebarThreadTransport {
  constructor(private access:(environmentId:string)=>Promise<ThreadAccess>,private uuid:()=>string){}
  private async use<T>(target:{environmentId:string},work:(access:ThreadAccess)=>Promise<T>):Promise<T>{return work(await this.access(target.environmentId));}
  private async read(access:ThreadAccess,target:ThreadTarget){
    const snapshot=await readInlineSnapshot(access,target.threadId,target.projectId);
    if(snapshot.thread.archivedAt||snapshot.thread.deletedAt)throw Error('This thread is no longer available.');
    return snapshot;
  }
  snapshot(target:ThreadTarget){return this.use(target,access=>this.read(access,target));}
  async send(target:SidebarTarget,text:string,commandId:string,messageId:string,options:SidebarSendOptions={}){
    if(target.kind==='subagent')throw Error('Subagent threads are read-only. Continue in the parent thread.');
    if(!text.trim()&&!options.attachments?.length||text.length>MAX_MESSAGE)throw Error('Enter a message of at most 120,000 characters.');
    return this.use(target,async access=>{
      const {thread}=await this.read(access,target);
      const existing=thread.messages.find(message=>message.id===messageId);if(existing){if(existing.role!=='user'||existing.text!==text)throw Error('This message ID belongs to different content.');return;}
      existingThreadTurn(thread,target,commandId,{messageId,role:'user',text,attachments:[]});
      options.delivery??=thread.session?.activeTurnId?{intent:'steer',mode:{type:'steer_active',targetRunId:thread.session.activeTurnId}}:{intent:'auto',mode:{type:'start_immediately'}};
      await access.api('/api/orchestration/dispatch',{type:'message.dispatch',commandId,threadId:target.threadId,messageId,text,attachments:options.attachments??[],createdBy:'user',creationSource:'web',...(options.context?{context:options.context}:{}),deliveryIntent:options.delivery.intent,dispatchMode:options.delivery.mode,...(options.modelSelection?{modelSelection:options.modelSelection}:{})});
    });
  }
  defaults(project:SidebarProject){return this.use(project,access=>readNewThreadDefaults(access.api,access.origin,{id:project.projectId,workspaceRoot:project.workspaceRoot}));}
  async catalog(target:ThreadTarget,cwd?:string,refresh=false){return this.use(target,async access=>{
    const rpc=await acquireT3UnaryRpc(access.api,access.origin);
    try{
      return await readComposerModels(rpc,cwd,refresh);
    }finally{rpc.close();}
  });}
  files(target:ThreadTarget,cwd:string,query:string){return this.use(target,access=>searchWorkspaceFiles(access,cwd,query));}
  speechService(target:ThreadTarget,language:string,signal?:AbortSignal){return this.use(target,access=>speechService(access.api,language,signal));}
  transcribe(target:ThreadTarget,service:SpeechService,samples:Float32Array,signal?:AbortSignal){return this.use(target,access=>transcribeSpeech(access.api,service,samples,signal));}
  async configure(target:SidebarTarget,settings:ComposerSettings){
    if(target.kind==='subagent')throw Error('Subagent threads are read-only.');
    return this.use(target,async access=>{const {thread}=await this.read(access,target);for(const [field,type] of [['modelSelection','thread.model-selection.set'],['runtimeMode','thread.runtime-mode.set'],['interactionMode','thread.interaction-mode.set']] as const)if(settings[field]!==undefined&&JSON.stringify(settings[field])!==JSON.stringify(thread[field]))await access.api('/api/orchestration/dispatch',{type,commandId:this.uuid(),threadId:target.threadId,[field]:settings[field]});});
  }
  /** The agent gets the text of `note` as a file, because its path is not in every project. `noteLeftOut` runs when the message went without that file. */
  async launch(project:SidebarProject,text:string,commandId:string,threadId:string,messageId:string,options:SidebarSendOptions={},note?:SidebarNote,noteLeftOut?:()=>void):Promise<SidebarTarget>{
    return this.use(project,async access=>{
      const shell=await access.api(RECENT_THREAD_LIST),found=isRecord(shell)?records(shell.projects).find(row=>row.id===project.projectId):undefined;
      if(!found)throw Error('This project is no longer available.');
      const defaults=await readNewThreadDefaults(access.api,access.origin,{id:project.projectId,workspaceRoot:optionalString(found.workspaceRoot)});
      const {attachments}=await uploadNoteFiles({attachments:[...(options.attachments??[]),...(note?.file?[note.file]:[])]},input=>access.api('/api/attachments/create-upload-url',input),access.origin);
      const attached=attachments.length>(options.attachments?.length??0);
      // The record of the reference names a file of the project. With the note attached, it could point to another file with the same path.
      const known=options.context?.records?.filter(record=>!attached||record.kind!=='mention'||record.path!==note?.path),context=known?.length?{...options.context,records:known}:undefined;
      await access.api('/api/orchestration/launch',{commandId,threadId,projectId:project.projectId,title:text.slice(0,80)||'New thread',generateTitle:true,creationSource:'web',modelSelection:options.modelSelection??defaults.modelSelection,runtimeMode:options.runtimeMode??defaults.runtimeMode,interactionMode:options.interactionMode??'default',workspaceStrategy:defaults.workspaceStrategy,initialMessage:{messageId,role:'user',text:text+(note?.footer??''),attachments,...(context?{context}:{})}});
      if(note&&!attached)noteLeftOut?.();
      return {kind:'thread',threadId,projectId:project.projectId,environmentId:project.environmentId,title:text.slice(0,80)||'New thread'};
    });
  }
  async deleteSideChat(target:SidebarTarget){
    if(target.kind!=='side-chat')throw Error('Choose a side chat to delete.');
    return this.use(target,async access=>{await this.read(access,target);await access.api('/api/orchestration/dispatch',{type:'thread.delete',commandId:this.uuid(),threadId:target.threadId});});
  }
  sideChats(target:ThreadTarget):Promise<boolean>{return this.use(target,async access=>hasSideChats(access));}
  /** T3 keeps the side chat when it has a run or a message. */
  async discardUnusedSideChat(target:SidebarTarget){
    if(target.kind!=='side-chat')return;
    await this.use(target,async access=>{if(hasSideChats(access))await access.api('/api/orchestration/dispatch',{type:'thread.delete',commandId:this.uuid(),threadId:target.threadId,onlyIfUnused:true});});
  }
  async fork(parent:SidebarTarget):Promise<SidebarTarget>{
    return this.use(parent,async access=>{
      if(!hasSideChats(access))throw Error('Update T3 on this machine to use side chats.');
      const {thread}=await this.read(access,parent);
      if(nestedThread(thread))throw Error('Only an ordinary thread can have a side chat.');
      const threadId=this.uuid();
      await access.api('/api/orchestration/dispatch',{type:'thread.fork',commandId:this.uuid(),createdBy:'user',creationSource:'web',sourceThreadId:parent.threadId,targetThreadId:threadId,sourcePoint:{type:'latest_stable'},sideChat:true,title:'Side chat'});
      const target:SidebarTarget={...parent,threadId,title:'Side chat',kind:'side-chat',parent:{threadId:parent.threadId,projectId:parent.projectId,environmentId:parent.environmentId,title:thread.title||parent.title}};
      await this.read(access,target);return target;
    });
  }
  async bringBack(target:SidebarTarget){
    if(target.kind!=='side-chat'||!target.parent)throw Error('Choose a side chat.');
    return this.use(target,async access=>{
      const child=await this.read(access,target),parent=await this.read(access,target.parent!);
      if(sidebarRunning(parent.thread)||sidebarRunning(child.thread))throw Error('Wait for both chats to finish before using the reply in the original chat.');
      const run=Object.values(turnsFor(child.thread)).filter(turn=>turn.state==='completed').sort((a,b)=>(b.completedAt??'').localeCompare(a.completedAt??''))[0];
      if(!run)throw Error('A finished reply is required before using it in the original chat.');
      await access.api('/api/orchestration/dispatch',{type:'thread.merge_back',commandId:this.uuid(),createdBy:'user',creationSource:'web',sourceThreadId:target.threadId,targetThreadId:target.parent!.threadId,sourcePoint:{type:'run',runId:run.turnId}});
    });
  }
  async stop(target:SidebarTarget){
    if(target.kind==='subagent')throw Error('Stop a subagent from its parent thread.');
    return this.use(target,async access=>{
      const {thread}=await this.read(access,target),runId=thread.session?.activeTurnId;
      if(!runId)throw Error('This thread has no active run.');
      await access.api('/api/orchestration/dispatch',{type:'run.interrupt',commandId:this.uuid(),threadId:target.threadId,runId,holdQueue:true});
    });
  }
}
