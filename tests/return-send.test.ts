import {indexedDB} from 'fake-indexeddb';
import {afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {parseHTML} from 'linkedom';
import {commandId} from '../src/connection/direct';
import {RETURN_PAUSES_MS,SILENT_WAIT_MS,WAITING_LIFETIME_MS} from '../src/connection/return-retry';
import {WAITING_PAUSES_MS} from '../src/connection/waiting-sends';
import {deviceState} from '../src/storage/device-state';
import {installDomFactories} from './dom-factories';
import {loadPlugin} from './plugin-fixture';
import {settingsSocket} from './rpc-fixture';

type Saved={id:string;directPlan?:{dispatched?:true};requestedAt?:number};
type Network='up'|'down'|'before-dispatch'|'no-acknowledgement'|'silent-connection'|'silent-acknowledgement'|'lost-command'|'refused'|'gateway-error'|'interrupted';
/** Pages that a test left open. Their timers would keep the test process alive. */
const open=new Set<{onunload():void}>();
afterEach(()=>{for(const plugin of open)plugin.onunload();open.clear();});

/** A phone with one connected machine. `network` decides how far a send gets. The machine
 * stores a command once and answers a repeated one with its first result, as T3 does. */
async function phone(){
  globalThis.indexedDB=indexedDB;
  const deviceId=randomUUID(),project={id:'p',title:'P',workspaceRoot:'/',connectionId:'c',connectionName:'Laptop'};
  const device='send-to-t3-code-device-v1',values=new Map<string,unknown>([[device,{deviceId,pairedSessions:{c:{url:'https://t3.example',environmentId:'env',token:'synthetic',expiresAt:Date.now()+600_000,permissions:['orchestration:read','orchestration:operate']}}}]]);
  const state={network:'up' as Network,hidden:false,configured:false,commands:[] as any[],stored:new Map<string,any>(),notices:[] as string[]};
  const {document}=parseHTML('<html><head></head><body></body></html>') as any;installDomFactories(document);
  Object.defineProperty(document,'hidden',{get:()=>state.hidden});
  let listeners:Array<()=>void>=[],ready:Array<()=>void>=[];
  class Base{}class Notice{constructor(text:string){state.notices.push(text);}}
  class Plugin{
    app={loadLocalStorage:(key:string)=>values.get(key),saveLocalStorage:(key:string,value:unknown)=>{values.set(key,value);},workspace:{containerEl:document.body,onLayoutReady:(run:()=>void)=>{ready.push(run);},on:()=>{},offref:()=>{},getLeavesOfType:()=>[]},vault:{getFileByPath:()=>null,getName:()=>'Synthetic',configDir:'.obsidian',adapter:{exists:async()=>false,mkdir:async()=>{},write:async()=>{},read:async()=>''}}};
    async loadData(){return {vaultId:'synthetic-vault',paired:[{id:'c',name:'Laptop',url:'https://t3.example',environmentId:'env'}],directProjects:[project]};}
    async saveData(){}addSettingTab(){}registerEvent(){}addCommand(){}register(){}
    registerDomEvent(target:unknown,event:string,run:()=>void){if(target===document&&event==='visibilitychange'||event==='online')listeners.push(run);}
  }
  const fetcher=async(url:string)=>{
    if(state.network==='down')throw TypeError('Synthetic network loss');
    if(url.endsWith('/.well-known/t3/environment'))return new Response(JSON.stringify({environmentId:'env',label:'Laptop',orchestrationProtocolVersion:2}));
    if(url.endsWith('/websocket-ticket')){
      if(state.network==='gateway-error')return new Response('Bad gateway',{status:502});
      if(state.network==='before-dispatch')throw TypeError('Synthetic network loss');
      if(state.network==='silent-connection'&&state.configured)return new Promise<Response>(()=>{});
      return new Response(JSON.stringify({ticket:'ephemeral'}));
    }
    if(url.endsWith('/shell'))return new Response(JSON.stringify({projects:[{...project,defaultModelSelection:{instanceId:'codex',model:'default'}}],threads:[]}));
    return new Response('{}');
  };
  const socket=settingsSocket(undefined,()=>{state.configured=true;},async(tag,payload)=>{
    if(tag==='orchestration.launchThread')payload={...payload,...payload.initialMessage,type:'message.dispatch'};
    else assert.equal(tag,'orchestration.dispatchCommand');
    if(state.network==='refused')throw Object.assign(Error('Synthetic refusal'),{kind:'OrchestratorCommandPreviouslyRejectedError'});
    if(state.network==='interrupted')throw Object.assign(Error('Synthetic restart'),{kind:'RpcError'});
    state.commands.push(payload);
    if(state.network==='lost-command')return new Promise(()=>{});
    if(!state.stored.has(payload.commandId))state.stored.set(payload.commandId,payload);
    if(payload.type==='message.dispatch'){
      if(state.network==='silent-acknowledgement')return new Promise(()=>{});
      if(state.network==='no-acknowledgement')throw Error('Synthetic network loss');
    }
    return {sequence:[...state.stored.keys()].indexOf(payload.commandId)+1};
  });
  const pause=(run:()=>void,delay:number)=>setTimeout(run,[...RETURN_PAUSES_MS,...WAITING_PAUSES_MS,SILENT_WAIT_MS].includes(delay)?1:delay);
  const module=await loadPlugin({Plugin,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice},{indexedDB,document,fetch:fetcher,WebSocket:socket,URLSearchParams,crypto:{getRandomValues:webcrypto.getRandomValues.bind(webcrypto)},setTimeout:pause,clearTimeout});
  /** Start Obsidian. The previous page, if any, ended without an unload. */
  const start=async()=>{
    listeners=[];ready=[];
    const plugin=new module.exports.default();open.add(plugin);await plugin.onload();plugin.captureNoteContext=async()=>{};
    const layoutReady=()=>ready.find(run=>String(run).includes('waitingSends'))!();
    return {plugin,layoutReady};
  };
  const show=(visible:boolean)=>{state.hidden=!visible;for(const run of [...listeners])run();};
  const saved=async()=>(await deviceState<{pending:Saved[]}>(deviceId))!.pending;
  const request=(change:Record<string,unknown>={})=>({id:randomUUID(),requestedAt:Date.now(),project,connection:{transport:'direct',host:'direct',url:'https://t3.example',environmentId:'env',connectionId:'c'},title:'Synthetic note',prompt:'Synthetic message',...change});
  const messages=()=>[...state.stored.values()].filter(command=>command.type==='message.dispatch').map(command=>command.messageId);
  return {state,start,show,saved,request,messages,values};
}
async function until(check:()=>unknown){for(let i=0;i<400;i++){if(await check())return;await new Promise(done=>setTimeout(done,5));}assert.fail('The expected state did not appear.');}
async function send(plugin:any,request:any){plugin.settings.pending.push(request);await plugin.save();return plugin.dispatch(request,true);}

for(const network of ['down','before-dispatch'] as const)test(`a send that lost its connection ${network==='down'?'at the first step':'just before the message'} in the background reaches T3 once after the return`,async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network=network;h.show(false);
  let settled=false;const sending=send(plugin,request).finally(()=>{settled=true;});
  await until(async()=>(await h.saved()).some(item=>item.id===request.id)&&!settled&&plugin.returnRetry.waiting.size);
  assert.deepEqual(h.state.commands,[]);
  assert.equal((await h.saved())[0].directPlan,undefined,'The saved request shows that nothing was sent');
  h.state.network='up';h.show(true);
  assert.equal(await sending,commandId(request.id,'thread'));
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(await h.saved(),[]);
});

for(const network of ['no-acknowledgement','silent-acknowledgement','lost-command'] as const)test(`a message without an answer (${network}) is stored once after the return`,async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network=network;const sending=send(plugin,request);await until(()=>h.state.commands.length);h.show(false);
  await new Promise(done=>setTimeout(done,20));h.state.network='up';h.show(true);
  assert.equal(await sending,commandId(request.id,'thread'));await until(async()=>!(await h.saved()).length);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(h.state.notices,[]);
});
test('a message without an answer or a connection stays saved, and is confirmed later without a notice',async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network='no-acknowledgement';
  assert.equal(await send(plugin,request),commandId(request.id,'thread'));
  h.state.network='down';await new Promise(done=>setTimeout(done,30));
  assert.equal((await h.saved())[0].directPlan!.dispatched,true);
  h.state.network='up';await until(async()=>!(await h.saved()).length);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(h.state.notices,[]);
});

for(const network of ['gateway-error','interrupted'] as const)test(`a message without an answer waits without a notice when its machine is not ready (${network})`,async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network='lost-command';const sending=send(plugin,request);await until(()=>h.state.commands.length);h.show(false);
  await new Promise(done=>setTimeout(done,20));h.state.network=network;h.show(true);
  assert.equal(await sending,commandId(request.id,'thread'));
  await new Promise(done=>setTimeout(done,20));assert.equal((await h.saved()).length,1);
  h.state.network='up';await until(async()=>!(await h.saved()).length);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(h.state.notices,[]);
});
test('a refusal of a repeated command shows that T3 does not have the message',async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network='lost-command';const sending=send(plugin,request).catch((error:Error)=>error);await until(()=>h.state.commands.length);h.show(false);
  await new Promise(done=>setTimeout(done,20));h.state.network='refused';h.show(true);
  assert.match((await sending).message,/No message was sent or queued\.$/);
  assert.deepEqual(await h.saved(),[]);assert.deepEqual(h.messages(),[]);assert.deepEqual(h.state.notices,[]);
});

test('a send that waited while the phone closed Obsidian reaches T3 once at the next start',async()=>{
  const h=await phone(),first=await h.start(),request=h.request({draft:'Synthetic message'});
  h.state.network='down';h.show(false);
  void send(first.plugin,request).catch(()=>{});
  await until(()=>first.plugin.returnRetry.waiting.size);
  h.values.set('send-to-t3-code-palette-draft-v1','Synthetic message');
  h.state.network='up';h.state.hidden=false;
  const second=await h.start();assert.deepEqual(h.state.commands,[]);
  second.layoutReady();await until(()=>h.messages().length&&!second.plugin.busy);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(await h.saved(),[]);
  assert.equal(h.values.get('send-to-t3-code-palette-draft-v1'),null,'The sent question leaves the command palette');
  const third=await h.start();third.layoutReady();await new Promise(done=>setTimeout(done,20));
  assert.equal(h.messages().length,1);
});

test('a message that did not leave before the phone closed Obsidian reaches T3 once at the next start',async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  h.state.network='silent-connection';h.show(false);
  void send(first.plugin,request).catch(()=>{});
  await until(async()=>(await h.saved())[0]?.directPlan);
  h.state.network='up';h.state.hidden=false;
  const second=await h.start();second.layoutReady();await until(()=>h.messages().length&&!second.plugin.busy);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(await h.saved(),[]);
});

for(const network of ['silent-acknowledgement','lost-command'] as const)test(`a message that ${network==='lost-command'?'did not reach T3':'T3 already has'} when the phone closed Obsidian is there once after the next start`,async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  h.state.network=network;h.show(false);
  void send(first.plugin,request).catch(()=>{});
  const expected=network==='lost-command'?'thread.create':'message.dispatch';
  await until(()=>h.state.commands.some(command=>command.type===expected));
  h.state.network='up';h.state.hidden=false;
  const second=await h.start();second.layoutReady();await until(async()=>!(await h.saved()).length);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(h.state.notices,[]);
  const count=h.state.commands.length,third=await h.start();third.layoutReady();await new Promise(done=>setTimeout(done,20));
  assert.equal(h.state.commands.length,count);
});

for(const event of ['pause','return'] as const)test(`a start without a connection keeps the message, and sends it after the next ${event}`,async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  first.plugin.settings.pending.push(request);await first.plugin.save();h.state.network='down';
  const second=await h.start();second.layoutReady();await new Promise(done=>setTimeout(done,30));
  await until(()=>!second.plugin.busy);assert.deepEqual((await h.saved()).map(item=>item.id),[request.id]);
  if(event==='return')h.show(false);
  h.state.network='up';if(event==='return')h.show(true);
  await until(async()=>!(await h.saved()).length);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(h.state.notices,[]);
});

test('a new message goes after a waiting one, and the same composer text is not sent twice',async()=>{
  const h=await phone(),{plugin}=await h.start(),draft='send-to-t3-code-palette-draft-v1',options={newThread:true,projectOverrideKey:'c:p'};
  const texts=()=>[...h.state.stored.values()].filter(command=>command.type==='message.dispatch').map(command=>command.text);
  h.values.set(draft,'First');h.state.network='no-acknowledgement';await plugin.sendChat('First',undefined,options);
  h.values.set(draft,'First');h.state.network='up';await plugin.sendChat('First',undefined,options);
  assert.equal(texts().length,1);assert.equal(h.values.get(draft),null);
  h.state.network='no-acknowledgement';h.values.set(draft,'Second');await plugin.sendChat('Second',undefined,options);
  h.state.network='up';h.values.set(draft,'Third');await plugin.sendChat('Third',undefined,options);
  assert.deepEqual(texts().map(text=>/First|Second|Third/.exec(text)![0]),['First','Second','Third']);
  assert.ok(!h.state.notices.some(text=>/thread before/.test(text)));
});

test('the same composer text for another destination is a new message, and other text in the composer has no effect',async()=>{
  const h=await phone(),{plugin}=await h.start(),draft='send-to-t3-code-palette-draft-v1';
  const texts=()=>[...h.state.stored.values()].filter(command=>command.type==='message.dispatch').map(command=>/Continue|Action/.exec(command.text)![0]);
  const waiting=async()=>{h.values.set(draft,'Continue');h.state.network='no-acknowledgement';await plugin.sendChat('Continue',undefined,{newThread:true,projectOverrideKey:'c:p'});h.state.network='up';};
  await waiting();h.values.set(draft,'Continue');await plugin.sendChat('Action',undefined,{newThread:true,projectOverrideKey:'c:p'});
  assert.deepEqual(texts(),['Continue','Action']);
  await waiting();const [request]=plugin.settings.pending;h.values.set(draft,'Continue');
  assert.equal(plugin.sameDestination(request,undefined,{threadId:'other'}),false);
  assert.equal(plugin.sameDestination(request,'Other note.md',{newThread:true}),false);
  assert.equal(plugin.sameDestination(request,undefined,{newThread:true,projectOverrideKey:'c:other'}),false);
  assert.equal(plugin.sameDestination(request,undefined,{newThread:true}),true);
});

test('a waiting message that T3 refuses is named once, not repeated, and its text goes back to the composer',async()=>{
  const h=await phone(),first=await h.start(),request=h.request({draft:'Synthetic message'}),draft='send-to-t3-code-palette-draft-v1';h.values.set(draft,'');
  first.plugin.settings.pending.push(request);await first.plugin.save();h.state.network='refused';
  const second=await h.start();second.layoutReady();await until(async()=>!(await h.saved()).length);await new Promise(done=>setTimeout(done,20));
  assert.equal(h.state.notices.filter(text=>/refused a message/.test(text)).length,1);assert.equal(h.state.notices.length,1);assert.deepEqual(h.messages(),[]);assert.equal(h.values.get(draft),'Synthetic message');
});

test('a start removes a message that is too old without a notice, and does not replace newer composer text',async()=>{
  const h=await phone(),first=await h.start(),draft='send-to-t3-code-palette-draft-v1';h.values.set(draft,'Newer text');
  first.plugin.settings.pending.push(h.request({draft:'Old text',requestedAt:Date.now()-WAITING_LIFETIME_MS}));await first.plugin.save();
  const second=await h.start();second.layoutReady();await new Promise(done=>setTimeout(done,20));
  assert.deepEqual(await h.saved(),[]);assert.deepEqual(h.state.commands,[]);assert.deepEqual(h.state.notices,[]);
  assert.equal(h.values.get(draft),'Newer text');
});

const composerKey='send-to-t3-code-composer-v1:Note.md',note={path:'Note.md'};
const group=()=>({group:{replies:{ids:[]},accepted:[] as Array<{threadId:string}>,notes:new Map()}});
const noteThread={notePath:'Note.md',projectId:'p',projectTitle:'P',workspaceRoot:'/',connectionId:'c'};
const tabs=(h:Awaited<ReturnType<typeof phone>>)=>(h.values.get(composerKey) as any)?.tabs.map((tab:any)=>[tab.text,tab.target,tab.thread?.threadId??tab.modelSelection?.model]);
test('several new threads with the same text each get their message when the first one waits',async()=>{
  const h=await phone(),{plugin}=await h.start(),several=group(),options={words:'Compare',several,newThread:true,projectOverrideKey:'c:p'};
  h.state.network='no-acknowledgement';await plugin.sendChat('Compare',undefined,options);
  h.state.network='up';await plugin.sendChat('Compare',undefined,options);
  assert.equal(h.messages().length,2);assert.equal(new Set(several.group.accepted.map(thread=>thread.threadId)).size,2);
  assert.deepEqual(await h.saved(),[]);
});

test('a waiting message is not sent twice by the next composer, and its tab gets the thread that has it',async()=>{
  const h=await phone(),{plugin}=await h.start(),first=group(),next=group(),options={words:'Compare',newThread:true,projectOverrideKey:'c:p'};
  h.state.network='no-acknowledgement';await plugin.sendChat('Compare',undefined,{...options,several:first});
  h.state.network='up';await plugin.sendChat('Compare',undefined,{...options,several:next});
  assert.equal(h.messages().length,1);assert.equal(next.group.accepted[0].threadId,first.group.accepted[0].threadId);
});

test('a message that reaches T3 at the next start leaves its tab, which continues the thread',async()=>{
  const h=await phone(),first=await h.start(),request=h.request({draft:'Compare',noteThread});
  h.values.set(composerKey,{tabs:[{text:'Compare',target:'new',projectKey:'c:p',chosen:true},{text:'Other',target:'new',projectKey:'c:p',chosen:true}],open:0,locked:false});
  first.plugin.settings.pending.push(request);await first.plugin.save();
  const second=await h.start();second.layoutReady();await until(async()=>!(await h.saved()).length);await until(()=>!second.plugin.busy);
  assert.deepEqual(tabs(h),[['','existing',commandId(request.id,'thread')],['Other','new',undefined]]);
});

test('the texts of waiting messages go back to their tabs when T3 refuses them, but not over a newer text',async()=>{
  const h=await phone(),first=await h.start(),requests=['First','Second','Third'].map(draft=>h.request({draft,noteThread}));
  const tab=(index:number,text='')=>({text,target:'existing',projectKey:'c:p',chosen:true,thread:{threadId:commandId(requests[index].id,'thread'),projectKey:'c:p',label:'Synthetic note'}});
  h.values.set(composerKey,{tabs:[tab(0),tab(1),tab(2,'Newer text')],open:0,locked:false});
  first.plugin.settings.pending.push(...requests);await first.plugin.save();h.state.network='refused';
  const second=await h.start();second.layoutReady();await until(async()=>!(await h.saved()).length);await new Promise(done=>setTimeout(done,20));
  assert.deepEqual(tabs(h),[['First','new',undefined],['Second','new',undefined],['Newer text','new',undefined]]);assert.deepEqual(h.messages(),[]);
});
