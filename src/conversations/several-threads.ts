import {RequestDeliveryError} from '../app/bridge';
import type {NoteFileAttachment} from '../connection/note-attachment';
import {errorText} from '../shared/values';
import {responseRegion} from '../responses/native-response-projection';
import type {ChatDestination} from './chat-ui';
import {endInsertionOffset} from './inline-thread';
import type {ResolvedJobOptions} from './job-options';

/** One composer tab as a message that is ready to send. */
export interface TabSend {
  prompt:string;projectKey?:string;options:ResolvedJobOptions;
  /** The words of the user, without an inserted note, as in the draft. */
  text:string;
  /** Undefined for a new thread. */
  destination?:ChatDestination;
  /** Tells several new threads of one note apart. */
  titleSuffix?:string;
}
/** Where the replies of one composer are in the note. `tail` is the text below the
 * newest one. A saved reply has no markers left, so its ID alone cannot place the next. */
export interface ReplyGroup {tail?:string;ids:string[]}
/** What the sends of one composer share. `notes` has the note text of each prompt from before the first reply to it. */
export interface SendGroup {replies:ReplyGroup;accepted:string[];notes:Map<string,NoteFileAttachment|undefined>}
export interface GroupedSend {group:SendGroup;noteFile?:NoteFileAttachment;titleSuffix?:string}

/** The unsent text of one tab, or a list with each different text of several tabs. */
export type Draft=string|string[];
export function draftOf(tabs:string[]):Draft {
  const texts=[...new Set(tabs.filter(text=>text.trim()))];return texts.length&&tabs.length>1?texts:texts[0]??'';
}

export function rememberReply(document:string,id:string,group:ReplyGroup):void {
  const end=responseRegion(document,id)?.to;
  if(end===undefined)return;
  group.ids.push(id);group.tail=document.slice(end).replace(/^\n{1,2}/,'');
}
/** The place directly below the earlier replies, or undefined before the first one. */
export function nextReplyOffset(document:string,group:ReplyGroup|undefined):number|undefined {
  if(group?.tail===undefined)return;
  const below=(ids:string[])=>{for(const id of [...ids].reverse()){
    let end:number|undefined;
    try{end=responseRegion(document,id)?.to;}catch{/* An edited block cannot place the next reply. */}
    if(end!==undefined)return end+(/^\n{0,2}/.exec(document.slice(end))?.[0].length??0);
  }return undefined;};
  const newest=below(group.ids.slice(-1));if(newest!==undefined)return newest;
  const tail=document.length-group.tail.length;
  // Text that was typed directly before the tail must not be split.
  if(group.tail&&document.endsWith(group.tail)&&(tail===0||document[tail-1]==='\n'))return tail;
  return (group.tail?below(group.ids):undefined)??endInsertionOffset(document);
}

export interface FailedSend<T=TabSend> {item:T;error:string;unconfirmed:boolean}
export const failedSend=<T>(item:T,error:unknown):FailedSend<T>=>({item,error:errorText(error),unconfirmed:error instanceof RequestDeliveryError&&error.deliveryUnconfirmed});
/** One send at a time, in tab order. A failure does not stop the other threads. */
export async function sendToEach<T>(items:readonly T[],send:(item:T)=>Promise<void>):Promise<FailedSend<T>[]>{
  const failures:FailedSend<T>[]=[];
  for(const item of items)try{await send(item);}catch(error){failures.push(failedSend(item,error));}
  return failures;
}
