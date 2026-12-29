import {Component,MarkdownRenderer,setIcon,type App} from 'obsidian';
import type {InlineThreadState} from './inline-thread';
import {chatTimeline,type ChatSegment} from './chat-timeline';
import {reconcileResponseDOM} from '../responses/response-dom';
import {clockForDocument} from '../shared/clock';
import {elapsedRun} from '../responses/response-presentation';
import type {SubagentSource} from '../responses/response-subagents';

interface Fragment {
  el:HTMLElement;
  component:Component;
  text:string;
  rendered?:string;
  pending?:string;
  rendering:boolean;
  disposed:boolean;
  revision:number;
}
interface SegmentView {
  el:HTMLElement;
  input?:Fragment;
  work:HTMLDetailsElement;
  summary:HTMLElement;
  labelNode?:Text;
  labelText?:string;
  timerEl?:HTMLElement;
  timerText?:string;
  workHidden?:boolean;
  inputSteer?:boolean;
  history:HTMLElement;
  fragments:Map<string,Fragment>;
  phase?:boolean;
  timing?:ChatSegment['timing'];
  segment?:ChatSegment;
}
/** The workspace shell around the same Markdown work/tool presentation used by
 * note streams. Keyed nodes preserve disclosure, selection and scroll on deltas. */
export class ChatTranscript extends Component {
  private rows=new Map<string,SegmentView>();private closed=false;
  constructor(private app:App,readonly el:HTMLElement,private failure:(error:unknown)=>void){super();}
  onload(){
    const clock=clockForDocument(this.el.ownerDocument),timer=clock.setInterval(()=>this.timers(),1000);this.register(()=>clock.clearInterval(timer));
    this.registerDomEvent(this.el,'click',event=>{
      const button=(event.target as Element).closest?.<HTMLElement>('[data-t3-open-tool-group]');if(!button)return;
      const id=decodeURIComponent(button.dataset.t3OpenToolGroup??'');
      for(const target of Array.from(this.el.querySelectorAll<HTMLDetailsElement>('[data-t3-tool-group]')))if(target.dataset.t3ToolGroup===id){target.open=true;target.scrollIntoView({block:'nearest'});}
    });
  }
  onunload(){
    this.closed=true;
    for(const row of this.rows.values()){
      if(row.input){row.input.disposed=true;row.input.pending=undefined;}
      for(const fragment of row.fragments.values()){fragment.disposed=true;fragment.pending=undefined;}
    }
    this.rows.clear();
  }
  private isPinned(){return this.el.scrollHeight-this.el.scrollTop-this.el.clientHeight<64;}
  private fragment(parent:HTMLElement,cls:string):Fragment{const component=new Component();this.addChild(component);return {el:parent.createDiv({cls}),component,text:'',rendering:false,disposed:false,revision:0};}
  private markdown(row:Fragment,text:string){
    if(row.text===text)return;
    row.text=text;
    if(row.rendering){row.pending=text;return;}
    this.renderFragment(row,text);
  }
  private renderFragment(row:Fragment,text:string){
    row.rendering=true;row.pending=undefined;const revision=++row.revision;
    const staged=row.el.cloneNode(false) as HTMLElement,component=new Component();this.addChild(component);
    void MarkdownRenderer.render(this.app,text,staged,'',component).then(()=>{
      if(this.closed||row.disposed||row.revision!==revision){this.removeChild(component);row.rendering=false;return;}
      const pinned=this.isPinned();
      reconcileResponseDOM(row.el,staged);row.rendered=text;
      this.removeChild(row.component);row.component=component;
      if(text.includes('data-t3-tool-icon'))for(const node of Array.from(row.el.querySelectorAll<HTMLElement>('[data-t3-tool-icon]')))if(!node.firstChild)setIcon(node,node.dataset.t3ToolIcon??'wrench');
      if(pinned)this.el.scrollTop=this.el.scrollHeight;
      row.rendering=false;
      const next=row.pending;
      if(next!==undefined&&next!==row.rendered&&!this.closed&&!row.disposed)this.renderFragment(row,next);
    }).catch(error=>{
      this.removeChild(component);row.rendering=false;
      if(!this.closed&&!row.disposed){
        const next=row.pending;
        if(next!==undefined&&next!==text)this.renderFragment(row,next);
        this.failure(error);
      }
    });
  }
  private disposeFragment(fragment:Fragment){fragment.disposed=true;fragment.pending=undefined;fragment.revision++;this.removeChild(fragment.component);}
  update(state:InlineThreadState,source:SubagentSource){
    if(this.closed)return;
    let cursor=this.el.firstChild,pinned:boolean|undefined;
    const ensurePinned=()=>{if(pinned===undefined)pinned=this.isPinned();return pinned;};
    const seen=new Set<string>();
    for(const segment of chatTimeline(state,source)){
      seen.add(segment.id);let row=this.rows.get(segment.id);
      if(row&&row.segment===segment){
        if(row.el!==cursor){ensurePinned();this.el.insertBefore(row.el,cursor);}
        cursor=row.el.nextSibling;
        continue;
      }
      if(!row){
        ensurePinned();
        const el=this.el.createEl('section',{cls:'t3-chat-turn'}),work=el.createEl('details',{cls:'t3-chat-work'}),summary=work.createEl('summary'),history=work.createDiv({cls:'t3-chat-work-content'});
        row={el,work,summary,history,fragments:new Map()};this.rows.set(segment.id,row);
      }
      if(segment.input){
        if(!row.input){ensurePinned();row.input=this.fragment(row.el,'t3-chat-input markdown-rendered');row.el.insertBefore(row.input.el,row.work);}
        if(row.inputSteer!==segment.steer){row.input.el.toggleClass('is-steering',segment.steer);row.input.el.setAttribute('aria-label',segment.steer?'Steering message':'Your message');row.inputSteer=segment.steer;}
        this.markdown(row.input,segment.input.text);
      }
      const workHidden=!segment.active&&!segment.history.length&&!segment.timing;
      if(row.workHidden!==workHidden){ensurePinned();row.work.hidden=workHidden;row.workHidden=workHidden;}
      if(row.phase!==segment.active){ensurePinned();row.work.open=segment.active;row.phase=segment.active;}
      if(row.labelText!==segment.label){
        ensurePinned();
        if(!row.labelNode){row.labelNode=row.summary.ownerDocument.createTextNode(segment.label);row.summary.insertBefore(row.labelNode,row.summary.firstChild);}
        else row.labelNode.nodeValue=segment.label;
        row.labelText=segment.label;
      }
      if(segment.timing){
        const fixedTiming=Boolean(segment.timing.finishedAt&&row.timing?.startedAt===segment.timing.startedAt&&row.timing?.finishedAt===segment.timing.finishedAt&&row.timerEl);
        if(!fixedTiming){
          const nextTimer=' for '+elapsedRun(segment.timing);
          if(!row.timerEl){ensurePinned();row.timerEl=row.summary.createSpan({cls:'send-to-t3-run-timer',text:nextTimer});row.timerText=nextTimer;}
          else if(row.timerText!==nextTimer){ensurePinned();row.timerEl.setText(nextTimer);row.timerText=nextTimer;}
        }
      }else if(row.timerEl){
        ensurePinned();row.timerEl.remove();row.timerEl=undefined;row.timerText=undefined;
      }
      row.timing=segment.timing;
      const visible=new Set<string>(),view=row;
      const show=(id:string,parent:HTMLElement,cls:string,text:string)=>{
        visible.add(id);let fragment=view.fragments.get(id);
        if(!fragment){ensurePinned();fragment=this.fragment(parent,cls+' markdown-rendered');view.fragments.set(id,fragment);}
        this.markdown(fragment,text);return fragment.el;
      };
      let historyCursor=row.history.firstChild;
      for(const entry of segment.history){
        const el=show(entry.id,row.history,entry.kind==='prose'?'t3-chat-prose':'t3-chat-activity',entry.text);
        if(el!==historyCursor){ensurePinned();row.history.insertBefore(el,historyCursor);}
        historyCursor=el.nextSibling;
      }
      if(segment.activity){
        const el=show('activity',row.history,'t3-chat-activity',segment.activity);
        if(el!==historyCursor){ensurePinned();row.history.insertBefore(el,historyCursor);}
        historyCursor=el.nextSibling;
      }
      let resultCursor=row.work.nextSibling;
      for(const result of segment.results){
        const el=show('result:'+result.id,row.el,'t3-chat-result',result.text);
        if(el!==resultCursor){ensurePinned();row.el.insertBefore(el,resultCursor);}
        resultCursor=el.nextSibling;
      }
      if(segment.final){
        const el=show('final',row.el,'t3-chat-answer',segment.final.text);
        if(el!==resultCursor){ensurePinned();row.el.insertBefore(el,resultCursor);}
        resultCursor=el.nextSibling;
      }
      for(const [id,fragment] of row.fragments)if(!visible.has(id)){ensurePinned();this.disposeFragment(fragment);fragment.el.remove();row.fragments.delete(id);}
      row.segment=segment.active?undefined:segment;
      if(row.el!==cursor){ensurePinned();this.el.insertBefore(row.el,cursor);}
      cursor=row.el.nextSibling;
    }
    for(const [id,row] of this.rows)if(!seen.has(id)){
      ensurePinned();
      for(const fragment of [...row.fragments.values(),...(row.input?[row.input]:[])])this.disposeFragment(fragment);
      row.el.remove();this.rows.delete(id);
    }
    if(pinned)this.el.scrollTop=this.el.scrollHeight;
  }
  private timers(){
    for(const row of this.rows.values()){
      if(row.timing&&!row.timing.finishedAt&&row.timerEl){
        const next=' for '+elapsedRun(row.timing);
        if(row.timerText!==next){row.timerEl.setText(next);row.timerText=next;}
      }
    }
  }
}
