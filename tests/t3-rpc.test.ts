import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectT3Rpc,type T3Api} from '../src/connection/t3-rpc';

const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fixture(){
  let closes=0;const requests:any[]=[];
  const emit=(frame:any)=>ws.onmessage?.({data:JSON.stringify(frame)});
  const ws:any={readyState:1,send:(raw:string)=>{requests.push(JSON.parse(raw));},close:()=>{closes++;ws.onclose?.();}};
  const open=(observe?:T3Api['trackConnection'])=>connectT3Rpc(Object.assign(async()=>({ticket:'synthetic-only'}),{trackConnection:observe}),'https://synthetic.example',()=>{queueMicrotask(()=>ws.onopen?.());return ws;});
  return {open,requests,emit,setReadyState:(state:number)=>{ws.readyState=state;},reply:(id:string,value:any)=>emit({_tag:'Exit',requestId:id,exit:{_tag:'Success',value}}),closes:()=>closes};
}

test('elapsed time does not fail a silent open socket or its pending requests',async({mock})=>{
 mock.timers.enable({apis:['Date','setTimeout','setInterval']});
 const h=fixture(),seen:Array<{readonly closed:boolean}>=[],rpc=await h.open(connection=>seen.push(connection));
 const pending=rpc.call('projects.readFile',{});await flush();mock.timers.tick(150_000);await flush();
 assert.equal(rpc.closed,false);assert.equal(seen[0].closed,false);assert.equal(h.closes(),0);
 h.reply('1','late result');assert.equal(await pending,'late result');rpc.close();
});

test('unary final replies above the former 4 MB and 8 MB limits remain readable',async()=>{
 const h=fixture(),rpc=await h.open();const accepted=rpc.call('orchestration.getTurnItem',{threadId:'thread',itemId:'item'});h.reply('1',{text:'x'.repeat(4_100_000)});const value=await accepted;assert.ok(value&&typeof value==='object'&&'text' in value&&typeof value.text==='string');assert.equal(value.text.length,4_100_000);
 const large=rpc.call('orchestration.getTurnItem',{threadId:'thread',itemId:'large'});h.reply('2',{text:'x'.repeat(8_000_001)});assert.equal((await large as {text:string}).text.length,8_000_001);assert.equal(rpc.closed,false);rpc.close();
});

test('a slow request survives while independent requests finish and a real close fails pending work',async({mock})=>{
 mock.timers.enable({apis:['Date','setTimeout','setInterval']});
 const h=fixture(),rpc=await h.open(),slow=rpc.call('projects.readFile',{});await flush();
 const fast=rpc.call('projects.writeFile',{});await flush();h.reply('2',{saved:true});assert.deepEqual(await fast,{saved:true});
 mock.timers.tick(150_000);await flush();assert.equal(rpc.closed,false);h.reply('1','late');assert.equal(await slow,'late');
 const stopped=rpc.call('projects.readFile',{});await flush();const rejected=assert.rejects(stopped,/closed/);rpc.close();await rejected;
 assert.equal(rpc.closed,true);assert.equal(h.closes(),1);
});

test('permission failures remain actionable without closing the connection',async()=>{
 const h=fixture(),rpc=await h.open();
 for(const [index,[method,permission,message]] of ([['server.updateSettings','providers:manage','MCP setup'],['projects.writeFile','filesystem:write','write access']] as const).entries()){
  const rejected=assert.rejects(rpc.call(method,{}),(error:any)=>error.requiredPermission===permission&&error.rpcMethod===method&&error.message.includes(message));
  h.emit({_tag:'Exit',requestId:String(index+1),exit:{_tag:'Failure',cause:[{_tag:'Fail',error:{_tag:'EnvironmentAuthorizationError',requiredPermission:permission}}]}});
  await rejected;
 }
 assert.equal(rpc.closed,false);rpc.close();
});

test('only the matching disabled-provider launch response proves pre-creation rejection',async()=>{
 const h=fixture(),rpc=await h.open();
 for(const [index,message] of ['Provider instance "codex" is disabled for project project.','Failed to launch thread'].entries()){
   const pending=rpc.call('orchestration.launchThread',{projectId:'project',modelSelection:{instanceId:'codex'}});
   const rejected=assert.rejects(pending,(error:any)=>error.launchRefused===(index===0));
   h.emit({_tag:'Exit',requestId:String(index+1),exit:{_tag:'Failure',cause:[{_tag:'Fail',error:{_tag:'OrchestrationV2ThreadLaunchError',message}}]}});
   await rejected;
 }
 rpc.close();
});

test('a socket closing before its close event cannot mark an RPC as transmitted',async()=>{
 const h=fixture(),rpc=await h.open();
 h.setReadyState(2);
 await assert.rejects(rpc.call('orchestration.launchThread',{},()=>assert.fail('The frame was not transmitted')),/closed/);
 assert.equal(h.requests.length,0);
 assert.equal(rpc.closed,true);
});
