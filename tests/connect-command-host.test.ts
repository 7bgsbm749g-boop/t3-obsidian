import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ConnectCommandHost,commandBase,type CommandFiles} from '../src/notes/connect-command-host';
import {contentHash} from '../src/responses/completion';
function fixture(){
  const data=new Map<string,string>(),receipts=new Map<string,any>(),executed:string[]=[];
  let now=1000,instanceId=randomUUID(),fail=false,ambiguous=false;
  const vaultId=randomUUID(),clientId=randomUUID(),route={environmentId:'selected-machine',workspaceRoot:'/t3/scratch',base:commandBase(vaultId,clientId)};
  const files:CommandFiles={read:async path=>data.get(path),write:async(path,text)=>{data.set(path,text);},list:async path=>[...data.keys()].filter(key=>key.startsWith(path+'/'))};
  function host(){return new ConnectCommandHost({files,route,identity:{vaultId,clientId,instanceId,vaultName:'Synthetic',loadedVersion:'0.0.397'},validate:()=>{},load:async id=>receipts.get(id),save:async(id,value)=>{receipts.set(id,structuredClone(value));},execute:async command=>{const input=command as any;assert.equal(receipts.get(input.id)?.phase,'executing');executed.push(input.id);if(ambiguous)throw Error('synthetic failure after dispatch');if(fail)return {id:input.id,ok:false,retryable:true,error:'confirmed no-op failure'};return {id:input.id,ok:true,client:{instanceId}};},now:()=>now});}
  function request(command={version:1,id:randomUUID(),kind:'client-status'},extra={}){const ready=JSON.parse(data.get(route.base+'/ready.json')!);const envelope={version:1,id:command.id,vaultId,clientId,instanceId,token:ready.token,expiresAt:now+60_000,command,...extra},path=route.base+'/requests/'+command.id+'.json',raw=JSON.stringify(envelope);data.set(path,raw);data.set(path+'.ready',contentHash(raw));return {command,path,raw};}
  return {data,receipts,executed,host,request,route,advance:(ms:number)=>now+=ms,restart:()=>instanceId=randomUUID(),setFail:(value:boolean)=>fail=value,setAmbiguous:()=>ambiguous=true};
}
test('only complete authenticated exact-client requests execute, after a durable intent receipt',async()=>{
  for(const change of [{token:'wrong'},{vaultId:randomUUID()},{clientId:randomUUID()},{instanceId:randomUUID()},{expiresAt:1}]){
    const f=fixture(),host=f.host();await host.tick();f.request(undefined,change);await host.tick();assert.equal(f.executed.length,0);await host.dispose();
  }
  const f=fixture(),host=f.host();await host.tick();const request=f.request();f.data.delete(request.path+'.ready');await host.tick();assert.equal(f.executed.length,0);
  f.data.set(request.path+'.ready',contentHash(request.raw));await host.tick();assert.deepEqual(f.executed,[request.command.id]);assert.ok(f.data.has(f.route.base+'/results/'+request.command.id+'.json'));assert.match(f.data.get(request.path+'.ready')!,/^consumed:/);await host.dispose();
});
test('same ID cannot change input or replay a successful mutation after client restart',async()=>{
  const f=fixture();let host=f.host();await host.tick();const {command}=f.request();await host.tick();await host.dispose();f.restart();host=f.host();await host.tick();f.request(command);await host.tick();assert.equal(f.executed.length,1);
  f.request({...command,kind:'diagnostic-settings'});await host.tick();const result=JSON.parse(f.data.get(f.route.base+'/results/'+command.id+'.json')!);assert.equal(result.ok,false);assert.match(result.error,/different input/);assert.equal(f.executed.length,1);await host.dispose();
});
test('an interrupted dispatch stays ambiguous; only an explicitly failed command can retry',async()=>{
  const f=fixture(),host=f.host();await host.tick();const command={version:1,id:randomUUID(),kind:'client-status'};
  f.receipts.set(command.id,{hash:contentHash(JSON.stringify(command)),startedAt:1,phase:'executing'});f.request(command,{retry:true});await host.tick();assert.equal(f.executed.length,0);assert.equal(JSON.parse(f.data.get(f.route.base+'/results/'+command.id+'.json')!).pending,true);
  const second={...command,id:randomUUID()};f.setFail(true);f.request(second);await host.tick();f.setFail(false);f.request(second);await host.tick();assert.equal(f.executed.length,1);f.request(second,{retry:true});await host.tick();assert.equal(f.executed.length,2);await host.dispose();
});
test('consumed files do not starve later requests and overlapping ticks do not duplicate work',async()=>{
  const f=fixture(),host=f.host();await host.tick();for(let i=0;i<70;i++)f.request();await Promise.all([host.tick(),host.tick()]);for(let i=0;i<4;i++)await host.tick();assert.equal(new Set(f.executed).size,70);assert.equal(f.executed.length,70);await host.dispose();const ready=f.data.get(f.route.base+'/ready.json');f.advance(31_000);await host.tick();assert.equal(f.data.get(f.route.base+'/ready.json'),ready);
});

test('an exception after dispatch is ambiguous and cannot execute again even with an explicit retry',async()=>{
 const f=fixture(),host=f.host();await host.tick();f.setAmbiguous();const {command}=f.request();await host.tick();assert.equal(f.receipts.get(command.id).phase,'executing');assert.equal(JSON.parse(f.data.get(f.route.base+'/results/'+command.id+'.json')!).pending,true);f.request(command,{retry:true});await host.tick();assert.equal(f.executed.length,1);await host.dispose();
});

test('concurrent ready reads preserve deterministic batch execution order and serialized dispatch',async()=>{
 const data=new Map<string,string>(),receipts=new Map<string,any>(),executed:string[]=[];
 const vaultId=randomUUID(),clientId=randomUUID(),instanceId=randomUUID();
 const route={environmentId:'selected-machine',workspaceRoot:'/t3/scratch',base:commandBase(vaultId,clientId)};
 let inFlightReady=0,maxInFlightReady=0,activeSerialized=0,scheduled=false;
 const queue:Array<{path:string;run:()=>void}>=[];
 const files:CommandFiles={
  read:async path=>{
   if(!path.endsWith('.ready'))return data.get(path);
   inFlightReady++;maxInFlightReady=Math.max(maxInFlightReady,inFlightReady);
   return await new Promise<string|undefined>(resolve=>{
    queue.push({path,run:()=>{inFlightReady--;resolve(data.get(path));}});
    if(!scheduled){
     scheduled=true;
     setImmediate(()=>{
      const batch=queue.splice(0).sort((a,b)=>b.path.localeCompare(a.path));scheduled=false;
      for(const item of batch)item.run();
     });
    }
   });
  },
  write:async(path,text)=>{data.set(path,text);},
  list:async path=>[...data.keys()].filter(key=>key.startsWith(path+'/')),
 };
 const host=new ConnectCommandHost({
  files,route,identity:{vaultId,clientId,instanceId,vaultName:'Synthetic',loadedVersion:'0.1.2'},
  validate:()=>{},load:async id=>receipts.get(id),save:async(id,value)=>{receipts.set(id,structuredClone(value));},
  serialize:async action=>{
   activeSerialized++;assert.equal(activeSerialized,1,'commands must stay strictly serialized');
   try{await new Promise(resolve=>setImmediate(resolve));return await action();}finally{activeSerialized--;}
  },
  execute:async command=>{const input=command as {id:string};executed.push(input.id);return {id:input.id,ok:true};},
  now:()=>1000,
 });
 await host.tick();
 const readyRecord=JSON.parse(data.get(route.base+'/ready.json')!);
 const add=(consumed:boolean)=>{
  const id=randomUUID(),path=route.base+'/requests/'+id+'.json';
  const raw=JSON.stringify({version:1,id,vaultId,clientId,instanceId,token:readyRecord.token,expiresAt:61_000,command:{version:1,id,kind:'client-status'}});
  data.set(path,raw);data.set(path+'.ready',(consumed?'consumed:':'')+contentHash(raw));
  return {id,path};
 };
 for(let i=0;i<20;i++)add(true);
 const pending=Array.from({length:6},()=>add(false));
 const expectedOrder=pending.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0).map(item=>item.id);
 await host.tick();
 assert.equal(maxInFlightReady,26);
 assert.deepEqual(executed,expectedOrder);
 for(const id of expectedOrder){
  assert.ok(data.has(route.base+'/results/'+id+'.json'));
  assert.match(data.get(route.base+'/requests/'+id+'.json.ready')!,/^consumed:/);
 }
 await host.dispose();
});

test('poll checks ready markers when list omits .ready siblings and allows retryable overwrites',async()=>{
 const data=new Map<string,string>(),receipts=new Map<string,any>(),executed:string[]=[];
 const vaultId=randomUUID(),clientId=randomUUID(),instanceId=randomUUID();
 const route={environmentId:'selected-machine',workspaceRoot:'/t3/scratch',base:commandBase(vaultId,clientId)};
 let fail=true;
 const files:CommandFiles={
  read:async path=>data.get(path),
  write:async(path,text)=>{data.set(path,text);},
  // Intentionally omit .ready files from list() to verify poll still checks them.
  list:async path=>[...data.keys()].filter(key=>key.startsWith(path+'/')&&!key.endsWith('.ready')),
 };
 const host=new ConnectCommandHost({
  files,route,identity:{vaultId,clientId,instanceId,vaultName:'Synthetic',loadedVersion:'0.1.2'},
  validate:()=>{},load:async id=>receipts.get(id),save:async(id,value)=>{receipts.set(id,structuredClone(value));},
  execute:async command=>{const input=command as {id:string};executed.push(input.id);return fail?{id:input.id,ok:false,retryable:true,error:'retryable'}:{id:input.id,ok:true};},
  now:()=>1000,
 });
 await host.tick();
 const readyRecord=JSON.parse(data.get(route.base+'/ready.json')!);
 const writeRequest=(id:string,extra:Record<string,unknown>={})=>{
  const path=route.base+'/requests/'+id+'.json';
  const raw=JSON.stringify({version:1,id,vaultId,clientId,instanceId,token:readyRecord.token,expiresAt:61_000,command:{version:1,id,kind:'client-status'},...extra});
  data.set(path,raw);data.set(path+'.ready',contentHash(raw));
  return path;
 };
 for(let i=0;i<10;i++){const p=writeRequest(randomUUID());data.set(p+'.ready','consumed:'+data.get(p+'.ready')!);}
 const retryId=randomUUID();
 const retryPath=writeRequest(retryId);
 await host.tick();
 assert.deepEqual(executed,[retryId]);
 assert.match(data.get(retryPath+'.ready')!,/^consumed:/);
 // Re-scanning while consumed must not execute again.
 await host.tick();
 assert.equal(executed.length,1);
 // Overwriting the same request path and .ready marker with retry:true must execute.
 fail=false;
 writeRequest(retryId,{retry:true});
 await host.tick();
 assert.deepEqual(executed,[retryId,retryId]);
 await host.dispose();
});

test('dispose during concurrent ready reads or request body read stops without executing commands',async()=>{
 for(const phase of ['ready','body'] as const){
  const data=new Map<string,string>(),receipts=new Map<string,any>(),executed:string[]=[];
  const vaultId=randomUUID(),clientId=randomUUID(),instanceId=randomUUID();
  const route={environmentId:'selected-machine',workspaceRoot:'/t3/scratch',base:commandBase(vaultId,clientId)};
  let releaseGate!:()=>void,inFlight=0,bodyReads=0,resolveArrived!:()=>void;
  const gate=new Promise<void>(resolve=>releaseGate=resolve);
  const arrived=new Promise<void>(resolve=>resolveArrived=resolve);
  const targetCount=phase==='ready'?4:1;
  let armed=false;
  const files:CommandFiles={
   read:async path=>{
    if(!path.endsWith('.ready'))bodyReads++;
    if(armed&&(phase==='ready'?path.endsWith('.ready'):!path.endsWith('.ready'))){
     inFlight++;if(inFlight===targetCount)resolveArrived();
     await gate;
    }
    return data.get(path);
   },
   write:async(path,text)=>{data.set(path,text);},
   list:async path=>[...data.keys()].filter(key=>key.startsWith(path+'/')),
  };
  const host=new ConnectCommandHost({
   files,route,identity:{vaultId,clientId,instanceId,vaultName:'Synthetic',loadedVersion:'0.1.2'},
   validate:()=>{},load:async id=>receipts.get(id),save:async(id,value)=>{receipts.set(id,structuredClone(value));},
   execute:async command=>{const input=command as {id:string};executed.push(input.id);return {id:input.id,ok:true};},
   now:()=>1000,
  });
  await host.tick();
  const readyRecord=JSON.parse(data.get(route.base+'/ready.json')!);
  for(let i=0;i<4;i++){
   const id=randomUUID(),path=route.base+'/requests/'+id+'.json';
   const raw=JSON.stringify({version:1,id,vaultId,clientId,instanceId,token:readyRecord.token,expiresAt:61_000,command:{version:1,id,kind:'client-status'}});
   data.set(path,raw);data.set(path+'.ready',contentHash(raw));
  }
  armed=true;
  const tick=host.tick();
  await arrived;
  const disposing=host.dispose();
  releaseGate();
  await Promise.all([tick,disposing]);
  assert.equal(executed.length,0,`no commands may execute after dispose during ${phase}`);
  assert.equal(receipts.size,0,`no receipts may be written after dispose during ${phase}`);
  if(phase==='ready')assert.equal(bodyReads,0,'no request bodies may be read after dispose during ready scan');
 }
});
