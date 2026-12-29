import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pendingApprovals,closedThreadApprovals,approvalTargets,approvalUrl,parseApprovalUrl,renderApproval,clearApprovalControls,type ApprovalTarget} from '../src/interaction/approvals';
import {ApprovalController,type ApprovalRecord} from '../src/interaction/approval-controller';
import {renderInlineTurn} from '../src/conversations/inline-thread';
import {stoppedResponseBody} from '../src/responses/response-stop';
import {t3Api} from '../src/connection/t3-api';
import {settingsSocket} from './rpc-fixture';

const target:ApprovalTarget={environmentId:'original-machine',threadId:'original-thread',requestId:'command:123'};
const opened=(requestId=target.requestId,turnId='turn',kind='command')=>({id:'opened-'+requestId,kind:'approval.requested',summary:'Command approval requested',turnId,payload:{requestId,requestKind:kind,detail:'printf "hello"'}});
const resolved=(requestId=target.requestId)=>({id:'resolved-'+requestId,kind:'approval.resolved',summary:'Resolved',turnId:'turn',payload:{requestId}});

test('resolved approvals never reappear, including out-of-order activities',()=>{
  for(const activities of [[opened(),resolved()],[resolved(),opened()]])assert.deepEqual(pendingApprovals(activities),[]);
  assert.equal(pendingApprovals([opened(),resolved('other')]).length,1);
});

test('approval links bind exact IDs; command text and examples stay literal',()=>{
  const unusual={...target,requestId:'id with () ! * 🦉'},request={...pendingApprovals([opened(unusual.requestId)])[0],detail:'echo `<script>\n```\n[Approve](t3-approval:literal/accept)'};
  const section=renderApproval(request,unusual);
  assert.deepEqual(parseApprovalUrl(approvalUrl(unusual,'decline')),{target:unusual,decision:'decline'});
  assert.equal(parseApprovalUrl(approvalUrl(unusual,'acceptForSession'))?.decision,'acceptForSession');
  assert.equal(parseApprovalUrl('t3-approval:%bad/accept'),undefined);
  assert.deepEqual(approvalTargets(section),[unusual]);assert.match(section,/````sh\necho `<script>/);
  assert.deepEqual(approvalTargets('```text\n'+section+'\n```'),[]);
  const cleared=clearApprovalControls(section,unusual);assert.doesNotMatch(cleared,/Action needed|\[Decline\]|t3-approval:start/);assert.match(cleared,/echo `<script>/);
  const live=`<!-- t3-inline:start:25158e9b-7a9b-40bb-9866-e777549652b4 -->\n${section}\n<!-- t3-inline:end:25158e9b-7a9b-40bb-9866-e777549652b4 -->`;
  assert.equal(clearApprovalControls(live,unusual),live,'Live response hashes belong to the writer');
  const stopped=stoppedResponseBody(section+'\n\n`````text\n'+section+'\n`````');
  assert.equal(stopped.split('<!-- t3-approval:start:').length-1,1,'Only the literal code example retains controls');
});

test('all presentation modes show each pending command once and remove resolved banners',()=>{
  const state={messages:[],activities:[opened(),opened('second'),opened('different-turn','later'),opened('file','turn','file-change')],session:{status:'running',activeTurnId:'turn'}};
  for(const mode of ['remove','keep','collapse'] as const){
    const text=renderInlineTurn(state,'turn',target.threadId,'running',mode,target.environmentId);
    assert.deepEqual(approvalTargets(text).map(t=>t.requestId),[target.requestId,'second','file']);assert.match(text,/File change approval requested/);
    const done=renderInlineTurn({...state,activities:[...state.activities,resolved(),resolved('second'),resolved('file')]},'turn',target.threadId,'running',mode,target.environmentId);
    assert.doesNotMatch(done,/Action needed|t3-approval:/);
  }
});

test('terminal responses never materialize stale approval controls in any presentation',()=>{
  const state={messages:[],activities:[opened()]};
  for(const mode of ['remove','keep','collapse'] as const)for(const phase of ['interrupted','cancelled','complete'] as const){
    const text=renderInlineTurn(state,'turn',target.threadId,phase,mode,target.environmentId);
    assert.doesNotMatch(text,/Action needed|t3-approval:/);
  }
});

test('closed turns clear only their approvals while stopped sessions clear their abandoned requests',()=>{
  const thread={activities:[opened(),opened('new','later')],session:{status:'running'},latestTurn:{turnId:'turn',state:'interrupted'}};
  assert.deepEqual([...closedThreadApprovals(thread)],[target.requestId]);
  assert.deepEqual([...closedThreadApprovals({...thread,latestTurn:{turnId:'later',state:'running'}})],[]);
  assert.deepEqual([...closedThreadApprovals({...thread,session:{status:'stopped'}})],[target.requestId,'new']);
});

test('stopped-session controls are cleaned after restart and cannot dispatch a stale decision',async()=>{
  let saved:ApprovalRecord[]=[{target,command:{type:'thread.approval.respond',commandId:'old',threadId:target.threadId,requestId:target.requestId,decision:'accept',createdAt:'2026-10-03T14:00:00Z'},uncertain:true}];
  const dispatched:any[]=[];
  const access=async()=>({origin:'https://example',api:async(_path:string,payload?:any)=>{if(payload)dispatched.push(payload);return {thread:{id:target.threadId,activities:[opened()],session:{status:'stopped'},latestTurn:{turnId:'turn',state:'interrupted'}}};}});
  const controller=new ApprovalController(access,{load:()=>saved,save:records=>{saved=structuredClone(records);}},()=> 'new');
  await controller.refresh([target]);
  assert.equal(controller.view(target).status,'resolved');assert.equal(saved[0].command,undefined);assert.equal(saved[0].uncertain,undefined);
  assert.doesNotMatch(clearApprovalControls(renderApproval(pendingApprovals([opened()])[0],target),target),/t3-approval:|Action needed/);
  await controller.submit(target,'accept');assert.deepEqual(dispatched,[]);
  controller.dispose();const restarted=new ApprovalController(access,{load:()=>saved,save:()=>{}},()=> 'new');
  assert.equal(restarted.view(target).status,'resolved');
});

test('a session stopping between approval refresh and command creation prevents dispatch',async()=>{
  let reads=0;const dispatched:any[]=[];
  const controller=new ApprovalController(async()=>({origin:'https://example',api:async(path:string,payload?:any)=>{
    if(payload){dispatched.push(payload);return {};}
    assert.equal(path,'/api/orchestration/threads/original-thread?controlOnly=true');
    return {thread:{id:target.threadId,activities:[opened()],session:{status:++reads===1?'running':'stopped'}}};
  }}),{load:()=>[],save:()=>{}},()=> 'new');
  await controller.refresh([target]);assert.equal(controller.view(target).status,'pending');
  await controller.submit(target,'accept');assert.equal(reads,2);assert.deepEqual(dispatched,[]);assert.equal(controller.view(target).status,'resolved');
});

function harness(){
  let saved:ApprovalRecord[]=[],offline=false,throwDispatch=false,resolveDispatch=false,failSave=false,id=0,reads=0;
  const activities:any[]=[opened()],dispatches:any[]=[],accesses:string[]=[];
  const store={load:()=>structuredClone(saved),save:(records:ApprovalRecord[])=>{if(failSave)throw Error('Storage unavailable');saved=structuredClone(records);}};
  const access=async(environmentId:string)=>{accesses.push(environmentId);return {origin:'https://t3.example',api:async(path:string,payload?:any)=>{
    if(offline)throw Error('Disconnected');
    if(payload){dispatches.push(structuredClone(payload));assert.equal(saved[0].command?.commandId,payload.commandId);if(resolveDispatch)activities.push(resolved());if(throwDispatch)throw Error('Lost acknowledgement');return {};}
    reads++;assert.equal(path,'/api/orchestration/threads/original-thread?controlOnly=true');return {thread:{id:target.threadId,activities}};
  }};};
  const create=()=>new ApprovalController(access,store,()=>`command-${++id}`,()=> '2026-10-03T14:00:00Z');
  return {create,dispatches,accesses,activities,get saved(){return saved;},get reads(){return reads;},offline:(v:boolean)=>{offline=v;},throwDispatch:(v:boolean)=>{throwDispatch=v;},resolveDispatch:(v:boolean)=>{resolveDispatch=v;},failSave:(v:boolean)=>{failSave=v;}};
}

test('refresh never submits; one click persists its decision before dispatch and waits for provider resolution',async()=>{
  const h=harness(),c=h.create();await c.refresh([target,target]);await c.refresh([target]);assert.equal(h.dispatches.length,0);
  await Promise.all([c.submit(target,'accept'),c.submit(target,'accept')]);assert.equal(h.dispatches.length,1);assert.equal(c.view(target).status,'submitting');
  assert.equal(h.dispatches[0].decision,'accept');assert.equal(h.dispatches[0].requestId,target.requestId);assert.equal(h.dispatches[0].threadId,target.threadId);assert.ok(h.accesses.every(id=>id===target.environmentId));
  await c.submit(target,'accept');assert.equal(h.dispatches.length,1,'Acknowledged commands are not resent');
  h.activities.push(resolved());await c.refresh([target]);assert.equal(c.view(target).status,'resolved');assert.equal(h.saved[0].command,undefined);
});

test('lost acknowledgement survives restart; only an explicit retry resends the byte-identical saved decision',async()=>{
  const h=harness(),c=h.create();h.throwDispatch(true);await assert.rejects(c.submit(target,'decline'),/Lost acknowledgement/);
  const bytes=JSON.stringify(h.dispatches[0]);c.dispose();const next=h.create();await next.refresh([target]);assert.equal(h.dispatches.length,1);assert.equal(next.view(target).status,'error');
  await assert.rejects(next.submit(target,'accept'),/saved decision/);assert.equal(h.dispatches.length,1);
  h.throwDispatch(false);h.resolveDispatch(true);await next.submit(target,'decline');assert.equal(JSON.stringify(h.dispatches[1]),bytes);assert.equal(next.view(target).status,'resolved');
});

test('another device resolving, stale IDs, offline reads and failed storage prevent dispatch',async()=>{
  const closed=harness(),other=closed.create();await other.refresh([target]);closed.activities.push(resolved());await other.submit(target,'accept');assert.equal(closed.dispatches.length,0);assert.equal(other.view(target).status,'resolved');
  const h=harness(),c=h.create();await c.refresh([target]);h.offline(true);await assert.rejects(c.submit(target,'accept'),/Disconnected/);assert.equal(h.dispatches.length,0);
  h.offline(false);h.failSave(true);await assert.rejects(c.submit(target,'accept'),/Storage unavailable/);assert.equal(h.dispatches.length,0);
  h.failSave(false);h.activities.splice(0);await assert.rejects(c.submit(target,'accept'),/unavailable/);assert.equal(h.dispatches.length,0);
});

test('file changes use checked decisions and corrupt saved commands stay rejected',async()=>{
  const h=harness();h.activities.splice(0,1,opened(target.requestId,'turn','file-change'));await h.create().submit(target,'accept');assert.equal(h.dispatches.length,1);
  const c=new ApprovalController(async()=>{throw Error('offline');},{load:()=>[{target,command:{type:'thread.turn.start',threadId:'other'} as any}],save:()=>{}},()=> 'new');
  assert.equal(c.record(target).command,undefined);
});

test('resolution during access creation prevents late dispatch',async()=>{
  let accessNumber=0,release!:()=>void;
  const activities:any[]=[opened()],dispatches:any[]=[];
  const c=new ApprovalController(async()=>{
    if(++accessNumber===2)await new Promise<void>(resolve=>{release=resolve;});
    return {origin:'https://example',api:async(_path,payload)=>{if(payload)dispatches.push(payload);return {thread:{id:target.threadId,activities}};}};
  },{load:()=>[],save:()=>{}},()=> 'command');
  const work=c.submit(target,'accept');while(!release)await new Promise(resolve=>setImmediate(resolve));
  activities.push(resolved());await c.refresh([target]);release();await work;
  assert.equal(dispatches.length,0);assert.equal(c.view(target).status,'resolved');
});

test('all approval kinds retain provider choices and do not invent fallback grants',()=>{
 for(const kind of ['command','file-change','file-read','app-permission','app-access','mcp-elicitation']){
  const request=pendingApprovals([{id:kind,turnId:'turn',kind:'approval.requested',summary:'Approval',payload:{requestId:kind,requestKind:kind,options:[{decision:'acceptAlways',label:'Allow remembered scope',warning:'Persistent permission'},{decision:'cancel',label:'Cancel'}]}}])[0];
  const body=renderApproval(request,{environmentId:'environment',threadId:'thread',requestId:kind});
  assert.match(body,/Allow remembered scope/);assert.match(body,/acceptAlways/);assert.doesNotMatch(body,/Always allow this session|\[Approve\]/);
 }
});

test('provider-only remembered permission keeps its retry identity and rejects unavailable choices',async()=>{
 const h=harness();(h.activities[0].payload as any).options=[{decision:'acceptAlways',label:'Remember scope',warning:'Persistent'}];
 const c=h.create();await assert.rejects(c.submit(target,'accept'),/no longer available/);assert.equal(h.dispatches.length,0);
 h.throwDispatch(true);await assert.rejects(c.submit(target,'acceptAlways'),/Lost acknowledgement/);assert.equal(h.dispatches[0].decision,'acceptAlways');
 h.throwDispatch(false);await c.submit(target,'acceptAlways');assert.deepEqual(h.dispatches[1],h.dispatches[0]);
 c.dispose();
});

test('read and submit use ?controlOnly=true through real t3Api without history pagination or tool hydration',async()=>{
  const at='2026-10-09T12:00:00.000Z';
  const httpPaths:string[]=[],rpcTags:string[]=[];
  let requestStatus:'pending'|'resolved'='pending',saved:ApprovalRecord[]=[];
  const omittedTools=Array.from({length:40},(_,i)=>({id:`tool-${i}`,type:'command_execution',runId:'run-1',ordinal:i,status:'completed',outputOmitted:true,updatedAt:at}));
  const approvalItem={id:'approval-item',type:'approval_request',runId:'run-1',ordinal:41,status:'waiting',requestId:target.requestId,requestKind:'command',prompt:'npm test',updatedAt:at};
  const makeWire=()=>({
    snapshotSequence:requestStatus==='pending'?10:11,
    hasMoreHistory:true,
    historyCursor:'older-page-1',
    projection:{
      thread:{id:target.threadId,projectId:'project',runtimeMode:'approval-required'},
      runs:[{id:'run-1',ordinal:1,userMessageId:'prompt',status:'running',requestedAt:at}],
      messages:[{id:'prompt',role:'user',runId:'run-1',text:'Run tests',streaming:false,createdAt:at,createdBy:'agent',senderThreadId:'2c9cb7b6-a4c9-5746-b9b7-bc463c5024fa'}],
      turnItems:[...omittedTools,approvalItem],
      runtimeRequests:[{id:target.requestId,kind:'command',status:requestStatus,responseCapability:{type:'live'}}],
    },
  });
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    rpcTags.push(tag);
    assert.equal(tag,'orchestration.dispatchCommand','control reads must never hydrate tool items');
    assert.equal(payload.type,'runtime-request.respond');
    assert.equal(payload.requestId,target.requestId);
    assert.equal(payload.decision,'accept');
    assert.equal(saved[0]?.command?.commandId,payload.commandId);
    requestStatus='resolved';
    return {ok:true};
  });
  const api=t3Api(async path=>{
    httpPaths.push(path);
    if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
    assert.equal(path,`/api/orchestration/threads/${target.threadId}/bounded?compactTurnItems=1`);
    return makeWire();
  },'https://t3.example',url=>new Socket(url) as any);
  const controller=new ApprovalController(async()=>({origin:'https://t3.example',api}),{load:()=>structuredClone(saved),save:records=>{saved=structuredClone(records);}},()=> 'cmd-1',()=> at);

  await controller.refresh([target]);
  assert.equal(controller.view(target).status,'pending');
  assert.deepEqual(httpPaths,[`/api/orchestration/threads/${target.threadId}/bounded?compactTurnItems=1`]);
  assert.deepEqual(rpcTags,[]);

  httpPaths.length=0;
  await controller.submit(target,'accept');
  assert.equal(controller.view(target).status,'resolved');
  assert.equal(saved[0].command,undefined);
  // 1 pre-dispatch authoritative bounded read + 1 ws-ticket for dispatch + 1 post-dispatch bounded refresh
  assert.deepEqual(httpPaths,[
    `/api/orchestration/threads/${target.threadId}/bounded?compactTurnItems=1`,
    '/api/auth/websocket-ticket',
    `/api/orchestration/threads/${target.threadId}/bounded?compactTurnItems=1`,
  ]);
  assert.deepEqual(rpcTags,['orchestration.dispatchCommand']);
  controller.dispose();
  api.disposeUnaryRpc?.();
});

test('send performs 1 pre-dispatch read and 1 post-dispatch refresh while keeping write-ahead, retry and closed-thread safety',async()=>{
  const h=harness(),c=h.create();
  await c.refresh([target]);
  assert.equal(h.reads,1);

  // First click fails dispatch: 1 pre-dispatch read, 0 post-dispatch read, command retained as uncertain
  h.throwDispatch(true);
  await assert.rejects(c.submit(target,'decline'),/Lost acknowledgement/);
  assert.equal(h.reads,2,'failed send performs exactly 1 pre-dispatch authoritative read');
  assert.equal(h.dispatches.length,1);
  assert.equal(h.saved[0].command?.decision,'decline');
  assert.equal(h.saved[0].uncertain,true);

  // Wrong decision during uncertain retry refuses dispatch and preserves error status
  await assert.rejects(c.submit(target,'accept'),/saved decision/);
  assert.equal(h.reads,3);
  assert.equal(h.dispatches.length,1);
  assert.equal(c.view(target).status,'error');

  // Explicit retry of saved decision: 1 pre-dispatch read + byte-identical dispatch + 1 post-dispatch refresh
  h.throwDispatch(false);
  h.resolveDispatch(true);
  await c.submit(target,'decline');
  assert.equal(h.reads,5,'successful send performs 1 pre-dispatch read + 1 post-dispatch refresh');
  assert.deepEqual(h.dispatches[1],h.dispatches[0]);
  assert.equal(c.view(target).status,'resolved');
  assert.equal(h.saved[0].command,undefined);
  c.dispose();
});

test('aged-out approvals resolve from v2Requests without getting stuck while absence remains unavailable',async()=>{
  const at='2026-10-09T12:00:00.000Z';
  let turnItems:any[]=[{id:'item-1',type:'approval_request',runId:'run-1',ordinal:1,status:'waiting',requestId:target.requestId,requestKind:'command',prompt:'echo ok',updatedAt:at}];
  let runtimeRequests:any[]=[{id:target.requestId,kind:'command',status:'pending',responseCapability:{type:'live'}}];
  let runStatus='running';
  const api=t3Api(async path=>{
    assert.equal(path,`/api/orchestration/threads/${target.threadId}/bounded?compactTurnItems=1`);
    return {
      snapshotSequence:10,
      hasMoreHistory:true,
      historyCursor:'older',
      projection:{
        thread:{id:target.threadId,projectId:'project'},
        runs:[{id:'run-1',ordinal:1,status:runStatus,requestedAt:at}],
        messages:[],
        turnItems,
        runtimeRequests,
      },
    };
  },'https://t3.example',()=>{throw Error('Control read must not open a socket');});

  let saved:ApprovalRecord[]=[];
  const c=new ApprovalController(async()=>({origin:'https://t3.example',api}),{load:()=>structuredClone(saved),save:records=>{saved=structuredClone(records);}},()=> 'cmd');
  await c.refresh([target]);
  assert.equal(c.view(target).status,'pending');

  // Turn item ages out of /bounded while runtimeRequest is still pending: retains prior loaded request
  turnItems=[];
  await c.refresh([target]);
  assert.equal(c.view(target).status,'pending');
  assert.equal(c.view(target).request?.requestId,target.requestId);

  // Runtime request resolves after its turn item aged out of /bounded: resolves cleanly instead of getting stuck unavailable
  runtimeRequests=[{id:target.requestId,kind:'command',status:'resolved',resolvedAt:at,responseCapability:{type:'live'}}];
  await c.refresh([target]);
  assert.equal(c.view(target).status,'resolved');
  assert.equal(saved[0].resolved,true);
  c.dispose();

  // Separate controller: aged-out pending request on a stopped session also resolves cleanly
  runStatus='interrupted';
  runtimeRequests=[{id:target.requestId,kind:'command',status:'pending',responseCapability:{type:'live'}}];
  const stopped=new ApprovalController(async()=>({origin:'https://t3.example',api}),{load:()=>[],save:()=>{}},()=> 'cmd');
  await stopped.refresh([target]);
  assert.equal(stopped.view(target).status,'resolved');
  stopped.dispose();

  // Absence from both activities and v2Requests is NOT treated as resolution
  runStatus='running';
  runtimeRequests=[];
  const absent=new ApprovalController(async()=>({origin:'https://t3.example',api}),{load:()=>[],save:()=>{}},()=> 'cmd');
  await absent.refresh([target]);
  assert.equal(absent.view(target).status,'unavailable');
  assert.equal(absent.record(target).resolved,undefined);
  absent.dispose();
  api.disposeUnaryRpc?.();
});

test('maxAge throttles fresh refreshes while new targets, errors, expired windows and submit still read',async context=>{
  context.mock.timers.enable({apis:['Date']});
  context.mock.timers.setTime(10_000);
  const h=harness(),c=h.create(),other:ApprovalTarget={...target,requestId:'command:456'};
  h.activities.push(opened(other.requestId));

  await c.refresh([target],1000);
  assert.equal(h.reads,1);
  // Within maxAge and fresh: skipped
  context.mock.timers.tick(500);
  await c.refresh([target],1000);
  assert.equal(h.reads,1);
  // New non-fresh target on the same thread bypasses throttle
  await c.refresh([target,other],1000);
  assert.equal(h.reads,2);
  // Now both are fresh within maxAge
  await c.refresh([target,other],1000);
  assert.equal(h.reads,2);
  // Default maxAge=0 always refreshes
  await c.refresh([target]);
  assert.equal(h.reads,3);
  // After maxAge elapses: refreshes again
  context.mock.timers.tick(1000);
  await c.refresh([target],1000);
  assert.equal(h.reads,4);
  // Failed read marks fresh=false so next maxAge refresh retries immediately
  h.offline(true);
  await c.refresh([target]);
  assert.equal(c.view(target).fresh,false);
  h.offline(false);
  await c.refresh([target],1000);
  assert.equal(h.reads,5);
  assert.equal(c.view(target).status,'pending');
  // submit() always performs a fresh authoritative read even inside maxAge
  await c.submit(target,'accept');
  assert.equal(h.reads,7,'1 pre-dispatch fresh read + 1 post-dispatch fresh read');
  c.dispose();
});

test('observe updates approvals live, enforces snapshotSequence monotonicity, throttles polls and stays fail-safe',async context=>{
  context.mock.timers.enable({apis:['Date']});
  context.mock.timers.setTime(50_000);
  const h=harness(),c=h.create();
  let notifications=0;
  c.subscribe(()=>{notifications++;});

  // Unrelated / empty activities do not notify or throttle
  c.observe(target.environmentId,target.threadId,[],10);
  c.observe(target.environmentId,target.threadId,[{id:'msg',kind:'tool.completed',summary:'Done',turnId:'turn',payload:{requestId:target.requestId}}],11);
  assert.equal(notifications,0);
  assert.equal(c.view(target).status,'loading');

  // Live pending approval populates view and satisfies maxAge
  c.observe(target.environmentId,target.threadId,[opened()],12);
  assert.equal(c.view(target).status,'pending');
  assert.equal(c.view(target).fresh,true);
  assert.equal(notifications,1);
  await c.refresh([target],1000);
  assert.equal(h.reads,0,'recent observe satisfies maxAge refresh');

  // Storage failure during observe resolution is fail-safe and retried on next refresh
  h.failSave(true);
  assert.doesNotThrow(()=>c.observe(target.environmentId,target.threadId,[opened(),resolved()],15));
  assert.equal(c.view(target).status,'resolved');
  assert.equal(h.saved.length,0);
  // Stale sequence cannot resurrect or revert a resolved approval
  c.observe(target.environmentId,target.threadId,[opened()],14);
  assert.equal(c.view(target).status,'resolved');
  // Next refresh retries persistence cleanly once storage recovers
  h.failSave(false);
  h.activities.push(resolved());
  await c.refresh([target],1000);
  assert.equal(h.reads,1,'failed persist inside observe does not throttle follow-up refresh');
  assert.equal(h.saved[0].resolved,true);

  // observe after dispose is a safe no-op
  const beforeDispose=notifications;
  c.dispose();
  assert.doesNotThrow(()=>c.observe(target.environmentId,target.threadId,[opened('after-dispose')],20));
  assert.equal(notifications,beforeDispose);
});

test('concurrent refreshes share one control read including a target added mid-flight',async()=>{
  let reads=0,release!:(value:any)=>void,entered!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const other:ApprovalTarget={...target,requestId:'command:second'};
  const c=new ApprovalController(async()=>({origin:'https://t3.example',api:async path=>{
    assert.equal(path,'/api/orchestration/threads/original-thread?controlOnly=true');
    reads++;
    return new Promise(resolve=>{release=resolve;entered();});
  }}),{load:()=>[],save:()=>{}},()=> 'cmd');
  const first=c.refresh([target]);
  await started;
  const second=c.refresh([other]);
  release({thread:{id:target.threadId,activities:[opened(),opened(other.requestId)]}});
  await Promise.all([first,second]);
  assert.equal(reads,1);
  assert.equal(c.view(target).status,'pending');
  assert.equal(c.view(other).status,'pending');
  c.dispose();
});
