import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compactResponseBinding,loadResponseBindingData,mergeResponseBindingData,updateResponseBindingData,responseBindingRequests,completeResponseBinding} from '../src/responses/response-binding-data';
import type {ResponseRequest} from '../src/responses/response-model';
import {selectionAnchor} from '../src/conversations/inline-thread';

const request=():ResponseRequest=>({version:4,localOnly:true,nativeProjection:true,responseContainer:true,id:randomUUID(),initialOwner:randomUUID(),vaultId:'vault',notePath:'A.md',host:{environmentId:'env',workspaceRoot:'/synthetic',directory:'.obsidian/t3-code/inline/v1'},threadId:randomUUID(),messageId:randomUUID(),projectId:randomUUID(),threadEnvironmentId:'env',initialHash:'0'.repeat(64),createdAt:'2026-10-15T00:00:00Z'});
test('multiple steering source anchors and their originating response survive settings recovery',()=>{
  const a=request(),source='One steer. Two steer.',selections=[selectionAnchor(source,'One steer.',0,10),selectionAnchor(source,'Two steer.',11,21)];
  a.localSteering=[{messageId:randomUUID(),text:source,before:[],selections,sourceResponseId:a.id}];
  const saved=loadResponseBindingData(JSON.parse(JSON.stringify(updateResponseBindingData({},a,'A',1))));
  assert.deepEqual(saved[a.id].request.localSteering,a.localSteering);
});
test('independent settings records merge in either arrival order and survive stale whole-file replacement',()=>{
  const a=request(),b=request(),left=updateResponseBindingData({},a,'A',1),right=updateResponseBindingData({},b,'B',1);
  const merged=mergeResponseBindingData(left,right);assert.deepEqual(merged,mergeResponseBindingData(right,left));assert.equal(Object.keys(merged).length,2);
  assert.deepEqual(mergeResponseBindingData(merged,right),merged);assert.equal(responseBindingRequests(merged),responseBindingRequests(merged));
});
test('record changes have monotonic revisions and deterministic concurrent selection',()=>{
  const a=request(),base=updateResponseBindingData({},a,'A',10),same=updateResponseBindingData(base,a,'A',10);assert.equal(same,base);
  const left=updateResponseBindingData(base,{...a,threadTitle:'Left'},'A',0),right=updateResponseBindingData(base,{...a,threadTitle:'Right'},'B',0);
  assert.equal(left[a.id].clock,11);assert.deepEqual(mergeResponseBindingData(left,right),mergeResponseBindingData(right,left));assert.equal(mergeResponseBindingData(left,right)[a.id].request.threadTitle,'Right');
});
test('shared records exclude stream checkpoints, generated prose and unrecognised fields',()=>{
  const a=request();a.localResume={incoming:[{messageId:randomUUID(),text:'input',before:[{id:'a',role:'assistant',turnId:'turn',streaming:false,text:'PRIVATE STREAM'}]}]};
  a.localSteering=[{messageId:randomUUID(),text:'User steering',before:[{id:'b',role:'assistant',turnId:'turn',streaming:false,text:'PRIVATE STREAM'}]}];
  const compact=compactResponseBinding({...a,body:'PRIVATE FINAL',credential:'SECRET'} as any);
  assert.equal(compact.localResume,undefined);assert.equal(compact.localSteering![0].text,'User steering');assert.deepEqual(compact.localSteering![0].before,[]);
  assert.doesNotMatch(JSON.stringify(compact),/PRIVATE|SECRET|credential/);
});
test('invalid settings entries cannot route a response',()=>{
  const a=request(),valid=updateResponseBindingData({},a,'A',1);
  assert.equal(Object.keys(loadResponseBindingData(valid)).length,1);
  for(const value of [{...valid[a.id],clock:-1},{...valid[a.id],request:{...a,localOnly:false}},{...valid[a.id],request:{...a,notePath:'../Outside.md'}}])assert.deepEqual(loadResponseBindingData({[a.id]:value}),{});
  assert.deepEqual(loadResponseBindingData({[randomUUID()]:valid[a.id]}),{});
});
test('a terminal receipt survives stale settings arrival but never follows another run binding',()=>{
  const a=request(),initial=updateResponseBindingData({},a,'A',1),done=completeResponseBinding(initial,a,'turn','a'.repeat(64),'B');
  assert.deepEqual(mergeResponseBindingData(done,initial),mergeResponseBindingData(initial,done));
  assert.equal(mergeResponseBindingData(done,initial)[a.id].completion?.turnId,'turn');
  const changed=updateResponseBindingData(done,{...a,localMessageId:randomUUID()},'A',Date.now()+1000);
  assert.equal(changed[a.id].completion,undefined);assert.equal(mergeResponseBindingData(done,changed)[a.id].completion,undefined);
  const moved=updateResponseBindingData(done,{...a,notePath:'Renamed.md'},'A',Date.now()+1000);
  assert.equal(moved[a.id].completion?.turnId,'turn');
});
test('unchanged validated request references survive unrelated registry updates',()=>{
  const a=request(),initial=updateResponseBindingData({},a,'A',1),next=updateResponseBindingData(initial,request(),'B',2);
  assert.equal(loadResponseBindingData(next)[a.id].request,initial[a.id].request);
});
test('terminal receipts contain metadata only and cannot replace a newer routing choice',()=>{
  const a=request(),initial=updateResponseBindingData({},a,'A',1),done=completeResponseBinding(initial,a,'turn','a'.repeat(64),'B');
  const dirty=structuredClone(done);Object.assign(dirty[a.id].completion!,{body:'PRIVATE FINAL',token:'SECRET'});
  assert.doesNotMatch(JSON.stringify(loadResponseBindingData(dirty)),/PRIVATE FINAL|SECRET|token/);
  const moved=updateResponseBindingData(initial,{...a,notePath:'Moved.md'},'A',2);
  assert.equal(completeResponseBinding(moved,a,'turn','a'.repeat(64),'B')[a.id].request.notePath,'Moved.md');
  const different=updateResponseBindingData(initial,{...a,localMessageId:randomUUID()},'A',2);
  assert.equal(completeResponseBinding(different,a,'turn','a'.repeat(64),'B'),different);
});
test('validated replicas are deeply frozen while untrusted clones still strip forbidden fields and reject invalid flags',()=>{
  const a=request();
  const done=completeResponseBinding(updateResponseBindingData({},a,'A',1),a,'turn-1','a'.repeat(64),'A');
  const loaded=loadResponseBindingData(done);
  assert.equal(Object.isFrozen(loaded),true);
  assert.equal(Object.isFrozen(loaded[a.id]),true);
  assert.equal(Object.isFrozen(loaded[a.id].request),true);
  assert.equal(Object.isFrozen(loaded[a.id].request.host),true);
  assert.equal(Object.isFrozen(loaded[a.id].completion),true);
  assert.throws(()=>{loaded[a.id].clock=999;},TypeError);
  assert.throws(()=>{loaded[a.id].request.notePath='Hijacked.md';},TypeError);

  // Untrusted clones merged alongside a frozen replica still undergo full validation and compaction.
  const untrusted=structuredClone(loaded) as any;
  const newerClock=loaded[a.id].clock+1;
  untrusted[a.id].clock=newerClock;
  untrusted[a.id].request.body='PRIVATE FINAL';
  untrusted[a.id].request.credential='SECRET';
  untrusted[a.id].completion.token='LEAK';
  const badVersion=structuredClone(loaded[a.id]) as any;
  const badId=randomUUID();badVersion.request.id=badId;badVersion.request.version=3;
  const badContainer=structuredClone(loaded[a.id]) as any;
  const badId2=randomUUID();badContainer.request.id=badId2;badContainer.request.responseContainer=false;
  const badProj=structuredClone(loaded[a.id]) as any;
  const badId3=randomUUID();badProj.request.id=badId3;badProj.request.nativeProjection=false;
  untrusted[badId]=badVersion;untrusted[badId2]=badContainer;untrusted[badId3]=badProj;

  const merged=mergeResponseBindingData(loaded,untrusted);
  assert.deepEqual(Object.keys(merged),[a.id]);
  assert.equal(merged[a.id].clock,newerClock);
  assert.doesNotMatch(JSON.stringify(merged),/PRIVATE FINAL|SECRET|credential|token|LEAK/);
});
test('frozen internal replicas preserve CRDT commutativity, associativity, idempotency, and tie-breaking',()=>{
  const a=request(),b=request(),c=request();
  const baseA=loadResponseBindingData(updateResponseBindingData({},a,'actor-1',10));
  const tieLeft=loadResponseBindingData(updateResponseBindingData({}, {...a,threadTitle:'Alpha'},'actor-1',10));
  const tieRight=loadResponseBindingData(updateResponseBindingData({}, {...a,threadTitle:'Zeta'},'actor-1',10));
  // Equal clock & equal actor: canonical(request) breaks ties deterministically in both orders.
  const ab=mergeResponseBindingData(tieLeft,tieRight),ba=mergeResponseBindingData(tieRight,tieLeft);
  assert.deepEqual(ab,ba);
  assert.equal(ab[a.id].request.threadTitle,'Zeta');
  // Idempotency returns identical replica reference when already sorted and unchanged.
  assert.equal(mergeResponseBindingData(ab,ab),ab);
  assert.equal(mergeResponseBindingData(ab,tieLeft),ab);

  // Equal clock, actor, request with differing valid completion receipts: deterministic tie-break.
  const comp1=completeResponseBinding(baseA,a,'turn-a','1'.repeat(64),'actor-1');
  const comp2=completeResponseBinding(baseA,a,'turn-z','9'.repeat(64),'actor-1');
  // Force same clock on both completions via unfrozen clone so completion tie-breaker runs.
  const c1=structuredClone(comp1),c2=structuredClone(comp2);
  c1[a.id].clock=20;c2[a.id].clock=20;
  const m12=mergeResponseBindingData(loadResponseBindingData(c1),loadResponseBindingData(c2));
  const m21=mergeResponseBindingData(loadResponseBindingData(c2),loadResponseBindingData(c1));
  assert.deepEqual(m12,m21);
  assert.equal(m12[a.id].completion?.turnId,'turn-z');

  // Associativity across 3 replicas with overlapping and distinct bindings.
  const r1=mergeResponseBindingData(baseA,updateResponseBindingData({},b,'B',5));
  const r2=mergeResponseBindingData(updateResponseBindingData({},b,'B',6),updateResponseBindingData({},c,'C',7));
  const r3=mergeResponseBindingData(tieRight,updateResponseBindingData({},c,'C',4));
  assert.deepEqual(mergeResponseBindingData(mergeResponseBindingData(r1,r2),r3),mergeResponseBindingData(r1,mergeResponseBindingData(r2,r3)));
  assert.deepEqual(mergeResponseBindingData(r1,r2,r3),mergeResponseBindingData(r3,r2,r1));
});
