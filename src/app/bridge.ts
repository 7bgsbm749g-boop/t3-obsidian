import {isRecord} from '../shared/values';
import type {SmartCapture} from '../notes/smart-send';
import type {ResolvedJobOptions} from '../conversations/job-options';
import type {NoteCommand} from '../notes/note-command';
import {prepareNewThreadSend,readDirect,sendDirect,type PairedSession,type DirectPlan,type DirectReadOptions} from '../connection/direct';
import {abortableRead,requestAborted,type SendTransmission} from '../connection/t3-api';
import type {OutgoingContext} from '../connection/send-contracts';
import type { ImageAttachment } from '../notes/images';
import type { NoteFileAttachment } from '../connection/note-attachment';
import type { NoteCompletion } from '../responses/completion';
import type { NoteThread } from '../notes/note-threads';
import type {FolderLink} from '../projects/folder-link';
import type {ResponseRequest} from '../responses/response-model';
import type {ThreadAccess} from '../conversations/thread-stream';
import type {SteeringInput} from '../conversations/inline-steering';
export interface Project { id: string; title: string; workspaceRoot: string; connectionId?:string; connectionName?:string }
export function projectKey(project:Project){return project.connectionId?`${project.connectionId}:${project.id}`:project.id;}
export function projectLabel(project:Project){return project.title+(project.connectionName?` · ${project.connectionName}`:'');}
export interface Connection { executable: string; host: string; transport?: 'desktop'|'https'|'direct'; url?: string; baseDir?:string;connectionId?:string;environmentId?:string }
export interface Request {inlineAgentPath?:string;cleanupOnly?:true;hideObsidianThread?:boolean;smartSend?:SmartCapture;acceptedThreadId?:string;jobOptions?:ResolvedJobOptions;agentCommand?:NoteCommand; id: string; project: Project; title: string; prompt: string; connection: Connection; threadId?:string; folderLinkIntent?:FolderLink; attachments?: (ImageAttachment|NoteFileAttachment)[]; context?: OutgoingContext; completion?: NoteCompletion; noteThread?:Omit<NoteThread,'threadId'|'selectedAt'>;/** Legacy saved request field; only read when resuming old requests. */noteLink?:Omit<NoteThread,'threadId'|'selectedAt'>;directPlan?:DirectPlan;inlineHost?:ResponseRequest;inlineBindings?:ResponseRequest[];inlineSteering?:{activeTurnId?:string;jobId:string;host?:ResponseRequest['host'];input:SteeringInput;targets?:Array<{jobId:string;host?:ResponseRequest['host'];notePath:string}>};inlineFollow?:{jobId:string;host?:ResponseRequest['host'];notePath?:string;previousMessageId:string;messageId:string} }
/** A receipt/started plan proves acceptance even if a later local save fails. */
export function acceptedRequestThread(request?:Request):string|undefined{return request?.acceptedThreadId??(request?.directPlan?.phase==='started'?request.directPlan.turn.threadId:undefined);}
export class RequestDeliveryError extends Error {
  constructor(message:string,readonly terminal=false,readonly deliveryUnconfirmed=false){super(message);}
}
export function parseProjects(value: unknown): Project[] {
  if (!isRecord(value)||!Array.isArray(value.projects)) throw new Error('T3 returned an invalid project list.');
  const ids = new Set<string>();
  return value.projects.map((p: unknown) => {
    if (!isRecord(p) || typeof p.id !== 'string' || !p.id || typeof p.title !== 'string' || !p.title || typeof p.workspaceRoot !== 'string' || ids.has(p.id)) throw new Error('T3 returned an invalid or duplicate project.');
    ids.add(p.id); return {id:p.id,title:p.title,workspaceRoot:p.workspaceRoot};
  });
}
interface Runtime {beforeThreadCreate?:(request:Request)=>void|Promise<void>;access?:(environmentId:string)=>Promise<ThreadAccess>;pairedSession?:(id:string)=>PairedSession|undefined|Promise<PairedSession|undefined>;saveRequest?:(request:Request)=>Promise<void>}
let runtime:Runtime|undefined;
export function configureBridge(value:Runtime) {runtime=value;}
// The retired value remains readable only to reject old persisted work safely.
export function retiredConnection(c:Connection){return c.transport!=='direct';}
export async function runBridge(connection:Connection,args:string[],options:DirectReadOptions={}):Promise<unknown> {
  requestAborted(options.signal);
  if(connection.transport!=='direct')throw Error('Reconnect this saved request through T3 Connect. Check its existing thread before sending again.');
  const access=connection.environmentId&&runtime?.access?await abortableRead(runtime.access(connection.environmentId),options.signal):undefined;
  try{return await readDirect(connection,args,access?undefined:await abortableRead(Promise.resolve(runtime?.pairedSession?.(connection.connectionId??'')),options.signal),undefined,{...options,access});}finally{await access?.close?.();}
}
export function prepareSend(connection:Connection,project:Project,threadId:string|undefined,parallelHead:boolean){
  const open=runtime?.access;
  if(threadId||connection.transport!=='direct'||!connection.environmentId||!open)return;
  const work=open(connection.environmentId).then(async access=>{
    try{return await prepareNewThreadSend(project,access.api,access.origin,parallelHead);}finally{await access.close?.();}
  });
  // Preparation can outlive a locally rejected or empty send.
  void work.catch(()=>{});
  return work;
}
export async function sendRequest(request: Request,preparing?:ReturnType<typeof prepareSend>,sendTransmission?:SendTransmission,signal?:AbortSignal) {
  if(request.connection.transport==='direct'){
    if(!runtime?.saveRequest)throw Error('Direct request storage is unavailable.');
    const access=request.connection.environmentId&&runtime.access?await abortableRead(runtime.access(request.connection.environmentId),signal):undefined;
    try{return await sendDirect(request,access?undefined:await runtime.pairedSession?.(request.connection.connectionId??''),()=>runtime!.saveRequest!(request),undefined,access,request.hideObsidianThread?()=>runtime!.beforeThreadCreate?.(request):undefined,preparing,{sendTransmission,signal});}finally{await access?.close?.();}
  }
  throw Error('Reconnect this request through T3 Connect before sending.');
}
