import {test} from 'node:test';
import assert from 'node:assert/strict';
import {T3RpcError} from '../src/connection/t3-rpc';
import {FULL_THREAD_LIST,RECENT_THREAD_LIST,readListWithThread,readThreadRows,supportsRecentThreads} from '../src/connection/thread-list';

const older={counts:[{projectId:'project',count:2}]};
function fixture(shells:Record<string,unknown>,families:Record<string,unknown[]>={}){
 const paths:string[]=[],asked:string[]=[];let leases=0,active=0,widest=0;
 const api=Object.assign(async(path:string)=>{paths.push(path);const shell=shells[path];if(!shell)throw Error('Unexpected read '+path);return shell;},{acquireUnaryRpc:async()=>{leases++;return {closed:false,close(){leases--;},call:async(tag:string,payload:any)=>{
  assert.equal(tag,'orchestration.getThreadFamily');asked.push(payload.threadId);widest=Math.max(widest,++active);await new Promise(resolve=>setImmediate(resolve));active--;
  const threads=families[payload.threadId];if(!threads)throw Error('offline');return {threads};
 }};}});
 return {access:{api,origin:'https://synthetic'},paths,asked,leases:()=>leases,widest:()=>widest};
}

test('only a machine that advertises both forms receives a request for recent threads',()=>{
 assert.equal(supportsRecentThreads({capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}),true);
 for(const descriptor of [undefined,{},{capabilities:{shellThreadFamilies:true}},{capabilities:{shellOlderSettled:true}},{capabilities:{shellThreadFamilies:'true',shellOlderSettled:true}}])assert.equal(supportsRecentThreads(descriptor),false);
});

test('exact rows need one read for a whole family, omit unknown threads and return the connection',async()=>{
 const family=[{id:'root'},{id:'child-a'},{id:'child-b'},{id:'unrequested'}],ids=['child-a','one','two','three','child-b','root','archived'];
 const h=fixture({},{'child-a':family,'child-b':family,root:family,one:[{id:'one'}],two:[{id:'two'}],three:[{id:'three'}],archived:[]});
 assert.deepEqual((await readThreadRows(h.access,ids)).map(row=>row.id).sort(),['child-a','child-b','one','root','three','two']);
 assert.deepEqual(h.asked,['child-a','one','two','three','archived']);assert.equal(h.widest(),2);assert.equal(h.leases(),0);
 assert.deepEqual(await readThreadRows(h.access,[]),[]);
 await assert.rejects(readThreadRows(h.access,['unreachable']),/offline/);assert.equal(h.leases(),0);assert.deepEqual(h.paths,[]);
});

test('a thread that T3 cannot read does not end the read of the others',async()=>{
 const refused:string[]=[],h=fixture({},{root:[{id:'root'},{id:'child'}],other:[{id:'other'}]}),rpc=await h.access.api.acquireUnaryRpc();
 let failure:Error=new T3RpcError('OrchestrationV2GetShellSnapshotError'),closed=false;
 h.access.api.acquireUnaryRpc=async()=>({get closed(){return closed;},close(){},call:async(tag:string,payload:any)=>{if(['child','broken'].includes(payload.threadId))throw failure;return rpc.call(tag,payload);}});
 const read=(report?:(id:string)=>void)=>readThreadRows(h.access,['child','broken','root','other'],undefined,report);
 assert.deepEqual((await read(id=>refused.push(id))).map(row=>row.id).sort(),['child','other','root']);assert.deepEqual(refused,['broken'],'A family read can still give a refused thread');
 await assert.rejects(read(),T3RpcError);
 closed=true;failure=Error('The connection closed');await assert.rejects(read(id=>refused.push(id)),/connection closed/);assert.deepEqual(refused,['broken']);
});
test('a thread that T3 answers late or wrongly does not end the read of the others, and a silent machine is asked no more',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});const settle=async()=>{for(let n=0;n<40;n++)await Promise.resolve();};
 const asked:string[]=[],refused:string[]=[],ids=['silent','wrong','one','two'];let machine='slow';
 const api=Object.assign(async()=>({}),{acquireUnaryRpc:async()=>({closed:false,close(){},call:async(_tag:string,{threadId}:any)=>{asked.push(threadId);return threadId==='silent'||machine==='silent'?new Promise<never>(()=>{}):threadId==='wrong'?{}:{threads:[{id:threadId}]};}})});
 const read=async()=>{asked.length=refused.length=0;const work=readThreadRows({api,origin:'https://synthetic'},ids,undefined,id=>refused.push(id));await settle();context.mock.timers.tick(15_000);return (await work).map(row=>row.id);};
 assert.deepEqual(await read(),['one','two']);assert.deepEqual(refused.sort(),['silent','wrong']);
 machine='silent';assert.deepEqual(await read(),[]);assert.deepEqual(asked,['silent','wrong']);assert.deepEqual(refused.sort(),[...ids].sort());
});
test('an exact read that gets no answer ends after a time limit and returns the connection',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});const settle=async()=>{for(let n=0;n<20;n++)await Promise.resolve();};
 for(const silent of ['open','call']){
  let closed=0,failure:Error|undefined;const api=Object.assign(async()=>({}),{acquireUnaryRpc:()=>silent==='open'?new Promise<never>(()=>{}):Promise.resolve({closed:false,close(){closed++;},call:()=>new Promise<never>(()=>{})})});
  const work=readThreadRows({api,origin:'https://synthetic'},['thread']).catch((error:Error)=>{failure=error;});
  await settle();context.mock.timers.tick(14_999);await settle();assert.equal(failure,undefined);
  context.mock.timers.tick(1);await work;assert.match(failure!.message,/took too long/);assert.equal(closed,silent==='call'?1:0);
 }
});
test('exact rows have the same form as the rows of a list',async()=>{
 const row={id:'thread',activeRunId:'run',status:'running',activityRunStatus:'running',latestRunId:'run',pendingRuntimeRequest:{kind:'user_input'},pendingBackgroundTasks:[{}]};
 const exact=fixture({},{thread:[row]}),full=fixture({[FULL_THREAD_LIST]:{threads:[row]}}),many=Array.from({length:64},(_,index)=>'absent-'+index);
 for(const rows of [await readThreadRows(exact.access,['thread']),await readThreadRows(full.access,['thread',...many])]){
  const [found]=rows as any[];assert.equal(rows.length,1);
  assert.deepEqual([found.session.status,found.latestTurn.turnId,found.hasPendingUserInput,found.backgroundLiveness],['running','run',true,true]);
 }
});
test('many exact rows come from one full list',async()=>{
 const ids=Array.from({length:65},(_,index)=>'thread-'+index),h=fixture({[FULL_THREAD_LIST]:{threads:[...ids,'other'].map(id=>({id}))}});
 assert.deepEqual((await readThreadRows(h.access,ids)).map(row=>row.id),ids);assert.deepEqual(h.paths,[FULL_THREAD_LIST]);assert.deepEqual(h.asked,[]);
});
test('servers without shellThreadFamilies fall back to the full list without calling getThreadFamily',async()=>{
 const row={id:'settled',activeRunId:null,status:'completed',settledOverride:'settled'},h=fixture({[FULL_THREAD_LIST]:{threads:[row,{id:'other'}]}});
 const rows=await readThreadRows(h.access,['settled'],undefined,undefined,false);
 assert.deepEqual(rows.map(r=>r.id),['settled']);assert.deepEqual(h.paths,[FULL_THREAD_LIST]);assert.deepEqual(h.asked,[]);assert.equal(h.leases(),0);
});

test('a list with one exact thread reads only what the recent list leaves out',async()=>{
 const projects=[{id:'project'}],h=fixture({[RECENT_THREAD_LIST]:{projects,threads:[{id:'recent'}],olderSettled:older}},{settled:[{id:'settled'},{id:'sibling'}],archived:[]});
 assert.deepEqual(await readListWithThread(h.access,'recent'),{projects,threads:[{id:'recent'}],olderSettled:older});assert.deepEqual(h.asked,[]);
 assert.deepEqual(await readListWithThread(h.access,'settled'),{projects,threads:[{id:'recent'},{id:'settled'}],olderSettled:older});
 assert.deepEqual(await readListWithThread(h.access,'archived'),{projects,threads:[{id:'recent'}],olderSettled:older});
 assert.deepEqual(h.asked,['settled','archived']);assert.ok(h.paths.every(path=>path===RECENT_THREAD_LIST));
});

test('a complete list from an older machine needs no exact read',async()=>{
 const shell={projects:[],threads:[{id:'other'}]},h=fixture({[RECENT_THREAD_LIST]:shell});
 assert.equal(await readListWithThread(h.access,'missing'),shell);assert.deepEqual(h.asked,[]);
});
