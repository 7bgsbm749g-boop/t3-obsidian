import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {randomUUID} from 'node:crypto';
import {applyThreadItem} from '../src/conversations/inline-thread';
import {findRunImport} from '../src/conversations/run-import-receipt';
import {responseAnchor} from '../src/responses/native-response-projection';
import {updateResponseBindingData} from '../src/responses/response-binding-data';

for(const phase of ['completed','running'])test(`mobile ${phase} import follows future runs through in-client reply following without loading Node`,async()=>{
  class Base{}
  const api={Plugin:Base,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice:Base};
  const source={threadId:randomUUID(),projectId:'project',environmentId:'machine'},messageId=randomUUID(),file={path:'Import.md'};
  const commands:any[]=[],registered:any[]=[],displays:any[]=[];
  let document='Synthetic note.\n';
  const module=await loadPlugin(api);
  const plugin=new module.exports.default();
  plugin.app={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},workspace:{getLeavesOfType:()=>[]},vault:{getFileByPath:(path:string)=>path===file.path?file:undefined,read:async()=>document,process:async(_file:any,change:(value:string)=>string)=>document=change(document)}};
  plugin.settings={vaultId:randomUUID(),inlineStreaming:{enabled:true},responseBindings:{},noteThreads:[]};
  plugin.save=async()=>{};
  let finalSaveWaits=0;
  plugin.deviceInline={register:async(request:any)=>{registered.push(request);plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,request,'synthetic');},waitForSave:async()=>{finalSaveWaits++;return {saved:true};}};
  plugin.connection=()=>({environmentId:source.environmentId});
  plugin.localResponseTarget=async()=>({environmentId:'host',workspaceRoot:'/vault',directory:'.obsidian/inline'});
  const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[
    {id:messageId,role:'user',text:'Synthetic prompt',createdAt:'2026-10-16T00:00:00Z',turnId:null,streaming:false},
    {id:'answer',role:'assistant',text:'Synthetic answer',createdAt:'2026-10-16T00:00:00Z',turnId:'turn',streaming:phase==='running'}],activities:[],latestTurn:{turnId:'turn',requestedAt:'2026-10-16T00:00:00Z',state:phase},session:{status:phase==='running'?'running':'ready',activeTurnId:phase==='running'?'turn':null}}}}).state;
  plugin.readImportHistory=async()=>({source,state,title:'Synthetic run'});
  plugin.executeAgentCommand=async(command:any)=>{
    commands.push(JSON.parse(JSON.stringify(command)));
    assert.ok(['thread-streams','stream-thread'].includes(command.kind));
    if(command.kind==='stream-thread')displays.push({id:command.id,...source,enabled:true,boundary:[messageId],destinations:[{path:file.path}]});
    return {id:command.id,ok:true,displays};
  };

  assert.deepEqual(JSON.parse(JSON.stringify(await plugin.importRun(file.path,{id:source.projectId},source.threadId,messageId,true))),{duplicate:false,following:true,saveState:phase==='completed'?'saved':'streaming'});
  assert.equal(registered.length,1);assert.equal(plugin.busy,false);
  assert.equal(plugin.noteThread(file.path).threadId,source.threadId);assert.equal(plugin.noteThread(file.path).environmentId,source.environmentId);
  assert.deepEqual(commands.map(command=>command.kind),['thread-streams','stream-thread']);
  assert.equal(commands[1].start,'after');assert.equal(commands[1].afterMessageId,messageId);assert.deepEqual(commands[1].destinations,[file.path]);assert.deepEqual(commands[1].source,source);
  const receipt=findRunImport(document,source,messageId);assert.equal(receipt?.bindingId,registered[0].id);assert.ok(document.includes(responseAnchor(registered[0].id)));
  const once=document;
  assert.equal((await plugin.importRun(file.path,{id:source.projectId},source.threadId,messageId,true)).duplicate,true);
  assert.equal(document,once);assert.equal(registered.length,2);assert.equal(registered[0].id,registered[1].id);assert.equal(finalSaveWaits,phase==='completed'?2:0);assert.equal(displays.length,1);
});
