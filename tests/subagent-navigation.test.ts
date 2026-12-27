import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installElementHelpers} from './dom-factories';
import {sidebarTarget} from '../src/conversations/sidebar-thread-model';
import {t3Api} from '../src/connection/t3-api';
import {parseHTML} from 'linkedom';
const compiled=build({entryPoints:['src/conversations/sidebar-thread-view.ts'],bundle:true,platform:'browser',format:'cjs',write:false});
const reference={version:1 as const,environmentId:'local',threadId:'parent',runId:'run',subagentId:'task'};
const at='2026-11-16T12:00:00.000Z';
async function fixture(remote=false){
 const module={exports:{} as any};class Component{}const {document}=parseHTML('<html><body></body></html>');
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:()=>({Component,ItemView:Component,FuzzySuggestModal:Component,Modal:Component,Platform:{isMobile:false},Setting:Component,Notice:Component,setIcon(){}}),document});
 const opened:any[]=[],reads:any[]=[];
 let runId='run',removed=false,deleted=false,wrongIdentity=false;
 const child=()=>({id:'task',runId,title:'Check configuration',status:'running',childThreadId:remote?null:'child',...(remote?{remoteChild:{environmentId:'remote',threadId:'child',label:'Remote'}}:{})});
 const owner=new module.exports.SidebarThreads({}, {}, {uuid:()=>'',access:async(environment:string)=>({origin:'https://synthetic.invalid',api:async(path:string)=>{
  reads.push([environment,path]);const parent=path.includes('/parent?');
  return {snapshotSequence:1,projection:{thread:{id:wrongIdentity?'wrong':parent?'parent':'child',projectId:parent?'parent-project':'child-project',...(deleted&&!parent?{deletedAt:'2026-01-01T00:00:00Z'}:{})},runs:parent?[{id:'run',ordinal:1,status:'completed',userMessageId:'prompt'}]:[],messages:[],runtimeRequests:[],turnItems:[],subagents:parent&&!removed?[child()]:[]}};
 }})});
 owner.open=async(target:any,snapshot?:any)=>{assert.ok(sidebarTarget(target));opened.push({target,snapshot});};
 return {owner,opened,reads,remove:()=>{removed=true;},wrongRun:()=>{runId='other';},wrongIdentity:()=>{wrongIdentity=true;},deleteChild:()=>{deleted=true;}};
}
for(const remote of [false,true])test(`a ${remote?'remote':'local'} row opens only its fresh canonical child in the subagent sidebar`,async()=>{
 const f=await fixture(remote);await f.owner.openSubagent(reference);
 assert.equal(f.opened.length,1);const {target,snapshot}=f.opened[0];
 assert.equal(target.kind,'subagent');assert.equal(target.threadId,'child');assert.equal(target.projectId,'child-project');assert.equal(target.environmentId,remote?'remote':'local');assert.equal(target.parent.threadId,'parent');assert.equal(target.parent.projectId,'parent-project');assert.equal(target.parent.environmentId,'local');
 assert.equal(snapshot.thread.id,'child');
 assert.deepEqual(f.reads.map(([environment])=>environment),remote?['local','remote']:['local','local']);assert.ok(f.reads.every(([,path])=>!path.includes('dispatch')));
});
for(const failure of ['remove','wrongRun','wrongIdentity','deleteChild'] as const)test(`unavailable or mismatched subagents fail closed (${failure})`,async()=>{
 const f=await fixture();f[failure]();await assert.rejects(f.owner.openSubagent(reference));assert.equal(f.opened.length,0);
});

test('openSubagent performs zero tool-hydration RPCs, skips parent history when bounded has the subagent, and seeds the view immediately',async()=>{
 const {document,window}=parseHTML('<html><body></body></html>');
 installElementHelpers(window);
 class Component{addChild(){}removeChild(){}}
 class ItemView extends Component{app:any;contentEl:any;leaf:any;constructor(leaf:any){super();this.leaf=leaf;this.app=app;this.contentEl=leaf.contentEl;}async setState(){}}
 const watches:any[]=[],httpPaths:string[]=[];
 let socketOpens=0,view!:any;
 const leaf:any={contentEl:document.createElement('div'),async setViewState(state:any){
  view=new module.exports.SidebarThreadView(leaf,owner,'subagent');leaf.view=view;await view.onOpen();await view.setState(state.state,{});
 }};
 document.body.appendChild(leaf.contentEl);
 const app:any={workspace:{requestSaveLayout(){},getLeavesOfType:()=>[],getRightLeaf:()=>leaf,revealLeaf:async()=>{}}};
 const module={exports:{} as any};
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:()=>({Component,ItemView,FuzzySuggestModal:Component,Modal:Component,Platform:{isMobile:false},Setting:Component,Notice:Component,setIcon(){},MarkdownRenderer:{render:async(_app:any,text:string,el:any)=>{el.textContent=text;}}}),document});
 const omittedTools=(prefix:string,runId:string)=>Array.from({length:40},(_,i)=>({id:`${prefix}-tool-${i}`,type:'command_execution',runId,ordinal:i+1,status:'completed',outputOmitted:true,updatedAt:at}));
 const api=t3Api(async path=>{
  httpPaths.push(path);
  if(path.includes('/parent/bounded')){
   return {snapshotSequence:10,hasMoreHistory:true,historyCursor:'page-1',projection:{
    thread:{id:'parent',projectId:'parent-project',title:'Parent Thread',latestRunId:'latest-run'},
    runs:[{id:'run',ordinal:1,status:'completed',userMessageId:'p1'},{id:'latest-run',ordinal:2,status:'completed',userMessageId:'p2'}],
    messages:[],runtimeRequests:[],turnItems:omittedTools('parent','run'),
    subagents:[{id:'task',runId:'run',title:'Inspect config',status:'completed',childThreadId:'child'}],
   }};
  }
  if(path.includes('/child/bounded')){
   return {snapshotSequence:25,hasMoreHistory:false,projection:{
    thread:{id:'child',projectId:'child-project',title:'Inspect config',latestRunId:'child-run'},
    runs:[{id:'child-run',ordinal:1,status:'completed',userMessageId:'c-prompt'}],
    messages:[{id:'c-prompt',role:'user',runId:'child-run',text:'Check setup',streaming:false,createdAt:at},{id:'c-reply',role:'assistant',runId:'child-run',text:'Seeded reply body',streaming:false,createdAt:at}],
    runtimeRequests:[],turnItems:omittedTools('child','child-run'),subagents:[],
   }};
  }
  throw Error('Unexpected request: '+path);
 },'https://synthetic.invalid',()=>{socketOpens++;throw Error('Must not open unary hydration socket during openSubagent');});
 const owner=new module.exports.SidebarThreads(app,{},{
  uuid:()=>'id',projects:()=>[],
  access:async()=>({origin:'https://synthetic.invalid',api}),
  watch:(target:any,callbacks:any)=>{const entry={target,callbacks,stopped:false};watches.push(entry);return {stop:()=>{entry.stopped=true;}};},
 });
 try{
  await owner.openSubagent(reference);
  assert.deepEqual(httpPaths,['/api/orchestration/threads/parent/bounded?compactTurnItems=1','/api/orchestration/threads/child/bounded?compactTurnItems=1']);
  assert.equal(socketOpens,0,'Validation must perform zero getTurnItem hydration RPCs');
  assert.equal(watches.length,1,'Subagent view must not start a parentMonitor watch');
  assert.equal(watches[0].target.threadId,'child');
  assert.equal(leaf.contentEl.querySelector('.t3-chat-status')!.hidden,true,'Seeded snapshot renders immediately without Connecting placeholder');
  assert.match(leaf.contentEl.textContent!,/Seeded reply body/);
  assert.match(leaf.contentEl.textContent!,/Context from · Parent Thread/);
  // Background watch delivering a hydrated snapshot at the SAME snapshotSequence must still be accepted.
  watches[0].callbacks.item({kind:'snapshot',snapshot:{snapshotSequence:25,thread:{id:'child',projectId:'child-project',title:'Inspect config',messages:[{id:'c-prompt',role:'user',turnId:'child-run',text:'Check setup',streaming:false,createdAt:at},{id:'c-reply',role:'assistant',turnId:'child-run',text:'Seeded reply body',streaming:false,createdAt:at}],activities:[{id:'v2:child-tool-0',kind:'tool.completed',turnId:'child-run',summary:'command',payload:{toolCallId:'child-tool-0',status:'completed',data:{output:'Hydrated tool detail'}}}]}}});
  await Promise.resolve();await Promise.resolve();
  assert.match(leaf.contentEl.textContent!,/Seeded reply body/);
 }finally{api.disposeUnaryRpc?.();await view?.onClose();}
});

test('openSubagent paginates parent history only when absent from bounded and stops on the page where the subagent is found',async()=>{
 const module={exports:{} as any};class Component{}const {document}=parseHTML('<html><body></body></html>');
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,require:()=>({Component,ItemView:Component,FuzzySuggestModal:Component,Modal:Component,Platform:{isMobile:false},Setting:Component,Notice:Component,setIcon(){}}),document});
 const httpPaths:string[]=[],opened:any[]=[];
 const api=t3Api(async path=>{
  httpPaths.push(path);
  if(path.includes('/parent/bounded')){
   return {snapshotSequence:10,hasMoreHistory:true,historyCursor:'page-1',projection:{
    thread:{id:'parent',projectId:'parent-project',title:'Long thread',latestRunId:'run-50'},
    runs:[{id:'run-50',ordinal:50,status:'completed'}],messages:[],runtimeRequests:[],turnItems:[],subagents:[],
   }};
  }
  if(path.includes('cursor=page-1'))return {items:[{sourceThreadId:'parent',item:{id:'unrelated',type:'command_execution',runId:'run-40',ordinal:40,status:'completed',outputOmitted:true}}],hasMoreHistory:true,nextCursor:'page-2'};
  if(path.includes('cursor=page-2'))return {items:[{sourceThreadId:'parent',item:{id:'sub-item',subagentId:'task',type:'subagent',runId:'run',ordinal:20,title:'Old subagent',status:'completed',childThreadId:'child'}}],hasMoreHistory:true,nextCursor:'page-3'};
  if(path.includes('cursor=page-3'))throw Error('Must stop paginating once the subagent is found');
  if(path.includes('/child/bounded')){
   return {snapshotSequence:3,hasMoreHistory:false,projection:{
    thread:{id:'child',projectId:'child-project',title:'Old subagent'},runs:[],messages:[],runtimeRequests:[],turnItems:[],subagents:[],
   }};
  }
  throw Error('Unexpected path: '+path);
 },'https://synthetic.invalid',()=>{throw Error('Must not open unary socket');});
 const owner=new module.exports.SidebarThreads({},{},{uuid:()=>'',access:async()=>({origin:'https://synthetic.invalid',api})});
 owner.open=async(target:any)=>{opened.push(target);};
 try{
  await owner.openSubagent(reference);
  assert.equal(opened.length,1);assert.equal(opened[0].threadId,'child');
  assert.deepEqual(httpPaths,['/api/orchestration/threads/parent/bounded?compactTurnItems=1','/api/orchestration/threads/parent/history?cursor=page-1','/api/orchestration/threads/parent/history?cursor=page-2','/api/orchestration/threads/child/bounded?compactTurnItems=1']);
 }finally{api.disposeUnaryRpc?.();}
});
