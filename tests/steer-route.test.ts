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
