import {Component,MarkdownRenderer,Notice,Platform,setIcon,type App} from 'obsidian';
import {clockForDocument,type TimerHandle} from '../shared/clock';
import {returnCursor} from '../shared/message-cursor';
import {errorText} from '../shared/values';
import {questionKey,type PendingQuestion,type Question,type QuestionDraft,type QuestionDrafts,type QuestionTarget} from './questions';
import type {QuestionController} from './question-controller';

export interface ComposerQuestionHost {
  drawerSlot:HTMLElement;
  footerSlot:HTMLElement;
  /** The host has its own close button at the end of the drawer header. */
  dismissInFooter?:boolean;
  input:HTMLTextAreaElement;
  app?:App;
  onStateChange():void;
  onFinished?(reason:'resolved'|'dismissed'):void;
  canStop?():boolean;
  stopDisabled?():boolean;
  onStop?():void;
  isActive?(target:EventTarget|null):boolean;
}

export interface ComposerQuestionOptions {
  notePath?:string;
  autoRefresh?:boolean;
  explicit?:boolean;
  onFinished?:(reason:'resolved'|'dismissed')=>void;
}

export const COMPOSER_TYPING_IDLE_MS=1500;

export function questionDraftCustomText(question:Question,draft?:QuestionDraft):string {
  if(question.allowCustomAnswer===false||draft?.mode==='options')return '';
  return draft?.text??'';
}

export function questionDraftSelected(question:Question,draft?:QuestionDraft):string[] {
  if(questionDraftCustomText(question,draft).trim().length>0)return [];
  const valid=new Set(question.options.map(option=>option.value??option.label));
  return [...new Set(draft?.selected??[])].filter(value=>valid.has(value));
}

export function isQuestionAnswered(question:Question,draft?:QuestionDraft):boolean {
  if(questionDraftCustomText(question,draft).trim().length>0)return true;
  return questionDraftSelected(question,draft).length>0;
}

export function areAllQuestionsAnswered(request:PendingQuestion,drafts:QuestionDrafts):boolean {
  return request.questions.length>0&&request.questions.every(question=>isQuestionAnswered(question,drafts[question.id]));
}

function isElementLike(target:EventTarget|null):target is HTMLElement {
  return Boolean(target&&typeof target==='object'&&'closest' in target);
}

function isEditableElement(target:EventTarget|null):boolean {
  if(!isElementLike(target))return false;
  const tag=target.tagName?.toUpperCase();
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return true;
  if(target.isContentEditable)return true;
  return Boolean(target.closest('[contenteditable="true"], .cm-content'));
}

function answerBoxShortcutDigit(event:KeyboardEvent,isMac:boolean):number {
  if(event.metaKey||event.shiftKey)return Number.NaN;
  const optionDigit=event.altKey&&!event.ctrlKey;
  const controlDigit=event.ctrlKey&&!event.altKey&&isMac;
  if(!optionDigit&&!controlDigit)return Number.NaN;
  if(optionDigit&&isMac&&/^[!-/:-~]$/.test(event.key))return Number.NaN;
  const codeMatch=/^Digit([1-9])$/.exec(event.code??'');
  if(codeMatch)return Number(codeMatch[1]);
  return /^[1-9]$/.test(event.key)?Number(event.key):Number.NaN;
}

interface DrawerDom {
  root:HTMLElement;
  toggleBtn:HTMLButtonElement;
  headerLabel:HTMLElement;
  collapsedSep:HTMLElement;
  collapsedSummary:HTMLElement;
  countEl:HTMLElement;
  chevronEl:HTMLElement;
  dismissBtn:HTMLButtonElement;
  scrollEl:HTMLElement;
  statusEl:HTMLElement;
  promptEl:HTMLElement;
  optionsEl:HTMLElement;
  optionRows:Array<{button:HTMLButtonElement;indicator:HTMLElement;kbd?:HTMLElement;value:string}>;
  backBtn:HTMLButtonElement;
  submitBtn:HTMLButtonElement;
  stopBtn?:HTMLButtonElement;
}

let questionPromptSequence=0;

export class ComposerQuestionPanel {
  private controller?:QuestionController;
  private target?:QuestionTarget;
  private targetKey='';
  private notePath?:string;
  private answeredHere=false;
  private onFinishedOverride?:(reason:'resolved'|'dismissed')=>void;
  private unsubscribe?:()=>void;
  private untrack?:()=>void;
  private active=false;
  private questionIndex=0;
  private collapsedQuestionId:string|null=null;
  private autoAdvanceTimer?:TimerHandle;
  private autoAdvanceDoc?:Document;
  private savedPrompt='';
  private savedPlaceholder='';
  private savedDisabled=false;
  private savedReadOnly=false;
  private signature='';
  private finishedForKey='';
  private dom?:DrawerDom;
  private boundDoc?:Document;
  private docKeydown?:(event:KeyboardEvent)=>void;
  private docFocus?:()=>void;
  private promptComponent?:Component;
  private promptRevision=0;
  private inSetTarget=false;
  private inputFocused=false;
  private composerContainer:HTMLElement|null=null;
  private composerPointerAt=-Infinity;
  private lastTypedAt=-Infinity;
  private typingIdleTimer?:TimerHandle;
  private typingIdleDoc?:Document;
  private deferredTarget?:{controller:QuestionController;target:QuestionTarget;options?:ComposerQuestionOptions};
  private readonly onInputFocus=()=>{this.inputFocused=true;};
  private readonly onComposerPointerDown=(event:Event)=>{
    if(event.target!==this.host.input)this.composerPointerAt=Date.now();
  };
  private readonly onInputBlur=(event:FocusEvent)=>{
    this.inputFocused=false;
    if(Date.now()-this.composerPointerAt<500||(isElementLike(event.relatedTarget)&&Boolean(this.host.drawerSlot.parentElement?.contains(event.relatedTarget)))){
      this.composerPointerAt=-Infinity;
      return;
    }
    this.releaseTypingGuard();
  };
  private readonly onInputTyped=()=>{
    if(this.active||!this.inputFocused&&!this.isInputFocused())return;
    this.lastTypedAt=Date.now();
    this.scheduleTypingIdle();
  };

  constructor(private host:ComposerQuestionHost){
    this.host.footerSlot.hidden=true;
    this.composerContainer=this.host.drawerSlot.parentElement;
    this.composerContainer?.addEventListener('pointerdown',this.onComposerPointerDown,true);
    this.host.input.addEventListener('focus',this.onInputFocus);
    this.host.input.addEventListener('blur',this.onInputBlur);
    this.host.input.addEventListener('input',this.onInputTyped);
  }

  get isActive(){return this.active;}
  get currentTarget(){return this.target;}
  get currentQuestionIndex(){return this.questionIndex;}

  private doc():Document {return this.host.drawerSlot.ownerDocument;}

  private isMac():boolean {
    if(typeof Platform!=='undefined'&&typeof Platform?.isMacOS==='boolean')return Platform.isMacOS;
    return /Mac|iPhone|iPad|iPod/i.test(this.doc().defaultView?.navigator?.userAgent??'');
  }

  private isInputFocused():boolean {
    const activeEl=this.doc().activeElement;
    return activeEl===this.host.input;
  }

  private shortcutPrefix():string {
    if(!this.isInputFocused())return '';
    return this.isMac()?'\u2325':'Alt+';
  }

  /** The draft message that the question replaced in the message box. */
  get prompt(){return this.savedPrompt;}

  setSavedPrompt(value:string){
    this.savedPrompt=value;
  }

  notifySend(){
    this.releaseTypingGuard();
  }

  rebindDocument(){
    if(!this.active)return;
    this.bindDocumentListeners();
  }

  syncStop(){
    if(!this.dom?.stopBtn)return;
    const visible=Boolean(this.host.canStop?.());
    this.dom.stopBtn.hidden=!visible;
    this.dom.stopBtn.disabled=Boolean(this.host.stopDisabled?.());
  }

  setTarget(controller?:QuestionController,target?:QuestionTarget,options?:ComposerQuestionOptions){
    if(this.inSetTarget)return;
    this.inSetTarget=true;
    try{
      if(!controller||!target){
        this.deferredTarget=undefined;
        if(this.active&&this.controller&&this.target&&(this.controller.isDismissed(this.target)||this.controller.view(this.target).status==='resolved')){
          this.inSetTarget=false;
          this.sync();
          return;
        }
        this.clear(true);
        return;
      }
      const nextKey=questionKey(target);
      if(this.active&&this.controller===controller&&this.targetKey===nextKey){
        if(options?.notePath!==undefined)this.notePath=options.notePath;
        if(options?.onFinished!==undefined)this.onFinishedOverride=options.onFinished;
        this.bindDocumentListeners();
        this.sync();
        return;
      }
      const remaining=this.lastTypedAt+COMPOSER_TYPING_IDLE_MS-Date.now();
      if(!options?.explicit&&remaining>0){
        this.deferredTarget={controller,target,options};
        if(this.typingIdleTimer===undefined)this.scheduleTypingIdle(remaining);
        return;
      }
      this.clearTypingIdle();
      this.lastTypedAt=-Infinity;
      this.deferredTarget=undefined;
      const wasActive=this.active;
      if(!wasActive){
        this.savedPrompt=this.host.input.value;
        this.savedPlaceholder=this.host.input.placeholder;
        this.savedDisabled=this.host.input.disabled;
        this.savedReadOnly=this.host.input.readOnly;
      }else{
        this.releaseTarget();
      }
      this.active=true;
      this.controller=controller;
      this.target=target;
      this.targetKey=nextKey;
      this.notePath=options?.notePath;
      this.onFinishedOverride=options?.onFinished;
      this.questionIndex=0;
      this.collapsedQuestionId=null;
      this.signature='';
      this.finishedForKey='';
      this.ensureDom();
      this.bindDocumentListeners();
      this.untrack=controller.track(target);
      this.unsubscribe=controller.subscribe(()=>this.sync());
      this.sync();
      if(!controller.view(target).request||options?.autoRefresh){
        void controller.refresh([target]);
      }
      if(!wasActive)this.host.onStateChange();
    }finally{
      this.inSetTarget=false;
    }
  }

  flushDrafts(){
    if(!this.controller)return;
    try{this.controller.flushDrafts();}catch(error){new Notice(errorText(error),8000);}
  }

  handleInput():boolean {
    if(!this.active||!this.controller||!this.target)return false;
    const view=this.controller.view(this.target),record=this.controller.record(this.target);
    const question=view.request?.questions[this.questionIndex];
    if(!question||question.allowCustomAnswer===false||record.command||view.status==='submitting')return true;
    this.clearAutoAdvance();
    const text=this.host.input.value;
    const existing=record.drafts[question.id];
    const nextDraft:QuestionDraft=text.trim().length>0
      ?{selected:[],text,mode:'custom'}
      :{selected:existing?.mode==='options'?existing.selected??[]:[],text,mode:existing?.mode==='options'&&existing.selected?.length?'options':'custom'};
    try{this.controller.draft(this.target,question.id,nextDraft);}catch(error){new Notice(errorText(error),8000);}
    this.sync();
    return true;
  }

  handleInputKeydown(event:KeyboardEvent):boolean {
    if(!this.active)return false;
    if(event.isComposing)return true;
    if(event.key==='Enter'&&!event.shiftKey){
      event.preventDefault();
      this.advanceOrSubmit();
      return true;
    }
    return false;
  }

  dispose(){
    this.composerContainer?.removeEventListener('pointerdown',this.onComposerPointerDown,true);
    this.composerContainer=null;
    this.composerPointerAt=-Infinity;
    this.host.input.removeEventListener('focus',this.onInputFocus);
    this.host.input.removeEventListener('blur',this.onInputBlur);
    this.host.input.removeEventListener('input',this.onInputTyped);
    this.clearTypingIdle();
    this.lastTypedAt=-Infinity;
    this.deferredTarget=undefined;
    this.clear(false);
  }

  private clearTypingIdle(){
    if(this.typingIdleTimer!==undefined){
      clockForDocument(this.typingIdleDoc??this.doc()).clearTimeout(this.typingIdleTimer);
      this.typingIdleTimer=undefined;
      this.typingIdleDoc=undefined;
    }
  }

  private scheduleTypingIdle(delay=COMPOSER_TYPING_IDLE_MS){
    this.clearTypingIdle();
    const doc=this.doc();
    this.typingIdleDoc=doc;
    this.typingIdleTimer=clockForDocument(doc).setTimeout(()=>{
      this.typingIdleTimer=undefined;
      this.typingIdleDoc=undefined;
      this.releaseTypingGuard();
    },delay);
  }

  private releaseTypingGuard(){
    this.clearTypingIdle();
    this.lastTypedAt=-Infinity;
    const deferred=this.deferredTarget;
    this.deferredTarget=undefined;
    if(deferred&&!this.active&&!deferred.controller.isDismissed(deferred.target)&&deferred.controller.view(deferred.target).status!=='resolved'){
      this.setTarget(deferred.controller,deferred.target,deferred.options);
    }
  }

  private clearAutoAdvance(){
    if(this.autoAdvanceTimer!==undefined){
      clockForDocument(this.autoAdvanceDoc??this.doc()).clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer=undefined;
      this.autoAdvanceDoc=undefined;
    }
  }

  private releaseTarget(){
    this.clearAutoAdvance();
    this.unsubscribe?.();this.unsubscribe=undefined;
    this.untrack?.();this.untrack=undefined;
    this.flushDrafts();
    this.promptComponent?.unload();this.promptComponent=undefined;
    this.promptRevision++;
  }

  private clear(restoreInput:boolean){
    const wasActive=this.active,answeredHere=this.answeredHere;
    this.answeredHere=false;
    this.releaseTarget();
    this.unbindDocumentListeners();
    this.active=false;
    this.controller=undefined;
    this.target=undefined;
    this.targetKey='';
    this.notePath=undefined;
    this.onFinishedOverride=undefined;
    this.questionIndex=0;
    this.collapsedQuestionId=null;
    this.signature='';
    this.dom=undefined;
    this.host.drawerSlot.empty();
    this.host.footerSlot.empty();
    this.host.footerSlot.hidden=true;
    if(wasActive&&restoreInput){
      this.host.input.value=this.savedPrompt;
      this.host.input.placeholder=this.savedPlaceholder;
      this.host.input.disabled=this.savedDisabled;
      this.host.input.readOnly=this.savedReadOnly;
      this.host.onStateChange();
      const area=this.host.drawerSlot.parentElement;
      if(answeredHere&&area)returnCursor(area,this.host.input);
    }
  }

  private ensureDom(){
    if(this.dom)return;
    this.host.drawerSlot.empty();
    this.host.footerSlot.empty();
    this.host.footerSlot.hidden=false;

    const root=this.host.drawerSlot.createDiv({cls:'t3-question-drawer',attr:{'data-composer-banner-surface':'attached'}});
    const headerRow=root.createDiv({cls:'t3-question-drawer-header'});
    const toggleBtn=headerRow.createEl('button',{cls:'clickable-icon t3-question-drawer-toggle',attr:{type:'button','aria-expanded':'true','data-pending-user-input-toggle':'expanded'}});
    const headerContent=toggleBtn.createSpan({cls:'t3-question-drawer-header-content'});
    const headerLabel=headerContent.createSpan({cls:'t3-question-drawer-title'});
    const collapsedSep=headerContent.createSpan({cls:'t3-question-drawer-sep',text:'·',attr:{'aria-hidden':'true'}});
    collapsedSep.hidden=true;
    const collapsedSummary=headerContent.createSpan({cls:'t3-question-drawer-summary'});
    collapsedSummary.hidden=true;
    const headerMeta=toggleBtn.createSpan({cls:'t3-question-drawer-meta'});
    const countEl=headerMeta.createSpan({cls:'t3-question-drawer-count'});
    countEl.hidden=true;
    const chevronEl=headerMeta.createSpan({cls:'t3-question-drawer-chevron',attr:{'aria-hidden':'true'}});
    setIcon(chevronEl,'chevron-down');

    toggleBtn.addEventListener('click',()=>{
      const activeQuestion=this.activeQuestion();
      if(!activeQuestion)return;
      this.clearAutoAdvance();
      this.collapsedQuestionId=this.collapsedQuestionId===activeQuestion.id?null:activeQuestion.id;
      this.sync();
    });

    const {dismissInFooter,footerSlot}=this.host;
    const dismissBtn=(dismissInFooter?footerSlot:headerRow).createEl('button',{cls:dismissInFooter?'clickable-icon t3-question-back':'clickable-icon t3-question-dismiss',attr:{type:'button','aria-label':'Dismiss question without answering',title:'Dismiss question without answering','data-pending-user-input-dismiss':'true'}});
    if(dismissInFooter)dismissBtn.textContent='Dismiss';else setIcon(dismissBtn,'x');
    dismissBtn.hidden=true;
    dismissBtn.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      this.submit(true);
    });

    const scrollEl=root.createDiv({cls:'t3-question-drawer-scroll'});
    const bodyEl=scrollEl.createDiv({cls:'t3-question-drawer-body'});
    const statusEl=bodyEl.createDiv({cls:'t3-question-drawer-status',attr:{role:'status','aria-live':'polite'}});
    statusEl.hidden=true;
    const promptId=`t3-question-prompt-${++questionPromptSequence}`;
    const promptEl=bodyEl.createDiv({cls:'t3-question-drawer-prompt',attr:{id:promptId}});
    const optionsEl=bodyEl.createDiv({cls:'t3-question-options',attr:{role:'group','aria-labelledby':promptId}});

    const backBtn=this.host.footerSlot.createEl('button',{cls:'clickable-icon t3-question-back is-icon',attr:{type:'button','aria-label':'Previous question'}});
    setIcon(backBtn,'chevron-left');
    backBtn.hidden=true;
    backBtn.addEventListener('click',()=>{
      if(this.questionIndex>0)this.navigate(this.questionIndex-1);
      // The first question hides this button. The focus stays in the composer for its keys.
      if(backBtn.hidden&&!submitBtn.disabled)submitBtn.focus({preventScroll:true});
    });

    const submitBtn=this.host.footerSlot.createEl('button',{cls:'clickable-icon t3-question-submit',text:'Submit',attr:{type:'button'}});
    submitBtn.addEventListener('click',()=>{this.advanceOrSubmit();});

    let stopBtn:HTMLButtonElement|undefined;
    if(this.host.onStop){
      stopBtn=this.host.footerSlot.createEl('button',{cls:'clickable-icon t3-question-stop',attr:{type:'button','aria-label':'Stop response',title:'Stop response'}});
      setIcon(stopBtn,'square');
      stopBtn.hidden=true;
      stopBtn.addEventListener('click',()=>{this.host.onStop?.();});
    }

    this.dom={root,toggleBtn,headerLabel,collapsedSep,collapsedSummary,countEl,chevronEl,dismissBtn,scrollEl,statusEl,promptEl,optionsEl,optionRows:[],backBtn,submitBtn,stopBtn};
  }

  private bindDocumentListeners(){
    const doc=this.doc();
    if(this.boundDoc===doc)return;
    this.unbindDocumentListeners();
    this.boundDoc=doc;
    this.docFocus=()=>{this.updateShortcutBadges();};
    this.docKeydown=event=>{this.handleDocumentKeydown(event);};
    doc.addEventListener('focusin',this.docFocus);
    doc.addEventListener('focusout',this.docFocus);
    doc.addEventListener('keydown',this.docKeydown);
  }

  private unbindDocumentListeners(){
    if(!this.boundDoc)return;
    if(this.docFocus){
      this.boundDoc.removeEventListener('focusin',this.docFocus);
      this.boundDoc.removeEventListener('focusout',this.docFocus);
    }
    if(this.docKeydown)this.boundDoc.removeEventListener('keydown',this.docKeydown);
    this.boundDoc=undefined;
    this.docFocus=undefined;
    this.docKeydown=undefined;
  }

  private activeQuestion():Question|undefined {
    if(!this.controller||!this.target)return;
    const questions=this.controller.view(this.target).request?.questions??[];
    return questions[this.questionIndex];
  }

  private updateShortcutBadges(){
    if(!this.dom)return;
    const prefix=this.shortcutPrefix();
    for(const [index,row] of this.dom.optionRows.entries()){
      if(row.kbd)row.kbd.textContent=`${prefix}${index+1}`;
    }
  }

  private isDrawerVisible():boolean {
    if(!this.dom||!this.host.drawerSlot.isConnected||!this.dom.root.isConnected)return false;
    if(this.dom.scrollEl.hidden)return false;
    const view=this.doc().defaultView;
    for(let el:HTMLElement|null=this.dom.root;el;el=el.parentElement){
      if(el.hidden)return false;
      if(el.style?.display==='none'||el.style?.visibility==='hidden')return false;
      if(view&&typeof view.getComputedStyle==='function'){
        const style=view.getComputedStyle(el);
        if(style&&(style.display==='none'||style.visibility==='hidden'))return false;
      }
    }
    if(typeof this.dom.root.getClientRects==='function'&&this.dom.root.getClientRects().length===0)return false;
    return true;
  }

  private handleDocumentKeydown(event:KeyboardEvent){
    if(!this.active||!this.controller||!this.target||!this.dom)return;
    if(event.defaultPrevented||event.isComposing||event.repeat)return;
    if(!this.isDrawerVisible())return;
    if(this.host.isActive&&!this.host.isActive(event.target))return;
    const view=this.controller.view(this.target),record=this.controller.record(this.target);
    const question=view.request?.questions[this.questionIndex];
    if(!question||!question.options.length)return;
    if(this.collapsedQuestionId===question.id)return;
    if(record.command||view.status==='submitting')return;

    const target=event.target;
    let digit:number;
    if(target===this.host.input){
      digit=answerBoxShortcutDigit(event,this.isMac());
    }else{
      if(event.metaKey||event.ctrlKey||event.altKey)return;
      if(isEditableElement(target))return;
      if(isElementLike(target)){
        const popup=target.closest('[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"]');
        if(popup&&!popup.contains(this.host.drawerSlot))return;
      }
      // If a foreground note-tab composer holds its own question drawer, let it own bare digit shortcuts.
      const foregroundDrawer=this.doc().querySelector('.send-to-t3-tab-panel .t3-question-drawer');
      if(foregroundDrawer&&foregroundDrawer!==this.dom.root)return;
      digit=/^[1-9]$/.test(event.key)?Number(event.key):Number.NaN;
    }

    if(Number.isNaN(digit)||digit<1||digit>9)return;
    const option=question.options[digit-1];
    if(!option)return;
    event.preventDefault();
    this.selectOption(question.id,option.value??option.label);
  }

  private selectOption(questionId:string,optionValue:string){
    if(!this.active||!this.controller||!this.target)return;
    const view=this.controller.view(this.target),record=this.controller.record(this.target);
    if(record.command||!view.request||view.status==='submitting')return;
    const question=view.request.questions[this.questionIndex];
    if(!question||question.id!==questionId)return;

    const existing=questionDraftSelected(question,record.drafts[question.id]);
    let nextSelected:string[];
    if(question.multiSelect){
      nextSelected=existing.includes(optionValue)?existing.filter(value=>value!==optionValue):[...existing,optionValue];
    }else{
      nextSelected=[optionValue];
    }
    try{
      this.controller.draft(this.target,question.id,{selected:nextSelected,text:'',mode:'options'});
    }catch(error){
      new Notice(errorText(error),8000);
      return;
    }
    if(this.host.input.value!==''){
      this.host.input.value='';
    }
    this.sync();

    if(question.multiSelect)return;
    this.clearAutoAdvance();
    const doc=this.doc();
    this.autoAdvanceDoc=doc;
    this.autoAdvanceTimer=clockForDocument(doc).setTimeout(()=>{
      this.autoAdvanceTimer=undefined;
      this.autoAdvanceDoc=undefined;
      const hadFocus=this.dom?.optionsEl.contains(doc.activeElement)??false;
      const prevIndex=this.questionIndex;
      this.advanceOrSubmit();
      if(hadFocus&&this.dom&&this.questionIndex!==prevIndex&&!this.dom.optionsEl.contains(doc.activeElement)){
        const targetButton=this.dom.optionsEl.querySelector<HTMLElement>('[aria-pressed="true"]')??this.dom.optionsEl.querySelector<HTMLElement>('button');
        targetButton?.focus?.();
      }
    },200);
  }

  private navigate(index:number){
    if(!this.active||!this.controller||!this.target)return;
    const questions=this.controller.view(this.target).request?.questions??[];
    if(!questions.length)return;
    this.clearAutoAdvance();
    const clamped=Math.max(0,Math.min(index,questions.length-1));
    if(clamped===this.questionIndex)return;
    this.questionIndex=clamped;
    this.sync();
  }

  private advanceOrSubmit(){
    if(!this.active||!this.controller||!this.target)return;
    const view=this.controller.view(this.target),record=this.controller.record(this.target);
    if(!view.request||['loading','resolved','unavailable','submitting'].includes(view.status))return;
    if(record.command){
      this.submit(false);
      return;
    }
    const questions=view.request.questions;
    const activeQuestion=questions[this.questionIndex];
    if(!activeQuestion)return;
    const isLast=this.questionIndex>=questions.length-1;
    if(!isLast){
      if(isQuestionAnswered(activeQuestion,record.drafts[activeQuestion.id])){
        this.navigate(this.questionIndex+1);
      }
      return;
    }
    if(areAllQuestionsAnswered(view.request,record.drafts)){
      this.submit(false);
    }
  }

  private submit(dismiss:boolean){
    if(!this.active||!this.controller||!this.target)return;
    this.clearAutoAdvance();
    const {activeElement}=this.doc();
    // The controls are locked during the submission, and a locked control loses the focus.
    this.answeredHere=[this.host.input,this.host.drawerSlot,this.host.footerSlot].some(el=>el.contains(activeElement));
    const controller=this.controller,target=this.target,notePath=this.notePath;
    void controller.submit(target,dismiss,notePath).catch(error=>{
      new Notice(errorText(error),8000);
      if(this.active&&this.targetKey===questionKey(target))this.sync();
    });
  }

  private renderPrompt(question:Question){
    if(!this.dom)return;
    this.promptComponent?.unload();this.promptComponent=undefined;
    const revision=++this.promptRevision;
    const promptEl=this.dom.promptEl;
    promptEl.empty();
    promptEl.textContent=question.question;
    if(this.host.app&&typeof MarkdownRenderer?.render==='function'&&/[`*_[\]#>\n-]/.test(question.question)){
      const staged=promptEl.cloneNode(false) as HTMLElement;
      const component=typeof Component==='function'?new Component():undefined;
      if(!component)return;
      this.promptComponent=component;
      void MarkdownRenderer.render(this.host.app,question.question,staged,this.notePath??'',component).then(()=>{
        if(!this.active||this.promptRevision!==revision||!promptEl.isConnected)return;
        promptEl.replaceChildren(...Array.from(staged.childNodes));
      }).catch(()=>{/* Plain text is already rendered. */});
    }
  }

  private rebuildOptions(question:Question){
    if(!this.dom)return;
    this.dom.optionsEl.empty();
    this.dom.optionRows=[];
    const prefix=this.shortcutPrefix();
    for(const [index,option] of question.options.entries()){
      const value=option.value??option.label;
      const button=this.dom.optionsEl.createEl('button',{cls:'clickable-icon t3-question-option',attr:{type:'button','aria-pressed':'false'}});
      const indicatorSlot=button.createSpan({cls:'t3-question-option-indicator',attr:{'aria-hidden':'true'}});
      const indicator=indicatorSlot.createSpan({cls:question.multiSelect?'t3-question-checkbox':'t3-question-radio'});
      if(question.multiSelect){
        const check=indicator.createSpan({cls:'t3-question-checkbox-mark'});
        setIcon(check,'check');
      }
      const copy=button.createDiv({cls:'t3-question-option-copy'});
      copy.createSpan({cls:'t3-question-option-label',text:option.label});
      if(option.description&&option.description!==option.label){
        copy.createSpan({cls:'t3-question-option-description',text:option.description});
      }
      let kbd:HTMLElement|undefined;
      if(index<9){
        const kbdSlot=button.createSpan({cls:'t3-question-option-shortcut'});
        kbd=kbdSlot.createEl('kbd',{cls:'t3-question-kbd',text:`${prefix}${index+1}`});
      }
      button.addEventListener('click',()=>{this.selectOption(question.id,value);});
      this.dom.optionRows.push({button,indicator,kbd,value});
    }
    this.dom.optionsEl.hidden=question.options.length===0;
  }

  private sync(){
    if(!this.active||!this.controller||!this.target||!this.dom)return;
    this.bindDocumentListeners();
    const view=this.controller.view(this.target),record=this.controller.record(this.target);
    if(this.controller.isDismissed(this.target)){
      if(this.finishedForKey!==this.targetKey){
        this.finishedForKey=this.targetKey;
        const override=this.onFinishedOverride;
        new Notice('T3 question dismissed.');
        this.clear(true);
        if(override)override('dismissed');
        else this.host.onFinished?.('dismissed');
      }
      return;
    }
    if(view.status==='resolved'){
      if(this.finishedForKey!==this.targetKey){
        this.finishedForKey=this.targetKey;
        const override=this.onFinishedOverride;
        new Notice('T3 question resolved.');
        this.clear(true);
        if(override)override('resolved');
        else this.host.onFinished?.('resolved');
      }
      return;
    }

    const questions=view.request?.questions??[];
    if(questions.length>0&&this.questionIndex>=questions.length){
      this.questionIndex=questions.length-1;
    }
    const activeQuestion=questions[this.questionIndex];
    const locked=Boolean(record.command)||!view.request||view.status==='submitting';
    if(locked||!activeQuestion)this.clearAutoAdvance();

    const wasLoading=this.signature===`${this.targetKey}:loading`;
    const nextSignature=activeQuestion?`${this.targetKey}:${this.questionIndex}:${JSON.stringify(activeQuestion)}`:`${this.targetKey}:loading`;
    const draft=activeQuestion?record.drafts[activeQuestion.id]:undefined;
    if(nextSignature!==this.signature){
      this.clearAutoAdvance();
      this.signature=nextSignature;
      this.dom.scrollEl.scrollTop=0;
      if(activeQuestion){
        this.renderPrompt(activeQuestion);
        this.rebuildOptions(activeQuestion);
        const expected=questionDraftCustomText(activeQuestion,draft);
        if(this.host.input.value!==expected)this.host.input.value=expected;
      }else{
        this.dom.promptEl.empty();
        this.dom.optionsEl.empty();
        this.dom.optionsEl.hidden=true;
        this.dom.optionRows=[];
      }
    }

    const isCollapsed=Boolean(activeQuestion&&this.collapsedQuestionId===activeQuestion.id);
    this.dom.toggleBtn.setAttribute('aria-expanded',String(!isCollapsed));
    this.dom.toggleBtn.setAttribute('data-pending-user-input-toggle',isCollapsed?'collapsed':'expanded');
    this.dom.toggleBtn.title=isCollapsed?'Show the question and its options':'Hide the question and its options';
    this.dom.headerLabel.textContent=activeQuestion?.header??'Question';
    this.dom.headerLabel.classList.toggle('is-collapsed',isCollapsed);
    this.dom.collapsedSep.hidden=!isCollapsed||!activeQuestion;
    this.dom.collapsedSummary.hidden=!isCollapsed||!activeQuestion;
    this.dom.collapsedSummary.textContent=isCollapsed&&activeQuestion?activeQuestion.question:'';
    this.dom.countEl.hidden=questions.length<=1;
    this.dom.countEl.textContent=questions.length>1?`${this.questionIndex+1}/${questions.length}`:'';
    this.dom.chevronEl.classList.toggle('is-collapsed',isCollapsed);
    this.dom.dismissBtn.hidden=view.request?.responseMode!=='message';
    this.dom.dismissBtn.disabled=view.status==='submitting';
    this.dom.scrollEl.hidden=isCollapsed;

    const shortcutCount=activeQuestion&&!locked&&!isCollapsed?Math.min(activeQuestion.options.length,9):0;
    if(shortcutCount>0)this.dom.root.setAttribute('data-pending-user-input-options',String(shortcutCount));
    else this.dom.root.removeAttribute('data-pending-user-input-options');

    const statusText=view.status==='submitting'
      ?(view.accepted?'Answer sent. Waiting for T3 to continue.':'Submitting…')
      :view.status==='error'||view.status==='unavailable'
        ?(view.detail??'Refresh this question before answering.')
        :!view.request
          ?'Loading question…'
          :'';
    this.dom.statusEl.hidden=!statusText;
    this.dom.statusEl.textContent=statusText;
    this.dom.statusEl.classList.toggle('is-error',view.status==='error');

    const selected=activeQuestion?questionDraftSelected(activeQuestion,draft):[];
    const prefix=this.shortcutPrefix();
    for(const [index,row] of this.dom.optionRows.entries()){
      const isSelected=selected.includes(row.value);
      row.button.setAttribute('aria-pressed',String(isSelected));
      row.button.classList.toggle('is-selected',isSelected);
      row.button.disabled=locked;
      row.indicator.classList.toggle('is-checked',isSelected);
      if(row.kbd)row.kbd.textContent=`${prefix}${index+1}`;
    }

    const customAllowed=activeQuestion?activeQuestion.allowCustomAnswer!==false:false;
    this.host.input.disabled=locked||!customAllowed;
    this.host.input.readOnly=locked||!customAllowed;
    this.host.input.placeholder=!activeQuestion
      ?'Loading question…'
      :!customAllowed
        ?'Choose an option above'
        :activeQuestion.options.length===0
          ?'Type your answer...'
          :activeQuestion.multiSelect
            ?'Add a custom answer...'
            :'Type your own answer...';
    if(!customAllowed&&this.host.input.value!=='')this.host.input.value='';

    const isLast=questions.length<=1||this.questionIndex>=questions.length-1;
    const currentAnswered=activeQuestion?isQuestionAnswered(activeQuestion,draft):false;
    const allAnswered=view.request?areAllQuestionsAnswered(view.request,record.drafts):false;
    this.dom.backBtn.hidden=this.questionIndex===0;
    this.dom.backBtn.disabled=locked;
    const submitLabel=view.status==='submitting'
      ?(view.accepted?'Answer sent':'Submitting…')
      :record.command
        ?'Retry answer'
        :isLast
          ?'Submit'
          :'Next';
    this.dom.submitBtn.textContent=submitLabel;
    this.dom.submitBtn.setAttribute('aria-label',
      view.status==='submitting'?submitLabel
        :record.command?'Retry saved answer'
          :isLast?(questions.length>1?'Submit answers':'Submit answer')
            :'Next question');
    this.dom.submitBtn.disabled=!view.request
      ||['loading','resolved','unavailable','submitting'].includes(view.status)
      ||(!record.command&&(isLast?!allAnswered:!currentAnswered));
    this.syncStop();

    if(wasLoading&&activeQuestion&&!locked){
      const activeEl=this.doc().activeElement;
      const container=this.host.drawerSlot.parentElement;
      if(activeEl&&container?.contains(activeEl)){
        if(!this.host.input.disabled)this.host.input.focus({preventScroll:true});
        else this.dom.optionRows[0]?.button.focus({preventScroll:true});
      }
    }

    if(!this.inSetTarget)this.host.onStateChange();
  }
}
