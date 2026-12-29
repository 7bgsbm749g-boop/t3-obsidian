import {expectRecord} from './wire-fixture';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {interruptStoppedResponse,stopResponseEdit,stoppedResponseBody} from '../src/responses/response-stop';
import {initialRegion,regionBody} from '../src/conversations/inline-thread';
import {renderAnswerButton} from '../src/interaction/questions';
import {questionBlock} from './question-block';
import {normalizeV2Snapshot} from '../src/connection/orchestration-v2';
import {handoffProjection,handoffSource,handoffRun,interruptedHandoffItem} from './fixtures/worktree-handoff';

test('Stop resolves the verified replacement run instead of accepting the interrupted source as finished',async()=>{
 const commands:any[]=[];
 await interruptStoppedResponse(async()=>({origin:'https://test',api:async(_path,payload)=>{if(payload){commands.push(payload);return {};}return normalizeV2Snapshot(handoffProjection());}}),randomUUID(),'thread','source');
 assert.equal(commands.length,1);assert.equal(commands[0].turnId,'resume');
});

test('Stop targets the proven continuation when workspace detachment interrupted the handoff tool',async()=>{
 const commands:any[]=[];
 await interruptStoppedResponse(async()=>({origin:'https://test',api:async(_path,payload)=>{
  if(payload){commands.push(payload);return {};}
  return normalizeV2Snapshot(handoffProjection({turnItems:[interruptedHandoffItem]}));
 }}),randomUUID(),'thread','source');
 assert.equal(commands.length,1);assert.equal(commands[0].turnId,'resume');
});

test('Stop cancels a queued continuation and handles its concurrent start without stopping unrelated work',async()=>{
 for(const race of [false,true]){
  const commands:any[]=[];let reads=0;
  await interruptStoppedResponse(async()=>({origin:'https://test',api:async(_path,payload)=>{
   if(payload){commands.push(payload);if(race&&expectRecord(payload).type==='queued-run.cancel')throw Error('Started concurrently');return {};}
   return normalizeV2Snapshot(handoffProjection({runs:[handoffSource,{...handoffRun,status:++reads===1?'queued':race?'running':'cancelled'}]}));
  }}),randomUUID(),'thread','source');
  assert.equal(commands[0].type,'queued-run.cancel');assert.equal(commands[0].runId,'resume');
  assert.equal(commands.length,race?2:1);if(race){assert.equal(commands[1].turnId,'resume');assert.notEqual(commands[0].commandId,commands[1].commandId);}
 }
});

test('Stop does not report success while an identified handoff still lacks its continuation run',async()=>{
 await assert.rejects(interruptStoppedResponse(async()=>({origin:'https://test',api:async()=>normalizeV2Snapshot(handoffProjection({runs:[handoffSource],messages:[]}))}),randomUUID(),'thread','source'),/has not identified the worktree continuation/);
});

test('Stop freezes a Moving to worktree header and removes its spinner',()=>{
 const body=stoppedResponseBody('> [!t3-progress]+ **Test · Moving to worktree** <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>\n> Previous progress');
 assert.match(body,/Test · Interrupted/);assert.doesNotMatch(body,/Moving to worktree|inline-spinner/);assert.match(body,/Previous progress/);
});

test('Stop turns a live tool group of an older release into finished history',()=>{
 const group=(kind:string,live:string,summary:string)=>`> <details class="${kind}" data-t3-tool-group="group" data-t3-tool-summary="Ran 2 commands"${live}><summary>${summary}</summary><div class="send-to-t3-tool-group-content"></div></details>`;
 const running=group('send-to-t3-response-activity',' data-t3-live-tool="true"','<span data-t3-tool-icon="terminal" aria-hidden="true"></span><span>Running npm</span> <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>');
 assert.equal(stoppedResponseBody(running),group('send-to-t3-tool-group','','<span data-t3-tool-icon="hammer" aria-hidden="true"></span><span>Ran 2 commands · stopped</span>'));
});

test('stop cleanup preserves the displayed transcript and status/tag examples inside code',()=>{
  const id=randomUUID(),initial=initialRegion(id);
  const body='> [!t3-steering] You\n> Continue\n\n**Named thread · Reconnecting** <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>\n\n> Partial answer\n\n```text\n**T3 · Working**\n<!-- t3-inline:start:'+id+' -->\n<!-- t3-inline:end:'+id+' -->\n```';
  const found=regionBody(initial.text,id)!;
  const document='Before\n'+initial.text.slice(0,found.from)+body+initial.text.slice(found.to)+'After';
  const change=stopResponseEdit(document,id)!;assert.ok(change);
  const after=document.slice(0,change.from)+change.text+document.slice(change.to);
  assert.match(after,/Before[\s\S]*Continue[\s\S]*Partial answer[\s\S]*After/);
  assert.doesNotMatch(after,/Reconnecting|send-to-t3-inline-spinner/);
  assert.match(after,/```text\n\*\*T3 · Working\*\*\n<!-- t3-inline:start:/);
  assert.equal(stopResponseEdit(after,id),null);
});

test('stop formatting closes raw and quoted open fences and preserves literal prose',()=>{
  assert.equal(stoppedResponseBody('**T3 · Working**\n\n```js\nlet x = 1;'),'```js\nlet x = 1;\n```');
  assert.equal(stoppedResponseBody('> ```\n> partial'),'> ```\n> partial\n> ```');
  assert.equal(stoppedResponseBody('> **T3 · Working**\n\nUser edits'),'> **T3 · Working**\n\nUser edits');
});

test('stop refuses nested or incomplete boundaries',()=>{
  const id=randomUUID(),other=randomUUID(),initial=initialRegion(id);
  assert.equal(stopResponseEdit(initial.text.replace('<!-- t3-inline:end:', '<!-- changed:end:'),id),null);
  const nested=initial.text.replace('**T3',initialRegion(other).text+'**T3');
  assert.equal(stopResponseEdit(nested,id),null);
});

test('late Stop access and acknowledgement remain valid after a long delay',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});
 let grant!:(value:any)=>void,ack!:()=>void,calls=0,settled=false;
 const access=new Promise<any>(resolve=>{grant=resolve;});
 const work=interruptStoppedResponse(()=>access,randomUUID(),'thread','turn').then(()=>{settled=true;});
 context.mock.timers.tick(80_000);
 grant({origin:'https://test',api:async(_path:string,payload:any)=>{
  calls++;if(payload)return new Promise<void>(resolve=>{ack=resolve;});
  return {thread:{id:'thread',projectId:'project',messages:[],activities:[],latestTurn:{turnId:'turn',state:'running'},session:{status:'running',activeTurnId:'turn'}}};
 }});
 for(let i=0;i<20;i++)await Promise.resolve();assert.equal(calls,2);
 context.mock.timers.tick(80_000);await Promise.resolve();assert.equal(settled,false);ack();await work;
});

test('stopping removes open questions and their buttons, but not code examples',()=>{
  const target={environmentId:'env',threadId:'thread',requestId:'q'},question=questionBlock({requestId:'q',turnId:'turn',createdAt:'',questions:[{id:'choice',header:'Choice',question:'Which approach?',options:[],multiSelect:false}]},target);
  const stopped=stoppedResponseBody('**T3 · Working**\n\n'+question+'\n\n```text\n'+question+'\n```');
  assert.equal(stopped,'```text\n'+question+'\n```');
  const live='> [!t3-progress]+ **T3 · Waiting for answer** <span class="send-to-t3-run-timer" data-t3-start="1000" aria-label="Elapsed run time">1s</span> '+renderAnswerButton(target)+' <span class="send-to-t3-fold-key" data-t3-fold="key:active"></span>\n>\n> Progress';
  assert.match(stoppedResponseBody(live),/^> \[!t3-progress\]\+ \*\*T3 · Interrupted\*\* <span class="send-to-t3-run-timer" data-t3-start="1000" data-t3-end="\d+"[^>]*>[^<]+<\/span> <span class="send-to-t3-fold-key" data-t3-fold="key:active"><\/span>\n>\n> Progress$/);
});

test('an unbound stop resolves the completed original turn and does not interrupt a newer turn',async()=>{
  const commands:any[]=[];
  const snapshot={thread:{id:'thread',projectId:'project',messages:[{id:'original',role:'user',turnId:'original-turn',streaming:false,text:'Question',createdAt:'2026-10-01T00:00:00Z'},{id:'partial',role:'assistant',text:'Partial',turnId:'original-turn',streaming:false},{id:'new',role:'user',streaming:false,text:'Later',createdAt:'2026-10-02T00:00:00Z'}],activities:[],latestTurn:{turnId:'new-turn',state:'running',requestedAt:'2026-10-02T00:00:00Z'},turns:{'original-turn':{turnId:'original-turn',state:'completed',assistantMessageId:'partial',completedAt:'2026-10-01T01:00:00Z'}}}};
  await interruptStoppedResponse(async()=>({origin:'https://test',api:async(_path,payload)=>{if(payload){commands.push(payload);return {};}return snapshot;}}),randomUUID(),'thread',undefined,'original');
  assert.equal(commands.length,0);
});

test('a permanent terminal grant needs no remote interrupt or connection',async()=>{
  let accesses=0;await interruptStoppedResponse(async()=>{accesses++;throw Error('Must not connect');},randomUUID(),'thread','completed-turn','message','project','2026-10-10T00:00:00Z',true);assert.equal(accesses,0);
});

test('an active exact bound turn is interrupted after checking its canonical state',async()=>{
  const commands:any[]=[];
  await interruptStoppedResponse(async()=>({origin:'https://test',api:async(_path,payload)=>{if(payload){commands.push(payload);return {};}return {thread:{id:'thread',projectId:'project',messages:[],activities:[],latestTurn:{turnId:'active',state:'running'},session:{status:'running',activeTurnId:'active'}}};}}),randomUUID(),'thread','active');
  assert.equal(commands.length,1);assert.equal(commands[0].turnId,'active');
});

test('a run finishing between the status read and interrupt is confirmed without replay or stopping a newer run',async()=>{
  for(const completed of [false,true]){
    let reads=0,interrupts=0;
    const failure=Error('The run finished before the interrupt');
    const access={origin:'https://synthetic.invalid',api:async(_route:string,payload?:unknown)=>{
      if(payload){interrupts++;throw failure;}
      reads++;
      return {thread:{id:'thread',projectId:'project',messages:[],activities:[],latestTurn:{turnId:reads>1?'newer':'original',state:'running'},turns:reads>1&&completed?{original:{turnId:'original',state:'completed',requestedAt:'2026-10-10T00:00:00Z'}}:{},session:{status:'running',activeTurnId:reads>1?'newer':'original'}}};
    }};
    const work=interruptStoppedResponse(async()=>access,'11111111-1111-4111-8111-111111111111','thread','original',undefined,'project');
    if(completed)await work;else await assert.rejects(work,error=>error===failure);
    assert.equal(interrupts,1);assert.equal(reads,2);
  }
});
