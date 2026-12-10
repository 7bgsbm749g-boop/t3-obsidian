import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachesNote,noteFileAttachment,uploadNoteFile,uploadNoteFiles,discardNoteUpload,setNoteAttachmentPost,clearNoteUploads,MAX_NOTE_ATTACHMENT_BYTES} from '../src/connection/note-attachment';
import {sendDirect} from '../src/connection/direct';
import type {Request} from '../src/app/bridge';
import {modelConfig,settingsSocket} from './rpc-fixture';

const origin='https://t3.example';
function server(){
 const created:any[]=[],posted:{url:string;body:string;type:string}[]=[];let status=204;
 const createUrl=async(input:any)=>{created.push(input);return {attachmentId:`pending-${created.length}-md`,relativeUrl:`/api/attachments/upload/token-${created.length}.sig`,expiresAt:Date.now()+600_000};};
 setNoteAttachmentPost(async(url,body,type)=>{posted.push({url,body:new TextDecoder().decode(body),type});return {status};});
 return {created,posted,createUrl,fail:(value:number)=>{status=value;}};
}

test('a note becomes a Markdown file named after the note, within the size limit',()=>{
 const file=noteFileAttachment('Projects/Auto rotate.md','# Auto rotate\n\nKeep the phone upright.\n')!;
 assert.deepEqual({type:file.type,name:file.name,mimeType:file.mimeType,sizeBytes:file.sizeBytes,notePath:file.notePath},{type:'file',name:'Auto rotate.md',mimeType:'text/markdown',sizeBytes:39,notePath:'Projects/Auto rotate.md'});
 assert.match(file.id,/^obsidian-note-[a-f0-9]{48}$/);
 assert.equal(noteFileAttachment('Empty.md','  \n'),undefined);
 assert.equal(noteFileAttachment('Large.md','x'.repeat(MAX_NOTE_ATTACHMENT_BYTES+1)),undefined);
});

test('an upload started by the composer is reused by the send; changed text uploads again',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 const s=server(),file=noteFileAttachment('Note.md','First text\n')!;
 const [early,atSend]=await Promise.all([uploadNoteFile(s.createUrl,origin,file),uploadNoteFile(s.createUrl,origin,file)]);
 assert.deepEqual(early,{type:'file',id:'pending-1-md',name:'Note.md',mimeType:'text/markdown',sizeBytes:11});
 assert.equal(atSend,early);assert.equal(s.created.length,1);
 assert.deepEqual(s.posted,[{url:origin+'/api/attachments/upload/token-1.sig',body:'First text\n',type:'text/markdown'}]);
 assert.deepEqual(s.created[0],{type:'file',name:'Note.md',mimeType:'text/markdown',sizeBytes:11});
 const changed=await uploadNoteFile(s.createUrl,origin,noteFileAttachment('Note.md','Edited text\n')!);
 assert.equal(changed.id,'pending-2-md');
 const later=await uploadNoteFile(s.createUrl,origin,file,Date.now()+13*60*60_000);
 assert.equal(later.id,'pending-3-md','an old upload is not reused near T3’s 24-hour expiry');
});

test('a refused or foreign upload is not cached, and the message goes without the note',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 const s=server(),file=noteFileAttachment('Note.md','Text\n')!,image={type:'image',id:'image',name:'a.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='};
 s.fail(500);const errors:unknown[]=[];
 const sent=await uploadNoteFiles({attachments:[image,file]},s.createUrl,origin,error=>errors.push(error));
 assert.deepEqual(sent.attachments,[image]);assert.match(String(errors[0]),/HTTP 500/);
 s.fail(204);const retried=await uploadNoteFiles({attachments:[file]},s.createUrl,origin);
 assert.deepEqual(retried.attachments.map((a:any)=>a.id),['pending-2-md']);assert.ok(!JSON.stringify(retried).includes('Text'));
 const foreign=async()=>({attachmentId:'pending-x',relativeUrl:'https://other.example/api/attachments/upload/x'});
 await assert.rejects(uploadNoteFile(foreign,origin,noteFileAttachment('Other.md','Other\n')!),/invalid note upload/);
 setNoteAttachmentPost(undefined);
 await assert.rejects(uploadNoteFile(s.createUrl,origin,noteFileAttachment('Third.md','Third\n')!),/cannot upload/);
});

test('a direct send uploads the note and dispatches only its T3 file identity',async t=>{
 const before=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=before;setNoteAttachmentPost(undefined);clearNoteUploads();});
 const posted:string[]=[];setNoteAttachmentPost(async(url,body)=>{posted.push(url+' '+new TextDecoder().decode(body));return {status:204};});
 const commands:any[]=[];
 globalThis.WebSocket=settingsSocket(modelConfig,undefined,(tag,payload)=>{
  if(tag==='attachments.createUploadUrl'){assert.deepEqual(payload,{type:'file',name:'Named note.md',mimeType:'text/markdown',sizeBytes:13});return {attachmentId:'pending-abc-md',relativeUrl:'/api/attachments/upload/abc.sig',expiresAt:Date.now()+600_000};}
  assert.equal(tag,'orchestration.dispatchCommand');commands.push(payload);return {sequence:commands.length};
 }) as any;
 const url='https://t3.example',eid='environment';
 const fetcher:any=async(u:string)=>new Response(JSON.stringify(u.endsWith('/environment')?{environmentId:eid,label:'Computer',orchestrationProtocolVersion:2}:u.endsWith('/shell')?{projects:[{id:'p'}]}:{ticket:'test'}));
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf3',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:'Named note',prompt:'Prompt',attachments:[noteFileAttachment('Folder/Named note.md','# Named note\n')!]};
 await sendDirect(request,{url,environmentId:eid,token:'device-token',expiresAt:Date.now()+600000},async()=>{},fetcher);
 assert.deepEqual(posted,[url+'/api/attachments/upload/abc.sig # Named note\n']);
 assert.deepEqual(commands.map(c=>c.type),['thread.create','message.dispatch']);
 assert.deepEqual(commands[1].attachments,[{type:'file',id:'pending-abc-md',name:'Named note.md',mimeType:'text/markdown',sizeBytes:13}]);
});

test('selections, Inline agent edits, steers and provider commands do not attach the whole note',()=>{
 assert.equal(attachesNote({}),true);
 for(const send of [{selection:true},{inlineAgent:true},{steer:true},{providerCommand:true}])assert.equal(attachesNote(send),false);
});

test('a stalled upload does not hold the message',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 setNoteAttachmentPost(async()=>({status:204}));const errors:unknown[]=[];
 const sent=await uploadNoteFiles({attachments:[noteFileAttachment('Slow.md','Slow\n')!]},()=>new Promise(()=>{}),origin,error=>errors.push(error),20);
 assert.deepEqual(sent.attachments,[]);assert.match(String(errors[0]),/too long/);
});

test('a message to a running thread leaves the note file out',async()=>{
 const note=noteFileAttachment('Note.md','Text\n')!,image={type:'image' as const,id:'image',name:'a.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='};
 for(const status of ['running','ready']){
  const dispatched:any[]=[];
  const api:any=async(path:string,payload?:unknown)=>{
   if(path.includes('controlOnly'))return {thread:{id:'thread',projectId:'p',title:'T',session:{status,activeTurnId:status==='running'?'turn-1':null}}};
   dispatched.push(payload);return {sequence:1};
  };
  const request:Request={id:'5f0a8a43-62d4-4d61-9d60-55a6b0a2c1f7',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url:origin,environmentId:'environment',host:'direct',executable:''},title:'T',prompt:'Prompt',threadId:'thread',attachments:[image,note]};
  await sendDirect(request,undefined,async()=>{},undefined,{api,origin} as any);
  assert.deepEqual(dispatched.at(-1).message.attachments.map((a:any)=>a.id),status==='running'?['image']:['image',note.id],status);
 }
});

test('an early upload the send does not use is deleted from T3, once',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 const s=server(),file=noteFileAttachment('Note.md','Early text\n')!,removed:string[]=[];
 await uploadNoteFile(s.createUrl,origin,file);
 assert.equal(await discardNoteUpload(origin,file,async id=>{removed.push(id);}),true);
 assert.deepEqual(removed,['pending-1-md']);
 assert.equal(await discardNoteUpload(origin,file,async id=>{removed.push(id);}),false,'nothing left to delete');
 const again=await uploadNoteFile(s.createUrl,origin,file);
 assert.equal(again.id,'pending-2-md','a deleted upload is never reused');
 s.fail(500);const failed=noteFileAttachment('Failed.md','Failed\n')!;
 await uploadNoteFile(s.createUrl,origin,failed).catch(()=>{});
 assert.equal(await discardNoteUpload(origin,failed,async id=>{removed.push(id);}),false);
 assert.deepEqual(removed,['pending-1-md']);
});

test('two notes with the same name and text keep separate uploads',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 const s=server(),first=noteFileAttachment('A/Note.md','Same\n')!,second=noteFileAttachment('B/Note.md','Same\n')!,removed:string[]=[];
 const [a,b]=await Promise.all([uploadNoteFile(s.createUrl,origin,first),uploadNoteFile(s.createUrl,origin,second)]);
 assert.notEqual(a.id,b.id);
 await discardNoteUpload(origin,first,async id=>{removed.push(id);});
 assert.deepEqual(removed,[a.id]);
 assert.equal((await uploadNoteFile(s.createUrl,origin,second)).id,b.id,'the other note keeps its upload');
});

test('cleanup never deletes an upload a message has taken',async t=>{
 t.after(()=>{setNoteAttachmentPost(undefined);clearNoteUploads();});
 const s=server(),file=noteFileAttachment('Note.md','Shared\n')!,removed:string[]=[];
 const early=uploadNoteFile(s.createUrl,origin,file);
 const sending=uploadNoteFiles({attachments:[file]},s.createUrl,origin);
 assert.equal(await discardNoteUpload(origin,file,async id=>{removed.push(id);}),false);
 assert.deepEqual((await sending).attachments.map((a:any)=>a.id),[(await early).id]);
 assert.deepEqual(removed,[],'the message keeps its file');
});
