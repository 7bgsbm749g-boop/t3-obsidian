import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import {parseHTML} from 'linkedom';
import {activeInlineIds,failedInlineIds,initialRegion,renderInlineTurn,type InlineThreadState} from '../src/conversations/inline-thread';
import {elapsedRun,installResponsePresentation,intermediateMode,runTimer,completionTime} from '../src/responses/response-presentation';
import {stoppedResponseBody} from '../src/responses/response-stop';
import {followInlineQuestions,questionConversationInputs} from '../src/interaction/inline-questions';
import type {InlineSteering} from '../src/conversations/inline-steering';
import {reconcileResponseDOM} from '../src/responses/response-dom';
import {presentToolGroups} from '../src/responses/response-tool-presentation';

const timing={startedAt:'2026-10-02T10:00:00Z',finishedAt:'2026-10-02T10:03:17Z'};
const state:InlineThreadState={title:'Bounded history',messages:[
  {id:'progress',role:'assistant',turnId:'turn',text:'Checking.\n\n## Nested heading\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```md\n> [!t3-progress]- Example\n```',streaming:false},
  {id:'final',role:'assistant',turnId:'turn',text:'Final visible answer.',streaming:false},
  {id:'late-progress',role:'assistant',turnId:'turn',text:'Earlier progress recovered out of order.',streaming:false},
],activities:[],latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'final',completedAt:timing.finishedAt}};
const render=(value=state,phase:'running'|'complete'|'error'='complete',conversation?:any)=>renderInlineTurn(value,'turn','thread',phase,'collapse','environment',conversation,undefined,undefined,timing);

test('legacy settings migrate and run durations handle waits, hours, clock skew and frozen completion',()=>{
  assert.equal(intermediateMode(undefined,false),'remove');assert.equal(intermediateMode(undefined,true),'keep');
  assert.equal(intermediateMode('collapse',true),'collapse');assert.equal(intermediateMode('invalid',false),'remove');
  assert.equal(elapsedRun(timing,0),'3m 17s');assert.equal(elapsedRun({startedAt:timing.startedAt},Date.parse(timing.startedAt)+3661000),'1h 1m 1s');
  assert.equal(elapsedRun({startedAt:timing.startedAt},0),'0s');assert.equal(elapsedRun({startedAt:'bad'}),'0s');
  assert.match(runTimer(timing),/>3m 17s<\/span>/);assert.match(runTimer({startedAt:timing.startedAt}),/>0s<\/span>/);
  assert.equal(completionTime(state,'turn'),timing.finishedAt);
});

test('default-closed fold bounds nested headings, tables, fences and out-of-order progress; exact final stays outside',()=>{
  const text=render()+'\nFollowing user paragraph.';
  assert.match(text,/^> \[!t3-progress\]- \*\*Bounded history · Worked for\*\*/);
  assert.doesNotMatch(text,/spinner/);
  const folds=foldsOf(text);assert.equal(folds.length,1);assert.doesNotMatch(folds[0],/Final visible answer|Following user/);
  assert.match(text,/\n> Checking\.\n/);assert.doesNotMatch(text,/> > Checking\./);assert.match(text,/> ## Nested heading/);assert.match(text,/> ```md/);
  assert.equal(text.split('Final visible answer.').length-1,1);
});

test('a stale commentary checkpoint cannot hide newer final prose created before completion',()=>{
  const messages=[
    {id:'commentary',role:'assistant',turnId:'turn',text:'AFTER TOOL',streaming:false,createdAt:'2026-10-02T10:03:16.200Z'},
    {id:'final',role:'assistant',turnId:'turn',text:'FINAL ANSWER',streaming:false,createdAt:'2026-10-02T10:03:16.900Z'},
    {id:'recovered',role:'assistant',turnId:'turn',text:'EARLIER RECOVERED PROGRESS',streaming:false,createdAt:'2026-10-02T10:00:10Z'},
  ];
  const snapshot={...state,messages,latestTurn:{...state.latestTurn!,assistantMessageId:'commentary'}};
  const text=render(snapshot);
  assert.match(text,/\n\nFINAL ANSWER\n/);
  for(const fold of foldsOf(text))assert.doesNotMatch(fold,/FINAL ANSWER/);
  assert.equal(renderInlineTurn(snapshot,'turn','thread','complete','remove'),'FINAL ANSWER\n');
  const afterCompletion={...snapshot,messages:[...messages,{...messages[1],id:'late',text:'LATE UNVERIFIED PROGRESS',createdAt:'2026-10-02T10:04:00Z'}]};
  assert.equal(renderInlineTurn(afterCompletion,'turn','thread','complete','remove'),'FINAL ANSWER\n');
});

function assertOneRun(text:string){
  assert.equal(text.match(/Bounded history · Working for/g)?.length,1);
  assert.equal(text.match(/class="send-to-t3-run-timer"/g)?.length,1);
  assert.equal(text.match(/^> \[!t3-progress\]\+ .*class="send-to-t3-inline-spinner"/gm)?.length,1);
  assert.equal(text.match(/class="send-to-t3-response-activity"/g)?.length,1,'retain one bottom tool activity indicator');
}
function foldsOf(text:string){
  return unified().use(remarkParse).parse(text).children.filter(node=>node.type==='blockquote').map(node=>text.slice(node.position!.start.offset!,node.position!.end.offset!)).filter(block=>/^> \[!t3-progress\][+-]/.test(block));
}
function foldKeys(text:string){return [...text.matchAll(/data-t3-fold="([^"]+)"/g)].map(match=>match[1]);}

test('initial and continuation prompts belong inside the shared history from submission through completion',()=>{
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  for(const prompt of ['continue','Why?\n\n## Input heading\n\n```md\n> [!t3-progress]- Literal example']){
    const input={messageId:'question',text:prompt};
    const submitted=initialRegion(id,input,state.title,'collapse',{startedAt:timing.startedAt});
    const initialFold=foldsOf(submitted.text);
    assert.equal(initialFold.length,1);assert.match(initialFold[0],/> > \[!t3-steering\] You/);
    assert.deepEqual(activeInlineIds(submitted.text),[id]);
    assert.ok(submitted.text.indexOf('Bounded history · Working')<submitted.text.indexOf('[!t3-steering] You'));
    for(const phase of ['sending','running','reconnecting','error','interrupted','cancelled','complete'] as const){
      for(const format of ['formatted','raw-markdown'] as const){
        const text=renderInlineTurn(state,'turn','thread',phase,'collapse','environment',undefined,input,undefined,timing,format);
        const folds=foldsOf(text);assert.equal(folds.length,1);
        assert.match(text,/^> \[!t3-progress\][+-]/);
        assert.match(folds[0],/> > \[!t3-steering\] You/);
        assert.equal(text.split('[!t3-steering] You').length-1,1);
        if(phase==='complete'){
          assert.doesNotMatch(folds[0],/Final visible answer/);
          assert.equal(text.split('Final visible answer.').length-1,1);
        }
      }
    }
  }
});

test('initial input precedes later steering in one fold, including before final prose arrives',()=>{
  const input={messageId:'question',text:'continue'};
  const progress={...state.messages[0],text:'Progress after continuation.',streaming:true};
  const steer={messageId:'steer',text:'Keep it brief.',confirmed:true,before:[progress]};
  const conversation={messages:[progress],steering:[steer]};
  const live={...state,messages:[progress],latestTurn:{turnId:'turn',state:'running'}};
  for(const phase of ['running','complete'] as const){
    const text=renderInlineTurn(live,'turn','thread',phase,'collapse',undefined,conversation,input);
    const folds=foldsOf(text);assert.equal(folds.length,1);
    assert.match(folds[0],/continue[\s\S]*Progress after continuation\.[\s\S]*Keep it brief\./);
    assert.equal(folds[0].split('[!t3-steering] You').length-1,2);
    assert.match(text,/^> \[!t3-progress\]\+ .*Working/);
  }
});

test('Keep and Remove put the initial quote below the active header and retain it at completion',()=>{
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',input={messageId:'question',text:'continue'};
  for(const mode of ['keep','remove'] as const){
    const submitted=initialRegion(id,input,state.title,mode);
    assert.ok(submitted.text.indexOf('Bounded history · Working')<submitted.text.indexOf('[!t3-steering] You'));
    for(const phase of ['sending','running','reconnecting','error','interrupted','cancelled'] as const){
      const text=renderInlineTurn(state,'turn','thread',phase,mode,undefined,undefined,input);
      assert.match(text,/^\*\*Bounded history · /);
      assert.match(text,/\n\n> \[!t3-steering\] You\n> continue/);
    }
    const complete=renderInlineTurn(state,'turn','thread','complete',mode,undefined,undefined,input);
    assert.match(complete,/^> \[!t3-steering\] You\n> continue/);assert.match(complete,/Final visible answer/);
  }
});

for(const inputKind of ['question answer','steering','repeated mixed inputs'] as const)test(`${inputKind} within a run keeps one status while progress and inputs retain chronological boundaries`,()=>{
  const progress={id:'progress',role:'assistant',turnId:'turn',text:'Before input.',streaming:false,createdAt:'2026-10-02T10:00:01Z'};
  const after={...progress,id:'after',text:'After first input.',createdAt:'2026-10-02T10:00:03Z'};
  let live:InlineThreadState={title:state.title,messages:[progress],activities:[],latestTurn:{turnId:'turn',state:'running',requestedAt:timing.startedAt},session:{status:'running',activeTurnId:'turn'}};
  const steering:InlineSteering[]=[];
  const addQuestion=(id:string,text:string,at:string)=>{
    live.messages.push({id:`async-answer:${id}`,role:'user',turnId:null,text,streaming:false,createdAt:at});
    live.activities.push({id,kind:'user-input.requested',turnId:'turn',summary:'Question',payload:{requestId:id,responseMode:'message',questions:[{id:'choice',header:'Choice',question:'Choose?',options:[{label:'One',description:'First'}]}]}},
      {id:`resolved:${id}`,kind:'user-input.resolved',turnId:'turn',summary:'Answered',createdAt:at,payload:{requestId:id,answers:{choice:[text]}}});
  };
  if(inputKind==='steering')steering.push({messageId:'steer',text:'Use the other route',before:[progress],confirmed:true});
  else addQuestion('question','First answer','2026-10-02T10:00:02Z');
  // Accepted input without new prose must not manufacture another status.
  const renderLive=()=>{
    const prose=live.messages.filter(message=>message.role==='assistant');
    const follows=followInlineQuestions(live,['turn'],[],prose);
    const inputs=questionConversationInputs(live,steering,follows.follows,prose);
    return renderInlineTurn(live,'turn','thread','running','collapse','environment',{messages:prose,steering:inputs,preserveHistory:follows.continued},undefined,undefined,{startedAt:timing.startedAt});
  };
  const waiting=renderLive();assertOneRun(waiting);
  live.messages.push(after);
  const first=renderLive();assertOneRun(first);
  assert.equal(foldsOf(first).length,1);
  assert.deepEqual(foldKeys(first),foldKeys(waiting),'steering and subsequent streaming retain the single fold choice');
  if(inputKind==='repeated mixed inputs'){
    steering.push({messageId:'steer',text:'Use the other route',before:[progress,after],confirmed:true});
    addQuestion('second','Second answer','2026-10-02T10:00:04Z');
    live.messages.push({...after,id:'last',text:'After repeated inputs.',createdAt:'2026-10-02T10:00:05Z'});
  }
  const text=renderLive();assertOneRun(text);
  const visibleInputs=inputKind==='steering'?['Use the other route']:inputKind==='question answer'?['First answer']:['First answer','Use the other route','Second answer'];
  assert.equal(foldsOf(text).length,1);
  for(const input of visibleInputs)assert.ok(foldsOf(text)[0].includes(input),'input shares the history fold');
  const ordered=['Before input.',visibleInputs[0],'After first input.',...visibleInputs.slice(1),...(inputKind==='repeated mixed inputs'?['After repeated inputs.']:[])];
  for(let index=1;index<ordered.length;index++)assert.ok(text.indexOf(ordered[index-1])<text.indexOf(ordered[index]),'transcript retains chronological order');
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',document=`<!-- t3-inline:start:${id} -->\n${text}<!-- t3-inline:end:${id} -->`;
  assert.deepEqual(activeInlineIds(document),[id]);
  assert.deepEqual(failedInlineIds(document.replace(' · Working for**',' · Error**')),[id]);
  assert.doesNotMatch(stoppedResponseBody(document),/ · Working|class="send-to-t3-inline-spinner"/);
});

test('independent response bindings and a new run in the same thread each own their status and fold choices',()=>{
  const live={...state,messages:state.messages.slice(0,1),latestTurn:{turnId:'turn',state:'running'},session:{status:'running',activeTurnId:'turn'}};
  const first=renderInlineTurn(live,'turn','thread','running','collapse',undefined,undefined,undefined,undefined,{startedAt:timing.startedAt});
  const next={...live,messages:[{...live.messages[0],turnId:'next'}],latestTurn:{turnId:'next',state:'running'},session:{status:'running',activeTurnId:'next'}};
  const second=renderInlineTurn(next,'next','thread','running','collapse',undefined,undefined,undefined,undefined,{startedAt:'2026-10-02T10:04:00Z'});
  assertOneRun(first);assertOneRun(second);assert.notDeepEqual(foldKeys(first),foldKeys(second));
  const a='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',b='bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  const document=`<!-- t3-inline:start:${a} -->\n${first}<!-- t3-inline:end:${a} -->\n\n<!-- t3-inline:start:${b} -->\n${second}<!-- t3-inline:end:${b} -->`;
  assert.deepEqual(activeInlineIds(document),[a,b]);
});

test('empty late-answer follow-up keeps earlier answers and input under the top working header',()=>{
  const running={...state,messages:state.messages.slice(0,2),latestTurn:{turnId:'next',state:'running'},turns:{turn:{turnId:'turn',state:'completed',assistantMessageId:'final'}},session:{status:'running',activeTurnId:'next'}};
  const text=render(running,'running',{messages:running.messages,steering:[{messageId:'reply',text:'Follow up now.',confirmed:true,before:running.messages}],preserveHistory:true});
  assert.equal(foldsOf(text).length,1);
  assert.match(foldsOf(text)[0],/^> \[!t3-progress\]\+ \*\*Bounded history · Working[\s\S]*Final visible answer\.[\s\S]*> > Follow up now\./);
  assertOneRun(text);
});

test('a growing final-message prefix stays before steering; only its completed suffix leaves the fold',()=>{
  const prefix={id:'final',role:'assistant',turnId:'turn',text:'Before steering.\n\n',streaming:true};
  const final={...prefix,text:'Before steering.\n\nAfter steering final.',streaming:false};
  const complete={...state,messages:[final]};
  const text=render(complete,'complete',{messages:[final],steering:[{messageId:'input',text:'Change direction.',before:[prefix],confirmed:true}]});
  assert.equal(foldsOf(text).length,1);
  assert.match(foldsOf(text)[0],/Before steering\.[\s\S]*Change direction\./);
  assert.doesNotMatch(foldsOf(text)[0],/After steering final/);
  assert.match(text,/\n\nAfter steering final\.\n$/);
});

test('sender labels, user Markdown and open input fences stay bounded within one native fold',()=>{
  const before=state.messages.slice(0,1);
  const inputs=[
    {messageId:'agent',text:'Agent input.\n\n```md\nUnfinished example',label:'Agent · Source thread',before,confirmed:true},
    {messageId:'unknown',text:'Native input.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',label:'User',before,confirmed:true},
  ];
  const text=render(state,'complete',{messages:state.messages,steering:inputs});
  const fold=foldsOf(text)[0];assert.equal(foldsOf(text).length,1);
  assert.match(fold,/> > \[!t3-steering\] Agent · Source thread/);
  assert.match(fold,/Unfinished example\n> > ```[\s\S]*> > \[!t3-steering\] User/);
  assert.doesNotMatch(fold,/Final visible answer/);
});

test('Collapse status remains discoverable for steering and exact error recovery; Stop freezes it',()=>{
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const initial=initialRegion(id,undefined,'Name','collapse',{startedAt:timing.startedAt});
  assert.deepEqual(activeInlineIds(initial.text),[id]);
  const failed=initial.text.replace(' · Working for**',' · Error**');assert.deepEqual(failedInlineIds(failed),[id]);
  const stopped=stoppedResponseBody(initial.text);
  assert.match(stopped,/Name · Interrupted/);assert.match(stopped,/data-t3-end=/);assert.doesNotMatch(stopped,/spinner|Working/);
});

test('active clock ticks do not change rendered note bytes',()=>{
  const live={...state,latestTurn:{turnId:'turn',state:'running'},session:{status:'running',activeTurnId:'turn'}};
  const original=Date.now;try{
    Date.now=()=>Date.parse(timing.startedAt)+1000;
    const first=renderInlineTurn(live,'turn','thread','running','collapse',undefined,undefined,undefined,undefined,{startedAt:timing.startedAt});
    Date.now=()=>Date.parse(timing.startedAt)+90000;
    assert.equal(renderInlineTurn(live,'turn','thread','running','collapse',undefined,undefined,undefined,undefined,{startedAt:timing.startedAt}),first);
  }finally{Date.now=original;}
});

test('questions and pending actions remain outside progress folds',()=>{
  const live:InlineThreadState={...state,latestTurn:{turnId:'turn',state:'running'},session:{status:'running',activeTurnId:'turn'},activities:[
    {id:'approval',kind:'approval.requested',turnId:'turn',summary:'Approve the next action',payload:{requestId:'approval'}},
    {id:'question',kind:'user-input.requested',turnId:'turn',summary:'Question',payload:{requestId:'request',questions:[{id:'choice',header:'Choice',question:'Which option?',options:[{label:'One',description:'First'}]}]}},
  ]};
  const text=render(live,'running');
  assert.match(text,/Action needed in T3: Approve the next action/);assert.doesNotMatch(text,/Which option/,'the question is only in the composer');
  for(const fold of foldsOf(text))assert.doesNotMatch(fold,/Action needed/);
});

test('native fold transitions finish, hidden clones do not cause repeated clicks, and rerenders retain user expansion',async()=>{
  const savedElement=(globalThis as any).Element,savedObserver=(globalThis as any).MutationObserver;
  let observed:(records:any[])=>void=()=>{},clicks=0;
  const owner={},changed=(fold:any)=>observed([{type:'childList',target:fold,addedNodes:[fold.content],removedNodes:[]}]);
  class NativeElement {
    constructor(readonly fold?:any){}
    closest(selector:string){return selector==='.workspace-leaf-content'?owner:selector==='.callout-title'?this:selector==='.callout[data-callout="t3-progress"]'?this.fold:null;}
  }
  class NativeFold extends NativeElement {
    collapsed=true;key='stable-response:0';heading:any;content:any;isConnected=true;
    classList={contains:(name:string)=>name==='callout'||name==='is-collapsed'&&this.collapsed};
    getAttribute(name:string){return name==='data-callout'?'t3-progress':null;}
    hasAttribute(){return false;}
    constructor(readonly hidden=false){super();this.content={nodeType:1};this.heading=new NativeElement(this);this.heading.setAttribute=()=>{};this.heading.click=()=>{
      clicks++;
      // Hidden source clones may have no native handler. A visible callout
      // changes class immediately and finishes its transition on a timer.
      if(!this.hidden){root.fire('click',{target:this.heading});this.collapsed=!this.collapsed;}
      changed(this);
    };}
    querySelector(selector:string){return selector==='.send-to-t3-fold-key'?{dataset:{t3Fold:this.key}}:this.heading;}
  }
  const listeners=new Map<string,(event:any)=>void>();
  const root:any={body:{},documentElement:owner,folds:[] as NativeFold[],querySelectorAll:(selector:string)=>selector.startsWith('.callout')?root.folds:[],addEventListener:(kind:string,callback:any)=>listeners.set(kind,callback),removeEventListener:(kind:string)=>listeners.delete(kind),fire:(kind:string,event:any)=>listeners.get(kind)?.(event)};
  (globalThis as any).Element=NativeElement;(globalThis as any).MutationObserver=class {constructor(callback:any){observed=callback;}observe(){}disconnect(){}};
  const visible=new NativeFold(),hidden=new NativeFold(true);root.folds=[visible,hidden];
  let dispose:()=>void=()=>{};
  try{
    dispose=installResponsePresentation(root);
    visible.heading.click();await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(visible.collapsed,false);assert.equal(clicks,1,'a native click is not replayed against retained titles or hidden clones');
    // A nested Plan/Thought title also has the progress fold as an ancestor.
    // Its native click must not record or change the outer fold's choice.
    const nestedTitle=new NativeElement(visible);
    root.fire('click',{target:nestedTitle,preventDefault:()=>assert.fail('nested click intercepted'),stopImmediatePropagation:()=>assert.fail('nested click intercepted')});
    const fresh=new NativeFold();root.folds=[fresh];changed(fresh);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(fresh.collapsed,false,'replacement retains the explicit expansion');assert.equal(clicks,2,'restoration runs once despite transition mutations');
    fresh.key='stable-response:0:complete';changed(fresh);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(fresh.collapsed,true,'completion closes a retained native callout');
    fresh.heading.click();await new Promise(resolve=>setTimeout(resolve,20));
    const completed=new NativeFold();completed.key=fresh.key;root.folds=[completed];changed(completed);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(completed.collapsed,false,'manual reopening after completion survives rerenders');
  }finally{dispose();(globalThis as any).Element=savedElement;(globalThis as any).MutationObserver=savedObserver;}
});

test('native edit actions follow the header through expansion, wrapping and removal',async()=>{
  const savedObserver=globalThis.MutationObserver,savedResize=globalThis.ResizeObserver;
  let reflow:()=>void=()=>{},mutation:(records:any[])=>void=()=>{},disconnected=false;
  const observed=new Set<Element>(),values=new Map<string,string>(),classes=new Set<string>();
  let containerTop=100,containerHeight=32,headerHeight=20;
  const block:any={clientTop:1,getBoundingClientRect:()=>({top:containerTop,height:containerHeight}),querySelector:(selector:string)=>selector==='.callout'?fold:selector===':scope > .embed-actions'?actions:null};
  const actions:any={offsetParent:block,querySelector:()=>({}),style:{getPropertyValue:(key:string)=>values.get(key)??'',setProperty:(key:string,value:string)=>values.set(key,value),removeProperty:(key:string)=>values.delete(key)},classList:{contains:(key:string)=>classes.has(key),add:(key:string)=>classes.add(key),remove:(key:string)=>classes.delete(key)}};
  const heading:any={setAttribute:()=>{},querySelector:()=>null,getBoundingClientRect:()=>({top:containerTop+7,height:headerHeight})};
  const fold:any={closest:(selector:string)=>selector==='.cm-embed-block'?block:null,querySelector:(selector:string)=>selector.includes('callout-title')?heading:null,classList:{contains:()=>false}};
  const root:any={body:{},documentElement:{},folds:[fold],querySelectorAll:(selector:string)=>selector.startsWith('.callout')?root.folds:[],addEventListener:()=>{},removeEventListener:()=>{}};
  (globalThis as any).MutationObserver=class {constructor(callback:any){mutation=callback;}observe(){}disconnect(){}};
  (globalThis as any).ResizeObserver=class {constructor(callback:any){reflow=callback;}observe(element:Element){observed.add(element);}unobserve(element:Element){observed.delete(element);}disconnect(){disconnected=true;}};
  let dispose=()=>{};
  try{
    dispose=installResponsePresentation(root);
    assert.equal(values.get('--send-to-t3-header-center'),'16px');
    assert.ok(classes.has('send-to-t3-progress-actions'));assert.ok(observed.has(heading));
    // Expansion and scrolling move the container but do not center the icon
    // in the entire history. Wrapping instead changes the header midpoint.
    containerTop=250;containerHeight=240;reflow();await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(values.get('--send-to-t3-header-center'),'16px');
    headerHeight=44;reflow();await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(values.get('--send-to-t3-header-center'),'28px');
    root.folds=[];mutation([{addedNodes:[],removedNodes:[{nodeType:1}]}]);await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(observed.size,0);assert.equal(classes.size,0);assert.equal(values.size,0);
  }finally{dispose();globalThis.MutationObserver=savedObserver;globalThis.ResizeObserver=savedResize;}
  assert.equal(disconnected,true);
});

test('progress opens at submission and stays open until the final message finishes, including failures',()=>{
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  assert.match(initialRegion(id,undefined,'Name','collapse').text,/> \[!t3-progress\]\+ \*\*Name · Working/);
  const streaming={...state,messages:state.messages.map(message=>message.id==='final'?{...message,streaming:true}:message)};
  const before=render(streaming,'complete');
  assert.match(before,/^> \[!t3-progress\]\+ .*Working/);
  assert.ok(foldsOf(before)[0].includes('Final visible answer.'));
  const after=render();
  assert.match(after,/^> \[!t3-progress\]- .*Worked for/);
  assert.notDeepEqual(foldKeys(before),foldKeys(after),'completion resets live fold choices');
  for(const phase of ['error','interrupted','cancelled','reconnecting'] as const){
    const text=renderInlineTurn(state,'turn','thread',phase,'collapse');
    assert.match(text,/^> \[!t3-progress\]\+/);
  }
});

test('timestamped steering keeps one history fold and total duration with the final outside',()=>{
 const messages=[{id:'p',role:'assistant' as const,turnId:'turn',text:'Before steering',createdAt:'2026-10-02T10:00:05Z',streaming:false},{id:'f',role:'assistant' as const,turnId:'turn',text:'Final outside',createdAt:'2026-10-02T10:00:30Z',streaming:false}];
 const conversation={messages,steering:[{messageId:'s',text:'Steer',confirmed:true,createdAt:'2026-10-02T10:00:12Z',before:[messages[0]]}]};
 const output=renderInlineTurn({...state,messages,latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'f',completedAt:'2026-10-02T10:00:30Z'}},'turn','thread','complete','collapse','environment',conversation,undefined,undefined,{startedAt:timing.startedAt,finishedAt:'2026-10-02T10:00:30Z'});
 const failed=renderInlineTurn({...state,messages},'turn','thread','error','collapse','environment',conversation,undefined,undefined,{startedAt:timing.startedAt,finishedAt:'2026-10-02T10:00:30Z'});assert.match(failed,/· Error/);assert.doesNotMatch(failed,/Working for|inline-spinner/);
 const folds=foldsOf(output);assert.equal(folds.length,1);assert.match(folds[0],/Worked for/);assert.match(folds[0],/>30s<\/span>/);assert.match(folds[0],/Before steering[\s\S]*Steer/);assert.doesNotMatch(folds[0],/Final outside/);assert.equal(output.split('Final outside').length-1,1);
 assert.equal(output.match(/Worked for/g)?.length,1);assert.equal(output.match(/class="send-to-t3-run-timer"/g)?.length,1);assert.doesNotMatch(output,/inline-spinner/);
});

test('steering retains the activity action in the shared history and advances it to new work',()=>{
 const progress={id:'p',role:'assistant' as const,turnId:'turn',text:'Before steering',createdAt:'2026-10-02T10:00:05Z',streaming:false};
 const live:InlineThreadState={messages:[progress],activities:[{id:'tool',kind:'tool.completed',turnId:'turn',summary:'Tool',createdAt:'2026-10-02T10:00:06Z',payload:{toolCallId:'tool',status:'completed',data:{toolName:'exec_command',command:'pwd'}}}],latestTurn:{turnId:'turn',state:'running'}};
 const conversation={messages:live.messages,steering:[{messageId:'s',text:'Steer',confirmed:true,createdAt:'2026-10-02T10:00:12Z',before:[progress]}]};
 const renderLive=(steering=conversation.steering)=>renderInlineTurn(live,'turn','thread','running','collapse','environment',{messages:live.messages,steering},undefined,undefined,{startedAt:timing.startedAt});
 assert.match(renderLive([]),/data-t3-open-tool-group/);
 const waiting=renderLive(),presented=presentToolGroups(waiting).display;
 assert.equal(foldsOf(waiting).length,1);
 assert.doesNotMatch(presented,/send-to-t3-response-history/,'the active shared fold is not unloaded completed history');
 assert.match(presented,/<button class="send-to-t3-response-activity" type="button"/);
 assert.match(presented,/data-t3-open-tool-group/);
 live.messages.push({...progress,id:'continued',text:'Continuing',createdAt:'2026-10-02T10:00:13Z'});
 live.activities.push({...live.activities[0],id:'new-tool',createdAt:'2026-10-02T10:00:14Z',payload:{toolCallId:'new-tool',status:'inProgress',data:{toolName:'exec_command',command:'ls'}}});
 const resumed=presentToolGroups(renderLive()).display;
 assert.match(resumed,/data-t3-open-tool-group/);
 assert.match(resumed,/data-t3-tool-group="[^"]*new-tool/);
});

test('presentation processes mounted folds without rescanning the document and shows the final time of ended timers in place',async()=>{
  const fold=(id:string,timer='')=>`<div class="cm-embed-block"><div class="callout is-collapsed" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="${id}:complete"></span>Done ${timer}</div><div class="callout-content"><details class="send-to-t3-tool" data-t3-tool-key="${id}"><summary>Legacy</summary></details></div></div></div>`;
  const {document}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${fold('first')}</div></div></body></html>`);
  const root=document as unknown as Document&{win:any};root.win={createDiv:()=>root.createElement('div')};
  const savedObserver=globalThis.MutationObserver;let deliver:(records:any[])=>void=()=>{};
  (globalThis as any).MutationObserver=class {constructor(callback:any){deliver=callback;}observe(){}disconnect(){}};
  let scans=0;const scan=root.querySelectorAll.bind(root);root.querySelectorAll=((selector:string)=>{scans++;return scan(selector);}) as any;
  let dispose=()=>{};
  try{
    dispose=installResponsePresentation(root);
    const initial=scans,content=root.querySelector('.cm-content')!;
    assert.equal(root.querySelector('details.send-to-t3-tool'),null,'the initial pass covers the document');
    const holder=root.createElement('div');holder.innerHTML=fold('second',`<span class="send-to-t3-run-timer" data-t3-start="${Date.now()-5000}">0s</span>`);
    const block=holder.firstElementChild!;content.append(block);
    deliver([{type:'childList',target:content,addedNodes:[block],removedNodes:[]}]);await Promise.resolve();await Promise.resolve();
    assert.equal(scans,initial,'a mounted fold is processed without a document scan');
    const heading=block.querySelector('.callout-title')!;
    assert.equal(heading.getAttribute('role'),'heading');assert.equal(heading.getAttribute('aria-expanded'),'false');
    assert.equal(block.querySelector('details'),null,'legacy controls in the mounted fold are replaced');
    const timer=block.querySelector<HTMLElement>('.send-to-t3-run-timer')!;assert.match(timer.textContent!,/^[45]s$/);
    // Native reconciliation can end a retained timer in place.
    timer.setAttribute('data-t3-end',String(Number(timer.dataset.t3Start)+2000));timer.textContent='stale';
    await new Promise(resolve=>setTimeout(resolve,1100));
    assert.equal(timer.textContent,'2s','an ended timer shows its final time');
  }finally{dispose();globalThis.MutationObserver=savedObserver;}
});

test('progress fold stylesheet aligns flush with sidebar chat typography and drops retired format toggle rules',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/!important/);
  assert.doesNotMatch(css,/:has\(/);
  assert.doesNotMatch(css,/\.t3-send-format/);
  assert.doesNotMatch(css,/\.callout\[data-callout="t3-progress"\]\s*>\s*\.callout-content::before/);
  const contentRule=/\.callout\[data-callout="t3-progress"\]\s*>\s*\.callout-content\s*\{([^}]*)\}/.exec(css)?.[1]??'';
  assert.match(contentRule,/padding:\s*var\(--size-4-2\)\s+0\s+0/);
  assert.match(contentRule,/border-inline-start:\s*0/);
  assert.match(contentRule,/font-size:\s*var\(--font-ui-small\)/);
  assert.match(contentRule,/line-height:\s*1\.55/);
  const listRule=/\.callout\[data-callout="t3-progress"\]\s*>\s*\.callout-content\s*>\s*ul,\s*\.callout\[data-callout="t3-progress"\]\s*>\s*\.callout-content\s*>\s*ol\s*\{([^}]*)\}/.exec(css)?.[1]??'';
  assert.match(listRule,/margin-block:\s*var\(--size-4-2\)/);
  assert.doesNotMatch(listRule,/padding-inline-start|margin:/);
  const itemRule=/\.callout\[data-callout="t3-progress"\]\s*>\s*\.callout-content\s+li\s*\{([^}]*)\}/.exec(css)?.[1]??'';
  assert.match(itemRule,/margin-block:\s*var\(--size-2-1\)/);
  assert.doesNotMatch(itemRule,/margin:|margin-inline|margin-left/);
});

test('scrolling between two completed replies never swaps Reply X history into Reply Y',async()=>{
  const reply=(foldId:string,ref:string,body:string,open=false)=>
    `<div class="cm-embed-block"><div class="callout${open?'':' is-collapsed'}" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="${foldId}:complete"></span>Done</div><div class="callout-content"><details class="send-to-t3-response-history" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="${ref}"${open?' open':''}><summary>History</summary><div class="send-to-t3-tool-group-content">${body}</div></details></div></div></div>`;
  const {document,window}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${reply('reply-x','ref-x','<p>Reply X history</p>',true)}</div></div></body></html>`);
  const root=document as unknown as Document&{win:any};root.win={createDiv:()=>root.createElement('div')};
  const savedObserver=globalThis.MutationObserver;let deliver:(records:any[])=>void=()=>{};
  (globalThis as any).MutationObserver=class {constructor(callback:any){deliver=callback;}observe(){}disconnect(){}};
  const dispose=installResponsePresentation(root);
  try{
    const content=root.querySelector('.cm-content')!;
    const blockX=content.firstElementChild!,detailsX=blockX.querySelector('details')!;
    detailsX.dispatchEvent(new window.Event('toggle',{bubbles:true}));

    // Scroll away from Reply X so CodeMirror detaches its embed block.
    blockX.remove();
    deliver([{type:'childList',target:content,addedNodes:[],removedNodes:[blockX]}]);
    await Promise.resolve();await Promise.resolve();

    // Scroll to Reply Y, which also uses data-t3-tool-group="history".
    const holder=root.createElement('div');holder.innerHTML=reply('reply-y','ref-y','<p>Loading history…</p>',false);
    const blockY=holder.firstElementChild!,detailsY=blockY.querySelector('details')!;
    content.append(blockY);
    deliver([{type:'childList',target:content,addedNodes:[blockY],removedNodes:[]}]);
    await Promise.resolve();await Promise.resolve();

    const mountedY=blockY.querySelector('details')!;
    assert.ok(mountedY===detailsY,'Reply Y keeps its own history element');
    assert.ok(mountedY!==detailsX,'Reply X history element must not be swapped into Reply Y');
    assert.equal(mountedY.getAttribute('data-t3-tool-ref'),'ref-y');
    assert.equal(mountedY.hasAttribute('open'),false,'Reply X open state must not force Reply Y history open');
    assert.doesNotMatch(mountedY.textContent!,/Reply X history/);
  }finally{dispose();globalThis.MutationObserver=savedObserver;}
});

test('active callout replacement preserves rendered t3-image and internal-embed images in place',async()=>{
  const activeCallout=(body:string)=>`<div class="cm-embed-block"><div class="callout" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="run:0:active"></span>Working</div><div class="callout-content">${body}</div></div></div>`;
  const {document}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${activeCallout('<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="hash-a" data-t3-image-state="ready"><button class="send-to-t3-image-open" aria-label="Open shot.png"><img src="blob:shot-a" alt="shot.png"></button></div><p><span class="internal-embed image-embed is-loaded" src="captures/a.png" alt="a.png"><img src="app://local/a.png" alt="a.png"></span></p>')}</div></div></body></html>`);
  const root=document as unknown as Document&{win:any};root.win={createDiv:()=>root.createElement('div')};
  const savedObserver=globalThis.MutationObserver;let deliver:(records:any[])=>void=()=>{};
  (globalThis as any).MutationObserver=class {constructor(callback:any){deliver=callback;}observe(){}disconnect(){}};
  let dispose=()=>{};
  try{
    dispose=installResponsePresentation(root);
    const content=root.querySelector('.cm-content')!;
    const firstBlock=content.firstElementChild!;
    const t3Image=firstBlock.querySelector('[data-t3-image-key="hash-a"] img')!;
    const embedImage=firstBlock.querySelector('.internal-embed img')!;

    // Simulate Live Preview tearing down the old callout widget and mounting a fresh one on tool call update.
    firstBlock.remove();
    const holder=root.createElement('div');
    holder.innerHTML=activeCallout('<div class="block-language-t3-image send-to-t3-image-result" data-t3-image-key="hash-a" data-t3-image-state="loading"><p>Loading image…</p></div><p><span class="internal-embed" src="captures/a.png" alt="a.png"></span></p><p>Next tool call</p>');
    const nextBlock=holder.firstElementChild!;
    content.append(nextBlock);
    deliver([{type:'childList',target:content,addedNodes:[nextBlock],removedNodes:[firstBlock]}]);
    await Promise.resolve();await Promise.resolve();

    assert.equal(content.querySelector('[data-t3-image-key="hash-a"] img'),t3Image,'t3-image <img> survives active callout replacement');
    assert.equal(content.querySelector('.internal-embed img'),embedImage,'loaded .internal-embed <img> survives active callout replacement');
    assert.equal(content.textContent!.includes('Loading image…'),false);
    assert.equal(content.textContent!.includes('Next tool call'),true);
  }finally{dispose();globalThis.MutationObserver=savedObserver;}
});

test('the Answer button in an active header gets its click and leaves the fold as it is',()=>{
  const {document}=parseHTML('<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content"><div class="cm-embed-block"><div class="callout" data-callout="t3-progress"><div class="callout-title">Waiting for answer <span class="send-to-t3-answer"><button>Answer</button></span><span class="send-to-t3-fold-key" data-t3-fold="run:0:active"></span></div><div class="callout-content"></div></div></div></div></div></body></html>');
  const root=document as unknown as Document&{win:any};root.win={createDiv:()=>root.createElement('div')};
  const savedObserver=globalThis.MutationObserver,savedElement=globalThis.Element;
  (globalThis as any).MutationObserver=class {observe(){}disconnect(){}};(globalThis as any).Element=(document.defaultView as any).Element;
  let dispose=()=>{};
  try{
    dispose=installResponsePresentation(root);
    const fold=root.querySelector('.callout')!,button=root.querySelector('button')!;let answers=0;button.addEventListener('click',()=>{answers++;});
    button.click();assert.equal(answers,1);assert.equal(fold.classList.contains('is-collapsed'),false);
    root.querySelector<HTMLElement>('.callout-title')!.click();assert.equal(fold.classList.contains('is-collapsed'),true);
  }finally{dispose();globalThis.MutationObserver=savedObserver;globalThis.Element=savedElement;}
});

test('a second question in an active header brings its own Answer button',()=>{
  const {document}=parseHTML('<!doctype html><html><body></body></html>');
  const header=(token:string)=>{const title=document.createElement('div');title.innerHTML=`Waiting for answer <span class="send-to-t3-answer" data-t3-question="${token}"><button>Answer</button></span>`;return title as unknown as HTMLElement;};
  const current=header('first'),incoming=header('second'),button=incoming.querySelector('button');
  reconcileResponseDOM(current,incoming);
  assert.equal(current.querySelectorAll('button').length,1);assert.equal(current.querySelector('button'),button);assert.equal(current.querySelector('span')!.getAttribute('data-t3-question'),'second');
});

test('history placeholders stay outside retained tool caching and tool open choices across multiple stream boxes',async()=>{
  const historyFold=(id:string,ref:string)=>`<div class="cm-embed-block" id="${id}"><div class="callout is-collapsed" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="${id}:complete"></span>Done</div><div class="callout-content"><details class="send-to-t3-response-history" data-t3-tool-group="history" data-t3-tool-summary="History" data-t3-tool-ref="${ref}"><summary>History</summary><div class="send-to-t3-tool-group-content"><p>Loading history…</p></div></details></div></div></div>`;
  const {document}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${historyFold('first','ref-first')}</div></div></body></html>`);
  const root=document as unknown as Document&{win:any};root.win={createDiv:()=>root.createElement('div')};
  const savedObserver=globalThis.MutationObserver;let deliver:(records:any[])=>void=()=>{};
  (globalThis as any).MutationObserver=class {constructor(callback:any){deliver=callback;}observe(){}disconnect(){}};
  let dispose=()=>{};
  try{
    dispose=installResponsePresentation(root);
    const content=root.querySelector('.cm-content')!;
    const firstBlock=root.getElementById('first')!,firstDetails=firstBlock.querySelector('details')!;
    firstDetails.setAttribute('open','');
    firstDetails.dispatchEvent(new (root.defaultView as any).Event('toggle',{bubbles:false}));
    // Detach the first stream box (simulating CodeMirror viewport virtualization)
    // and mount a second stream box in the same pane.
    firstBlock.remove();
    const holder=root.createElement('div');holder.innerHTML=historyFold('second','ref-second');
    const secondBlock=holder.firstElementChild!,secondDetails=secondBlock.querySelector('details')!;
    content.append(secondBlock);
    deliver([{type:'childList',target:content,addedNodes:[secondBlock],removedNodes:[firstBlock]}]);
    await Promise.resolve();await Promise.resolve();
    const currentDetails=secondBlock.querySelector('details')!;
    assert.equal(currentDetails,secondDetails,'detached history placeholder must never replace another stream box');
    assert.equal(currentDetails.getAttribute('data-t3-tool-ref'),'ref-second');
    assert.equal(currentDetails.hasAttribute('open'),false,'collapsed stream box history must not inherit open state from another box');
  }finally{dispose();globalThis.MutationObserver=savedObserver;}
});
