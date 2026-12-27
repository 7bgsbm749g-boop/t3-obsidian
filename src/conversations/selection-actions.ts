import type {Extension} from '@codemirror/state';
import {EditorView,showTooltip,type TooltipView} from '@codemirror/view';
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
  update(length:number){
    const chat=this.chat(),tooLong=length>MAX_SELECTION,cite=!!chat?.canCite,ask=!!chat?.canAsk,shown=JSON.stringify([tooLong,cite,ask]);
    this.el.hidden=!length||!cite&&!ask;
    if(this.shown===shown)return;
    this.shown=shown;this.el.empty();
    if(cite)this.button(tooLong?'Shorten selection':'Cite','quote',tooLong,now=>{if(now.canCite)now.cite(this.quote());});
    if(ask)this.button('Ask in side chat','messages-square',tooLong,now=>{if(now.canAsk)now.ask(this.quote());});
  }
  private button(text:string,icon:string,disabled:boolean,run:(chat:SelectionChat)=>void){
    const button=this.el.createEl('button',{cls:'clickable-icon',attr:{type:'button'}});button.disabled=disabled;
    setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),icon);button.createSpan({text});
    button.addEventListener('click',()=>{const chat=this.chat();if(chat)run(chat);this.done();});
  }
}

/** Text selected in a note goes to `chat`, with the note's path and line. */
export function noteSelectionActions(chat:()=>SelectionChat|undefined):Extension {
  const create=(view:EditorView):TooltipView=>{
    const dom=view.dom.ownerDocument.win.createDiv(),selected=()=>{const {from,to}=view.state.selection.main;return view.state.sliceDoc(from,to);};
    // Obsidian edits a table cell in an editor of its own inside the note's editor. It has only the text of the cell.
    const around=()=>{const outer=view.dom.parentElement?.closest<HTMLElement>('.cm-editor');return outer?EditorView.findFromDOM(outer)??undefined:undefined;};
    const bar=new SelectionBar(dom,chat,()=>{
      const {state}=view,note=around(),line=(note??view).state.doc.lineAt(note?note.posAtDOM(view.dom):state.selection.main.from).number;
      return `Source: [[${state.field(editorInfoField,false)?.file?.path??''}]] (${note?'table at line':'line'} ${line})\n\n`+quoted(selected());
    },()=>{dom.hidden=true;});
    const update=()=>{const active=view.root.activeElement;bar.update(active===view.contentDOM||dom.contains(active)?selected().length:0);};
    dom.addEventListener('focusout',event=>{if(event.relatedTarget!==view.contentDOM&&!dom.contains(event.relatedTarget as Node|null))dom.hidden=true;});
    update();
    return {dom,offset:{x:0,y:4},update,
      // The note's pane clips the bar, so the bar must end inside it.
      getCoords:pos=>{
        const at=view.coordsAtPos(pos),pane=(around()??view).scrollDOM.getBoundingClientRect(),inside=(value:number,min:number,max:number)=>Math.max(min,Math.min(value,max));
        const left=inside(at?.left??pane.left,pane.left+MARGIN,pane.right-MARGIN-dom.offsetWidth),top=inside(at?.top??pane.top,pane.top+MARGIN+dom.offsetHeight,pane.bottom-MARGIN);
        return {left,right:left,top,bottom:Math.max(top,at?.bottom??top)};
      }};
  };
  return showTooltip.compute(['doc','selection',editorInfoField],state=>{
    const range=state.selection.main,file=state.field(editorInfoField,false)?.file;
    if(range.empty||file?.extension.toLowerCase()!=='md'||!state.sliceDoc(range.from,range.to).trim())return null;
    return {pos:range.head,above:true,create};
  });
}

/** Text selected in one reply of `transcript`. Returns a function that ends the watch. */
export function replySelectionActions(body:HTMLElement,transcript:HTMLElement,chat:SelectionChat):()=>void {
  let watch:AbortController|undefined,range:Range|undefined,text='';
  const hide=()=>{watch?.abort();watch=undefined;range=undefined;bar.el.hidden=true;};
  const bar=new SelectionBar(body.createDiv(),()=>chat,()=>quoted(text),()=>{body.ownerDocument.getSelection()?.removeAllRanges();hide();});
  const place=()=>{
    if(!range)return;
    const box=range.getBoundingClientRect(),area=transcript.getBoundingClientRect(),origin=body.getBoundingClientRect();
    if(box.bottom<=area.top||box.top>=area.bottom||!box.width){hide();return;}
    bar.update(text.length);
    const {offsetWidth:width,offsetHeight:height}=bar.el,top=area.top+MARGIN,above=box.top-MARGIN-height,below=box.bottom+MARGIN;
    const y=above>=top?above:below+height<=area.bottom-MARGIN?below:top,x=Math.max(area.left+MARGIN,Math.min(box.left,area.right-MARGIN-width));
    bar.el.setCssProps({'--t3-selection-x':x-origin.left+'px','--t3-selection-y':y-origin.top+'px'});
  };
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
