import {indexedDB} from 'fake-indexeddb';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {parseHTML} from 'linkedom';
import {commandId} from '../src/connection/direct';
import {RETURN_PAUSES_MS} from '../src/connection/return-retry';
import {deviceState} from '../src/storage/device-state';
import {installDomFactories} from './dom-factories';
import {loadPlugin} from './plugin-fixture';
import {settingsSocket} from './rpc-fixture';

type Saved={id:string;directPlan?:unknown;requestedAt?:number};
/** A phone with one connected machine. `network` decides how far a send gets. */
async function phone(){
  globalThis.indexedDB=indexedDB;
  const deviceId=randomUUID(),project={id:'p',title:'P',workspaceRoot:'/',connectionId:'c',connectionName:'Laptop'};
  const device='send-to-t3-code-device-v1',values=new Map<string,unknown>([[device,{deviceId,pairedSessions:{c:{url:'https://t3.example',environmentId:'env',token:'synthetic',expiresAt:Date.now()+600_000,permissions:['orchestration:read','orchestration:operate']}}}]]);
  const state={network:'up' as 'up'|'down'|'before-dispatch'|'no-acknowledgement'|'silent-connection'|'silent-dispatch',hidden:false,configured:false,commands:[] as any[],notices:[] as string[]};
  const {document}=parseHTML('<html><head></head><body></body></html>') as any;installDomFactories(document);
  Object.defineProperty(document,'hidden',{get:()=>state.hidden});
  let listeners:Array<()=>void>=[],ready:Array<()=>void>=[];
  class Base{}class Notice{constructor(text:string){state.notices.push(text);}}
  class Plugin{
    app={loadLocalStorage:(key:string)=>values.get(key),saveLocalStorage:(key:string,value:unknown)=>{values.set(key,value);},workspace:{containerEl:document.body,onLayoutReady:(run:()=>void)=>{ready.push(run);},on:()=>{},offref:()=>{},getLeavesOfType:()=>[]},vault:{getFileByPath:()=>null,getName:()=>'Synthetic'}};
    async loadData(){return {vaultId:'synthetic-vault',paired:[{id:'c',name:'Laptop',url:'https://t3.example',environmentId:'env'}],directProjects:[project]};}
    async saveData(){}addSettingTab(){}registerEvent(){}addCommand(){}register(){}
    registerDomEvent(target:unknown,event:string,run:()=>void){if(target===document&&event==='visibilitychange')listeners.push(run);}
  }
  const fetcher=async(url:string)=>{
    if(state.network==='down')throw TypeError('Synthetic network loss');
    if(url.endsWith('/.well-known/t3/environment'))return new Response(JSON.stringify({environmentId:'env',label:'Laptop',orchestrationProtocolVersion:2}));
    if(url.endsWith('/websocket-ticket')){
      if(state.network==='before-dispatch')throw TypeError('Synthetic network loss');
      if(state.network==='silent-connection'&&state.configured)return new Promise<Response>(()=>{});
      return new Response(JSON.stringify({ticket:'ephemeral'}));
    }
    if(url.endsWith('/shell'))return new Response(JSON.stringify({projects:[{...project,defaultModelSelection:{instanceId:'codex',model:'default'}}],threads:[]}));
    return new Response('{}');
  };
  const socket=settingsSocket(undefined,()=>{state.configured=true;},async(tag,payload)=>{
    assert.equal(tag,'orchestration.dispatchCommand');state.commands.push(payload);
    if(state.network==='silent-dispatch')return new Promise(()=>{});
    if(state.network==='no-acknowledgement'&&payload.type==='message.dispatch')throw Error('Synthetic network loss');
    return {};
  });
  const pause=(run:()=>void,delay:number)=>setTimeout(run,RETURN_PAUSES_MS.includes(delay)?0:delay);
  const module=await loadPlugin({Plugin,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice},{indexedDB,document,fetch:fetcher,WebSocket:socket,URLSearchParams,crypto:{getRandomValues:webcrypto.getRandomValues.bind(webcrypto)},setTimeout:pause,clearTimeout});
  /** Start Obsidian. The previous page, if any, ended without an unload. */
  const start=async()=>{
    listeners=[];ready=[];
    const plugin=new module.exports.default();await plugin.onload();plugin.captureNoteContext=async()=>{};
    const layoutReady=()=>ready.find(run=>String(run).includes('sendUnsent'))!();
    return {plugin,layoutReady};
  };
  const show=(visible:boolean)=>{state.hidden=!visible;for(const run of [...listeners])run();};
  const saved=async()=>(await deviceState<{pending:Saved[]}>(deviceId))!.pending;
  const request=(change:Record<string,unknown>={})=>({id:randomUUID(),requestedAt:Date.now(),project,connection:{transport:'direct',host:'direct',url:'https://t3.example',environmentId:'env',connectionId:'c'},title:'Synthetic note',prompt:'Synthetic message',...change});
  const messages=()=>state.commands.filter(command=>command.type==='message.dispatch').map(command=>command.messageId);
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
  plugin.onunload();
});

test('a lost acknowledgement is not sent again after the return',async()=>{
  const h=await phone(),{plugin}=await h.start(),request=h.request();
  h.state.network='no-acknowledgement';h.show(false);
  await assert.rejects(send(plugin,request),/T3 did not confirm delivery/);
  h.state.network='up';h.show(true);await new Promise(done=>setTimeout(done,20));
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);
  plugin.onunload();
});

test('a send that waited while the phone closed Obsidian reaches T3 once at the next start',async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  h.state.network='down';h.show(false);
  void send(first.plugin,request).catch(()=>{});
  await until(()=>first.plugin.returnRetry.waiting.size);
  h.values.set('send-to-t3-code-chat-draft-v1','Synthetic message');
  h.state.network='up';h.state.hidden=false;
  const second=await h.start();assert.deepEqual(h.state.commands,[]);
  second.layoutReady();await until(()=>h.messages().length&&!second.plugin.busy);
  assert.deepEqual(h.messages(),[commandId(request.id,'message')]);assert.deepEqual(await h.saved(),[]);
  assert.equal(h.values.get('send-to-t3-code-chat-draft-v1'),'','The sent question leaves the composer');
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

test('a message that possibly left before the phone closed Obsidian is named and not sent again',async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  h.state.network='silent-dispatch';h.show(false);
  void send(first.plugin,request).catch(()=>{});
  await until(()=>h.state.commands.length);const sent=h.state.commands.length;
  h.state.network='up';h.state.hidden=false;
  const second=await h.start();second.layoutReady();await new Promise(done=>setTimeout(done,20));
  assert.equal(h.state.commands.length,sent);assert.deepEqual(await h.saved(),[]);
  assert.equal(h.state.notices.filter(text=>/before T3 confirmed a message/.test(text)).length,1);
});

test('a start sends a waiting message only once, and names a message that it does not send',async()=>{
  const h=await phone(),first=await h.start(),request=h.request();
  first.plugin.settings.pending.push(request,h.request({requestedAt:0}));await first.plugin.save();
  h.state.network='down';
  const second=await h.start();assert.equal(h.state.notices.filter(text=>/was not sent because Obsidian closed/.test(text)).length,1);
  second.layoutReady();await until(async()=>!second.plugin.busy);
  assert.ok(h.state.notices.some(text=>/No message was sent or queued/.test(text)));assert.deepEqual(await h.saved(),[]);
  h.state.network='up';const third=await h.start();third.layoutReady();await new Promise(done=>setTimeout(done,20));
  assert.deepEqual(h.state.commands,[]);
});
