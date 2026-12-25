import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {noteIdentityRanges,withoutNoteIdentity} from '../src/notes/note-identity';
import {loadSmartSend,smartNote,moveSmartNotes,mergeSmartSend,prepareSmartSend} from '../src/notes/smart-send';
import {bindNoteThreadIds,lastUsedNoteThread,mergeNoteThreads,mutateNoteThreads,resolveNoteThreadPaths,type NoteThread} from '../src/notes/note-threads';

const noteIdentityMarker=(id:string)=>`<!-- t3-note-id:${id} -->`;
const withNoteIdentity=(document:string,id:string)=>document+(document.endsWith('\n')?'':'\n')+'\n'+noteIdentityMarker(id)+'\n';
const old='Original/Note.md',moved='Renamed/Subfolder/Moved.md';
const link=(noteId?:string):NoteThread=>({notePath:old,noteId,threadId:'thread',projectId:'project',connectionId:'',environmentId:'machine',workspaceRoot:'/project',selectedAt:'2026-10-30T00:00:00.000Z'});

test('note IDs survive editing and exclude literal examples',async()=>{
  const id='a'.repeat(64),marker=noteIdentityMarker(id),document=withNoteIdentity('# User text\n',id);
  assert.deepEqual(noteIdentityRanges(document).map(range=>range.id),[id]);
  assert.deepEqual(noteIdentityRanges('```md\n'+marker+'\n```'),[]);
  assert.deepEqual(noteIdentityRanges('> '+marker),[]);
  const data=loadSmartSend(undefined);
  assert.equal((await prepareSmartSend(data,old,'destination',document)).text.trim(),'# User text');
  assert.match((await prepareSmartSend(data,old,'destination','```md\n'+marker+'\n```')).text,/t3-note-id/,'Literal examples remain user source');
});

test('stable thread links preserve last use through moves, stale deletions, reload and subsequent real deletion',()=>{
  const data=loadSmartSend(undefined);smartNote(data,old);const entries=bindNoteThreadIds([link()],data.notes);
  const stale=mutateNoteThreads(entries,old,undefined,false,Date.now()+10000);
  moveSmartNotes(data,old,moved,true);
  const renamed=mutateNoteThreads(entries,old,moved,false,0);
  for(const merged of [mergeNoteThreads(stale,renamed),mergeNoteThreads(renamed,stale)]){
    const current=resolveNoteThreadPaths(merged,data.notes);
    assert.equal(lastUsedNoteThread(current,moved)?.threadId,'thread');
    assert.equal(lastUsedNoteThread(current,moved)?.selectedAt,link().selectedAt);
    assert.equal(lastUsedNoteThread(current,old),undefined);
    const deleted=mutateNoteThreads(current,moved);
    assert.equal(lastUsedNoteThread(mergeNoteThreads(deleted,renamed),moved),undefined);
  }
});

async function fixture(){
  class Base{}
  const api={Plugin:Base,PluginSettingTab:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,MarkdownView:Base,Notice:class{},Platform:{isMobile:false}};
  const module=await loadPlugin(api,{setTimeout,clearTimeout});
  const p=new module.exports.default(),smart=loadSmartSend(undefined),id=smartNote(smart,old),files=new Map<string,{path:string;extension:string;text:string}>();
  const put=(path:string,text:string)=>{files.set(path,{path,extension:'md',text});};
  let reads=0;
  p.app={workspace:{getLeavesOfType:()=>[]},vault:{getFileByPath:(path:string)=>files.get(path),getMarkdownFiles:()=>assert.fail('Vault enumeration is retired'),adapter:{},read:async(file:any)=>{reads++;return file.text;},process:async(file:any,change:any)=>file.text=change(file.text)}};
  p.settings={smartSend:smart,threadNoteMode:'free',noteThreads:[link(id)],paired:[]};
  p.save=async()=>{};
  return {p,id,files,put,reads:()=>reads};
}

for(const mode of ['free','one-to-one'])test(`an observed move retains its linked thread in ${mode} without reading other notes`,async()=>{
 const h=await fixture();h.p.settings.threadNoteMode=mode;h.put(moved,withNoteIdentity('Request.',h.id));
 await h.p.relocateNoteThreads(old,moved);assert.equal(h.p.noteThread(moved).threadId,'thread');assert.equal(h.p.noteThread(old),undefined);assert.equal(h.reads(),0);
});

test('a copy gets independent source and cannot take its original thread',async()=>{
 const h=await fixture(),text=withNoteIdentity('Same source.',h.id);h.put(old,text);h.put(moved,text);
 assert.equal(h.p.noteThread(moved),undefined);assert.equal(h.p.noteThread(old).threadId,'thread');
 const copy=smartNote(h.p.smartData(),moved);assert.notEqual(copy,h.id);await h.p.ensureNoteIdentity(moved,copy);
 assert.deepEqual(noteIdentityRanges(h.files.get(moved)!.text),[]);assert.equal(noteIdentityRanges(h.files.get(old)!.text)[0]?.id,h.id);
 assert.equal(h.p.smartData().notes[copy].path,moved);
});

test('an unobserved move asks for a destination without taking another path or writing a note ID',async()=>{
 const h=await fixture(),text=withNoteIdentity('User text and saved output.',h.id);h.put(moved,text);
 assert.equal(await h.p.noteNeedsRelink(moved),true);assert.equal(await h.p.noteNeedsRelink(old),false);
 const fresh=smartNote(h.p.smartData(),moved);await h.p.ensureNoteIdentity(moved,fresh);
 assert.notEqual(fresh,h.id);assert.equal(h.p.noteThread(moved),undefined);assert.deepEqual(noteIdentityRanges(h.files.get(moved)!.text),[]);assert.equal(h.files.get(moved)!.text,withoutNoteIdentity(text));
 const before=h.files.get(moved)!.text;await h.p.ensureNoteIdentity(moved,'f'.repeat(64));assert.equal(h.files.get(moved)!.text,before);assert.equal(h.p.smartData().notes[fresh].path,moved);
});

test('new identities exist only in the registry and legacy cleanup leaves prose and literal examples intact',async()=>{
 const h=await fixture(),literal='```md\n'+noteIdentityMarker(h.id)+'\n```\n';h.put(old,'User text.\n'+literal);
 await h.p.ensureNoteIdentity(old,h.id);assert.equal(h.files.get(old)!.text,'User text.\n'+literal);
 h.put(old,noteIdentityMarker(h.id)+'\nUser text.\n'+literal);await h.p.ensureNoteIdentity(old,h.id);
 assert.equal(h.files.get(old)!.text,'\nUser text.\n'+literal);assert.equal(h.p.smartData().notes[h.id].path,old);
});

test('known stable IDs stay linked when shared source metadata has already followed an observed move',async()=>{
 const h=await fixture();moveSmartNotes(h.p.smartData(),old,moved);h.put(moved,withNoteIdentity('Request.',h.id));
 assert.equal(h.p.noteThread(moved).threadId,'thread');h.p.settings.smartSend=mergeSmartSend(h.p.smartData());assert.equal(h.p.noteThread(moved).threadId,'thread');
});
