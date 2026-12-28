import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {contentHash} from '../src/responses/completion';
import {completeResponseBinding,updateResponseBindingData,responseBindingRequests,type ResponseBindingData} from '../src/responses/response-binding-data';
import {savedResponseProof} from '../src/responses/saved-response-proof';
import {LocalResponseManager} from '../src/responses/local-response-manager';
import {localResponseBindings,localResponseRange} from '../src/responses/local-response-binding';
import {withLocalResponseBinding} from './fixtures/legacy-response-binding';
import {responseAnchor} from '../src/responses/native-response-projection';
import {NativeResponseView} from '../src/responses/native-response-view';
import {checkedStageDraft,editPath} from '../src/notes/checked-note-edits';
import {retainedLocalFinal,restoredLocalFinal} from '../src/responses/local-final-cache';
import type {ResponseRequest} from '../src/responses/response-model';
import type {DirectInlineUpdate} from '../src/responses/direct-inline-preview';
import {loadSmartSend,rememberNoteEdits,rememberResponse,prepareSmartSend} from '../src/notes/smart-send';
import {SharedThreadStreams} from '../src/conversations/shared-thread-stream';
import {readThreadSnapshot} from '../src/connection/wire-types';
import {normalizeV2Snapshot} from '../src/connection/orchestration-v2';

function request():ResponseRequest{return {version:4,localOnly:true,nativeProjection:true,responseContainer:true,independent:true,id:randomUUID(),initialOwner:randomUUID(),vaultId:'vault',host:{environmentId:'env',workspaceRoot:'/synthetic',directory:'.obsidian/t3-code/inline/v1'},notePath:'Test.md',threadId:randomUUID(),projectId:randomUUID(),messageId:randomUUID(),threadEnvironmentId:'env',initialHash:contentHash(''),createdAt:'2026-10-14T00:00:00Z'};}
function fixture(binding=request(),initial?:string,records:ResponseBindingData={},stops?:string[]){
  let document=initial??`Before\n\n${responseAnchor(binding.id)}\n\nAfter`,open=true,hold=false,now=0,writes=0;
  const callbacks=new Map<string,(update:DirectInlineUpdate)=>void>(),registered:any[]=[],errors:any[]=[],finished:string[]=[];
  const io:any={localBindings:()=>responseBindingRequests(records),saveLocalBinding:async(request:ResponseRequest)=>{records=updateResponseBindingData(records,request,'test');},openedNotes:()=>open?[{path:binding.notePath,document}]:[],readNote:async()=>document,updateNote:async(_path:string,change:(text:string)=>string)=>document=change(document),isOpen:()=>open,access:async()=>{throw Error('No host or T3 access needed by this replay.');},receiveCoordinated:(record:any)=>registered.push(record),localCompleted:(id:string)=>finished.push(id),completionFailed:(error:any)=>errors.push(error)};
  io.rewriteLocalBinding=async(id:string,change:(value:ResponseRequest)=>ResponseRequest)=>{
    const before=records[id]?.request;
    if(before)records=updateResponseBindingData(records,change(before),'test');
    return records[id]?.request;
  };
  io.loadStops=()=>stops;
  const notes={read:async(_path?:string):Promise<string|undefined>=>document,missing:async(_path:string)=>false,compareAndSet:async(_path:string,before:string,after:string,guard?:()=>boolean,checkBinding?:()=>Promise<boolean>)=>{if(checkBinding&&!await checkBinding()||hold||document!==before||guard?.()===false)return false;document=after;writes++;return true;}};
  const manager=new LocalResponseManager('vault',io,notes,()=>now,(record,_access,receive)=>{callbacks.set(record.request.id,receive);return {pendingSend:()=>{},restore:()=>{},steeringProse:()=>[],tick:()=>{},update:()=>{},delivery:()=>{},reconnect:()=>{},suspend:()=>{},dispose:()=>{}} as any;});
  return {binding,manager,io,notes,records:()=>records,receiveRecords:(value:ResponseBindingData)=>records=value,callbacks,registered,errors,finished,read:()=>document,write:(text:string)=>document=text,open:(value:boolean)=>open=value,hold:(value:boolean)=>{hold=value;if(!value)manager.changed(binding.notePath);},advance:()=>now+=1100,writes:()=>writes,emit:(body='Final answer',verified=true,messageId=binding.messageId)=>callbacks.get(binding.id)!({request:binding,messageId,sequence:5,body,turnId:'exact-turn',phase:'complete',completionVerified:verified})};
}
const adopted=(h:ReturnType<typeof fixture>,id:string):ResponseRequest|undefined=>(h.manager as any).jobs.get(id)?.request;
const drain=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
const runningAccess=(binding:ResponseRequest,sent:unknown[])=>async()=>({origin:'https://synthetic.invalid',api:async(_path:string,payload:unknown)=>{if(payload){sent.push(payload);return {};}return {thread:{id:binding.threadId,projectId:binding.projectId,messages:[],activities:[],latestTurn:{turnId:'exact-turn',state:'running',requestedAt:binding.createdAt},session:{status:'running',activeTurnId:'exact-turn'}}};}});
const recover=async(h:ReturnType<typeof fixture>)=>{h.manager.resume();await (h.manager as any).recoveryWork;await drain();};

test('failure before response registration removes only its prepared anchor',async()=>{
  const h=fixture();
  assert.equal(h.manager.record(h.binding.id),undefined);
  h.write(h.read()+'\nUser edit');
  await h.manager.cancel(h.binding);
  assert.doesNotMatch(h.read(),new RegExp(h.binding.id));
  assert.match(h.read(),/After\nUser edit/);
  assert.deepEqual(h.manager.health().pending,[]);
  h.manager.dispose();
});

test('failed-send cleanup preserves the anchor if a newer peer message wins before the note write',async()=>{
  const h=fixture();
  await h.manager.register(h.binding);
  const peer={...h.binding,localMessageId:randomUUID()};
  let latest=h.binding;
  h.io.latestLocalBinding=async()=>latest;
  const compareAndSet=h.notes.compareAndSet;
  h.notes.compareAndSet=(...args)=>{latest=peer;return compareAndSet(...args);};
  h.io.retainLocalCompletion=()=>assert.fail('The peer reply must not receive a removal receipt');
  const before=h.read();
  assert.equal(await h.manager.cancel(h.binding),false);
  assert.equal(h.read(),before);
  assert.equal(h.writes(),0);
  assert.deepEqual(h.finished,[]);
  assert.equal(h.manager.responses()[0].active,true);
  h.receiveRecords(updateResponseBindingData(h.records(),peer,'peer'));
  await recover(h);
  assert.equal(adopted(h,h.binding.id)?.localMessageId,peer.localMessageId);
  assert.equal(h.manager.responses()[0].active,true);
  h.manager.dispose();
});

test('a confirmed missing note retires failed-send cleanup after an unavailable read leaves it pending',async()=>{
  const h=fixture(),receipts:Array<{messageId:string;saved:boolean}>=[];
  h.notes.read=async()=>undefined;
  h.io.retainLocalCompletion=async(binding:ResponseRequest,saved:boolean)=>{receipts.push({messageId:binding.messageId,saved});};
  await assert.rejects(h.manager.cancel(h.binding),/temporarily unavailable/);
  assert.deepEqual(h.finished,[]);
  assert.deepEqual(receipts,[]);
  h.notes.missing=async()=>true;
  h.notes.read=async()=>assert.fail('A stale pane is not read after the file is confirmed absent');
  assert.equal(await h.manager.cancel(h.binding),true);
  assert.deepEqual(h.finished,[h.binding.id]);
  assert.deepEqual(receipts,[{messageId:h.binding.messageId,saved:false}]);
  assert.equal(h.writes(),0);
  assert.deepEqual(h.manager.health().pending,[]);
  h.manager.dispose();
});

test('failed follow-up restores the previous response only if it still owns the binding',async()=>{
  const h=fixture(),failed=randomUUID(),newer=randomUUID();
  await h.manager.register(h.binding);
  await h.manager.follow(h.binding.id,failed);
  await h.manager.discardFollow(h.binding.id,failed,h.binding.messageId);
  assert.equal(adopted(h,h.binding.id)?.localMessageId,h.binding.messageId);
  await h.manager.follow(h.binding.id,newer);
  await h.manager.discardFollow(h.binding.id,failed,h.binding.messageId);
  assert.equal(adopted(h,h.binding.id)?.localMessageId,newer);
  assert.equal(h.writes(),0);
  h.manager.dispose();
});

test('failed follow-up cleanup preserves a newer saved peer binding than the loaded reply',async()=>{
  const h=fixture(),failed=randomUUID(),newer=randomUUID();
  await h.manager.register(h.binding);
  await h.manager.follow(h.binding.id,failed);
  h.receiveRecords(updateResponseBindingData(h.records(),{...h.binding,localMessageId:newer},'peer'));
  await h.manager.discardFollow(h.binding.id,failed,h.binding.messageId);
  assert.equal(h.records()[h.binding.id].request.localMessageId,newer);
  assert.equal(adopted(h,h.binding.id)?.localMessageId,newer);
  h.manager.dispose();
});

test('startup can discard failed input from a saved binding without loading its note',async()=>{
  const binding=request(),failed=randomUUID(),kept=randomUUID();
  const stored={...binding,localMessageId:failed,localSteering:[{messageId:failed,text:'Failed',before:[]},{messageId:kept,text:'Accepted',before:[],confirmed:true}]};
  const h=fixture(binding,undefined,updateResponseBindingData({},stored,'test'));
  h.open(false);
  h.io.readNote=()=>assert.fail('Cleanup should not open or read the note');
  await h.manager.discardSteering(binding.id,failed);
  await h.manager.discardFollow(binding.id,failed,binding.messageId);
  const [clean]=responseBindingRequests(h.records());
  assert.equal(clean.localMessageId,binding.messageId);
  assert.deepEqual(clean.localSteering?.map(input=>input.messageId),[kept]);
  assert.equal(h.manager.record(binding.id),undefined);
  assert.equal(h.writes(),0);
  h.manager.dispose();
});

test('reload restores Working and its watch before the saved note is opened',async()=>{
  const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));h.open(false);
  let ticks=0;await recover(h);
  const runtime=(h.manager as any).jobs.get(binding.id);runtime.preview.tick=()=>ticks++;
  assert.equal(h.registered.length,1);assert.equal(h.manager.responses()[0].active,true);assert.equal(h.writes(),0);
  h.manager.tick();assert.equal(ticks,1,'The recovered closed reply retains its background watch');
  h.emit('Final answer');await drain();assert.equal(h.manager.responses()[0].active,false);assert.equal(h.manager.responses()[0].complete,true);assert.equal(h.writes(),1,'A peer can finish the closed destination while the sender is suspended');
  h.open(true);h.manager.resume();await drain();assert.equal(h.writes(),1);h.manager.dispose();
});

test('a verified note write remains saved when device receipt storage fails',async()=>{
  const h=fixture();h.io.retainLocalCompletion=async()=>{throw Error('Device storage unavailable');};
  await h.manager.register(h.binding);h.emit();await drain();
  assert.deepEqual(await h.manager.waitForSave(h.binding.id),{saved:true});assert.equal(h.writes(),1);
  for(let n=0;n<10;n++)h.manager.tick();await drain();assert.equal(h.writes(),1);h.manager.dispose();
});
test('settled responses release transcript bodies and retain only exact completion metadata',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.emit('Large completed transcript');await drain();
  assert.match(h.read(),/Large completed transcript/);assert.equal(h.manager.record(h.binding.id)?.state?.body,undefined);
  assert.equal((h.manager as any).jobs.get(h.binding.id).update.body,'');h.manager.dispose();
});
test('an absent anchor pauses recovery without recording a permanent removal or replacing user text',async()=>{
  const h=fixture(),receipts:boolean[]=[];h.io.retainLocalCompletion=async(_request:ResponseRequest,saved:boolean)=>{receipts.push(saved);};
  await h.manager.register(h.binding);h.write('User deleted the response.');h.manager.changed(h.binding.notePath);await drain();
  assert.deepEqual(receipts,[]);assert.equal(h.writes(),0);assert.equal(h.read(),'User deleted the response.');assert.equal(h.manager.status(h.binding.id)?.pendingSaveReason,'note-changed');assert.equal(h.manager.responses().length,0);h.manager.dispose();
});
test('a transient empty pane retains a verified final and saves when its exact anchor returns',async()=>{
  const h=fixture(),receipts:boolean[]=[];h.io.retainLocalCompletion=async(_request:ResponseRequest,saved:boolean)=>{receipts.push(saved);};
  await h.manager.register(h.binding);h.hold(true);h.emit('Retained mobile final');await drain();
  const opened=h.io.openedNotes,original=h.read();h.io.openedNotes=()=>[{path:h.binding.notePath,document:''}];h.manager.resume();await drain();
  assert.equal(h.read(),original);assert.deepEqual(receipts,[]);assert.equal(h.finished.length,0);assert.equal(h.manager.status(h.binding.id)?.pendingSaveReason,'note-changed');
  h.io.openedNotes=opened;h.hold(false);h.manager.resume();await drain();
  assert.equal(h.writes(),1);assert.match(h.read(),/Retained mobile final/);assert.deepEqual(receipts,[true]);h.manager.dispose();
});
test('an intact saved anchor recovers a legacy unsaved retirement without duplicating the prompt',async()=>{
  const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'test'));
  h.io.loadLocalCompletion=async()=>({saved:false});
  h.manager.resume();await drain();assert.equal(h.finished.length,0);assert.equal(h.manager.status(binding.id)?.pendingSaveReason,'verification');
  h.emit('Recovered original run');await drain();assert.equal(h.writes(),1);assert.match(h.read(),/Recovered original run/);h.manager.dispose();
});
test('explicit removal receipts still fence returning stale anchors',async()=>{
  const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'test'));
  h.io.loadLocalCompletion=async()=>({saved:false,removed:true});h.manager.resume();await drain();
  h.emit('Must not return');await drain();assert.equal(h.writes(),0);assert.equal(h.manager.status(binding.id)?.finalWriterPending,false);assert.doesNotMatch(h.read(),/Must not return/);h.manager.dispose();
});
test('an explicit reconnect restarts one shared source for all of its readers',async()=>{
  const first=request(),second={...request(),threadId:first.threadId,projectId:first.projectId},h=fixture(first,responseAnchor(first.id)+'\n'+responseAnchor(second.id));
  let starts=0,stops=0;
  const pool=new SharedThreadStreams(()=>{starts++;return {stop:()=>{stops++;}};});
  h.io.access=async()=>({origin:'https://synthetic.invalid',api:async()=>({thread:{id:first.threadId,projectId:first.projectId,messages:[]},snapshotSequence:1})});
  const manager=new LocalResponseManager('vault',h.io,h.notes);(manager as any).sources=pool;
  await manager.register(first);await manager.register(second);await drain();assert.equal(starts,1);assert.equal(pool.status().readers,2);
  manager.reconnect();await drain();assert.equal(stops,1);assert.equal(starts,2);assert.equal(pool.status().readers,2);
  manager.dispose();h.manager.dispose();
});
test('reconnect waits for local retirement recovery before opening any source',async()=>{
  const h=fixture();let resolve!:(value:{saved:boolean})=>void,starts=0;
  h.io.loadLocalCompletion=()=>new Promise(done=>resolve=done);
  const manager=new LocalResponseManager('vault',h.io,h.notes);
  (manager as any).sources=new SharedThreadStreams(()=>{starts++;return {stop:()=>{}};});
  await manager.register(h.binding);manager.reconnect();await drain();assert.equal(starts,0);
  resolve({saved:true});await drain();assert.equal(starts,0);assert.equal(manager.status(h.binding.id)?.finalSaved,true);
  manager.dispose();h.manager.dispose();
});

test('note and sidebar readers share the supplied source without disposing each other',async()=>{
  const h=fixture();let starts=0,stops=0;
  const pool=new SharedThreadStreams(()=>{starts++;return {stop:()=>{stops++;}};});
  h.io.threadSources=pool;h.io.access=async()=>({origin:'https://synthetic.invalid',api:async()=>({thread:{id:h.binding.threadId,projectId:h.binding.projectId,messages:[]},snapshotSequence:1})});
  const key=JSON.stringify([h.binding.threadEnvironmentId,h.binding.projectId,h.binding.threadId]);
  const sidebar=pool.forSource(key,false,()=>3)(h.binding.threadId,()=>h.io.access(),{item(){},reconnecting(){}});
  const manager=new LocalResponseManager('vault',h.io,h.notes);
  await manager.register(h.binding);await drain();assert.equal(starts,1);assert.equal(pool.status().readers,2);
  manager.dispose();assert.equal(stops,0);assert.equal(pool.status().readers,1);
  sidebar.stop();assert.equal(stops,1);assert.equal(pool.status().readers,0);pool.dispose();h.manager.dispose();
});

test('an observed rename cannot move a new response created at the reused old path',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.manager.renamed(h.binding.notePath,'Moved.md');
  const next=request();h.write(responseAnchor(next.id));await h.manager.register(next);
  assert.equal(adopted(h,h.binding.id)?.notePath,'Moved.md');assert.equal(adopted(h,next.id)?.notePath,'Test.md');h.manager.dispose();
});
test('an explicit checked destination choice can return an attachment to its previous path',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.manager.renamed(h.binding.notePath,'Moved.md');
  await h.manager.register(h.binding,true);assert.equal(adopted(h,h.binding.id)?.notePath,'Test.md');h.manager.dispose();
});
test('an imported answer seed waits for local recovery and reaches the first preview tick',async()=>{
  const h=fixture(),events:string[]=[];
  let restore!:(value:undefined)=>void;
  h.io.loadLocalCompletion=()=>new Promise(resolve=>restore=resolve);
  const snapshot={thread:{id:h.binding.threadId,projectId:h.binding.projectId,messages:[],activities:[]},snapshotSequence:1};
  const manager=new LocalResponseManager('vault',h.io,h.notes,undefined,()=>({
    seedImport:(value:unknown)=>{assert.equal(value,snapshot);events.push('seed');},tick:()=>events.push('tick'),
    pendingSend:()=>{},update:()=>{},delivery:()=>{},reconnect:()=>{},suspend:()=>{},dispose:()=>{},
  }) as any);
  await manager.register(h.binding,false,snapshot);assert.deepEqual(events,['seed']);
  restore(undefined);await drain();assert.deepEqual(events,['seed','tick']);manager.dispose();h.manager.dispose();
});

test('unchanged different panes retain separate parse caches without invalidating save retries',async()=>{
  const h=fixture();await h.manager.register(h.binding);
  h.io.openedNotes=()=>[{path:h.binding.notePath,document:h.read()+'\nFirst pane.'},{path:h.binding.notePath,document:h.read()+'\nSecond pane.'}];
  h.manager.resume();const cached=[...(h.manager as any).documents.get(h.binding.notePath)],revision=(h.manager as any).noteVersions.get(h.binding.notePath);
  for(let n=0;n<10;n++)h.manager.tick();
  assert.equal((h.manager as any).documents.get(h.binding.notePath)[0],cached[0]);assert.equal((h.manager as any).documents.get(h.binding.notePath)[1],cached[1]);assert.equal((h.manager as any).noteVersions.get(h.binding.notePath),revision);h.manager.dispose();
});

test('closed recovery reads a shared note once and skips historical, missing and stopped anchors',async()=>{
  const active=request(),second={...request(),notePath:active.notePath},historical={...request(),notePath:active.notePath},missing={...request(),notePath:'Missing.md'},stopped={...request(),notePath:'Stopped.md'};
  let records:ResponseBindingData={};for(const binding of [active,second,historical,missing,stopped])records=updateResponseBindingData(records,binding,'A');
  const document=responseAnchor(active.id)+'\n'+responseAnchor(second.id),h=fixture(active,document,records);h.open(false);
  // Stops recorded after construction are also honored before an in-flight read attaches.
  h.manager.stopLocally(stopped.id);
  const reads:string[]=[];h.io.readNote=async(path:string)=>{reads.push(path);return path===active.notePath?document:undefined;};
  await recover(h);assert.deepEqual(reads,[active.notePath,missing.notePath]);
  assert.deepEqual(h.manager.responses().map(response=>response.id).sort(),[active.id,second.id].sort());
  for(let n=0;n<30;n++)h.manager.tick();await recover(h);assert.equal(reads.length,2,'Frequent timer ticks must not rescan old records');
  assert.equal(h.writes(),0);h.manager.dispose();
});

test('persisted stops prevent startup recovery',async()=>{
  for(const stopped of [true,false]){
    const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'),stopped?[binding.id]:[]);h.open(false);
    await recover(h);assert.equal(h.registered.length,stopped?0:1);h.manager.dispose();
  }
});

test('closed recovery rejects duplicate, fenced and nonempty anchors without rewriting notes',async()=>{
  const binding=request(),anchor=responseAnchor(binding.id);
  for(const document of [anchor+'\n'+anchor,'```\n'+anchor+'\n```',anchor.replace('\n\n','\nEdited content\n')]){
    const h=fixture(binding,document,updateResponseBindingData({},binding,'A'));h.open(false);await recover(h);
    assert.equal(h.registered.length,0);assert.equal(h.writes(),0);assert.equal(h.read(),document);h.manager.dispose();
  }
});

test('closed note changes invalidate one cached path and an absent anchor pauses its watch',async()=>{
  const binding=request(),h=fixture(binding,'Before',updateResponseBindingData({},binding,'A'));h.open(false);
  let reads=0;h.io.readNote=async()=>{reads++;return h.read();};await recover(h);assert.equal(h.registered.length,0);
  h.write(responseAnchor(binding.id));h.manager.changed(binding.notePath);await recover(h);assert.equal(h.registered.length,1);assert.equal(reads,2);
  h.write('Final answer received through Sync');h.manager.changed(binding.notePath);await recover(h);
  assert.equal(reads,3);assert.equal(h.manager.responses().length,0);assert.deepEqual(h.finished,[]);assert.equal(h.read(),'Final answer received through Sync');h.manager.dispose();
});

test('closed bindings arriving after startup recover without reopening the note',async()=>{
  const binding=request(),h=fixture(binding);h.open(false);await recover(h);assert.equal(h.registered.length,0);
  h.receiveRecords(updateResponseBindingData({},binding,'A'));await recover(h);assert.equal(h.registered.length,1);h.manager.dispose();
});

test('closed recovery discards a read invalidated by a note change or plugin disposal',async()=>{
  for(const action of ['changed','deleted','dispose'] as const){
    const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));h.open(false);
    const before=h.read();let release!:(value:string)=>void,reads=0;
    h.io.readNote=async()=>{if(reads++===0)return new Promise<string>(resolve=>release=resolve);return 'Anchor removed';};
    h.manager.resume();const pending=(h.manager as any).recoveryWork;
    if(action==='changed')h.manager.changed(binding.notePath);else if(action==='deleted')h.manager.deleted(binding.notePath);else h.manager.dispose();
    release(before);await pending;await drain();assert.equal(h.registered.length,0);assert.equal(h.manager.responses().length,0);h.manager.dispose();
  }
});

test('closed recovery replaces an in-flight stale settings read and limits file reads to one at a time',async()=>{
  const binding=request(),other={...request(),notePath:'Other.md'},h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));h.open(false);
  let release!:(value:string)=>void,reading=0,peak=0,reads=0;
  h.io.readNote=async(path:string)=>{reading++;peak=Math.max(peak,reading);try{if(reads++===0)return await new Promise<string>(resolve=>release=resolve);return path===binding.notePath?h.read():responseAnchor(other.id);}finally{reading--;}};
  h.manager.resume();const next={...binding,localMessageId:randomUUID()};
  h.receiveRecords(updateResponseBindingData(updateResponseBindingData({},next,'B'),other,'B'));h.manager.resume();release(h.read());await recover(h);
  assert.equal(peak,1);assert.equal(adopted(h,binding.id)?.localMessageId,next.localMessageId);assert.equal(h.registered.length,2);h.manager.dispose();
});

test('closed read failures back off and saved note checks never run again on unchanged timer ticks',async()=>{
  const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));h.open(false);let reads=0;
  h.io.readNote=async()=>{reads++;throw Error('Transient vault read failure');};await recover(h);
  for(let n=0;n<20;n++)h.manager.tick();await recover(h);assert.equal(reads,1);
  for(let n=0;n<5;n++)h.advance();h.io.readNote=async()=>{reads++;return h.read();};await recover(h);
  assert.equal(reads,2);assert.equal(h.registered.length,1);h.manager.dispose();
});

test('a refresh between final note replacement and save completion waits for the in-flight commit',async()=>{
 const h=fixture();await h.manager.register(h.binding);await drain();
 let release!:()=>void,entered=false;const pending=new Promise<void>(resolve=>release=resolve),save=h.notes.compareAndSet;
 h.notes.compareAndSet=async(...args)=>{const result=await save(...args);entered=true;h.manager.tick();await pending;return result;};
 h.emit();await drain();assert.equal(entered,true);assert.equal(h.writes(),1);assert.equal(h.manager.status(h.binding.id)?.finalSaved,false);
 const result=h.manager.waitForSave(h.binding.id);release();assert.deepEqual(await result,{saved:true});assert.equal(h.writes(),1);h.manager.dispose();
});

test('staged edits persist their Smart Send exclusions before final write and keep later user additions',async()=>{
  const h=fixture(),data=loadSmartSend(undefined),events:string[]=[];
  await h.manager.register(h.binding);
  h.io.localFinalDraft=async(document:string)=>document.replace('Before','Agent first.\nAgent last.');
  h.io.rememberNoteEdits=async(request:ResponseRequest,before:string,after:string)=>{events.push('edit');await rememberNoteEdits(data,request.notePath,request.id,before,after);};
  h.io.rememberResponse=async(request:ResponseRequest,body:string,before:string,after:string,offset:number)=>{events.push('reply');await rememberResponse(data,request.notePath,request.id,body,before,after,offset);};
  const write=h.notes.compareAndSet;h.notes.compareAndSet=async(...args)=>{events.push('write');return write(...args);};
  h.emit();await drain();
  assert.deepEqual(events,['edit','reply','write']);assert.equal(h.writes(),1);
  const document=h.read().replace('Agent first.','Agent first.\nUser insertion.')+'\nUser ending.';
  const sent=(await prepareSmartSend(loadSmartSend(JSON.parse(JSON.stringify(data))),h.binding.notePath,'another-thread',document)).text;
  assert.match(sent,/User insertion\./);assert.match(sent,/User ending\./);assert.match(sent,/After/);assert.doesNotMatch(sent,/Agent|Final answer/);
  h.manager.dispose();
});
test('failed staged edit provenance persistence prevents the final write',async()=>{
  const h=fixture();await h.manager.register(h.binding);
  h.io.localFinalDraft=async(document:string)=>document.replace('Before','Agent edit');
  h.io.rememberNoteEdits=async()=>{throw Error('Provenance storage unavailable');};
  h.emit();await drain();assert.equal(h.writes(),0);assert.match(h.read(),/^Before/);assert.equal(h.errors.length,1);h.manager.dispose();
});

test('completion indicators retain the exact canonical run and time after the final save',async()=>{
  const h=fixture();await h.manager.register(h.binding);
  const turn={turnId:'exact-turn',state:'completed',completedAt:'2026-10-14T00:01:00Z'};
  h.callbacks.get(h.binding.id)!({request:h.binding,messageId:h.binding.messageId,sequence:5,body:'Final answer',turnId:turn.turnId,phase:'complete',completionVerified:true,checkpoint:{turns:{[turn.turnId]:turn}}});
  await drain();
  assert.equal(h.writes(),1);
  assert.deepEqual(h.manager.responses()[0].completion,{environmentId:'env',projectId:h.binding.projectId,threadId:h.binding.threadId,runId:turn.turnId,completedAt:turn.completedAt});
  h.manager.dispose();
});

test('fresh devices reconnect from a synced binding and save final text without a host grant',async()=>{
  const first=fixture();await first.manager.register(first.binding);
  const saved=first.read();assert.equal(localResponseBindings(saved,responseBindingRequests(first.records())).length,1);assert.doesNotMatch(saved,/t3-response-binding/);assert.equal(saved.includes('Final answer'),false);
  const second=fixture(first.binding,saved,first.records());second.manager.resume();assert.equal(second.registered.length,1);
  second.emit();await drain();assert.equal(second.read(),'Before\n\nFinal answer\n\nAfter');assert.equal(second.writes(),1);
  second.emit();second.manager.tick();await drain();assert.equal(second.writes(),1);assert.deepEqual(second.errors,[]);
  first.manager.dispose();second.manager.dispose();
});
test('two independent devices produce exactly identical final notes',async()=>{
  const a=fixture();await a.manager.register(a.binding);const b=fixture(a.binding,a.read(),a.records());b.manager.resume();
  a.emit();b.emit();await drain();assert.equal(a.read(),b.read());assert.equal(a.writes(),1);assert.equal(b.writes(),1);
  assert.equal(localResponseBindings(a.read()).length,0);a.manager.dispose();b.manager.dispose();
});
test('an actual note update at the write boundary prevents an obsolete final save',async()=>{
  const h=fixture();await h.manager.register(h.binding);const compare=h.notes.compareAndSet;
  h.notes.compareAndSet=async(...args)=>{h.write(h.read().replace('Before','Incoming ordinary edit'));return compare(...args);};
  h.emit();await drain();assert.equal(h.writes(),0);assert.equal(h.manager.status(h.binding.id)?.pendingSaveReason,'note-changed');
  h.notes.compareAndSet=compare;h.manager.tick();await drain();
  assert.equal(h.writes(),1);assert.match(h.read(),/^Incoming ordinary edit/);h.manager.dispose();
});
test('renaming a destination while a final write waits invalidates its old path guard',async()=>{
  const h=fixture();await h.manager.register(h.binding);const compare=h.notes.compareAndSet;
  h.notes.compareAndSet=async(...args)=>{h.manager.renamed(h.binding.notePath,'Renamed.md');return compare(...args);};
  h.emit();await drain();assert.equal(h.writes(),0);h.manager.dispose();
});
test('unverified output and another message cannot replace this response',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.emit('Preview',false);await drain();assert.equal(h.writes(),0);
  h.emit('Other turn',true,randomUUID());await drain();assert.equal(h.writes(),0);h.manager.dispose();
});
test('ordinary closed notes finish through checked file IO without reopening',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.open(false);h.emit();await drain();assert.equal(h.writes(),1);assert.match(h.read(),/Final answer/);
  h.open(true);h.manager.tick();await drain();assert.equal(h.writes(),1);h.manager.dispose();
});
test('import completion reports missing verification and waits for a checked write without a deadline',async()=>{
  const h=fixture();await h.manager.register(h.binding);
  let unverified:unknown;void h.manager.waitForSave(h.binding.id).then(result=>{unverified=result;});
  await drain();assert.deepEqual(unverified,{saved:false,reason:'verification'});assert.equal(h.writes(),0);
  const compare=h.notes.compareAndSet;let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  h.notes.compareAndSet=async(...args)=>{await gate;return compare(...args);};
  h.emit();await drain();let completed=false;const wait=h.manager.waitForSave(h.binding.id).then(result=>{completed=true;return result;});
  await drain();assert.equal(completed,false);assert.equal(h.writes(),0);release();
  assert.deepEqual(await wait,{saved:true});assert.equal(h.writes(),1);h.manager.dispose();
});
test('a refused final write reports a pending note change and a deleted response is not certified as saved',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.notes.compareAndSet=async()=>false;
  h.emit();await drain();assert.deepEqual(await h.manager.waitForSave(h.binding.id),{saved:false,reason:'note-changed'});assert.equal(h.writes(),0);h.manager.dispose();
  const removed=fixture();await removed.manager.register(removed.binding);removed.write('The response was removed.');removed.emit();await drain();
  assert.deepEqual(await removed.manager.waitForSave(removed.binding.id),{saved:false,reason:'note-changed'});assert.equal(removed.writes(),0);removed.manager.dispose();
});
test('a closed response keeps its completion watch and projects only verified success for the explorer',async()=>{
  const h=fixture();await h.manager.register(h.binding);await drain();
  let ticks=0,suspends=0;
  const runtime=(h.manager as any).jobs.get(h.binding.id);runtime.preview.tick=()=>ticks++;runtime.preview.suspend=()=>suspends++;
  h.open(false);h.manager.tick();assert.equal(ticks,1);assert.equal(suspends,0);
  h.emit('Not verified',false);assert.equal(h.manager.responses()[0].complete,false);
  h.emit('Final answer');await drain();
  assert.equal(h.writes(),1);assert.equal(h.manager.responses()[0].complete,true);assert.equal(h.manager.responses()[0].active,false);
  const identity=h.manager.responses()[0].completionId;
  const released=suspends;h.manager.tick();assert.ok(suspends>=released,'Verified runs keep their background watch suspended');
  h.open(true);h.manager.tick();await drain();
  assert.equal(h.writes(),1);assert.equal(h.manager.responses()[0].complete,true);assert.equal(h.manager.responses()[0].completionId,identity);
  h.manager.dispose();
});
test('a removed attachment cannot keep an unverified terminal preview active in the explorer',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.emit('Final preview',false);
  assert.equal(h.manager.responses()[0].active,true);
  h.write('Final text received from another device');h.manager.resume();await drain();
  assert.equal(h.manager.responses().length,0,'Only a verified successful completion survives attachment retirement');
  h.manager.dispose();
});
test('explicit Stop saves its frozen local text after a refused local completion',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.hold(true);h.emit('Canonical final');await drain();
  const compare=h.notes.compareAndSet;h.notes.compareAndSet=async(_path,before,after,guard)=>{h.hold(false);return compare(_path,before,after,guard);};const receipt=await h.manager.stop(h.binding.id,'Frozen visible text');assert.equal(receipt.finalSaved,true);assert.equal(receipt.hostRecorded,true);assert.match(h.read(),/Frozen visible text/);assert.equal(h.writes(),1);h.manager.dispose();
});
test('a stale response block cannot restart a settled response or overwrite later Undo',async()=>{
  const h=fixture();await h.manager.register(h.binding);const original=h.read();h.emit();await drain();
  h.write(original);h.manager.resume();h.emit();await drain();assert.equal(h.read(),original);assert.equal(h.writes(),1);h.manager.dispose();
});
test('verified final recovery survives reload without another T3 read and rejects another binding',async()=>{
  const first=fixture();await first.manager.register(first.binding);first.hold(true);
  let saved:any;first.io.retainLocalFinal=async(update:DirectInlineUpdate)=>{saved=retainedLocalFinal(update);};first.emit('Retained canonical final');await drain();
  const next=fixture(first.binding,first.read(),first.records());next.io.loadLocalFinal=async(request:ResponseRequest)=>restoredLocalFinal(saved,request);next.manager.resume();await drain();assert.match(next.read(),/Retained canonical final/);assert.equal(next.writes(),1);
  assert.equal(restoredLocalFinal(saved,{...first.binding,messageId:randomUUID()}),undefined);
  assert.equal(restoredLocalFinal({...saved,bodyHash:'0'.repeat(64)},first.binding),undefined);first.manager.dispose();next.manager.dispose();
});
test('final saves preserve current ordinary edits',async()=>{
  const h=fixture();await h.manager.register(h.binding);h.write(h.read().replace('Before','Edited before'));h.emit();await drain();assert.match(h.read(),/^Edited before/);assert.equal(h.writes(),1);
  h.manager.dispose();
});
test('a copied, malformed, foreign-vault, or fenced binding cannot start a response',()=>{
  const binding=request(),document=withLocalResponseBinding(responseAnchor(binding.id),binding);
  assert.equal(localResponseBindings('```\n'+document+'\n```').length,0);
  assert.equal(localResponseBindings(document+'\n'+responseAnchor(binding.id)).length,0);
  assert.equal(localResponseBindings(document.replace(binding.id,randomUUID())).length,0);
  const h=fixture({...binding,vaultId:'other'},document.replace(encodeURIComponent('"vaultId":"vault"'),encodeURIComponent('"vaultId":"other"')));h.manager.resume();assert.equal(h.registered.length,0);h.manager.dispose();
});
test('a synced local final answer is adopted without host evidence and keeps an unrelated editor edit',()=>{
  const binding=request(),document=`Before\n\n${responseAnchor(binding.id)}\n\nAfter`;
  let displayed=document;const view:any={getViewData:()=>displayed,setViewData:(text:string)=>displayed=text,getMode:()=> 'preview',requestSave:()=>{},save:async()=>{}};
  const adapter=new NativeResponseView(view,document,()=>{},async()=>document);adapter.registerLocalBindings([binding.id]);adapter.setResponses([{id:binding.id,body:'Live preview'}]);
  displayed=displayed.replace('Before','Local edit');const range=localResponseRange(document,binding.id,[binding])!;
  const incoming=document.slice(0,range.from)+'Final answer'+document.slice(range.to);view.setViewData(incoming,false);
  assert.equal(adapter.conflictRecord(),undefined);assert.equal(adapter.saved(),'Local edit\n\nFinal answer\n\nAfter');assert.match(displayed,/Final answer/);adapter.dispose();
});

test('notes and settings can arrive in either order without remote registration',async()=>{
  const binding=request(),records=updateResponseBindingData({},binding,'A'),document=`Before\n\n${responseAnchor(binding.id)}\n\nAfter`;
  const lateSettings=fixture(binding,document);lateSettings.manager.resume();assert.equal(lateSettings.registered.length,0);
  lateSettings.receiveRecords(records);lateSettings.manager.resume();assert.equal(lateSettings.registered.length,1);lateSettings.emit();await drain();assert.match(lateSettings.read(),/Final answer/);
  const lateNote=fixture(binding,'Before\n\nAfter',records);lateNote.manager.resume();assert.equal(lateNote.registered.length,0);
  lateNote.write(document);lateNote.manager.resume();assert.equal(lateNote.registered.length,1);lateNote.emit();await drain();assert.match(lateNote.read(),/Final answer/);
  lateSettings.manager.dispose();lateNote.manager.dispose();
});
test('legacy tags migrate only after settings are stored and retain all ordinary text',async()=>{
  const binding=request(),document=withLocalResponseBinding(`Before\n\n${responseAnchor(binding.id)}\n\nAfter`,binding),h=fixture(binding,document);
  const save=h.io.saveLocalBinding;let release!:()=>void;h.io.saveLocalBinding=async(request:ResponseRequest)=>{await new Promise<void>(resolve=>release=resolve);await save(request);};
  h.manager.resume();assert.equal(h.read(),document);assert.equal(h.registered.length,0);await drain();release();await drain();
  assert.doesNotMatch(h.read(),/t3-response-binding/);assert.equal(h.read(),`Before\n\n${responseAnchor(binding.id)}\n\nAfter`);assert.ok(h.records()[binding.id]);h.manager.dispose();
  const failed=fixture(binding,document);failed.io.saveLocalBinding=async()=>{throw Error('Storage failed');};failed.manager.resume();await drain();assert.equal(failed.read(),document);failed.manager.dispose();
});
test('following and steering update settings without modifying the note or publishing received prose',async()=>{
  const h=fixture();await h.manager.register(h.binding);const document=h.read(),messageId=randomUUID();
  await h.manager.follow(h.binding.id,messageId);await h.manager.steer(h.binding.id,{messageId:randomUUID(),text:'Follow this input'});
  assert.equal(h.read(),document);assert.equal(h.records()[h.binding.id].request.localMessageId,messageId);assert.equal(h.records()[h.binding.id].request.localSteering![0].text,'Follow this input');h.manager.dispose();
});
test('a metadata change during final-write preparation cancels the old answer',async()=>{
  const h=fixture();await h.manager.register(h.binding);const compare=h.notes.compareAndSet;
  h.notes.compareAndSet=async(path,before,after,guard)=>{
    h.receiveRecords(updateResponseBindingData(h.records(),{...h.binding,localMessageId:randomUUID()},'newer'));
    return guard?.()===false?false:compare(path,before,after);
  };
  h.emit();await drain();assert.equal(h.writes(),0);assert.match(h.read(),/data-t3-response=/);h.manager.dispose();
});

test('checked immutable proposals merge compatible ordinary edits on another device',async()=>{
  const binding=request(),document=`Before\n\n${responseAnchor(binding.id)}\n\nAfter`,proposed=document.replace('After','Agent edit after'),stored=new Map<string,string>();
  const localStage={editId:randomUUID(),originalHash:contentHash(document),stagedHash:contentHash(proposed),transport:{environmentId:'env',workspaceRoot:'/scratch',base:'.t3-obsidian/clients/vault/'+randomUUID()}};
  stored.set(editPath(localStage,'original'),document);stored.set(editPath(localStage,'proposed'),proposed);
  const files={read:async(path:string)=>stored.get(path),write:async()=>{},list:async()=>[]},submitted={...binding,localStage};
  const merged=await checkedStageDraft(document.replace('Before','Local edit before'),submitted,files);
  assert.match(merged,/Local edit before/);assert.match(merged,/Agent edit after/);assert.ok(localResponseRange(merged,binding.id,[submitted]));
  stored.set(editPath(localStage,'proposed'),'Changed payload');await assert.rejects(checkedStageDraft(document,submitted,files),/changed/);
});

test('completion and Stop save checked proposals with the reply before marking the edit saved',async()=>{
  for(const stop of [false,true]){
    const binding=request(),document=`Before\n\n${responseAnchor(binding.id)}\n\nAfter`,proposed=document.replace('After','Agent edit after'),localStage={editId:randomUUID(),originalHash:contentHash(document),stagedHash:contentHash(proposed),transport:{environmentId:'env',workspaceRoot:'/scratch',base:'.t3-obsidian/clients/vault/'+randomUUID()}};
    const h=fixture({...binding,localStage},document),saved:any[]=[],files={read:async(path:string)=>path===editPath(localStage,'original')?document:path===editPath(localStage,'proposed')?proposed:undefined,write:async()=>{},list:async()=>[]};
h.io.localFinalDraft=(text:string,request:ResponseRequest)=>checkedStageDraft(text,request,files);h.io.localEditSaved=async(_request:any,text:string)=>{assert.equal(text,h.read());saved.push(text);};
    await h.manager.register(h.binding);h.hold(true);h.emit('Final reply');await drain();assert.equal(saved.length,0);h.write(h.read().replace('Before','Typed before'));
    if(stop){h.hold(false);await h.manager.stop(binding.id,'Frozen reply');}else{h.hold(false);h.manager.tick();await drain();}
    assert.equal(saved.length,1);assert.match(h.read(),/Typed before/);assert.match(h.read(),/Agent edit after/);assert.ok(h.read().includes(stop?'Frozen reply':'Final reply'));assert.ok(!h.read().includes(responseAnchor(binding.id)));h.manager.dispose();
  }
});

test('a merge conflict still sends Stop and never records the proposal as saved',async()=>{
  const h=fixture(),commands:any[]=[],saved:any[]=[];h.io.localFinalDraft=async()=>{throw Error('Checked proposal overlap');};h.io.localEditSaved=async()=>saved.push(true);
  h.io.access=runningAccess(h.binding,commands);
  await h.manager.register(h.binding);h.emit('Live reply',false);await drain();const before=h.read();await assert.rejects(h.manager.stop(h.binding.id,'Frozen reply'),/overlap/);assert.equal(commands.length,1);assert.equal(commands[0].type,'thread.turn.interrupt');assert.equal(h.read(),before);assert.equal(saved.length,0);assert.equal(h.manager.status(h.binding.id)?.finalSaved,false);h.manager.dispose();
});
test('reviewed frozen-save retry preserves user text and does not repeat the remote interrupt',async()=>{
 const h=fixture(),commands:any[]=[];let conflict=true;
 h.io.localFinalDraft=async(text:string)=>{if(conflict)throw Error('proposal overlap');return text;};
 h.io.access=runningAccess(h.binding,commands);
 await h.manager.register(h.binding);h.emit('Live reply',false);await drain();await assert.rejects(h.manager.stop(h.binding.id,'Frozen reply'),/overlap/);
 h.write(h.read().replace('Before','User retained'));const reviewed=contentHash(h.read());
 await assert.rejects(h.manager.retrySave(h.binding,'a'.repeat(64)),/reviewed note changed/);assert.equal(commands.length,1);
 conflict=false;const result=await h.manager.retrySave(h.binding,reviewed);assert.equal(result.saved,true);assert.match(h.read(),/User retained/);assert.match(h.read(),/Frozen reply/);assert.equal(commands.length,1);h.manager.dispose();
});
test('a frozen reply can retry after reload from its exact retained body without opening a remote stream',async()=>{
 const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'test'));let opens=0;h.io.access=async()=>{opens++;throw Error('No remote operation is permitted');};
 const result=await h.manager.retrySave(h.binding,contentHash(h.read()),'Retained frozen reply');assert.equal(result.saved,true);assert.equal(opens,0);assert.match(h.read(),/Retained frozen reply/);assert.ok(!h.read().includes(responseAnchor(h.binding.id)));h.manager.dispose();
});

test('a refused steering preparation removes only its pending input and keeps the original stream',async()=>{
 const h=fixture(),confirmed={messageId:randomUUID(),text:'Already accepted.',confirmed:true,before:[]};
 h.binding.localSteering=[confirmed];
 try{
  await h.manager.register(h.binding);const before=h.read(),pending={messageId:randomUUID(),text:'Pending addition.'};
  await h.manager.steer(h.binding.id,pending);
  await h.manager.steer(h.binding.id,pending);
  assert.equal(adopted(h,h.binding.id)!.localSteering!.length,2);
  assert.throws(()=>h.manager.steer(h.binding.id,{...pending,text:'Different input.'}),/already belongs/);
  await h.manager.discardSteering(h.binding.id,pending.messageId);
  assert.deepEqual(adopted(h,h.binding.id)!.localSteering!.map(input=>input.messageId),[confirmed.messageId]);
  assert.equal(h.read(),before);assert.equal(h.manager.responses().length,1);
  await h.manager.discardSteering(h.binding.id,confirmed.messageId);
  assert.equal(adopted(h,h.binding.id)!.localSteering!.length,1);
  h.emit('Original response still completes.');await drain();assert.match(h.read(),/Original response still completes/);
 }finally{h.manager.dispose();}
});

test('a verified final with a pending question retains one attachment, recovery copy and background watch',async()=>{
  const h=fixture();let retained:DirectInlineUpdate|undefined;h.io.retainLocalFinal=async(update:DirectInlineUpdate)=>{retained=update;};await h.manager.register(h.binding);
  const pending:DirectInlineUpdate={request:h.binding,messageId:h.binding.messageId,sequence:5,body:'Final text and question',turnId:'source',phase:'complete',completionVerified:true,questionsPending:true,resume:{turnIds:['source'],prose:[],questionFollows:[{requestId:'q',turnId:'source',responseMode:'message',questions:[]}]}};
  h.callbacks.get(h.binding.id)!(pending);await drain();
  assert.equal(h.writes(),0);assert.equal(retained?.questionsPending,true);assert.equal(h.manager.responses()[0].input,true);assert.equal(h.manager.responses()[0].complete,false);assert.equal(h.manager.responses()[0].active,false);
  assert.deepEqual(await h.manager.waitForSave(h.binding.id),{saved:false,reason:'answer'});
  let ticks=0;const runtime=(h.manager as any).jobs.get(h.binding.id);runtime.preview.tick=()=>ticks++;h.open(false);h.manager.tick();assert.equal(ticks,1);
  h.open(true);h.callbacks.get(h.binding.id)!({...pending,sequence:6,body:'Original final\nAnswer\nFollow-up final',turnId:'follow-up',questionsPending:false});await drain();
  assert.equal(h.writes(),1);assert.equal(h.finished.length,1);assert.match(h.read(),/Original final\nAnswer\nFollow-up final/);h.manager.dispose();
});

test('pending final recovery after reload never detaches the original response before the question resolves',async()=>{
  const first=fixture();await first.manager.register(first.binding);let cached:any;first.io.retainLocalFinal=async(update:DirectInlineUpdate)=>{cached=retainedLocalFinal(update);};
  first.callbacks.get(first.binding.id)!({request:first.binding,messageId:first.binding.messageId,sequence:5,body:'Visible final with pending question',turnId:'source',phase:'complete',completionVerified:true,questionsPending:true,resume:{turnIds:['source'],prose:[],questionFollows:[{requestId:'q',turnId:'source',responseMode:'message'}]}});await drain();first.manager.dispose();
  const next=fixture(first.binding,first.read(),first.records());next.io.loadLocalFinal=async(binding:ResponseRequest)=>restoredLocalFinal(cached,binding);next.manager.resume();await drain();
  assert.equal(next.writes(),0);assert.equal(next.manager.status(first.binding.id)?.pendingSaveReason,'answer');assert.equal(next.manager.record(first.binding.id)?.state?.questionFollows?.[0].requestId,'q');next.manager.dispose();
});

test('a question arriving at the atomic final-write boundary invalidates that final save',async()=>{
  const h=fixture();await h.manager.register(h.binding);const compare=h.notes.compareAndSet;let injected=false;
  h.notes.compareAndSet=async(...args)=>{if(!injected){injected=true;h.callbacks.get(h.binding.id)!({request:h.binding,messageId:h.binding.messageId,sequence:6,body:'Final with question',turnId:'exact-turn',phase:'complete',completionVerified:true,questionsPending:true});}return compare(...args);};
  h.emit();await drain();assert.equal(h.writes(),0);assert.equal(h.manager.status(h.binding.id)?.pendingSaveReason,'answer');h.manager.dispose();
});

test('an older cached final containing unresolved question controls is retained instead of finalized',()=>{
 const binding=request(),target={environmentId:'env',threadId:binding.threadId,requestId:'old-question'};
 const body='Saved final\n> [Answer](t3-question:'+encodeURIComponent(JSON.stringify(target))+')';
 const restored=restoredLocalFinal(retainedLocalFinal({request:binding,messageId:binding.messageId,sequence:1,body,turnId:'old-turn',phase:'complete',completionVerified:true}),binding);
 assert.equal(restored?.questionsPending,true);
});

test('live completion cannot write before the local question checkpoint has loaded',async()=>{
 const h=fixture();let release!:(value:DirectInlineUpdate|undefined)=>void;h.io.loadLocalFinal=()=>new Promise(resolve=>{release=resolve;});
 await h.manager.register(h.binding);h.emit();await drain();assert.equal(h.writes(),0);
 release(undefined);await drain();assert.equal(h.writes(),1);h.manager.dispose();
});

test('opening a copied anchor cannot move the recorded response or redirect its final write',async()=>{
 const h=fixture();await h.manager.register(h.binding);await drain();
 const original=h.read();h.io.openedNotes=()=>[{path:'Copy.md',document:original}];h.io.isOpen=(path:string)=>path==='Copy.md';
 h.manager.resume();await drain();assert.equal(adopted(h,h.binding.id)?.notePath,h.binding.notePath);
 h.emit();await drain();assert.equal(h.writes(),1);assert.match(h.read(),/Final answer/);assert.equal(adopted(h,h.binding.id)?.notePath,h.binding.notePath);h.manager.dispose();
});
test('a copied historical anchor stays inert when the original has already completed',async()=>{
 const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));
 const copy=h.read();h.write('Saved final reply');h.io.openedNotes=()=>[{path:'Copy.md',document:copy}];
 await recover(h);assert.equal(h.registered.length,0);assert.equal(h.writes(),0);h.manager.dispose();
});
test('two ready attachments to a note share one checked final write and keep ordinary typing',async()=>{
 const a=request(),b={...request(),notePath:a.notePath},document='User typing\n'+responseAnchor(a.id)+'\n'+responseAnchor(b.id);
 const h=fixture(a,document);await h.manager.register(a);await h.manager.register(b);await drain();
 h.emit('First final');h.callbacks.get(b.id)!({request:b,messageId:b.messageId,sequence:5,body:'Second final',turnId:'second-turn',phase:'complete',completionVerified:true});
 await drain();assert.equal(h.writes(),1);assert.match(h.read(),/^User typing/);assert.match(h.read(),/First final/);assert.match(h.read(),/Second final/);h.manager.dispose();
});
test('unchanged save refusals do not repeat until a relevant note change',async()=>{
 const h=fixture();await h.manager.register(h.binding);let attempts=0;h.notes.compareAndSet=async()=>{attempts++;return false;};
 h.emit();await drain();for(let n=0;n<20;n++){h.advance();h.manager.tick();}await drain();assert.equal(attempts,1);
 h.manager.changed(h.binding.notePath);await drain();assert.equal(attempts,2);h.manager.dispose();
});
test('a durable completion receipt prevents network recovery of a resurrected original anchor',async()=>{
 const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'A'));let ticks=0;
 h.io.loadLocalCompletion=async()=>({saved:true});h.io.access=async()=>{ticks++;throw Error('No network');};
 await recover(h);assert.equal(h.manager.status(binding.id)?.finalSaved,true);assert.equal(ticks,0);assert.equal(h.writes(),0);
 const count=h.registered.length;h.manager.resume();await drain();assert.equal(h.registered.length,count);h.manager.dispose();
});

test('a refused final followed by peer save and local Stop verifies the existing reply without rewriting it',async()=>{
 const h=fixture();await h.manager.register(h.binding);const compare=h.notes.compareAndSet;let receipt:any;
 h.notes.compareAndSet=async()=>false;h.emit('Retained local rendering');await drain();
 h.manager.stopLocally(h.binding.id);h.write('User prefix\nPeer saved reply\nLater user edits');
 h.io.savedResponse=async(_request:ResponseRequest,document:string)=>document===h.read()&&document.includes('Peer saved reply');
 h.io.retainLocalCompletion=async(_request:ResponseRequest,saved:boolean,update?:DirectInlineUpdate)=>{receipt={saved,update};};
 h.notes.compareAndSet=compare;h.manager.changed(h.binding.notePath);await drain();
 assert.equal(h.writes(),0);assert.equal(h.manager.status(h.binding.id)?.finalSaved,true);assert.equal(h.manager.status(h.binding.id)?.finalWriterPending,false);assert.deepEqual(h.manager.health().pending,[]);
 assert.deepEqual(receipt,{saved:true,update:undefined},'Do not replace the peer receipt with the refused local rendering');assert.equal(h.read(),'User prefix\nPeer saved reply\nLater user edits');h.manager.dispose();
});
test('a reviewed retry can confirm an exact peer save after its anchor was removed',async()=>{
 const h=fixture();await h.manager.register(h.binding);h.hold(true);h.emit('Frozen local rendering');await drain();
 h.notes.compareAndSet=async()=>false;await assert.rejects(h.manager.stop(h.binding.id,'Frozen local rendering'),/waiting for its local save/);
 h.write('User text\nVerified peer reply');h.io.savedResponse=async()=>true;
 assert.deepEqual(await h.manager.retrySave(h.binding,contentHash(h.read()),'Frozen local rendering'),{saved:true});assert.equal(h.writes(),0);assert.equal(h.read(),'User text\nVerified peer reply');assert.equal(h.manager.frozenBody(h.binding.id),'Frozen local rendering');h.manager.dispose();
});
test('missing anchors without output proof, and a note changed during proof, never retire the reply',async()=>{
 for(const change of [false,true]){
  const h=fixture();await h.manager.register(h.binding);h.hold(true);h.emit();await drain();h.manager.stopLocally(h.binding.id);h.write('User text');
  h.io.savedResponse=async()=>{if(change)h.write('New user text');return change;};
  await assert.rejects(h.manager.retrySave(h.binding,contentHash(h.read()),'Frozen reply'),change?/reviewed note changed/:/anchor is missing/);
  assert.equal(h.manager.status(h.binding.id)?.finalSaved,false);assert.equal(h.writes(),0);assert.equal(h.manager.health().pending.length,1);h.manager.dispose();
 }
});


test('peer completion metadata arriving after the note rechecks a stopped refusal without another file edit',async()=>{
 const h=fixture();let completed=false,proofChecks=0;
 h.io.knownCompleted=()=>completed;h.io.savedResponse=async()=>{proofChecks++;return completed;};
 await h.manager.register(h.binding);h.notes.compareAndSet=async()=>false;h.emit('Local rendering');await drain();h.manager.stopLocally(h.binding.id);
 h.write('Peer reply and compatible edits');h.manager.changed(h.binding.notePath);await drain();assert.equal(h.manager.status(h.binding.id)?.finalSaved,false);
 const checked=proofChecks;for(let n=0;n<10;n++)h.manager.tick();await drain();assert.equal(proofChecks,checked,'Unchanged refusals must not spin');
 completed=true;h.receiveRecords({...h.records()});h.manager.resume();await drain();
 assert.equal(h.manager.status(h.binding.id)?.finalSaved,true);assert.equal(h.writes(),0);assert.deepEqual(h.manager.health().pending,[]);h.manager.dispose();
});

test('checked peer-save recovery adopts a moved stopped binding only with unchanged response identity',async()=>{
 for(const changed of [false,true]){
  const h=fixture();await h.manager.register(h.binding);h.hold(true);h.emit('Frozen rendering');await drain();h.manager.stopLocally(h.binding.id);
  const moved={...h.binding,notePath:'Moved.md',...(changed?{messageId:randomUUID()}:{})};h.receiveRecords(updateResponseBindingData(h.records(),moved,'peer'));
  const document='Saved peer output and user edits';h.notes.read=async(path?:string)=>path===moved.notePath?document:undefined;h.io.savedResponse=async()=>true;
  if(changed)await assert.rejects(h.manager.retrySave(moved,contentHash(document)),/binding changed/);
  else{assert.deepEqual(await h.manager.retrySave(moved,contentHash(document)),{saved:true});assert.equal(adopted(h,h.binding.id)?.notePath,moved.notePath);}
  assert.equal(h.writes(),0);h.manager.dispose();
 }
});
test('a peer receipt updates a stopped destination before automatic output verification',async()=>{
 const h=fixture();await h.manager.register(h.binding);h.hold(true);h.emit();await drain();h.manager.stopLocally(h.binding.id);
 const moved={...h.binding,notePath:'Moved.md'};h.receiveRecords(updateResponseBindingData(h.records(),moved,'peer'));
 h.io.knownCompleted=()=>true;h.io.savedResponse=async(request:ResponseRequest)=>request.notePath===moved.notePath;h.notes.read=async(path?:string)=>path===moved.notePath?'Peer output':undefined;
 h.hold(false);h.manager.resume();await drain();assert.equal(h.manager.status(h.binding.id)?.finalSaved,true);assert.equal(adopted(h,h.binding.id)?.notePath,moved.notePath);assert.equal(h.writes(),0);h.manager.dispose();
});

test('a stopped unverified reply confirms a peer save without enabling any local write',async()=>{
 const h=fixture(),interrupts:unknown[]=[];let proof=false,checks=0;
 h.io.savedResponse=async()=>{checks++;return proof;};h.io.knownCompleted=()=>true;
 h.io.access=runningAccess(h.binding,interrupts);
 await h.manager.register(h.binding);h.emit('Still running',false);h.notes.compareAndSet=async()=>false;
 await assert.rejects(h.manager.stop(h.binding.id,'Frozen running reply'),/waiting for its local save/);assert.equal(interrupts.length,1);assert.equal(h.manager.status(h.binding.id)?.runTerminal,false);
 h.write('Peer saved reply with user edits');h.manager.changed(h.binding.notePath);await drain();assert.equal(h.manager.status(h.binding.id)?.finalSaved,false);assert.ok(checks>0,'Unverified stopped reply never checked peer output');
 const before=checks;for(let n=0;n<10;n++)h.manager.tick();await drain();assert.equal(checks,before,'Unchanged failed proof does not spin');
 proof=true;h.notes.compareAndSet=async()=>{throw Error('Read-only reconciliation attempted a write');};h.manager.savedResponsesChanged();await drain();
 assert.equal(h.manager.status(h.binding.id)?.finalSaved,true);assert.equal(h.manager.frozenBody(h.binding.id),'Frozen running reply');assert.deepEqual(h.manager.health().pending,[]);assert.equal(h.read(),'Peer saved reply with user edits');assert.equal(h.writes(),0);h.manager.dispose();
});

test('completion receipts use the exact rewritten or stopped body recorded for peer proof',async()=>{
 for(const stopped of [false,true]){
  const h=fixture(),data=loadSmartSend(undefined);let savedBody:string|undefined;
  h.io.localFinalBody=async()=> 'Rewritten saved reference';
  h.io.rememberResponse=(request:ResponseRequest,body:string,before:string,after:string,offset:number)=>rememberResponse(data,request.notePath,request.id,body,before,after,offset);
  h.io.retainLocalCompletion=async(request:ResponseRequest,saved:boolean,update:DirectInlineUpdate|undefined,actual:string|undefined)=>{savedBody=actual;if(saved&&update)h.receiveRecords(completeResponseBinding(h.records(),request,update.turnId!,contentHash(actual??update.body),'peer'));};
  await h.manager.register(h.binding);if(stopped)h.hold(true);h.emit('Original remote reference');await drain();if(stopped){h.hold(false);await h.manager.stop(h.binding.id,'Frozen saved reference');}
  const expected=stopped?'Frozen saved reference':'Rewritten saved reference';assert.equal(savedBody,expected);assert.equal(h.records()[h.binding.id].completion?.outputHash,contentHash(expected));assert.equal(await savedResponseProof(h.binding,h.read(),h.records(),data),true);h.manager.dispose();
 }
});

test('an immediate checked retry queued while the previous worker exits cannot be stranded',async()=>{
 const h=fixture();await h.manager.register(h.binding);await drain();const compare=h.notes.compareAndSet;let attempts=0;
 h.notes.compareAndSet=async(...args)=>{if(++attempts===1){h.write(h.read().replace('Before','Incoming ordinary edit'));return false;}return compare(...args);};
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  h.emit();
  // Deliver the native-change event on the microtask between draining the last
  // batch and releasing its worker, rather than after an arbitrary timer.
  const runtime=(h.manager as any).jobs.get(h.binding.id),waiters=(h.manager as any).finalWaiters,release=waiters.get(runtime);
  assert.equal(typeof release,'function');waiters.set(runtime,()=>{queueMicrotask(()=>{h.manager.changed(h.binding.notePath);release();});});
  const checked=async()=>{await h.manager.waitForSave(h.binding.id);await drain();return h.manager.waitForSave(h.binding.id);};
  const result=await Promise.race([checked(),new Promise<'stranded'>(resolve=>{timer=setTimeout(()=>resolve('stranded'),2000);})]);
  assert.notEqual(result,'stranded');assert.deepEqual(result,{saved:true},JSON.stringify({attempts,writes:h.writes(),status:h.manager.status(h.binding.id),runtime:{pending:runtime.pendingSave,detached:runtime.detached,done:runtime.done,work:!!runtime.work},queue:[...(h.manager as any).finalQueues.values()].map((q:any)=>q.size)}));assert.equal(attempts,2);assert.equal(h.writes(),1);assert.match(h.read(),/Incoming ordinary edit/);
 }finally{clearTimeout(timer);h.manager.dispose();}
});


test('unsent evidence reaches adoption before a settings notification and is never persisted',async()=>{
 const h=fixture(),hints:Array<string|undefined>=[];let ticks=0,reconnects=0;
 const manager=new LocalResponseManager('vault',h.io,h.notes,undefined,()=>({
  pendingSend:(id?:string)=>hints.push(id),tick:()=>{ticks++;},update:()=>{},delivery:()=>{},reconnect:()=>{reconnects++;},suspend:()=>{},dispose:()=>{},
 }) as any);
 const save=h.io.saveLocalBinding;h.io.saveLocalBinding=async(request:ResponseRequest)=>{await save(request);manager.resume();};
 await manager.register(h.binding,false,undefined,h.binding.messageId,{pendingThreadCreation:true});await drain();
 manager.reconnect();
 assert.equal(reconnects,0,'Reconnecting cannot read a thread before the launch attempt settles');
 assert.equal(ticks,0,'Registration and recovery notifications leave a new thread unread');
 assert.ok(hints.length);assert.ok(hints.every(id=>id===h.binding.messageId));
 assert.deepEqual(responseBindingRequests(h.records())[0],h.binding);
 manager.attempted(h.binding.id);assert.equal(hints.at(-1),undefined,'An uncertain attempt resumes recovery without inventing acceptance');
 assert.equal(ticks,1);
 manager.reconnect();assert.equal(reconnects,1);
 manager.delivered(h.binding.id,{messageId:h.binding.messageId,requestedAt:h.binding.createdAt,sequence:5});
 await manager.register(h.binding);assert.equal(hints.at(-1),undefined);manager.dispose();h.manager.dispose();
});


test('a reply box from before a restart follows the message that the next start sends',async()=>{
 const binding=request(),h=fixture(binding,undefined,updateResponseBindingData({},binding,'test')),hints:Array<string|undefined>=[],calls:string[]=[];
 const manager=new LocalResponseManager('vault',h.io,h.notes,undefined,()=>({
  pendingSend:(id?:string)=>hints.push(id),tick:()=>calls.push('read'),accepted:(id:string)=>calls.push('accepted:'+id),update:()=>{},delivery:()=>{},reconnect:()=>{},suspend:()=>{},restore:()=>{},dispose:()=>{},
 }) as any);
 manager.resume();await drain();assert.ok(manager.record(binding.id),'The start adopts the stored box');calls.length=0;
 await manager.register(binding,false,undefined,binding.messageId,{explicitSend:true,pendingThreadCreation:true});await drain();
 assert.equal(hints.at(-1),binding.messageId);assert.deepEqual(calls,[],'The thread is not read before the message leaves');
 manager.accepted(binding.id,binding.messageId);
 assert.equal(hints.at(-1),undefined);assert.deepEqual(calls,['read','accepted:'+binding.messageId]);
 assert.deepEqual(responseBindingRequests(h.records())[0],binding);manager.dispose();h.manager.dispose();
});


test('a proven fresh send skips old receipts after durable registration, including synchronous recovery notifications',async()=>{
 const h=fixture();let reads=0,ticks=0,durable=false;
 h.io.loadLocalFinal=async()=>{reads++;};h.io.loadLocalCompletion=async()=>{reads++;};
 const save=h.io.saveLocalBinding;h.io.saveLocalBinding=async(value:ResponseRequest)=>{await save(value);durable=true;h.manager.resume();};
 await h.manager.register(h.binding,false,undefined,h.binding.messageId,{freshIdentity:true,explicitSend:true});await drain();
 const runtime=(h.manager as any).jobs.get(h.binding.id);runtime.preview.tick=()=>{assert.equal(durable,true);ticks++;};
 h.manager.tick();assert.equal(ticks,1);assert.equal(reads,0);assert.equal(runtime.restoring,false);assert.equal(h.manager.responses()[0].active,true);
 assert.equal(JSON.stringify(h.records()).includes('freshIdentity'),false);h.manager.dispose();
});
for(const mode of ['retry','stored','resume','continuation','import','wrong-message'] as const)test(`fresh optimization retains receipt recovery for ${mode}`,async()=>{
 const binding=request();if(mode==='continuation')binding.localMessageId='next-message';
 if(mode==='import')binding.importTurn={turnId:'imported',messageId:binding.messageId,state:'running',requestedAt:binding.createdAt};
 const h=fixture(binding,undefined,(mode==='stored'||mode==='resume')?updateResponseBindingData({},binding,'test'):{});let reads=0;
 h.io.loadLocalFinal=async()=>{reads++;};h.io.loadLocalCompletion=async()=>{reads++;return {saved:true};};
 if(mode==='resume'){await recover(h);}else await h.manager.register(binding,false,undefined,mode==='wrong-message'?'wrong':binding.messageId,{freshIdentity:mode!=='retry',explicitSend:true});
 await drain();assert.equal(reads,2);assert.equal(h.manager.status(binding.id)?.finalSaved,true);assert.equal(h.writes(),0);h.manager.dispose();
});
test('Stop during a fresh durable registration prevents source opening and rejects dispatch preparation',async()=>{
 const h=fixture();let release!:()=>void;h.io.saveLocalBinding=()=>new Promise<void>(resolve=>release=resolve);
 const registration=h.manager.register(h.binding,false,undefined,h.binding.messageId,{freshIdentity:true,explicitSend:true});await drain();h.manager.stopLocally(h.binding.id);release();
 await assert.rejects(registration,/stopped/);assert.equal(h.manager.record(h.binding.id),undefined);assert.equal(h.manager.health().readers,0);assert.equal(h.writes(),0);h.manager.dispose();
});
test('a disabled plugin during registration rejects preparation without watching or changing the note',async()=>{
 const h=fixture();let release!:()=>void;const before=h.read();h.io.saveLocalBinding=()=>new Promise<void>(resolve=>release=resolve);
 const registration=h.manager.register(h.binding,false,undefined,h.binding.messageId,{freshIdentity:true,explicitSend:true});await drain();h.manager.dispose();release();
 await assert.rejects(registration,/stopped/);assert.equal(h.manager.record(h.binding.id),undefined);assert.equal(h.read(),before);
});
test('explicit priority survives Sending and unknown updates, then ends at the exact bound message',async()=>{
 const h=fixture();await h.manager.register(h.binding,false,undefined,h.binding.messageId,{freshIdentity:true,explicitSend:true});
 const priorities=(h.manager as any).explicitMessages;
 assert.equal(priorities.get(h.binding.id),h.binding.messageId);
 h.callbacks.get(h.binding.id)!({request:h.binding,messageId:'other',sequence:1,body:'',phase:'running'});
 assert.equal(priorities.get(h.binding.id),h.binding.messageId);
 h.manager.attempted(h.binding.id);assert.equal(priorities.get(h.binding.id),h.binding.messageId,'Uncertain dispatch keeps exact-run recovery priority');
 h.emit('Current',false);assert.equal(priorities.has(h.binding.id),false);h.manager.stopLocally(h.binding.id);h.manager.dispose();
});

test('saved or uncertain registrations never enable pending-creation suppression',async()=>{
 for(const unsent of [undefined,'wrong-message']){
  const h=fixture(),hints:Array<string|undefined>=[];
  const manager=new LocalResponseManager('vault',h.io,h.notes,undefined,()=>({
   pendingSend:(id?:string)=>hints.push(id),tick:()=>{},update:()=>{},delivery:()=>{},reconnect:()=>{},suspend:()=>{},dispose:()=>{},
  }) as any);
  try{
   await manager.register(h.binding,false,undefined,unsent,{explicitSend:true});
   assert.ok(hints.every(id=>id===undefined));
  }finally{manager.dispose();h.manager.dispose();}
 }
});

test('waitForSave settles through async restore, import hydration, verification, and checked save',async()=>{
 const binding:ResponseRequest={...request(),importTurn:{turnId:'turn-1',messageId:'prompt-1',state:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}};
 binding.messageId='prompt-1';
 const h=fixture(binding);
 let releaseRestore!:()=>void;
 h.io.loadLocalCompletion=()=>new Promise<undefined>(resolve=>{releaseRestore=()=>resolve(undefined);});
 let releaseHistory!:(value:unknown)=>void;
 let releaseVerify!:(value:unknown)=>void;
 const fullProjection={
  snapshotSequence:10,
  hasMoreHistory:false,
  projection:{
   thread:{id:binding.threadId,projectId:binding.projectId,title:'Imported'},
   runs:[{id:'turn-1',ordinal:1,userMessageId:'prompt-1',status:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}],
   messages:[
    {id:'prompt-1',role:'user',runId:'turn-1',text:'Prompt',streaming:false,createdAt:'2026-10-14T00:00:00Z'},
    {id:'answer-1',role:'assistant',runId:'turn-1',text:'Verified answer',streaming:false,createdAt:'2026-10-14T00:01:00Z'},
   ],
   turnItems:[{id:'item-1',threadId:binding.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Verified answer',streaming:false,status:'completed',ordinal:2,updatedAt:'2026-10-14T00:01:00Z'}],
  },
 };
 const partialSeed=readThreadSnapshot(normalizeV2Snapshot({...fullProjection,hasMoreHistory:true}));
 h.io.access=async()=>({
  origin:'https://synthetic.invalid',
  api:async(path:string)=>{
   if(path.includes('importRunId=turn-1'))return new Promise(resolve=>{releaseHistory=resolve;});
   if(path==='/api/orchestration/turn-item')return new Promise(resolve=>{releaseVerify=resolve;});
   throw Error(`Unexpected path: ${path}`);
  },
 });
 const manager=new LocalResponseManager('vault',h.io,h.notes);
 try{
  await manager.register(binding,false,partialSeed);
  let resolved=false;
  const wait=manager.waitForSave(binding.id).then(result=>{resolved=true;return result;});
  await drain();assert.equal(resolved,false,'must wait while restore is active');
  releaseRestore();await drain();assert.equal(resolved,false,'must wait while full import history is loading');
  releaseHistory(fullProjection);await drain();assert.equal(resolved,false,'must wait while completion verification is active');
  releaseVerify({id:'item-1',threadId:binding.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Verified answer',streaming:false,status:'completed',updatedAt:'2026-10-14T00:01:00Z'});
  assert.deepEqual(await wait,{saved:true});
  assert.equal(h.writes(),1);
  assert.match(h.read(),/Verified answer/);
  assert.doesNotMatch(h.read(),/:::send-to-t3-response/);
 }finally{manager.dispose();h.manager.dispose();}
});

test('waitForSave wakes promptly on verification failure, Stop, or disposal without hanging',async()=>{
 for(const mode of ['verify-error','stop','dispose'] as const){
  const binding:ResponseRequest={...request(),importTurn:{turnId:'turn-1',messageId:'prompt-1',state:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}};
  binding.messageId='prompt-1';
  const h=fixture(binding);
  const fullProjection={
   snapshotSequence:10,
   hasMoreHistory:false,
   projection:{
    thread:{id:binding.threadId,projectId:binding.projectId,title:'Imported'},
    runs:[{id:'turn-1',ordinal:1,userMessageId:'prompt-1',status:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}],
    messages:[
     {id:'prompt-1',role:'user',runId:'turn-1',text:'Prompt',streaming:false,createdAt:'2026-10-14T00:00:00Z'},
     {id:'answer-1',role:'assistant',runId:'turn-1',text:'Unverified answer',streaming:false,createdAt:'2026-10-14T00:01:00Z'},
    ],
    turnItems:[{id:'item-1',threadId:binding.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Unverified answer',streaming:false,status:'completed',ordinal:2,updatedAt:'2026-10-14T00:01:00Z'}],
   },
  };
  let started=false;
  h.io.access=async()=>({
   origin:'https://synthetic.invalid',
   api:async(path:string)=>{
    if(path.includes('importRunId=turn-1'))return fullProjection;
    if(path==='/api/orchestration/turn-item'){
     started=true;
     if(mode==='verify-error')throw Error('Connection refused');
     return new Promise(()=>{});
    }
    throw Error(`Unexpected path: ${path}`);
   },
  });
  const manager=new LocalResponseManager('vault',h.io,h.notes);
  try{
   await manager.register(binding,false,readThreadSnapshot(normalizeV2Snapshot({...fullProjection,hasMoreHistory:true})));
   const wait=manager.waitForSave(binding.id);
   if(mode!=='verify-error'){
    for(let n=0;n<20&&!started;n++)await drain();
    assert.equal(started,true);
    if(mode==='stop')manager.stopLocally(binding.id);
    else manager.dispose();
   }
   const result=await wait;
   assert.deepEqual(result,{saved:false,reason:mode==='verify-error'?'verification':mode==='stop'?'stopped':'plugin-unavailable'});
   assert.equal(h.writes(),0);
  }finally{manager.dispose();h.manager.dispose();}
 }
});

test('waitForSave waits for interrupted import verification and reports stream failure without hanging',async()=>{
 for(const fail of [false,true]){
  const binding:ResponseRequest={...request(),importTurn:{turnId:'turn-1',messageId:'prompt-1',state:'interrupted',requestedAt:'2026-10-14T00:00:00Z'}};
  binding.messageId='prompt-1';
  const h=fixture(binding);
  const snapshot=readThreadSnapshot(normalizeV2Snapshot({
   snapshotSequence:10,
   hasMoreHistory:false,
   projection:{
    thread:{id:binding.threadId,projectId:binding.projectId,title:'Interrupted'},
    runs:[{id:'turn-1',ordinal:1,userMessageId:'prompt-1',status:'interrupted',requestedAt:'2026-10-14T00:00:00Z'}],
    messages:[
     {id:'prompt-1',role:'user',runId:'turn-1',text:'Prompt',streaming:false,createdAt:'2026-10-14T00:00:00Z'},
     {id:'answer-1',role:'assistant',runId:'turn-1',text:'Partial interrupted output',streaming:false,createdAt:'2026-10-14T00:00:30Z'},
    ],
    turnItems:[],
   },
  }));
  h.io.threadSources=new SharedThreadStreams((_id,_access,callbacks)=>{
   queueMicrotask(()=>{if(fail)callbacks.reconnecting(Error('Offline'));else callbacks.item({kind:'snapshot',snapshot});});
   return {stop(){}};
  });
  h.io.access=async()=>({origin:'https://synthetic.invalid',api:async()=>({snapshotSequence:10,hasMoreHistory:false,projection:{thread:{id:binding.threadId,projectId:binding.projectId,title:'Interrupted'},runs:[{id:'turn-1',ordinal:1,userMessageId:'prompt-1',status:'interrupted',requestedAt:'2026-10-14T00:00:00Z'}],messages:[{id:'prompt-1',role:'user',runId:'turn-1',text:'Prompt',streaming:false,createdAt:'2026-10-14T00:00:00Z'},{id:'answer-1',role:'assistant',runId:'turn-1',text:'Partial interrupted output',streaming:false,createdAt:'2026-10-14T00:00:30Z'}],turnItems:[]}})});
  const manager=new LocalResponseManager('vault',h.io,h.notes);
  try{
   await manager.register(binding);
   const result=await manager.waitForSave(binding.id);
   if(fail){
    assert.deepEqual(result,{saved:false,reason:'verification'});
    assert.equal(h.writes(),0);
   }else{
    assert.deepEqual(result,{saved:true});
    assert.equal(h.writes(),1);
    assert.match(h.read(),/Partial interrupted output/);
   }
  }finally{manager.dispose();h.io.threadSources.dispose();h.manager.dispose();}
 }
});

test('waitForSave bounds verification wait without cancelling background save or timing out checked writes',async()=>{
 const makeBinding=():ResponseRequest=>({...request(),messageId:'prompt-1',importTurn:{turnId:'turn-1',messageId:'prompt-1',state:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}});
 const makeProjection=(binding:ResponseRequest)=>({
  snapshotSequence:10,
  hasMoreHistory:false,
  projection:{
   thread:{id:binding.threadId,projectId:binding.projectId,title:'Imported'},
   runs:[{id:'turn-1',ordinal:1,userMessageId:'prompt-1',status:'completed',requestedAt:'2026-10-14T00:00:00Z',completedAt:'2026-10-14T00:01:00Z'}],
   messages:[
    {id:'prompt-1',role:'user',runId:'turn-1',text:'Prompt',streaming:false,createdAt:'2026-10-14T00:00:00Z'},
    {id:'answer-1',role:'assistant',runId:'turn-1',text:'Verified answer',streaming:false,createdAt:'2026-10-14T00:01:00Z'},
   ],
   turnItems:[{id:'item-1',threadId:binding.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Verified answer',streaming:false,status:'completed',ordinal:2,updatedAt:'2026-10-14T00:01:00Z'}],
  },
 });

 // Hanging verification hits deadline and returns pending verification, while background preview still saves once T3 answers.
 const silent=makeBinding(),h1=fixture(silent),p1=makeProjection(silent);
 let releaseVerify!:(value:unknown)=>void;
 h1.io.access=async()=>({
  origin:'https://synthetic.invalid',
  api:async(path:string)=>{
   if(path.includes('importRunId=turn-1'))return p1;
   if(path==='/api/orchestration/turn-item')return new Promise(resolve=>{releaseVerify=resolve;});
   throw Error(`Unexpected path: ${path}`);
  },
 });
 const m1=new LocalResponseManager('vault',h1.io,h1.notes);
 let guardTimer:ReturnType<typeof setTimeout>|undefined;
 try{
  await m1.register(silent,false,readThreadSnapshot(normalizeV2Snapshot({...p1,hasMoreHistory:true})));
  const outcome=await Promise.race([
   m1.waitForSave(silent.id,30),
   new Promise<'hung'>(resolve=>{guardTimer=setTimeout(()=>resolve('hung'),1500);}),
  ]);
  clearTimeout(guardTimer);
  assert.deepEqual(outcome,{saved:false,reason:'verification'});
  assert.equal(h1.writes(),0);
  releaseVerify({id:'item-1',threadId:silent.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Verified answer',streaming:false,status:'completed',updatedAt:'2026-10-14T00:01:00Z'});
  await drain();
  assert.equal(h1.writes(),1);
  assert.match(h1.read(),/Verified answer/);
  assert.equal(m1.status(silent.id)?.finalSaved,true);
 }finally{clearTimeout(guardTimer);m1.dispose();h1.manager.dispose();}

 // Slow checked final write is never timed out by the verification deadline.
 const slowWrite=makeBinding(),h2=fixture(slowWrite),p2=makeProjection(slowWrite);
 const compare=h2.notes.compareAndSet;
 h2.notes.compareAndSet=async(...args)=>{await new Promise(resolve=>setTimeout(resolve,60));return compare(...args);};
 h2.io.access=async()=>({
  origin:'https://synthetic.invalid',
  api:async(path:string)=>{
   if(path.includes('importRunId=turn-1'))return p2;
   if(path==='/api/orchestration/turn-item')return {id:'item-1',threadId:slowWrite.threadId,runId:'turn-1',messageId:'answer-1',type:'assistant_message',text:'Verified answer',streaming:false,status:'completed',updatedAt:'2026-10-14T00:01:00Z'};
   throw Error(`Unexpected path: ${path}`);
  },
 });
 const m2=new LocalResponseManager('vault',h2.io,h2.notes);
 try{
  await m2.register(slowWrite,false,readThreadSnapshot(normalizeV2Snapshot({...p2,hasMoreHistory:true})));
  const outcome=await m2.waitForSave(slowWrite.id,15);
  assert.deepEqual(outcome,{saved:true});
  assert.equal(h2.writes(),1);
 }finally{m2.dispose();h2.manager.dispose();}
});
