import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeNoteInbox,inboxNotes,mergeNoteInbox,type NoteInboxData} from '../src/notes/note-inbox';
import {contentHash} from '../src/responses/completion';
import type {ResponseRequest} from '../src/responses/response-model';
import type {NoteIndicator} from '../src/responses/explorer-responses';
const binding=(id:string,path='Project/Note.md',extra:Partial<ResponseRequest>={}):ResponseRequest=>({id,notePath:path,vaultId:'vault',createdAt:'2026-01-01T00:00:00Z',messageId:'message-'+id,...extra} as ResponseRequest);
const indicator=(extra:Partial<NoteIndicator>):NoteIndicator=>({active:0,input:0,complete:0,total:1,...extra});
const project=(bindings:ResponseRequest[],data:NoteInboxData={},indicators=new Map<string,NoteIndicator>(),now=100)=>inboxNotes(bindings,[],indicators,data,'vault',path=>path!=='Deleted.md',now);

test('only streamed Markdown notes enter; history survives Stop and removal; duplicates collapse',()=>{
 const bindings=[binding('first'),binding('second'),binding('deleted','Deleted.md'),binding('other','Other.md',{vaultId:'other'}),binding('image','Image.png')];
 const notes=project(bindings);assert.equal(notes.length,1);assert.deepEqual(notes[0].ids,['first','second']);assert.equal(notes[0].section,'regular');
 assert.deepEqual(project([]),[],'unbound sends and folder links cannot create rows');
 const stopped=inboxNotes(bindings,[{id:'first',notePath:'Project/Note.md',active:false,input:false,complete:false,completionId:'run'}],new Map(),{},'vault',()=>true);
 assert.equal(stopped.find(note=>note.path==='Project/Note.md')?.ids.length,2,'persistent binding retains stream history');
});
test('working and input come from live note indicators, pin takes precedence and finishing never settles',()=>{
 const bindings=[binding('one')],busy=new Map([['Project/Note.md',indicator({active:1})]]);
 let note=project(bindings,{},busy)[0];assert.equal(note.section,'working');
 const data=changeNoteInbox({},note,{kind:'pin',value:true},'actor',100);
 note=project(bindings,data,busy)[0];assert.equal(note.section,'pinned');assert.equal(note.indicator.active,1);
 assert.throws(()=>changeNoteInbox(data,note,{kind:'settled'},'actor',101),/Wait/);
 const needsInput=new Map([['Project/Note.md',indicator({input:1})]]);
 assert.throws(()=>changeNoteInbox({},project(bindings,{},needsInput)[0],{kind:'snoozed',until:1000},'actor',101),/answer/);
 assert.equal(project(bindings)[0].section,'regular');
});
test('settle, reopen, snooze, timed wake, and new input preserve content and stream identity',()=>{
 const bindings=[binding('one')],before=JSON.stringify(bindings),note=project(bindings)[0];
 let data=changeNoteInbox({},note,{kind:'settled'},'actor',100);assert.equal(project(bindings,data)[0].section,'settled');
 data=changeNoteInbox(data,project(bindings,data)[0],{kind:'regular'},'actor',101);assert.equal(project(bindings,data)[0].section,'regular');
 data=changeNoteInbox(data,project(bindings,data)[0],{kind:'snoozed',until:200},'actor',102);assert.equal(project(bindings,data)[0].section,'snoozed');assert.equal(project(bindings,data,new Map(),201)[0].section,'regular');
 assert.equal(project([binding('one','Project/Note.md',{localMessageId:'new-message'})],data)[0].section,'regular');
 assert.equal(project([...bindings,binding('new-stream')],data)[0].section,'regular');
 assert.equal(JSON.stringify(bindings),before);
 assert.throws(()=>changeNoteInbox(data,note,{kind:'snoozed',until:1},'actor',100),/future/);
});
test('stream IDs carry state across file and folder moves; delete and new unbound file cannot inherit a row',()=>{
 const original=project([binding('one')])[0],data=changeNoteInbox({},original,{kind:'settled'},'actor',100);
 assert.equal(project([binding('one','Renamed/Note.md')],data)[0].section,'settled');
 assert.equal(project([binding('one','Deleted.md')],data).length,0);
 assert.equal(project([],data).length,0);
 assert.equal(project([binding('different')],data)[0].section,'regular');
});
test('independent devices merge pin and shelf changes; unpin and reopen cannot be resurrected by stale copies',()=>{
 const note=project([binding('one'),binding('two')])[0];
 const pinned=changeNoteInbox({},note,{kind:'pin',value:true},'a',100),settled=changeNoteInbox({},note,{kind:'settled'},'b',100);
 const merged=mergeNoteInbox(pinned,settled);assert.deepEqual(merged,mergeNoteInbox(settled,pinned));assert.equal(project([binding('one'),binding('two')],merged)[0].section,'settled');
 const unpinned=changeNoteInbox(merged,note,{kind:'pin',value:false},'a',101),reopened=changeNoteInbox(merged,note,{kind:'regular'},'b',101);
 const final=mergeNoteInbox(pinned,settled,unpinned,reopened);assert.equal(project([binding('one'),binding('two')],final)[0].section,'regular');assert.equal(final.one.pinned?.value,false);
 assert.deepEqual(final,mergeNoteInbox(final,pinned,settled));
});
test('malformed persisted data cannot create membership or invalid snooze deadlines',()=>{
 assert.deepEqual(mergeNoteInbox({one:{shelf:{clock:1,actor:'a',value:{kind:'snoozed',activity:'x',until:NaN}}},two:{pinned:{clock:-1,actor:'a',value:true}}}),{});
});
test('inboxNotes deduplicates exists checks per path and keeps activity hashes exact for special characters and steering',()=>{
 const calls=new Map<string,number>();
 const exists=(path:string)=>{calls.set(path,(calls.get(path)??0)+1);return path!=='Missing.md';};
 const bindings=[
  binding('b2','Project/Note.md',{messageId:'msg-"quoted"\\slash',localMessageId:'loc\nline'}),
  binding('b1','Project/Note.md',{messageId:'plain-id',localSteering:[{messageId:'steer-1',text:'x',before:[]} as any]}),
  binding('b3','Project/Note.md',{messageId:'plain-2'}),
  binding('m1','Missing.md'),
  binding('m2','Missing.md'),
 ];
 const notes=inboxNotes(bindings,[],new Map(),{},'vault',exists,100);
 assert.equal(notes.length,1);
 assert.deepEqual(notes[0].ids,['b1','b2','b3']);
 assert.equal(calls.get('Project/Note.md'),1,'exists() is called once per unique existing path');
 assert.equal(calls.get('Missing.md'),1,'exists() is called once per unique missing path');
 const expectedActivity=contentHash(JSON.stringify([
  ['b1',JSON.stringify(['plain-id',undefined,'steer-1'])],
  ['b2',JSON.stringify(['msg-"quoted"\\slash','loc\nline'])],
  ['b3',JSON.stringify(['plain-2',undefined])],
 ]));
 assert.equal(notes[0].activity,expectedActivity,'activity hash matches canonical JSON + SHA-256 bit-for-bit');
 // Exact snooze boundary: snoozed while until > now, regular once now >= until.
 const snoozed=changeNoteInbox({},notes[0],{kind:'snoozed',until:500},'actor',100);
 assert.equal(inboxNotes(bindings,[],new Map(),snoozed,'vault',path=>path!=='Missing.md',499)[0].section,'snoozed');
 assert.equal(inboxNotes(bindings,[],new Map(),snoozed,'vault',path=>path!=='Missing.md',500)[0].section,'regular');
});
