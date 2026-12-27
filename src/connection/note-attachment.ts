import {isRecord,replaceControlCharacters} from '../shared/values';
import {contentHash} from '../responses/completion';
import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';

/** The sent note travels with its message as an ordinary T3 file attachment.
 * The agent then reads the note on the T3 computer, with no round trip to a
 * device that can be offline. The note text stays in the saved request until
 * T3 has the file; T3 receives only the pending file identity. */
export interface NoteFileAttachment {type:'file';id:string;name:string;mimeType:'text/markdown';sizeBytes:number;text:string;notePath:string}
interface UploadedFileAttachment {type:'file';id:string;name:string;mimeType:string;sizeBytes:number}
type BinaryPost=(url:string,body:ArrayBuffer,contentType:string)=>Promise<{status:number}>;
type CreateUploadUrl=(input:{type:'file';name:string;mimeType:string;sizeBytes:number})=>Promise<unknown>;

export const MAX_NOTE_ATTACHMENT_BYTES=1_000_000;
const UPLOAD_PREFIX='/api/attachments/upload/';
// T3 keeps an unclaimed upload for 24 hours and copies it into each thread
// that claims it. Reuse stays well inside that window.
const REUSE_MS=12*60*60_000;
// The note is optional: a stalled upload must not hold the message.
const NOTE_UPLOAD_DEADLINE_MS=20_000;

let post:BinaryPost|undefined;
/** The app supplies Obsidian's native HTTP transport. Without it, notes are
 * sent without an attachment and agents use read_note. */
export function setNoteAttachmentPost(value:BinaryPost|undefined){post=value;}

// `sent`: a message took this upload, so cleanup never deletes it.
const uploads=new Map<string,{at:number;work:Promise<UploadedFileAttachment>;sent?:boolean}>();
// One upload per note: deleting one note's copy never touches another's.
const uploadKey=(origin:string,file:NoteFileAttachment)=>JSON.stringify([origin,file.notePath,file.name,contentHash(file.text)]);

/** Which sends carry the whole note. An explicit selection or an Inline agent
 * edit sends only its text (docs/smart-send.md). A steer of a running reply
 * sends only text: T3 restarts a running turn for a message with files, and
 * sendDirect also leaves the note out for any running thread. Provider
 * commands are commands, not questions about the note. Inline note sends carry
 * the note contents directly in the prompt text. */
export function attachesNote(send:{providerCommand?:boolean;steer?:boolean;selection?:boolean;inlineAgent?:boolean;inlineNote?:boolean}):boolean {return !send.providerCommand&&!send.steer&&!send.selection&&!send.inlineAgent&&!send.inlineNote;}
export function isNoteFileAttachment(value:unknown):value is NoteFileAttachment {
  return isRecord(value)&&value.type==='file'&&typeof value.text==='string'&&typeof value.notePath==='string'&&typeof value.name==='string';
}
export function noteFileAttachment(notePath:string,text:string):NoteFileAttachment|undefined {
  const sizeBytes=new TextEncoder().encode(text).length;
  if(!text.trim()||sizeBytes>MAX_NOTE_ATTACHMENT_BYTES)return;
  const base=notePath.split(/[\\/]/).pop()||'Note.md';
  const name=replaceControlCharacters(/\.md$/i.test(base)?base:base+'.md',true).trim().slice(-255)||'Note.md';
  return {type:'file',id:`obsidian-note-${contentHash(text).slice(0,48)}`,name,mimeType:'text/markdown',sizeBytes,text,notePath};
}

/** Uploads one note file, sharing an earlier or in-flight upload of the same
 * note text to the same T3 computer. A composer starts this before the send. */
export function uploadNoteFile(createUrl:CreateUploadUrl,origin:string,file:NoteFileAttachment,now=Date.now(),forSend=false):Promise<UploadedFileAttachment> {
  const key=uploadKey(origin,file);
  for(const [entry,value] of uploads)if(now-value.at>=REUSE_MS)uploads.delete(entry);
  const prior=uploads.get(key);if(prior){if(forSend)prior.sent=true;return prior.work;}
  const work=(async()=>{
    const send=post;if(!send)throw Error('This device cannot upload note files.');
    const signed=await createUrl({type:'file',name:file.name,mimeType:file.mimeType,sizeBytes:file.sizeBytes});
    if(!isRecord(signed)||typeof signed.attachmentId!=='string'||!/^[a-z0-9_-]{1,128}$/i.test(signed.attachmentId)||typeof signed.relativeUrl!=='string'||!signed.relativeUrl.startsWith(UPLOAD_PREFIX)||signed.relativeUrl.includes('\\'))throw Error('T3 returned an invalid note upload.');
    const base=new URL(origin),url=new URL(signed.relativeUrl,base);
    if(url.origin!==base.origin||!url.pathname.startsWith(UPLOAD_PREFIX)||url.username||url.password||url.hash)throw Error('T3 returned an invalid note upload.');
    const bytes=new TextEncoder().encode(file.text);
    const response=await send(url.href,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),file.mimeType);
    if(response.status<200||response.status>=300)throw Error(`T3 refused the note upload (HTTP ${response.status}).`);
    return {type:'file' as const,id:signed.attachmentId,name:file.name,mimeType:file.mimeType,sizeBytes:file.sizeBytes};
  })();
  uploads.set(key,{at:now,work,...(forSend?{sent:true}:{})});
  work.catch(()=>{if(uploads.get(key)?.work===work)uploads.delete(key);});
  return work;
}

/** Replaces note files with uploaded T3 files. A note that cannot be uploaded
 * is left out: the message still sends, and its footer names the note. */
export async function uploadNoteFiles<T extends {attachments:unknown[]}>(message:T,createUrl:CreateUploadUrl,origin:string,deadlineMs=NOTE_UPLOAD_DEADLINE_MS):Promise<T> {
  if(!message.attachments.some(isNoteFileAttachment))return message;
  const attachments:unknown[]=[];
  for(const attachment of message.attachments){
    if(!isNoteFileAttachment(attachment)){attachments.push(attachment);continue;}
    let timer:TimerHandle|undefined;
    const deadline=new Promise<never>((_resolve,reject)=>{timer=scheduleTimeout(()=>reject(Error('The note upload took too long.')),deadlineMs);});
    try{attachments.push(await Promise.race([uploadNoteFile(createUrl,origin,attachment,Date.now(),true),deadline]));}catch{/* The message sends without this note. */}
    finally{cancelTimeout(timer);}
  }
  return {...message,attachments};
}
/** Deletes an early upload that its send did not use. T3 deletes only
 * unclaimed (pending) files. An upload a message took is never deleted here:
 * T3 may not have claimed it yet, and it expires after 24 hours. */
export async function discardNoteUpload(origin:string,file:NoteFileAttachment,remove:(attachmentId:string)=>Promise<unknown>):Promise<boolean> {
  const key=uploadKey(origin,file),entry=uploads.get(key);
  if(!entry)return false;
  uploads.delete(key);
  const uploaded=await entry.work.catch(()=>undefined);
  if(!uploaded||entry.sent)return false;
  await remove(uploaded.id);return true;
}
export function clearNoteUploads(){uploads.clear();}
