import type {Extension} from '@codemirror/state';
import {EditorView,ViewPlugin} from '@codemirror/view';
import {editorInfoField,setIcon} from 'obsidian';

/** T3 takes no longer selection. */
const MAX_SELECTION=8_000;
const MARGIN=8;

/** What a chat can do with selected text at this moment. */
export interface SelectionChat {readonly canCite:boolean;readonly canAsk:boolean;cite(quote:string):void;ask(quote:string):void}

export const quoted=(text:string)=>text.split('\n').map(line=>line?'> '+line:'>').join('\n')+'\n\n';

/** The two actions that T3 has for selected text. A button is there only while it can work, and the bar only with a button. */
class SelectionBar {
  private shown='';
  constructor(readonly el:HTMLElement,private chat:()=>SelectionChat|undefined,private quote:()=>string,private done:()=>void){
    el.addClass('t3-selection-actions');el.setAttribute('role','toolbar');el.setAttribute('aria-label','Selection actions');el.hidden=true;
    // A press must not move the focus, or the selection is gone before the click.
    el.addEventListener('mousedown',event=>event.preventDefault());
  }
  private update(length:number){
    const chat=this.chat(),tooLong=length>MAX_SELECTION,cite=!!chat?.canCite,ask=!!chat?.canAsk,shown=JSON.stringify([tooLong,cite,ask]);
    this.el.hidden=!length||!cite&&!ask;
    if(this.shown===shown)return;
    this.shown=shown;this.el.empty();
    if(cite)this.button(tooLong?'Shorten selection':'Cite','quote',tooLong,now=>{if(now.canCite)now.cite(this.quote());});
    if(ask)this.button('Ask in side chat','messages-square',tooLong,now=>{if(now.canAsk)now.ask(this.quote());});
  }
  /** Above `box`, below it without room above, and always inside `area`. It is hidden while no part of `box` is in sight. */
  show(length:number,box:DOMRect,area:DOMRect,origin={left:0,top:0}){
    const inSight=box.width>0&&box.bottom>area.top&&box.top<area.bottom;this.update(inSight?length:0);
    const {offsetWidth:width,offsetHeight:height}=this.el,top=area.top+MARGIN,above=box.top-MARGIN-height,below=box.bottom+MARGIN;
    const y=above>=top?above:below+height<=area.bottom-MARGIN?below:top,x=Math.max(area.left+MARGIN,Math.min(box.left,area.right-MARGIN-width));
    this.el.setCssProps({'--t3-selection-x':x-origin.left+'px','--t3-selection-y':y-origin.top+'px'});
    return inSight;
  }
  private button(text:string,icon:string,disabled:boolean,run:(chat:SelectionChat)=>void){
    const button=this.el.createEl('button',{cls:'clickable-icon',attr:{type:'button'}});button.disabled=disabled;
    setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),icon);button.createSpan({text});
    button.addEventListener('click',()=>{const chat=this.chat();if(chat)run(chat);this.done();});
  }
}

/** Text selected in a note goes to `chat`, with the note's path and line. */
export function noteSelectionActions(chat:()=>SelectionChat|undefined):Extension {
  return ViewPlugin.define(view=>{
    const selected=()=>{const {from,to}=view.state.selection.main;return view.state.sliceDoc(from,to);},file=()=>view.state.field(editorInfoField,false)?.file;
    // Obsidian edits a table cell in an editor of its own inside the note's editor. It has only the text of the cell.
    const around=()=>{const outer=view.dom.parentElement?.closest<HTMLElement>('.cm-editor');return outer?EditorView.findFromDOM(outer)??undefined:undefined;};
    let watch:AbortController|undefined;
    const hide=()=>{watch?.abort();watch=undefined;bar.el.remove();};
    const bar=new SelectionBar(view.dom.ownerDocument.win.createDiv(),chat,()=>{
      const {state}=view,note=around(),line=(note??view).state.doc.lineAt(note?note.posAtDOM(view.dom):state.selection.main.from).number;
      return `Source: [[${file()?.path??''}]] (${note?'table at line':'line'} ${line})\n\n`+quoted(selected());
    },hide);
    // Tables and the note's pane clip what is inside them, so the bar is in the body.
    const place=()=>{
      const doc=view.dom.ownerDocument,text=selected(),selection=doc.getSelection();
      if(view.root.activeElement!==view.contentDOM||file()?.extension.toLowerCase()!=='md'||!text.trim()||!selection?.rangeCount){hide();return;}
      const pane=around()??view;
      if(!watch){watch=new AbortController();pane.dom.addEventListener('scroll',place,{capture:true,signal:watch.signal});}
      if(bar.el.parentElement!==doc.body)doc.body.appendChild(bar.el);
      bar.show(text.length,selection.getRangeAt(0).getBoundingClientRect(),pane.scrollDOM.getBoundingClientRect());
    };
    return {update(){if(watch||!view.state.selection.main.empty)view.requestMeasure({key:bar,read:place});},destroy:hide};
  });
}

/** Text selected in one reply of `transcript`. Returns a function that ends the watch. */
export function replySelectionActions(body:HTMLElement,transcript:HTMLElement,chat:SelectionChat):()=>void {
  let watch:AbortController|undefined,range:Range|undefined,text='';
  const hide=()=>{watch?.abort();watch=undefined;range=undefined;bar.el.hidden=true;};
  const bar=new SelectionBar(body.createDiv(),()=>chat,()=>quoted(text),()=>{body.ownerDocument.getSelection()?.removeAllRanges();hide();});
  const place=()=>{if(range&&!bar.show(text.length,range.getBoundingClientRect(),transcript.getBoundingClientRect(),body.getBoundingClientRect()))hide();};
  const select=()=>{
    const selection=body.ownerDocument.getSelection(),found=selection?.rangeCount?selection.getRangeAt(0):undefined,start=found?.startContainer;
    const reply=(start?.nodeType===1?start as Element:start?.parentElement)?.closest('.t3-chat-answer');
    if(!selection||!found||!reply||!transcript.contains(reply)||!selection.toString().trim())return;
    if(!reply.contains(found.endContainer)){
      // A triple click ends at the start of the next element. More than that is text of another message.
      const inside=found.cloneRange();inside.setEnd(reply,reply.childNodes.length);
      if(inside.toString().trim()!==found.toString().trim())return;
    }
    text=selection.toString().trim();range=found.cloneRange();watch=new AbortController();
    const {signal}=watch,owner=body.ownerDocument;
    owner.addEventListener('mousedown',event=>{if(!bar.el.contains(event.target as Node))hide();},{capture:true,signal});
    owner.addEventListener('keydown',event=>{if(event.key==='Escape')hide();},{capture:true,signal});
    transcript.addEventListener('scroll',place,{signal});
    place();
  };
  transcript.addEventListener('mousedown',event=>{
    if(event.button!==0)return;
    // The browser clears an old selection only after the button is released.
    const view=body.ownerDocument.win;body.ownerDocument.addEventListener('mouseup',()=>{view.setTimeout(select);},{once:true});
  });
  return hide;
}
