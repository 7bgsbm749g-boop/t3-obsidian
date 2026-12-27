import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {machineRoute,pickNoProjectRoute as pick} from '../src/projects/no-project-machine';

const connect={id:'connect',name:'VPS',url:'https://relay.invalid',environmentId:'vps',managed:true};
const local={id:'local',name:'VPS',url:'http://127.0.0.1:3773',environmentId:'vps'};
const laptop={id:'laptop',name:'Laptop',url:'https://laptop.invalid',environmentId:'laptop',managed:true};

test('No project uses this computer’s machine first, as T3 does',()=>{
  assert.equal(pick([laptop,connect,local],'laptop',{connectionId:'laptop',environmentId:'laptop'}),'connect');
});
test('without this computer, No project uses the last chosen machine, then the vault’s machine, then the first machine',()=>{
  assert.equal(pick([laptop,connect],'vps',{connectionId:'laptop',environmentId:'laptop'}),'connect');
  assert.equal(pick([laptop,connect],undefined,{connectionId:'',environmentId:'vps'}),'connect');
  assert.equal(pick([laptop,connect],'removed'),'laptop');
  assert.equal(pick([]),undefined);
  // A vault that names no machine (this desktop's own folder) does not stop the guess.
  assert.equal(pick([laptop,connect],undefined,{connectionId:''}),'laptop');
});
test('a vault machine that is not connected keeps its identity, so the send asks to reconnect it',()=>{
  assert.equal(pick([laptop,connect],undefined,{connectionId:'offline',environmentId:'offline'}),'offline');
  // Saved with only a machine ID, or (legacy) only a route ID.
  assert.equal(pick([laptop,connect],undefined,{connectionId:'',environmentId:'offline'}),'environment:offline');
  assert.equal(pick([laptop,connect],undefined,{connectionId:'offline'}),'offline');
  assert.equal(pick([laptop,connect],'vps',{connectionId:'offline'}),'connect');
});
test('without paired routes, No project picks deterministically among discovered account machines',()=>{
  const discovered=[{id:'environment:laptop',environmentId:'laptop'},{id:'environment:vps',environmentId:'vps'}];
  assert.equal(pick([],undefined,undefined,discovered),'environment:laptop');
  assert.equal(pick([],'vps',undefined,discovered),'environment:vps');
  assert.equal(pick([],'removed',undefined,discovered),'environment:laptop');
  assert.equal(pick([],undefined,{connectionId:'offline',environmentId:'offline'},discovered),'offline');
  assert.equal(pick([],undefined,{connectionId:'',environmentId:'vps'},discovered),'environment:vps');
  assert.equal(pick([laptop],'vps',undefined,[discovered[1]]),'environment:vps');
});
test('a machine is reached through its first route in Connection settings order',()=>{
  assert.equal(machineRoute([laptop,connect,local],'vps')?.id,'connect');
  assert.equal(machineRoute([local,connect],'vps')?.id,'local');
});

async function plugin(paired:object[],routeOrder:string[]=[]){
  class Base{}
  const module=await loadPlugin({Plugin:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Platform:{isMobile:false},Notice:class{}});
  const value=new module.exports.default(),saved:any[]=[];
  value.app={vault:{adapter:{}}};value.saveDeviceState=async()=>{saved.push(value.noProjectChoice);};
  value.settings={paired,folderLinks:[],directProjects:[]};value.routeOrder=routeOrder;
  return {value,saved};
}
const project=(connectionId:string,id='project')=>({id,title:'Project',workspaceRoot:'/work',connectionId});

test('No project follows the route order: T3 Connect first sends through T3 Connect',async()=>{
  const {value}=await plugin([local,connect],['connect','local']);
  assert.equal(value.defaultNoProjectMachine(),'connect');
  // A key saved with the This computer route still names the machine, so it uses T3 Connect too.
  assert.equal(value.noProjectRoute('thread:no-project:local'),'connect');
});
test('projects of one machine follow the same route order',async()=>{
  const {value}=await plugin([local,connect],['connect','local']);
  value.settings.directProjects=[project('local'),project('connect')];
  assert.equal(value.projects().map((item:{connectionId:string})=>item.connectionId).join(),'connect');
  value.routeOrder=['local','connect'];
  assert.equal(value.projects().map((item:{connectionId:string})=>item.connectionId).join(),'local');
});
test('with two machines and no machine on this computer, opening the composer picks a machine without asking',async()=>{
  const {value,saved}=await plugin([laptop,connect]);
  assert.equal(value.defaultNoProjectMachine(),'laptop');
  assert.equal(value.noProjectLabel('thread:no-project'),'No project · Laptop');
  value.rememberNoProjectMachine('connect');
  assert.equal(value.defaultNoProjectMachine(),'connect');
  assert.equal(value.noProjectLabel('thread:no-project'),'No project · VPS');
  assert.equal(saved.at(-1),'vps');
});
test('one machine keeps the plain No project label',async()=>{
  const {value}=await plugin([local,connect]);
  assert.equal(value.noProjectLabel('thread:no-project'),'No project');
});
test('a send never moves from a disconnected vault machine to another machine',async()=>{
  const {value}=await plugin([laptop,connect]);
  value.readNoProjectProject=async()=>{throw Error('No machine may be read');};
  value.settings.vaultHost={connectionId:'offline',workspaceRoot:'/vault'};
  await assert.rejects(value.noProjectTarget(),/Reconnect the selected T3 machine/);
  value.settings.vaultHost={connectionId:'',environmentId:'offline',workspaceRoot:'/vault'};value.cloudMachines=[];
  await assert.rejects(value.noProjectTarget(),/Refresh T3 connections/);
});
test('the No project machine is fixed when the composer opens, and is saved only when the user chooses it',async()=>{
  const {value,saved}=await plugin([laptop,connect]);
  value.noteThread=()=>undefined;
  const composer=value.destinationContext({path:'Note.md'});
  const key=composer.getDefaultProjectKey();
  assert.equal(key,'thread:no-project:laptop');
  assert.equal(composer.getProjectChoices().map((choice:{key:string})=>choice.key).filter((k:string)=>k.startsWith('thread:no-project')).join(),'thread:no-project:laptop,thread:no-project:connect');
  // Discovery now ranks the VPS first; this composer still sends to the machine it showed.
  value.settings.paired=[connect,laptop];
  assert.equal(value.noProjectRoute(key),'laptop');
  assert.equal(value.defaultNoProjectMachine(),'connect');
  // A synced vault machine change while the composer is open does not move it either.
  value.settings.vaultHost={connectionId:'connect',environmentId:'vps',workspaceRoot:'/vault'};
  assert.equal(value.noProjectRoute(key),'laptop');
  assert.equal(saved.length,0,'Opening the composer saves no machine choice');
  // A composer opened on the vault's machine keeps it when Sync changes the vault machine.
  value.settings.vaultHost={connectionId:'laptop',environmentId:'laptop',workspaceRoot:'/vault'};
  const vaultKey=value.destinationContext({path:'Note.md'}).getDefaultProjectKey();
  value.settings.vaultHost={connectionId:'connect',environmentId:'vps',workspaceRoot:'/vault'};
  assert.equal(value.noProjectRoute(vaultKey),'laptop');
  // A sole machine used without the picker is not saved as a choice.
  const paired=value.settings.paired;value.settings.paired=[];value.settings.vaultHost=undefined;value.cloudMachines=[];
  value.vaultMachines=()=>[{id:'environment:vps',name:'VPS',environmentId:'vps'}];
  await assert.rejects(value.noProjectTarget(),/Refresh T3 connections/);
  assert.equal(saved.length,0);
  value.settings.paired=paired;
  await composer.chooseProject(key);
  assert.equal(saved.at(-1),'laptop');
});
test('an offline machine’s saved No project stays out of the project list',async()=>{
  const {value}=await plugin([laptop,connect]);
  const scratch=project('laptop','laptop-scratch'),work=project('laptop','laptop-work');
  assert.equal(value.isNoProject(scratch),false);
  value.knowNoProject('laptop','laptop-scratch');
  assert.equal(value.isNoProject(scratch),true);
  assert.equal(value.isNoProject(work),false);
  // The same ID on another machine is a different project, also after this session opens it.
  assert.equal(value.isNoProject(project('connect','laptop-scratch')),false);
  value.noProjectProjects.set('laptop',scratch);
  assert.equal(value.isNoProject(project('connect','laptop-scratch')),false);
});
test('opening the composer with two unpaired cloud machines picks deterministically and lists every machine without duplicates',async()=>{
  const {value,saved}=await plugin([]);
  value.noteThread=()=>undefined;
  value.cloudMachines=[
    {environmentId:'laptop',name:'Laptop',url:'https://laptop.invalid'},
    {environmentId:'vps',name:'VPS',url:'https://relay.invalid'},
  ];
  const composer=value.destinationContext({path:'Note.md'});
  assert.equal(composer.getDefaultProjectKey(),'thread:no-project:environment:laptop');
  assert.equal(composer.getProjectName(),'No project · Laptop');
  assert.deepEqual(JSON.parse(JSON.stringify(composer.getProjectChoices())),[
    {key:'folder:new:environment:laptop',label:'New project · Laptop'},
    {key:'folder:new:environment:vps',label:'New project · VPS'},
    {key:'thread:no-project:environment:laptop',label:'No project · Laptop'},
    {key:'thread:no-project:environment:vps',label:'No project · VPS'},
  ]);
  assert.equal(saved.length,0);
  // Remembering the second cloud machine makes it the deterministic default on the next open.
  await composer.chooseProject('thread:no-project:environment:vps');
  assert.equal(saved.at(-1),'vps');
  const next=value.destinationContext({path:'Note.md'});
  assert.equal(next.getDefaultProjectKey(),'thread:no-project:environment:vps');
  assert.equal(next.getProjectName(),'No project · VPS');
  assert.deepEqual(JSON.parse(JSON.stringify(next.getProjectChoices().map((choice:{key:string})=>choice.key))),[
    'folder:new:environment:laptop',
    'folder:new:environment:vps',
    'thread:no-project:environment:vps',
    'thread:no-project:environment:laptop',
  ]);
  // Once that cloud machine pairs, the composer's captured key resolves to its paired route with no duplicates.
  value.settings.paired=[connect];
  assert.equal(value.noProjectRoute(next.getDefaultProjectKey()),'connect');
  assert.equal(next.getProjectName(),'No project · VPS');
  assert.deepEqual(JSON.parse(JSON.stringify(next.getProjectChoices().map((choice:{key:string})=>choice.key))),[
    'folder:new:connect',
    'folder:new:environment:laptop',
    'thread:no-project:environment:vps',
    'thread:no-project:environment:laptop',
  ]);
});
test('the sidebar finds the project of a folder that was linked through another route of the machine',async()=>{
  const {value}=await plugin([local,connect],['connect','local']);
  value.settings.directProjects=[project('local'),project('connect')];value.settings.folderLinks=[{id:'link',folderPath:'Work',projectId:'project',connectionId:'local',environmentId:'vps',workspaceRoot:'/work'}];
  value.noteThread=()=>undefined;value.connection=(entry:any)=>[local,connect].find(route=>route.id===entry.connectionId);value.projectChoiceLabel=()=>'Project';
  assert.equal(value.sidebarProjects().length,1);assert.match(value.sidebarProjects()[0].key,/connect/);
  assert.equal(value.sidebarNoteProject('Work/Note.md')?.projectId,'project');assert.equal(value.sidebarNoteProject('Other/Note.md'),undefined);
});
