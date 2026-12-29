import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandProgram,responseTools,renderResponseTool,responseToolGroups,renderResponseToolGroup,currentResponseToolGroup,summarizeResponseTools} from '../src/responses/response-tools';
import {responseActivityRow,responseActivityLabel} from '../src/responses/response-activity';
import {stoppedResponseBody} from '../src/responses/response-stop';
import {renderInlineTurn,type InlineThreadState,type InlineActivity} from '../src/conversations/inline-thread';
const a=(id:string,sequence:number,kind:string,payload:any):InlineActivity=>({id,turnId:'turn',sequence,kind,summary:'Tool',createdAt:new Date(sequence*1000).toISOString(),payload});
test('tool output never enters the tool row',()=>{
 const state={messages:[],activities:[a('windows',1,'tool.completed',{toolCallId:'windows',status:'completed',data:{toolName:'exec_command',command:'ssh laptop',output:'first\r\n** second\rthird <script>'}})]};
 const tool=responseTools(state,['turn'])[0],body=renderResponseTool(tool);
 assert.doesNotMatch(body,/[\r\n]/);assert.doesNotMatch(body,/<details|<summary|first|script|tool-output/);
});
test('v2 web search and T3 thread reads use specific labels',()=>{
  const state={messages:[],activities:[a('search',1,'tool.updated',{toolCallId:'search',itemType:'web_search',data:{toolName:'web_search',input:'{"query":"Obsidian docs"}'}}),
    a('read',2,'tool.updated',{toolCallId:'read',itemType:'dynamic_tool',data:{toolName:'t3-code.t3_thread_read',input:"{'threadId': 'bc4a870c-6287-59c1-8d17-861e7a9cb050'}"}})]};
  const tools=responseTools(state,['turn']);assert.equal(tools[0].label,'Searching “Obsidian docs”');assert.equal(tools[0].action,'search');assert.equal(tools[1].label,'Reading a T3 thread');assert.equal(tools[1].icon,'messages-square');
  const data=state.activities[0].payload!.data;assert.ok(data&&typeof data==='object'&&'input' in data);data.input='';assert.equal(responseTools(state,['turn'])[0].label,'Searching web');
});
test('shell labels match the program and leave out the exact command',()=>{
  const command="/bin/bash -lc 'npm test > /tmp/test.log 2>&1'";assert.equal(commandProgram(command),'npm');assert.equal(commandProgram('cd /tmp && python3 check.py'),'python3');
  const [tool]=responseTools({messages:[],activities:[a('start',1,'tool.started',{toolCallId:'cmd',data:{item:{command}}})]},['turn']);
  assert.equal(tool.label,'Running npm');assert.doesNotMatch(renderResponseTool(tool),/2&gt;&amp;1/);
});
test('sparse terminal results retain command data, concurrent identity and terminal status even with a later start',()=>{
  const activities=[a('end',1,'tool.completed',{toolCallId:'one',status:'completed',data:{item:{exitCode:7}}}),a('two',2,'tool.started',{toolCallId:'two',data:{toolName:'Read',input:{path:'/tmp/file.md'}}}),a('late-start',3,'tool.started',{toolCallId:'one',data:{item:{command:'npm test'}}}),a('sparse',4,'tool.updated',{toolCallId:'two',status:'inProgress'})];
  const tools=responseTools({messages:[],activities},['turn']);assert.equal(tools.length,2);assert.equal(tools[0].label,'Failed npm');assert.equal(tools[1].label,'Reading file.md');
  assert.deepEqual(responseTools({messages:[],activities},['other']),[]);
});
test('history keeps completed tool results while the final prose remains outside the fold',()=>{
  const state:InlineThreadState={messages:[{id:'final',role:'assistant',turnId:'turn',text:'Final answer.',streaming:false}],activities:[a('tool',1,'tool.completed',{toolCallId:'cmd',status:'completed',data:{item:{command:'npm test',exitCode:0,aggregatedOutput:'passed'}}})],latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final'}};
  const body=renderInlineTurn(state,'turn','thread','complete','collapse');assert.match(body,/> <details[^\n]+Ran npm/);assert.match(body,/\n\nFinal answer\./);assert.doesNotMatch(body,/passed/);
});
test('unfinished Markdown stays literal until a complete block boundary and is formatted when sealed',()=>{
  const message={id:'text',role:'assistant',turnId:'turn',text:'Done.\n\n| A | B |\n| --',streaming:true};
  const state:InlineThreadState={messages:[message],activities:[],latestTurn:{turnId:'turn',state:'running'}};
  const live=renderInlineTurn(state,'turn','thread','running','collapse');assert.match(live,/\n> Done\.\n/);assert.doesNotMatch(live,/> > Done\./);assert.match(live,/\n> <span class="send-to-t3-stream-tail">\| A \| B \|&#10;\| --/);
  message.text='Done.\n\n```ts\n\nconst a = 1;';const fence=renderInlineTurn(state,'turn','thread','running','collapse');assert.match(fence,/stream-tail">```ts&#10;&#10;const/);
  message.streaming=false;assert.doesNotMatch(renderInlineTurn(state,'turn','thread','running','collapse'),/stream-tail/);
});

test('command history stays separate from the live label across calls and thinking',()=>{
  const message=(id:string,time:number,text:string,role='assistant')=>({id,role,text,turnId:'turn',streaming:false,createdAt:new Date(time*1000).toISOString()});
  const state:InlineThreadState={messages:[message('before',1,'Before.'),message('middle',5,'Between batches.')],activities:[
    a('one',2,'tool.completed',{toolCallId:'one',data:{command:'npm test',output:'first output'}}),
    a('two',3,'tool.completed',{toolCallId:'two',data:{command:'pwd',output:'second output'}}),
    a('three',6,'tool.completed',{toolCallId:'three',data:{command:'npm run build',exitCode:0,output:'build passed'}}),
  ]};
  const groups=responseToolGroups(state,['turn']);assert.deepEqual(groups.map(g=>g.tools.map(t=>t.id)),[['one','two'],['three']]);
  const current=currentResponseToolGroup(state,'turn',groups)!;assert.equal(current.tool.status,'completed');assert.equal(current.tool.label,'Ran npm');assert.equal(current.active,true);
  for(const mode of ['keep','collapse','remove'] as const){
    const body=renderInlineTurn(state,'turn','thread','running',mode);
    assert.equal(body.match(/data-t3-tool-id="three"/g)?.length,1);
    assert.match(body,/<button class="send-to-t3-response-activity"[^\n]+<span>Running npm<\/span>/);
    assert.match(body,mode==='collapse'?/^> <button class="send-to-t3-response-activity"/m:/^<button class="send-to-t3-response-activity"/m);
    assert.match(body,/data-t3-tool-id="three"[^>]+data-t3-tool-status="completed"[^\n]+Ran npm/);
    if(mode!=='remove'){assert.match(body,/<details class="send-to-t3-tool-group"[^>]*><summary>[^\n]*<span>Ran 2 commands<\/span><\/summary>/);assert.doesNotMatch(body,/first output/);}
    const stopped=stoppedResponseBody(body);assert.doesNotMatch(stopped,/response-activity|inline-spinner/);assert.doesNotMatch(stopped,/build passed/);
  }
  const collapsed=renderInlineTurn(state,'turn','thread','running','collapse');assert.ok(collapsed.indexOf('Before.')<collapsed.indexOf('Ran 2 commands')&&collapsed.indexOf('Ran 2 commands')<collapsed.indexOf('Between batches.'));
  state.messages.push(message('reason',7,'Public reasoning summary','reasoning'));
  assert.equal(currentResponseToolGroup(state,'turn'),undefined);assert.equal(responseActivityLabel(state,'turn'),'Public reasoning summary');
  const advanced=renderInlineTurn(state,'turn','thread','running','collapse');assert.match(advanced,/<span>Ran 1 command · Thought<\/span><\/summary>/);assert.match(advanced,/class="send-to-t3-thought"/);assert.match(advanced,/Public reasoning summary/);
});

test('new prose, user input and turns split groups without merging reused tool IDs or reopening results',()=>{
  const one=a('a',1,'tool.completed',{toolCallId:'same',data:{command:'pwd',output:'one'}});
  const two={...a('b',4,'tool.started',{toolCallId:'same',data:{command:'ls'}}),turnId:'next'};
  const state:InlineThreadState={messages:[],activities:[two,one]};
  const tools=responseTools(state,['turn','next']);assert.equal(tools.length,2);assert.notEqual(tools[0].key,tools[1].key);assert.equal(tools[0].status,'completed');assert.equal(tools[1].status,'inProgress');
  assert.equal(responseToolGroups(state,['turn','next']).length,2);
  state.messages.push({id:'prose',role:'assistant',turnId:'next',text:'New text.',streaming:true,createdAt:new Date(5000).toISOString()});assert.equal(currentResponseToolGroup(state,'next'),undefined);
  state.activities.push({...a('c',6,'tool.started',{toolCallId:'c',data:{command:'npm test'}}),turnId:'next'});
  assert.deepEqual(responseToolGroups(state,['next']).map(g=>g.tools.length),[1,1]);assert.equal(responseActivityLabel(state,'next'),'Running npm');
});

test('failure and stop outcomes stay visible and stop clears every running call in the live dropdown',()=>{
  const state:InlineThreadState={messages:[],activities:[a('one',1,'tool.started',{toolCallId:'one',data:{command:'pwd'}}),a('two',2,'tool.started',{toolCallId:'two',data:{command:'ls'}})]};
  const body=renderInlineTurn(state,'turn','thread','running','collapse'),stopped=stoppedResponseBody(body);
  assert.equal(stopped.match(/data-t3-tool-status="stopped"/g)?.length,2);assert.match(stopped,/Stopped pwd/);assert.match(stopped,/Stopped ls/);assert.doesNotMatch(stopped,/inProgress|Running|inline-spinner/);
  state.activities=state.activities.map(a=>({...a,kind:'tool.completed',payload:{...a.payload,status:'failed'}}));
  const failed=renderInlineTurn(state,'turn','thread','running','collapse');assert.match(failed,/<span>Ran 2 commands<\/span><\/summary>/);assert.match(failed,/Failed ls/);
  const failedCall=state.activities[1];
  for(const status of ['declined','stopped']){
    state.activities=[{...failedCall,payload:{...failedCall.payload,status}}];
    assert.equal(responseActivityLabel(state,'turn'),`${status==='declined'?'Declined':'Stopped'} ls`);
    const row=renderInlineTurn(state,'turn','thread','running','collapse');assert.match(row,/class="send-to-t3-response-activity"/);assert.match(row,new RegExp(status==='declined'?'Declined ls':'Stopped ls'));
  }
  const example='```html\n'+body+'\n```';assert.equal(stoppedResponseBody(example),example);
});

test('summary matches T3 sentence and distinct file counts, including sparse file-change results',()=>{
  const commands=Array.from({length:4},(_,i)=>a(`cmd-${i}`,i+1,'tool.completed',{toolCallId:`cmd-${i}`,itemType:'command_execution',data:{item:{command:'pwd'}}}));
  const activities=[...commands,a('patch-start',5,'tool.started',{toolCallId:'patch',itemType:'file_change',data:{item:{changes:[{path:'a.ts'},{path:'b.ts'}]}}}),a('patch-end',6,'tool.completed',{toolCallId:'patch',data:{item:{changes:Array.from({length:7},(_,i)=>({path:`${String.fromCharCode(97+i)}.ts`}))}}})];
  const tools=responseTools({messages:[],activities},['turn']);assert.equal(tools.length,5);assert.equal(summarizeResponseTools(tools),'Ran 4 commands and changed 7 files');
  assert.deepEqual(tools.at(-1)?.files,['a.ts','b.ts','c.ts','d.ts','e.ts','f.ts','g.ts']);
  tools.push({...tools.at(-1)!,id:'again',files:['a.ts']});assert.equal(summarizeResponseTools(tools),'Ran 4 commands and changed 7 files');
  const body=renderInlineTurn({messages:[],activities},'turn','thread','complete','collapse');assert.match(body,/<summary><span data-t3-tool-icon="wrench"[^\n]+<span>Ran 4 commands and changed 7 files<\/span><\/summary>/);
  const browser=responseTools({messages:[],activities:[a('browser',1,'tool.completed',{toolCallId:'browser',data:{server:'t3-code',tool:'preview_snapshot'}})]},['turn']);
  assert.equal(summarizeResponseTools([...browser,...tools.slice(0,1)]),'Used browser 1 time and ran 1 command');
});

test('alternating thoughts and tools share one stable batch through live, history and Stop',()=>{
  const thought=(id:string,n:number)=>({id,turnId:'turn',role:'reasoning',text:`**Summary ${id}**`,streaming:false,createdAt:new Date(n*1000).toISOString(),sequence:n});
  const state:InlineThreadState={messages:[thought('first',1)],activities:[a('one',2,'tool.completed',{toolCallId:'one',data:{command:'pwd',output:'first result'}})]};
  const identity=responseToolGroups(state,['turn'])[0].id;
  state.messages.push(thought('second',3));state.activities.push(a('two',4,'tool.started',{toolCallId:'two',data:{command:'npm test'}}));
  const [group]=responseToolGroups(state,['turn']);assert.equal(group.id,identity);assert.equal(group.thoughts?.length,2);assert.equal(group.tools.length,2);
  const live=renderInlineTurn(state,'turn','thread','running','collapse');
  assert.equal(live.match(/data-t3-tool-group=/g)?.length,1);assert.equal(live.match(/class="send-to-t3-thought"/g)?.length,2);
  assert.ok(live.indexOf('Summary first')<live.indexOf('data-t3-tool-id="one"')&&live.indexOf('data-t3-tool-id="one"')<live.indexOf('Summary second')&&live.indexOf('Summary second')<live.indexOf('data-t3-tool-id="two"'));
  assert.doesNotMatch(live,/\[!t3-thought\]/);assert.match(live,/data-t3-tool-summary="Ran 2 commands · Thought \(×2\)"/);
  const stopped=stoppedResponseBody(live);assert.match(stopped,/Ran 2 commands · Thought \(×2\)/);assert.match(stopped,/Summary second/);assert.doesNotMatch(stopped,/inline-spinner/);
  state.messages.push(thought('third',5));
  const history=renderInlineTurn(state,'turn','thread','running','collapse');assert.equal(history.match(/data-t3-tool-group=/g)?.length,1);assert.match(history,/<span>Ran 2 commands · Thought \(×3\)<\/span>/);
});

test('same-time commentary and other public display items split mixed batches by ordinal',()=>{
  for(const kind of ['assistant','user-input.requested','approval.requested','context-compaction','response.plan','response.notification','response.html']){
    const createdAt=new Date(1000).toISOString();
    const state:InlineThreadState={messages:[{id:'thought',turnId:'turn',role:'reasoning',text:'Before',streaming:false,createdAt,sequence:1}],activities:[{...a('tool',3,'tool.completed',{toolCallId:'tool',data:{command:'pwd'}}),createdAt}]};
    if(kind==='assistant')state.messages.push({id:'prose',turnId:'turn',role:'assistant',text:'Boundary',streaming:false,createdAt,sequence:2});
    else state.activities.push({id:'boundary',turnId:'turn',kind,summary:'Boundary',createdAt,sequence:2});
    const groups=responseToolGroups(state,['turn']);assert.equal(groups.length,2,kind);assert.equal(groups[0].thoughts?.length,1);assert.equal(groups[1].tools.length,1);
  }
});

test('legacy thoughts without ordinals do not replace the earliest batch identity',()=>{
  for(const first of ['thought','tool']){
    const state:InlineThreadState={messages:[],activities:[]};
    const addThought=(n:number)=>state.messages.push({id:'thought',turnId:'turn',role:'reasoning',text:'Summary',streaming:false,createdAt:new Date(n*1000).toISOString()});
    const addTool=(n:number)=>state.activities.push(a('tool',n,'tool.completed',{toolCallId:'tool',data:{command:'pwd'}}));
    if(first==='thought')addThought(1);else addTool(1);
    const identity=responseToolGroups(state,['turn'])[0].id;
    if(first==='thought')addTool(2);else addThought(2);
    assert.equal(responseToolGroups(state,['turn'])[0].id,identity);
  }
});


test('a trailing command summary never disappears when a new call takes over the status line',()=>{
  for(const mode of ['collapse','keep','remove'] as const){
    const state:InlineThreadState={messages:[{id:'paragraph',turnId:'turn',role:'assistant',text:'Latest paragraph.',streaming:false,createdAt:new Date(1000).toISOString()}],activities:[a('first',2,'tool.completed',{toolCallId:'first',data:{command:'pwd',output:'kept result'}})]};
    const first=renderInlineTurn(state,'turn','thread','running',mode);
    const group=responseToolGroups(state,['turn'])[0].id;
    state.messages.push({id:'thought',turnId:'turn',role:'reasoning',text:'Next step.',streaming:true,createdAt:new Date(3000).toISOString()});
    const thinking=renderInlineTurn(state,'turn','thread','running',mode);
    state.activities.push(a('second',4,'tool.started',{toolCallId:'second',data:{command:'ls'}}));
    const next=renderInlineTurn(state,'turn','thread','running',mode);
    for(const text of [first,thinking,next]){
      assert.equal(text.match(/class="send-to-t3-tool-group"/g)?.length,1);
      assert.equal(text.match(/class="send-to-t3-response-activity"/g)?.length,1);
      assert.ok(text.includes(`data-t3-tool-group="${group.replaceAll('&','&amp;').replaceAll('"','&quot;')}"`));
      assert.doesNotMatch(text,/kept result/);
      assert.ok(text.indexOf('Latest paragraph.')<text.indexOf('class="send-to-t3-tool-group"'));
    }
    assert.match(thinking,/<span>Next step\.<\/span>/);assert.match(next,/<span>Next step\.<\/span>/);
  }
});

test('the live activity button names its tool group',()=>{
 assert.match(responseActivityRow('Public preview','brain','group'),/type="button" data-t3-open-tool-group="group"/);
});
test('catalogue labels, source identity and linked thread titles survive normalization',()=>{
 const state={messages:[],activities:[a('watch',1,'tool.completed',{toolCallId:'watch',status:'completed',data:{toolName:'mcp__t3_code_direct__watch_pull_request'}}),a('source',2,'tool.completed',{toolCallId:'source',status:'completed',data:{toolName:'mcp__calendar__list',toolSource:{name:'Calendar',kind:'integration',icon:{_tag:'themed-logo',logoUrl:'https://example.com/icon.png'}}}}),a('read',3,'tool.completed',{toolCallId:'read',status:'completed',data:{toolName:'t3-code.t3_thread_read',input:{threadId:'target'},output:{thread:{title:'Release checks',link:'t3-thread://v2/env/target'}}}})]};
 const tools=responseTools(state,['turn']);
 assert.equal(tools[0].label,'Watching a pull request');assert.equal(tools[0].icon,'git-pull-request');
 assert.match(renderResponseTool(tools[1]),/Calendar/);assert.match(renderResponseTool(tools[1]),/src="https:\/\/example.com\/icon.png"/);
 assert.match(renderResponseTool(tools[2]),/href="t3-thread:\/\/v2\/env\/target"/);assert.match(tools[2].label,/Release checks/);
});

test('integration labels preserve unsuccessful outcomes and source identity',()=>{
 const labels={inProgress:'Using',completed:'Used',failed:'Failed to use',declined:'Declined to use',stopped:'Stopped using'};
 for(const [status,verb] of Object.entries(labels)){
  const tool=responseTools({messages:[],activities:[a('source',1,'tool.updated',{toolCallId:'source',status,data:{toolName:'mcp__calendar__list_events',toolSource:{name:'Calendar'}}})]},['turn'])[0];
  assert.equal(tool.label,`${verb} Calendar · list events`);
  assert.equal(tool.icon,'plug');
  const body=renderResponseTool(tool);
  assert.match(body,new RegExp(`data-t3-tool-status="${status}"`));
  assert.ok(body.includes(tool.label));assert.doesNotMatch(body,/<details|<summary/);
  if(['failed','declined','stopped'].includes(status))assert.equal(tool.activeLabel,tool.label);
 }
});

test('one live update reads each tool once and its date work does not grow with tools times messages',t=>{
 let reads=0;
 const live=(count:number)=>{
  const state:InlineThreadState={messages:[],activities:[],latestTurn:{turnId:'turn',state:'running'}};
  for(let i=0;i<count;i++){
   state.messages.push({id:`m${i}`,turnId:'turn',role:'assistant',text:`Step ${i}.`,streaming:false,createdAt:new Date(i*2000).toISOString()});
   state.activities.push(a(`t${i}`,i*2+1,'tool.completed',{toolCallId:`t${i}`,data:{get toolName(){reads++;return 'Read';}}}));
  }
  return state;
 };
 for(const mode of ['keep','collapse','remove'] as const){
  reads=0;renderInlineTurn(live(20),'turn','thread','running',mode);assert.equal(reads,20,mode);
 }
 const parse=t.mock.method(Date,'parse');
 const parsed=(count:number)=>{const state=live(count);parse.mock.resetCalls();assert.equal(responseToolGroups(state,['turn']).length,count);return parse.mock.callCount();};
 const small=parsed(100),large=parsed(200);
 assert.ok(large<small*3,`${small} date reads became ${large} when the reply doubled`);
});

test('only content of the same turn or of no turn splits a batch',()=>{
 for(const [turnId,count] of [['turn',2],[null,2],['other',1]] as const){
  const state:InlineThreadState={messages:[{id:'prose',turnId,role:'assistant',text:'Between.',streaming:false,createdAt:new Date(2000).toISOString()}],activities:[a('one',1,'tool.completed',{toolCallId:'one',data:{command:'pwd'}}),a('two',3,'tool.completed',{toolCallId:'two',data:{command:'ls'}})]};
  assert.equal(responseToolGroups(state,['turn']).length,count,String(turnId));
 }
});

test('a tool of another displayed turn does not change the live label',()=>{
 const prose={id:'earlier',turnId:'earlier',role:'assistant',text:'Earlier text.',streaming:false,createdAt:new Date(500).toISOString()};
 const state:InlineThreadState={messages:[prose,{id:'thought',turnId:'turn',role:'reasoning',text:'Checking the index.',streaming:false,createdAt:new Date(1000).toISOString()}],activities:[
  {...a('late',2,'tool.completed',{toolCallId:'late',data:{command:'pwd'}}),turnId:'earlier'},a('own',3,'tool.completed',{toolCallId:'own',data:{command:'ls'}})]};
 assert.equal(responseToolGroups(state,['turn','earlier']).length,3);
 const body=renderInlineTurn(state,'turn','thread','running','collapse',undefined,{messages:[prose],steering:[]});
 assert.match(body,/class="send-to-t3-response-activity"[^\n]+<span>Checking the index\.<\/span>/);
});

test('memoized activity fields, merged tools, and rendered groups reflect in-place mutations and output changes',()=>{
 const act=a('mut',1,'tool.updated',{toolCallId:'mut',status:'inProgress',itemType:'file_change',data:{toolName:'edit_file',input:'{"query":"initial"}',files:['src/a.ts'],output:JSON.stringify({thread:{title:'First Title',link:'t3-thread://v2/env/1'}})}});
 const state:InlineThreadState={messages:[],activities:[act]};
 const first=responseTools(state,['turn'])[0];
 assert.equal(first.status,'inProgress');assert.deepEqual(first.files,['src/a.ts']);assert.equal(first.threadUrl,'t3-thread://v2/env/1');
 // Calling again without mutation returns identical shape without leaking shared mutable arrays.
 const second=responseTools(state,['turn'])[0];
 assert.deepEqual(second,first);
 second.files!.push('mutated-by-caller.ts');
 assert.deepEqual(responseTools(state,['turn'])[0].files,['src/a.ts']);
 // In-place mutations to payload/data/files/output invalidate the memoized entry immediately.
 (act.payload as any).status='completed';
 ((act.payload as any).data.files as string[]).push('src/b.ts');
 (act.payload as any).data.output=JSON.stringify({thread:{title:'Second Title',link:'t3-thread://v2/env/2'}});
 const updated=responseTools(state,['turn'])[0];
 assert.equal(updated.status,'completed');assert.deepEqual(updated.files,['src/a.ts','src/b.ts']);assert.equal(updated.threadUrl,'t3-thread://v2/env/2');

 // Rendered tool groups and cached thought Markdown reflect thought and tool edits immediately.
 const thought={id:'th',turnId:'turn',role:'reasoning' as const,text:'**Heading**\n\nBody with **bold** and `code`.',streaming:false,createdAt:'2026-10-30T01:00:00Z',sequence:2};
 const g1={id:'g',turnId:'turn',tools:[first],thoughts:[thought]};
 const html1=renderResponseToolGroup(g1);
 assert.equal(renderResponseToolGroup({...g1,tools:[{...first}],thoughts:[{...thought}]}),html1);
 const html2=renderResponseToolGroup({...g1,tools:[updated],thoughts:[{...thought,text:'**Heading**\n\nUpdated *italic* body.'}]});
 assert.notEqual(html2,html1);
 assert.match(html2,/<em>italic<\/em>/);assert.match(html2,/Changed 2 files/);
});
