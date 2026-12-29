import {clockForDocument} from '../shared/clock';
import type {InlineThreadState} from '../conversations/inline-thread';
import {currentTurn} from '../conversations/inline-delegation';
import {reconcileResponseDOM} from './response-dom';
import {setupDuration} from '../projects/worktree-setup';
import {observeDocumentChanges,pluginMarkupIn,PROGRESS_FOLD,isProgressFold,isThoughtFold,type DomBatch,type ElementTest} from '../ui/dom-changes';

const has=(element:Element,name:string)=>element.classList.contains(name);
// Each selector below has an equivalent test for scoped passes, which
// classify the plugin markup of changed subtrees instead of querying again.
const LEGACY_TOOL:[string,ElementTest]=['details.send-to-t3-tool',element=>element.tagName==='DETAILS'&&has(element,'send-to-t3-tool')];
const TIMERS:[string,ElementTest]=['[data-t3-setup-start], .send-to-t3-run-timer[data-t3-start]',element=>element.hasAttribute('data-t3-setup-start')||has(element,'send-to-t3-run-timer')&&element.hasAttribute('data-t3-start')];
const TIMES:[string,ElementTest]=['.send-to-t3-thought-time[data-t3-thought-at], .send-to-t3-notification-time[data-t3-notification-at]',element=>has(element,'send-to-t3-thought-time')&&element.hasAttribute('data-t3-thought-at')||has(element,'send-to-t3-notification-time')&&element.hasAttribute('data-t3-notification-at')];
const FOLDS:Array<[string,ElementTest]>=[[PROGRESS_FOLD,isProgressFold],['.callout[data-callout="t3-thought"]',isThoughtFold]];
const isHistory=(element:Element)=>has(element,'send-to-t3-response-history');
const GROUPS:[string,ElementTest]=['details[data-t3-tool-group]:not(.send-to-t3-response-history), details[data-t3-answer-id], details[data-t3-tasks-id], details[data-t3-plan-id], div[data-t3-worktree-setup]',element=>element.tagName==='DETAILS'&&(!isHistory(element)&&element.hasAttribute('data-t3-tool-group')||element.hasAttribute('data-t3-answer-id')||element.hasAttribute('data-t3-tasks-id')||element.hasAttribute('data-t3-plan-id'))||element.tagName==='DIV'&&element.hasAttribute('data-t3-worktree-setup')];
const ICONS:[string,ElementTest]=['[data-t3-tool-icon]',element=>element.hasAttribute('data-t3-tool-icon')];
const foldOrThought:ElementTest=element=>isProgressFold(element)||isThoughtFold(element);

export type IntermediateMode='remove'|'keep'|'collapse';
export type FinalAnswerFormat='formatted'|'raw-markdown';
/** Resolve legacy preferences without changing immutable response requests. */
export function finalAnswerFormat(value:unknown):FinalAnswerFormat {
  return value==='formatted'?'formatted':'raw-markdown';
}
/** Old saved responses keep their original boolean preference. */
export function intermediateMode(value:unknown,legacy?:boolean):IntermediateMode {
  return value==='collapse'||value==='keep'||value==='remove'?value:value===true||legacy===true?'keep':'remove';
}
export interface RunTiming {startedAt:string;finishedAt?:string}
export function elapsedRun(timing:RunTiming,now=Date.now()):string {
  const start=Date.parse(timing.startedAt),end=timing.finishedAt?Date.parse(timing.finishedAt):now;
  const seconds=Number.isFinite(start)&&Number.isFinite(end)?Math.max(0,Math.floor((end-start)/1000)):0;
  if(seconds<60)return `${seconds}s`;
  return [Math.floor(seconds/3600)?`${Math.floor(seconds/3600)}h`:'',Math.floor(seconds/60)%60?`${Math.floor(seconds/60)%60}m`:'',seconds%60?`${seconds%60}s`:''].filter(Boolean).join(' ');
}
export function runTimer(timing:RunTiming):string {
  const start=Date.parse(timing.startedAt),end=Date.parse(timing.finishedAt??'');
  if(!Number.isFinite(start))return '';
  // Active Markdown bytes never depend on the clock. Each client updates its
  // own DOM; terminal timestamps freeze both Markdown and the displayed timer.
  return `<span class="send-to-t3-run-timer" data-t3-start="${start}"${Number.isFinite(end)?` data-t3-end="${end}"`:''} aria-label="Elapsed run time">${elapsedRun(timing, start)}</span>`;
}
export function completionTime(state:InlineThreadState,turnId:string):string {
  const turn=currentTurn(state,turnId);
  const completedAt=turn?.completedAt;
  return completedAt&&Number.isFinite(Date.parse(completedAt))?completedAt:new Date().toISOString();
}

/** Native callouts give editor, reading view and mobile the same bounded fold.
 * Retain explicit user choices when streaming replaces a callout's DOM. */
export function installResponsePresentation(root:Document,icon?:(element:HTMLElement,name:string)=>void):()=>void {
  const {setInterval,clearInterval}=clockForDocument(root);
  const openActivity=(event:Event)=>{
    const button=(event.target as Element)?.closest?.<HTMLElement>('[data-t3-open-tool-group]');if(!button)return;
    const id=decodeURIComponent(button.dataset.t3OpenToolGroup??'');
    const container=button.closest('.workspace-leaf-content')??root;
    const group=Array.from(container.querySelectorAll<HTMLDetailsElement>('details[data-t3-tool-group]:not(.send-to-t3-response-history)')).find(group=>group.dataset.t3ToolGroup===id);
    if(!group)return;
    event.preventDefault();group.open=true;
    for(let parent=group.parentElement;parent;parent=parent.parentElement){
      if(parent.matches('details'))parent.setAttribute('open','');
      if(parent.matches('.callout.is-collapsed'))parent.querySelector<HTMLElement>(':scope > .callout-title')?.click();
    }
    group.scrollIntoView({block:'nearest'});
  };
  root.addEventListener('click',openActivity);
  const choices=new WeakMap<Element,Map<string,boolean>>();
  const retained=new WeakMap<Element,Map<string,HTMLElement>>();
  const retainedTools=new WeakMap<Element,Map<string,HTMLElement>>();
  const toolChoices=new WeakMap<Element,Map<string,boolean>>();
  // A rendered element stays in its pane; recheck containment, not selectors.
  const owners=new WeakMap<Element,Element>();
  const owner=(element:Element)=>{
    const cached=owners.get(element);if(cached?.contains(element))return cached;
    const found=element.closest('.workspace-leaf-content')??root.documentElement;
    if(found!==root.documentElement)owners.set(element,found);else owners.delete(element);
    return found;
  };
  const detailSelector='details[data-t3-tool-group]:not(.send-to-t3-response-history), details[data-t3-tool-key], details[data-t3-answer-id], details[data-t3-tasks-id], details[data-t3-plan-id]';
  const detailId=(element:Element)=>(isHistory(element)?undefined:element.getAttribute('data-t3-tool-group'))??element.getAttribute('data-t3-tool-key')??(element.hasAttribute('data-t3-worktree-setup')?`setup:${element.getAttribute('data-t3-worktree-setup')}`:element.hasAttribute('data-t3-answer-id')?`answer:${element.getAttribute('data-t3-answer-id')}`:element.hasAttribute('data-t3-tasks-id')?`tasks:${element.getAttribute('data-t3-tasks-id')}`:element.hasAttribute('data-t3-plan-id')?`plan:${element.getAttribute('data-t3-plan-id')}`:undefined);
  const key=(element:Element)=>element.querySelector<HTMLElement>('.send-to-t3-fold-key')?.dataset.t3Fold;
  const title=(element:Element)=>element.querySelector<HTMLElement>(':scope > .callout-title');
  const seen=new WeakMap<Element,{heading:HTMLElement;key:string|undefined}>();
  const watched=new Set<Element>(),aligned=new Set<HTMLElement>();
  let restoring=false,queued=false,disposed=false;
  const liveTimers=new Set<HTMLElement>();
  let timerTick:ReturnType<typeof setInterval>|undefined;
  const stopTimers=()=>{if(timerTick!==undefined){clearInterval(timerTick);timerTick=undefined;}};
  // Read the timer's current attributes on every update. Native reconciliation
  // can add an end time to a retained element in place.
  const timerText=(timer:HTMLElement):{text:string;live:boolean}|undefined=>{
    const attribute=(name:string)=>timer.getAttribute(name)??undefined;
    if(timer.hasAttribute('data-t3-setup-start')){
      const start=Number(attribute('data-t3-setup-start')),end=attribute('data-t3-setup-end');
      if(!Number.isFinite(start))return;
      return {text:setupDuration((end!==undefined&&Number.isFinite(Number(end))?Number(end):Date.now())-start),live:!end};
    }
    const start=Number(attribute('data-t3-start')),end=attribute('data-t3-end');
    if(!Number.isFinite(start))return;
    return {text:elapsedRun({startedAt:new Date(start).toISOString(),...(end&&Number.isFinite(Number(end))?{finishedAt:new Date(Number(end)).toISOString()}:{})}),live:!end};
  };
  const updateTimer=(timer:HTMLElement)=>{
    const state=timerText(timer);
    if(state&&timer.textContent!==state.text)timer.textContent=state.text;
    if(state?.live)liveTimers.add(timer);else liveTimers.delete(timer);
  };
  const updateTimers=()=>{
    for(const element of liveTimers){
      if(!element.isConnected){liveTimers.delete(element);continue;}
      updateTimer(element);
    }
    if(!liveTimers.size)stopTimers();
  };
  // A full pass rescans the document. Otherwise only added subtrees and folds
  // whose children changed are processed; scrolling mounts them in turn.
  let full=true;const scopes=new Set<Element>();
  const refresh=()=>{
    queued=false;if(disposed)return;
    const everything=full,scoped=[...scopes];full=false;scopes.clear();
    // Restructuring below (legacy replacement, retained swaps) invalidates
    // the scoped markup list; it is then collected again.
    let markup:Element[]|undefined;
    const select=<T extends Element>([selector,test]:[string,ElementTest]):T[]=>{
      if(everything)return Array.from(root.querySelectorAll<T>(selector));
      if(!markup){const found=new Set<Element>();for(const scope of scoped)if(scope.isConnected)for(const element of pluginMarkupIn(scope))found.add(element);markup=[...found];}
      return markup.filter(element=>element.isConnected&&test(element)) as T[];
    };
    // Old notes keep their exact canonical bytes. Remove legacy tool detail
    // controls only from the rendered view, including lazily mounted history.
    for(const details of select<HTMLDetailsElement>(LEGACY_TOOL)){markup=undefined;
      const row=root.win.createDiv();
      for(const attribute of Array.from(details.attributes))row.setAttribute(attribute.name,attribute.value);
      const summary=details.querySelector(':scope > summary');
      if(summary)row.append(...Array.from(summary.childNodes));
      details.replaceWith(row);if(!everything)scoped.push(row);
    }
    const layout=new Set<Element>(),actionsInUse=new Set<HTMLElement>(),align:Array<{actions:HTMLElement;heading:HTMLElement;block:HTMLElement}>=[];
    if(everything)liveTimers.clear();
    for(const timer of select<HTMLElement>(TIMERS))updateTimer(timer);
    if(liveTimers.size&&timerTick===undefined)timerTick=setInterval(updateTimers,1000);
    else if(!liveTimers.size)stopTimers();
    for(const time of select<HTMLElement>(TIMES)){
      const at=Number(time.dataset.t3ThoughtAt??time.dataset.t3NotificationAt);if(!Number.isFinite(at))continue;
      const date=new Date(at),text=date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
      if(time.textContent!==text)time.textContent=text;
      time.title=date.toLocaleString();
    }
    // Reconcile the outer history before finding its nested thought folds.
    for(const kind of FOLDS)for(let fold of select<HTMLElement>(kind)){
      const id=key(fold),container=owner(fold);
      const thought=id?.startsWith('thought:');
      // Reconcile before the next paint. Only active responses retain ordinary
      // Markdown nodes; native embeds keep their fresh render children.
      if(id?.endsWith(':active')&&fold.isConnected){
        const surface=fold.closest('.cm-content, .markdown-preview-view')??container;
        let cache=retained.get(surface);if(!cache){cache=new Map();retained.set(surface,cache);}
        const previous=cache.get(id);
        if(previous&&previous!==fold&&!previous.isConnected){
          const oldTitle=title(previous),newTitle=title(fold),oldContent=previous.querySelector(':scope > .callout-content'),newContent=fold.querySelector(':scope > .callout-content');
          if(oldTitle&&newTitle&&oldContent&&newContent){
            reconcileResponseDOM(oldTitle,newTitle);reconcileResponseDOM(oldContent,newContent);
            fold.replaceWith(previous);fold=previous;markup=undefined;if(!everything)scoped.push(previous);
          }
        }
        cache.set(id,fold);if(cache.size>64)cache.delete(cache.keys().next().value!);
      }
      const heading=title(fold);if(!heading)continue;
      if(thought&&icon){const glyph=heading.querySelector<HTMLElement>(':scope > .callout-icon');if(glyph&&!glyph.querySelector('.lucide-brain'))icon(glyph,'brain');}
      heading.setAttribute('role','heading');heading.setAttribute('aria-level','6');
      heading.setAttribute('aria-expanded',String(!fold.classList.contains('is-collapsed')));
      if(id?.endsWith(':active')||thought){
        const choice=id?choices.get(container)?.get(id):undefined;
        if(choice!==undefined)fold.classList.toggle('is-collapsed',!choice);
        const collapsed=fold.classList.contains('is-collapsed');
        heading.setAttribute('aria-expanded',String(!collapsed));
        fold.querySelector('.callout-fold')?.classList.toggle('is-collapsed',collapsed);
        const content=fold.querySelector<HTMLElement>(':scope > .callout-content');
        if(content){content.style.display=collapsed?'none':'';content.style.removeProperty('height');}
      }
      // Native callout titles support pointer input. Also offer keyboard input
      // without changing note bytes or Obsidian's native fold implementation.
      heading.tabIndex=0;
      const block=fold.closest<HTMLElement>('.cm-embed-block');
      // Native callouts live inside a markdown-rendered wrapper. Only the
      // outer callout owns this widget's action; nested examples do not.
      // Generated streams own their toolbar and its alignment. Measure other
      // native actions after this pass's writes, in one batch.
      const actions=block?.querySelector('.callout')===fold?block.querySelector<HTMLElement>(':scope > .embed-actions'):undefined;
      if(actions?.querySelector('.edit-block-button')&&!actions.classList.contains('send-to-t3-stream-actions')&&!heading.querySelector('.send-to-t3-fold-key, .send-to-t3-inline-spinner'))align.push({actions,heading,block:block!});
      const previous=seen.get(fold),fresh=previous?.heading!==heading||previous?.key!==id;
      seen.set(fold,{heading,key:id});
      const expanded=id?(choices.get(owner(fold))?.get(id)??(thought||id.endsWith(':complete')?false:id.endsWith(':active')?true:undefined)):undefined;
      // Restore only newly rendered titles. Native transitions mutate their
      // own DOM; repeatedly clicking a retained/hidden clone can starve both
      // the transition and the editor. Mark it before dispatching the click.
      if(fresh&&expanded!==undefined&&expanded===fold.classList.contains('is-collapsed')){
        restoring=true;try{heading.click();}finally{restoring=false;}
        heading.setAttribute('aria-expanded',String(!fold.classList.contains('is-collapsed')));
      }
    }
    const parents=align.map(item=>({...item,parent:(item.actions.offsetParent as HTMLElement|null)??item.block}));
    const centers=parents.map(item=>({...item,header:item.heading.getBoundingClientRect(),container:item.parent.getBoundingClientRect(),clientTop:item.parent.clientTop}));
    for(const {actions,heading,parent,header,container,clientTop} of centers){
      layout.add(heading);layout.add(parent);actionsInUse.add(actions);
      if(header.height>0){
        const center=`${header.top-container.top-clientTop+header.height/2}px`;
        if(actions.style.getPropertyValue('--send-to-t3-header-center')!==center)actions.style.setProperty('--send-to-t3-header-center',center);
        actions.classList.add('send-to-t3-progress-actions');aligned.add(actions);
      }
    }
    // Keep tool and submitted-answer disclosures through native renders.
    for(let group of select<HTMLElement>(GROUPS)){
      const id=detailId(group);if(!id)continue;
      const surface=group.closest('.cm-content, .markdown-preview-view')??owner(group);
      let cache=retainedTools.get(surface);if(!cache){cache=new Map();retainedTools.set(surface,cache);}
      const previous=cache.get(id);
      if(previous&&previous!==group&&!previous.isConnected){reconcileResponseDOM(previous,group);group.replaceWith(previous);group=previous;markup=undefined;if(!everything)scoped.push(previous);}
      cache.set(id,group);if(cache.size>64)cache.delete(cache.keys().next().value!);
      for(const detail of [group,...Array.from(group.querySelectorAll<HTMLElement>('details[data-t3-tool-key]'))]){
        const id=detailId(detail);
        const choice=id?toolChoices.get(owner(group))?.get(id):undefined;
        if(choice!==undefined)detail.toggleAttribute('open',choice);
      }
    }
    if(icon)for(const element of select<HTMLElement>(ICONS))if(!element.firstChild)icon(element,element.dataset.t3ToolIcon??'wrench');
    // A scoped pass sees only its subtrees. It releases elements that left
    // the document; a full pass also releases connected ones it did not use.
    const released=(element:Element)=>everything?!layout.has(element):!element.isConnected;
    for(const element of watched)if(released(element)){resize?.unobserve(element);watched.delete(element);}
    for(const element of layout)if(!watched.has(element)){resize?.observe(element);watched.add(element);}
    for(const actions of aligned)if(everything?!actionsInUse.has(actions):!actions.isConnected||actions.classList.contains('send-to-t3-stream-actions')){actions.classList.remove('send-to-t3-progress-actions');actions.style.removeProperty('--send-to-t3-header-center');aligned.delete(actions);}
  };
  const schedule=()=>{full=true;if(!queued&&!disposed){queued=true;queueMicrotask(refresh);}};
  const changed=(batch:DomBatch)=>{
    if(!batch.elements)return;
    const before=scopes.size;
    for(const element of batch.scopes())scopes.add(element);
    for(const fold of batch.containing(foldOrThought))scopes.add(fold);
    // Removal only releases observers of elements that left the document.
    if((scopes.size>before||batch.removed)&&!queued&&!disposed){queued=true;queueMicrotask(refresh);}
  };
  const resize=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(schedule);
  const remember=(event:Event)=>{
    if(restoring)return;
    const source=event.target instanceof Element?event.target:null;
    // A button in the title has its own action.
    if(source?.closest('button'))return;
    const target=source?.closest('.callout-title');
    const fold=target?.closest('.callout[data-callout="t3-thought"]')??target?.closest(PROGRESS_FOLD);if(!fold||target!==title(fold))return;
    const id=key(fold);if(!id)return;
    const container=owner(fold);let saved=choices.get(container);if(!saved){saved=new Map();choices.set(container,saved);}
    const expanded=fold.classList.contains('is-collapsed');saved.set(id,expanded);
    if(id.endsWith(':active')||id.startsWith('thought:')){
      // A retained title no longer belongs to the discarded native render
      // child. Handle its toggle directly, without a transient close animation.
      event.preventDefault();event.stopImmediatePropagation();
      fold.classList.toggle('is-collapsed',!expanded);
      const content=fold.querySelector<HTMLElement>(':scope > .callout-content');
      if(content){content.getAnimations?.().forEach(animation=>animation.cancel());content.style.display=expanded?'':'none';}
      target?.setAttribute('aria-expanded',String(expanded));
    }
    schedule();
  };
  const keyboard=(event:KeyboardEvent)=>{
    if(event.key!=='Enter'&&event.key!==' ')return;
    const target=event.target as HTMLElement;
    if(target.matches('.callout[data-callout="t3-progress"] > .callout-title, .callout[data-callout="t3-thought"] > .callout-title')){event.preventDefault();target.click();}
  };
  const rememberTool=(event:Event)=>{
    const detail=event.target as HTMLElement;
    if(!detail.matches(detailSelector)||!detail.isConnected)return;
    const id=detailId(detail);if(!id)return;
    const container=owner(detail);let saved=toolChoices.get(container);if(!saved){saved=new Map();toolChoices.set(container,saved);}
    saved.set(id,detail.hasAttribute('open'));
  };
  const click=(event:Event)=>{
    const summary=(event.target as Element)?.closest?.('summary'),detail=summary?.parentElement;
    if(detail?.matches(detailSelector)){
      // A native editor can replace the HTML widget before the asynchronous
      // toggle event arrives. Record the user's next choice before that render.
      const id=detailId(detail);if(!id)return;
      const container=owner(detail);let saved=toolChoices.get(container);if(!saved){saved=new Map();toolChoices.set(container,saved);}
      const expanded=!detail.hasAttribute('open');saved.set(id,expanded);detail.toggleAttribute('open',expanded);
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    remember(event);
  };
  const stopChanges=observeDocumentChanges(root,changed);
  root.addEventListener('click',click,true);root.addEventListener('keydown',keyboard);root.addEventListener('toggle',rememberTool,true);
  refresh();
  return ()=>{root.removeEventListener('click',openActivity);disposed=true;stopChanges();resize?.disconnect();for(const actions of aligned){actions.classList.remove('send-to-t3-progress-actions');actions.style.removeProperty('--send-to-t3-header-center');}stopTimers();liveTimers.clear();root.removeEventListener('click',click,true);root.removeEventListener('keydown',keyboard);root.removeEventListener('toggle',rememberTool,true);};
}
