import {test} from 'node:test';
import assert from 'node:assert/strict';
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

test('many exact rows come from one full list',async()=>{
 const ids=Array.from({length:65},(_,index)=>'thread-'+index),h=fixture({[FULL_THREAD_LIST]:{threads:[...ids,'other'].map(id=>({id}))}});
 assert.deepEqual((await readThreadRows(h.access,ids)).map(row=>row.id),ids);assert.deepEqual(h.paths,[FULL_THREAD_LIST]);assert.deepEqual(h.asked,[]);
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
