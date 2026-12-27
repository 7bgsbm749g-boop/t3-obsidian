import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import {endInsertionOffset,insertionOffset,recoveredReplyCandidates,renderInlineTurn,initialRegion,selectionAnchor,type InlineThreadState} from '../src/conversations/inline-thread';
import {finalAnswerFormat,type IntermediateMode} from '../src/responses/response-presentation';
import {validateResponseRequest,type ResponseRequest} from '../src/responses/response-model';
import {markdownCodeRanges} from '../src/responses/reply-html';
import {loadSmartSend,prepareSmartSend,rememberRecoveredResponses} from '../src/notes/smart-send';
import {projectResponses,responseAnchor} from '../src/responses/native-response-projection';

const state:InlineThreadState={messages:[
  {id:'progress',role:'assistant',turnId:'turn',text:'Checking the result.\n\nA second paragraph.',streaming:false,createdAt:'2026-10-02T10:00:00Z'},
  {id:'final',role:'assistant',turnId:'turn',text:'Final answer.\n\n- First\n  - Nested\n\n    indented code\n\n| File | Image |\n| --- | --- |\n| [report](/tmp/report.txt) | ![plot](/tmp/plot.png) |\n\n<placeholder>\n\n```md\n![example](/tmp/example.png)\n```',streaming:false,createdAt:'2026-10-02T10:01:00Z'},
  {id:'recovered',role:'assistant',turnId:'turn',text:'Recovered progress.',streaming:false,createdAt:'2026-10-02T10:00:30Z'},
],activities:[],latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final',completedAt:'2026-10-02T10:02:00Z'}};
const render=(value:InlineThreadState,mode:IntermediateMode,phase:'complete'|'running'|'error'='complete')=>renderInlineTurn(value,'turn','thread',phase,mode,'environment',undefined,undefined,undefined,{startedAt:'2026-10-02T10:00:00Z'});

for(const mode of ['remove','keep','collapse'] as const)test(`default T3 formatting preserves Markdown and ${mode} progress without nested blockquotes`,()=>{
  const text=render(state,mode);
  assert.match(text,/(?:^|\n)Final answer\.\n\n- First\n  - Nested\n\n    indented code/);
  assert.match(text,/\\<placeholder>/);assert.match(text,/```md\n!\[example\]\(\/tmp\/example.png\)\n```/);
  assert.doesNotMatch(text,/> Final answer/);
  if(mode==='remove')assert.doesNotMatch(text,/Checking|Recovered/);
  else if(mode==='collapse'){
    assert.match(text,/\n> Checking the result\.\n>\n> A second paragraph\./);
    assert.doesNotMatch(text,/> > Checking the result\./);
  }else{
    assert.match(text,/^Checking the result\.\n\nA second paragraph\./);
    assert.doesNotMatch(text,/> Checking the result\./);
  }
  const ast=unified().use(remarkParse).parse(text+'\nFollowing user paragraph.');
  for(const node of ast.children.filter(node=>node.type==='blockquote')){
    const block=text.slice(node.position!.start.offset!,node.position!.end.offset!);
    assert.doesNotMatch(block,/Final answer|Following user paragraph/);
  }
});

test('collapse history keeps single-quoted prose with escaped HTML, closed fences, tools, subagents, tasks and images intact',()=>{
  const rich:InlineThreadState={
    messages:[
      {id:'p1',role:'assistant',turnId:'turn',text:'Checking <script>alert(1)</script> and opening:\n\n```ts\nconst x = 1',streaming:false,createdAt:'2026-10-02T10:00:01Z'},
      {id:'p2',role:'assistant',turnId:'turn',text:'Streaming intro.\n\n| A | B |',streaming:true,createdAt:'2026-10-02T10:00:05Z'},
    ],
    activities:[
      {id:'tool',kind:'tool.completed',summary:'Read README.md',turnId:'turn',createdAt:'2026-10-02T10:00:02Z',payload:{itemType:'read_file',toolName:'read_file',status:'completed',title:'Read README.md'}},
      {id:'plan',kind:'response.plan',summary:'Tasks',turnId:'turn',createdAt:'2026-10-02T10:00:03Z',payload:{steps:[{step:'Inspect file',status:'completed'}]}},
      {id:'img',kind:'response.image',summary:'Image',turnId:'turn',createdAt:'2026-10-02T10:00:04Z',payload:{itemId:'img-1',imageSources:[{kind:'output',index:0,mimeType:'image/png'}]}},
    ],
    subagents:{
      sub1:{id:'sub1',runId:'turn',title:'Helper',status:'completed',createdAt:'2026-10-02T10:00:03.500Z',completedAt:'2026-10-02T10:00:04.500Z'},
    },
    latestTurn:{turnId:'turn',state:'running'},
    session:{status:'running',activeTurnId:'turn'},
  };
  const text=renderInlineTurn(rich,'turn','thread','running','collapse','environment',undefined,undefined,'Stream',{startedAt:'2026-10-02T10:00:00Z'});
  assert.match(text,/^> \[!t3-progress\]\+ \*\*Stream · Working for\*\*/);
  assert.match(text,/\n> Checking \\<script>alert\(1\)\\<\/script> and opening:\n>\n> ```ts\n> const x = 1\n> ```/);
  assert.match(text,/\n> Streaming intro\.\n>\n> <span class="send-to-t3-stream-tail">\| A \| B \|<\/span>/);
  assert.doesNotMatch(text,/> > Checking|> > Streaming intro|> > <span class="send-to-t3-stream-tail">/);
  assert.match(text,/send-to-t3-tool-group|send-to-t3-tool/);
  assert.match(text,/send-to-t3-tasks/);
  assert.match(text,/send-to-t3-subagent/);
  assert.match(text,/\n> ```t3-image\n> \{[^\n]*"itemId":"img-1"[^\n]*\}\n> ```/);
});

for(const mode of ['remove','keep','collapse'] as const)test(`${mode} live progress and failure remain byte-identical in both formats`,()=>{
  for(const phase of ['running','error'] as const){
    const live={...state,latestTurn:{...state.latestTurn!,state:phase},session:{status:phase,activeTurnId:phase==='running'?'turn':null,lastError:'Provider failed'}};
    assert.equal(render(live,mode,phase),renderInlineTurn(live,'turn','thread',phase,mode,'environment',undefined,undefined,undefined,{startedAt:'2026-10-02T10:00:00Z'},'formatted'));
  }
});

test('final selection uses completion bounds rather than recovered message arrival order',()=>{
  const stale={...state,latestTurn:{...state.latestTurn!,assistantMessageId:'progress'}};
  assert.match(render(stale,'remove'),/^Final answer/);
  const late={...stale,messages:[...stale.messages,{...state.messages[1],id:'late',text:'Unverified late answer',createdAt:'2026-10-02T10:03:00Z'}]};
  assert.match(render(late,'remove'),/^Final answer/);assert.doesNotMatch(render(late,'remove'),/Unverified/);
});

test('earlier final joins collapsed history as single-quoted prose while steering and question controls remain supported',()=>{
  const current:InlineThreadState={...state,messages:[...state.messages,{id:'next-progress',role:'assistant',turnId:'next',text:'Follow-up progress.\n\n```ts\npartial',streaming:true}],turns:{turn:state.latestTurn!},latestTurn:{turnId:'next',state:'running'},session:{status:'running',activeTurnId:'next'},activities:[{id:'q',kind:'user-input.requested',turnId:'next',summary:'Question',payload:{requestId:'question',responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Proceed?',options:[{label:'Yes',description:'Continue'}]}]}}]};
  const conversation={messages:current.messages,steering:[{messageId:'input',text:'Please continue.',before:state.messages,confirmed:true}],preserveHistory:true};
  for(const mode of ['keep','collapse'] as const){
    const text=renderInlineTurn(current,'next','thread','running',mode,'environment',conversation);
    assert.match(text,mode==='collapse'?/\n> Final answer\.\n/:/\nFinal answer\.\n/);
    assert.doesNotMatch(text,/> > Final answer\./);
    assert.match(text,mode==='collapse'?/> > \[!t3-steering\] You\n> > Please continue\./:/> \[!t3-steering\] You\n> Please continue\./);
    assert.match(text,mode==='collapse'?/\n> Follow-up progress\./:/\nFollow-up progress\./);
    assert.doesNotMatch(text,/> > Follow-up progress/);
    assert.match(text,/Proceed\?|t3-question:/);assert.match(text,/send-to-t3-response-activity/);
    assert.match(text,mode==='collapse'?/\n> <span class="send-to-t3-stream-tail">```ts&#10;partial<\/span>/:/\n<span class="send-to-t3-stream-tail">```ts&#10;partial<\/span>/);
  }
});

test('legacy requests keep exact bytes; defaults resolve to raw-markdown while preserving explicit formatted compatibility',()=>{
  const request:ResponseRequest={version:2,id:randomUUID(),initialOwner:randomUUID(),vaultId:'vault',host:{environmentId:'host',workspaceRoot:'/vault',directory:'.obsidian/t3-code/inline/v1'},notePath:'Note.md',threadId:randomUUID(),messageId:randomUUID(),projectId:'project',threadEnvironmentId:'host',initialHash:initialRegion(randomUUID()).bodyHash,createdAt:'2026-10-02T10:00:00Z'};
  const bytes=JSON.stringify(request);
  assert.equal(finalAnswerFormat(undefined),'raw-markdown');assert.equal(finalAnswerFormat('unknown'),'raw-markdown');
  assert.equal(finalAnswerFormat('formatted'),'formatted');assert.equal(finalAnswerFormat('raw-markdown'),'raw-markdown');
  validateResponseRequest(request);assert.equal(JSON.stringify(request),bytes);
  assert.throws(()=>validateResponseRequest({...request,finalAnswerFormat:'raw-markdown'}),/updated response writer/);
  assert.throws(()=>validateResponseRequest({...request,version:3,finalAnswerFormat:'invalid'}),/final answer format/);
  assert.equal(validateResponseRequest({...request,version:3,finalAnswerFormat:'raw-markdown'}).finalAnswerFormat,'raw-markdown');
  assert.equal(validateResponseRequest({...request,version:3,finalAnswerFormat:'formatted'}).finalAnswerFormat,'formatted');
});

test('Smart Send recovery skips progress prose inside t3-progress folds and excludes both fold and final answer',async()=>{
  const turnState:InlineThreadState={
    messages:[
      {id:'progress',role:'assistant',turnId:'turn',text:'Checking the result.\n\nA second paragraph.',streaming:false,createdAt:'2026-10-02T10:00:01Z'},
      {id:'final',role:'assistant',turnId:'turn',text:'Answer with <tag> and paragraph.\n\nSecond paragraph.',streaming:false,createdAt:'2026-10-02T10:00:05Z'},
    ],
    activities:[
      {id:'tool',kind:'tool.completed',summary:'Read README.md',turnId:'turn',createdAt:'2026-10-02T10:00:02Z',payload:{itemType:'read_file',toolName:'read_file',status:'completed',title:'Read README.md'}},
    ],
    latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final',completedAt:'2026-10-02T10:00:06Z'},
  };
  for(const format of ['raw-markdown','formatted'] as const){
    const rendered=renderInlineTurn(turnState,'turn','thread','complete','collapse','environment',undefined,{messageId:'user-1',text:'Summarize the build output.'},'Stream',{startedAt:'2026-10-02T10:00:00Z'},format);
    const document=`User opening.\n\n${rendered}\nUser follow-up.`;
    const data=loadSmartSend(undefined);
    await rememberRecoveredResponses(data,'Note.md','history:test',document,turnState.messages,recoveredReplyCandidates);
    const plan=await prepareSmartSend(data,'Note.md','env/project/thread',document);
    assert.equal(plan.text.replace(/\n+/g,'\n').trim(),'User opening.\nUser follow-up.',format);
    assert.doesNotMatch(plan.text,/t3-progress|Worked for|t3-steering|Summarize the build output|send-to-t3-tool|Read README\.md|Checking the result|A second paragraph|Answer with|Second paragraph/,format);
  }
});

test('unclosed and column-zero fences inside list items stay closed without swallowing following note text or breaking projection',()=>{
  const samples=[
    {name:'truncated list fence',text:'1. Run this:\n   ```sh\n   npm test'},
    {name:'list fence closed at column zero',text:'1. Run this:\n   ```sh\n   npm test\n```'},
  ];
  const id=randomUUID();
  for(const sample of samples){
    const turnState:InlineThreadState={
      messages:[
        {id:'progress',role:'assistant',turnId:'turn',text:sample.text,streaming:false,createdAt:'2026-10-02T10:00:01Z'},
        {id:'final',role:'assistant',turnId:'turn',text:sample.text,streaming:false,createdAt:'2026-10-02T10:00:02Z'},
      ],
      activities:[],
      latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final',completedAt:'2026-10-02T10:00:03Z'},
    };
    for(const mode of ['remove','collapse'] as const){
      const body=renderInlineTurn(turnState,'turn','thread','complete',mode,'environment',undefined,undefined,undefined,{startedAt:'2026-10-02T10:00:00Z'}).trimEnd();
      const saved=`User opening.\n\n${responseAnchor(id)}\n\n# Next Heading\n\nFollowing user text.`;
      const projected=projectResponses(saved,[{id,body}]);
      assert.ok(projected.display.includes(body),`${sample.name} (${mode}) projects cleanly`);
      const combined=`${body}\n\n# Next Heading\n\nFollowing user text.`;
      const code=markdownCodeRanges(combined);
      const headingAt=combined.indexOf('# Next Heading'),afterAt=combined.indexOf('Following user text.');
      assert.equal(code.some(([from,to])=>headingAt>=from&&headingAt<to),false,`${sample.name} (${mode}) keeps heading outside code`);
      assert.equal(code.some(([from,to])=>afterAt>=from&&afterAt<to),false,`${sample.name} (${mode}) keeps user text outside code`);
      const ast=unified().use(remarkParse).parse(combined);
      assert.ok(ast.children.some(node=>node.type==='heading'),`${sample.name} (${mode}) parses heading as heading`);
      assert.ok(ast.children.some(node=>node.type==='paragraph'&&combined.slice(node.position!.start.offset!,node.position!.end.offset!).includes('Following user text.')),`${sample.name} (${mode}) parses following text as paragraph`);
    }
  }
});

test('raw and formatted replies with unclosed or column-zero list fences keep projection and subsequent sends valid',()=>{
  const samples=[
    {name:'truncated 3-space list fence',text:'1. Run this:\n   ```sh\n   npm test'},
    {name:'3-space list fence closed at column zero',text:'1. Run this:\n   ```sh\n   npm test\n```'},
    {name:'truncated 4-space list fence',text:'10. Run this:\n    ```sh\n    npm test'},
    {name:'4-space list fence closed at column zero',text:'10. Run this:\n    ```sh\n    npm test\n```'},
    {name:'unclosed top-level fence',text:'Intro\n\n```ts\nconst x = 1'},
  ];
  const id=randomUUID();
  for(const sample of samples){
    const turnState:InlineThreadState={
      messages:[{id:'final',role:'assistant',turnId:'turn',text:sample.text,streaming:false,createdAt:'2026-10-02T10:00:02Z'}],
      activities:[],
      latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final',completedAt:'2026-10-02T10:00:03Z'},
    };
    for(const format of ['raw-markdown','formatted'] as const){
      const body=renderInlineTurn(turnState,'turn','thread','complete','remove','environment',undefined,undefined,undefined,{startedAt:'2026-10-02T10:00:00Z'},format).trimEnd();
      const saved=`User opening.\n\n${responseAnchor(id)}\n\n# Next Heading\n\nFollowing user text.`;
      const projected=projectResponses(saved,[{id,body}]);
      assert.ok(projected.display.includes(body),`${sample.name} (${format}) projects cleanly`);
      const combined=`${body}\n\n# Next Heading\n\nFollowing user text.`;
      const code=markdownCodeRanges(combined);
      const headingAt=combined.indexOf('# Next Heading'),afterAt=combined.indexOf('Following user text.');
      assert.equal(code.some(([from,to])=>headingAt>=from&&headingAt<to),false,`${sample.name} (${format}) keeps heading outside code`);
      assert.equal(code.some(([from,to])=>afterAt>=from&&afterAt<to),false,`${sample.name} (${format}) keeps user text outside code`);
      assert.equal(endInsertionOffset(body),body.length,`${sample.name} (${format}) allows end-of-note send after reply`);
      assert.equal(endInsertionOffset(combined),combined.length,`${sample.name} (${format}) allows end-of-note send after following text`);
      assert.equal(insertionOffset(combined,selectionAnchor(combined,'Following user text.',afterAt,afterAt+'Following user text.'.length)),combined.length,`${sample.name} (${format}) allows selection send after reply`);
    }
  }
});
