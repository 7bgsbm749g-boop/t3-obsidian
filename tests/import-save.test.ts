import {moveSmartNotes} from '../src/notes/smart-send';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPlugin} from './plugin-fixture';
import {randomUUID} from 'node:crypto';
import {applyThreadItem} from '../src/conversations/inline-thread';
import {findRunImport} from '../src/conversations/run-import-receipt';
import {responseAnchor} from '../src/responses/native-response-projection';
import {localResponseRange} from '../src/responses/local-response-binding';
import {completeResponseBinding,responseBindingRequests,updateResponseBindingData} from '../src/responses/response-binding-data';
import {contentHash} from '../src/responses/completion';
import {attachAllImportRuns,runImportResultMessage,unsaveableCompletedRun} from '../src/conversations/run-import';
import {readImportRuns} from '../src/conversations/import-source';
import {displayCommand,tickDisplay,type ThreadDisplay} from '../src/conversations/thread-display';
import {t3Api} from '../src/connection/t3-api';
import {normalizeV2Snapshot} from '../src/connection/orchestration-v2';
import {readThreadSnapshot} from '../src/connection/wire-types';
import {SharedThreadStreams} from '../src/conversations/shared-thread-stream';
import {DeviceResponseManager} from '../src/responses/device-local-responses';
import type {LocalResponseSaveResult} from '../src/responses/local-response-save';
import {handoffItem,handoffMessageId,handoffPrompt} from './fixtures/worktree-handoff';
import {settingsSocket} from './rpc-fixture';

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

type SyntheticRunSpec={status?:'completed'|'error'|'interrupted'|'running';noAnswer?:boolean;createdBy?:'user'|'agent'|'system';creationSource?:'web'|'mobile'|'mcp';delegatedCompletion?:{disposition:string;delivery:{messageId:string;generation:number;taskIds:string[]}|null};messageDelegatedCompletion?:{parentRunId:string;generation:number;taskIds:string[]};pendingQuestionId?:string;extraTurnItems?:Record<string,unknown>[];prompt?:string;messageId?:string;requestedAt?:string};
async function realAllRunsFixture(count:number,options:{failTurnItemOn?:(itemId:string)=>boolean;runSpecs?:Record<number,SyntheticRunSpec>;boundedCount?:number;compareAndSet?:(path:string,before:string,after:string)=>boolean|Promise<boolean>;onWatch?:(callbacks:{item:(item:any)=>void})=>void}={}){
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
    const n=index+1,spec=options.runSpecs?.[n]??{};
    return {
      n,
      runId:`run-${n}`,
      messageId:spec.messageId??`prompt-${n}`,
      answerId:`answer-${n}`,
      itemId:`item-answer-${n}`,
      prompt:spec.prompt??`Prompt ${n}`,
      answer:`Verified final answer ${n}.`,
      status:spec.status??'completed',
      noAnswer:!!spec.noAnswer,
      createdBy:spec.createdBy,
      creationSource:spec.creationSource,
      delegatedCompletion:spec.delegatedCompletion,
      messageDelegatedCompletion:spec.messageDelegatedCompletion,
      pendingQuestionId:spec.pendingQuestionId,
      extraTurnItems:spec.extraTurnItems,
      requestedAt:spec.requestedAt??at(n*2),
      completedAt:spec.status==='running'?undefined:at(n*2+1),
    };
  });
  const makeProjection=(subset:typeof runs)=>({
    thread,
    runs:subset.map(r=>({id:r.runId,ordinal:r.n,userMessageId:r.messageId,status:r.status,requestedAt:r.requestedAt,...(r.completedAt?{completedAt:r.completedAt}:{}),...(r.delegatedCompletion?{delegatedCompletion:r.delegatedCompletion}:{})})),
    messages:subset.flatMap(r=>[
      {id:r.messageId,role:'user',runId:r.runId,text:r.prompt,streaming:false,createdAt:r.requestedAt,...(r.createdBy?{createdBy:r.createdBy}:{}),...(r.creationSource?{creationSource:r.creationSource}:{}),...(r.messageDelegatedCompletion?{delegatedCompletion:r.messageDelegatedCompletion}:{})},
      ...(r.noAnswer?[]:[{id:r.answerId,role:'assistant',runId:r.runId,text:r.answer,streaming:r.status==='running',createdAt:r.completedAt??r.requestedAt}]),
    ]),
    turnItems:subset.flatMap<Record<string,unknown>>(r=>[
      ...(r.extraTurnItems??[]),
      ...(r.pendingQuestionId?[{id:`item-question-${r.n}`,threadId:source.threadId,runId:r.runId,type:'user_input_request',requestId:r.pendingQuestionId,responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Continue?',options:[]}],status:'pending',ordinal:r.n*2,updatedAt:r.completedAt??r.requestedAt}]:[]),
      ...(r.noAnswer
        ? [{id:`item-tool-${r.n}`,threadId:source.threadId,runId:r.runId,type:'tool',status:r.status,title:'Read file',ordinal:r.n*2,updatedAt:r.completedAt??r.requestedAt}]
        : [{id:r.itemId,threadId:source.threadId,runId:r.runId,messageId:r.answerId,type:'assistant_message',text:r.answer,streaming:r.status==='running',status:r.status,ordinal:r.n*2,updatedAt:r.completedAt??r.requestedAt}]),
    ]),
    runtimeRequests:subset.filter(r=>r.pendingQuestionId).map(r=>({id:r.pendingQuestionId!,kind:'user_input',status:'pending',responseCapability:{type:'message'}})),
    visibleTurnItems:[],
  });
  const requests:string[]=[];
  const boundedCount=Math.min(runs.length,Math.max(1,options.boundedCount??1));
  const httpApi=t3Api(async(path)=>{
    requests.push(path);
    if(path.includes('/bounded?')){
      const recent=runs.slice(-boundedCount);
      return {snapshotSequence:20,hasMoreHistory:runs.length>boundedCount,historyCursor:runs.length>boundedCount?'older-runs':null,turnItemsOmitLocalVisible:true,projection:makeProjection(recent)};
    }
    if(path.includes('/history?')){
      const older=runs.slice(0,-boundedCount);
      return {
        snapshotSequence:20,
        hasMoreHistory:false,
        nextCursor:null,
        items:older.flatMap(r=>[
          {sourceThreadId:source.threadId,item:{id:`item-${r.messageId}`,type:'user_message',messageId:r.messageId,runId:r.runId,text:r.prompt,streaming:false,ordinal:r.n*2-1,startedAt:r.requestedAt,...(r.createdBy?{createdBy:r.createdBy}:{}),...(r.creationSource?{creationSource:r.creationSource}:{})}},
          ...(r.noAnswer
            ? [{sourceThreadId:source.threadId,item:{id:`item-tool-${r.n}`,type:'tool',runId:r.runId,title:'Read file',status:r.status,ordinal:r.n*2,startedAt:r.completedAt??r.requestedAt,updatedAt:r.completedAt??r.requestedAt}}]
            : [{sourceThreadId:source.threadId,item:{id:r.itemId,type:'assistant_message',messageId:r.answerId,runId:r.runId,text:r.answer,streaming:r.status==='running',status:r.status,ordinal:r.n*2,startedAt:r.completedAt??r.requestedAt,updatedAt:r.completedAt??r.requestedAt}}]),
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
        return {id:target.itemId,threadId:source.threadId,runId:target.runId,messageId:target.answerId,type:'assistant_message',text:target.answer,streaming:false,status:target.status,updatedAt:target.completedAt};
      }
      return httpApi(path,payload,requestOptions);
    },httpApi),
  };
  plugin.inlineThreadAccess=async()=>access;

  let liveWatches=0;
  const fullSnapshot=()=>readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:20,hasMoreHistory:false,projection:makeProjection(runs)}));
  const threadSources=new SharedThreadStreams((_id,_access,callbacks)=>{
    liveWatches++;
    if(options.onWatch)options.onWatch(callbacks);
    else queueMicrotask(()=>callbacks.item({kind:'snapshot',snapshot:fullSnapshot()}));
    return {stop(){}};
  });
  const displays:ThreadDisplay[]=[],commands:any[]=[];
  const fullState=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:fullSnapshot()}).state;
  const currentFullState=()=>applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:fullSnapshot()}).state;
  plugin.executeAgentCommand=async(command:any)=>{
    commands.push(command);
    return displayCommand(displays,command,{
      readThread:async()=>currentFullState(),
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
    threadSources,
    localBindings:()=>responseBindingRequests(plugin.settings.responseBindings),
    saveLocalBinding:async request=>{plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,request,'synthetic');},
    retainLocalCompletion:async(request,saved,update,savedBody)=>{if(saved&&update?.turnId)plugin.settings.responseBindings=completeResponseBinding(plugin.settings.responseBindings,request,update.turnId,contentHash(savedBody??update.body),'synthetic');},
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
      compareAndSet:async(path,before,after,guard)=>{if(path!==file.path||document!==before||guard?.()===false)return false;if(options.compareAndSet){const allowed=await options.compareAndSet(path,before,after);if(!allowed)return false;}document=after;return true;},
    },
  });
  plugin.deviceInline=deviceInline;

  const readCatalog=()=>readImportRuns(access,source.threadId,source.projectId);
  const importAll=async(follow=true)=>{
    const catalog=await readCatalog();
    return {...await plugin.importAllRuns(file.path,{id:source.projectId},source.threadId,catalog,follow)};
  };
  const dispose=()=>{deviceInline.dispose();threadSources.dispose();};
  return {plugin,deviceInline,source,file,runs,displays,commands,requests,fullState,existingHeader,read:()=>document,readCatalog,importAll,liveWatches:()=>liveWatches,makeProjection,dispose};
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
  }finally{h.dispose();}
});

test('All runs continues past an isolated lost verification check, registers follow, and finishes cleanly on retry',async()=>{
  let failRun2=true;
  const h=await realAllRunsFixture(4,{failTurnItemOn:itemId=>failRun2&&itemId==='item-answer-2'});
  try{
    const first=await h.importAll(true);
    assert.deepEqual(first,{duplicate:false,following:true,saveState:'streaming'});
    assert.match(h.read(),/Verified final answer 1\./);
    assert.doesNotMatch(h.read(),/Verified final answer 2\./);
    assert.match(h.read(),/Verified final answer 3\./);
    assert.match(h.read(),/Verified final answer 4\./);
    assert.equal(h.read().match(/:::send-to-t3-response /g)?.length,1,'only the unverified run anchor remains open');
    assert.equal(h.displays.length,1,'follow starts on the first press despite one isolated lost check');
    assert.deepEqual(h.displays[0].boundary,h.runs.map(r=>r.messageId));

    failRun2=false;
    const resumed=await h.importAll(true);
    assert.deepEqual(resumed,{duplicate:true,following:true,saveState:'saved'});
    const note=h.read();
    assert.ok(note.startsWith(h.existingHeader));
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    for(const run of h.runs)assert.match(note,new RegExp(run.answer.replace('.','\\.')));
    assert.equal(h.displays.length,1);
  }finally{h.dispose();}
});

test('All runs keeps failed runs attached without saving unverified prose and verifies web continuations',async()=>{
  // Middle failed run (followed by an mcp run, not a web/mobile continuation)
  const middle=await realAllRunsFixture(3,{boundedCount:3,runSpecs:{2:{status:'error'},3:{status:'completed',createdBy:'agent',creationSource:'mcp'}}});
  try{
    const result=await middle.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'streaming'});
    const note=middle.read();
    assert.ok(note.startsWith(middle.existingHeader));
    assert.match(note,/Verified final answer 1\./);
    assert.doesNotMatch(note,/Verified final answer 2\./,'unverified failed run text must not be saved');
    assert.match(note,/Verified final answer 3\./);
    assert.equal(note.match(/:::send-to-t3-response /g)?.length,1,'only the failed run anchor remains live');
    assert.ok(note.indexOf('Verified final answer 1.')<note.indexOf(':::send-to-t3-response ')&&note.indexOf(':::send-to-t3-response ')<note.indexOf('Verified final answer 3.'));
    for(const run of middle.runs)assert.ok(findRunImport(note,middle.source,run.messageId));
    assert.equal(middle.displays.length,1);
    assert.deepEqual(middle.displays[0].boundary,middle.runs.map(r=>r.messageId));
  }finally{middle.dispose();}

  // Last failed run (no continuation)
  const last=await realAllRunsFixture(2,{boundedCount:2,runSpecs:{2:{status:'error'}}});
  try{
    const result=await last.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'streaming'});
    const note=last.read();
    assert.match(note,/Verified final answer 1\./);
    assert.doesNotMatch(note,/Verified final answer 2\./);
    assert.equal(note.match(/:::send-to-t3-response /g)?.length,1);
    assert.equal(last.displays.length,1);
    assert.deepEqual(last.displays[0].boundary,last.runs.map(r=>r.messageId));
  }finally{last.dispose();}

  // Failed run with a completed web continuation waits for its initial snapshot and saves the verified continuation
  const continued=await realAllRunsFixture(2,{boundedCount:2,runSpecs:{1:{status:'error'},2:{status:'completed',createdBy:'user',creationSource:'web'}}});
  try{
    const catalog=await continued.readCatalog();
    const result=await continued.plugin.importRun(continued.file.path,{id:continued.source.projectId},continued.source.threadId,continued.runs[0].messageId,false,undefined,catalog);
    assert.deepEqual({...result},{duplicate:false,following:false,saveState:'saved'});
    assert.doesNotMatch(continued.read(),/:::send-to-t3-response/);
    assert.match(continued.read(),/Verified final answer 2\./);
  }finally{continued.dispose();}
});

test('All runs skips unsaveable completed tool-only runs while keeping the catalog complete and repeat follow idempotent',async()=>{
  const h=await realAllRunsFixture(4,{boundedCount:3,runSpecs:{2:{status:'completed',noAnswer:true},3:{status:'error',noAnswer:true}}});
  try{
    const catalog=await h.readCatalog();
    assert.deepEqual(catalog.map(run=>run.turnId),['run-4','run-3','run-2','run-1']);
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'streaming'});
    const note=h.read();
    assert.match(note,/Verified final answer 1\./);
    assert.match(note,/Verified final answer 4\./);
    assert.equal(findRunImport(note,h.source,'prompt-2'),undefined);
    assert.ok(findRunImport(note,h.source,'prompt-3'));
    assert.equal(h.displays.length,1);
    assert.deepEqual(h.displays[0].boundary,['prompt-1','prompt-2','prompt-3','prompt-4']);

    // Repeating All runs with follow reuses the existing follow registration without replacing it.
    const commandsBeforeRepeat=h.commands.length;
    const repeat=await h.importAll(true);
    assert.deepEqual(repeat,{duplicate:true,following:true,saveState:'streaming'});
    assert.equal(h.displays.length,1);
    assert.equal(h.commands.slice(commandsBeforeRepeat).filter(c=>c.kind==='stream-thread'||c.kind==='cancel-thread-stream').length,0);
  }finally{h.dispose();}
});

test('All runs and catalog retain delegated parent runs and completed runs waiting on a message-type question',async()=>{
  // Delegated parent run: completed without direct assistant prose, answered by its system continuation delivery.
  const delegated=await realAllRunsFixture(3,{boundedCount:3,runSpecs:{
    1:{status:'completed',noAnswer:true,delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
    2:{status:'completed',createdBy:'system',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']}},
    3:{status:'completed'},
  }});
  try{
    const catalog=await delegated.readCatalog();
    assert.deepEqual(catalog.map(run=>run.turnId),['run-3','run-1']);
    assert.equal(unsaveableCompletedRun(delegated.fullState,'run-1'),false);
    const result=await delegated.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'saved'});
    const note=delegated.read();
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    assert.match(note,/Verified final answer 2\./,'delegated parent saves its continuation delivery answer');
    assert.match(note,/Verified final answer 3\./);
    assert.ok(findRunImport(note,delegated.source,'prompt-1'));
  }finally{delegated.dispose();}

  // Completed run with no assistant prose that is waiting on a message-type question remains cataloged and attachable.
  const question=await realAllRunsFixture(1,{boundedCount:1,runSpecs:{
    1:{status:'completed',noAnswer:true,pendingQuestionId:'question-1'},
  }});
  try{
    const catalog=await question.readCatalog();
    assert.deepEqual(catalog.map(run=>run.turnId),['run-1']);
    assert.equal(unsaveableCompletedRun(question.fullState,'run-1'),false);
    const result=await question.plugin.importRun(question.file.path,{id:question.source.projectId},question.source.threadId,'prompt-1',false,undefined,catalog);
    assert.deepEqual({...result},{duplicate:false,following:false,saveState:'pending',pendingReason:'answer'});
  }finally{question.dispose();}
});

test('All runs with follow advances past a trailing completed tool-only run so tickDisplay never attaches it',async()=>{
  const h=await realAllRunsFixture(3,{boundedCount:3,runSpecs:{3:{status:'completed',noAnswer:true}}});
  try{
    const catalog=await h.readCatalog();
    assert.deepEqual(catalog.map(run=>run.turnId),['run-3','run-2','run-1']);
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'saved'});
    const note=h.read();
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    assert.match(note,/Verified final answer 1\./);
    assert.match(note,/Verified final answer 2\./);
    assert.equal(findRunImport(note,h.source,'prompt-3'),undefined);
    assert.equal(h.displays.length,1);
    assert.equal(h.commands.at(-1)?.kind,'stream-thread');
    assert.equal(h.commands.at(-1)?.afterMessageId,'prompt-3');
    assert.deepEqual(h.displays[0].boundary,['prompt-1','prompt-2','prompt-3']);

    // Next tickDisplay sees the trailing tool-only run inside the boundary and never attaches it.
    const attached:string[]=[];
    await tickDisplay(h.displays[0],{
      readThread:async()=>h.fullState,
      validateDestination:async()=>{},
      responseBindings:async()=>[],
      prepareDisplay:async(_display,_destination,message)=>{attached.push(message.id);throw Error('must not prepare skipped trailing run');},
      attachDisplay:async()=>{throw Error('must not attach skipped trailing run');},
      save:async()=>{},
    });
    assert.deepEqual(attached,[]);

    // Repeat All runs with follow reuses the same registration without replacing it.
    const commandsBeforeRepeat=h.commands.length;
    const repeat=await h.importAll(true);
    assert.deepEqual(repeat,{duplicate:true,following:true,saveState:'saved'});
    assert.equal(h.displays.length,1);
    assert.equal(h.commands.slice(commandsBeforeRepeat).filter(c=>c.kind==='stream-thread'||c.kind==='cancel-thread-stream').length,0);
  }finally{h.dispose();}
});

test('All runs continues past a completed run waiting on a message-type question and registers follow',async()=>{
  const h=await realAllRunsFixture(3,{boundedCount:3,runSpecs:{
    1:{status:'completed'},
    2:{status:'completed',noAnswer:true,pendingQuestionId:'question-2'},
    3:{status:'completed'},
  }});
  try{
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'streaming'});
    const note=h.read();
    assert.match(note,/Verified final answer 1\./);
    assert.match(note,/Verified final answer 3\./);
    assert.equal(note.match(/:::send-to-t3-response /g)?.length,1,'only the pending question anchor stays open');
    assert.equal(h.displays.length,1);
    assert.deepEqual(h.displays[0].boundary,['prompt-1','prompt-2','prompt-3']);
  }finally{h.dispose();}
});

test('All runs deduplicates linked delegated chains once while keeping hidden parents and unrelated runs intact',async()=>{
  const h=await realAllRunsFixture(4,{boundedCount:4,runSpecs:{
    1:{status:'completed',delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
    2:{status:'completed',createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']},delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-3',generation:2,taskIds:['sub-2']}}},
    3:{status:'completed',createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-2',generation:2,taskIds:['sub-2']}},
    4:{status:'completed'},
  }});
  try{
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'saved'});
    const note=h.read();
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    assert.equal(note.match(/Verified final answer 1\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 2\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 3\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 4\./g)?.length,1);
    assert.equal(h.displays.length,1);
    assert.deepEqual(h.displays[0].boundary,['prompt-1','prompt-2','prompt-3','prompt-4']);

    // Repeating All runs on the same already-saved chain is a duplicate no-op.
    const beforeRepeat=h.read();
    const repeat=await h.importAll(true);
    assert.deepEqual(repeat,{duplicate:true,following:true,saveState:'saved'});
    assert.equal(h.read(),beforeRepeat);
  }finally{h.dispose();}
});

test('All runs imports a new delegated delivery that completed after its parent was already saved',async()=>{
  // Case 1: parent saved on first All runs press, then a new delivery of that parent completes.
  const h1=await realAllRunsFixture(1,{boundedCount:2,runSpecs:{1:{status:'completed'}}});
  try{
    const first=await h1.importAll(false);
    assert.deepEqual(first,{duplicate:false,following:false,saveState:'saved'});
    assert.match(h1.read(),/Verified final answer 1\./);

    // Append delivery run-2 referencing already-saved run-1.
    h1.runs.push({
      n:2,runId:'run-2',messageId:'prompt-2',answerId:'answer-2',itemId:'item-answer-2',
      prompt:'Delivery 2',answer:'Verified final answer 2.',status:'completed',noAnswer:false,
      createdBy:'agent',creationSource:'mcp',delegatedCompletion:undefined,
      messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']},
      pendingQuestionId:undefined,extraTurnItems:undefined,
      requestedAt:'2026-10-20T10:12:00.000Z',completedAt:'2026-10-20T10:13:00.000Z',
    });
    const second=await h1.importAll(true);
    assert.deepEqual(second,{duplicate:false,following:true,saveState:'saved'});
    assert.match(h1.read(),/Verified final answer 2\./,'new delivery must be imported when parent was saved earlier');
    assert.equal(h1.displays.length,1);
    assert.deepEqual(h1.displays[0].boundary,['prompt-1','prompt-2']);

    // A third All runs press is now a clean duplicate no-op.
    const beforeThird=h1.read();
    const third=await h1.importAll(true);
    assert.deepEqual(third,{duplicate:true,following:true,saveState:'saved'});
    assert.equal(h1.read(),beforeThird);
  }finally{h1.dispose();}

  // Case 2: single-imported run-2 saved earlier, then delivery run-3 completes before first All runs with follow.
  const h2=await realAllRunsFixture(2,{boundedCount:3,runSpecs:{1:{status:'completed'},2:{status:'completed'}}});
  try{
    const initialCatalog=await h2.readCatalog();
    const single=await h2.plugin.importRun(h2.file.path,{id:h2.source.projectId},h2.source.threadId,'prompt-2',false,undefined,initialCatalog);
    assert.deepEqual({...single},{duplicate:false,following:false,saveState:'saved'});
    assert.match(h2.read(),/Verified final answer 2\./);

    h2.runs.push({
      n:3,runId:'run-3',messageId:'prompt-3',answerId:'answer-3',itemId:'item-answer-3',
      prompt:'Delivery 3',answer:'Verified final answer 3.',status:'completed',noAnswer:false,
      createdBy:'agent',creationSource:'mcp',delegatedCompletion:undefined,
      messageDelegatedCompletion:{parentRunId:'run-2',generation:1,taskIds:['sub-2']},
      pendingQuestionId:undefined,extraTurnItems:undefined,
      requestedAt:'2026-10-20T10:14:00.000Z',completedAt:'2026-10-20T10:15:00.000Z',
    });
    const all=await h2.importAll(true);
    assert.deepEqual(all,{duplicate:false,following:true,saveState:'saved'});
    assert.match(h2.read(),/Verified final answer 1\./);
    assert.match(h2.read(),/Verified final answer 3\./,'delivery completed after single import must not be skipped');
    assert.equal(h2.displays.length,1);
    assert.deepEqual(h2.displays[0].boundary,['prompt-1','prompt-2','prompt-3']);
  }finally{h2.dispose();}
});

test('retrying All runs does not duplicate a delegated chain when the retry itself saves the open parent block',async()=>{
  // (a) Lost verification on delivery during press 1; retry saves open parent block once.
  let failAnswer2=true;
  const lost=await realAllRunsFixture(3,{boundedCount:3,failTurnItemOn:itemId=>failAnswer2&&itemId==='item-answer-2',runSpecs:{
    1:{status:'completed',delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
    2:{status:'completed',createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']}},
    3:{status:'completed'},
  }});
  try{
    const first=await lost.importAll(true);
    assert.deepEqual(first,{duplicate:false,following:true,saveState:'streaming'});
    failAnswer2=false;
    const retry=await lost.importAll(true);
    assert.deepEqual(retry,{duplicate:true,following:true,saveState:'saved'});
    const note=lost.read();
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    assert.equal(note.match(/Verified final answer 1\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 2\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 3\./g)?.length,1);
  }finally{lost.dispose();}

  // (b) Refused checked write during press 1; retry saves open parent block once.
  let refuse=true;
  const refused=await realAllRunsFixture(3,{boundedCount:3,compareAndSet:async()=>!refuse,runSpecs:{
    1:{status:'completed',delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
    2:{status:'completed',createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']}},
    3:{status:'completed'},
  }});
  try{
    await assert.rejects(refused.importAll(true),/1 of 3 runs processed.*not saved yet/);
    refuse=false;
    const retry=await refused.importAll(true);
    assert.deepEqual(retry,{duplicate:false,following:true,saveState:'saved'});
    const note=refused.read();
    assert.doesNotMatch(note,/:::send-to-t3-response/);
    assert.equal(note.match(/Verified final answer 1\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 2\./g)?.length,1);
    assert.equal(note.match(/Verified final answer 3\./g)?.length,1);
  }finally{refused.dispose();}
});

test('All runs stops on refused or thrown checked writes and resumes cleanly on retry',async()=>{
  let mode:'refuse'|'throw'|'ok'='refuse';
  const h=await realAllRunsFixture(3,{boundedCount:3,compareAndSet:async(_path,_before,after)=>{
    if(after.includes('Verified final answer 2.')){
      if(mode==='refuse')return false;
      if(mode==='throw')throw Error('Disk full');
    }
    return true;
  }});
  try{
    await assert.rejects(h.importAll(true),/2 of 3 runs processed.*not saved yet/);
    assert.equal(h.displays.length,0);
    mode='throw';
    await assert.rejects(h.importAll(true),/2 of 3 runs processed.*not saved yet/);
    assert.equal(h.displays.length,0);
    mode='ok';
    const resumed=await h.importAll(true);
    assert.deepEqual(resumed,{duplicate:false,following:true,saveState:'saved'});
    assert.doesNotMatch(h.read(),/:::send-to-t3-response/);
    assert.match(h.read(),/Verified final answer 2\./);
    assert.match(h.read(),/Verified final answer 3\./);
    assert.equal(h.displays.length,1);
  }finally{h.dispose();}
});

test('completed parent with running or failed continuation opens a live reader and saves on completion while tool-only opens zero readers',async()=>{
  // Running delivery completes later via live stream snapshot.
  let pushSnapshot!:(snapshot:any)=>void;
  const running=await realAllRunsFixture(2,{boundedCount:2,
    runSpecs:{
      1:{status:'completed',noAnswer:true,delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
      2:{status:'running',createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']}},
    },
    onWatch:callbacks=>{pushSnapshot=snapshot=>callbacks.item({kind:'snapshot',snapshot});},
  });
  try{
    const first=await running.importAll(true);
    assert.deepEqual(first,{duplicate:false,following:true,saveState:'streaming'});
    assert.equal(running.liveWatches(),1,'running delivery opens a live reader');
    running.runs[1].status='completed';
    running.runs[1].completedAt='2026-10-20T10:15:00.000Z';
    const completedSnapshot=readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:21,hasMoreHistory:false,projection:running.makeProjection(running.runs)}));
    pushSnapshot(completedSnapshot);
    for(let i=0;i<30&&running.read().includes(':::send-to-t3-response');i++)await new Promise(resolve=>setTimeout(resolve,25));
    assert.doesNotMatch(running.read(),/:::send-to-t3-response/);
    assert.match(running.read(),/Verified final answer 2\./);
  }finally{running.dispose();}

  // Failed delivery followed later by a human web continuation saves via live reader.
  let pushRecovery!:(snapshot:any)=>void;
  const failedChild=await realAllRunsFixture(2,{boundedCount:2,
    runSpecs:{
      1:{status:'completed',noAnswer:true,delegatedCompletion:{disposition:'open',delivery:{messageId:'prompt-2',generation:1,taskIds:['sub-1']}}},
      2:{status:'error',noAnswer:true,createdBy:'agent',creationSource:'mcp',messageDelegatedCompletion:{parentRunId:'run-1',generation:1,taskIds:['sub-1']}},
    },
    onWatch:callbacks=>{pushRecovery=snapshot=>callbacks.item({kind:'snapshot',snapshot});},
  });
  try{
    const first=await failedChild.importAll(true);
    assert.deepEqual(first,{duplicate:false,following:true,saveState:'streaming'});
    assert.equal(failedChild.liveWatches(),1,'failed continuation opens a live reader');
    const recoveryRun={
      n:3,runId:'run-3',messageId:'prompt-3',answerId:'answer-3',itemId:'item-answer-3',
      prompt:'Continue after failure',answer:'Verified final answer 3.',
      status:'completed' as const,noAnswer:false,createdBy:'user' as const,creationSource:'web' as const,
      delegatedCompletion:undefined,messageDelegatedCompletion:undefined,pendingQuestionId:undefined,extraTurnItems:undefined,
      requestedAt:'2026-10-20T10:20:00.000Z',completedAt:'2026-10-20T10:21:00.000Z',
    };
    failedChild.runs.push(recoveryRun);
    const recoveredSnapshot=readThreadSnapshot(normalizeV2Snapshot({snapshotSequence:22,hasMoreHistory:false,projection:failedChild.makeProjection(failedChild.runs)}));
    pushRecovery(recoveredSnapshot);
    for(let i=0;i<30&&failedChild.read().includes(':::send-to-t3-response');i++)await new Promise(resolve=>setTimeout(resolve,25));
    assert.doesNotMatch(failedChild.read(),/:::send-to-t3-response/);
    assert.match(failedChild.read(),/Verified final answer 3\./);
  }finally{failedChild.dispose();}

  // Completed tool-only single import opens zero live readers.
  const toolOnly=await realAllRunsFixture(1,{boundedCount:1,runSpecs:{1:{status:'completed',noAnswer:true}}});
  try{
    const catalog=await toolOnly.readCatalog();
    const res=await toolOnly.plugin.importRun(toolOnly.file.path,{id:toolOnly.source.projectId},toolOnly.source.threadId,'prompt-1',false,undefined,catalog);
    assert.equal(res.saveState,'pending');
    assert.equal(toolOnly.liveWatches(),0,'completed tool-only single import must not open a live reader');
  }finally{toolOnly.dispose();}
});

test('All runs handles an interrupted run with a failed worktree handoff continuation and registers follow',async()=>{
  const t5Start='2026-10-20T10:10:00.000Z',t5End='2026-10-20T10:11:00.000Z';
  const h=await realAllRunsFixture(8,{boundedCount:8,runSpecs:{
    1:{status:'interrupted'},
    2:{status:'completed'},
    3:{status:'completed'},
    4:{status:'error'},
    5:{status:'interrupted',extraTurnItems:[{...handoffItem,runId:'run-5',startedAt:t5Start,completedAt:t5End}]},
    6:{status:'error',createdBy:'agent',creationSource:'mcp',prompt:handoffPrompt,messageId:handoffMessageId,requestedAt:t5End},
    7:{status:'error'},
    8:{status:'completed'},
  }});
  try{
    const result=await h.importAll(true);
    assert.deepEqual(result,{duplicate:false,following:true,saveState:'streaming'});
    assert.match(h.read(),/Verified final answer 8\./);
    assert.equal(h.displays.length,1);
  }finally{h.dispose();}
});

test('All runs of 24 completed runs across 6 history pages performs one full-history pass and verifies every run',async()=>{
  class Base{}
  const apiStub={Plugin:Base,Platform:{isMobile:true},Modal:Base,FuzzySuggestModal:Base,EditorSuggest:Base,ItemView:Base,PluginSettingTab:Base,Notice:Base};
  const source={threadId:randomUUID(),projectId:randomUUID(),environmentId:'synthetic-machine'},file={path:'Batch24.md'};
  const header='# Batch 24\n\nExisting intro.\n';
  let document=header;
  const module=await loadPlugin(apiStub,{URLSearchParams,setTimeout,clearTimeout});
  const plugin=new module.exports.default();
  plugin.app={
    loadLocalStorage:()=>undefined,saveLocalStorage:()=>{},
    workspace:{getLeavesOfType:()=>[]},
    vault:{
      getFileByPath:(p:string)=>p===file.path?file:undefined,
      getMarkdownFiles:()=>assert.fail('Vault enumeration is retired'),
      read:async()=>document,
      process:async(_file:any,change:(value:string)=>string)=>{document=change(document);return document;},
      adapter:{exists:async(p:string)=>p===file.path},
    },
  };
  plugin.settings={vaultId:randomUUID(),inlineStreaming:{enabled:true},responseBindings:{},noteThreads:[]};
  let saveCalls=0;
  plugin.save=async()=>{saveCalls++;};
  plugin.connection=()=>({environmentId:source.environmentId});
  plugin.localResponseTarget=async()=>({environmentId:source.environmentId,workspaceRoot:'/synthetic',directory:'.obsidian/inline'});

  const count=24,pageCount=6;
  const at=(minutes:number)=>new Date(Date.UTC(2026,9,20,10,minutes)).toISOString();
  const thread={id:source.threadId,projectId:source.projectId,title:'Paged 24-run thread'};
  const runs=Array.from({length:count},(_,index)=>{
    const n=index+1;
    return {n,runId:`run-${n}`,messageId:`prompt-${n}`,answerId:`answer-${n}`,itemId:`item-answer-${n}`,prompt:`Prompt ${n}`,answer:`Verified paged answer ${n}.`,requestedAt:at(n*2),completedAt:at(n*2+1)};
  });
  const byItemId=new Map(runs.map(r=>[r.itemId,r]));
  const itemsFor=(r:(typeof runs)[number])=>[
    {sourceThreadId:source.threadId,item:{id:`item-${r.messageId}`,type:'user_message',messageId:r.messageId,runId:r.runId,text:r.prompt,streaming:false,status:'completed',ordinal:r.n*3-2,startedAt:r.requestedAt,updatedAt:r.requestedAt}},
    {sourceThreadId:source.threadId,item:{id:`item-tool-${r.n}`,type:'command_execution',runId:r.runId,toolName:'shell',input:'echo ok',output:'ok',status:'completed',ordinal:r.n*3-1,startedAt:r.requestedAt,updatedAt:r.completedAt}},
    {sourceThreadId:source.threadId,item:{id:r.itemId,type:'assistant_message',messageId:r.answerId,runId:r.runId,text:r.answer,streaming:false,status:'completed',ordinal:r.n*3,startedAt:r.completedAt,updatedAt:r.completedAt}},
  ];
  const recent=runs.slice(-4),older=runs.slice(0,-4);
  const pages:Array<ReturnType<typeof itemsFor>>=[];
  let end=older.length;
  for(let p=0;p<pageCount;p++){
    const size=Math.ceil(end/(pageCount-p)),start=end-size;
    pages.push(older.slice(start,end).flatMap(itemsFor));
    end=start;
  }

  let boundedCalls=0,historyCalls=0,rpcCalls=0,inFlightRpcs=0,maxInFlightRpcs=0,failRun10=true;
  const Socket=settingsSocket(undefined,undefined,(tag,payload)=>{
    assert.equal(tag,'orchestration.getTurnItem');
    rpcCalls++;inFlightRpcs++;maxInFlightRpcs=Math.max(maxInFlightRpcs,inFlightRpcs);
    return new Promise((resolve,reject)=>{
      setTimeout(()=>{
        inFlightRpcs--;
        if(failRun10&&payload.itemId==='item-answer-10'){reject(Object.assign(Error('Temporary turn-item failure'),{kind:'RpcError'}));return;}
        const target=byItemId.get(payload.itemId)!;
        resolve({item:{id:target.itemId,threadId:source.threadId,runId:target.runId,messageId:target.answerId,type:'assistant_message',text:target.answer,streaming:false,status:'completed',updatedAt:target.completedAt}});
      },5);
    });
  });
  const api=t3Api(async path=>{
    if(path==='/api/auth/websocket-ticket')return {ticket:'ticket'};
    if(path.includes('/bounded?')){
      boundedCalls++;
      return {
        snapshotSequence:100,hasMoreHistory:true,historyCursor:'p-0',turnItemsOmitLocalVisible:true,
        projection:{
          thread,
          runs:recent.map(r=>({id:r.runId,ordinal:r.n,userMessageId:r.messageId,status:'completed',requestedAt:r.requestedAt,completedAt:r.completedAt})),
          messages:recent.flatMap(r=>[{id:r.messageId,role:'user',runId:r.runId,text:r.prompt,streaming:false,createdAt:r.requestedAt},{id:r.answerId,role:'assistant',runId:r.runId,text:r.answer,streaming:false,createdAt:r.completedAt}]),
          turnItems:[],visibleTurnItems:recent.flatMap(itemsFor).map(row=>({...row,visibility:'local'})),runtimeRequests:[],
        },
      };
    }
    const match=/cursor=p-(\d+)/.exec(path);
    assert.ok(match,`unexpected path ${path}`);
    historyCalls++;
    const idx=Number(match[1]);
    return {snapshotSequence:100,hasMoreHistory:idx+1<pages.length,nextCursor:idx+1<pages.length?`p-${idx+1}`:null,items:pages[idx]};
  },'https://synthetic.invalid',url=>new Socket(url) as unknown as WebSocket);
  const access={origin:'https://synthetic.invalid',api};
  plugin.inlineThreadAccess=async()=>access;

  const fullState=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:readThreadSnapshot(normalizeV2Snapshot({
    snapshotSequence:100,hasMoreHistory:false,
    projection:{
      thread,
      runs:runs.map(r=>({id:r.runId,ordinal:r.n,userMessageId:r.messageId,status:'completed',requestedAt:r.requestedAt,completedAt:r.completedAt})),
      messages:runs.flatMap(r=>[{id:r.messageId,role:'user',runId:r.runId,text:r.prompt,streaming:false,createdAt:r.requestedAt},{id:r.answerId,role:'assistant',runId:r.runId,text:r.answer,streaming:false,createdAt:r.completedAt}]),
      turnItems:runs.flatMap(r=>itemsFor(r).map(x=>x.item)),visibleTurnItems:[],runtimeRequests:[],
    },
  }))}).state;
  const displays:ThreadDisplay[]=[];
  plugin.executeAgentCommand=async(command:any)=>displayCommand(displays,command,{
    readThread:async()=>fullState,validateDestination:async()=>{},responseBindings:async()=>[],
    prepareDisplay:async()=>{throw Error('unexpected');},attachDisplay:async()=>{},save:async()=>{},
  },0);

  const threadSources=new SharedThreadStreams(()=>({stop(){}}));
  const deviceInline=new DeviceResponseManager(plugin.settings.vaultId,{
    threadSources,
    localBindings:()=>responseBindingRequests(plugin.settings.responseBindings),
    saveLocalBinding:async request=>{plugin.settings.responseBindings=updateResponseBindingData(plugin.settings.responseBindings,request,'synthetic');},
    retainLocalCompletion:async(request,saved,update,savedBody)=>{if(saved&&update?.turnId)plugin.settings.responseBindings=completeResponseBinding(plugin.settings.responseBindings,request,update.turnId,contentHash(savedBody??update.body),'synthetic');},
    loadLocalFinal:async()=>undefined,
    loadLocalCompletion:async()=>undefined,
    openedNotes:()=>[{path:file.path,document}],
    isOpen:p=>p===file.path,
    readNote:async p=>p===file.path?document:undefined,
    updateNote:async(p,change)=>{if(p!==file.path)return;document=change(document);return document;},
    access:async()=>access,
    localFinalNotes:{
      read:async p=>p===file.path?document:undefined,
      missing:async p=>p!==file.path,
      compareAndSet:async(p,before,after,guard)=>{if(p!==file.path||document!==before||guard?.()===false)return false;document=after;return true;},
    },
  });
  plugin.deviceInline=deviceInline;

  try{
    const catalog=await readImportRuns(access,source.threadId,source.projectId);
    assert.equal(catalog.length,count);
    assert.equal(boundedCalls,1);assert.equal(historyCalls,pageCount);

    // Pass 1: 24 runs imported in ONE authoritative full-history pass, continuing past isolated run-10 verification error.
    boundedCalls=0;historyCalls=0;rpcCalls=0;saveCalls=0;
    const first=await plugin.importAllRuns(file.path,{id:source.projectId},source.threadId,catalog,true);
    assert.deepEqual({...first},{duplicate:false,following:true,saveState:'streaming'});
    assert.equal(boundedCalls,1,'All runs must perform exactly 1 full-history bounded fetch');
    assert.equal(historyCalls,pageCount,'All runs must walk history pages exactly once (not N times)');
    assert.ok(rpcCalls>=count,'Every completed run must still execute an authoritative turn-item verification');
    assert.ok(maxInFlightRpcs>1,'Turn-item verification should overlap concurrently within bounded pool limits');
    assert.equal(saveCalls,1,'Note thread identity/link should be saved once per batch rather than N times');
    assert.equal(document.match(/:::send-to-t3-response /g)?.length,1,'only the failed verification anchor stays open');
    assert.doesNotMatch(document,/Verified paged answer 10\./);
    assert.equal(displays.length,1);
    assert.deepEqual(displays[0].boundary,runs.map(r=>r.messageId));

    // Pass 2: retry finishes run 10 with 1 fresh authoritative pass and only 1 turn-item verification.
    failRun10=false;boundedCalls=0;historyCalls=0;rpcCalls=0;
    const retry=await plugin.importAllRuns(file.path,{id:source.projectId},source.threadId,catalog,true);
    assert.deepEqual({...retry},{duplicate:true,following:true,saveState:'saved'});
    assert.equal(boundedCalls,1);assert.equal(historyCalls,pageCount);
    assert.doesNotMatch(document,/:::send-to-t3-response/);
    let previousOffset=header.length-1;
    for(const r of runs){
      const offset=document.indexOf(r.answer);
      assert.ok(offset>previousOffset,`run ${r.n} answer must appear in strict chronological order`);
      previousOffset=offset;
      assert.ok(findRunImport(document,source,r.messageId),`run ${r.n} receipt must remain intact`);
    }

    // Pass 3: repeat when all 24 runs are already saved performs 0 network reads and leaves the note untouched.
    const finalNote=document;
    boundedCalls=0;historyCalls=0;rpcCalls=0;
    const repeat=await plugin.importAllRuns(file.path,{id:source.projectId},source.threadId,catalog,true);
    assert.deepEqual({...repeat},{duplicate:true,following:true,saveState:'saved'});
    assert.equal(boundedCalls,0);assert.equal(historyCalls,0);assert.equal(rpcCalls,0);
    assert.equal(document,finalNote);
  }finally{
    deviceInline.dispose();
    threadSources.dispose();
    api.disposeUnaryRpc?.();
  }
});
