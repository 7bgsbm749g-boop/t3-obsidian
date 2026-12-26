import {moveSmartNotes} from '../src/notes/smart-send';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {randomUUID} from 'node:crypto';
import {applyThreadItem} from '../src/conversations/inline-thread';
import {findRunImport} from '../src/conversations/run-import-receipt';
import {responseAnchor} from '../src/responses/native-response-projection';
import {localResponseRange} from '../src/responses/local-response-binding';
import {updateResponseBindingData} from '../src/responses/response-binding-data';
import {attachAllImportRuns,runImportResultMessage} from '../src/conversations/run-import';
import {readImportRuns} from '../src/conversations/import-source';
import {displayCommand,type ThreadDisplay} from '../src/conversations/thread-display';
import {t3Api} from '../src/connection/t3-api';
import {DeviceResponseManager} from '../src/responses/device-local-responses';
import {responseBindingRequests} from '../src/responses/response-binding-data';
import type {LocalResponseSaveResult} from '../src/responses/local-response-save';

type SaveOutcome=LocalResponseSaveResult|((id:string)=>LocalResponseSaveResult|Promise<LocalResponseSaveResult>);

const drain=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
async function fixture(){
  class Base{}
  const api={Plugin:Base,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice:Base};
  const source={threadId:randomUUID(),projectId:randomUUID(),environmentId:'synthetic-machine'},messageId=randomUUID(),file={path:'Import.md'};
  let document='Synthetic note.\n';const registered:any[]=[],waits:string[]=[];
  const module=await loadPlugin(api,{URLSearchParams,setTimeout,clearTimeout});
  const plugin=new module.exports.default();
  plugin.app={loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},workspace:{getLeavesOfType:()=>[]},vault:{getFileByPath:(path:string)=>path===file.path?file:undefined,getMarkdownFiles:()=>assert.fail('Vault enumeration is retired'),read:async()=>document,process:async(_file:any,change:(value:string)=>string)=>document=change(document)}};
  plugin.settings={vaultId:randomUUID(),inlineStreaming:{enabled:true},responseBindings:{},noteThreads:[]};
  plugin.save=async()=>{};
  let saveResult:SaveOutcome={saved:false,reason:'note-changed'};
  plugin.deviceInline={register:async(request:any)=>{assert.ok(localResponseRange(document,request.id,[request]));registered.push(request);plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,request,'synthetic');},waitForSave:async(id:string)=>{waits.push(id);return typeof saveResult==='function'?saveResult(id):saveResult;}};
  plugin.connection=()=>({environmentId:source.environmentId});
  plugin.localResponseTarget=async()=>({environmentId:source.environmentId,workspaceRoot:'/synthetic',directory:'.obsidian/inline'});
  const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[{id:messageId,role:'user',text:'Synthetic prompt',createdAt:'2026-10-20T00:00:00Z',turnId:'synthetic-run',streaming:false},{id:'answer',role:'assistant',text:'Synthetic final',createdAt:'2026-10-20T00:01:00Z',turnId:'synthetic-run',streaming:false}],activities:[],latestTurn:{turnId:'synthetic-run',messageId,requestedAt:'2026-10-20T00:00:00Z',completedAt:'2026-10-20T00:01:00Z',state:'completed'},session:{status:'ready',activeTurnId:null}}}}).state;
  const readHistory=plugin.readImportHistory.bind(plugin);
  plugin.readImportHistory=async()=>({source,state,title:'Synthetic completed run'});
  return {plugin,source,messageId,registered,waits,readHistory,read:()=>document,write:(text:string)=>{document=text;},move:(path:string)=>{moveSmartNotes(plugin.smartData(),file.path,path);file.path=path;},saveResult:(value:SaveOutcome)=>{saveResult=value;},import:()=>plugin.importRun(file.path,{id:source.projectId},source.threadId,messageId,false)};
}

test('picker registration reuses its catalog and reads the complete selected answer once',async()=>{
 const h=await fixture(),paths:string[]=[];
 const canonical={snapshotSequence:5,nextOrdinal:null,hasMoreHistory:true,thread:{id:h.source.threadId,projectId:h.source.projectId,title:'Selected'},runs:[{id:'selected-run',ordinal:1,userMessageId:h.messageId,status:'completed',requestedAt:'2026-10-20T00:00:00Z'}],messages:[{id:h.messageId,role:'user',runId:'selected-run',text:'Fresh canonical prompt',streaming:false,createdAt:'2026-10-20T00:00:00Z'},{id:'answer',role:'assistant',runId:'selected-run',text:'Complete selected answer',streaming:false,createdAt:'2026-10-20T00:01:00Z'}],turnItems:[]};
 h.plugin.inlineThreadAccess=async()=>({origin:'https://synthetic',api:async(path:string)=>{paths.push(path);return {snapshotSequence:canonical.snapshotSequence,hasMoreHistory:false,projection:canonical};}});
 const catalog=[{messageId:h.messageId,turnId:'selected-run',turn:{turnId:'selected-run',messageId:h.messageId,state:'completed'},status:'Completed',prompt:'Cached prompt',createdAt:'2026-10-20T00:00:00Z'}];
 const history=await h.readHistory({id:h.source.projectId},h.source.threadId,h.messageId,catalog);
 assert.equal(paths.length,1);assert.ok(paths[0].includes('importRuns=true'));assert.equal(history.run.turnId,'selected-run');assert.equal(history.state.messages.find((message:any)=>message.id===h.messageId).text,'Fresh canonical prompt');assert.equal(history.state.messages.find((message:any)=>message.id==='answer').text,'Complete selected answer');
});

test('a stale picker root cannot import another canonical source prompt',async()=>{
 const h=await fixture();
 h.plugin.inlineThreadAccess=async()=>({origin:'https://synthetic',api:async()=>({snapshotSequence:5,hasMoreHistory:false,projection:{thread:{id:h.source.threadId,projectId:h.source.projectId,title:'Selected'},runs:[{id:'selected-run',ordinal:1,userMessageId:'different',status:'completed',requestedAt:'2026-10-20T00:00:00Z'}],messages:[{id:'different',role:'user',runId:'selected-run',text:'Another root',streaming:false}],turnItems:[]}})});
 const catalog=[{messageId:h.messageId,turnId:'selected-run',turn:{turnId:'selected-run',messageId:h.messageId,state:'completed'},status:'Completed',prompt:'Cached prompt',createdAt:'2026-10-20T00:00:00Z'}];
 await assert.rejects(h.readHistory({id:h.source.projectId},h.source.threadId,h.messageId,catalog),/no longer belongs/);assert.equal(h.registered.length,0);
});

test('a completed import cannot report success before its checked save finishes',async()=>{
  const h=await fixture();let release!:(value:LocalResponseSaveResult)=>void;const save=new Promise<LocalResponseSaveResult>(resolve=>{release=resolve;});h.saveResult(()=>save);
  let returned=false;const pending=h.import().then((result:any)=>{returned=true;return result;});await drain();
  assert.equal(returned,false);assert.equal(h.waits.length,1);assert.equal(h.registered.length,1);assert.match(h.read(),/:::send-to-t3-response/);
  const id=h.registered[0].id;h.write(h.read().replace(responseAnchor(id),'Synthetic final'));release({saved:true});
  const result=await pending;assert.equal(result.saveState,'saved');assert.equal(runImportResultMessage(result),'Response imported and saved.');assert.doesNotMatch(h.read(),/:::send-to-t3-response/);
});
test('a checked note-change refusal reports a pending import, and reimport resumes its binding without another block',async()=>{
  const h=await fixture(),first=await h.import(),original=h.read();
  assert.equal(first.saveState,'pending');assert.equal(first.pendingReason,'note-changed');assert.match(runImportResultMessage(first),/not saved yet.*destination changed/);
  const second=await h.import();assert.equal(second.duplicate,true);assert.equal(second.saveState,'pending');assert.equal(h.registered.length,2);assert.equal(h.waits.length,2);
  assert.equal(h.registered[0].id,h.registered[1].id);assert.equal(h.read(),original);assert.equal(h.read().match(/:::send-to-t3-response /g)?.length,1);
});
test('a missing settings record can be recovered with the existing receipt identity after an observed note move',async()=>{
  const h=await fixture();await h.import();const original=h.read(),receipt=findRunImport(original,h.source,h.messageId)!;
  h.plugin.settings.responseBindings={};h.move('Moved.md');await h.import();
  assert.equal(h.registered.length,2);assert.equal(h.registered[1].id,receipt.bindingId);assert.equal(h.registered[1].notePath,'Moved.md');assert.equal(h.read(),original);
});
test('reimport preserves an already saved response and its user edits without registering or saving again',async()=>{
  const h=await fixture();await h.import();const id=h.registered[0].id;
  h.write(h.read().replace(responseAnchor(id),'Synthetic final with a user edit.'));const original=h.read(),result=await h.import();
  assert.equal(result.duplicate,true);assert.equal(result.saveState,'saved');assert.equal(h.registered.length,1);assert.equal(h.waits.length,1);assert.equal(h.read(),original);
});
test('history and attachment failures preserve the previous thread',async()=>{
  for(const stage of ['history','register']){
    const h=await fixture(),previous={notePath:'Import.md',threadId:'previous',projectId:'other-project',workspaceRoot:'/other',connectionId:'',selectedAt:'2026-10-19T00:00:00Z'};
    h.plugin.settings.noteThreads=[previous];
    if(stage==='history')h.plugin.readImportHistory=async()=>{throw Error('History unavailable');};
    else h.plugin.deviceInline.register=async()=>{throw Error('Registration failed');};
    await assert.rejects(h.import(),stage==='history'?/History unavailable/:/Registration failed/);
    assert.deepEqual(h.plugin.settings.noteThreads,[previous]);assert.equal(h.plugin.busy,false);
  }
});

async function realAllRunsFixture(count:number,options:{failTurnItemOn?:(itemId:string)=>boolean}={}){
  class Base{}
  const api={Plugin:Base,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice:Base};
  const source={threadId:randomUUID(),projectId:randomUUID(),environmentId:'synthetic-machine'},file={path:'Existing.md'};
  const existingHeader='# Existing note\n\nKeep this existing text.\n';
  let document=existingHeader;
  const module=await loadPlugin(api,{URLSearchParams,setTimeout,clearTimeout});
  const plugin=new module.exports.default();
  plugin.app={
    loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},
    workspace:{getLeavesOfType:()=>[]},
    vault:{
      getFileByPath:(path:string)=>path===file.path?file:undefined,
      getMarkdownFiles:()=>assert.fail('Vault enumeration is retired'),
      read:async()=>document,
      process:async(_file:any,change:(value:string)=>string)=>{document=change(document);return document;},
      adapter:{exists:async(path:string)=>path===file.path},
    },
  };
  plugin.settings={vaultId:randomUUID(),inlineStreaming:{enabled:true},responseBindings:{},noteThreads:[]};
  plugin.save=async()=>{};
  plugin.connection=()=>({environmentId:source.environmentId});
  plugin.localResponseTarget=async()=>({environmentId:source.environmentId,workspaceRoot:'/synthetic',directory:'.obsidian/inline'});

  const at=(minutes:number)=>new Date(Date.UTC(2026,9,20,10,minutes)).toISOString();
  const thread={id:source.threadId,projectId:source.projectId,title:'Multi-run thread'};
  const runs=Array.from({length:count},(_,index)=>{
    const n=index+1;
    return {
      n,
      runId:`run-${n}`,
      messageId:`prompt-${n}`,
      answerId:`answer-${n}`,
      itemId:`item-answer-${n}`,
      prompt:`Prompt ${n}`,
      answer:`Verified final answer ${n}.`,
      requestedAt:at(n*2),
      completedAt:at(n*2+1),
    };
  });
  const makeProjection=(subset:typeof runs)=>({
    thread,
    runs:subset.map(r=>({id:r.runId,ordinal:r.n,userMessageId:r.messageId,status:'completed',requestedAt:r.requestedAt,completedAt:r.completedAt})),
    messages:subset.flatMap(r=>[
      {id:r.messageId,role:'user',runId:r.runId,text:r.prompt,streaming:false,createdAt:r.requestedAt},
      {id:r.answerId,role:'assistant',runId:r.runId,text:r.answer,streaming:false,createdAt:r.completedAt},
    ]),
    turnItems:subset.map(r=>({id:r.itemId,threadId:source.threadId,runId:r.runId,messageId:r.answerId,type:'assistant_message',text:r.answer,streaming:false,status:'completed',ordinal:r.n*2,updatedAt:r.completedAt})),
    visibleTurnItems:[],
  });
  const requests:string[]=[];
  const httpApi=t3Api(async(path)=>{
    requests.push(path);
    if(path.includes('/bounded?')){
      const latest=runs.at(-1)!;
      return {snapshotSequence:20,hasMoreHistory:runs.length>1,historyCursor:runs.length>1?'older-runs':null,turnItemsOmitLocalVisible:true,projection:makeProjection([latest])};
    }
    if(path.includes('/history?')){
      const older=runs.slice(0,-1);
      return {
        snapshotSequence:20,
        hasMoreHistory:false,
        nextCursor:null,
        items:older.flatMap(r=>[
          {sourceThreadId:source.threadId,item:{id:`item-${r.messageId}`,type:'user_message',messageId:r.messageId,runId:r.runId,text:r.prompt,streaming:false,ordinal:r.n*2-1,startedAt:r.requestedAt}},
          {sourceThreadId:source.threadId,item:{id:r.itemId,type:'assistant_message',messageId:r.answerId,runId:r.runId,text:r.answer,streaming:false,status:'completed',ordinal:r.n*2,startedAt:r.completedAt,updatedAt:r.completedAt}},
        ]),
      };
    }
    throw Error(`Unexpected path: ${path}`);
  },'https://synthetic.invalid');
  const access={
    origin:'https://synthetic.invalid',
    api:Object.assign(async(path:string,payload?:unknown,requestOptions?:any)=>{
      if(path==='/api/orchestration/turn-item'){
        requests.push(path);
        const body=payload as {itemId:string};
        if(options.failTurnItemOn?.(body.itemId))throw Error('Temporary T3 verification failure');
        const target=runs.find(r=>r.itemId===body.itemId);
        if(!target)throw Error(`Unknown turn item ${body.itemId}`);
        return {id:target.itemId,threadId:source.threadId,runId:target.runId,messageId:target.answerId,type:'assistant_message',text:target.answer,streaming:false,status:'completed',updatedAt:target.completedAt};
      }
      return httpApi(path,payload,requestOptions);
    },httpApi),
  };
  plugin.inlineThreadAccess=async()=>access;

  const displays:ThreadDisplay[]=[],commands:any[]=[];
  const fullState=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{
    id:source.threadId,projectId:source.projectId,title:thread.title,
    messages:runs.flatMap(r=>[
      {id:r.messageId,role:'user',text:r.prompt,createdAt:r.requestedAt,turnId:r.runId,streaming:false},
      {id:r.answerId,role:'assistant',text:r.answer,createdAt:r.completedAt,turnId:r.runId,streaming:false},
    ]),
    activities:[],
  }}}).state;
  plugin.executeAgentCommand=async(command:any)=>{
    commands.push(command);
    return displayCommand(displays,command,{
      readThread:async()=>fullState,
      validateDestination:async()=>{},
      responseBindings:async()=>[],
      prepareDisplay:async()=>{throw Error('unexpected');},
      attachDisplay:async()=>{},
      save:async()=>{},
    },0);
  };

  // Real DeviceResponseManager -> LocalResponseManager -> DirectInlinePreview,
  // with async restore IO simulating IndexedDB latency.
  const deviceInline=new DeviceResponseManager(plugin.settings.vaultId,{
    localBindings:()=>responseBindingRequests(plugin.settings.responseBindings),
    saveLocalBinding:async request=>{plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,request,'synthetic');},
    loadLocalFinal:async()=>{await new Promise(resolve=>setTimeout(resolve,5));return undefined;},
    loadLocalCompletion:async()=>{await new Promise(resolve=>setTimeout(resolve,5));return undefined;},
    openedNotes:()=>[{path:file.path,document}],
    isOpen:path=>path===file.path,
    readNote:async path=>path===file.path?document:undefined,
    updateNote:async(path,change)=>{if(path!==file.path)return;document=change(document);return document;},
    access:async()=>access,
    localFinalNotes:{
      read:async path=>path===file.path?document:undefined,
      missing:async path=>path!==file.path,
      compareAndSet:async(path,before,after,guard)=>{if(path!==file.path||document!==before||guard?.()===false)return false;document=after;return true;},
    },
  });
  plugin.deviceInline=deviceInline;

  const importAll=async(follow=true)=>{
    const catalog=await readImportRuns(access,source.threadId,source.projectId);
    return attachAllImportRuns(catalog,follow,(run,shouldFollow)=>plugin.attachImportRun(file.path,{id:source.projectId},source.threadId,run.messageId,shouldFollow,undefined,catalog));
  };
  return {plugin,deviceInline,source,runs,displays,commands,requests,existingHeader,read:()=>document,importAll};
}

test('All runs waits for restore, full hydration, and verification across every run and registers follow',async()=>{
  const h=await realAllRunsFixture(6);
  try{
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'saved'});
    const note=h.read();
    assert.ok(note.startsWith(h.existingHeader),'existing note text must be preserved ahead of imported runs');
    assert.doesNotMatch(note,/:::send-to-t3-response/,'all imported anchors must be replaced by verified final prose');
    let previousOffset=h.existingHeader.length-1;
    for(const run of h.runs){
      const offset=note.indexOf(run.answer);
      assert.ok(offset>previousOffset,`run ${run.n} answer must appear in chronological order`);
      previousOffset=offset;
      assert.ok(findRunImport(note,h.source,run.messageId),`run ${run.n} receipt must be preserved`);
    }
    assert.equal(h.displays.length,1,'followImportedThread must register a stream subscription after the final run');
    assert.deepEqual(h.displays[0].boundary,h.runs.map(r=>r.messageId));
    assert.equal(h.commands.at(-1)?.kind,'stream-thread');
    assert.equal(h.commands.at(-1)?.afterMessageId,h.runs.at(-1)!.messageId);

    // Repeating All runs is a clean duplicate no-op without modifying the note.
    const beforeRepeat=h.read();
    const repeat=await h.importAll(true);
    assert.deepEqual(repeat,{duplicate:true,following:true,saveState:'saved'});
    assert.equal(h.read(),beforeRepeat);
  }finally{h.deviceInline.dispose();}
});

test('All runs reports a genuine verification failure without hanging and resumes cleanly on retry',async()=>{
  let failRun2=true;
  const h=await realAllRunsFixture(4,{failTurnItemOn:itemId=>failRun2&&itemId==='item-answer-2'});
  try{
    await assert.rejects(h.importAll(true),/2 of 4 runs processed.*Waiting to verify the final response with T3/);
    assert.match(h.read(),/Verified final answer 1\./);
    assert.doesNotMatch(h.read(),/Verified final answer 2\./);
    assert.equal(h.displays.length,0,'follow must not start while earlier runs are still pending');

    failRun2=false;
    const resumed=await h.importAll(true);
    assert.deepEqual(resumed,{duplicate:false,following:true,saveState:'saved'});
    const note=h.read();
    assert.ok(note.startsWith(h.existingHeader));
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    for(const run of h.runs)assert.match(note,new RegExp(run.answer.replace('.','\\.')));
    assert.equal(h.displays.length,1);
    assert.deepEqual(h.displays[0].boundary,h.runs.map(r=>r.messageId));
  }finally{h.deviceInline.dispose();}
});
