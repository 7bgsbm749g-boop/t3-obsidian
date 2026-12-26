import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installElementHelpers} from './dom-factories';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const compiled=build({
  stdin:{
    contents:[
      "export * from './src/interaction/composer-question-panel';",
      "export * from './src/interaction/question-controller';",
      "export * from './src/conversations/chat-composer';",
      "export * from './src/conversations/sidebar-thread-view';",
      "export * from './src/conversations/chat-ui';",
    ].join('\n'),
    resolveDir:process.cwd(),
    sourcefile:'composer-question-fixture.ts',
  },
  bundle:true,
  platform:'node',
  format:'cjs',
  write:false,
});

const target={environmentId:'env',threadId:'thread',requestId:'req-1'};

function makeQuestions(responseMode?:'message'){
  return [{
    id:'opened',
    kind:'user-input.requested',
    summary:'Question',
    turnId:'turn',
    createdAt:'2026-10-01T00:00:00Z',
    payload:{
      requestId:target.requestId,
      ...(responseMode?{responseMode}:{}),
      questions:[
        {
          id:'choice',
          header:'Rollout',
          question:'How should this ship?',
          multiSelect:false,
          options:[
            {label:'Incremental',description:'One module at a time',value:'val-incremental'},
            {label:'All at once',description:'Ship everything together'},
          ],
        },
        {
          id:'multi',
          header:'Checks',
          question:'Which checks should run?',
          multiSelect:true,
          options:[
            {label:'Lint',description:'Static analysis'},
            {label:'Tests',description:'Unit and DOM tests'},
          ],
        },
        {
          id:'notes',
          header:'Notes',
          question:'Any extra details?',
          multiSelect:false,
          options:[],
        },
      ],
    },
  }];
}

async function createEnv(options:{isMac?:boolean;responseMode?:'message';activities?:any[];failDispatch?:boolean}={}){
  const {document,window}=parseHTML('<html><body></body></html>');
  installElementHelpers(window);
  const proto=window.HTMLElement.prototype as any;
  proto.createEl=function(tag:string,o:any={}){const el=document.createElement(tag);el.textContent=o.text??'';el.className=o.cls??'';for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
  proto.createSvg=function(tag:string,o:any={}){const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(o.attr??{}))el.setAttribute(k,String(v));this.appendChild(el);return el;};
  proto.createDiv=function(o:any){return this.createEl('div',o);};
  proto.createSpan=function(o:any){return this.createEl('span',o);};
  proto.empty=function(){this.replaceChildren();};
  proto.setText=function(t:string){this.textContent=t;};
  proto.setRangeText=function(text:string,start:number,end:number){this.value=this.value.slice(0,start)+text+this.value.slice(end);};
  proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
  window.SVGElement.prototype.createSvg=proto.createSvg;

  let activeEl:any=document.body;
  Object.defineProperty(document,'activeElement',{get:()=>activeEl,configurable:true});
  const origFocus=proto.focus;
  proto.focus=function(){
    const prev=activeEl;
    activeEl=this;
    if(prev&&prev!==this)prev.dispatchEvent(new window.Event('focusout',{bubbles:true}));
    this.dispatchEvent(new window.Event('focusin',{bubbles:true}));
    origFocus?.call(this);
  };

  const notices:string[]=[];
  const modals:any[]=[];
  class Component{
    private cleanups:Array<()=>void>=[];
    addChild(child:any){child?.onload?.();}
    removeChild(child:any){child?.unload?.();child?.onunload?.();}
    load(){}
    unload(){for(const fn of this.cleanups)fn();this.cleanups=[];}
    register(fn:()=>void){this.cleanups.push(fn);}
    registerDomEvent(t:EventTarget,ev:string,fn:EventListener){t.addEventListener(ev,fn);this.cleanups.push(()=>t.removeEventListener(ev,fn));}
  }
  class ItemView extends Component{app:any;contentEl:any;constructor(leaf:any){super();this.app=app;this.contentEl=leaf.contentEl;}async setState(){}}
  class Modal{
    titleEl=document.createElement('h2');contentEl=document.createElement('div');modalEl=document.createElement('div');
    constructor(public app:any){this.modalEl.className='modal';this.contentEl.className='modal-content';this.modalEl.append(this.titleEl,this.contentEl);}
    open(){modals.push(this);document.body.append(this.modalEl);(this as any).onOpen?.();}
    close(){this.modalEl.remove();(this as any).onClose?.();}
    onOpen(){} onClose(){} setPlaceholder(){}
  }
  const app:any={workspace:{requestSaveLayout(){},getLeavesOfType:()=>[],getActiveViewOfType:()=>undefined}};
  const module={exports:{} as any};
  runInNewContext((await compiled).outputFiles[0].text,{
    module,
    exports:module.exports,
    require:(id:string)=>id==='obsidian'?{
      Component,
      ItemView,
      Modal,
      FuzzySuggestModal:Modal,
      Platform:{isMacOS:Boolean(options.isMac)},
      setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);},
      Notice:class{constructor(text:string){notices.push(text);}},
      MarkdownRenderer:{render:async(_app:any,text:string,el:any)=>{el.textContent=text;}},
    }:require(id),
    document,
    window,
    HTMLElement:window.HTMLElement,
    Event:window.Event,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    AbortController,
    DOMException,
    Error,
    URL,
    URLSearchParams,
    Buffer,
    structuredClone,
    crypto:globalThis.crypto,
  });

  const activities:any[]=options.activities??makeQuestions(options.responseMode);
  const sent:any[]=[];
  let failDispatch=Boolean(options.failDispatch);
  let serial=0;
  const controller=new module.exports.QuestionController(
    async()=>({
      api:async(_path:string,payload?:any)=>{
        if(payload){
          sent.push(structuredClone(payload));
          if(failDispatch)throw Error('Connection lost');
          return {};
        }
        return {thread:{id:target.threadId,activities}};
      },
    }),
    {load:()=>[],save:()=>{}},
    ()=>`cmd-${++serial}`,
  );
  return {
    exports:module.exports,
    document,
    window,
    app,
    controller,
    activities,
    sent,
    notices,
    modals,
    setFailDispatch:(v:boolean)=>{failDispatch=v;},
    focus:(el:any)=>{el.focus();},
    keydown:(el:any,props:Record<string,unknown>)=>{
      const event=new window.Event('keydown',{bubbles:true,cancelable:true});
      Object.assign(event,props);
      el.dispatchEvent(event);
      return event;
    },
  };
}

test('attached drawer renders header, 1/N counter, collapse toggle, radio/checkbox rows, descriptions, and dynamic kbd badges',async()=>{
  const env=await createEnv({isMac:false,responseMode:'message'});
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  input.value='Pre-existing composer prompt';
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,app:env.app,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  const drawer=drawerSlot.querySelector('.t3-question-drawer')!;
  assert.equal(drawer.getAttribute('data-composer-banner-surface'),'attached');
  assert.equal(drawer.querySelector('.t3-question-drawer-title')!.textContent,'Rollout');
  assert.equal(drawer.querySelector('.t3-question-drawer-count')!.textContent,'1/3');
  assert.equal(drawer.querySelector<HTMLButtonElement>('[data-pending-user-input-dismiss]')!.hidden,false);
  assert.equal(drawer.querySelector('.t3-question-drawer-prompt')!.textContent,'How should this ship?');

  const options=Array.from(drawer.querySelectorAll<HTMLButtonElement>('.t3-question-option'));
  assert.equal(options.length,2);
  assert.ok(options[0].querySelector('.t3-question-radio'));
  assert.equal(options[0].querySelector('.t3-question-option-label')!.textContent,'Incremental');
  assert.equal(options[0].querySelector('.t3-question-option-description')!.textContent,'One module at a time');
  assert.equal(options[0].querySelector('kbd')!.textContent,'1');
  assert.equal(options[1].querySelector('kbd')!.textContent,'2');
  assert.equal(input.value,'');
  assert.equal(input.placeholder,'Type your own answer...');

  // Focus composer textarea -> kbd switches to Alt+1..Alt+2 on non-macOS.
  env.focus(input);
  assert.equal(options[0].querySelector('kbd')!.textContent,'Alt+1');
  assert.equal(options[1].querySelector('kbd')!.textContent,'Alt+2');

  // Collapse toggle shows header + summary and hides scrollable body.
  const toggle=drawer.querySelector<HTMLButtonElement>('.t3-question-drawer-toggle')!;
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  assert.equal(drawer.querySelector<HTMLElement>('.t3-question-drawer-scroll')!.hidden,true);
  assert.equal(drawer.querySelector<HTMLElement>('.t3-question-drawer-summary')!.textContent,'How should this ship?');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'),'true');
  assert.equal(drawer.querySelector<HTMLElement>('.t3-question-drawer-scroll')!.hidden,false);

  panel.dispose();
  env.controller.dispose();
});

test('macOS displays Option shortcut badges when composer textarea is focused',async()=>{
  const env=await createEnv({isMac:true});
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  const kbd=drawerSlot.querySelector('kbd')!;
  assert.equal(kbd.textContent,'1');
  env.focus(input);
  assert.equal(kbd.textContent,'\u23251');
  assert.equal(drawerSlot.querySelector<HTMLButtonElement>('[data-pending-user-input-dismiss]')!.hidden,true,'blocking question hides dismiss button');

  panel.dispose();
  env.controller.dispose();
});

test('single-select auto-advances after 200ms and typing custom answer cancels auto-advance while preserving pre-question draft',async context=>{
  context.mock.timers.enable({apis:['setTimeout']});
  const env=await createEnv({responseMode:'message'});
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  input.value='Original unsent composer draft';
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  // Click single-select option, then type custom answer before 200ms -> cancels auto-advance.
  const firstOption=drawerSlot.querySelectorAll<HTMLButtonElement>('.t3-question-option')[0];
  firstOption.click();
  assert.equal(firstOption.getAttribute('aria-pressed'),'true');
  input.value='Custom rollout plan';
  panel.handleInput();
  context.mock.timers.tick(250);
  assert.equal(panel.currentQuestionIndex,0,'typing custom answer cancels auto-advance');
  assert.equal(firstOption.getAttribute('aria-pressed'),'false','custom answer deselects radio option');

  // Now click option 1 without typing -> clears custom text and auto-advances after 200ms.
  firstOption.click();
  assert.equal(input.value,'');
  context.mock.timers.tick(200);
  assert.equal(panel.currentQuestionIndex,1,'single-select auto-advances to question 2');
  assert.equal(drawerSlot.querySelector('.t3-question-drawer-count')!.textContent,'2/3');
  assert.equal(input.placeholder,'Add a custom answer...');

  // Multi-select toggles checkboxes cleanly without auto-advancing.
  const multiOptions=Array.from(drawerSlot.querySelectorAll<HTMLButtonElement>('.t3-question-option'));
  assert.ok(multiOptions[0].querySelector('.t3-question-checkbox'));
  multiOptions[0].click();
  multiOptions[1].click();
  context.mock.timers.tick(300);
  assert.equal(panel.currentQuestionIndex,1,'multi-select never auto-advances');
  assert.equal(multiOptions[0].getAttribute('aria-pressed'),'true');
  assert.equal(multiOptions[1].getAttribute('aria-pressed'),'true');

  // Resolving restores pre-question composer draft.
  env.activities.push({id:'resolved',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}});
  await env.controller.refresh([target]);
  assert.equal(panel.isActive,false);
  assert.equal(input.value,'Original unsent composer draft');

  panel.dispose();
  env.controller.dispose();
});

test('keyboard shortcuts (1-9 outside textarea, Alt+1 inside textarea, Enter to advance/submit) and Back/Next/Submit submit exact QuestionAnswer payload',async context=>{
  context.mock.timers.enable({apis:['setTimeout']});
  const env=await createEnv({isMac:false});
  const root=env.document.createElement('div');
  const outsideBtn=root.createEl('button',{text:'Outside'});
  const unrelatedDialog=root.createDiv({attr:{role:'dialog'}});
  const dialogBtn=unrelatedDialog.createEl('button',{text:'Dialog button'});
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  const backBtn=footerSlot.querySelector<HTMLButtonElement>('.t3-question-back')!;
  const submitBtn=footerSlot.querySelector<HTMLButtonElement>('.t3-question-submit')!;
  assert.equal(backBtn.hidden,true);
  assert.equal(submitBtn.textContent,'Next');
  assert.equal(submitBtn.disabled,true);

  // Bare digit inside unrelated dialog is ignored.
  env.focus(dialogBtn);
  env.keydown(dialogBtn,{key:'1',code:'Digit1'});
  assert.equal(submitBtn.disabled,true);

  // Bare digit inside composer textarea is ignored so user can type digits.
  env.focus(input);
  env.keydown(input,{key:'1',code:'Digit1'});
  assert.equal(submitBtn.disabled,true);

  // Alt+1 inside composer textarea selects option 1 and enables Next.
  env.keydown(input,{key:'1',code:'Digit1',altKey:true});
  assert.equal(submitBtn.disabled,false);
  context.mock.timers.tick(200);
  assert.equal(panel.currentQuestionIndex,1);
  assert.equal(backBtn.hidden,false);

  // Bare 1 and 2 outside textarea toggle multi-select options.
  env.focus(outsideBtn);
  env.keydown(outsideBtn,{key:'1',code:'Digit1'});
  env.keydown(outsideBtn,{key:'2',code:'Digit2'});
  assert.equal(submitBtn.disabled,false);

  // Back returns to question 0 preserving selection; Next moves forward again.
  backBtn.click();
  assert.equal(panel.currentQuestionIndex,0);
  assert.equal(drawerSlot.querySelectorAll('.t3-question-option')[0].getAttribute('aria-pressed'),'true');
  submitBtn.click();
  assert.equal(panel.currentQuestionIndex,1);

  // Shift+Enter does not advance; Enter advances to last question.
  const shiftEnter=env.keydown(input,{key:'Enter',shiftKey:true});
  assert.equal(panel.handleInputKeydown(shiftEnter),false);
  assert.equal(panel.currentQuestionIndex,1);

  const enter=env.keydown(input,{key:'Enter',shiftKey:false});
  assert.equal(panel.handleInputKeydown(enter),true);
  assert.equal(panel.currentQuestionIndex,2);
  assert.equal(submitBtn.textContent,'Submit');
  assert.equal(submitBtn.disabled,true,'last question requires answer before Submit');
  assert.equal(input.placeholder,'Type your answer...');

  // Typing custom answer enables Submit; Enter submits exact payload.
  input.value='Ship by Friday';
  panel.handleInput();
  assert.equal(submitBtn.disabled,false);

  const submitEnter=env.keydown(input,{key:'Enter',shiftKey:false});
  assert.equal(panel.handleInputKeydown(submitEnter),true);
  for(let i=0;i<8;i++)await Promise.resolve();

  assert.equal(env.sent.length,1);
  assert.equal(env.sent[0].type,'thread.user-input.respond');
  assert.deepEqual(env.sent[0].answers,{
    choice:'val-incremental',
    multi:['Lint','Tests'],
    notes:'Ship by Friday',
  });

  panel.dispose();
  env.controller.dispose();
});

test('failed submission preserves draft and retries safely; dismiss dispatches dismissal',async()=>{
  const env=await createEnv({responseMode:'message',failDispatch:true});
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  input.value='Keep draft';
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const singleActivities=[{
    id:'opened',
    kind:'user-input.requested',
    summary:'Question',
    turnId:'turn',
    createdAt:'2026-10-01T00:00:00Z',
    payload:{requestId:target.requestId,responseMode:'message',questions:[{id:'only',header:'Only',question:'Proceed?',multiSelect:false,options:[{label:'Yes',description:'Go ahead'}]}]},
  }];
  env.activities.splice(0,env.activities.length,...singleActivities);

  const finished:string[]=[];
  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{},onFinished:(reason:string)=>finished.push(reason)});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  // Single question hides 1/N counter.
  assert.equal(drawerSlot.querySelector<HTMLElement>('.t3-question-drawer-count')!.hidden,true);
  input.value='Custom yes';
  panel.handleInput();
  const submitBtn=footerSlot.querySelector<HTMLButtonElement>('.t3-question-submit')!;
  submitBtn.click();
  await new Promise(resolve=>setTimeout(resolve,0));

  assert.equal(env.sent.length,1);
  assert.equal(submitBtn.textContent,'Retry answer');
  assert.match(drawerSlot.querySelector('.t3-question-drawer-status')!.textContent!,/Connection lost/);

  env.setFailDispatch(false);
  submitBtn.click();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(env.sent.length,2);
  assert.equal(env.sent[1].commandId,env.sent[0].commandId,'retries exact write-ahead command');
  assert.equal(submitBtn.textContent,'Answer sent');

  // Test dismiss on a fresh message-mode question.
  const dismissTarget={...target,requestId:'req-dismiss'};
  env.activities.push({
    id:'opened-2',
    kind:'user-input.requested',
    summary:'Question 2',
    turnId:'turn',
    createdAt:'2026-10-01T00:01:00Z',
    payload:{requestId:'req-dismiss',responseMode:'message',questions:[{id:'q2',header:'Optional',question:'Need help?',multiSelect:false,options:[{label:'No',description:''}]}]},
  });
  panel.setTarget(env.controller,dismissTarget);
  await env.controller.refresh([dismissTarget]);
  drawerSlot.querySelector<HTMLButtonElement>('[data-pending-user-input-dismiss]')!.click();
  await new Promise(resolve=>setTimeout(resolve,0));

  assert.equal(env.controller.isDismissed(dismissTarget),true);
  assert.equal(panel.isActive,false);
  assert.equal(input.value,'Keep draft');
  assert.deepEqual(finished,['dismissed']);

  panel.dispose();
  env.controller.dispose();
});

test('SidebarThreadView mounts attached question drawer directly on ChatComposer without detached request card',async()=>{
  const env=await createEnv({responseMode:'message'});
  const contentEl=env.document.createElement('div');
  env.document.body.appendChild(contentEl);
  let callbacks:any;
  const renderedRequests:Array<{includeQuestions?:boolean}>=[];
  const owner:any={
    host:{
      uuid:()=>'uuid',
      projects:()=>[],
      questions:()=>env.controller,
      renderRequests:(_el:HTMLElement,_target:any,_state:any,opts?:{includeQuestions?:boolean})=>{
        renderedRequests.push(opts??{});
        return ()=>{};
      },
      watch:(_target:any,cb:any)=>{callbacks=cb;return {stop:()=>{}};},
    },
    transport:{send:async()=>{},stop:async()=>{}},
    report:()=>{},
  };

  const view=new env.exports.SidebarThreadView({contentEl},owner,'thread');
  await view.onOpen();
  await view.setState({target:{kind:'thread',threadId:target.threadId,projectId:'project',environmentId:target.environmentId,title:'Synthetic'}},{});

  const textarea=contentEl.querySelector<HTMLTextAreaElement>('textarea.t3-composer-input')!;
  textarea.value='Sidebar normal draft';
  textarea.dispatchEvent(new env.window.Event('input'));

  callbacks.item({
    kind:'snapshot',
    snapshot:{
      snapshotSequence:1,
      thread:{
        id:target.threadId,
        projectId:'project',
        messages:[],
        activities:env.activities,
      },
    },
  });
  await Promise.resolve();

  const drawer=contentEl.querySelector('.t3-chat-composer .t3-question-drawer');
  assert.ok(drawer,'question drawer mounts directly inside ChatComposer');
  assert.equal(drawer!.getAttribute('data-composer-banner-surface'),'attached');
  assert.equal(renderedRequests.at(-1)?.includeQuestions,false,'sidebar does not duplicate questions in detached request list');
  assert.ok(contentEl.querySelector('.t3-chat-request')===null,'must not render detached .t3-chat-request');
  assert.equal(textarea.value,'','composer textarea switches to custom answer input');
  assert.equal(view.getState().draft,'Sidebar normal draft','pre-question sidebar draft stays intact');

  // Resolving removes drawer and restores sidebar draft.
  callbacks.item({
    kind:'snapshot',
    snapshot:{
      snapshotSequence:2,
      thread:{
        id:target.threadId,
        projectId:'project',
        messages:[],
        activities:[...env.activities,{id:'resolved',kind:'user-input.resolved',summary:'Resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}}],
      },
    },
  });
  await Promise.resolve();
  assert.ok(contentEl.querySelector('.t3-question-drawer')===null,'resolving snapshot must remove .t3-question-drawer');
  assert.equal(textarea.value,'Sidebar normal draft');

  await view.onClose();
  env.controller.dispose();
});

test('SendComposer mounts attached question drawer, suppresses suggestions, and closes preserving scroll on openQuestion finish',async()=>{
  const env=await createEnv({responseMode:'message'});
  let scroll={left:10,top:640};
  env.app.workspace.getLeavesOfType=()=>[{view:{editor:{getScrollInfo:()=>({...scroll}),scrollTo:(left:number,top:number)=>{scroll={left,top};}}}}];
  const listeners=new Set<()=>void>();
  let active=true;

  const host:any={
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:true}),
    pendingQuestion:()=>active?{controller:env.controller,target,notePath:'Synthetic.md',closeOnFinish:true}:undefined,
    onQuestionChange:(fn:()=>void)=>{listeners.add(fn);return ()=>listeners.delete(fn);},
    searchFiles:async()=>['README.md'],
    sendChat:async()=>{},
    sendToNew:async()=>{},
  };

  const composer=new env.exports.SendComposer(env.app,host,'Saved note draft');
  composer.open();
  await env.controller.refresh([target]);

  const drawer=composer.contentEl.querySelector('.t3-question-drawer');
  assert.ok(drawer,'SendComposer mounts attached T3 question drawer');
  assert.ok(composer.contentEl.querySelector('fieldset')===null,'does not render legacy fieldset modal');
  assert.equal(composer.modalEl.classList.contains('t3-has-question-drawer'),true);
  assert.equal((composer.contentEl.querySelector('.t3-send-options') as HTMLElement).hidden,true);
  assert.equal((composer.contentEl.querySelector('.t3-send-actions') as HTMLElement).hidden,true);

  // Typing @ in custom answer does not trigger file suggestions.
  const field=composer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  field.value='@README';
  field.dispatchEvent(new env.window.Event('input'));
  await Promise.resolve();
  assert.equal((composer.contentEl.querySelector('.t3-send-suggestions') as HTMLElement).hidden,true);

  // Resolving closes SendComposer (closeOnFinish: true) and preserves scroll.
  active=false;
  scroll={left:0,top:0};
  const savedScroll={left:10,top:640};
  env.app.workspace.getLeavesOfType=()=>[{view:{editor:{getScrollInfo:()=>({...savedScroll}),scrollTo:(left:number,top:number)=>{scroll={left,top};}}}}];
  env.activities.push({id:'resolved',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}});
  await env.controller.refresh([target]);

  assert.equal(composer.modalEl.isConnected,false,'SendComposer closes when focused question resolves');
  assert.deepEqual(scroll,{left:10,top:640});

  env.controller.dispose();
});

test('choice-only question disables custom input and streaming refreshes keep option DOM intact',async()=>{
  const env=await createEnv({
    activities:[{
      id:'opened-strict',
      kind:'user-input.requested',
      summary:'Choice only',
      turnId:'turn',
      createdAt:'2026-10-01T00:00:00Z',
      payload:{
        requestId:target.requestId,
        questions:[{
          id:'strict',
          header:'Mode',
          question:'Pick one',
          multiSelect:false,
          allowCustomAnswer:false,
          options:[{label:'Fast',description:'Quick mode'},{label:'Thorough',description:'Deep mode'}],
        }],
      },
    }],
  });
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  input.value='Preserved draft';
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  assert.equal(input.disabled,true);
  assert.equal(input.placeholder,'Choose an option above');
  const firstOption=drawerSlot.querySelectorAll<HTMLButtonElement>('.t3-question-option')[0];
  firstOption.click();
  assert.equal(firstOption.getAttribute('aria-pressed'),'true');

  // Refresh keeps the exact option DOM button intact.
  await env.controller.refresh([target]);
  assert.ok(drawerSlot.querySelectorAll('.t3-question-option')[0]===firstOption,'refresh must keep the exact option DOM button intact');
  assert.equal(firstOption.getAttribute('aria-pressed'),'true');

  panel.dispose();
  env.controller.dispose();
});
