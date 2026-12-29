import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ThreadCatalogCache} from '../src/connection/thread-catalog';
import {environmentApi} from '../src/connection/direct';
import {readImportThreads} from '../src/conversations/import-source';
import {FULL_THREAD_LIST,RECENT_THREAD_LIST} from '../src/connection/thread-list';

const shell={threads:[{id:'source',projectId:'project',title:'Source',updatedAt:'2026-01-01',privateBody:'Do not retain'},{id:'archived',projectId:'project',title:'Old',archivedAt:'2026-01-01'},{id:'other',projectId:'another',title:'Another project'}]};
test('picker metadata excludes archived threads and all unrelated payload fields',()=>{
 const cache=new ThreadCatalogCache(()=>0);cache.remember('credential',shell,1_000_000);
 assert.deepEqual(cache.read('credential','project'),[{id:'source',projectId:'project',title:'Source',updatedAt:'2026-01-01',status:'Idle'}]);
 const rows=cache.read('credential','project')!;rows[0].title='Changed locally';assert.equal(cache.read('credential','project')![0].title,'Source');
 assert.equal(cache.read('different credential','project'),undefined);
});
test('known choices stay available during refresh and retire before their credential expires',()=>{
 let now=0;const cache=new ThreadCatalogCache(()=>now);cache.remember('short',shell,10_000);cache.remember('long',shell,1_000_000);
 now=5000;assert.equal(cache.read('short','project'),undefined);assert.ok(cache.read('long','project'));
 now=300_000;assert.ok(cache.read('long','project'));assert.equal(cache.needsRefresh('long'),true);
 now=995_000;assert.equal(cache.read('long','project'),undefined);
});
test('one background refresh replaces stale choices without withholding the existing list',async()=>{
 let now=0,reads=0,release!:()=>void;const cache=new ThreadCatalogCache(()=>now);cache.remember('credential',shell,1_000_000);
 const notifications:string[][]=[],stop=cache.watch('credential',()=>notifications.push(cache.read('credential','project')!.map(row=>row.id)));
 now=300_000;
 const read=()=>{reads++;return new Promise<void>(resolve=>{release=()=>{cache.remember('credential',{threads:[...shell.threads,{id:'new',projectId:'project',title:'New thread'}]},1_000_000);resolve();};});};
 const first=cache.prepare('credential',read),joined=cache.prepare('credential',read);await Promise.resolve();
 assert.equal(reads,1);assert.deepEqual(cache.read('credential','project')!.map(row=>row.id),['source']);
 release();await Promise.all([first,joined]);assert.equal(cache.needsRefresh('credential'),false);assert.deepEqual(notifications,[['source','new']]);stop();
 await cache.prepare('credential',read);assert.equal(reads,1,'fresh discovery needs no extra network read');
});
test('import warm-up joins ordinary project discovery already in progress',async()=>{
 const cache=new ThreadCatalogCache(()=>0);let release!:()=>void,duplicates=0;
 const existing=new Promise<void>(resolve=>{release=()=>{cache.remember('credential',shell,1_000_000);resolve();};});cache.observe('credential',existing);
 const warm=cache.prepare('credential',async()=>{duplicates++;});release();await warm;
 assert.equal(duplicates,0);assert.equal(cache.read('credential','project')?.[0].id,'source');
});
test('import warm-up reads the list itself when the discovery that it joined fails',async()=>{
 const cache=new ThreadCatalogCache(()=>0);let fail!:()=>void,reads=0;cache.remember('credential',shell,1_000_000,true);
 cache.observe('credential',new Promise<void>((_resolve,reject)=>{fail=()=>reject(Error('offline'));}));
 const read=async()=>{reads++;cache.remember('credential',shell,1_000_000);},warm=[cache.prepare('credential',read),cache.prepare('credential',read)];
 await Promise.resolve();assert.equal(reads,0);fail();await Promise.all(warm);assert.equal(reads,1);assert.equal(cache.partial('credential'),false);
 cache.delete('credential');reads=0;cache.observe('credential',Promise.reject(Error('offline')));
 const projects=await Promise.allSettled(Array.from({length:12},()=>cache.prepare('credential',async()=>{reads++;throw Error('refused');})));
 assert.ok(projects.every(result=>result.status==='rejected'&&/refused/.test(String(result.reason))));assert.equal(reads,1,'The projects of a machine share one attempt and its failure');
});
test('opaque cache identities survive metadata refresh and change after access revocation',()=>{
 const cache=new ThreadCatalogCache(()=>0),identity=cache.scope('credential');cache.remember('credential',shell,1_000_000);
 assert.equal(cache.scope('credential'),identity);cache.remember('credential',shell,1_000_000);assert.equal(cache.scope('credential'),identity);
 assert.notEqual(cache.scope('another credential'),identity);cache.delete('credential');assert.notEqual(cache.scope('credential'),identity);
});
test('discovery metadata is shared only by the same authenticated transport and identity',async()=>{
 const paths:string[]=[],url='https://catalog.example',session={token:'synthetic-first',url,environmentId:'machine',expiresAt:Date.now()+600_000};
 const fetcher=async(target:RequestInfo|URL)=>{const path=new URL(String(target)).pathname;paths.push(path);return new Response(JSON.stringify(path.endsWith('/environment')?{environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2}:shell));};
 const connection={transport:'direct' as const,host:'direct',url,environmentId:'machine'};
 const discovery=await environmentApi(connection,session,fetcher);await discovery('/api/orchestration/shell');
 const selected=await environmentApi(connection,session,fetcher);assert.equal((await readImportThreads({origin:url,api:selected},'project')).length,1);
 assert.equal(paths.filter(path=>path.endsWith('/shell')).length,1,'a second pane reuses completed discovery metadata');
 const changed=await environmentApi(connection,{...session,token:'synthetic-second'},fetcher);assert.equal(changed.cachedImportThreads?.('project'),undefined);
});
test('a denied authoritative read invalidates cached choices for that credential',async()=>{
 const url='https://catalog-denied.example',session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+600_000};let denied=false;
 const fetcher=async(target:RequestInfo|URL)=>new Response(JSON.stringify(String(target).endsWith('/environment')?{environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2}:shell),{status:denied?403:200});
 const api=await environmentApi({transport:'direct',host:'direct',url,environmentId:'machine'},session,fetcher);await api('/api/orchestration/shell');assert.ok(api.cachedImportThreads?.('project'));
 denied=true;await assert.rejects(api('/api/orchestration/shell'),/access denied/);assert.equal(api.cachedImportThreads?.('project'),undefined);
});
test('native thread watchers publish changed rows and stop after the picker closes',async()=>{
 const url='https://catalog-watch.example',session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+600_000};let rows=shell.threads;
 const fetcher=async(target:RequestInfo|URL)=>new Response(JSON.stringify(String(target).endsWith('/environment')?{environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2}:{threads:rows}));
 const api=await environmentApi({transport:'direct',host:'direct',url,environmentId:'machine'},session,fetcher);await api('/api/orchestration/shell');
 let updates=0;const stop=api.watchImportThreads!('project',()=>{updates++;});await api('/api/orchestration/shell');assert.equal(updates,0);
 rows=[...rows,{id:'new',projectId:'project',title:'New',updatedAt:'2026-01-02',privateBody:'Discard'}];await api('/api/orchestration/shell');assert.equal(updates,1);
 stop();rows=rows.slice(1);await api('/api/orchestration/shell');assert.equal(updates,1);
});
for(const path of [FULL_THREAD_LIST,RECENT_THREAD_LIST])test(`a thread list that stalls ends, and one that keeps arriving does not (${path===FULL_THREAD_LIST?'full':'recent'})`,async context=>{
 context.mock.timers.enable({apis:['setTimeout','Date'],now:1_000});
 const url='https://catalog-stall.example',session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+6_000_000};let body!:ReadableStreamDefaultController<Uint8Array>,reads=0;
 const fetcher=async(target:RequestInfo|URL)=>{
  if(String(target).endsWith('/environment'))return new Response(JSON.stringify({environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2,capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}));
  assert.equal(String(target),url+path);reads++;return new Response(new ReadableStream<Uint8Array>({start(controller){body=controller;}}));
 };
 const api=await environmentApi({transport:'direct',host:'direct',url,environmentId:'machine'},session,fetcher),settle=()=>new Promise(resolve=>setImmediate(resolve)),bytes=new TextEncoder().encode(JSON.stringify(shell));
 let ended=false;const slow=api(path).finally(()=>{ended=true;});await settle();
 for(let at=0;at<bytes.length;at+=Math.ceil(bytes.length/4)){context.mock.timers.tick(59_000);await settle();assert.equal(ended,false);body.enqueue(bytes.slice(at,at+Math.ceil(bytes.length/4)));await settle();}
 body.close();assert.deepEqual(await slow,shell,'A slow connection keeps its time');
 const stalled=assert.rejects(api(path),/stopped sending its thread list/);await settle();body.enqueue(bytes.slice(0,5));await settle();context.mock.timers.tick(60_000);await stalled;
 const next=api(path);await settle();body.enqueue(bytes);body.close();assert.deepEqual(await next,shell);assert.equal(reads,3);
});
test('application cancellation aborts a background catalog fetch',async()=>{
 const url='https://catalog-cancel.example',session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+600_000};let requestSignal:AbortSignal|undefined;
 const fetcher=async(target:RequestInfo|URL,options?:RequestInit)=>{if(String(target).endsWith('/environment'))return new Response(JSON.stringify({environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2}));requestSignal=options?.signal??undefined;return new Promise<Response>(()=>{});};
 const api=await environmentApi({transport:'direct',host:'direct',url,environmentId:'machine'},session,fetcher),controller=new AbortController(),work=api.prepareImportCatalog!(controller.signal);
 await Promise.resolve();await Promise.resolve();controller.abort(Error('Plugin stopped'));await assert.rejects(work,/Plugin stopped/);assert.equal(requestSignal?.aborted,true);
});

test('a real branch label survives the metadata-only catalog without retaining workspace payloads',()=>{
 const cache=new ThreadCatalogCache(()=>0);cache.remember('credential',{threads:[{...shell.threads[0],branch:'feature/import',lineage:{relationshipToParent:'subagent',sideChat:false,prompt:'Do not retain'},privateBody:'Do not retain'}]},1_000_000);
 const row=cache.read('credential','project')![0];
 assert.equal(row.branch,'feature/import');assert.deepEqual(row.lineage,{relationshipToParent:'subagent',sideChat:false});assert.equal('privateBody' in row,false);
 row.lineage!.sideChat=true;assert.equal(cache.read('credential','project')![0].lineage?.sideChat,false,'lineage copies are isolated');
});

test('prepareRecentCatalog fetches RECENT_THREAD_LIST first and watchProject ignores unrelated project updates',async()=>{
 const requests:string[]=[],url='https://catalog-recent-first.example',session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+600_000};
 let otherCount=1;
 const fetcher=async(target:RequestInfo|URL)=>{
  const {pathname,search}=new URL(String(target));
  if(!pathname.endsWith('/environment'))requests.push(pathname+search);
  return new Response(JSON.stringify(pathname.endsWith('/environment')
   ? {environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2,capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}
   : search
    ? {threads:[{id:'recent-a',projectId:'project',title:'Recent A',updatedAt:'2026-01-02',activeRunId:'run-1',status:'running'},{id:'other-'+otherCount,projectId:'another',title:'Other '+otherCount,updatedAt:'2026-01-02'}],olderSettled:{counts:[]}}
    : {threads:[{id:'recent-a',projectId:'project',title:'Recent A',updatedAt:'2026-01-02',activeRunId:'run-1',status:'running'},{id:'older-a',projectId:'project',title:'Older A',updatedAt:'2026-01-01',activeRunId:null,status:'completed'}]}));
 };
 const api=await environmentApi({transport:'direct',host:'direct',url,environmentId:'machine'},session,fetcher);
 let updates=0;const stop=api.watchImportThreads!('project',()=>{updates++;});
 await api.prepareRecentCatalog!();
 assert.deepEqual(requests,[RECENT_THREAD_LIST]);
 assert.deepEqual(api.cachedImportThreads!('project')!.map(({id,status})=>[id,status]),[['recent-a','Active']]);
 assert.equal(api.missingImportThreads!(),true);
 assert.equal(updates,1);
 otherCount=2;await api(RECENT_THREAD_LIST);
 assert.equal(updates,1,'changes in another project must not notify an unchanged project watcher');
 await api.prepareImportCatalog!();
 assert.equal(updates,2);assert.equal(api.missingImportThreads!(),false);
 assert.deepEqual(api.cachedImportThreads!('project')!.map(({id,status})=>[id,status]),[['recent-a','Active'],['older-a','Idle']]);
 stop();
});

test('a recent list updates its rows and keeps older choices as idle',()=>{
 let now=0;const cache=new ThreadCatalogCache(()=>now),row=(id:string,updatedAt:string,changes={})=>({id,projectId:'project',title:id,updatedAt,...changes});
 cache.remember('credential',{threads:[row('older','2026-01-01',{session:{status:'running'}}),row('moved','2026-01-02'),row('listed','2026-01-03')]},1_000_000);
 now=200_000;cache.remember('credential',{threads:[row('listed','2026-01-05',{title:'Renamed'}),row('new','2026-01-04'),row('moved','2026-01-06',{projectId:'another'})]},1_000_000,true);
 assert.deepEqual(cache.read('credential','project')!.map(({id,title,status})=>[id,title,status]),[['listed','Renamed','Idle'],['new','new','Idle'],['older','older','Idle']]);
 assert.deepEqual(cache.read('credential','another')!.map(thread=>thread.id),['moved']);
 assert.equal(cache.partial('credential'),true,'a thread can have run between the two reads');assert.equal(cache.needsRefresh('credential'),true);
});
test('recent choices are available at once and still ask for the full list',async()=>{
 const cache=new ThreadCatalogCache(()=>0);assert.equal(cache.partial('credential'),false);
 cache.remember('credential',{threads:[shell.threads[0]]},1_000_000,true);
 assert.equal(cache.partial('credential'),true);assert.deepEqual(cache.read('credential','project')!.map(row=>row.id),['source']);
 let reads=0;await cache.prepare('credential',async()=>{reads++;cache.remember('credential',{threads:[...shell.threads,{id:'older',projectId:'project',title:'Older'}]},1_000_000);});
 assert.equal(reads,1);assert.equal(cache.partial('credential'),false);assert.deepEqual(cache.read('credential','project')!.map(row=>row.id),['source','older']);
});
for(const recent of [true,false])test(recent?'background discovery reads recent threads and the picker completes them':'a machine without the recent form receives only the original request',async()=>{
 const requests:string[]=[],url=`https://catalog-${recent}.example`,session={token:'synthetic',url,environmentId:'machine',expiresAt:Date.now()+600_000};
 const fetcher=async(target:RequestInfo|URL)=>{
  const {pathname,search}=new URL(String(target));if(!pathname.endsWith('/environment'))requests.push(pathname+search);
  return new Response(JSON.stringify(pathname.endsWith('/environment')?{environmentId:'machine',label:'Fixture',orchestrationProtocolVersion:2,...(recent?{capabilities:{shellThreadFamilies:true,shellOlderSettled:true}}:{})}:search?{threads:[shell.threads[2]],olderSettled:{counts:[]}}:shell));
 };
 const connection={transport:'direct' as const,host:'direct',url,environmentId:'machine'},api=await environmentApi(connection,session,fetcher);
 await api(RECENT_THREAD_LIST);
 assert.deepEqual(requests,[recent?RECENT_THREAD_LIST:'/api/orchestration/shell']);assert.equal(api.missingImportThreads!(),recent);
 assert.deepEqual((await readImportThreads({origin:url,api},'another')).map(row=>row.id),['other']);
 let updates=0;const stop=api.watchImportThreads!('project',()=>{updates++;});await api.prepareImportCatalog!();stop();
 assert.equal(requests.filter(path=>path==='/api/orchestration/shell').length,1);assert.equal(updates,recent?1:0);assert.equal(api.missingImportThreads!(),false);
 assert.deepEqual((await readImportThreads({origin:url,api},'project')).map(row=>row.id),['source']);
});
