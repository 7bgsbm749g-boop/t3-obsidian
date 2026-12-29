import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isRemoteThreadBusy} from '../src/connection/thread-busy';
import {T3RpcError} from '../src/connection/t3-rpc';
import {FULL_THREAD_LIST,RECENT_THREAD_LIST} from '../src/connection/thread-list';
import {changeNoteInbox,inboxNotes,mergeNoteInbox,type NoteInboxData} from '../src/notes/note-inbox';
import {changeInboxThreads,inboxThreadTargets} from '../src/notes/note-inbox-threads';
import {
  NoteInboxSettleSync,
  SETTLE_SYNC_INTERVAL_MS,
  UNLISTED_SETTLE_INTERVAL_MS,
  reconcileNoteDecision,
} from '../src/notes/note-inbox-settle-sync';
import {CompletionGlow} from '../src/responses/completion-glow';
import {ThreadSettlementEvents,watchSettlementShell} from '../src/conversations/thread-settlement-events';
import type {ThreadTarget} from '../src/conversations/thread-target';
import type {ResponseRequest} from '../src/responses/response-model';
import type {ExplorerResponse,NoteIndicator} from '../src/responses/explorer-responses';
import type {ThreadAccess} from '../src/conversations/thread-stream';

const binding=(id:string,notePath:string,threadId:string,environmentId='env1',projectId='proj1',extra:Partial<ResponseRequest>={}):ResponseRequest=>({
  id,notePath,vaultId:'vault',createdAt:'2026-01-01T00:00:00Z',
  messageId:`msg-${id}`,threadId,projectId,threadEnvironmentId:environmentId,
  ...extra,
} as ResponseRequest);

const indicator=(extra:Partial<NoteIndicator>):NoteIndicator=>({active:0,input:0,complete:0,total:1,...extra});
const drain=async()=>{for(let n=0;n<12;n++)await new Promise(resolve=>setImmediate(resolve));};

interface RemoteThread {
  id:string;projectId:string;status?:string;settledOverride?:string|null;
  archivedAt?:string|null;deletedAt?:string|null;activeRunId?:string|null;
  hasPendingApprovals?:boolean;hasPendingUserInput?:boolean;backgroundLiveness?:boolean;
  pendingRuntimeRequest?:{id:string;kind:string;status:string};
  pendingBackgroundTasks?:unknown[];
  lastVisitedAt?:string;latestRunId?:string;latestRunCompletedAt?:string;
  snapshotSequence?:number;
}

function harness(initial:{
  bindings?:ResponseRequest[];
  responses?:ExplorerResponse[];
  indicators?:Map<string,NoteIndicator>;
  data?:NoteInboxData;
  threads?:Map<string,RemoteThread[]>;
  actor?:string;
  dispatchResult?:(environmentId:string,command:Record<string,unknown>)=>unknown;
}={}){
  let now=1000,reads=0,fullReads=0,serial=0;
  let bindings=initial.bindings??[];
  let responses=initial.responses??[];
  const indicators=initial.indicators??new Map<string,NoteIndicator>();
  let data:NoteInboxData=initial.data??{};
  const threads=initial.threads??new Map<string,RemoteThread[]>();
  const actor=initial.actor??'device-1';
  const dispatches:Array<{environmentId:string;command:Record<string,unknown>}>=[];
  const families:string[]=[];
  const pendingPaths=new Set<string>();

  let readShell=async(environmentId:string):Promise<unknown>=>({threads:structuredClone(threads.get(environmentId)??[])});
  let readFamily=async(environmentId:string,threadId:string):Promise<unknown>=>({
    threads:structuredClone((threads.get(environmentId)??[]).filter(thread=>thread.id===threadId)),
  });

  const notes=()=>inboxNotes(bindings,responses,indicators,data,'vault',()=>true,now);
  const access=async(environmentId:string):Promise<ThreadAccess>=>({
    origin:'https://synthetic.invalid',
    api:Object.assign(async(path:string,body?:unknown)=>{
      if(path===FULL_THREAD_LIST){fullReads++;return {threads:structuredClone(threads.get(environmentId)??[])};}
      if(path===RECENT_THREAD_LIST){reads++;return readShell(environmentId);}
      if(path==='/api/orchestration/dispatch'){
        const command=body as Record<string,unknown>;
        dispatches.push({environmentId,command:structuredClone(command)});
        const thread=(threads.get(environmentId)??[]).find(item=>item.id===command.threadId);
        if(thread){
          if(command.type==='thread.settle'){thread.settledOverride='settled';thread.snapshotSequence=(thread.snapshotSequence??1)+1;}
          if(command.type==='thread.unsettle'){thread.settledOverride='unsettled';thread.snapshotSequence=(thread.snapshotSequence??1)+1;}
        }
        return initial.dispatchResult?initial.dispatchResult(environmentId,command):{};
      }
      if(path.startsWith('/api/orchestration/threads/')){
        const threadId=decodeURIComponent(path.slice('/api/orchestration/threads/'.length).split('?')[0]);
        const thread=(threads.get(environmentId)??[]).find(item=>item.id===threadId);
        return {
          snapshotSequence:thread?.snapshotSequence??1,
          thread:thread?{...structuredClone(thread),messages:[],activities:[],session:{status:'ready',activeTurnId:thread.activeRunId??null}}:undefined,
        };
      }
      throw Error(`Unexpected path: ${path}`);
    },{
      acquireUnaryRpc:async()=>({
        closed:false,
        close(){},
        call:async(tag:string,payload:{threadId:string})=>{
          assert.equal(tag,'orchestration.getThreadFamily');
          families.push(payload.threadId);
          return readFamily(environmentId,payload.threadId);
        },
      }),
    }),
  });

  let applies=0;
  const sync=new NoteInboxSettleSync({
    access,
    readNotes:()=>({notes:notes(),bindings,responses}),
    apply:async changes=>{
      applies++;
      for(const change of changes){
        const current=notes().find(note=>note.path===change.note.path);
        if(!current)continue;
        data=changeNoteInbox(data,current,{kind:change.kind},actor,now);
      }
    },
    isActionPending:path=>pendingPaths.has(path),
  },()=>now);

  const section=(path:string)=>notes().find(note=>note.path===path)?.section;
  const applyLocalAction=async(path:string,settled:boolean)=>{
    const before=notes().find(note=>note.path===path);
    assert.ok(before,`expected inbox note ${path}`);
    const targets=inboxThreadTargets(before,bindings,responses);
    pendingPaths.add(path);
    const finish=sync.beginLocalAction(path,targets);
    let result;
    try{
      result=await changeInboxThreads(targets,settled,access,()=>{},()=>`cmd-${++serial}`);
      const latest=notes().find(note=>note.path===path)!;
      data=changeNoteInbox(data,latest,{kind:settled?'settled':'regular'},actor,now);
    }finally{
      finish();
    }
    sync.recordLocalMutation(result.live,settled,result.parked);
    pendingPaths.delete(path);
    return result;
  };

  return {
    sync,notes,section,access,dispatches,families,indicators,pendingPaths,applyLocalAction,
    getData:()=>data,
    setData:(next:NoteInboxData)=>{data=next;},
    setBindings:(next:ResponseRequest[])=>{bindings=next;},
    setResponses:(next:ExplorerResponse[])=>{responses=next;},
    setReadShell:(fn:typeof readShell)=>{readShell=fn;},
    setReadFamily:(fn:typeof readFamily)=>{readFamily=fn;},
    reads:()=>reads,
    fullReads:()=>fullReads,
    applies:()=>applies,
    advance:(ms=SETTLE_SYNC_INTERVAL_MS)=>{now+=ms;},
    now:()=>now,
  };
}

test('single-thread note settled in T3 moves to settled and unsettling in T3 reopens it to regular',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:null};
  const h=harness({
    bindings:[binding('b1','Note.md','t1')],
    threads:new Map([['env1',[thread]]]),
  });
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'regular','a finished run alone with settledOverride: null never settles the note');
  assert.equal(h.applies(),0);

  thread.settledOverride='settled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'settled','settling the thread in T3 moves the note into Settled');
  assert.equal(h.applies(),1);

  h.advance();
  await h.sync.refresh();
  assert.equal(h.applies(),1,'already reconciled state does not rewrite noteInbox');

  thread.settledOverride='unsettled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'regular','unsettling the thread in T3 reopens the settled note to regular');
  assert.equal(h.applies(),2);
  h.sync.dispose();
});

test('multi-thread Free mode note settles only when all live linked threads are settled and reopens when any is unsettled',async()=>{
  const t1:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const t2:RemoteThread={id:'t2',projectId:'proj1',status:'completed',settledOverride:null};
  const h=harness({
    bindings:[binding('b1','Multi.md','t1'),binding('b2','Multi.md','t2')],
    threads:new Map([['env1',[t1,t2]]]),
  });

  await h.sync.refresh();
  assert.equal(h.section('Multi.md'),'regular','settling 1 of 2 linked threads must not settle the note');

  t2.settledOverride='settled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Multi.md'),'settled','settling both linked threads settles the note');

  t1.settledOverride=null;
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Multi.md'),'regular','unsettling 1 of 2 linked threads reopens the note');

  // Archived/deleted linked threads are non-live: remaining live settled thread settles the note.
  t1.archivedAt='2026-01-02T00:00:00Z';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Multi.md'),'settled','archived thread is non-live so remaining settled live thread settles the note');
  h.sync.dispose();
});

test('multi-thread note fails closed when one linked machine is offline, while reachable unsettled thread still reopens',async()=>{
  const t1:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const t2:RemoteThread={id:'t2',projectId:'proj2',status:'completed',settledOverride:'settled'};
  const h=harness({
    bindings:[binding('b1','Cross.md','t1','env1','proj1'),binding('b2','Cross.md','t2','env2','proj2')],
    threads:new Map([['env1',[t1]],['env2',[t2]]]),
  });
  h.setReadShell(async env=>{
    if(env==='env2')throw Error('offline');
    return {threads:structuredClone([t1])};
  });
  await h.sync.refresh();
  assert.equal(h.section('Cross.md'),'regular','unknown thread on offline machine blocks settling');

  // Once settled, a reachable unsettled thread can still reopen the note even if env2 is offline.
  const note=h.notes()[0];
  h.setData(changeNoteInbox(h.getData(),note,{kind:'settled'},'device-1',h.now()));
  assert.equal(h.section('Cross.md'),'settled');
  t1.settledOverride='unsettled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Cross.md'),'regular','any observed live unsettled thread reopens a settled note');
  h.sync.dispose();
});

test('multi-note shared thread carries Obsidian settle and reopen from Note A to Note B respecting Note C extra threads',async()=>{
  const shared:RemoteThread={id:'shared',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:5};
  const extra:RemoteThread={id:'extra',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:5};
  const h=harness({
    bindings:[
      binding('a','A.md','shared'),
      binding('b','B.md','shared'),
      binding('c1','C.md','shared'),
      binding('c2','C.md','extra'),
    ],
    threads:new Map([['env1',[shared,extra]]]),
  });
  await h.sync.refresh();
  assert.equal(h.section('A.md'),'regular');
  assert.equal(h.section('B.md'),'regular');
  assert.equal(h.section('C.md'),'regular');

  await h.applyLocalAction('A.md',true);
  await drain();
  assert.equal(h.section('A.md'),'settled');
  assert.equal(h.section('B.md'),'settled','settling Note A carries settled state to Note B sharing the thread');
  assert.equal(h.section('C.md'),'regular','Note C also links unsettled extra thread so it stays regular');
  assert.deepEqual(h.dispatches.map(d=>[d.command.type,d.command.threadId]),[['thread.settle','shared']]);

  await h.applyLocalAction('A.md',false);
  await drain();
  assert.equal(h.section('A.md'),'regular');
  assert.equal(h.section('B.md'),'regular','reopening Note A reopens Note B sharing the thread');
  h.sync.dispose();
});

test('locally busy notes and remotely busy threads are never force-settled',async()=>{
  const t1:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const t2:RemoteThread={id:'t2',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const t3:RemoteThread={id:'t3',projectId:'proj1',status:'running',activeRunId:'run-9',settledOverride:'settled'};
  const h=harness({
    bindings:[
      binding('b1','Active.md','t1'),
      binding('b2','Input.md','t2'),
      binding('b3','RemoteBusy.md','t3'),
    ],
    indicators:new Map([
      ['Active.md',indicator({active:1})],
      ['Input.md',indicator({input:1})],
    ]),
    threads:new Map([['env1',[t1,t2,t3]]]),
  });

  await h.sync.refresh();
  assert.equal(h.section('Active.md'),'working','locally active stream is never force-settled');
  assert.equal(h.section('Input.md'),'regular','locally input-waiting stream is never force-settled');
  assert.equal(h.section('RemoteBusy.md'),'regular','remotely active thread is never force-settled');
  assert.equal(isRemoteThreadBusy({id:'x',hasPendingApprovals:true}),true);
  assert.equal(isRemoteThreadBusy({id:'x',pendingRuntimeRequest:{id:'r',kind:'user_input',status:'pending'}}),true);
  assert.equal(isRemoteThreadBusy({id:'x',backgroundLiveness:true}),true);
  assert.equal(isRemoteThreadBusy({id:'x',status:'completed',settledOverride:'settled'}),false);
  h.sync.dispose();
});

test('local Obsidian settle and reopen do not ping-pong against stale in-flight polls or older snapshots',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:10};
  const h=harness({
    bindings:[binding('b1','Note.md','t1')],
    threads:new Map([['env1',[thread]]]),
  });

  // Start a slow poll BEFORE Obsidian settles the note.
  let resolveStalePoll!:(value:unknown)=>void;
  h.setReadShell(()=>new Promise(resolve=>{resolveStalePoll=resolve;}));
  const stalePoll=h.sync.refresh();
  await drain();

  // While the poll is in flight, user settles Note.md in Obsidian.
  await h.applyLocalAction('Note.md',true);
  assert.equal(h.section('Note.md'),'settled');
  assert.equal(thread.settledOverride,'settled');

  // Now the stale in-flight poll resolves with the old unsettled state -> must NOT revert Note.md!
  resolveStalePoll({threads:[{id:'t1',projectId:'proj1',status:'completed',settledOverride:null}]});
  await stalePoll;
  assert.equal(h.section('Note.md'),'settled','stale in-flight poll must not revert just-applied Obsidian settle');

  // A stale watchThread snapshot with snapshotSequence <= 10 must ALSO be ignored!
  h.sync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:null},10);
  await drain();
  assert.equal(h.section('Note.md'),'settled','stale snapshot at or before mutation sequence must not revert settle');

  // A genuinely newer T3 unsettle (snapshotSequence 12 > 10) IS accepted immediately!
  h.sync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:'unsettled'},12);
  await drain();
  assert.equal(h.section('Note.md'),'regular','newer remote unsettle snapshot reopens the note');

  // Reverse check: stale poll started while settled must not re-settle after Obsidian reopen.
  h.setReadShell(async()=>({threads:[{id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'}]}));
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'settled');

  h.setReadShell(()=>new Promise(resolve=>{resolveStalePoll=resolve;}));
  h.advance();
  const staleSettlePoll=h.sync.refresh();
  await drain();
  await h.applyLocalAction('Note.md',false);
  assert.equal(h.section('Note.md'),'regular');
  resolveStalePoll({threads:[{id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'}]});
  await staleSettlePoll;
  assert.equal(h.section('Note.md'),'regular','stale settled poll must not revert just-applied Obsidian reopen');
  h.sync.dispose();
});

test('new note activity invalidates cached remote settled state until confirmed by a fresh remote read',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const h=harness({
    bindings:[binding('b1','Note.md','t1')],
    threads:new Map([['env1',[thread]]]),
  });

  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'settled');

  // User sends a new message in Note.md while T3 has not been re-polled yet.
  h.setReadShell(async()=>{throw Error('temporarily offline');});
  h.setBindings([binding('b1','Note.md','t1'),binding('b2','Note.md','t1')]);
  h.sync.sync();
  await drain();
  assert.equal(h.section('Note.md'),'regular','cached settled state from before new send must not immediately re-settle the note');

  // Once a fresh read arrives confirming T3 unsettled the thread, note stays regular.
  thread.settledOverride=null;
  h.setReadShell(async()=>({threads:[structuredClone(thread)]}));
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'regular');

  // If T3 settles the thread after the new run, fresh read settles the note.
  thread.settledOverride='settled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'settled');
  h.sync.dispose();
});

test('local pinned and snoozed states interact cleanly with T3 settle and unsettle',async()=>{
  const tPinned:RemoteThread={id:'tp',projectId:'proj1',status:'completed',settledOverride:null};
  const tSnoozed:RemoteThread={id:'ts',projectId:'proj1',status:'completed',settledOverride:null};
  const h=harness({
    bindings:[binding('bp','Pinned.md','tp'),binding('bs','Snoozed.md','ts')],
    threads:new Map([['env1',[tPinned,tSnoozed]]]),
  });

  let data=h.getData();
  data=changeNoteInbox(data,h.notes().find(n=>n.path==='Pinned.md')!,{kind:'pin',value:true},'device-1',h.now());
  data=changeNoteInbox(data,h.notes().find(n=>n.path==='Snoozed.md')!,{kind:'snoozed',until:h.now()+60_000},'device-1',h.now());
  h.setData(data);

  // Unsettled threads in T3 do not disturb pinned or snoozed notes.
  await h.sync.refresh();
  assert.equal(h.section('Pinned.md'),'pinned');
  assert.equal(h.section('Snoozed.md'),'snoozed');

  // Settling in T3 moves both cleanly to settled (preserving pin register).
  tPinned.settledOverride='settled';
  tSnoozed.settledOverride='settled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Pinned.md'),'settled');
  assert.equal(h.section('Snoozed.md'),'settled');

  // Unsettling returns the pinned note back to pinned and the snoozed note to regular.
  tPinned.settledOverride='unsettled';
  tSnoozed.settledOverride='unsettled';
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Pinned.md'),'pinned');
  assert.equal(h.section('Snoozed.md'),'regular');
  h.sync.dispose();
});

test('piggybacks on CompletionGlow RECENT_THREAD_LIST without duplicate fetches and uses readThreadRows for omitted threads',async()=>{
  const completed='2026-10-20T10:01:00.000Z',before='2026-10-20T10:00:00.000Z';
  const recent:RemoteThread={id:'recent',projectId:'proj1',status:'completed',settledOverride:'settled',latestRunId:'r1',latestRunCompletedAt:completed,lastVisitedAt:before};
  const older:RemoteThread={id:'older',projectId:'proj1',status:'completed',settledOverride:'settled',latestRunId:'r2',latestRunCompletedAt:completed,lastVisitedAt:completed};
  const h=harness({
    bindings:[binding('b1','Recent.md','recent'),binding('b2','Older.md','older')],
    threads:new Map([['env1',[recent,older]]]),
  });
  // Server omits older settled thread from RECENT_THREAD_LIST.
  h.setReadShell(async()=>({threads:[structuredClone(recent)],olderSettled:{counts:[{projectId:'proj1',count:1}]}}));

  const glow=new CompletionGlow(undefined,()=>{},{
    access:h.access,
    changed(){},
    beforeRead:()=>h.sync.beginRead(),
    observed:(env,rows,omits,token)=>{void h.sync.observeRecentRows(env,rows,omits,token);},
  },h.now);

  glow.observe([{
    id:'b1',notePath:'Recent.md',active:false,input:false,complete:true,
    completionId:JSON.stringify(['msg-b1','r1']),
    completion:{environmentId:'env1',projectId:'proj1',threadId:'recent',runId:'r1',completedAt:completed},
  }]);
  await glow.refresh();
  await drain();
  assert.equal(h.reads(),1,'one RECENT_THREAD_LIST call serves both CompletionGlow and settle sync');
  assert.equal(h.section('Recent.md'),'settled');
  assert.equal(h.section('Older.md'),'settled','omitted older settled thread resolved via readThreadRows');
  assert.deepEqual(h.families,['older']);

  // Calling settleSync.refresh() within the same interval must NOT double-fetch RECENT_THREAD_LIST.
  await h.sync.refresh();
  assert.equal(h.reads(),1,'shared interval prevents duplicate RECENT_THREAD_LIST reads');

  // Subsequent interval does not re-query already-settled older thread until UNLISTED_SETTLE_INTERVAL_MS.
  h.advance();
  await h.sync.refresh();
  assert.equal(h.families.length,1,'settled unlisted thread is not polled via getThreadFamily on every 15s tick');

  // If older thread is unsettled in T3, it reappears in RECENT_THREAD_LIST and reopens immediately.
  older.settledOverride='unsettled';
  h.setReadShell(async()=>({threads:[structuredClone(recent),structuredClone(older)],olderSettled:{counts:[]}}));
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Older.md'),'regular');

  // Refused exact read keeps fail-closed state without breaking other threads.
  const broken:RemoteThread={id:'broken',projectId:'proj1',status:'completed',settledOverride:'settled'};
  h.setBindings([binding('b1','Recent.md','recent'),binding('b3','Broken.md','broken')]);
  h.setReadShell(async()=>({threads:[structuredClone(recent)],olderSettled:{counts:[{projectId:'proj1',count:1}]}}));
  h.setReadFamily(async(_env,id)=>{
    if(id==='broken')throw new T3RpcError('OrchestrationV2GetShellSnapshotError');
    return {threads:[structuredClone(broken)]};
  });
  h.advance(UNLISTED_SETTLE_INTERVAL_MS);
  await h.sync.refresh();
  assert.equal(h.section('Broken.md'),'regular','refused exact read never fabricates settled state');
  glow.dispose();
  h.sync.dispose();
});

test('orchestration.subscribeShell events immediately update note settle state without polling',async()=>{
  const h=harness({
    bindings:[binding('b1','Live.md','t1')],
    threads:new Map([['env1',[{id:'t1',projectId:'proj1',status:'completed',settledOverride:null}]]]),
  });

  class FakeSocket {
    onopen:(()=>void)|null=null;
    onmessage:((message:{data:string})=>void)|null=null;
    onerror:(()=>void)|null=null;
    onclose:(()=>void)|null=null;
    send(){}
    close(){this.onclose?.();}
    chunk(values:unknown[]){this.onmessage?.({data:JSON.stringify({_tag:'Chunk',requestId:'1',values})});}
  }
  const sockets:FakeSocket[]=[];
  const events=new ThreadSettlementEvents(
    async()=>({origin:'https://synthetic.invalid',api:async()=>({ticket:'tok'})}),
    async()=>{},
    ()=>false,
    (access,changed,onEvent)=>watchSettlementShell(access,changed,()=>{const s=new FakeSocket();sockets.push(s);return s as unknown as WebSocket;},onEvent),
    (env,event)=>{h.sync.observeShellEvent(env,event);},
  );
  events.sync([{
    requestId:'req-1',messageId:'msg-1',threadId:'t1',projectId:'proj1',
    connection:{host:'direct',transport:'direct',environmentId:'env1'},
  }]);
  await drain();
  sockets[0].onopen?.();
  sockets[0].chunk([{kind:'snapshot',snapshot:{threads:[{id:'t1',projectId:'proj1',status:'completed',settledOverride:null}]}}]);
  await drain();
  assert.equal(h.section('Live.md'),'regular');
  assert.equal(h.reads(),0,'shell event needs no HTTP RECENT_THREAD_LIST read');

  sockets[0].chunk([{kind:'thread.updated',thread:{id:'t1',projectId:'proj1',status:'idle',settledOverride:'settled'}}]);
  await drain();
  assert.equal(h.section('Live.md'),'settled','subscribeShell thread.updated settles note immediately');

  sockets[0].chunk([{kind:'thread.updated',thread:{id:'t1',projectId:'proj1',status:'idle',settledOverride:'unsettled'}}]);
  await drain();
  assert.equal(h.section('Live.md'),'regular','subscribeShell thread.updated unsettle reopens note immediately');
  assert.equal(h.reads(),0);

  events.dispose();
  h.sync.dispose();
});

test('reconcileNoteDecision fails closed on mismatched projectId or incomplete links',()=>{
  const note=inboxNotes([binding('b1','Note.md','t1')],[],new Map(),{},'vault',()=>true,100)[0];
  const target:ThreadTarget={environmentId:'env1',projectId:'proj1',threadId:'t1'};
  assert.equal(reconcileNoteDecision(
    {note,targets:[target],complete:true,busy:false,actionPending:false,freshAfterSeq:0},
    ()=>({kind:'live',projectId:'other-project',settled:true,busy:false,observedSeq:1,mutatedEpoch:0}),
  ),undefined);
  assert.equal(reconcileNoteDecision(
    {note,targets:[target],complete:false,busy:false,actionPending:false,freshAfterSeq:0},
    ()=>({kind:'live',projectId:'proj1',settled:true,busy:false,observedSeq:1,mutatedEpoch:0}),
  ),undefined);
});

test('two synced devices converge on settled state without rewriting noteInbox',async()=>{
  const t1:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const sharedThreads=new Map([['env1',[t1]]]);
  const a=harness({
    actor:'device-a',
    bindings:[binding('b1','Note.md','t1')],
    threads:sharedThreads,
  });
  const b=harness({
    actor:'device-b',
    bindings:[binding('b1','Note.md','t1')],
    threads:sharedThreads,
  });

  const exchange=()=>{
    const merged=mergeNoteInbox(a.getData(),b.getData());
    a.setData(merged);
    b.setData(merged);
  };

  await b.sync.refresh();
  assert.equal(b.section('Note.md'),'settled');
  assert.equal(b.applies(),1);

  exchange();
  await a.sync.refresh();
  assert.equal(a.section('Note.md'),'settled');
  assert.equal(a.applies(),0,'already synced settlement does not rewrite noteInbox');

  exchange();
  a.advance();b.advance();
  await a.sync.refresh();
  await b.sync.refresh();
  exchange();
  a.advance();b.advance();
  await a.sync.refresh();
  await b.sync.refresh();
  assert.equal(a.section('Note.md'),'settled');
  assert.equal(b.section('Note.md'),'settled');
  assert.equal(a.applies(),0);
  assert.equal(b.applies(),1);
  a.sync.dispose();b.sync.dispose();
});

test('explicit Obsidian reopen on a settled bound note only dispatches to its bound thread',async()=>{
  const t1:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled',snapshotSequence:5};
  const t2:RemoteThread={id:'t2',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:5};
  const h=harness({
    bindings:[binding('b1','Note.md','t1')],
    threads:new Map([['env1',[t1,t2]]]),
  });

  await h.sync.refresh();
  assert.equal(h.section('Note.md'),'settled');
  assert.equal(h.applies(),1);

  await h.applyLocalAction('Note.md',false);
  assert.equal(h.section('Note.md'),'regular');
  assert.deepEqual(h.dispatches.map(d=>[d.command.type,d.command.threadId]),[['thread.unsettle','t1']]);
  h.sync.dispose();
});

test('device with stale cached thread state and offline route does not undo a synced settle or reopen',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:5};
  const sharedThreads=new Map([['env1',[thread]]]);
  const c=harness({actor:'device-c',bindings:[binding('b1','Note.md','t1')],threads:sharedThreads});
  const d=harness({actor:'device-d',bindings:[binding('b1','Note.md','t1')],threads:sharedThreads});

  // Both devices observe t1 unsettled.
  await c.sync.refresh();
  await d.sync.refresh();
  assert.equal(c.section('Note.md'),'regular');
  assert.equal(d.section('Note.md'),'regular');

  // Device D goes offline while Device C settles Note.md.
  d.setReadShell(async()=>{throw Error('offline');});
  await c.applyLocalAction('Note.md',true);
  assert.equal(c.section('Note.md'),'settled');

  // Sync delivers C's settle to D; D's stale unsettled cache must not undo it.
  d.setData(mergeNoteInbox(d.getData(),c.getData()));
  d.sync.sync();
  await d.sync.refresh(true);
  await drain();
  assert.equal(d.section('Note.md'),'settled','offline device must keep synced settle');
  assert.equal(d.applies(),0);

  // Device D comes online and observes the settled state, then goes offline again.
  d.setReadShell(async()=>({threads:structuredClone([thread])}));
  d.advance();
  await d.sync.refresh();
  assert.equal(d.section('Note.md'),'settled');
  assert.equal(d.applies(),0);

  d.setReadShell(async()=>{throw Error('offline');});
  await c.applyLocalAction('Note.md',false);
  assert.equal(c.section('Note.md'),'regular');

  // Sync delivers C's reopen to D; D's stale settled cache must not re-settle it.
  d.setData(mergeNoteInbox(d.getData(),c.getData()));
  d.sync.sync();
  await d.sync.refresh(true);
  await drain();
  assert.equal(d.section('Note.md'),'regular','offline device must keep synced reopen');
  assert.equal(d.applies(),0);

  // Once online again, a genuinely fresh remote settle is accepted normally.
  thread.settledOverride='settled';
  d.setReadShell(async()=>({threads:structuredClone([thread])}));
  d.advance();
  await d.sync.refresh();
  assert.equal(d.section('Note.md'),'settled');
  assert.equal(d.applies(),1);
  c.sync.dispose();d.sync.dispose();
});

test('forced refresh with more than 64 missing linked threads stays capped at 16 and never fetches FULL_THREAD_LIST',async()=>{
  const count=80;
  const bindings=Array.from({length:count},(_,index)=>binding(`b-${index}`,`Note-${index}.md`,`t-${index}`));
  const threads=Array.from({length:count},(_,index):RemoteThread=>({id:`t-${index}`,projectId:'proj1',status:'completed',settledOverride:'settled'}));
  const h=harness({bindings,threads:new Map([['env1',threads]])});
  h.setReadShell(async()=>({threads:[],olderSettled:{counts:[{projectId:'proj1',count}]}}));

  await h.sync.refresh(true);
  assert.equal(h.fullReads(),0,'forced refresh must never download FULL_THREAD_LIST');
  assert.equal(h.families.length,16,'forced refresh must stay capped at 16 exact reads per turn');

  h.families.length=0;
  h.advance(UNLISTED_SETTLE_INTERVAL_MS);
  await h.sync.refresh(true);
  assert.equal(h.fullReads(),0,'elapsed unlisted interval must still stay below FULL_THREAD_LIST threshold');
  assert.equal(h.families.length,16,'subsequent turn stays capped at 16 exact reads');
  h.sync.dispose();
});

test('local settle uses dispatch sequence to ignore a late pre-dispatch snapshot with higher sequence than pre-read',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:null,snapshotSequence:10};
  const h=harness({
    bindings:[binding('b1','Note.md','t1')],
    threads:new Map([['env1',[thread]]]),
    dispatchResult:()=>({sequence:15}),
  });

  await h.applyLocalAction('Note.md',true);
  assert.equal(h.section('Note.md'),'settled');

  // Late snapshot read before dispatch has seq 13 (> pre-read 10, < dispatch 15) -> must NOT reopen.
  h.sync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:null},13);
  await drain();
  assert.equal(h.section('Note.md'),'settled','late pre-dispatch snapshot below dispatch sequence must not reopen note');

  // Snapshot at or after dispatch sequence (16 >= 15) reflecting a real T3 unsettle DOES reopen.
  h.sync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:'unsettled'},16);
  await drain();
  assert.equal(h.section('Note.md'),'regular','post-dispatch unsettle snapshot reopens note');
  h.sync.dispose();
});

test('16 archived regular-note links do not starve reopening an omitted settled thread or reread every poll',async()=>{
  const archivedBindings=Array.from({length:16},(_,index)=>binding(`arch-${index}`,`Archived-${index}.md`,`arch-${index}`));
  const archivedThreads=Array.from({length:16},(_,index):RemoteThread=>({
    id:`arch-${index}`,projectId:'proj1',status:'completed',settledOverride:null,archivedAt:'2026-01-01T00:00:00Z',
  }));
  const target:RemoteThread={id:'omitted-settled',projectId:'proj1',status:'completed',settledOverride:'settled'};
  const h=harness({
    bindings:[...archivedBindings,binding('target','Settled.md','omitted-settled')],
    threads:new Map([['env1',[...archivedThreads,target]]]),
  });
  h.setReadShell(async()=>({threads:[],olderSettled:{counts:[{projectId:'proj1',count:17}]}}));

  // First two polls check all 17 initially unchecked omitted threads (16 + 1).
  await h.sync.refresh();
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Settled.md'),'settled');
  assert.equal(h.families.length,17,'all 17 omitted threads checked once initially');

  // Intermediate 15s polls before the unlisted recheck interval must not reread archived regular-note links.
  h.families.length=0;
  for(let poll=0;poll<10;poll++){
    h.advance();
    await h.sync.refresh();
  }
  assert.equal(h.families.length,0,'already-checked archived links are not reread on every 15s poll');

  // Reopen the omitted settled thread in T3 while it stays omitted from RECENT_THREAD_LIST.
  target.settledOverride='unsettled';
  h.advance(UNLISTED_SETTLE_INTERVAL_MS);
  await h.sync.refresh();
  h.advance();
  await h.sync.refresh();
  assert.equal(h.section('Settled.md'),'regular','omitted settled thread reopens instead of being starved by 16 archived links');
  assert.ok(h.families.includes('omitted-settled'));
  assert.equal(h.families.length,17,'recheck batch reads each due omitted thread once across two turns');
  assert.equal(h.fullReads(),0);
  h.sync.dispose();
});

test('reopened note renamed while a stale device is offline stays regular until confirmed by a fresh read',async()=>{
  const thread:RemoteThread={id:'t1',projectId:'proj1',status:'completed',settledOverride:'settled',snapshotSequence:5};
  const sharedThreads=new Map([['env1',[thread]]]);
  const stale=harness({actor:'device-stale',bindings:[binding('b1','Old.md','t1')],threads:sharedThreads});
  const peer=harness({actor:'device-peer',bindings:[binding('b1','Old.md','t1')],threads:sharedThreads});

  // Both devices observe t1 settled on Old.md.
  await stale.sync.refresh();
  await peer.sync.refresh();
  assert.equal(stale.section('Old.md'),'settled');
  assert.equal(peer.section('Old.md'),'settled');

  // Stale device goes offline while peer reopens the note and renames Old.md -> New.md.
  stale.setReadShell(async()=>{throw Error('offline');});
  await peer.applyLocalAction('Old.md',false);
  assert.equal(peer.section('Old.md'),'regular');

  // Sync delivers both the reopened shelf and the renamed path to the offline stale device.
  stale.setBindings([binding('b1','New.md','t1')]);
  stale.setData(mergeNoteInbox(stale.getData(),peer.getData()));
  stale.sync.sync();
  await stale.sync.refresh(true);
  await drain();
  assert.equal(stale.section('New.md'),'regular','stale cached settled state must not re-settle a reopened renamed note');
  assert.equal(stale.applies(),1,'only the initial settle on Old.md was applied');

  // Once back online with a fresh remote read confirming settled, New.md settles normally.
  thread.settledOverride='settled';
  stale.setReadShell(async()=>({threads:structuredClone([thread])}));
  stale.advance();
  await stale.sync.refresh();
  assert.equal(stale.section('New.md'),'settled');
  assert.equal(stale.applies(),2);
  stale.sync.dispose();peer.sync.dispose();
});

test('sync() and observation callbacks call readNotes() once per pass without redundant syncTracked()',async()=>{
  let now=10_000,readNotesCalls=0;
  const bindings=[binding('b1','Note.md','t1','env1','proj1')];
  const indicators=new Map<string,NoteIndicator>();
  const data:NoteInboxData={};
  const sync=new NoteInboxSettleSync({
    access:async()=>({origin:'https://synthetic.invalid',api:async()=>({threads:[{id:'t1',projectId:'proj1',status:'completed',settledOverride:null}]})}),
    readNotes:()=>{
      readNotesCalls++;
      return {notes:inboxNotes(bindings,[],indicators,data,'vault',()=>true,now),bindings,responses:[]};
    },
    apply:async()=>{},
  },()=>now);

  sync.beginRead('env1');
  readNotesCalls=0;
  sync.sync();
  await drain();
  assert.equal(readNotesCalls,1,'sync() must read notes once rather than 3x across syncTracked/reconcile/refreshEnvironments');

  readNotesCalls=0;
  for(let i=0;i<5;i++){now+=1000;sync.sync();}
  await drain();
  assert.equal(readNotesCalls,5,'each idle 1s tick calls readNotes() exactly once');

  readNotesCalls=0;
  await sync.observeRecentRows('env1',[{id:'t1',projectId:'proj1',status:'completed',settledOverride:null}],false);
  assert.equal(readNotesCalls,1,'observeRecentRows() reads notes once');

  readNotesCalls=0;
  sync.observeShellEvent('env1',{kind:'thread.updated',thread:{id:'t1',projectId:'proj1',status:'idle',settledOverride:null}});
  assert.equal(readNotesCalls,1,'observeShellEvent() reads notes once');

  readNotesCalls=0;
  sync.observeThread('env1',{id:'t1',projectId:'proj1',status:'completed',settledOverride:null},2);
  assert.equal(readNotesCalls,1,'observeThread() reads notes once');

  readNotesCalls=0;
  sync.recordLocalMutation([{environmentId:'env1',projectId:'proj1',threadId:'t1'}],false);
  assert.equal(readNotesCalls,1,'recordLocalMutation() reads notes once');

  sync.dispose();
});

test('refresh() and sync() poll linked environments concurrently instead of sequentially',async()=>{
  const envIds=['env-a','env-b','env-c','env-d'];
  const bindings=envIds.map((env,i)=>binding(`b-${i}`,`Note-${i}.md`,`t-${i}`,env,`proj-${i}`));
  const started:string[]=[];
  const waiters:Array<()=>void>=[];
  const h=harness({
    bindings,
    threads:new Map(envIds.map((env,i)=>[env,[{id:`t-${i}`,projectId:`proj-${i}`,status:'completed',settledOverride:'settled'}]])),
  });
  h.setReadShell(async env=>{
    started.push(env);
    await new Promise<void>(resolve=>{waiters.push(resolve);});
    const idx=envIds.indexOf(env);
    return {threads:[{id:`t-${idx}`,projectId:`proj-${idx}`,status:'completed',settledOverride:'settled'}]};
  });

  const work=h.sync.refresh(true);
  await drain();
  assert.deepEqual(started.sort(),[...envIds].sort(),'all 4 linked environments start reading concurrently');
  assert.equal(waiters.length,4);
  for(const release of waiters)release();
  await work;
  for(let i=0;i<envIds.length;i++)assert.equal(h.section(`Note-${i}.md`),'settled');
  h.sync.dispose();
});
