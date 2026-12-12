import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from './obsidian-context';
import {machineRoute,noProjectEnvironment} from '../src/projects/no-project-machine';

const connect={id:'connect',name:'VPS',url:'https://relay.invalid',environmentId:'vps',managed:true};
const local={id:'local',name:'VPS',url:'http://127.0.0.1:3773',environmentId:'vps'};
const laptop={id:'laptop',name:'Laptop',url:'https://laptop.invalid',environmentId:'laptop',managed:true};

test('No project uses this computer’s machine first, as T3 does',()=>{
  assert.equal(noProjectEnvironment([laptop,connect,local],'laptop','laptop'),'vps');
});
test('without this computer, No project uses the last chosen machine, then the vault’s machine, then the first machine',()=>{
  assert.equal(noProjectEnvironment([laptop,connect],'vps','laptop'),'vps');
  assert.equal(noProjectEnvironment([laptop,connect],undefined,'vps'),'vps');
  // A vault machine that is not connected is kept, so the send asks to reconnect it.
  assert.equal(noProjectEnvironment([laptop,connect],undefined,'offline'),'offline');
  assert.equal(noProjectEnvironment([laptop,connect],'vps','offline'),'vps');
  assert.equal(noProjectEnvironment([laptop,connect],'removed'),'laptop');
  assert.equal(noProjectEnvironment([]),undefined);
});
test('a machine is reached through its first route in Connection settings order',()=>{
  assert.equal(machineRoute([laptop,connect,local],'vps')?.id,'connect');
  assert.equal(machineRoute([local,connect],'vps')?.id,'local');
});

async function plugin(paired:object[],routeOrder:string[]=[]){
  class Base{}
  const module={exports:{} as any};
  runInNewContext(await readFile('dist/main.js','utf8'),{module,exports:module.exports,require:(id:string)=>{assert.equal(id,'obsidian');return {Plugin:Base,Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Platform:{isMobile:false},Notice:class{}};},crypto:webcrypto,URL,TextEncoder,TextDecoder,console,document:{createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML;}})}});
  const value=new module.exports.default(),saved:any[]=[];
  value.app={vault:{adapter:{}}};value.saveDeviceState=async()=>{saved.push(value.noProjectChoice);};
  value.settings={paired,folderLinks:[],directProjects:[],projects:[]};value.routeOrder=routeOrder;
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
test('an offline machine’s saved No project stays out of the project list',async()=>{
  const {value}=await plugin([laptop,connect]);
  const scratch=project('laptop','laptop-scratch'),work=project('laptop','laptop-work');
  assert.equal(value.isNoProject(scratch),false);
  value.knowNoProject('laptop','laptop-scratch');
  assert.equal(value.isNoProject(scratch),true);
  assert.equal(value.isNoProject(work),false);
  // The same ID on another machine is a different project.
  assert.equal(value.isNoProject(project('connect','laptop-scratch')),false);
});
