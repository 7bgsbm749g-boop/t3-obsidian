import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from './obsidian-context';

async function plugin(){
 class Base{}
 const module={exports:{} as any};
 runInNewContext(await readFile('dist/main.js','utf8'),{module,exports:module.exports,require:(id:string)=>{assert.equal(id,'obsidian');return {Plugin:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Platform:{isMobile:false},Notice:class{}};},crypto:webcrypto,URL,TextEncoder,TextDecoder,console,document:{createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML;}})}});
 const value=new module.exports.default();
 value.settings={paired:[
  {id:'connect',name:'T3 Connect',url:'https://relay.invalid',environmentId:'machine'},
  {id:'local',name:'This computer',url:'http://127.0.0.1:3773',environmentId:'machine'},
  {id:'other',name:'Other',url:'https://other.invalid',environmentId:'other-machine'},
 ],folderLinks:[],directProjects:[],projects:[]};
 return value;
}
const project=(connectionId:string,id='no-project',workspaceRoot='/scratch')=>({id,title:'No project',workspaceRoot,connectionId});

test('a steered thread keeps its project when T3 Connect and This computer reach the same machine',async()=>{
 const p=await plugin();
 assert.equal(p.sameMachineProject(project('local'),project('connect')),true);
 assert.equal(p.sameMachineProject(project('connect'),project('connect')),true);
});
test('a steered thread still refuses another machine, project or workspace',async()=>{
 const p=await plugin();
 assert.equal(p.sameMachineProject(project('local'),project('other')),false);
 assert.equal(p.sameMachineProject(project('local'),project('connect','another')),false);
 assert.equal(p.sameMachineProject(project('local'),project('connect','no-project','/elsewhere')),false);
 assert.equal(p.sameMachineProject(project('local'),project('missing')),false);
});

async function steer(composerKey:string,composerProject:ReturnType<typeof project>){
 const p=await plugin(),sent:any[]=[];
 const request={id:'reply',threadId:'thread',projectId:'no-project',threadEnvironmentId:'machine',notePath:'Note.md'};
 p.deviceInline={localResponse:()=>({record:{request,state:{turnId:'turn'}},host:{environmentId:'machine'}})};p.checkRecoveryBlock=async()=>{};
 p.recoveryProject=async()=>project('connect');p.projects=()=>[];
 p.noProjectTarget=async()=>({project:composerProject});
 p.readChatThread=async()=>({id:'thread',projectId:'no-project',session:{activeTurnId:'turn'}});
 p.titlePreparation=()=>undefined;
 p.sendChat=async(_prompt:string,_note:unknown,options:any)=>{sent.push(options.projectOverrideKey);};
 const context={editor:{},view:{}};
 await p.sendInlineSteering('reply','Steer',{path:'Note.md'},context,{projectOverrideKey:composerKey});
 return sent;
}
test('a No project composer steers its running thread through the route the composer chose',async()=>{
 assert.deepEqual(await steer('thread:no-project',project('local')),['local:no-project']);
});
test('a No project composer on another machine cannot steer the running thread',async()=>{
 await assert.rejects(steer('thread:no-project',project('other')),/Steering must use the running thread’s project/);
});
