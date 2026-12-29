import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatTimeline} from '../src/conversations/chat-timeline';
import {responseWork} from '../src/responses/response-work';
import {readChatObservations} from '../src/conversations/chat-observations';
import {composerModels,composerModelLabel} from '../src/conversations/composer-models';
import type {InlineThreadState} from '../src/conversations/inline-thread';
const start='2026-11-16T12:00:00Z',end='2026-11-16T12:00:21Z';
function thread():InlineThreadState{return {messages:[{id:'input',role:'user',text:'Question\n\nSent from Obsidian.\nVault: Synthetic\nNote: Fixture.md',turnId:'run',streaming:false,createdAt:start},{id:'progress',role:'assistant',text:'Checking the source.',turnId:'run',streaming:false,createdAt:start},{id:'answer',role:'assistant',text:'The final answer.',turnId:'run',streaming:false,createdAt:end}],activities:[],turns:{run:{turnId:'run',state:'completed',startedAt:start,completedAt:end}},session:{status:'ready',activeTurnId:null}};}
const workText=(segment:ReturnType<typeof chatTimeline>[number])=>segment.history.filter(row=>row.kind==='work').map(row=>row.text).join('\n\n');
test('canonical input, work history and final answer have separate chronological ownership',()=>{
 const state=thread(),[segment]=chatTimeline(state);assert.equal(segment.input?.text,'Question');assert.equal(segment.progress.length,1);assert.equal(segment.final?.id,'answer');assert.equal(segment.label,'Worked');assert.deepEqual(segment.timing,{startedAt:start,finishedAt:end});
 state.turns!.run.state='running';state.session={status:'running',activeTurnId:'run'};state.messages.at(-1)!.streaming=true;
 const [live]=chatTimeline(state);assert.equal(live.active,true);assert.equal(live.final,undefined);assert.match(live.activity!,/Thinking/);assert.equal(live.progress.at(-1)?.id,'answer');
});
test('a provider subagent transcript without run metadata keeps its answer visible',()=>{
 const state:InlineThreadState={messages:[{id:'child-answer',role:'assistant',text:'The theme check is complete.',turnId:null,streaming:false,createdAt:end}],activities:[],session:{status:'ready',activeTurnId:null}};
 const [segment]=chatTimeline(state);
 assert.equal(segment.final?.text,'The theme check is complete.');assert.equal(segment.progress.length,0);assert.equal(segment.active,false);
 state.messages[0].streaming=true;
 const [live]=chatTimeline(state);assert.equal(live.final,undefined);assert.equal(live.active,true);assert.equal(live.progress[0].text,'The theme check is complete.');
});
test('steering creates a continuation segment and keeps live work beside the latest input',()=>{
 const state=thread();state.turns!.run.state='running';state.session={status:'running',activeTurnId:'run'};state.messages.push({id:'steer',role:'user',text:'Change direction',turnId:'run',streaming:false,createdAt:end});
 const [before,after]=chatTimeline(state);assert.equal(before.active,false);assert.equal(after.active,true);assert.equal(after.steer,true);assert.equal(workText(before),'');assert.equal(before.activity,'');assert.match(after.activity!,/Thinking/);
});
test('sidebar and stream projections share canonical tool and emission rows',()=>{
 const state=thread();state.activities=[{id:'read',turnId:'run',kind:'tool.completed',createdAt:start,summary:'Read',payload:{data:{toolName:'Read',input:{path:'synthetic.ts'}},status:'completed'}}];
 const rows=responseWork(state,['run'],'run','complete','collapse',false,text=>text).historyRows;
 assert.ok(rows.length);assert.equal(workText(chatTimeline(state)[0]),rows.map(row=>row.body).join('\n\n'));
});
test('composer catalog exposes only available providers and their actual option values',()=>{
 const models=composerModels({providers:[{instanceId:'off',enabled:false,models:[{slug:'hidden'}]},{instanceId:'codex',enabled:true,driver:'codex',displayName:'Codex',models:[{slug:'sol',name:'6.1 Sol',capabilities:{optionDescriptors:[{id:'reasoningEffort',label:'Reasoning',role:'reasoning',type:'select',options:[{id:'xhigh',label:'Extra High'}]}]}}],skills:[{name:'example',path:'/synthetic/SKILL.md',enabled:true}],slashCommands:[{name:'compact'}]}]});
 assert.equal(models.length,1);assert.equal(models[0].driver,'codex');assert.equal(models[0].skills[0].name,'example');assert.equal(models[0].commands[0].name,'compact');assert.equal(composerModelLabel({instanceId:'codex',model:'sol',options:[{id:'reasoningEffort',value:'xhigh'}]},models),'6.1 Sol Extra High');
});
test('recovered commentary cannot replace the canonical final answer',()=>{
 const state=thread();state.latestTurn={...state.turns!.run,assistantMessageId:'progress'};
 state.messages.push({id:'recovered',role:'assistant',text:'Recovered commentary.',turnId:'run',streaming:false,createdAt:'2026-11-16T12:00:10Z'});
 const [segment]=chatTimeline(state);
 assert.equal(segment.final?.id,'answer');assert.deepEqual(segment.progress.map(message=>message.id),['progress','recovered']);
 assert.ok(!segment.history.some(row=>row.text==='The final answer.'));
});
test('same-message growth splits at the saved steering boundary and finishes below the input',()=>{
 const state=thread(),growing={id:'growing',role:'assistant',text:'Before steering.\n\nAfter steering.',turnId:'run',streaming:true,createdAt:'2026-11-16T12:00:01Z'};
 state.messages=[state.messages[0],growing,{id:'steer',role:'user',text:'Change direction',turnId:null,streaming:false,createdAt:'2026-11-16T12:00:10Z'}];
 state.inputTurns={steer:'run'};state.inputBoundaries={steer:[{...growing,text:'Before steering.\n\n'}]};state.turns!.run.state='running';state.session={status:'running',activeTurnId:'run'};
 const [before,after]=chatTimeline(state);
 assert.equal(before.progress[0].text,'Before steering.\n\n');assert.equal(after.progress[0].text,'After steering.');assert.equal(after.input?.id,'steer');assert.equal(after.active,true);
 state.turns!.run={...state.turns!.run,state:'completed',assistantMessageId:'growing'};state.session={status:'ready',activeTurnId:null};growing.streaming=false;
 const completed=chatTimeline(state);assert.equal(completed[1].final?.text,'After steering.');assert.equal(completed[0].progress[0].text,'Before steering.\n\n');
});
test('sidebar tool results retain native image and HTML references with their source identity',()=>{
 const state=thread(),createdAt='2026-11-16T12:00:10Z';
 state.activities=[{id:'image',kind:'response.image',turnId:'run',summary:'Image',createdAt,payload:{itemId:'image-item',imageSources:[{kind:'file',path:'/synthetic/chart.png'}]}},{id:'html',kind:'response.html',turnId:'run',summary:'Chart',createdAt,payload:{itemId:'html-item',htmlRender:{attachmentId:'synthetic-chart',title:'Chart',height:200}}}];
 const [segment]=chatTimeline(state,{environmentId:'env',threadId:'thread'});
 assert.equal((workText(segment).match(/```t3-image/g)??[]).length,1);assert.equal((segment.results.map(row=>row.text).join('\n').match(/```t3-html/g)??[]).length,1);assert.match(workText(segment),/"environmentId":"env","threadId":"thread","runId":"run"/);
 assert.doesNotMatch(workText(chatTimeline(state)[0]),/```t3-(?:image|html)/);
});
test('cold detail snapshots associate null-turn steering and keep later final text below it',()=>{
 const state=thread();state.turns!.run={...state.turns!.run,messageId:'input',requestedAt:start,assistantMessageId:'answer'};
 state.messages=[state.messages[0],{...state.messages[2],createdAt:'2026-11-16T12:00:01Z',updatedAt:end},{id:'steer',role:'user',text:'Steering input',turnId:null,streaming:false,createdAt:'2026-11-16T12:00:10Z'}];
 const [before,after]=chatTimeline(state);assert.equal(before.final,undefined);assert.equal(after.steer,true);assert.equal(after.turnId,'run');assert.equal(after.final?.text,'The final answer.');assert.equal(after.active,false);assert.equal(after.timing?.finishedAt,end);
});
test('saved steering observations are bounded, exact and scoped to one source',()=>{
 const value={source:'env/project/thread',inputTurns:{steer:'run'},inputBoundaries:{steer:[{id:'reply',role:'assistant',turnId:'run',text:'Exact prefix.\n\n',streaming:true}]}};
 assert.equal(readChatObservations(value,value.source).inputBoundaries.steer[0].text,'Exact prefix.\n\n');assert.deepEqual(readChatObservations(value,'other').inputTurns,{});
 assert.deepEqual(readChatObservations({...value,inputBoundaries:{steer:[{...value.inputBoundaries.steer[0],text:'x'.repeat(1_000_001)}]}},value.source).inputBoundaries,{});
});

test('waking children keep a completed parent open until the result is delivered',()=>{
 const state=thread();state.subagents={child:{id:'child',runId:'run',status:'running',origin:'app_owned',completionWake:'always'}};
 const [waiting]=chatTimeline(state);assert.equal(waiting.active,true);assert.equal(waiting.final,undefined);assert.equal(waiting.timing?.finishedAt,undefined);assert.match(waiting.label,/Waiting for 1 subagent/);
 state.subagents.child.status='completed';state.subagents.child.completionDelivery={state:'pending'};
 assert.equal(chatTimeline(state)[0].active,true);
 state.subagents.child.completionDelivery={state:'delivered'};
 const [done]=chatTimeline(state);assert.equal(done.active,false);assert.equal(done.final?.id,'answer');assert.equal(done.timing?.finishedAt,end);
});

test('sidebar keeps generated HTML results outside collapsible work',()=>{
 const state=thread(),source={environmentId:'env',threadId:'thread'};
 const html=(id:string,revision:string,title:string)=>({id,summary:title,kind:'response.html',turnId:'run',createdAt:start,sequence:2,payload:{itemId:'page',revision,htmlRender:{attachmentId:'synthetic_html',title,height:300}}});
 state.activities=[html('old','1','Old page'),html('new','2','Generated page')];
 const [segment]=chatTimeline(state,source),pages=segment.results;
 assert.equal(pages.length,1);assert.match(pages[0].text,/Generated page/);assert.doesNotMatch(pages[0].text,/Old page/);assert.match(pages[0].text,/"environmentId":"env"/);assert.doesNotMatch(workText(segment),/synthetic_html/);assert.equal(segment.history.filter(row=>row.text.includes('```t3-html')).length,0);
 assert.equal(chatTimeline(state)[0].results.length,0);
});

test('completed turns stay accurate and reuse cached segments across active streaming deltas while reflecting mutations',()=>{
 const at=(sec:number)=>new Date(Date.parse(start)+sec*1000).toISOString();
 const state:InlineThreadState={
  messages:[
   {id:'u1',role:'user',text:'First question',turnId:'turn-1',streaming:false,createdAt:at(0),sequence:1},
   {id:'t1',role:'reasoning',text:'**Checking first module**\n\nInspecting details.',turnId:'turn-1',streaming:false,createdAt:at(1),sequence:2},
   {id:'a1',role:'assistant',text:'First answer.',turnId:'turn-1',streaming:false,createdAt:at(10),sequence:4},
   {id:'u2',role:'user',text:'Second question',turnId:'turn-2',streaming:false,createdAt:at(20),sequence:5},
   {id:'t2',role:'reasoning',text:'**Checking second module**\n\nAnalyzing stream.',turnId:'turn-2',streaming:false,createdAt:at(21),sequence:6},
   {id:'a2',role:'assistant',text:'Part 1',turnId:'turn-2',streaming:true,createdAt:at(25),sequence:8},
  ],
  activities:[
   {id:'act-1',turnId:'turn-1',kind:'tool.completed',createdAt:at(2),sequence:3,summary:'Read',payload:{toolCallId:'tc-1',status:'completed',data:{toolName:'Read',input:{path:'a.ts'}}}},
   {id:'act-2',turnId:'turn-2',kind:'tool.completed',createdAt:at(22),sequence:7,summary:'Read',payload:{toolCallId:'tc-2',status:'completed',data:{toolName:'Read',input:{path:'b.ts'}}}},
  ],
  turns:{
   'turn-1':{turnId:'turn-1',state:'completed',messageId:'u1',assistantMessageId:'a1',requestedAt:at(0),startedAt:at(0),completedAt:at(12),ordinal:1},
   'turn-2':{turnId:'turn-2',state:'running',messageId:'u2',requestedAt:at(20),startedAt:at(20),ordinal:2},
  },
  session:{status:'running',activeTurnId:'turn-2'},
 };
 const source={environmentId:'env',threadId:'thread'};
 const first=chatTimeline(state,source);
 assert.equal(first.length,2);
 assert.equal(first[0].final?.text,'First answer.');
 assert.equal(first[0].active,false);
 assert.equal(first[1].active,true);
 assert.equal(first[1].progress[0].text,'Part 1');
 assert.match(workText(first[0]),/Read 1 file/);
 assert.match(workText(first[1]),/Read 1 file/);

 // Stream deltas on turn-2: turn-1 stays memoized (exact reference & content) while turn-2 updates accurately.
 const nextState:InlineThreadState={
  ...state,
  messages:[...state.messages.slice(0,-1),{...state.messages.at(-1)!,text:'Part 1 + Part 2'}],
 };
 const second=chatTimeline(nextState,source);
 assert.strictEqual(second[0],first[0],'unchanged completed turn should reuse cached segment');
 assert.equal(second[1].progress[0].text,'Part 1 + Part 2');
 assert.match(workText(second[1]),/Read 1 file/);

 // In-place mutation of a completed turn invalidates its cache entry cleanly.
 state.messages[2].text='Mutated answer.';
 const mutated=chatTimeline(state,source);
 assert.notStrictEqual(mutated[0],first[0]);
 assert.equal(mutated[0].final?.text,'Mutated answer.');
});
