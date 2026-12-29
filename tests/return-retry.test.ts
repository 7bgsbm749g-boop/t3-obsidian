import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {jsonHttp} from '../src/connection/direct';
import {ReturnRetry,RETURN_PAUSES_MS,SILENT_WAIT_MS,WAITING_LIFETIME_MS,WAITING_STARTS,awaitsDelivery,possiblySent} from '../src/connection/return-retry';
import {T3HttpError} from '../src/conversations/thread-access-cache';
import {T3RpcError} from '../src/connection/t3-rpc';
import {SignInRequiredError} from '../src/connection/sign-in-state';
import type {Request} from '../src/app/bridge';

const lost=()=>Error('Synthetic lost connection');
function fixture(enabled=true){
  const page={hidden:false},retry=new ReturnRetry(()=>enabled,()=>page.hidden);
  const show=(visible:boolean)=>{page.hidden=!visible;retry.visibilityChanged();};
  /** Fails until `failures` runs out, and leaves Obsidian during the first attempt when `leave` is set. */
  const step=(failures:number,leave=true,error:()=>Error=lost)=>{
    const calls={count:0};
    return {calls,run:async()=>{if(!calls.count++&&leave)show(false);if(calls.count<=failures)throw error();return 'sent';}};
  };
  return {retry,show,step};
}
const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
async function withTimers(run:(advance:(ms:number)=>Promise<void>)=>Promise<void>){
  mock.timers.enable({apis:['setTimeout']});
  try{await run(async ms=>{await settle();mock.timers.tick(ms);await settle();});}finally{mock.timers.reset();}
}

test('a step that lost its connection in the background runs again after Obsidian opens',()=>withTimers(async advance=>{
  const {retry,show,step}=fixture(),{calls,run}=step(1),work=retry.run(run);
  await advance(60*60_000);assert.equal(calls.count,1,'Nothing runs while Obsidian is away');
  show(true);await advance(RETURN_PAUSES_MS[0]);
  assert.equal(await work,'sent');assert.equal(calls.count,2);
}));

test('a failure that shows only after the return also runs again',()=>withTimers(async advance=>{
  const {retry,show}=fixture();let count=0;
  const work=retry.run(async()=>{if(!count++){show(false);show(true);throw lost();}return 'sent';});
  await advance(RETURN_PAUSES_MS[0]);assert.equal(await work,'sent');assert.equal(count,2);
}));

test('without a connection after the return, the last failure is reported after three more attempts',()=>withTimers(async advance=>{
  const {retry,show,step}=fixture(),{calls,run}=step(Infinity),failed=assert.rejects(retry.run(run),/Synthetic lost connection/);
  await advance(0);show(true);
  for(const pause of RETURN_PAUSES_MS)await advance(pause);
  await failed;assert.equal(calls.count,1+RETURN_PAUSES_MS.length);
}));

test('leaving again during the pause waits for the next return',()=>withTimers(async advance=>{
  const {retry,show,step}=fixture(),{calls,run}=step(1),work=retry.run(run);
  await advance(0);show(true);await advance(1);show(false);await advance(RETURN_PAUSES_MS[0]);
  assert.equal(calls.count,1);
  show(true);await advance(RETURN_PAUSES_MS[0]);assert.equal(await work,'sent');
}));

test('a failure in the foreground, on a desktop or after a refusal by the step is final',async()=>{
  for(const [enabled,leave,repeatable] of [[true,false,true],[false,true,true],[true,true,false]] as const){
    const {retry,step}=fixture(enabled),{calls,run}=step(1,leave);
    await assert.rejects(retry.run(run,()=>repeatable),/Synthetic lost connection/);assert.equal(calls.count,1);
  }
});

test('an answer of T3 or its sign-in is never asked for again',async()=>{
  for(const error of [()=>new T3HttpError(403,'Synthetic refusal'),()=>new T3RpcError('OrchestrationV2ThreadLaunchError'),()=>new SignInRequiredError()]){
    const {retry,step}=fixture(),{calls,run}=step(1,true,error);
    await assert.rejects(retry.run(run));assert.equal(calls.count,1);
  }
});

test('unload ends a waiting step with its failure',async()=>{
  const {retry,step}=fixture(),{calls,run}=step(1),failed=assert.rejects(retry.run(run),/Synthetic lost connection/);
  await settle();retry.dispose();await failed;assert.equal(calls.count,1);
});

test('a recent message without an answer is finished by the plugin, in every state that T3 can settle',()=>{
  const now=Date.now(),request:Request={id:'id',project:{id:'p',title:'P',workspaceRoot:'/'},title:'Note',prompt:'Send',connection:{transport:'direct',host:'direct'},requestedAt:now-60_000};
  const steering={jobId:'job',input:{messageId:'message',text:'Send'}},follow={jobId:'job',previousMessageId:'previous',messageId:'message'};
  const prepared={phase:'prepared'},dispatched={phase:'prepared',dispatched:true},awaits=(change:object)=>awaitsDelivery({...request,...change} as Request,now);
  for(const change of [{},{directPlan:prepared},{directPlan:dispatched},{directPlan:dispatched,inlineSteering:steering},{directPlan:dispatched,inlineFollow:follow},{starts:WAITING_STARTS}])
    assert.equal(awaits(change),true,JSON.stringify(change));
  for(const change of [{acceptedThreadId:'thread'},{directPlan:{phase:'started',turn:{threadId:'thread'}}},{cleanupOnly:true},{agentCommand:{id:'command'}},{directPlan:dispatched,inlineAgentPath:'Note.md'},{inlineSteering:steering},{inlineFollow:follow},{connection:{transport:'https',host:'old'}},{requestedAt:undefined},{directPlan:prepared,requestedAt:undefined},{requestedAt:now-WAITING_LIFETIME_MS},{starts:WAITING_STARTS+1}])
    assert.equal(awaits(change),false,JSON.stringify(change));
  assert.deepEqual([{},{directPlan:prepared},{directPlan:dispatched},{directPlan:prepared,requestedAt:undefined}].map(change=>possiblySent({...request,...change} as Request)),[false,false,true,true]);
});

/** A machine that leaves the first request of each address without an answer. */
function silentMachine(){
  const requests:string[]=[],ended:string[]=[];
  const fetcher=(input:RequestInfo|URL,options?:RequestInit)=>{
    const url=String(input),signal=options!.signal!;
    const first=!requests.includes(url);requests.push(url);
    if(!first)return Promise.resolve(new Response('{"answer":true}'));
    return new Promise<Response>((_,reject)=>signal.addEventListener('abort',()=>{ended.push(url);reject(signal.reason);}));
  };
  return {requests,ended,read:(url:string,options:RequestInit={})=>jsonHttp(url,options,fetcher)};
}
test('a read that stays silent after the return ends, and its step starts again',()=>withTimers(async advance=>{
  const {retry,show}=fixture(),{requests,read}=silentMachine(),work=retry.run(()=>read('https://t3.example/shell'));
  show(false);await advance(60_000);show(true);await advance(SILENT_WAIT_MS-1);assert.equal(requests.length,1);
  await advance(1);await advance(RETURN_PAUSES_MS[0]);
  assert.deepEqual(await work,{answer:true});assert.equal(requests.length,2);
}));
test('a send that starts after the return does not wait for a read from before the absence',()=>withTimers(async advance=>{
  for(const pause of [0,SILENT_WAIT_MS]){
    const {retry,show}=fixture(),{requests,read}=silentMachine(),open=()=>read('https://t3.example/session');
    let shared:Promise<unknown>|undefined=open();shared.catch(()=>{shared=undefined;});
    show(false);show(true);await advance(pause);
    const work=retry.run(()=>shared??open());
    await advance(SILENT_WAIT_MS);await advance(RETURN_PAUSES_MS[0]);
    assert.deepEqual(await work,{answer:true});assert.equal(requests.length,2);
  }
}));
test('a silent read without a send, a desktop read and a command are left alone after a return',()=>withTimers(async advance=>{
  for(const [enabled,sending,options] of [[true,false,{}],[false,true,{}],[true,true,{method:'POST',body:'{}'}]] as Array<[boolean,boolean,RequestInit]>){
    const {retry,show}=fixture(enabled),{ended,read}=silentMachine(),owner=new AbortController(),request=()=>read('https://t3.example/any',{...options,signal:owner.signal});
    const work=sending?retry.run(request):request();work.catch(()=>{});
    show(false);show(true);await advance(10*SILENT_WAIT_MS);
    assert.deepEqual(ended,[]);retry.dispose();owner.abort();await assert.rejects(work);
  }
}));
test('a read that receives data after the return is left alone',()=>withTimers(async advance=>{
  const {retry,show}=fixture();let push!:(part:string)=>void,close!:()=>void,requests=0;
  const body=new ReadableStream({start(stream){push=part=>stream.enqueue(new TextEncoder().encode(part));close=()=>stream.close();}});
  const work=retry.run(()=>jsonHttp('https://t3.example/large',{},async()=>{requests++;return new Response(body);}));
  push('{"parts":');show(false);show(true);await advance(SILENT_WAIT_MS-1);push('[1,');await advance(10*SILENT_WAIT_MS);
  push('2]}');close();assert.deepEqual(await work,{parts:[1,2]});assert.equal(requests,1);
}));
