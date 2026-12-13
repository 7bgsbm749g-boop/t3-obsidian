import {test} from 'node:test';
import assert from 'node:assert/strict';
import {watchThread,readInlineEvents,readInlineSnapshot,PendingThreadError} from '../src/conversations/thread-stream';
import {T3ResponseTooLargeError} from '../src/connection/t3-response-limits';
import {completedSetup,preparationItem} from './fixtures/worktree-setup';
import {RouteStatus} from '../src/connection/route-status';
import {EventJournal,configureDiagnostics,connectionDiagnosticPolicy,diagnosticCategory} from '../src/app/diagnostics';

test('a healthy stream stays open beyond the old refresh and ticket deadline, then recovers a real close',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});const sockets:any[]=[],errors:Error[]=[],saved:any[]=[];let tickets=0;
 const journal=new EventJournal({load:async()=>undefined,save:async state=>{saved.push(state);},id:()=> 'client-session',context:{deviceId:'phone'}},{...connectionDiagnosticPolicy,accept:event=>diagnosticCategory(event)==='connection'});
 configureDiagnostics(journal);
 const api=async()=>({ticket:`ticket-${++tickets}`,expiresAt:Date.now()+5*60_000});
 const watcher=watchThread('thread',async()=>({origin:'https://fixture',diagnosticRoute:{routeId:'route',environmentId:'environment',routeKind:'remote'},api}),{item:()=>{},reconnecting:error=>errors.push(error)},()=>{const socket:any={closeCount:0,send(){},close(){socket.closeCount++;socket.onclose?.({code:1000,reason:'',wasClean:true});}};sockets.push(socket);return socket;},undefined,{afterSequence:()=>41,pollSnapshots:false,diagnostics:()=>({bindingId:'binding',turnId:'turn',messageId:'prompt'})});
 const settle=async()=>{for(let n=0;n<16;n++)await Promise.resolve();};
 try{
  await settle();sockets[0].onopen();t.mock.timers.tick(16*60_000);await settle();
  assert.equal(sockets.length,1);assert.equal(sockets[0].closeCount,0);assert.equal(tickets,1);assert.equal(errors.length,0);
  sockets[0].onclose({code:1006,reason:'ticket=private',wasClean:false});t.mock.timers.tick(1000);await settle();sockets[1].onopen();
  sockets[1].onmessage({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'synchronized'}]})});
  const events=journal.snapshot().events,closed=events.find(event=>event.event==='stream.closed')!,retry=events.find(event=>event.event==='stream.reconnecting')!,recovered=events.find(event=>event.event==='stream.recovered')!;
  assert.equal(closed.fields.closeCode,1006);assert.equal(closed.fields.wasClean,false);assert.equal(retry.fields.cause,'socket-close');assert.equal(retry.fields.retryDelayMs,1000);
  assert.equal(retry.fields.bindingId,'binding');assert.equal(retry.fields.turnId,'turn');assert.equal(retry.fields.routeId,'route');assert.equal(retry.fields.afterSequence,41);assert.equal(recovered.fields.recoveryMs,1000);
  assert.notEqual(recovered.fields.streamId,retry.fields.streamId);assert.equal(errors.length,1);assert.equal(tickets,2);assert.doesNotMatch(journal.export(),/ticket=private/);await journal.flush();assert.ok(saved.length);
 }finally{watcher.stop();configureDiagnostics();await journal.close();t.mock.timers.reset();}
});

test('a slow opening and a healthy long-lived subscription remain active until the caller stops',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});const sockets:any[]=[],failures:Error[]=[],items:any[]=[];
 const api=async()=>({ticket:'synthetic'});
 const watcher=watchThread('thread',async()=>({origin:'https://fixture',api}),{item:item=>items.push(item),reconnecting:error=>failures.push(error)},()=>{const socket:any={send(){},close(){socket.onclose?.();}};sockets.push(socket);return socket;},undefined,{afterSequence:()=>0,pollSnapshots:false});
 const settle=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};
 try{
  await settle();t.mock.timers.tick(60_000);await settle();assert.equal(sockets.length,1);assert.deepEqual(failures,[]);
  sockets[0].onopen();t.mock.timers.tick(10*60_000);await settle();assert.equal(sockets.length,1);assert.deepEqual(failures,[]);
  sockets[0].onmessage({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'synchronized'}]})});assert.equal(items.length,1);
  watcher.stop();t.mock.timers.tick(60_000);await settle();assert.equal(sockets.length,1);
 }finally{watcher.stop();t.mock.timers.reset();}
});

test('stream-only routes stay active until failure or stop, and reconnect with a fresh live lease',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});const status=new RouteStatus(),sockets:any[]=[];
 const api=Object.assign(async()=>({ticket:'synthetic'}),{trackConnection:(connection:any)=>status.track('stream-route',connection)});
 const watcher=watchThread('thread',async()=>({origin:'https://fixture',api}),{item:()=>{},reconnecting:()=>{}},()=>{const socket:any={send(){},close(){socket.onclose?.();}};sockets.push(socket);return socket;},undefined,{afterSequence:()=>0,pollSnapshots:false});
 const settle=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};
 try{
  await settle();assert.equal(status.active('stream-route'),false);sockets[0].onopen();assert.equal(status.active('stream-route'),true);
  sockets[0].onerror();assert.equal(status.active('stream-route'),false);
  t.mock.timers.tick(1200);await settle();sockets[1].onopen();assert.equal(status.active('stream-route'),true);
  watcher.stop();assert.equal(status.active('stream-route'),false);
 }finally{watcher.stop();t.mock.timers.reset();}
});

test('bounded replay connections stop contributing activity after synchronization',async()=>{
 const status=new RouteStatus();let socket:any;
 const api=Object.assign(async()=>({ticket:'synthetic'}),{trackConnection:(connection:any)=>status.track('replay-route',connection)});
 const work=readInlineEvents({origin:'https://fixture',api},'thread',0,new AbortController().signal,()=>(socket={send(){},close(){socket.onclose?.();}}) as unknown as WebSocket);
 for(let n=0;n<12;n++)await Promise.resolve();
 assert.equal(status.active('replay-route'),false);socket.onopen();assert.equal(status.active('replay-route'),true);
 socket.onmessage({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'synchronized'}]})});
 assert.deepEqual(await work,[]);assert.equal(status.active('replay-route'),false);
});

test('setup uses the native optional subscription, its own cursor, bounded payloads and reconnect',async()=>{
 const sockets:Socket[]=[],sent:any[]=[],items:any[]=[];
 class Socket {
  onopen?:()=>void;onclose?:()=>void;onmessage?:(event:any)=>void;onerror?:()=>void;
  constructor(){sockets.push(this);queueMicrotask(()=>this.onopen?.());}
  send(raw:string){const f=JSON.parse(raw);sent.push(f);if(f.tag==='orchestration.subscribeThread')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'event',sequence:100,event:{type:'turn-item.updated',payload:preparationItem}}]})}));if(f.tag==='subscribeWorktreeSetup')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'2',values:[null,{...completedSetup,threadId:'other'},completedSetup]})}));}
  close(){this.onclose?.();}
 }
 const watcher=watchThread('fixture-thread',async()=>({origin:'https://fixture',api:async()=>({ticket:'ticket'})}),{item:item=>items.push(item),reconnecting:()=>{}},()=>new Socket() as any,undefined,{afterSequence:()=>100,pollSnapshots:false});
 try{
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(sent.filter(f=>f.tag==='subscribeWorktreeSetup').length,1);assert.deepEqual(sent.find(f=>f.tag==='subscribeWorktreeSetup').payload,{threadId:'fixture-thread'});
  assert.equal(items.length,2);assert.equal(items[1].event.type,'thread.worktree-setup');assert.equal(items[1].event.sequence,undefined);assert.equal(items[1].event.payload.sequence,8);
  assert.ok(sent.some(f=>f._tag==='Ack'&&f.requestId==='2'));
  sockets[0].onmessage?.({data:JSON.stringify({_tag:'Exit',requestId:'2',exit:{_tag:'Failure'}})});assert.equal(sockets.length,1,'Optional failure must not reconnect the transcript');
  sockets[0].onclose?.();await new Promise(resolve=>setTimeout(resolve,1150));assert.equal(sent.filter(f=>f.tag==='subscribeWorktreeSetup').length,2);
 }finally{watcher.stop();}
});

test('an oversized snapshot stops polling across reconnects while live text still arrives',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});let reads=0;const sockets:any[]=[],items:any[]=[],failures:any[]=[];
 class Socket {onopen?:()=>void;onclose?:()=>void;onmessage?:(event:any)=>void;onerror?:()=>void;send(_raw:string){}close(){this.onclose?.();}}
 const watcher=watchThread('thread',async()=>({origin:'https://fixture',api:async path=>{if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};reads++;throw new T3ResponseTooLargeError();}}),{item:item=>items.push(item),reconnecting:()=>{},failure:error=>failures.push(error)},()=>{const socket=new Socket();sockets.push(socket);return socket as any;},undefined,{afterSequence:()=>0,pollImmediately:true});
 const settle=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};
 try{await settle();sockets[0].onopen?.();t.mock.timers.tick(5000);await settle();assert.equal(reads,1);assert.equal(failures.length,1);
 sockets[0].onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'event',sequence:1,event:{type:'message.updated',payload:{id:'answer',role:'assistant',runId:'run',text:'Live reply',streaming:true}}}]})});assert.equal(items.at(-1).event.payload.text,'Live reply');
 sockets[0].onerror?.();t.mock.timers.tick(1000);await settle();sockets[1].onopen?.();t.mock.timers.tick(5000);await settle();assert.equal(reads,1);
 }finally{watcher.stop();t.mock.timers.reset();}
});

test('thread subscription authenticates, acknowledges chunks, and interrupts on stop',async()=>{
  const sent:any[]=[],items:any[]=[],urls:string[]=[];let issueCount=0,closed=0;
  class Socket {
    onopen?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;onclose?:()=>void;
    constructor(url:string){urls.push(url);queueMicrotask(()=>this.onopen?.());}
    send(raw:string){
      const frame=JSON.parse(raw);sent.push(frame);
      if(frame.tag==='orchestration.subscribeThread')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:frame.id,values:[{kind:'snapshot',snapshot:{snapshotSequence:3,thread:{messages:[]}}},{kind:'synchronized'}]})}));
    }
    close(){closed++;this.onclose?.();}
  }
  const watcher=watchThread('thread-1',async()=>({origin:'https://t3.example',api:async(path,payload)=>{assert.equal(path,'/api/auth/websocket-ticket');assert.deepEqual(payload,{});issueCount++;return {ticket:'short-lived'};}}),{item:item=>items.push(item),reconnecting:error=>assert.fail(error.message)},url=>new Socket(url) as unknown as WebSocket);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(issueCount,1);assert.match(urls[0],/^wss:\/\/t3\.example\/ws\?/);
  assert.equal(new URL(urls[0]).searchParams.get('orchestrationProtocol'),'2');
  assert.deepEqual(sent[0],{_tag:'Request',id:'1',tag:'orchestration.subscribeThread',payload:{threadId:'thread-1',acceptBoundedSnapshot:true,acceptCompactTurnItems:true},headers:[]});
  assert.equal(items.length,2);assert.deepEqual(sent[1],{_tag:'Ack',requestId:'1'});
  watcher.stop();assert.deepEqual(sent[2],{_tag:'Interrupt',requestId:'1'});assert.equal(closed,1);
});

test('a missing thread projection in a stream exit becomes an exact pending-thread error',async()=>{
 const observeExit=async(threadId:string,exit:unknown)=>{
  const errors:Error[]=[];let socket:any;
  class Socket {
   onopen?:()=>void;onmessage?:(event:{data:string})=>void;onclose?:()=>void;onerror?:()=>void;
   constructor(){queueMicrotask(()=>this.onopen?.());}
   send(){}close(){this.onclose?.();}
  }
  const watcher=watchThread(threadId,async()=>({origin:'https://fixture',api:async()=>({ticket:'ticket'})}),{item:()=>{},reconnecting:error=>errors.push(error)},(_url:string)=>(socket=new Socket()) as any);
  try{await new Promise(resolve=>setTimeout(resolve,10));socket.onmessage?.({data:JSON.stringify({_tag:'Exit',requestId:'1',exit})});return errors[0];}
  finally{watcher.stop();}
 };
 const exitFor=(missingThreadId:string)=>({_tag:'Failure',cause:[{_tag:'Fail',error:{_tag:'OrchestrationV2GetThreadProjectionError',threadId:missingThreadId,message:`Failed to load orchestration V2 thread ${missingThreadId}`,cause:[{_tag:'Fail',error:{_tag:'ProjectionStoreThreadNotFoundError',threadId:missingThreadId,message:`No orchestration projection exists for thread ${missingThreadId}.`}}]}}]});
 const missing=await observeExit('missing',exitFor('missing'));
 assert.ok(missing instanceof PendingThreadError);assert.equal(missing.threadId,'missing');
 const unrelated=await observeExit('missing',exitFor('another-thread'));
 assert.equal(unrelated.message,'T3 thread stream ended.');
});

test('a quiet subscription refreshes the current thread snapshot',async()=>{
  const items:any[]=[],paths:string[]=[];
  class QuietSocket {
    onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
    constructor(_url:string){queueMicrotask(()=>this.onopen?.());}
    send(_raw:string){}
    close(){this.onclose?.();}
  }
  const watcher=watchThread('thread-2',async()=>({origin:'https://t3.example',api:async path=>{
    paths.push(path);
    return path==='/api/auth/websocket-ticket'?{ticket:'ticket'}:{snapshotSequence:9,thread:{id:'thread-2',projectId:'project',messages:[],latestTurn:{turnId:'turn',state:'completed'}}};
  }}),{item:item=>items.push(item),reconnecting:error=>assert.fail(error.message)},url=>new QuietSocket(url) as unknown as WebSocket);
  try{
    await new Promise(resolve=>setTimeout(resolve,1400));
    assert.deepEqual(paths,['/api/auth/websocket-ticket','/api/orchestration/threads/thread-2?reasoningMessages=true&turnLimit=20']);
    assert.equal(items[0]?.kind,'snapshot');assert.equal(items[0]?.snapshot.snapshotSequence,9);
  }finally{watcher.stop();}
});

test('a closed stream obtains fresh credentials and a new canonical snapshot',async()=>{
  const sockets:Socket[]=[],items:any[]=[],errors:string[]=[];let tickets=0;
  class Socket {
    onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
    constructor(_url:string){sockets.push(this);queueMicrotask(()=>this.onopen?.());}
    send(raw:string){const frame=JSON.parse(raw);if(frame.tag==='orchestration.subscribeThread')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'snapshot',snapshot:{snapshotSequence:sockets.length,thread:{messages:[{id:'answer',role:'assistant',text:`snapshot ${sockets.length}`,streaming:false}]}}}]})}));}
    close(){this.onclose?.();}
  }
  const watcher=watchThread('thread-3',async()=>({origin:'https://t3.example',api:async()=>({ticket:`ticket-${++tickets}`})}),{item:item=>items.push(item),reconnecting:error=>errors.push(error.message)},url=>new Socket(url) as unknown as WebSocket);
  try{
    await new Promise(resolve=>setTimeout(resolve,20));sockets[0].onclose?.();
    await new Promise(resolve=>setTimeout(resolve,1150));
    assert.equal(tickets,2);assert.equal(sockets.length,2);assert.equal(errors.length,1);
    assert.equal(items.at(-1)?.snapshot.thread.messages[0].text,'snapshot 2');
  }finally{watcher.stop();}
});

test('a host with its own canonical poll keeps live/replay streaming without a second snapshot poll',async()=>{
  const paths:string[]=[],items:any[]=[],sent:any[]=[],sockets:Socket[]=[];
  class Socket {
    onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
    constructor(){sockets.push(this);queueMicrotask(()=>this.onopen?.());}
    send(raw:string){const frame=JSON.parse(raw);sent.push(frame);if(frame.tag==='orchestration.subscribeThread')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'event',event:{sequence:42,type:'thread.metadata-updated',payload:{title:'progress'}}}]})}));}
    close(){this.onclose?.();}
  }
  const watcher=watchThread('worker',async()=>({origin:'https://t3.example',api:async path=>{paths.push(path);return {ticket:'test'};}}),{item:item=>items.push(item),reconnecting:()=>{}},()=>new Socket() as unknown as WebSocket,undefined,{afterSequence:()=>41,pollSnapshots:false});
  try{
    await new Promise(resolve=>setTimeout(resolve,1400));
    assert.deepEqual(paths,['/api/auth/websocket-ticket']);assert.equal(items[0].event.sequence,42);assert.equal(sent[0].payload.afterSequence,41);assert.equal(sent[1]._tag,'Ack');
    sockets[0].onclose?.();await new Promise(resolve=>setTimeout(resolve,1150));
    assert.equal(sockets.length,2);assert.deepEqual(paths,['/api/auth/websocket-ticket','/api/auth/websocket-ticket']);assert.equal(items.length,2);
  }finally{watcher.stop();}
});

test('title-only streams get fresh titles after reconnect without duplicate history polling',async()=>{
 const sockets:Socket[]=[],paths:string[]=[],items:any[]=[],sent:any[]=[];
 class Socket {
  onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
  constructor(){sockets.push(this);queueMicrotask(()=>this.onopen?.());}
  send(raw:string){const frame=JSON.parse(raw);sent.push(frame);if(frame.tag==='orchestration.subscribeThread')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'snapshot',snapshotSequence:sockets.length,projection:{thread:{id:'thread',projectId:'project',title:`Title ${sockets.length}`},messages:[{text:'Large duplicate history'}],runs:[],turnItems:[{type:'command',output:'Unused output'}]}},{kind:'event',sequence:10+sockets.length,event:{type:'message.updated',payload:{text:'Unused message'}}},{kind:'event',sequence:20+sockets.length,event:{type:'thread.updated',payload:{title:`Renamed ${sockets.length}`}}}]})}));}
  close(){this.onclose?.();}
 }
 const watcher=watchThread('thread',async()=>({origin:'https://t3.example',api:async path=>{paths.push(path);if(path!=='/api/auth/websocket-ticket')throw Error('Duplicate title history poll');return {ticket:'ticket'};}}),{item:item=>items.push(item),reconnecting:()=>{}},()=>new Socket() as unknown as WebSocket,undefined,{afterSequence:()=>undefined,pollSnapshots:false,titleOnly:true});
 try{
  await new Promise(resolve=>setTimeout(resolve,1400));
  assert.deepEqual(paths,['/api/auth/websocket-ticket']);assert.deepEqual(items[0].snapshot.thread.messages,[]);
  assert.equal(items[1].event.sequence,11);assert.deepEqual(items[1].event.payload,{});
  assert.equal(items[2].event.payload.title,'Renamed 1');assert.equal(sent[1]._tag,'Ack');
  sockets[0].onclose?.();await new Promise(resolve=>setTimeout(resolve,1150));
  assert.equal(items[3].snapshot.thread.title,'Title 2');assert.equal(items[5].event.payload.title,'Renamed 2');
  assert.equal(sent.filter(frame=>frame.tag==='orchestration.subscribeThread').every(frame=>!Object.hasOwn(frame.payload,'afterSequence')),true);
  assert.deepEqual(paths,['/api/auth/websocket-ticket','/api/auth/websocket-ticket']);
 }finally{watcher.stop();}
});

test('one-shot binding replay stops at synchronization and cancels a stranded socket without renderer timers',async()=>{
  for(const cancel of [false,true]){
    const abort=new AbortController(),sent:any[]=[];let closed=0;
    class Socket {
      onopen?:()=>void;onmessage?:(event:any)=>void;onclose?:()=>void;onerror?:()=>void;
      constructor(){queueMicrotask(()=>this.onopen?.());}
      send(raw:string){const frame=JSON.parse(raw);sent.push(frame);if(frame.tag==='orchestration.subscribeThread')queueMicrotask(()=>cancel?abort.abort():this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'event',event:{sequence:9,type:'v2.unknown',payload:{}}},{kind:'synchronized'}]})}));}
      close(){closed++;this.onclose?.();}
    }
    const work=readInlineEvents({origin:'https://t3.example',api:async()=>({ticket:'test'})},'thread',8,abort.signal,()=>new Socket() as any);
    if(cancel)await assert.rejects(work,/canceled/);else assert.deepEqual(await work,[{kind:'event',event:{sequence:9,type:'v2.unknown',payload:{}}}]);
    assert.equal(sent[0].payload.afterSequence,8);assert.equal(sent[0].payload.requestCompletionMarker,true);assert.equal(closed,1);
    assert.equal(sent.at(-1)._tag,'Interrupt');
  }
});

test('quiet canonical polling backs off despite unrelated cursors and recovers missed completion',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const items:any[]=[],readTimes:number[]=[];let sequence=0,complete=false,socket:Socket;
  class Socket {
    onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
    send(_raw:string){}close(){this.onclose?.();}
  }
  const watcher=watchThread('quiet',async()=>({origin:'https://t3.example',api:async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:'test'};
    readTimes.push(Date.now());return {snapshotSequence:++sequence,thread:{id:'quiet',projectId:'project',messages:[{id:'reply',text:'unchanged'}],latestTurn:{state:complete?'completed':'running'}}};
  }}),{item:x=>items.push(x),reconnecting:e=>assert.fail(e.message)},()=>{socket=new Socket();return socket as any;});
  const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const advance=async(n:number)=>{t.mock.timers.tick(n);await settle();};
  try{
    await settle();socket!.onopen?.();
    for(const n of [1200,1200,2400,4800,5000])await advance(n);
    assert.deepEqual(readTimes,[1200,2400,4800,9600,14600]);
    assert.equal(items.length,5);assert.deepEqual(items.map(x=>x.snapshot.snapshotSequence),[1,2,3,4,5]);
    // No WebSocket delta arrives: the bounded canonical fallback finds completion.
    complete=true;await advance(4999);assert.equal(items.length,5);
    await advance(1);assert.equal(items.at(-1).snapshot.thread.latestTurn.state,'completed');
    await advance(1200);assert.equal(readTimes.at(-1),20800);
    watcher.stop();await advance(10000);assert.equal(items.length,7);
  }finally{watcher.stop();t.mock.timers.reset();}
});

test('live activity accelerates a quiet poll without overlap or postponing a due read',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  let socket:Socket,reads=0,inFlight=0,maxInFlight=0,release:(x:any)=>void=()=>{},blocked=false;
  class Socket {onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;send(_raw:string){}close(){this.onclose?.();}}
  const value={thread:{id:'live',projectId:'project',messages:[]}};
  const watcher=watchThread('live',async()=>({origin:'https://t3.example',api:async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:'test'};
    reads++;inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
    try{return blocked?await new Promise(resolve=>{release=resolve;}):value;}finally{inFlight--;}
  }}),{item:()=>{},reconnecting:e=>assert.fail(e.message)},()=>{socket=new Socket();return socket as any;});
  const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const advance=async(n:number)=>{t.mock.timers.tick(n);await settle();};
  const event=()=>socket!.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values:[{kind:'event',event:{sequence:reads,type:'thread.message-updated'}}]})});
  try{
    await settle();socket!.onopen?.();await advance(1200);await advance(1200);
    await advance(100);event();await advance(1100);event();await advance(100);
    assert.equal(reads,3); // First event accelerated; second did not postpone.
    blocked=true;await advance(1200);assert.equal(reads,4);
    event();await advance(1200);assert.equal(reads,4);assert.equal(maxInFlight,1);
    release(value);await settle();blocked=false;
    await advance(1200);assert.equal(reads,5); // Activity during the read kept fast polling.
    watcher.stop();await advance(10000);assert.equal(reads,5);
  }finally{watcher.stop();t.mock.timers.reset();}
});

test('a failed canonical poll returns to the fast fallback and stop ignores a late response',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  let socket:Socket,reads=0,fail=false,blocked=false,release:(x:any)=>void=()=>{};const items:any[]=[],errors:string[]=[];
  class Socket {onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;send(_raw:string){}close(){this.onclose?.();}}
  const watcher=watchThread('failure',async()=>({origin:'https://t3.example',api:async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:'test'};
    reads++;if(fail)throw Error('temporary transport error');
    return blocked?await new Promise(resolve=>{release=resolve;}):{thread:{id:'failure',projectId:'project',messages:[]}};
  }}),{item:x=>items.push(x),reconnecting:e=>errors.push(e.message)},()=>{socket=new Socket();return socket as any;});
  const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const advance=async(n:number)=>{t.mock.timers.tick(n);await settle();};
  try{
    await settle();socket!.onopen?.();await advance(1200);await advance(1200);
    fail=true;await advance(2400);assert.equal(reads,3);assert.deepEqual(errors,['temporary transport error']);
    fail=false;blocked=true;await advance(1200);assert.equal(reads,4);
    watcher.stop();release({thread:{id:'failure',projectId:'project',messages:[]}});await settle();await advance(10000);
    assert.equal(reads,4);assert.equal(items.length,2);
  }finally{watcher.stop();t.mock.timers.reset();}
});

test('reconnect resets a quiet deadline and releases the old access',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const sockets:Socket[]=[],reads:number[]=[],closed:string[]=[],errors:string[]=[];let tickets=0;
  class Socket {onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;send(_raw:string){}close(){this.onclose?.();}}
  const watcher=watchThread('reconnect',async()=>({origin:'https://t3.example',close:reason=>{closed.push(reason!);},api:async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:`ticket-${++tickets}`};
    reads.push(Date.now());return {thread:{id:'reconnect',projectId:'project',messages:[]}};
  }}),{item:()=>{},reconnecting:e=>errors.push(e.message)},()=>{const s=new Socket();sockets.push(s);return s as any;});
  const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const advance=async(n:number)=>{t.mock.timers.tick(n);await settle();};
  try{
    await settle();sockets[0].onopen?.();for(const n of [1200,1200,2400,4800])await advance(n);
    assert.equal(reads.length,4);sockets[0].onclose?.();assert.equal(errors.length,1);
    await advance(1000);assert.equal(tickets,2);sockets[1].onopen?.();
    await advance(1199);assert.equal(reads.length,4);await advance(1);
    assert.equal(reads.at(-1),11800);assert.deepEqual(closed,['stream-reconnect']);
    watcher.stop();assert.deepEqual(closed,['stream-reconnect','stream-stopped']);
  }finally{watcher.stop();t.mock.timers.reset();}
});

test('obsolete historical snapshot reads stop waiting and pass cancellation to the API',async()=>{
 const controller=new AbortController();let received:AbortSignal|undefined;
 const work=readInlineSnapshot({origin:'https://fixture',api:async(_path,_payload,options)=>{received=options?.signal;return new Promise(()=>{});}},'thread','project',undefined,true,false,undefined,controller.signal);
 controller.abort();await assert.rejects(work,{name:'AbortError'});assert.equal(received,controller.signal);
 let calls=0;
 await assert.rejects(readInlineSnapshot({origin:'https://fixture',api:async()=>{calls++;}},'thread','project',undefined,true,false,undefined,controller.signal),{name:'AbortError'});
 assert.equal(calls,0);
});

test('acceptance wakes a retry immediately and ignores the cancelled retry timer after stop',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});let attempts=0;const sockets:any[]=[];
 const settle=async()=>{for(let n=0;n<16;n++)await Promise.resolve();};
 const watcher=watchThread('thread',async()=>{if(++attempts===1)throw Error('Offline');return {origin:'https://fixture',api:async()=>({ticket:'synthetic'})};},{item:()=>{},reconnecting:()=>{}},()=>{const socket:any={send(){},close(){this.onclose?.();}};sockets.push(socket);return socket;},undefined,{afterSequence:()=>7,pollSnapshots:false});
 try{await settle();assert.equal(attempts,1);watcher.refresh?.(false);await settle();assert.equal(attempts,2);assert.equal(sockets.length,1);watcher.stop();t.mock.timers.tick(30_000);await settle();assert.equal(attempts,2);}finally{watcher.stop();t.mock.timers.reset();}
});

test('acceptance during an older snapshot read requests a fresh read without waiting or overlapping',async()=>{
 let release!:(value:unknown)=>void,reads=0,active=0,maximum=0;const items:any[]=[];
 const snapshot={snapshotSequence:2,thread:{id:'thread',projectId:'project',messages:[]}};
 const watcher=watchThread('thread',async()=>({origin:'https://fixture',api:async path=>{
  if(path==='/api/auth/websocket-ticket')return {ticket:'synthetic'};
  reads++;maximum=Math.max(maximum,++active);try{return reads===1?await new Promise(done=>release=done):snapshot;}finally{active--;}
 }}),{item:item=>items.push(item),reconnecting:()=>{}},()=>({send(){},close(){}} as any),()=>({messageIds:[],turnIds:[]}),{afterSequence:()=>0,pollImmediately:true});
 const settle=async()=>{for(let n=0;n<20;n++)await Promise.resolve();};
 try{await settle();watcher.refresh?.();watcher.refresh?.();assert.equal(reads,1);release(snapshot);await settle();assert.equal(reads,2);assert.equal(maximum,1);assert.equal(items.length,2);}finally{watcher.stop();}
});

test('only a missing exact snapshot is typed as pending; offline, authentication and wrong-source errors remain distinct',async()=>{
 const {readInlineSnapshot,PendingThreadError}=await import('../src/conversations/thread-stream');
 const {T3HttpError}=await import('../src/conversations/thread-access-cache');
 for(const status of [401,403,404,500]){
  const error=new T3HttpError(status,'Synthetic HTTP failure');
  await assert.rejects(readInlineSnapshot({origin:'https://fixture',api:async()=>{throw error;}},'thread'),failure=>status===404?failure instanceof PendingThreadError&&failure.threadId==='thread':failure===error);
 }
 const offline=Error('Offline');await assert.rejects(readInlineSnapshot({origin:'https://fixture',api:async()=>{throw offline;}},'thread'),failure=>failure===offline);
 await assert.rejects(readInlineSnapshot({origin:'https://fixture',api:async()=>({thread:{id:'other',projectId:'project',messages:[]}})},'thread'),failure=>failure instanceof Error&&!(failure instanceof PendingThreadError));
});
