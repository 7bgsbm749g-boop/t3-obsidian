import type {Extension,Text} from '@codemirror/state';
import {EditorView,ViewPlugin} from '@codemirror/view';
import {editorInfoField,setIcon} from 'obsidian';
import {explicitSelectionText} from '../notes/smart-send';
import {inRanges,markdownCodeRanges} from '../responses/reply-html';
import {responseBoundaries} from '../responses/response-container';
import {inlineMarkerRegex} from './inline-markers';

/** T3 takes no longer selection. */
const MAX_SELECTION=8_000;
const MARGIN=8;

/** What a chat can do with selected text at this moment. */
export interface SelectionChat {readonly canCite:boolean;readonly canAsk:boolean;cite(quote:string):void;ask(quote:string):void}

/** The visible bars. A chat calls them when its actions change. */
export type SelectionBars=Set<()=>void>;

/** The selection as the user sees it: the editor hides the tracking comments of the plugin and the lines around a reply. */
function visibleText(document:string,from:number,to:number):string{
  const text=document.slice(from,to);if(!/<!-- t3-|:::| -->/.test(text))return text;
  const code=markdownCodeRanges(document),comments=[...document.matchAll(inlineMarkerRegex())].filter(({index})=>!inRanges(code,index)).map(({index,0:comment})=>({from:index,to:index+comment.length}));
  // A hidden line takes its line break with it.
  const hidden=[...comments,...responseBoundaries(document)].map(range=>({from:range.from,to:range.to+((range.from===0||document[range.from-1]==='\n')&&document[range.to]==='\n'?1:0)}));
  return explicitSelectionText(document,[from,to],hidden).replace(/^\n+|\n+$/g,'');
}
/** The horizontal part of `pane` in which `node` is in sight: a wide table or code block scrolls inside the pane. */
function sight(node:Node,pane:Element):{left:number;right:number}{
  let {left,right}=pane.getBoundingClientRect();
  for(let el=node.parentElement;el&&el!==pane;el=el.parentElement)if(el.scrollWidth>el.clientWidth&&el.win.getComputedStyle(el).overflowX!=='visible'){const box=el.getBoundingClientRect();left=Math.max(left,box.left);right=Math.min(right,box.right);}
  return {left,right};
}
/** Runs `place` after a scroll inside `pane`, and `hide` when the pane itself moves, for example in a row of stacked tabs. */
function onScroll(pane:Element,signal:AbortSignal,place:()=>void,hide:()=>void){
  pane.ownerDocument.addEventListener('scroll',event=>{const moved=event.target as Node;if(pane.contains(moved))place();else if(moved.contains(pane))hide();},{capture:true,signal});
}

export const quoted=(text:string)=>text.split('\n').map(line=>line?'> '+line:'>').join('\n')+'\n\n';

/** The two actions that T3 has for selected text. A button is there only while it can work, and the bar only with a button. */
class SelectionBar {
  private shown='';
  constructor(readonly el:HTMLElement,private chat:()=>SelectionChat|undefined,private quote:()=>string,private done:()=>void){
    el.addClass('t3-selection-actions');el.setAttribute('role','toolbar');el.setAttribute('aria-label','Selection actions');el.hidden=true;
    // A press must not move the focus, or the selection is gone before the click.
    el.addEventListener('mousedown',event=>event.preventDefault());
    // Obsidian closes a page preview after a click outside it, and the bar of a preview is outside.
    el.addEventListener('click',event=>event.stopPropagation());
  }
  private update(length:number){
    const chat=this.chat(),tooLong=length>MAX_SELECTION,cite=!!chat?.canCite,ask=!!chat?.canAsk,shown=tooLong?'long':JSON.stringify([cite,ask]);
    this.el.hidden=!length||!cite&&!ask;
    if(this.shown===shown)return;
    this.shown=shown;this.el.empty();
    if(tooLong){this.button('Shorten selection','quote');return;}
    if(cite)this.button('Cite','quote',(now,quote)=>{if(now.canCite)now.cite(quote);});
    if(ask)this.button('Ask in side chat','messages-square',(now,quote)=>{if(now.canAsk)now.ask(quote);});
  }
  /** Above the selected `range`, below it without room above, and always inside `pane`. It is hidden while no part of the range is in sight. */
  show(length:number,range:Range,pane:Element,origin={left:0,top:0}){
    const box=range.getBoundingClientRect(),area=pane.getBoundingClientRect(),seen=sight(range.startContainer,pane);
    const inSight=box.width>0&&box.bottom>area.top&&box.top<area.bottom&&box.right>seen.left&&box.left<seen.right;this.update(inSight?length:0);
    const {offsetWidth:width,offsetHeight:height}=this.el,top=area.top+MARGIN,above=box.top-MARGIN-height,below=box.bottom+MARGIN;
    const y=above>=top?above:below+height<=area.bottom-MARGIN?below:top,x=Math.max(area.left+MARGIN,Math.min(box.left,area.right-MARGIN-width));
    this.el.setCssProps({'--t3-selection-x':x-origin.left+'px','--t3-selection-y':y-origin.top+'px'});
    return inSight;
  }
  /** A button without an action is disabled. */
  private button(text:string,icon:string,run?:(chat:SelectionChat,quote:string)=>void){
    const button=this.el.createEl('button',{cls:'clickable-icon',attr:{type:'button'}});button.disabled=!run;
    setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),icon);button.createSpan({text});
    // The end of a selection also takes the cursor out of a message box that has it, so it comes first.
    button.addEventListener('click',()=>{const chat=this.chat(),quote=this.quote();this.done();if(chat)run?.(chat,quote);});
  }
}

/** Text selected in a note goes to `chat`, with the note's vault, path and line. */
export function noteSelectionActions(chat:()=>SelectionChat|undefined,bars:SelectionBars):Extension {
  return ViewPlugin.define(view=>{
    const file=()=>view.state.field(editorInfoField,false)?.file;
    let last:{doc:Text;from:number;to:number;text:string}|undefined;
    const selected=()=>{
      const {doc,selection:{main:{from,to}}}=view.state;
      if(last?.doc!==doc||last.from!==from||last.to!==to)last={doc,from,to,text:from===to?'':visibleText(doc.toString(),from,to)};
      return last.text;
    };
    // Obsidian edits a table cell in an editor of its own inside the note's editor. It has only the text of the cell.
    const around=()=>{const outer=view.dom.parentElement?.closest<HTMLElement>('.cm-editor');return outer?EditorView.findFromDOM(outer)??undefined:undefined;};
    let watch:AbortController|undefined;
    const hide=()=>{watch?.abort();watch=undefined;bars.delete(place);bar.el.remove();};
    const bar=new SelectionBar(view.dom.ownerDocument.win.createDiv(),chat,()=>{
      const {state}=view,note=around(),line=(note??view).state.doc.lineAt(note?note.posAtDOM(view.dom):state.selection.main.from).number;
      return `Source: [[${file()?.path??''}]] in the vault “${file()?.vault.getName()??''}” (${note?'table at line':'line'} ${line})\n\n`+quoted(selected());
    },hide);
    // Tables and the note's pane clip what is inside them, so the bar is in the body.
    const place=()=>{
      const doc=view.dom.ownerDocument,text=selected(),selection=doc.getSelection();
      if(view.root.activeElement!==view.contentDOM||file()?.extension.toLowerCase()!=='md'||!text.trim()||!selection?.rangeCount){hide();return;}
      const pane=around()??view;
      if(!watch){watch=new AbortController();bars.add(place);onScroll(pane.dom,watch.signal,place,hide);}
      if(bar.el.parentElement!==doc.body)doc.body.appendChild(bar.el);
      bar.show(text.length,selection.getRangeAt(0),pane.scrollDOM);
    };
    return {update(){if(watch||!view.state.selection.main.empty)view.requestMeasure({key:bar,read:place});},destroy:hide};
  });
}

/** Text selected in one reply of `transcript`. Returns a function that ends the watch. */
export function replySelectionActions(body:HTMLElement,transcript:HTMLElement,chat:SelectionChat,bars:SelectionBars):()=>void {
  let watch:AbortController|undefined,range:Range|undefined,text='';
  const hide=()=>{watch?.abort();watch=undefined;bars.delete(place);range=undefined;bar.el.hidden=true;};
  const bar=new SelectionBar(body.createDiv(),()=>chat,()=>quoted(text),()=>{body.ownerDocument.getSelection()?.removeAllRanges();hide();});
  const place=()=>{if(range&&!bar.show(text.length,range,transcript,body.getBoundingClientRect()))hide();};
  const select=()=>{
    const selection=body.ownerDocument.getSelection(),found=selection?.rangeCount?selection.getRangeAt(0):undefined,start=found?.startContainer;
    const reply=(start?.nodeType===1?start as Element:start?.parentElement)?.closest('.t3-chat-answer');
    if(!selection||!found||!reply||!transcript.contains(reply)||!selection.toString().trim())return;
    if(!reply.contains(found.endContainer)){
      // A triple click ends at the start of the next element. More than that is text of another message.
      const inside=found.cloneRange();inside.setEnd(reply,reply.childNodes.length);
      if(inside.toString().trim()!==found.toString().trim())return;
    }
    text=selection.toString().trim();range=found.cloneRange();watch?.abort();watch=new AbortController();bars.add(place);
    const {signal}=watch,owner=body.ownerDocument;
    owner.addEventListener('mousedown',event=>{if(!bar.el.contains(event.target as Node))hide();},{capture:true,signal});
    owner.addEventListener('keydown',event=>{if(event.key==='Escape')hide();},{capture:true,signal});
    onScroll(transcript,signal,place,hide);
    place();
  };
  transcript.addEventListener('mousedown',event=>{
    if(event.button!==0)return;
    // The browser clears an old selection only after the button is released.
    const view=body.ownerDocument.win;body.ownerDocument.addEventListener('mouseup',()=>{view.setTimeout(select);},{once:true});
  });
  return hide;
}
