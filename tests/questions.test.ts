import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pendingQuestions,questionAnswers,questionTargets,questionToken,parseQuestionToken,removeQuestions,questionSections,type QuestionTarget} from '../src/interaction/questions';
import {questionBlock} from './question-block';
import {QuestionController,type QuestionRecord} from '../src/interaction/question-controller';
import {activeInlineIds,applyThreadItem,renderInlineTurn,initialRegion,finalizeRegion} from '../src/conversations/inline-thread';
import {markdownCodeCacheStatus} from '../src/responses/reply-html';
const target:QuestionTarget={environmentId:'original-machine',threadId:'original-thread',requestId:'native:123'};
const questions=[{id:' exact id ',header:'Choice',question:'Which option?',multiSelect:false,options:[{label:' Label ',description:'Description',value:' exact value '},{label:'Second',description:''}]}];
const opened=(requestId=target.requestId,responseMode?:'message')=>({id:'opened-'+requestId,kind:'user-input.requested',summary:'Input needed',turnId:'turn',createdAt:'2026-09-30T00:00:00Z',payload:{requestId,questions,...(responseMode?{responseMode}:{})}});
const resolved=(requestId=target.requestId)=>({id:'resolved-'+requestId,kind:'user-input.resolved',summary:'Answered',turnId:'turn',payload:{requestId,answers:{' exact id ':'answer'}}});

test('terminal request IDs cannot reappear after out-of-order events or reconnects',()=>{
  for(const activities of [[opened(),resolved()],[resolved(),opened()]])assert.deepEqual(pendingQuestions(activities),[]);
  const activities=[opened(),resolved('different')];assert.equal(pendingQuestions(activities).length,1);
  const state=applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot:{thread:{messages:[],activities:[...activities,resolved()]}}}).state;
  assert.deepEqual(pendingQuestions(state.activities),[]);
  const savedQuestions=state.activities[0].payload?.questions;assert.ok(Array.isArray(savedQuestions));assert.equal((savedQuestions[0] as {id:string}).id,' exact id ');
});

test('single, multiple, and text answers preserve provider keys and values and require every answer',()=>{
  const request=pendingQuestions([opened()])[0];assert.throws(()=>questionAnswers(request,{}),/Answer/);
  assert.deepEqual(questionAnswers(request,{' exact id ':{selected:[' exact value ']}}),{' exact id ':' exact value '});
  const multi={...request,questions:[{...questions[0],multiSelect:true},{id:'text',header:'Text',question:'Details?',multiSelect:false,options:[]}]};
  assert.deepEqual(questionAnswers(multi,{' exact id ':{selected:[' exact value ','Second','Second']},text:{text:'  Details  '}}),{' exact id ':[' exact value ','Second'],text:'Details'});
  assert.throws(()=>questionAnswers(multi,{' exact id ':{selected:['invalid']}}),/Answer/);
  assert.throws(()=>questionAnswers({...request,questions:[{...questions[0],allowCustomAnswer:false}]},{' exact id ':{text:'custom'}}),/Answer/);
  const prototypeRequest={...request,questions:[{...questions[0],id:'__proto__'}]};const answers=questionAnswers(prototypeRequest,Object.fromEntries([['__proto__',{text:'safe'}]]));assert.equal(Object.hasOwn(answers,'__proto__'),true);
});

test('synced targets round trip punctuation, and a finished reply names its open question without the question text',()=>{
  const unusual={...target,requestId:'id with () ! * emoji 🦉'};assert.deepEqual(parseQuestionToken(questionToken(unusual)),unusual);
  assert.equal(parseQuestionToken('%bad'),undefined);assert.equal(parseQuestionToken(encodeURIComponent('{}')),undefined);
  const request=pendingQuestions([opened(unusual.requestId,'message')])[0],section=questionBlock(request,unusual);
  assert.deepEqual(questionTargets(section),[unusual]);assert.match(section,/Description/);
  const state={messages:[{id:'final',role:'assistant',turnId:'turn',text:'Done.',streaming:false}],activities:[opened(target.requestId,'message')],latestTurn:{turnId:'turn',state:'completed'}};
  const final=renderInlineTurn(state,'turn',target.threadId,'complete','remove',target.environmentId);
  assert.match(final,/^Done\./);assert.deepEqual(questionTargets(final),[target]);assert.doesNotMatch(final,/Description|<!-- t3-question/);
  const id='0bf96232-2e70-434a-ae55-5a987387b4b7',initial=initialRegion(id),change=finalizeRegion(initial.text,id,initial.bodyHash,final)!;
  const document=initial.text.slice(0,change.from)+change.text+initial.text.slice(change.to);
  assert.doesNotMatch(document,/t3-inline:/);assert.equal(removeQuestions('Before\n'+section+'\nAfter',()=>true),'Before\n\nAfter');
  assert.equal(removeQuestions(`<!-- t3-inline:start:${id} -->\n${section}\n<!-- t3-inline:end:${id} -->`,()=>true),`<!-- t3-inline:start:${id} -->\n${section}\n<!-- t3-inline:end:${id} -->`);
});

test('a reply shows that its run waits for an answer, without the question',()=>{
  const state=(responseMode?:'message')=>({messages:[{id:'text',role:'assistant',turnId:'turn',text:'Progress.',streaming:false}],activities:[opened(target.requestId,responseMode)],latestTurn:{turnId:'turn',state:'running'},session:{status:'running',activeTurnId:'turn'}});
  const render=(value:any)=>renderInlineTurn(value,'turn',target.threadId,'running','collapse',target.environmentId,undefined,undefined,'Title',{startedAt:'2026-10-01T00:00:00Z'});
  const blocked=render(state()),header=blocked.split('\n')[0];
  assert.match(header,/^> \[!t3-progress\]\+ \*\*Title · Waiting for answer\*\*.*class="send-to-t3-answer"/);assert.deepEqual(questionTargets(blocked),[target]);assert.doesNotMatch(blocked,/inline-spinner|Description|<!-- t3-question/);
  assert.match(render(state('message')).split('\n')[0],/Title · Working for\*\*.*inline-spinner.*class="send-to-t3-answer"/,'the run continues during this question');
  const id='0bf96232-2e70-434a-ae55-5a987387b4b7',note=(body:string)=>`<!-- t3-inline:start:${id} -->\n${body}\n<!-- t3-inline:end:${id} -->`;
  assert.deepEqual(activeInlineIds(note(blocked)),[id]);assert.deepEqual(activeInlineIds(note(blocked.replace(/(data-t3-start="\d+")/,'$1 data-t3-end="1"'))),[],'the run has ended');
});

function harness(){
  let saved:QuestionRecord[]=[],activities:any[]=[opened()],offline=false,throwDispatch=false,resolveDispatch=false,failSave=false,failReads=false,reads=0,id=0;
  const dispatches:any[]=[],accesses:string[]=[],order:string[]=[];
  const store={load:()=>structuredClone(saved),save:(records:QuestionRecord[])=>{if(failSave)throw Error('Storage unavailable');saved=structuredClone(records);order.push('save');}};
  const access=async(environmentId:string)=>{accesses.push(environmentId);return {origin:'https://t3.example',api:async(path:string,payload?:any)=>{
    if(offline)throw Error('Disconnected');
    if(payload){dispatches.push(structuredClone(payload));assert.equal(saved[0].command?.commandId,payload.commandId);if(resolveDispatch)activities.push(resolved());if(throwDispatch)throw Error('Lost acknowledgement');return {};}
    reads++;if(failReads)throw Error('History read must not block submission');
    assert.equal(path,'/api/orchestration/threads/original-thread?controlOnly=true');return {thread:{id:target.threadId,activities}};
  }};};
  const create=()=>new QuestionController(access,store,()=>`command-${++id}`,()=> '2026-09-30T01:00:00Z');
  return {create,dispatches,accesses,order,activities,get saved(){return saved;},get reads(){return reads;},offline:(v:boolean)=>{offline=v;},throwDispatch:(v:boolean)=>{throwDispatch=v;},resolveDispatch:(v:boolean)=>{resolveDispatch=v;},failSave:(v:boolean)=>{failSave=v;},failReads:(v:boolean)=>{failReads=v;}};
}

test('opening and refreshing never submits; write-ahead submission stays pending until resolution',async()=>{
  const h=harness(),controller=h.create();await controller.refresh([target]);controller.draft(target,' exact id ',{selected:[' exact value ']});
  await controller.refresh([target]);assert.equal(h.dispatches.length,0);
  await Promise.all([controller.submit(target),controller.submit(target)]);assert.equal(h.dispatches.length,1);assert.equal(controller.view(target).status,'submitting');
  assert.deepEqual(h.dispatches[0].answers,{' exact id ':' exact value '});assert.equal(h.dispatches[0].threadId,target.threadId);assert.equal(h.dispatches[0].requestId,target.requestId);assert.ok(h.accesses.every(e=>e===target.environmentId));
  h.activities.push(resolved());await controller.refresh([target]);assert.equal(controller.view(target).status,'resolved');assert.deepEqual(h.saved[0].drafts,{});assert.equal(h.saved[0].command,undefined);
});

test('lost acknowledgement survives restart and explicit retry reuses byte-identical command',async()=>{
  const h=harness(),first=h.create();await first.refresh([target]);first.draft(target,' exact id ',{text:'draft'});h.throwDispatch(true);
  await assert.rejects(first.submit(target),/Lost acknowledgement/);assert.equal(first.view(target).status,'error');
  const bytes=JSON.stringify(h.dispatches[0]);first.dispose();const next=h.create();await next.refresh([target]);assert.equal(next.view(target).status,'error');
  assert.equal(next.record(target).drafts[' exact id '].text,'draft');assert.throws(()=>next.draft(target,' exact id ',{text:'different'}),/saved submission/);
  h.throwDispatch(false);h.resolveDispatch(true);await next.submit(target);assert.equal(JSON.stringify(h.dispatches[1]),bytes);
  assert.equal(next.view(target).accepted,true);await next.refresh([target]);assert.equal(next.view(target).status,'resolved');next.dispose();
});

test('observed resolution and write-ahead storage failures prevent dispatch',async()=>{
  const h=harness(),controller=h.create(),untrack=controller.track(target);await controller.refresh([target]);controller.draft(target,' exact id ',{text:'draft'});h.activities.push(resolved());
  controller.observe(target.environmentId,target.threadId,h.activities,10);
  await controller.submit(target);assert.equal(h.dispatches.length,0);assert.equal(controller.view(target).status,'resolved');
  const other=harness(),c=other.create();await c.refresh([target]);c.draft(target,' exact id ',{text:'draft'});other.failSave(true);
  await assert.rejects(c.submit(target),/Storage unavailable/);assert.equal(other.dispatches.length,0);
  untrack();controller.dispose();c.dispose();
});

test('async requests remain answerable after completion; only message-mode requests can dismiss',async()=>{
  const h=harness();h.activities.splice(0,1,opened(target.requestId,'message'));const controller=h.create();await controller.refresh([target]);await controller.submit(target,true);
  assert.equal(h.dispatches[0].type,'thread.user-input.dismiss');assert.equal('answers' in h.dispatches[0],false);assert.equal(controller.view(target).status,'submitting');
  const blocking=harness(),c=blocking.create();await c.refresh([target]);await assert.rejects(c.submit(target,true),/cannot be dismissed/);assert.equal(blocking.dispatches.length,0);
});

test('a failed history refresh does not force loaded answers through that read again',async()=>{
  const h=harness(),controller=h.create();await controller.refresh([target]);controller.draft(target,' exact id ',{text:'draft'});h.failReads(true);await controller.refresh([target]);
  assert.equal(controller.view(target).fresh,false);assert.equal(h.reads,2);
  await controller.submit(target);assert.equal(h.dispatches.length,1);assert.equal(controller.view(target).accepted,true);assert.equal(h.reads,2);
  h.failReads(false);h.activities.splice(0);await controller.refresh([target]);assert.equal(controller.view(target).status,'unavailable');
  assert.equal(controller.record(target).resolved,undefined,'absence is not resolution');
  controller.dispose();
});

test('dismissal is saved and observable before any remote refresh, survives offline reload and safely retries',async()=>{
  const h=harness();h.activities.splice(0,1,opened(target.requestId,'message'));const first=h.create();await first.refresh([target]);h.offline(true);
  const work=first.submit(target,true);
  assert.equal(first.isDismissed(target),true);assert.equal(h.saved[0].dismissed,true);assert.equal(h.saved[0].command?.type,'thread.user-input.dismiss');assert.equal(h.dispatches.length,0);
  await assert.rejects(work,/Disconnected/);const bytes=JSON.stringify(h.saved[0].command);first.dispose();
  const next=h.create();assert.equal(next.isDismissed(target),true);assert.deepEqual(next.pendingDismissals(),[target]);
  h.offline(false);await next.refresh([target]);next.retryDismissals();await next.submit(target,true);assert.equal(JSON.stringify(h.dispatches[0]),bytes);assert.equal(h.dispatches.length,1);
  h.activities.push({...resolved(),payload:{requestId:target.requestId}});await next.refresh([target]);
  assert.equal(next.isDismissed(target),true);assert.deepEqual(next.pendingDismissals(),[]);assert.equal(next.record(target).command,undefined);
  next.dispose();assert.equal(h.create().isDismissed(target),true);
});

test('native questions and failed write-ahead storage never hide a question or dispatch dismissal',async()=>{
  const native=harness(),first=native.create();await first.refresh([target]);await assert.rejects(first.submit(target,true),/cannot be dismissed/);assert.equal(first.isDismissed(target),false);
  const h=harness();h.activities.splice(0,1,opened(target.requestId,'message'));const c=h.create();await c.refresh([target]);h.failSave(true);
  await assert.rejects(c.submit(target,true),/Storage unavailable/);assert.equal(c.isDismissed(target),false);assert.equal(h.dispatches.length,0);
});

test('another-client dismissal is hidden while answered questions retain their transcript',async()=>{
  for(const dismissed of [true,false]){
    const h=harness(),c=h.create();h.activities.push(dismissed?{...resolved(),payload:{requestId:target.requestId}}:resolved());await c.refresh([target]);
    assert.equal(c.isDismissed(target),dismissed);assert.equal(c.view(target).status,'resolved');
  }
});

test('dismissed section cleanup preserves answers, other questions, code examples and live writer hashes',()=>{
  const section=questionBlock(pendingQuestions([opened(target.requestId,'message')])[0],target),other={...target,requestId:'other'},otherSection=questionBlock(pendingQuestions([opened('other','message')])[0],other);
  const example='```md\n'+section+'\n```',document='Before\n\n'+section+'\n\n'+otherSection+'\n\nAfter';
  const dismissed=(value:QuestionTarget)=>value.requestId===target.requestId;
  assert.equal(removeQuestions(document,dismissed),'Before\n\n\n\n'+otherSection+'\n\nAfter');
  assert.equal(removeQuestions(example,dismissed),example);
  assert.equal(removeQuestions(section+'\n\n'+example,dismissed),'\n\n'+example);
  const live='<!-- t3-inline:start:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee -->\n'+section+'\n<!-- t3-inline:end:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee -->';
  assert.equal(removeQuestions(live,dismissed),live);assert.equal(questionSections(live).length,1);
  assert.equal(removeQuestions(live.replaceAll('t3-inline:','t3-response:'),dismissed),live.replaceAll('t3-inline:','t3-response:'));
  assert.equal(removeQuestions(section.replace('t3-question:end:','broken:end:'),dismissed),section.replace('t3-question:end:','broken:end:'));
});

test('a loaded question submits without preflight or confirmation history reads',async()=>{
  const h=harness(),controller=h.create();await controller.refresh([target]);controller.draft(target,' exact id ',{text:'draft'});
  h.accesses.length=0;h.failReads(true);
  const work=controller.submit(target);
  assert.equal(controller.view(target).status,'submitting');assert.equal(h.accesses.length,0);
  await work;
  assert.equal(h.accesses.length,1,'only the answer dispatch acquires access');assert.equal(h.reads,1,'submission does not read history');
  assert.equal(h.dispatches.length,1);assert.equal(controller.view(target).accepted,true);
  assert.equal(controller.view(target).status,'submitting','acknowledgement is not resolution');
  assert.deepEqual(h.saved[0].command,h.dispatches[0],'retain the exact saved command until resolution');
  assert.deepEqual(controller.watchedTargets(),[target],'an accepted answer stays monitored without saved-note controls');
  controller.observe(target.environmentId,target.threadId,[opened(),resolved()],10);assert.equal(controller.view(target).status,'resolved');controller.dispose();
});

test('an unloaded question still needs a successful read before dispatch',async()=>{
  const h=harness(),controller=h.create();controller.draft(target,' exact id ',{text:'draft'});h.failReads(true);
  await assert.rejects(controller.submit(target),/History read/);assert.equal(h.dispatches.length,0);assert.equal(h.reads,1);
  h.failReads(false);await controller.submit(target);assert.equal(h.dispatches.length,1);assert.equal(h.reads,2);controller.dispose();
});

test('a server rejection of a stale loaded request retains its exact saved answer without replay',async()=>{
  let saved:QuestionRecord[]=[],reads=0,dispatches=0;
  const controller=new QuestionController(async()=>({origin:'test',api:async(_path,payload)=>{
    if(payload){dispatches++;assert.equal((payload as any).requestId,target.requestId);throw Error('Runtime request is resolved.');}
    reads++;return {thread:{id:target.threadId,activities:[opened()]}};
  }}),{load:()=>saved,save:value=>{saved=structuredClone(value);}},()=> 'same-command');
  await controller.refresh([target]);controller.draft(target,' exact id ',{text:'Keep this answer'});
  await assert.rejects(controller.submit(target),/Runtime request is resolved/);
  assert.equal(reads,1);assert.equal(dispatches,1);assert.notEqual(controller.view(target).accepted,true);
  assert.equal(saved[0].command?.commandId,'same-command');assert.equal(saved[0].drafts[' exact id '].text,'Keep this answer');assert.equal(saved[0].uncertain,true);
  await controller.recoverAnswerStreams();assert.equal(dispatches,1);
  controller.observe(target.environmentId,target.threadId,[opened(),resolved()],10);assert.equal(controller.view(target).status,'resolved');assert.equal(saved[0].command,undefined);controller.dispose();
});

test('a slow answer-stream attachment cannot delay accepted submission', {timeout:2000},async()=>{
  let saved:QuestionRecord[]=[],entered!:()=>void,release!:(value:boolean)=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const controller=new QuestionController(async()=>({origin:'test',api:async(_path,payload)=>payload?{}:{thread:{id:target.threadId,activities:[opened(target.requestId,'message')]}}}),
    {load:()=>saved,save:value=>{saved=structuredClone(value);}},()=> 'command',undefined,async()=>{entered();return new Promise(resolve=>{release=resolve;});});
  await controller.refresh([target]);controller.draft(target,' exact id ',{text:'Yes'});await controller.submit(target,false,'Synthetic.md');await started;
  assert.equal(controller.view(target).accepted,true);assert.equal(saved[0].answerFollow?.accepted,true);assert.ok(saved[0].command);
  const recovery=controller.recoverAnswerStreams();release(true);await recovery;assert.equal(saved[0].answerFollow,undefined);controller.dispose();
});

test('an in-flight background history read cannot delay a loaded answer', {timeout:2000},async()=>{
  let reads=0,dispatches=0,entered!:()=>void,release!:(value:any)=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),snapshot={thread:{id:target.threadId,activities:[opened()]}};
  const controller=new QuestionController(async()=>({origin:'test',api:async(_path,payload)=>{
    if(payload){dispatches++;return {};}
    if(++reads===1)return snapshot;
    entered();return new Promise(resolve=>{release=resolve;});
  }}),{load:()=>[],save:()=>{}},()=> 'command');
  await controller.refresh([target]);controller.draft(target,' exact id ',{text:'Yes'});
  const background=controller.refresh([target]);await started;await controller.submit(target);
  assert.equal(dispatches,1);assert.equal(reads,2);assert.equal(controller.view(target).accepted,true);
  release(snapshot);await background;assert.equal(controller.view(target).accepted,true);controller.dispose();
});

test('a thread gives its open questions, oldest first, also those that no reply has named',async()=>{
  const at=(requestId:string,createdAt:string)=>({...opened(requestId,'message'),createdAt}),activities:any[]=[at('second','2026-10-01T00:00:02Z'),at('first','2026-10-01T00:00:01Z')];
  const c=new QuestionController(async()=>({origin:'https://test',api:async()=>({thread:{id:target.threadId,projectId:'project',messages:[],activities}})}) as any,{load:()=>[],save:()=>{}},()=>'command');
  const open=()=>c.openQuestions(target.threadId).map(question=>question.requestId);
  assert.deepEqual(open(),[]);await c.load(target.environmentId,target.threadId);assert.deepEqual(open(),['first','second']);assert.deepEqual(c.openQuestions('another thread'),[]);
  activities.push(resolved('first'));await c.load(target.environmentId,target.threadId);assert.deepEqual(open(),['second'],'an answer from another client');
  c.observe(target.environmentId,target.threadId,[resolved('second')] as any);assert.deepEqual(open(),[]);c.dispose();
});
test('concurrent refreshes share one snapshot, including a target added during the read',async()=>{
  let reads=0,release!:(value:any)=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;});
  const controller=new QuestionController(async()=>({origin:'test',api:async()=>{reads++;return new Promise(resolve=>{release=resolve;entered();});}}),{load:()=>[],save:()=>{}},()=> 'command');
  const first=controller.refresh([target]);await started;
  const other={...target,requestId:'other'},second=controller.refresh([other]);
  release({thread:{id:target.threadId,activities:[opened(),opened('other')]}});
  await Promise.all([first,second]);assert.equal(reads,1);assert.equal(controller.view(target).status,'pending');assert.equal(controller.view(other).status,'pending');controller.dispose();
});

test('draft writes coalesce while live updates run and flush exact text before close or disposal',async()=>{
  const h=harness(),controller=h.create();await controller.refresh([target]);
  const before=h.order.length;
  for(let index=0;index<20;index++){controller.draft(target,' exact id ',{text:'Draft '+index});controller.observe(target.environmentId,target.threadId,[opened()],index);}
  assert.equal(h.order.length,before,'status updates do not force keystroke saves');
  controller.flushDrafts();assert.equal(h.order.length,before+1);assert.equal(h.saved[0].drafts[' exact id '].text,'Draft 19');
  controller.dispose();assert.equal(h.order.length,before+1);
});

test('tracked display-only questions resolve from live events and stale snapshots cannot restore them',async()=>{
  const h=harness(),controller=h.create(),untrack=controller.track(target);
  controller.observe(target.environmentId,target.threadId,[opened()],10);assert.equal(controller.view(target).status,'pending');
  controller.observe(target.environmentId,target.threadId,[opened(),resolved()],12);assert.equal(controller.view(target).status,'resolved');
  controller.observe(target.environmentId,target.threadId,[opened()],11);assert.equal(controller.view(target).status,'resolved');
  untrack();assert.deepEqual(controller.watchedTargets(),[]);controller.dispose();
});

test('an omitted old control can resolve from its explicit runtime request, but absence is not resolution',async()=>{
  let remote:any={status:'pending'},activities:any[]=[opened()];
  const controller=new QuestionController(async()=>({origin:'test',api:async()=>({thread:{id:target.threadId,activities,v2Requests:{[target.requestId]:remote}}})}),{load:()=>[],save:()=>{}},()=> 'command');
  await controller.refresh([target]);activities=[];await controller.refresh([target]);assert.equal(controller.view(target).status,'pending');
  remote={status:'resolved',answers:{}};await controller.refresh([target]);assert.equal(controller.view(target).status,'resolved');controller.dispose();
});

test('large notes without question markers do not invoke the Markdown code parser after old dismissals',()=>{
  const before=markdownCodeCacheStatus().sourceParses;
  assert.equal(removeQuestions('ordinary content '.repeat(30000),()=>true).length,510000);
  assert.equal(markdownCodeCacheStatus().sourceParses,before);
});

test('a slow shared read has no deadline',async context=>{
  context.mock.timers.enable({apis:['setTimeout']});
  let entered!:()=>void,release!:(value:any)=>void,signal:AbortSignal|undefined,reads=0;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const controller=new QuestionController(async()=>({origin:'test',api:async(_path,_payload,options)=>{signal=options?.signal;reads++;return new Promise(resolve=>{release=resolve;entered();});}}),{load:()=>[],save:()=>{}},()=> 'command');
  const first=controller.refresh([target]);await started;const second=controller.refresh([target]);context.mock.timers.tick(80_000);
  assert.equal(signal?.aborted,false);assert.equal(reads,1);
  release({thread:{id:target.threadId,activities:[opened()]}});await Promise.all([first,second]);
  assert.equal(controller.view(target).status,'pending');assert.equal(controller.view(target).fresh,true);controller.dispose();
});

test('resolution or disposal while acquiring dispatch access prevents a stale mutation',async()=>{
  for(const stop of [false,true]){
    let accesses=0,dispatches=0,entered!:()=>void,release!:(value:any)=>void;const started=new Promise<void>(resolve=>{entered=resolve;});
    const connection={origin:'test',api:async(_path:string,payload?:any)=>{if(payload){dispatches++;return {};}return {thread:{id:target.threadId,activities:[opened()]}};}};
    const controller=new QuestionController(async()=>{if(++accesses===2)return new Promise(resolve=>{release=resolve;entered();});return connection;},{load:()=>[],save:()=>{}},()=> 'command');
    await controller.refresh([target]);controller.draft(target,' exact id ',{text:'Draft'});const submission=controller.submit(target);await started;
    if(stop)controller.dispose();else controller.observe(target.environmentId,target.threadId,[opened(),resolved()],20);
    release(connection);await submission;assert.equal(dispatches,0);controller.dispose();
  }
});
