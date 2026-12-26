import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import {quoteResponse,renderInlineTurn,initialRegion,type InlineThreadState} from '../src/conversations/inline-thread';
import {finalAnswerFormat,type IntermediateMode} from '../src/responses/response-presentation';
import {validateResponseRequest,type ResponseRequest} from '../src/responses/response-model';
import {escapeReplyHtml} from '../src/responses/reply-html';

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
  // Smart Send saved-note recognition handles both legacy quoted and new unquoted saved replies.
  const prose='Answer with <tag> and paragraph.\n\nSecond paragraph.';
  const candidates=[...new Set([quoteResponse(prose.trim()),escapeReplyHtml(prose.replace(/\n+$/,''))])];
  assert.equal(candidates.length,2);
  assert.match(candidates[0],/^> Answer with \\<tag>/);
  assert.match(candidates[1],/^Answer with \\<tag>/);
});
