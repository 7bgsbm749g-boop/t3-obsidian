import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pair, pairingInput,sendDirect,readDirect,commandId,jsonHttp} from '../src/connection/direct';
import type {Request} from '../src/app/bridge';
import {modelConfig,settingsSocket} from './rpc-fixture';
import {expectRecord} from './wire-fixture';
import {PLUGIN_PERMISSIONS,AGENT_SETUP_PERMISSIONS} from '../src/connection/environment-permissions';
import {noteThreadTitle} from '../src/conversations/thread-title';
import {obsidianFooter} from '../src/notes/obsidian-prompt';
const eid='environment';const url='https://t3.example';const now=Date.now();
const session={url,environmentId:eid,token:'device-token',expiresAt:now+600000};
const descriptor={environmentId:eid,label:'Computer',orchestrationProtocolVersion:2};
const response=(d:any,status=200)=>new Response(JSON.stringify(d),{status});
test('request IDs match those of earlier saved sends',()=>{
 assert.equal(commandId('98e4d70e-cbd5-4a23-aad0-a50732a59bf2','thread'),'6732c96c-84e7-5252-8c8a-ce9bb2d9ad50');
 assert.throws(()=>commandId('not-a-request','thread'),/Invalid request ID/);
});
test('launch reservation follows successful uploads and survives a later lost acknowledgement',async t=>{
 const before=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=before;});let failUpload=true,loseLaunch=false,creates=0;const records:string[]=[];
 const Base=settingsSocket(modelConfig,undefined,(tag)=>{assert.equal(tag,'orchestration.launchThread');creates++;if(loseLaunch)throw Error('Lost acknowledgement');return {};});
 globalThis.WebSocket=class extends Base {send(raw:string){const request=JSON.parse(raw);if(request.tag==='assets.persistChatAttachments'&&failUpload){queueMicrotask(()=>this.onerror?.());return;}super.send(raw);}} as any;
 const fetcher:any=async(u:string)=>response(u.endsWith('/environment')?descriptor:u.endsWith('/shell')?{projects:[{id:'p'}]}:{ticket:'test'});
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:noteThreadTitle('Named note.md','always'),prompt:'Prompt',attachments:[{id:'image',type:'image',name:'image.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='}]};
 const reserve=()=>{if(!records.includes(request.id))records.push(request.id);};
 await assert.rejects(sendDirect(request,session,async()=>{},fetcher,undefined,reserve));assert.deepEqual(records,[]);assert.equal(creates,0);
 failUpload=false;loseLaunch=true;await assert.rejects(sendDirect(request,session,async()=>{},fetcher,undefined,reserve));assert.deepEqual(records,[request.id]);assert.equal(creates,1);
 failUpload=true;await assert.rejects(sendDirect(request,session,async()=>{},fetcher,undefined,reserve));assert.deepEqual(records,[request.id]);assert.equal(creates,1,'a later upload failure preserves the earlier uncertain creation record');
});
test('pairing parses native and hosted links without leaking secrets into endpoints',()=>{
 assert.deepEqual(pairingInput(url+'/pair#token=one-time'),{url,code:'one-time'});
 assert.deepEqual(pairingInput('https://app.t3.codes/pair?host=https%3A%2F%2Ft3.example#token=abc'),{url,code:'abc'});
 for(const address of ['http://public.example/pair#token=a','https://u:p@t3.example/pair#token=a',url+'/rpc',url+'/?token=a'])assert.throws(()=>pairingInput(address));
});
test('pairing exchanges code once for scoped device credentials, no cookies or redirects',async()=>{
 const calls:any[]=[];
 const fetcher=async(u:any,o:any)=>{calls.push({u,o});assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');return response(calls.length===1?descriptor:{token_type:'Bearer',access_token:'new-token',expires_in:3600,scope:PLUGIN_PERMISSIONS.join(' ')});};
 const result=await pair(url+'/pair#token=secret-code','',fetcher as any);
 assert.equal(calls[0].u,url+'/.well-known/t3/environment');assert.equal(calls[1].u,url+'/oauth/token');assert.equal(new URLSearchParams(calls[1].o.body).get('subject_token'),'secret-code');assert.equal(result.session.token,'new-token');assert.ok(!JSON.stringify(result).includes('secret-code'));
 assert.equal(new URLSearchParams(calls[1].o.body).get('scope'),PLUGIN_PERMISSIONS.join(' '));assert.deepEqual(result.session.permissions,PLUGIN_PERMISSIONS);
});
for(const missing of ['filesystem:read','filesystem:write'])test(`pairing refuses a partial grant without ${missing}`,async()=>{
 const fetcher=async(u:any)=>response(u.endsWith('/environment')?descriptor:{token_type:'Bearer',access_token:'partial-token',expires_in:600,scope:PLUGIN_PERMISSIONS.filter(p=>p!==missing).join(' ')});
 await assert.rejects(pair(url+'/pair#token=one-time','',fetcher as any),/filesystem read and write access/);
});
test('direct sends use current T3 defaults, then persist model and commands across lost responses',async(t)=>{
 const commands:any[]=[];let lose=true;let saved=0,reads=0;const config=modelConfig();
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});
 globalThis.WebSocket=settingsSocket(()=>config,()=>{reads++;},async(tag,payload)=>{assert.equal(tag,'orchestration.dispatchCommand');return (await fetcher('rpc:dispatch',{headers:{Authorization:'Bearer device-token'},body:JSON.stringify(payload)})).json();}) as any;
 const fetcher=async(u:any,o:any)=>{
  if(u.endsWith('/.well-known/t3/environment'))return response(descriptor);
  assert.equal(o.headers.Authorization,'Bearer device-token');
  if(u.endsWith('/websocket-ticket'))return response({ticket:'ephemeral'});
  if(u.endsWith('/shell'))return response({projects:[{id:'p',defaultModelSelection:{instanceId:'codex',model:'stale'}}],threads:[{projectId:'unrelated',runtimeMode:'approval-required',updatedAt:'2026-09-19',modelSelection:{instanceId:'codex',model:'gpt-6-astra',options:[{id:'reasoningEffort',value:'xhigh'}]}}]});
  assert.ok(saved>0);const cmd=JSON.parse(o.body);commands.push(cmd);
  if(cmd.type==='message.dispatch'&&lose){lose=false;throw Error('lost reply');}return response({});
 };
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'literal $(whoami)',prompt:'image here',attachments:[{type:'image',id:'i',name:'i.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='}]};
 const save=async()=>{saved++;};
 await assert.rejects(sendDirect(request,session,save,fetcher as any),/Cannot reach/);
 assert.equal(reads,1);assert.equal(commands[0].runtimeMode,'full-access');assert.equal(commands[1].runtimeMode,undefined,'V2 message delivery does not override thread permissions');assert.deepEqual(commands[0].modelSelection,config.settings.defaultModelSelection);assert.deepEqual(commands[1].modelSelection,commands[0].modelSelection);
 config.settings.defaultModelSelection.model='changed-default';
 config.settings.defaultRuntimeMode='approval-required';
 const restored=JSON.parse(JSON.stringify(request));const result=await sendDirect(restored,session,save,fetcher as any);assert.equal(result.threadId,commandId(request.id,'thread'));assert.equal(commands.length,3);assert.deepEqual(commands[1],commands[2]);
 assert.equal(reads,1,'Saved retries must not reselect the model');
 await sendDirect(restored,session,save,fetcher as any);assert.equal(commands.length,3);
 await assert.rejects(sendDirect({...restored,prompt:'changed'},session,save,fetcher as any),/no longer matches/);
 let dispatched=false;await assert.rejects(sendDirect({...request,directPlan:undefined},session,async()=>{throw Error('disk full');},(async(u:any,o:any)=>{if(u.endsWith('/dispatch'))dispatched=true;return fetcher(u,o);}) as any),/disk full/);assert.equal(dispatched,false);
 const fresh={...request,id:'7619d88f-320d-4882-8824-e45d930715db',directPlan:undefined};
 await sendDirect(fresh,session,save,fetcher as any);assert.equal(commands.at(-1).modelSelection.model,'changed-default');assert.equal(commands.at(-2).runtimeMode,'approval-required');
});
test('new direct sends never dispatch or copy history when settings cannot be read',async()=>{
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Note',prompt:'Content'};
 let dispatched=false,saved=false;
 const fetcher=async(u:any)=>{
  if(u.endsWith('/environment'))return response(descriptor);
  if(u.endsWith('/shell'))return response({projects:[{id:'p',defaultModelSelection:{instanceId:'codex',model:'stale'}}],threads:[]});
  if(u.endsWith('/websocket-ticket'))return response({},503);
  dispatched=true;return response({});
 };
 await assert.rejects(sendDirect(request,session,async()=>{saved=true;},fetcher as any),/503/);
 assert.equal(dispatched,false);assert.equal(saved,false);assert.equal(request.directPlan,undefined);
});

test('automatic titles launch with the exact first message and retry the saved launch after a lost reply',async(t)=>{
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});
 const config=modelConfig(),launches:any[]=[],saved:any[]=[];let reads=0,lose=true;
 globalThis.WebSocket=settingsSocket(()=>config,()=>{reads++;},async(tag,payload)=>{
  assert.equal(tag,'orchestration.launchThread','A low-level create/dispatch does not generate a V2 title');
  assert.ok(saved.length);launches.push(payload);
  if(lose){lose=false;throw Error('Lost launch acknowledgement');}
  return {threadId:payload.threadId};
 }) as any;
 const fetcher:any=async(u:string)=>response(u.endsWith('/environment')?descriptor:u.endsWith('/shell')?{projects:[{id:'p'}]}:{ticket:'test'});
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:noteThreadTitle('Named note.md','always'),prompt:'Plan a vegetable garden'+obsidianFooter('Synthetic','Named note.md')};
 const save=async()=>{saved.push(structuredClone(request));};
 await assert.rejects(sendDirect(request,session,save,fetcher),/Cannot reach/);
 assert.equal(saved[0].directPlan.launch,true);assert.equal(saved[0].directPlan.phase,'prepared');
 assert.equal(launches[0].title,'Plan a vegetable garden');assert.equal(launches[0].generateTitle,true);assert.equal(launches[0].threadId,commandId(request.id,'thread'));
 assert.deepEqual(launches[0].initialMessage,{messageId:commandId(request.id,'message'),text:request.prompt,attachments:[]});
 assert.deepEqual(launches[0].workspaceStrategy,{type:'root'});assert.deepEqual(launches[0].modelSelection,config.settings.defaultModelSelection);
 assert.equal(launches[0].runtimeMode,'full-access');assert.equal(launches[0].interactionMode,'default');
 config.settings.defaultModelSelection.model='changed';
 const restored=structuredClone(saved[0]);await sendDirect(restored,session,save,fetcher);
 assert.deepEqual(launches[1],launches[0]);assert.equal(reads,1);assert.equal(restored.directPlan.phase,'started');
 await sendDirect(restored,session,save,fetcher);assert.equal(launches.length,2);
 for(const note of ['Untitled.md','Folder/Untitled 12.md',undefined]){
  const next:Request={...request,id:crypto.randomUUID(),title:noteThreadTitle(note,'untitled-only'),directPlan:undefined};
  await sendDirect(next,session,save,fetcher);assert.equal(next.directPlan?.launch,true);assert.equal(launches.at(-1).title,'Plan a vegetable garden');assert.equal(launches.at(-1).generateTitle,true);
 }
 const legacy:Request={...request,id:crypto.randomUUID(),directPlan:undefined};
 await assert.rejects(sendDirect(legacy,session,async()=>{throw Error('Saved before send');},fetcher),/Saved before send/);
 legacy.directPlan!.create!.title='New thread';
 await sendDirect(legacy,session,save,fetcher);assert.equal(launches.at(-1).title,'New thread','old saved launch plans retain their exact title');assert.equal(launches.at(-1).generateTitle,true);
});

test('saved pending creates retain their original route even when the title is automatic',async(t)=>{
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});const commands:any[]=[];
 globalThis.WebSocket=settingsSocket(modelConfig,undefined,async(tag,payload)=>{assert.equal(tag,'orchestration.dispatchCommand');commands.push(payload);return {};}) as any;
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:'New thread',prompt:'Original pending send'};
 const fetcher:any=async(u:string)=>response(u.endsWith('/environment')?descriptor:u.endsWith('/shell')?{projects:[{id:'p'}]}:{ticket:'test'});
 await assert.rejects(sendDirect(request,session,async()=>{throw Error('Save unavailable');},fetcher),/Save unavailable/);
 delete request.directPlan!.launch;
 await sendDirect(request,session,async()=>{},fetcher);
 assert.deepEqual(commands.map(c=>c.type),['thread.create','message.dispatch']);
});

test('direct credentials are bound to origin/environment and expired sessions require re-pairing',async()=>{
 const c={transport:'direct' as const,url,environmentId:eid,host:'direct',executable:''};let calls=0;
 const wrong=async()=>{calls++;return response({...descriptor,environmentId:'someone-else'});};
 await assert.rejects(readDirect(c,['projects'],session,wrong as any),/different T3 environment/);assert.equal(calls,1);
 await assert.rejects(readDirect(c,['projects'],{...session,expiresAt:1},wrong as any),/expired/);assert.equal(calls,1);
 await assert.rejects(readDirect({...c,url:'https://other.example'},['projects'],session,wrong as any),/Pair this connection/);assert.equal(calls,1);
});

test('control reads reuse verified credential access but fetch fresh state and fence changed credentials',async()=>{
 const c={transport:'direct' as const,url,environmentId:eid,host:'direct',executable:''};let descriptors=0,snapshots=0;
 const fetcher=async(u:any,o:any)=>{if(u.endsWith('/environment')){descriptors++;return response(descriptor);}assert.ok(u.endsWith('/bounded?compactTurnItems=1'));snapshots++;return response({thread:{id:'thread',projectId:'p',title:'Revision '+snapshots}});};
 const first=await readDirect(c,['read','thread'],session,fetcher as any,{control:true});
 const second=await readDirect(c,['read','thread'],session,fetcher as any,{control:true});
 assert.equal(descriptors,1);assert.equal(snapshots,2);assert.notEqual(expectRecord(first).title,expectRecord(second).title);
 await readDirect(c,['read','thread'],{...session,token:'renewed-token'},fetcher as any,{control:true});assert.equal(descriptors,2);
 await readDirect(c,['read','thread'],{...session,accountId:'different-account'},fetcher as any,{control:true});assert.equal(descriptors,3);
});

test('direct HTTP cancellation rejects even when a fetch implementation ignores AbortSignal',async()=>{
 const controller=new AbortController();let signal:AbortSignal|undefined;
 const fetcher:any=async(_url:any,options:any)=>{signal=options.signal;return new Promise(()=>{});};
 const work=jsonHttp(url,{signal:controller.signal},fetcher);controller.abort(Error('obsolete chooser'));
 await assert.rejects(work,/obsolete chooser/);assert.equal(signal?.aborted,true);
});

test('cancelling one shared descriptor waiter does not cancel another reader',async()=>{
 const c={transport:'direct' as const,url,environmentId:eid,host:'direct',executable:''};let release!:()=>void,descriptorSignal:AbortSignal|undefined,descriptors=0;
 const fetcher:any=async(u:any,options:any)=>{if(u.endsWith('/environment')){descriptors++;descriptorSignal=options.signal;await new Promise<void>(resolve=>{release=resolve;});return response(descriptor);}return response({thread:{id:'thread',projectId:'p'}});};
 const a=new AbortController(),b=new AbortController();
 const first=readDirect(c,['read','thread'],session,fetcher,{control:true,signal:a.signal});
 const second=readDirect(c,['read','thread'],session,fetcher,{control:true,signal:b.signal});
 a.abort(Error('first closed'));await assert.rejects(first,/first closed/);assert.equal(descriptorSignal?.aborted,false);release();assert.equal(expectRecord(await second).id,'thread');assert.equal(descriptors,1);
});

test('existing-thread sends preserve conversation settings and retry one immutable message without creating a thread',async(t)=>{
 const commands:any[]=[];let lose=true,saves=0,reads=0;
 const thread={id:'existing-thread',projectId:'p',title:'Ongoing',runtimeMode:'approval-required',interactionMode:'plan',modelSelection:{instanceId:'codex',model:'existing-model'},session:{status:'running',runtimeMode:'approval-required'},hasPendingApprovals:false,hasPendingUserInput:false};
 const fetcher=async(u:any,o:any)=>{
  if(u.endsWith('/environment'))return response(descriptor);
  if(u.includes('/threads/')){reads++;return response({thread});}
  if(u.endsWith('/websocket-ticket'))return response({ticket:'test'});
  assert.ok(saves>0);const command=JSON.parse(o.body);commands.push(command);
  if(lose){lose=false;throw Error('Lost ack');}return response({});
 };
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId:thread.id,project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Note',prompt:'Markdown with image',attachments:[{type:'image',id:'i',name:'i.png',mimeType:'image/png',sizeBytes:1,dataUrl:'data:image/png;base64,YQ=='}]};
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});
 globalThis.WebSocket=settingsSocket(modelConfig,()=>{},async(tag,payload)=>{assert.equal(tag,'orchestration.dispatchCommand');return (await fetcher('rpc:dispatch',{body:JSON.stringify(payload)})).json();}) as any;
 const save=async()=>{saves++;};
 await assert.rejects(sendDirect(request,session,save,fetcher as any),/Cannot reach/);
 const restored=JSON.parse(JSON.stringify(request));
 const result=await sendDirect(restored,session,save,fetcher as any);
 assert.equal(result.threadId,thread.id);assert.equal(reads,1);
 assert.equal(commands.length,2);assert.deepEqual(commands[0],commands[1]);
 assert.equal(commands[0].type,'message.dispatch');assert.equal(commands[0].runtimeMode,undefined);assert.equal(commands[0].interactionMode,undefined);assert.equal(commands[0].deliveryIntent,'auto');
 assert.equal(commands[0].modelSelection,undefined,'Omitting a model preserves the existing conversation selection');
 assert.equal(commands[0].attachments[0].name,request.attachments![0].name);assert.ok(!('dataUrl' in commands[0].attachments[0]));
 await assert.rejects(sendDirect({...restored,threadId:'different'},session,save,fetcher as any),/no longer matches/);
});

test('existing-thread validation rejects other projects, archived threads, and pending input before dispatch',async()=>{
 for(const overrides of [{projectId:'other'},{archivedAt:'2026-09-19'},{hasPendingApprovals:true},{hasPendingUserInput:true}]){
  let dispatched=false;
  const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId:'existing',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Note',prompt:'Content'};
  const fetcher=async(u:any)=>{if(u.endsWith('/environment'))return response(descriptor);if(u.includes('/threads/'))return response({thread:{id:'existing',projectId:'p',...overrides}});dispatched=true;return response({});};
  await assert.rejects(sendDirect(request,session,async()=>{},fetcher as any),/thread|approval|input/i);
  assert.equal(dispatched,false);
 }
});

test('direct acknowledgement persists exact prompt delivery and the observed active run across a retry',async(t)=>{
  const request:Request={id:'c3b04c8e-f340-4202-bfa2-ae65ed4e2a3a',threadId:'thread',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Steer',prompt:'Ordinary mid-run input'};
  const snapshots:any[]=[];let dispatches=0;
  const fetcher=async(u:any)=>{
    if(u.endsWith('/.well-known/t3/environment'))return response(descriptor);
    if(u.includes('/threads/'))return response({thread:{id:'thread',projectId:'p',session:{status:'running',activeTurnId:'existing',runtimeMode:'approval-required'}}});
    if(u.endsWith('/websocket-ticket'))return response({ticket:'test'});
    dispatches++;return response({sequence:123});
  };
  const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});
  globalThis.WebSocket=settingsSocket(modelConfig,()=>{},async(tag,payload)=>{assert.equal(tag,'orchestration.dispatchCommand');return (await fetcher('rpc:dispatch')).json();}) as any;
  await sendDirect(request,session,async()=>{snapshots.push(structuredClone(request));},fetcher as any);
  assert.deepEqual(request.directPlan?.delivery,{messageId:commandId(request.id,'message'),requestedAt:request.directPlan!.turn.createdAt,sequence:123,activeTurnId:'existing'});
  const restored=structuredClone(snapshots.at(-1));await sendDirect(restored,session,async()=>{},fetcher as any);
  assert.equal(dispatches,1);assert.deepEqual(restored.directPlan.delivery,request.directPlan?.delivery);
});

test('named direct sends prepare worktrees before starting and replay the saved workspace after a lost reply',async(t)=>{
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});
 const config:any=modelConfig();config.settings.defaultThreadEnvMode='worktree';
 const launches:any[]=[];let saved:any,lose=true,shellReads=0,headReads=0;
 globalThis.WebSocket=settingsSocket(()=>config,undefined,(tag,payload)=>{
  if(tag==='projects.readFile'){headReads++;assert.deepEqual(payload,{cwd:'/repo',relativePath:'.git/HEAD',allowMissing:true});return {contents:'ref: refs/heads/main\n'};}
  if(tag==='vcs.refreshStatus')return {isRepo:true,refName:'main'};
  assert.equal(tag,'orchestration.launchThread');launches.push(payload);
  if(lose){lose=false;throw Error('Lost acknowledgement');}return {threadId:payload.threadId};
 }) as any;
 const request:Request={id:crypto.randomUUID(),project:{id:'p',title:'P',workspaceRoot:'/repo'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:'Named note',prompt:'Content'};
 const fetcher:any=async(u:string)=>{
  if(u.endsWith('/shell')){shellReads++;return response({projects:[{id:'p',workspaceRoot:'/repo'}]});}
  return response(u.endsWith('/environment')?descriptor:{ticket:'test'});
 };
 const save=async()=>{saved=structuredClone(request);};
 await assert.rejects(sendDirect(request,session,save,fetcher),/Cannot reach/);
 assert.deepEqual(launches[0].workspaceStrategy,{type:'worktree',baseRef:'main',startFromOrigin:false});
 assert.equal(launches[0].generateTitle,false);
 config.settings.defaultThreadEnvMode='local';
 await sendDirect(saved,session,async()=>{},fetcher);
 assert.deepEqual(launches[1],launches[0]);
 assert.equal(shellReads,0,'A current server needs no thread catalog to launch');
 assert.equal(headReads,1,'A saved retry keeps its original branch');
 config.settings.projectSettingsFolded=false;
 config.settings.defaultThreadEnvMode='worktree';
 await sendDirect({...request,id:crypto.randomUUID(),directPlan:undefined},session,async()=>{},fetcher);
 assert.equal(shellReads,1,'An older server retains the project lookup');
});
test('a new MCP-enabled pairing requests agent configuration access and refuses a restricted bootstrap grant',async()=>{
 const scopes=AGENT_SETUP_PERMISSIONS;let grant=scopes.join(' '),requested='';
 const fetcher=async(u:any,o:any)=>{if(u.endsWith('/environment'))return response(descriptor);requested=new URLSearchParams(o.body).get('scope')!;return response({token_type:'Bearer',access_token:'scoped',expires_in:600,scope:grant});};
 const result=await pair(url+'/pair#token=code','',fetcher as any,undefined,scopes);assert.equal(requested,scopes.join(' '));assert.ok(result.session.permissions?.includes('providers:manage'));
 for(const missing of ['settings:write','providers:manage']){grant=scopes.filter(permission=>permission!==missing).join(' ');await assert.rejects(pair(url+'/pair#token=code','',fetcher as any,undefined,scopes),/does not permit MCP setup/);}
});

test('dispatch rereads control and rejects stale steering ownership, approval, deletion and project evidence',async()=>{
 for(const overrides of [{session:{status:'running',activeTurnId:'replacement'}},{session:{status:'ready',activeTurnId:null}},{hasPendingApprovals:true},{hasPendingUserInput:true},{deletedAt:'now'},{projectId:'other'}]){
  const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId:'existing',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Cached title',prompt:'Content',inlineSteering:{activeTurnId:'selected',jobId:'response',input:{messageId:'message',text:'Content'}}};
  let reads=0,saves=0,mutations=0;
  const api=async(path:string,payload?:unknown)=>{
   if(path.includes('/threads/')){reads++;return {thread:{id:'existing',projectId:'p',session:{status:'running',activeTurnId:'selected'},...overrides}};}
   if(payload)mutations++;throw Error('Unexpected mutation');
  };
  await assert.rejects(sendDirect(request,undefined,async()=>{saves++;},undefined,{api,origin:url}),/thread|approval|input|active turn/i);
  assert.equal(reads,1);assert.equal(mutations,0);assert.equal(saves,0);assert.equal(request.directPlan,undefined);
 }
});

test('matching exact steering ownership keeps the final read and durable immutable replay',async()=>{
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId:'existing',project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',connectionId:'c',environmentId:eid,url,host:'direct',executable:''},title:'Cached title',prompt:'Content',inlineSteering:{activeTurnId:'selected',jobId:'response',input:{messageId:'message',text:'Content'}}};
 let reads=0,saves=0,dispatches=0;
 const api=async(path:string,payload?:unknown)=>{
  if(path.includes('/threads/')){reads++;return {thread:{id:'existing',projectId:'p',session:{status:'running',activeTurnId:'selected'}}};}
  assert.equal(path,'/api/orchestration/dispatch');assert.ok(payload);assert.ok(saves>0);dispatches++;return {sequence:5};
 };
 await sendDirect(request,undefined,async()=>{saves++;},undefined,{api,origin:url});
 assert.equal(reads,1);assert.equal(dispatches,1);assert.equal(request.directPlan?.delivery?.activeTurnId,'selected');
 const restored=structuredClone(request);
 await sendDirect(restored,undefined,async()=>{saves++;},undefined,{api,origin:url});
 assert.equal(reads,1);assert.equal(dispatches,1,'an accepted immutable plan must not send twice');
});

test('a display title cannot bypass changed route or expired dispatch credentials',async()=>{
 const connection={transport:'direct' as const,url,environmentId:eid,host:'direct',executable:''};
 const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId:'existing',project:{id:'p',title:'P',workspaceRoot:'/'},connection,title:'Previously checked title',prompt:'Content'};
 let reads=0,saves=0;const fetcher:any=async()=>{reads++;throw Error('Must reject before HTTP');};
 for(const [changed,credential] of [[connection,{...session,expiresAt:1}],[{...connection,url:'https://other.example'},session],[{...connection,environmentId:'other'},session]] as const){
  await assert.rejects(sendDirect({...request,connection:changed},credential,async()=>{saves++;},fetcher),/expired|Pair this connection/);
 }
 assert.equal(reads,0);assert.equal(saves,0);assert.equal(request.directPlan,undefined);
});

test('composer models reach new and existing messages, and retry refuses a changed model',async t=>{
 const original=globalThis.WebSocket;t.after(()=>{globalThis.WebSocket=original;});const commands:any[]=[];
 globalThis.WebSocket=settingsSocket(modelConfig,undefined,async(_tag,payload)=>{commands.push(payload);return {};}) as any;
 const fetcher:any=async(u:string)=>response(u.endsWith('/environment')?descriptor:u.endsWith('/shell')?{projects:[{id:'p'}]}:u.includes('/threads/')?{thread:{id:'existing',projectId:'p'}}:{ticket:'test'});
 for(const threadId of [undefined,'existing']){
  const request:Request={id:'98e4d70e-cbd5-4a23-aad0-a50732a59bf2',threadId,project:{id:'p',title:'P',workspaceRoot:'/'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:'Named',prompt:'Prompt',context:{version:1,records:[{version:1,contextId:'ctx',label:'README.md',kind:'mention',path:'README.md'}]},jobOptions:{version:1,interactionMode:'plan',inline:{enabled:true,intermediateMode:'collapse',finalAnswerFormat:'formatted'},modelSelection:{instanceId:'codex',model:'chosen',options:[{id:'reasoningEffort',value:'high'}]}}};
  commands.length=0;await sendDirect(request,session,async()=>{},fetcher);assert.ok(commands.length);assert.ok(commands.some(command=>command.interactionMode==='plan'));assert.equal(commands.at(-1).context.records[0].path,'README.md');assert.equal(commands.at(-1).modelSelection.model,'chosen');assert.equal(commands.at(-1).modelSelection.options[0].value,'high');
  request.jobOptions!.modelSelection!.model='changed';await assert.rejects(sendDirect(request,session,async()=>{},fetcher),/no longer matches/);
 }
});

test('new sends retry failed early preparation and preserve worktree selection', async t => {
 const original=globalThis.WebSocket;
 t.after(()=>{globalThis.WebSocket=original;});
 const config=modelConfig();
 const workspaceConfig={...config,settings:{...config.settings,defaultThreadEnvMode:'worktree'}};
 for(const fixture of [
  {file:{contents:'a'.repeat(40)},ref:'HEAD'},
  {file:{exists:false,contents:''},ref:'topic'},
  {file:{contents:'ref: refs/heads/-invalid'},ref:'topic'},
  {file:new Error('linked worktree'),ref:'topic'},
  {file:{exists:false},moved:true,ref:'topic'},
 ]){
  let reads=0,launches=0,saved=false;
  globalThis.WebSocket=settingsSocket(()=>workspaceConfig,()=>{reads++;},(tag,payload)=>{
   if(tag==='projects.readFile'){
    if(fixture.file instanceof Error)throw Object.assign(fixture.file,{kind:'ProjectReadFileError'});
    return fixture.file;
   }
   if(tag==='vcs.listRefs')return fixture.moved&&payload.cwd==='/repo'?{isRepo:false,refs:[]}:{isRepo:true,refs:[{current:true,name:'topic'}]};
   assert.equal(tag,'orchestration.launchThread');
   assert.equal(saved,true);
   assert.equal(payload.workspaceStrategy.baseRef,fixture.ref);
   launches++;
   return {threadId:payload.threadId};
  }) as any;
  const request:Request={id:crypto.randomUUID(),project:{id:'p',title:'P',workspaceRoot:'/repo'},connection:{transport:'direct',url,environmentId:eid,host:'direct',executable:''},title:'Named note',prompt:'Content'};
  const fetcher:any=async(u:string)=>response(u.endsWith('/environment')?descriptor:u.endsWith('/shell')?{projects:[{id:'p',workspaceRoot:'/moved'}]}:{ticket:'test'});
  const preparing=Promise.reject(new Error('Early connection failed'));
  void preparing.catch(()=>{});
  await sendDirect(request,session,async()=>{saved=true;},fetcher,undefined,undefined,preparing);
  assert.equal(reads,1);
  assert.equal(launches,1);
 }
});
