import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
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
      "export * from './src/interaction/questions';",
      "export * from './src/conversations/chat-composer';",
      "export * from './src/conversations/sidebar-thread-view';",
      "export * from './src/conversations/chat-ui';",
      "export {createTab,emptyText} from './src/conversations/note-composers';",
      "export * from './src/conversations/inline-agent-edit';",
      "export {default as T3Plugin} from './src/app/main';",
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
    if(prev&&prev!==this){
      const blur=new window.Event('blur',{bubbles:false});
      Object.defineProperty(blur,'relatedTarget',{value:this});
      prev.dispatchEvent(blur);
      const focusout=new window.Event('focusout',{bubbles:true});
      Object.defineProperty(focusout,'relatedTarget',{value:this});
      prev.dispatchEvent(focusout);
    }
    const focus=new window.Event('focus',{bubbles:false});
    Object.defineProperty(focus,'relatedTarget',{value:prev});
    this.dispatchEvent(focus);
    const focusin=new window.Event('focusin',{bubbles:true});
    Object.defineProperty(focusin,'relatedTarget',{value:prev});
    this.dispatchEvent(focusin);
    origFocus?.call(this);
  };
  proto.blur=function(){
    if(activeEl===this){
      activeEl=document.body;
      const blur=new window.Event('blur',{bubbles:false});
      Object.defineProperty(blur,'relatedTarget',{value:null});
      this.dispatchEvent(blur);
      const focusout=new window.Event('focusout',{bubbles:true});
      Object.defineProperty(focusout,'relatedTarget',{value:null});
      this.dispatchEvent(focusout);
    }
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
  class Base{}
  const app:any={workspace:{requestSaveLayout(){},getLeavesOfType:()=>[],getActiveViewOfType:()=>undefined,on:()=>({}),offref:()=>{}}};
  const win=Object.create(window,{
    addEventListener:{value:document.addEventListener.bind(document),configurable:true,writable:true},
    removeEventListener:{value:document.removeEventListener.bind(document),configurable:true,writable:true},
    setInterval:{value:setInterval,configurable:true,writable:true},
    clearInterval:{value:clearInterval,configurable:true,writable:true},
  });
  const module={exports:{} as any};
  const context:any={
    module,
    exports:module.exports,
    require:(id:string)=>id==='obsidian'?{
      Component,
      ItemView,
      Modal,
      FuzzySuggestModal:Modal,
      Plugin:Base,
      PluginSettingTab:Base,
      EditorSuggest:Base,
      MarkdownView:Base,
      MarkdownRenderChild:Component,
      TFile:Base,
      TFolder:Base,
      FileSystemAdapter:Base,
      Setting:Base,
      Menu:Base,
      MenuItem:Base,
      Platform:{isMacOS:Boolean(options.isMac),isMobile:false,isDesktop:true},
      setIcon:(el:any,icon:string)=>{el.setAttribute('data-icon',icon);},
      Notice:class{constructor(text:string){notices.push(text);}},
      MarkdownRenderer:{render:async(_app:any,text:string,el:any)=>{el.textContent=text;}},
    }:require(id),
    document,
    window:win,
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
    TextEncoder,
    TextDecoder,
    Buffer,
    console,
    structuredClone,
    crypto:globalThis.crypto,
    Blob,
  };
  runInNewContext((await compiled).outputFiles[0].text,context);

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
    context,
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
  env.focus(backBtn);backBtn.click();
  assert.equal(panel.currentQuestionIndex,0);
  assert.ok(backBtn.hidden&&env.document.activeElement===submitBtn,'the hidden button gives the focus to Next');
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

test('the message box has the cursor again after an answer from here, and not after an answer from another device',async()=>{
  for(const here of [true,false]){
    const env=await createEnv();
    const root=env.document.createElement('div');
    const drawerSlot=root.createDiv();
    const input=root.createEl('textarea') as HTMLTextAreaElement;
    const footerSlot=root.createDiv();
    env.document.body.appendChild(root);
    const [question]=makeQuestions();
    env.activities.splice(0,env.activities.length,{...question,payload:{...question.payload,questions:[question.payload.questions[0]]}});
    const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
    panel.setTarget(env.controller,target);
    await env.controller.refresh([target]);
    if(here){
      env.focus(input);input.value='My answer';panel.handleInput();
      footerSlot.querySelector<HTMLButtonElement>('.t3-question-submit')!.click();
      await new Promise(resolve=>setTimeout(resolve,0));
      assert.equal(env.sent.length,1);
      // A browser takes the focus from a locked control.
      (env.document.activeElement as HTMLElement).blur();
    }
    env.activities.push({...question,id:'done',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'My answer'}}});
    await env.controller.refresh([target]);
    assert.equal(panel.isActive,false);
    assert.equal(env.document.activeElement===input,here);
    panel.dispose();env.controller.dispose();
  }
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
    selectionBars:new Set(),refreshSelectionBars(){},isForking:()=>false,
    transport:{send:async()=>{},stop:async()=>{},sideChats:async()=>true},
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
  for(const control of ['model','thread','submit'])assert.equal((composer.contentEl.querySelector('.t3-send-'+control) as HTMLElement).hidden,true);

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

test('inline agent question arrival does not recurse through activeNoteQuestion or renderRunRequests',async()=>{
  const env=await createEnv({responseMode:'message'});
  const plugin=new env.exports.T3Plugin();
  plugin.app=env.app;
  plugin.questions=env.controller;
  const approvalButtons:any[]=[];
  plugin.approvals={
    watch:()=>()=>{},
    record:()=>({}),
    view:()=>({status:'pending'}),
    subscribe:()=>()=>{},
    submit:async()=>{},
  };
  let docText='Hello world';
  const file:any={path:'Synthetic.md',name:'Synthetic.md'};
  const editor:any={
    getValue:()=>docText,
    offsetToPos:(n:number)=>n,
    replaceRange:(text:string,from:number,to:number)=>{docText=docText.slice(0,from)+text+docText.slice(to);},
  };
  const busyListeners=new Set<()=>void>();
  const entry:{edit:any;target?:any}={edit:null};
  const changed=()=>{
    if(entry.target&&entry.edit.activity.running){
      const state=entry.edit.requestState();
      plugin.questions?.observe(entry.target.environmentId,entry.target.threadId,state.activities,state.sequence);
    }
    for(const listener of busyListeners)listener();
  };
  entry.edit=new env.exports.InlineAgentEdit(editor,()=>true,'tok',changed,{document:docText,from:0,to:0});
  entry.target={environmentId:target.environmentId,projectId:'proj',threadId:target.threadId,title:'Inline',kind:'thread'};
  plugin.agentEdits.set(file,entry);

  const host:any={
    getNotePath:()=>file.path,
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:false}),
    pendingQuestion:(threadId?:string)=>plugin.activeNoteQuestion(file,undefined,threadId),
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
    onBusyChange:(fn:()=>void)=>{busyListeners.add(fn);return ()=>busyListeners.delete(fn);},
    renderInlineRequests:(element:HTMLElement)=>{
      const current=plugin.agentEdits.get(file);
      const dispose=current?.target&&current.edit.activity.running
        ?plugin.renderRunRequests(element,current.target,current.edit.requestState(),false)
        :undefined;
      approvalButtons.push(...Array.from(element.querySelectorAll('button')));
      return dispose;
    },
    composerActivity:()=>plugin.agentEdits.get(file)?.edit.activity,
    sendChat:async()=>{},
    sendToNew:async()=>{},
  };

  const composer=new env.exports.SendComposer(env.app,host,'');
  composer.open();

  entry.edit.receive({
    kind:'snapshot',
    snapshot:{
      snapshotSequence:1,
      thread:{
        id:target.threadId,
        latestTurn:{turnId:'turn',state:'running',messageId:'user'},
        messages:[{id:'user',role:'user',text:'edit',streaming:false,turnId:'turn'}],
        activities:[
          ...env.activities,
          {id:'appr',kind:'approval.requested',summary:'Run command',turnId:'turn',payload:{requestId:'appr-1',requestKind:'command'}},
        ],
      },
    },
  },'user');

  assert.equal(entry.edit.activity.running,true,'inline agent edit stays running without throwing');
  assert.ok(composer.contentEl.querySelector('.t3-question-drawer'),'inline agent question attaches without stack overflow');
  assert.equal(composer.contentEl.querySelector('.t3-question-drawer-prompt')!.textContent,'How should this ship?');
  assert.ok(approvalButtons.length>0,'inline approval buttons still render alongside question drawer');

  // Verify activeNoteQuestion and renderRunRequests are strictly read-only with respect to observe().
  let observeCalls=0;
  const origObserve=env.controller.observe.bind(env.controller);
  env.controller.observe=(...args:any[])=>{observeCalls++;return origObserve(...args);};
  plugin.activeNoteQuestion(file,undefined,'',undefined,target.threadId);
  const scratch=env.document.createElement('div');
  const dispose=plugin.renderRunRequests(scratch,entry.target,entry.edit.requestState(),false);
  dispose();
  assert.equal(observeCalls,0,'activeNoteQuestion and renderRunRequests must never call controller.observe');

  composer.close();
  env.controller.dispose();
});

test('SendComposer with real controller.subscribe closes and notifies on resolve and dismiss',async()=>{
  const env=await createEnv({responseMode:'message'});
  let scroll={left:12,top:420};
  const savedScroll={left:12,top:420};
  env.app.workspace.getLeavesOfType=()=>[{view:{editor:{getScrollInfo:()=>({...savedScroll}),scrollTo:(left:number,top:number)=>{scroll={left,top};}}}}];

  const makeHost=(t:any):any=>({
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:true}),
    pendingQuestion:()=>!env.controller.isDismissed(t)&&env.controller.view(t).status!=='resolved'
      ?{controller:env.controller,target:t,notePath:'Synthetic.md',closeOnFinish:true,explicit:true}
      :undefined,
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
    sendChat:async()=>{},
    sendToNew:async()=>{},
  });

  // Resolve case: host subscribed before panel.setTarget() subscribed.
  const composer=new env.exports.SendComposer(env.app,makeHost(target),'');
  composer.open();
  await env.controller.refresh([target]);
  assert.ok(composer.contentEl.querySelector('.t3-question-drawer'));

  scroll={left:0,top:0};
  env.activities.push({id:'resolved',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}});
  await env.controller.refresh([target]);

  assert.equal(composer.modalEl.isConnected,false,'SendComposer must close when resolved');
  assert.ok(env.notices.includes('T3 question resolved.'),'must emit resolved notice');
  assert.deepEqual(scroll,{left:12,top:420});

  // Dismiss case with real controller.subscribe.
  const dismissTarget={...target,requestId:'req-dismiss-subscribed'};
  env.activities.push({
    id:'opened-dismiss',
    kind:'user-input.requested',
    summary:'Question 2',
    turnId:'turn',
    createdAt:'2026-10-01T00:02:00Z',
    payload:{requestId:'req-dismiss-subscribed',responseMode:'message',questions:[{id:'q2',header:'Opt',question:'Dismiss me?',multiSelect:false,options:[{label:'No',description:''}]}]},
  });
  const composer2=new env.exports.SendComposer(env.app,makeHost(dismissTarget),'');
  composer2.open();
  await env.controller.refresh([dismissTarget]);
  (composer2.contentEl.querySelector('[data-pending-user-input-dismiss]') as HTMLButtonElement).click();
  await new Promise(resolve=>setTimeout(resolve,0));

  assert.equal(composer2.modalEl.isConnected,false,'SendComposer must close when dismissed');
  assert.ok(env.notices.includes('T3 question dismissed.'),'must emit dismissed notice');
  env.controller.dispose();
});

test('the composer gets no question that is loading, offline or unavailable, and reads nothing itself',async()=>{
  const env=await createEnv({responseMode:'message'});
  const plugin=new env.exports.T3Plugin();
  plugin.questions=env.controller;
  const noteTarget={environmentId:'env',threadId:'thread',requestId:'req-note-status'};
  const file:any={path:'Note.md',name:'Note.md'};

  // Replace controller access with controllable promise.
  let mode:'offline'|'unavailable'|'ready'='offline';
  let refreshCalls=0;
  const offlineController=new env.exports.QuestionController(
    async()=>{
      refreshCalls++;
      if(mode==='offline')throw Error('Machine offline');
      if(mode==='unavailable')return {api:async()=>({thread:{id:'thread',activities:[]}})};
      return {api:async()=>({thread:{id:'thread',activities:[{id:'o',kind:'user-input.requested',summary:'Q',turnId:'t',payload:{requestId:noteTarget.requestId,questions:[{id:'q',header:'H',question:'Q?',multiSelect:false,options:[{label:'Yes',description:''}]}]}}]}})};
    },
    {load:()=>[],save:()=>{}},
    ()=>'cmd',
  );
  plugin.questions=offlineController;

  assert.equal(plugin.activeNoteQuestion(file,undefined,'thread'),undefined);
  await offlineController.load('env','thread');await offlineController.refresh([noteTarget]);
  assert.equal(refreshCalls,2);assert.equal(offlineController.view(noteTarget).status,'error');
  assert.equal(plugin.activeNoteQuestion(file,undefined,'thread'),undefined);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(refreshCalls,2);

  // Unavailable state (outside bounded read): returns undefined.
  mode='unavailable';
  await offlineController.refresh([noteTarget]);
  assert.equal(offlineController.view(noteTarget).status,'unavailable');
  assert.equal(plugin.activeNoteQuestion(file,undefined,'thread'),undefined);

  // Ready state: attaches once request payload exists.
  mode='ready';
  await offlineController.refresh([noteTarget]);
  assert.equal(offlineController.view(noteTarget).status,'pending');
  const attached=plugin.activeNoteQuestion(file,undefined,'thread');
  assert.ok(attached);
  assert.equal(attached.target.requestId,noteTarget.requestId);

  offlineController.dispose();
  env.controller.dispose();
});

test('sidebar question footer shows Stop button while running and wires it to transport.stop',async()=>{
  const env=await createEnv(); // blocking question (no responseMode: 'message')
  const contentEl=env.document.createElement('div');
  env.document.body.appendChild(contentEl);
  let callbacks:any;
  let stops=0;
  const owner:any={
    host:{
      uuid:()=>'uuid',
      projects:()=>[],
      questions:()=>env.controller,
      renderRequests:()=>()=>{},
      watch:(_target:any,cb:any)=>{callbacks=cb;return {stop:()=>{}};},
    },
    selectionBars:new Set(),refreshSelectionBars(){},isForking:()=>false,
    transport:{send:async()=>{},stop:async()=>{stops++;},sideChats:async()=>true},
    report:()=>{},
  };

  const view=new env.exports.SidebarThreadView({contentEl},owner,'thread');
  await view.onOpen();
  await view.setState({target:{kind:'thread',threadId:target.threadId,projectId:'project',environmentId:target.environmentId,title:'Synthetic'}},{});

  callbacks.item({
    kind:'snapshot',
    snapshot:{
      snapshotSequence:1,
      thread:{
        id:target.threadId,
        projectId:'project',
        session:{status:'running',activeTurnId:'turn'},
        turns:{turn:{turnId:'turn',state:'running'}},
        messages:[],
        activities:env.activities,
      },
    },
  });
  await Promise.resolve();

  const stopBtn=contentEl.querySelector<HTMLButtonElement>('.t3-question-footer .t3-question-stop')!;
  assert.ok(stopBtn,'Stop button exists in sidebar question footer');
  assert.equal(stopBtn.hidden,false,'Stop button is visible while turn is running');
  assert.equal(stopBtn.disabled,false);
  stopBtn.click();
  await Promise.resolve();
  assert.equal(stops,1,'clicking Stop invokes host.stop()');

  // When turn finishes running, Stop button hides.
  callbacks.item({
    kind:'snapshot',
    snapshot:{
      snapshotSequence:2,
      thread:{
        id:target.threadId,
        projectId:'project',
        session:{status:'ready',activeTurnId:null},
        turns:{turn:{turnId:'turn',state:'completed'}},
        messages:[],
        activities:env.activities,
      },
    },
  });
  await Promise.resolve();
  assert.equal(stopBtn.hidden,true,'Stop button hides when turn is not running');

  await view.onClose();
  env.controller.dispose();
});

test('ChatComposer.clear and SendComposer.clearMessage clear savedPrompt without wiping active custom answer',async()=>{
  const env=await createEnv({responseMode:'message'});

  // Part 1: ChatComposer.clear() while question is active.
  const hostEl=env.document.createElement('div');
  env.document.body.appendChild(hostEl);
  const chatComposer=new env.exports.ChatComposer(hostEl,{
    app:env.app,
    uuid:()=>'id',
    changed:()=>{},
    send:async()=>{},
    stop:async()=>{},
    models:async()=>[],
    configure:async()=>{},
    files:async()=>[],
  },'Already sent sidebar prompt');
  chatComposer.setPendingQuestion(env.controller,target);
  await env.controller.refresh([target]);

  chatComposer.input.value='In-progress custom answer';
  chatComposer.input.dispatchEvent(new env.window.Event('input'));
  chatComposer.clear();
  assert.equal(chatComposer.input.value,'In-progress custom answer','ChatComposer.clear must not wipe custom answer');

  // Resolve question -> restored prompt must be empty, not the already-sent message.
  env.activities.push({id:'resolved',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}});
  await env.controller.refresh([target]);
  assert.equal(chatComposer.input.value,'','resolved question must not restore cleared sidebar prompt');
  chatComposer.onunload();

  // Part 2: SendComposer.clearMessage() while question is active.
  const target2={...target,requestId:'req-send-clear'};
  env.activities.push({
    id:'opened-clear',
    kind:'user-input.requested',
    summary:'Q',
    turnId:'turn',
    payload:{requestId:'req-send-clear',responseMode:'message',questions:[{id:'q',header:'H',question:'Q?',multiSelect:false,options:[]}]},
  });
  let resolveSend!:()=>void;
  let showQuestion=false;
  const composerHost:any={
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:false}),
    composerActivity:()=>({status:'Working',lines:[],running:true}),
    pendingQuestion:()=>showQuestion&&!env.controller.isDismissed(target2)&&env.controller.view(target2).status!=='resolved'
      ?{controller:env.controller,target:target2,explicit:true}
      :undefined,
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
    sendChat:()=>new Promise<void>(resolve=>{resolveSend=resolve;}),
    sendToNew:async()=>{},
  };
  const sendComposer=new env.exports.SendComposer(env.app,composerHost,'Steered message');
  sendComposer.open();
  const sending=sendComposer.choose();

  // Question arrives while steering send is in flight.
  showQuestion=true;
  await env.controller.refresh([target2]);
  const field=sendComposer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  field.value='Custom answer during send';
  field.dispatchEvent(new env.window.Event('input'));

  resolveSend();
  await sending;
  assert.equal(field.value,'Custom answer during send','SendComposer.clearMessage must not wipe custom answer');

  env.activities.push({id:'resolved-clear',kind:'user-input.resolved',payload:{requestId:'req-send-clear',answers:{q:'Custom answer during send'}}});
  await env.controller.refresh([target2]);
  assert.equal(field.value,'','resolved question must not restore already-sent note prompt');

  sendComposer.close();
  env.controller.dispose();
});

test('a question that opens during a voice recording keeps the stop button, and the words go to the draft behind it',async()=>{
  const env=await createEnv({responseMode:'message'});
  const hostEl=env.document.createElement('div');
  env.document.body.appendChild(hostEl);
  const changed:string[]=[];
  let recording=false;
  class MediaRecorder{
    state='inactive';mimeType='audio/webm';listeners:Record<string,((event:any)=>void)[]>={};
    addEventListener(name:string,run:(event:any)=>void){(this.listeners[name]??=[]).push(run);}
    start(){this.state='recording';recording=true;}
    stop(){this.state='inactive';recording=false;for(const run of this.listeners.dataavailable??[])run({data:new Blob(['audio'])});for(const run of this.listeners.stop??[])run({});}
  }
  class OfflineAudioContext{destination={};async decodeAudioData(){return {length:1};}createBufferSource(){return {connect(){},start(){}};}async startRendering(){return {getChannelData:()=>new Float32Array(1)};}}
  const navigator={mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}};
  Object.assign(env.context,{navigator,MediaRecorder,OfflineAudioContext});
  const view=new Proxy(env.document.defaultView as any,{get:(target,key)=>({requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}} as any)[key]??Reflect.get(target,key)});
  Object.defineProperty(env.document,'defaultView',{configurable:true,value:view});
  const composer=new env.exports.ChatComposer(hostEl,{
    app:env.app,
    uuid:()=>'id',
    changed:(text:string)=>{changed.push(text);},
    send:async()=>{},
    stop:async()=>{},
    models:async()=>[],
    configure:async()=>{},
    files:async()=>[],
    transcriber:async()=>async()=>'and spoken.',
  },'See @plan.md');
  const reference={version:1,contextId:'plan',label:'plan.md',kind:'mention',path:'plan.md'};
  composer.restoreContext({version:1,records:[reference]});
  composer.update(true,false,false,{},false);
  const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
  const mic=hostEl.querySelector('[aria-label="Voice input"]') as HTMLButtonElement;
  mic.click();await settle();
  assert.equal(recording,true);

  composer.setPendingQuestion(env.controller,target);
  await env.controller.refresh([target]);
  assert.equal(composer.hasPendingQuestion,true);
  assert.equal(mic.hidden,false,'a running recording can always be stopped');
  assert.equal(mic.getAttribute('aria-label'),'Stop recording');
  composer.input.value='My answer';
  composer.input.dispatchEvent(new env.window.Event('input'));

  mic.click();await settle();
  assert.equal(recording,false);
  assert.equal(composer.input.value,'My answer','speech does not change the answer');
  assert.equal(changed.at(-1),'See @plan.md and spoken.');
  assert.deepEqual(JSON.parse(JSON.stringify(composer.options().context.records)),[reference],'the hidden draft keeps its reference');
  assert.equal(mic.hidden,true);

  env.activities.push({id:'resolved',kind:'user-input.resolved',payload:{requestId:target.requestId,answers:{choice:'val-incremental'}}});
  await env.controller.refresh([target]);
  assert.equal(composer.input.value,'See @plan.md and spoken.');
  composer.onunload();
  env.controller.dispose();
});

test('typing guard delays non-explicit question arrival until 1500ms idle or blur, never delays explicit open, and cleans up on dispose',async context=>{
  context.mock.timers.enable({apis:['setTimeout','Date']});
  const env=await createEnv({responseMode:'message'});
  await env.controller.refresh([target]);

  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  env.focus(input);
  input.value='Still typing';
  input.dispatchEvent(new env.window.Event('input'));

  // Non-explicit arrival 200ms later is held.
  context.mock.timers.tick(200);
  panel.setTarget(env.controller,target);
  assert.equal(panel.isActive,false,'question must not steal textarea while user is actively typing');
  assert.equal(input.value,'Still typing');

  // Typing again at 1000ms extends the 1500ms idle guard.
  context.mock.timers.tick(800);
  input.value='Still typing more';
  input.dispatchEvent(new env.window.Event('input'));
  context.mock.timers.tick(1000);
  assert.equal(panel.isActive,false,'idle countdown resets on subsequent input');
  assert.equal(input.value,'Still typing more');

  // Reaches 1500ms idle -> attaches and preserves full draft.
  context.mock.timers.tick(500);
  assert.equal(panel.isActive,true,'attaches once idle for 1500ms');
  assert.equal(input.value,'');

  // Blur releases held question immediately.
  panel.setTarget();
  assert.equal(input.value,'Still typing more');
  const targetBlur={...target,requestId:'req-blur'};
  env.activities.push({
    id:'opened-blur',
    kind:'user-input.requested',
    summary:'Blur Q',
    turnId:'turn',
    payload:{requestId:'req-blur',responseMode:'message',questions:[{id:'qb',header:'Blur',question:'Blur?',multiSelect:false,options:[]}]},
  });
  await env.controller.refresh([targetBlur]);
  env.focus(input);
  input.value='Draft before blur';
  input.dispatchEvent(new env.window.Event('input'));
  panel.setTarget(env.controller,targetBlur);
  assert.equal(panel.isActive,false);
  input.blur();
  assert.equal(panel.isActive,true,'blur immediately attaches held question');

  // Explicit open attaches immediately even while actively typing.
  panel.setTarget();
  const targetExplicit={...target,requestId:'req-explicit'};
  env.activities.push({
    id:'opened-explicit',
    kind:'user-input.requested',
    summary:'Explicit Q',
    turnId:'turn',
    payload:{requestId:'req-explicit',responseMode:'message',questions:[{id:'qe',header:'Exp',question:'Explicit?',multiSelect:false,options:[]}]},
  });
  await env.controller.refresh([targetExplicit]);
  env.focus(input);
  input.value='Active text';
  input.dispatchEvent(new env.window.Event('input'));
  panel.setTarget(env.controller,targetExplicit,{explicit:true});
  assert.equal(panel.isActive,true,'explicit Answer click attaches immediately');

  // Dispose clears pending idle timer cleanly.
  panel.setTarget();
  const targetDispose={...target,requestId:'req-dispose'};
  env.activities.push({
    id:'opened-dispose',
    kind:'user-input.requested',
    summary:'Dispose Q',
    turnId:'turn',
    payload:{requestId:'req-dispose',responseMode:'message',questions:[{id:'qd',header:'Disp',question:'Dispose?',multiSelect:false,options:[]}]},
  });
  await env.controller.refresh([targetDispose]);
  env.focus(input);
  input.value='Unsent';
  input.dispatchEvent(new env.window.Event('input'));
  panel.setTarget(env.controller,targetDispose);
  assert.equal(panel.isActive,false);
  panel.dispose();
  context.mock.timers.tick(2000);
  assert.equal(panel.isActive,false,'disposed panel must not attach after idle timer window');

  env.controller.dispose();
});

test('NoteTabPanel focuses SendComposer textarea, refocuses after loading ends, and closes on Escape from drawer toggle',async()=>{
  const env=await createEnv({responseMode:'message'});
  const hostContainer=env.document.createElement('div');
  env.document.body.appendChild(hostContainer);
  const noteView={file:{path:'Synthetic.md'},containerEl:hostContainer};
  env.app.workspace.getLeavesOfType=()=>[{view:noteView}];
  env.app.workspace.getActiveViewOfType=()=>noteView;

  // Normal composer focuses textarea, not Change project button.
  const baseHost:any={
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:true}),
    sendChat:async()=>{},
    sendToNew:async()=>{},
  };
  const normalComposer=new env.exports.SendComposer(env.app,baseHost,'');
  normalComposer.open();
  const normalField=normalComposer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  assert.ok(env.document.activeElement===normalField,'normal composer must focus textarea instead of Change project');
  normalComposer.close();

  // Explicit loading question: focuses textarea once loading ends, and Escape on drawer toggle closes panel.
  const qHost:any={
    ...baseHost,
    pendingQuestion:()=>!env.controller.isDismissed(target)&&env.controller.view(target).status!=='resolved'
      ?{controller:env.controller,target,notePath:'Synthetic.md',closeOnFinish:true,explicit:true}
      :undefined,
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
  };
  const qComposer=new env.exports.SendComposer(env.app,qHost,'');
  qComposer.open();
  const qField=qComposer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  assert.equal(qField.disabled,true,'textarea disabled while loading');
  await env.controller.refresh([target]);
  assert.equal(qField.disabled,false);
  assert.ok(env.document.activeElement===qField,'textarea must regain focus when question finishes loading');

  // Focusing the expanded drawer toggle and pressing Escape closes the note tab panel.
  const toggleBtn=qComposer.contentEl.querySelector('.t3-question-drawer-toggle') as HTMLButtonElement;
  assert.equal(toggleBtn.getAttribute('aria-expanded'),'true');
  env.focus(toggleBtn);
  env.keydown(toggleBtn,{key:'Escape'});
  assert.equal(qComposer.modalEl.isConnected,false,'Escape on expanded drawer toggle must close NoteTabPanel');

  env.controller.dispose();
});

test('document digit shortcuts ignore hidden or inactive sidebar tabs',async()=>{
  const env=await createEnv({responseMode:'message'});
  const contentEl=env.document.createElement('div');
  env.document.body.appendChild(contentEl);
  let callbacks:any;
  let activeView:any=undefined;
  env.app.workspace.getActiveViewOfType=()=>activeView;
  const owner:any={
    host:{
      uuid:()=>'uuid',
      projects:()=>[],
      questions:()=>env.controller,
      renderRequests:()=>()=>{},
      watch:(_target:any,cb:any)=>{callbacks=cb;return {stop:()=>{}};},
    },
    selectionBars:new Set(),refreshSelectionBars(){},isForking:()=>false,
    transport:{send:async()=>{},stop:async()=>{},sideChats:async()=>true},
    report:()=>{},
  };

  const view=new env.exports.SidebarThreadView({contentEl},owner,'thread');
  await view.onOpen();
  await view.setState({target:{kind:'thread',threadId:target.threadId,projectId:'project',environmentId:target.environmentId,title:'Synthetic'}},{});
  callbacks.item({
    kind:'snapshot',
    snapshot:{snapshotSequence:1,thread:{id:target.threadId,projectId:'project',messages:[],activities:env.activities}},
  });
  await Promise.resolve();

  const option1=contentEl.querySelectorAll('.t3-question-option')[0] as HTMLButtonElement;
  const outsideBtn=env.document.createElement('button');
  env.document.body.appendChild(outsideBtn);

  // Inactive tab: bare digit outside contentEl is ignored.
  activeView=undefined;
  env.keydown(outsideBtn,{key:'1',code:'Digit1'});
  assert.equal(option1.getAttribute('aria-pressed'),'false','inactive sidebar tab must ignore digit shortcut');

  // Hidden tab (display: none): ignored even if workspace reports it active.
  activeView=view;
  contentEl.style.display='none';
  env.keydown(outsideBtn,{key:'1',code:'Digit1'});
  assert.equal(option1.getAttribute('aria-pressed'),'false','hidden sidebar tab must ignore digit shortcut');

  // Empty getClientRects (background tab): ignored.
  contentEl.style.display='';
  const drawerRoot=contentEl.querySelector<HTMLElement>('.t3-question-drawer')! as any;
  drawerRoot.getClientRects=()=>[];
  env.keydown(outsideBtn,{key:'1',code:'Digit1'});
  assert.equal(option1.getAttribute('aria-pressed'),'false','zero-rect drawer must ignore digit shortcut');

  // Visible AND active tab: shortcut fires.
  drawerRoot.getClientRects=()=>[{width:300,height:120}];
  env.keydown(outsideBtn,{key:'1',code:'Digit1'});
  assert.equal(option1.getAttribute('aria-pressed'),'true','visible active sidebar tab handles digit shortcut');

  await view.onClose();
  env.controller.dispose();
});

test('SidebarThreadView rebinds question shortcuts when migrated to a popout window document',async()=>{
  const env=await createEnv({responseMode:'message'});
  const {document:doc2,window:win2}=parseHTML('<html><body></body></html>');
  const contentEl=env.document.createElement('div') as any;
  env.document.body.appendChild(contentEl);
  let migratedCb:((win:any)=>void)|undefined;
  contentEl.onWindowMigrated=(cb:(win:any)=>void)=>{migratedCb=cb;return ()=>{migratedCb=undefined;};};

  let callbacks:any;
  const owner:any={
    host:{
      uuid:()=>'uuid',
      projects:()=>[],
      questions:()=>env.controller,
      renderRequests:()=>()=>{},
      watch:(_target:any,cb:any)=>{callbacks=cb;return {stop:()=>{}};},
    },
    selectionBars:new Set(),refreshSelectionBars(){},isForking:()=>false,
    transport:{send:async()=>{},stop:async()=>{},sideChats:async()=>true},
    report:()=>{},
  };

  const view=new env.exports.SidebarThreadView({contentEl},owner,'thread');
  env.app.workspace.getActiveViewOfType=()=>view;
  await view.onOpen();
  await view.setState({target:{kind:'thread',threadId:target.threadId,projectId:'project',environmentId:target.environmentId,title:'Synthetic'}},{});
  callbacks.item({
    kind:'snapshot',
    snapshot:{snapshotSequence:1,thread:{id:target.threadId,projectId:'project',messages:[],activities:env.activities}},
  });
  await Promise.resolve();

  assert.ok(typeof migratedCb==='function','SidebarThreadView registers onWindowMigrated');

  // Simulate moving view's DOM tree to popout document doc2.
  const adoptSubtree=(node:any,nextDoc:Document)=>{
    Object.defineProperty(node,'ownerDocument',{get:()=>nextDoc,configurable:true});
    for(const child of Array.from(node.childNodes??[]))adoptSubtree(child,nextDoc);
  };
  doc2.body.appendChild(contentEl);
  adoptSubtree(contentEl,doc2);
  migratedCb!(win2);

  const option1=contentEl.querySelectorAll('.t3-question-option')[0] as HTMLButtonElement;
  try{
    // Keydown on old document is ignored.
    env.keydown(env.document.body,{key:'1',code:'Digit1'});
    assert.equal(option1.getAttribute('aria-pressed'),'false','old document must no longer trigger shortcuts');

    // Keydown on new popout document selects option 1.
    const ev2=new win2.Event('keydown',{bubbles:true,cancelable:true});
    Object.assign(ev2,{key:'1',code:'Digit1'});
    doc2.body.dispatchEvent(ev2);
    assert.equal(option1.getAttribute('aria-pressed'),'true','popout document triggers shortcuts after migration');
  }finally{
    await view.onClose();
    env.controller.dispose();
  }
});

test('single-select 200ms auto-advance submits the last/only question and cancels on typing or collapse',async context=>{
  context.mock.timers.enable({apis:['setTimeout']});
  const singleActivities=[{
    id:'opened-only',
    kind:'user-input.requested',
    summary:'Single Q',
    turnId:'turn',
    payload:{
      requestId:target.requestId,
      responseMode:'message',
      questions:[{
        id:'only',
        header:'Confirm',
        question:'Proceed?',
        multiSelect:false,
        options:[{label:'Yes',description:'Go ahead',value:'yes'},{label:'No',description:'Cancel',value:'no'}],
      }],
    },
  }];
  const env=await createEnv({activities:singleActivities});
  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  panel.setTarget(env.controller,target);
  await env.controller.refresh([target]);

  const options=Array.from(drawerSlot.querySelectorAll<HTMLButtonElement>('.t3-question-option'));
  // Click option 1 then collapse before 200ms -> cancels auto-submit.
  options[0].click();
  drawerSlot.querySelector<HTMLButtonElement>('.t3-question-drawer-toggle')!.click();
  context.mock.timers.tick(250);
  for(let i=0;i<5;i++)await Promise.resolve();
  assert.equal(env.sent.length,0,'collapsing drawer cancels single-select auto-submit');

  // Expand, click option 2, wait 200ms -> auto-submits!
  drawerSlot.querySelector<HTMLButtonElement>('.t3-question-drawer-toggle')!.click();
  options[1].click();
  context.mock.timers.tick(200);
  for(let i=0;i<8;i++)await Promise.resolve();
  assert.equal(env.sent.length,1,'single-select auto-submits last/only question after 200ms');
  assert.deepEqual(env.sent[0].answers,{only:'no'});

  panel.dispose();
  env.controller.dispose();
});

test('SendComposer hides status and events while answering but keeps inline approval requests visible',async()=>{
  const env=await createEnv({responseMode:'message'});
  let includeApproval=true;
  let reqKey='approval-1';
  const listeners=new Set<()=>void>();
  const host:any={
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:false}),
    composerActivity:()=>({status:'Waiting for input',lines:['Running tool…'],running:true,requestKey:reqKey}),
    renderInlineRequests:(el:HTMLElement)=>{
      if(includeApproval)el.createEl('button',{cls:'t3-approval-test',text:'Approve'});
      return ()=>{};
    },
    pendingQuestion:()=>({controller:env.controller,target,explicit:true}),
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
    onBusyChange:(fn:()=>void)=>{listeners.add(fn);return ()=>listeners.delete(fn);},
    sendChat:async()=>{},
    sendToNew:async()=>{},
  };

  const composer=new env.exports.SendComposer(env.app,host,'');
  composer.open();
  await env.controller.refresh([target]);

  const activity=composer.contentEl.querySelector('.t3-composer-activity') as HTMLElement;
  const status=composer.contentEl.querySelector('.t3-composer-status') as HTMLElement;
  const events=composer.contentEl.querySelector('.t3-composer-events') as HTMLElement;
  assert.equal(status.hidden,true,'status hides while answering');
  assert.equal(events.hidden,true,'event lines hide while answering');
  assert.equal(activity.hidden,false,'activity container stays visible while approval requests exist');
  assert.ok(activity.querySelector('.t3-approval-test'),'approval button stays rendered');

  // Once approvals clear, activity container hides cleanly.
  includeApproval=false;
  reqKey='none';
  for(const fn of listeners)fn();
  assert.equal(activity.hidden,true,'activity container hides once no inline requests remain');

  composer.close();
  env.controller.dispose();
});

test('a composer has the question of its thread, or the one that it was opened for',async()=>{
  const env=await createEnv({responseMode:'message'});
  const plugin=new env.exports.T3Plugin();
  plugin.questions=env.controller;
  const qTarget={environmentId:'env',threadId:'thread-A',requestId:'req-thread-match'};
  const file:any={path:'Note.md',name:'Note.md'};

  env.controller.observe('env','thread-A',[{
    id:'o',
    kind:'user-input.requested',
    summary:'Q',
    turnId:'t',
    payload:{requestId:qTarget.requestId,responseMode:'message',questions:[{id:'q',header:'H',question:'Q?',multiSelect:false,options:[{label:'Yes',description:''}]}]},
  }],1);

  assert.equal(plugin.activeNoteQuestion(file,undefined,undefined),undefined,'a new thread');
  assert.equal(plugin.activeNoteQuestion(file,undefined,'thread-B'),undefined);

  const matched=plugin.activeNoteQuestion(file,undefined,'thread-A');
  assert.ok(matched);
  assert.equal(matched.target.requestId,qTarget.requestId);

  const focused={target:qTarget,notePath:file.path};
  const explicit=plugin.activeNoteQuestion(file,focused,'thread-B');
  assert.ok(explicit,'a composer for one thread shows it at once');
  assert.equal(explicit.explicit,true);
  assert.equal(explicit.target.requestId,qTarget.requestId);
  assert.equal(plugin.activeNoteQuestion(file,{...focused,tab:true},'thread-B'),undefined,'with tabs it is in the tab of its thread');
  assert.equal(plugin.activeNoteQuestion(file,{...focused,tab:true},'thread-A').closeOnFinish,true);

  env.controller.dispose();
});

/** A composer with one tab for each thread, and questions that arrive and end. */
async function tabComposer(text='Compare',ids=['a','b','c']){
  const env=await createEnv({responseMode:'message'}),sent:any[]=[],reads:string[]=[],waiting=new Set<string>(),{createTab,emptyText,SendComposer}=env.exports;
  const threads=new Map<string,any[]>(ids.map(id=>[id,[]])),controller=new env.exports.QuestionController(async()=>({api:async(path:string)=>{const id=/threads\/([^?]+)/.exec(path)![1];return {thread:{id,activities:threads.get(id)}};}}),{load:()=>[],save:()=>{}},()=>'command');
  const arrive=(id:string,activity:any)=>{threads.get(id)!.push(activity);controller.observe('env',id,threads.get(id));};
  const ask=(id:string,name=id)=>arrive(id,{id:'asked-'+name,kind:'user-input.requested',summary:'Question',turnId:'turn',createdAt:'2026-10-01T00:00:00Z',payload:{requestId:'request-'+name,responseMode:'message',questions:[{id:'choice',header:'Choice '+name,question:'Which one?',multiSelect:false,options:[{label:'One',description:'First'}]}]}});
  const answer=(id:string,name=id)=>{waiting.delete(id);arrive(id,{id:'answered-'+name,kind:'user-input.resolved',summary:'Answered',turnId:'turn',payload:{requestId:'request-'+name,answers:{choice:'One'}}});};
  const shared={...emptyText(),prompt:text},tabs=ids.map(id=>createTab({target:'existing',chosen:true,projectKey:'project',destination:{threadId:id,projectKey:'project',label:'Thread '+id},text:shared})),state:any={tabs,tab:tabs[0],locked:true};
  let closeOnFinish=false;
  const host:any={getNotePath:()=>'Note.md',getProjectName:()=>'Project',getTargetDescription:()=>'',getProjectChoices:()=>[],getDefaultThread:()=>undefined,getInlineDefaults:()=>({enabled:true}),canSendToSeveral:()=>true,
    getDestination:async({threadId,projectKey,label}:any)=>{reads.push(threadId);return {threadId,projectKey,label,status:'Idle',...(waiting.has(threadId)?{unavailable:true,waiting:true,detail:'Waiting for an answer.'}:{})};},
    pendingQuestion:(id?:string)=>{const open=id?controller.openQuestions(id)[0]:undefined;return open&&{controller,target:open,closeOnFinish};},onQuestionChange:(fn:()=>void)=>controller.subscribe(fn),
    sendToSeveral:async(sends:any[],_prompts:string[],settle:(result:any)=>void)=>{for(const item of sends){sent.push([item.destination?.threadId??'new',item.prompt]);settle({item,thread:item.destination});}},sendChat:async()=>{},sendToNew:async()=>{}};
  const composer=new SendComposer(env.app,host,state);composer.open();const settle=()=>new Promise(resolve=>setTimeout(resolve,0));await settle();
  const find=(selector:string)=>composer.contentEl.querySelector(selector) as any;
  return {...env,controller,composer,state,sent,reads,waiting,ask,answer,settle,find,field:()=>find('textarea.t3-send-input'),closeAfter:()=>{closeOnFinish=true;},
    strip:()=>Array.from(composer.contentEl.querySelectorAll('.t3-send-tab-button') as any[],(el:any)=>el.getAttribute('aria-label')),marks:()=>Array.from(composer.contentEl.querySelectorAll('.t3-send-tab') as any[],(el:any)=>Boolean(el.querySelector('.t3-send-tab-question'))),
    open:(index:number)=>composer.contentEl.querySelectorAll('.t3-send-tab-button')[index].click()};
}
test('each tab has its own open question, and the tabs stay in view',async()=>{
  const h=await tabComposer();h.ask('b');h.ask('c');
  assert.deepEqual(h.marks(),[false,true,true]);assert.deepEqual(h.strip(),['Thread a','Thread b: Question','Thread c: Question']);assert.equal(h.find('.t3-question-drawer'),null,'the open tab has no question');
  assert.equal(h.find('.t3-send-submit').getAttribute('aria-label'),'Send to 1 thread');assert.equal(h.field().value,'Compare');
  h.open(1);assert.equal(h.find('.t3-send-tabs').hidden,false);assert.equal(h.find('.t3-send-composer .t3-question-drawer-title').textContent,'Choice b','the question is below the tabs');
  assert.deepEqual(['model','thread','submit','add'].map(name=>h.find('.t3-send-'+name).hidden),[true,true,true,false]);assert.equal(h.find('.t3-question-footer [data-pending-user-input-dismiss]').textContent,'Dismiss');
  h.field().value='My own answer';h.field().dispatchEvent(new h.window.Event('input'));h.open(2);assert.equal(h.find('.t3-question-drawer-title').textContent,'Choice c');assert.equal(h.field().value,'');
  h.open(1);assert.equal(h.field().value,'My own answer','each question keeps its answer');h.open(0);assert.equal(h.field().value,'Compare','an answer is not a message');
  h.open(1);h.answer('b');assert.equal(h.state.tab,h.state.tabs[2],'the next open question follows');assert.deepEqual(h.marks(),[false,false,true]);
  h.answer('c');assert.equal(h.state.tab,h.state.tabs[2]);assert.equal(h.find('.t3-question-drawer'),null);assert.equal(h.field().value,'Compare');assert.equal(h.composer.opened,true);
  h.composer.close();h.controller.dispose();
});
test('a composer that opened for an answer closes after the last open question',async()=>{
  const h=await tabComposer('');h.closeAfter();h.ask('b');h.ask('b','later');h.ask('c');h.open(1);
  h.answer('b');assert.equal(h.find('.t3-question-drawer-title').textContent,'Choice later','the same thread comes first');h.answer('b','later');assert.equal(h.find('.t3-question-drawer-title').textContent,'Choice c');
  h.answer('c');assert.equal(h.composer.opened,false);assert.equal(h.state.tabs.length,3);h.controller.dispose();
});
test('a send goes past the threads that wait for an answer, and their text stays',async()=>{
  const h=await tabComposer();h.ask('b');await h.composer.choose();
  assert.deepEqual(h.sent,[['a','Compare'],['c','Compare']]);assert.equal(h.notices.at(-1),'Sent to 2 of 3 threads.');assert.equal(h.composer.opened,true);assert.equal(h.state.tab,h.state.tabs[1]);
  assert.deepEqual(h.state.tabs.map((tab:any)=>tab.text.prompt),['','Compare','']);h.answer('b');assert.equal(h.field().value,'Compare');
  await h.settle();await h.composer.choose();assert.deepEqual(h.sent.slice(2),[['b','Compare']]);h.controller.dispose();
});
test('an earlier message that ends does not close the question of a running reply',async()=>{
  const h=await tabComposer('Draft',['a']);Object.assign(h.composer.host,{steering:true,canSendToSeveral:()=>false});h.ask('a');assert.ok(h.find('.t3-question-drawer'));assert.equal(h.field().value,'');
  h.composer.refresh();assert.equal(h.composer.opened,true);assert.ok(h.find('.t3-question-drawer'));h.answer('a');assert.equal(h.field().value,'Draft');h.composer.close();h.controller.dispose();
});
test('Enter shows a question that waited while the user typed',async()=>{
  const h=await tabComposer();h.field().focus();h.field().value='Compare both';h.field().dispatchEvent(new h.window.Event('input'));h.ask('a');
  assert.deepEqual(h.marks(),[true,false,false]);assert.equal(h.find('.t3-question-drawer'),null);await h.composer.choose();
  assert.ok(h.find('.t3-question-drawer'));assert.deepEqual(h.sent,[]);h.answer('a');assert.equal(h.field().value,'Compare both');h.composer.close();h.controller.dispose();
});
test('a question stays in its tab when the thread cannot take a message',async()=>{
  const h=await tabComposer('Compare',['a','b']),{host}=h.composer;h.composer.close();h.ask('a');host.getDestination=async()=>({label:'Thread',unavailable:true,detail:'Waiting for approval.'});
  const open=async(state:any)=>{const composer=new h.exports.SendComposer(h.app,host,state);composer.open();await h.settle();return composer;},asks=(composer:any)=>Boolean(composer.contentEl.querySelector('.t3-question-drawer'));
  const tabs=await open(h.state);assert.equal(h.state.tabs[0].destination.unavailable,true);assert.deepEqual([asks(tabs),tabs.contentEl.querySelectorAll('.t3-send-tab-question').length],[true,1]);tabs.close();
  Object.assign(host,{getDefaultThread:()=>'a',getDefaultDestination:async()=>({label:'Thread unavailable',unavailable:true,detail:'Waiting for approval.'})});
  const one=await open('Message');assert.equal(one.tab.target,'default');assert.equal(one.tab.destination.unavailable,true);assert.equal(asks(one),true);h.answer('a');await h.settle();assert.equal(asks(one),false);assert.equal(one.tab.text.prompt,'Message');one.close();h.controller.dispose();
});
test('a thread that waited is read again after the answer',async()=>{
  const h=await tabComposer('Compare',['a','b']);h.composer.close();h.waiting.add('a');h.ask('a');h.reads.length=0;
  const next=new h.exports.SendComposer(h.app,h.composer.host,h.state);next.open();await h.settle();assert.equal(h.state.tabs[0].destination.waiting,true);assert.ok(next.contentEl.querySelector('.t3-question-drawer'));
  h.answer('a');await h.settle();assert.equal(h.state.tabs[0].destination.unavailable,undefined);assert.deepEqual(h.reads,['a','b','a']);
  await next.choose();assert.deepEqual(h.sent,[['a','Compare'],['b','Compare']]);h.controller.dispose();
});

test('styles keep note panel max-height cap, shrinkable drawer flex chain, and zero !important or :has()',async()=>{
  const css=await readFile(new URL('../styles.css',import.meta.url),'utf8');
  assert.equal(css.includes('!important'),false);
  assert.equal(/:has\s*\(/.test(css),false);
  assert.doesNotMatch(css,/\.modal\.t3-send-panel\s*\{[^}]*max-height:\s*none/);
  assert.match(css,/\.modal\.send-to-t3-tab-panel\.t3-send-panel\s*\{[^}]*max-height:[^}]*--t3-panel-viewport-height/);
  assert.match(css,/\.t3-composer-drawer-slot\s*\{[^}]*min-height:\s*0/);
  assert.match(css,/\.t3-question-drawer\s*\{[^}]*min-height:\s*0/);
  assert.match(css,/\.t3-question-drawer-scroll\s*\{[^}]*--t3-panel-viewport-height/);
});

test('clicking Send or composer controls while a question is held does not drop the click',async context=>{
  context.mock.timers.enable({apis:['setTimeout','Date']});
  const env=await createEnv({responseMode:'message'});
  await env.controller.refresh([target]);

  // Sidebar ChatComposer: focus moving from textarea to Send keeps Send visible so click fires.
  const sidebarEl=env.document.createElement('div');
  env.document.body.appendChild(sidebarEl);
  const sentSidebar:string[]=[];
  const chatComposer=new env.exports.ChatComposer(sidebarEl,{
    app:env.app,
    uuid:()=>'id',
    changed:()=>{},
    send:async()=>{sentSidebar.push(chatComposer.input.value);chatComposer.clear();},
    stop:async()=>{},
    models:async()=>[],
    configure:async()=>{},
    files:async()=>[],
  },'');
  chatComposer.update(true,false,false,{},false);
  env.focus(chatComposer.input);
  chatComposer.input.value='Sidebar message to send';
  chatComposer.input.dispatchEvent(new env.window.Event('input'));
  context.mock.timers.tick(200);
  chatComposer.setPendingQuestion(env.controller,target);
  assert.equal(chatComposer.hasPendingQuestion,false);

  const submitBtn=sidebarEl.querySelector<HTMLButtonElement>('.t3-composer-submit')!;
  env.focus(submitBtn);
  assert.equal(chatComposer.hasPendingQuestion,false,'blurring textarea to Send must not attach held question before click');
  assert.equal(submitBtn.hidden,false,'Send button must stay visible until click completes');
  assert.equal(chatComposer.input.value,'Sidebar message to send');
  submitBtn.click();
  await Promise.resolve();
  assert.deepEqual(sentSidebar,['Sidebar message to send']);
  assert.equal(chatComposer.hasPendingQuestion,true,'held question attaches after Send completes');
  chatComposer.onunload();

  // Note SendComposer: focus moving from textarea to Send keeps Send visible so click fires.
  const sentNotes:string[]=[];
  let showNoteQuestion=false;
  const host:any={
    getNotePath:()=>'Synthetic.md',
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>undefined,
    getInlineDefaults:()=>({enabled:true}),
    pendingQuestion:()=>showNoteQuestion?{controller:env.controller,target,notePath:'Synthetic.md'}:undefined,
    onQuestionChange:(fn:()=>void)=>env.controller.subscribe(fn),
    sendChat:async()=>{},
    sendToNew:async(prompt:string)=>{sentNotes.push(prompt);},
  };
  const sendComposer=new env.exports.SendComposer(env.app,host,'');
  sendComposer.open();
  const field=sendComposer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  env.focus(field);
  field.value='Note prompt to send';
  field.dispatchEvent(new env.window.Event('input'));
  context.mock.timers.tick(200);
  showNoteQuestion=true;
  await env.controller.refresh([target]);
  assert.ok(sendComposer.contentEl.querySelector('.t3-question-drawer')===null);

  const sendBtn=sendComposer.contentEl.querySelector('.t3-send-submit') as HTMLButtonElement;
  const actions=sendComposer.contentEl.querySelector('.t3-send-actions') as HTMLElement;
  env.focus(sendBtn);
  assert.ok(sendComposer.contentEl.querySelector('.t3-question-drawer')===null,'blurring note textarea to Send must keep question held');
  assert.equal(actions.hidden,false);
  assert.equal(field.value,'Note prompt to send');
  sendBtn.click();
  for(let i=0;i<6;i++)await Promise.resolve();
  assert.deepEqual(sentNotes,['Note prompt to send']);

  sendComposer.close();

  // Touch/WebKit click on Send where blur fires with relatedTarget=null after pointerdown inside composer.
  const webkitComposer=new env.exports.SendComposer(env.app,host,'');
  showNoteQuestion=false;
  webkitComposer.open();
  const webkitField=webkitComposer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  env.focus(webkitField);
  webkitField.value='WebKit prompt';
  webkitField.dispatchEvent(new env.window.Event('input'));
  context.mock.timers.tick(200);
  showNoteQuestion=true;
  await env.controller.refresh([target]);
  assert.ok(webkitComposer.contentEl.querySelector('.t3-question-drawer')===null);
  const webkitSendBtn=webkitComposer.contentEl.querySelector('.t3-send-submit') as HTMLButtonElement;
  webkitSendBtn.dispatchEvent(new env.window.Event('pointerdown',{bubbles:true}));
  webkitField.blur();
  assert.ok(webkitComposer.contentEl.querySelector('.t3-question-drawer')===null,'pointerdown on Send followed by null-relatedTarget blur must keep question held');
  webkitSendBtn.click();
  for(let i=0;i<6;i++)await Promise.resolve();
  assert.deepEqual(sentNotes,['Note prompt to send','WebKit prompt']);

  webkitComposer.close();
  env.controller.dispose();
});

test('repeated setTarget updates while a question is held do not reset the typing idle timer',async context=>{
  context.mock.timers.enable({apis:['setTimeout','Date']});
  const env=await createEnv({responseMode:'message'});
  await env.controller.refresh([target]);

  const root=env.document.createElement('div');
  const drawerSlot=root.createDiv();
  const input=root.createEl('textarea') as HTMLTextAreaElement;
  const footerSlot=root.createDiv();
  env.document.body.appendChild(root);

  const panel=new env.exports.ComposerQuestionPanel({drawerSlot,footerSlot,input,onStateChange:()=>{}});
  env.focus(input);
  input.value='Paused draft';
  input.dispatchEvent(new env.window.Event('input'));

  context.mock.timers.tick(200);
  panel.setTarget(env.controller,target);
  assert.equal(panel.isActive,false);

  // Repeated background polls must not push back the 1500ms idle deadline.
  context.mock.timers.tick(400);
  panel.setTarget(env.controller,target);
  assert.equal(panel.isActive,false);

  context.mock.timers.tick(500);
  panel.setTarget(env.controller,target);
  assert.equal(panel.isActive,false);

  context.mock.timers.tick(399);
  assert.equal(panel.isActive,false);

  context.mock.timers.tick(1);
  assert.equal(panel.isActive,true,'held question attaches 1500ms after last keystroke despite intermediate setTarget calls');

  panel.dispose();
  env.controller.dispose();
});

test('transient poll error keeps an already-loaded note question open without reverting textarea to saved draft',async()=>{
  const env=await createEnv({responseMode:'message'});
  const plugin=new env.exports.T3Plugin();
  const noteTarget={environmentId:'env',threadId:'thread',requestId:'req-transient-err'};
  const file:any={path:'Note.md',name:'Note.md'};

  let offline=false;
  const controller=new env.exports.QuestionController(
    async()=>{
      if(offline)throw Error('Temporary network blip');
      return {api:async()=>({thread:{id:'thread',activities:[{id:'o',kind:'user-input.requested',summary:'Q',turnId:'t',payload:{requestId:noteTarget.requestId,responseMode:'message',questions:[{id:'q',header:'H',question:'Q?',multiSelect:false,options:[{label:'Yes',description:''}]}]}}]}})};
    },
    {load:()=>[],save:()=>{}},
    ()=>'cmd',
  );
  plugin.questions=controller;
  await controller.refresh([noteTarget]);

  const host:any={
    getNotePath:()=>file.path,
    getProjectName:()=>'Synthetic',
    getTargetDescription:()=>'Synthetic',
    getProjectChoices:()=>[],
    getDefaultThread:()=>'thread',
    getInlineDefaults:()=>({enabled:true}),
    pendingQuestion:(threadId?:string)=>plugin.activeNoteQuestion(file,undefined,threadId),
    onQuestionChange:(fn:()=>void)=>controller.subscribe(fn),
    sendChat:async()=>{},
    sendToNew:async()=>{},
  };
  const composer=new env.exports.SendComposer(env.app,host,'Saved note draft');
  composer.open();

  const field=composer.contentEl.querySelector('textarea.t3-send-input') as HTMLTextAreaElement;
  assert.ok(composer.contentEl.querySelector('.t3-question-drawer'));
  field.value='In-progress answer';
  field.dispatchEvent(new env.window.Event('input'));

  // A single failed poll transitions status to 'error' while keeping request loaded.
  offline=true;
  await controller.refresh([noteTarget]);
  assert.equal(controller.view(noteTarget).status,'error');
  assert.ok(plugin.activeNoteQuestion(file,undefined,'thread'),'loaded question remains active across a single failed poll');
  assert.ok(composer.contentEl.querySelector('.t3-question-drawer'),'question drawer stays mounted');
  assert.equal(field.value,'In-progress answer','user answer stays in textarea instead of flipping back to saved draft');
  assert.equal((composer.contentEl.querySelector('.t3-question-submit') as HTMLButtonElement).disabled,false);

  composer.close();
  controller.dispose();
  env.controller.dispose();
});
