import {Decoration,EditorView,ViewPlugin,WidgetType,type DecorationSet,type ViewUpdate} from '@codemirror/view';
import {StateEffect,StateField,type Extension} from '@codemirror/state';
import {editorInfoField,editorLivePreviewField} from 'obsidian';
import {parseQuestionToken,questionKey,questionSections,type QuestionTarget} from './questions';
import {QuestionController} from './question-controller';
import {observeDocumentChanges,closestWhere} from '../ui/dom-changes';

function buttonLabel(controller:QuestionController,target:QuestionTarget){const view=controller.view(target);return view.status==='submitting'?(view.accepted?'Answer sent':'Submitting…'):view.status==='resolved'?'Answered':'Answer';}
export function questionButton(controller:QuestionController,target:QuestionTarget,open:(target:QuestionTarget)=>void,doc:Document=activeDocument){
  const untrack=controller.track(target);
  const button=doc.win.createEl('button');button.className='clickable-icon send-to-t3-question-answer';
  const update=()=>{button.textContent=buttonLabel(controller,target);button.disabled=controller.view(target).status==='resolved';const row=button.closest<HTMLElement>('[data-t3-question], blockquote');if(row)row.hidden=controller.isHidden(target);};
  update();button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();open(target);});
  const stop=controller.subscribe(update);return {button,unsubscribe:()=>{stop();untrack();}};
}

/** Live Preview's native HTML embeds do not run Markdown postprocessors.
 * Bind their generated links after attachment, and release removed controls. */
export function installQuestionLinks(root:Document,controller:QuestionController,open:(target:QuestionTarget,button:HTMLElement)=>void){
  const controls=new Map<HTMLElement,()=>void>();
  const linkSelector='[data-t3-question] a[href^="t3-question:"]';
  const isQuestionLink=(element:Element)=>element.tagName==='A'&&!!element.getAttribute('href')?.startsWith('t3-question:')&&!!closestWhere(element.parentElement,parent=>parent.hasAttribute('data-t3-question'));
  const scan=(links:Iterable<HTMLAnchorElement>=Array.from(root.querySelectorAll<HTMLAnchorElement>(linkSelector)),removed=true)=>{
    if(removed)for(const [button,dispose] of controls)if(!button.isConnected){dispose();controls.delete(button);}
    for(const link of links){
      const target=parseQuestionToken((link.getAttribute('href')??'').slice('t3-question:'.length)),row=link.closest<HTMLElement>('[data-t3-question]'),owner=parseQuestionToken(row?.getAttribute('data-t3-question')??'');
      if(!target||!owner||questionKey(target)!==questionKey(owner))continue;
      const control=questionButton(controller,target,target=>open(target,control.button),root);link.replaceWith(control.button);controls.set(control.button,control.unsubscribe);
      row!.hidden=controller.isHidden(target);
    }
  };
  // Bind only links that a change added; release controls only after removals.
  const stopChanges=observeDocumentChanges(root,batch=>{
    if(!batch.elements)return;
    const links=batch.within(isQuestionLink) as HTMLAnchorElement[];
    if(links.length||batch.removed&&controls.size)scan(links,batch.removed);
  });scan();
  return ()=>{stopChanges();for(const dispose of controls.values())dispose();controls.clear();};
}

/** Replace the readable Markdown answer link with a real Live Preview button. */
export function questionEditorExtension(controller:QuestionController,open:(target:QuestionTarget,notePath?:string)=>void):Extension {
  const refreshDismissed=StateEffect.define<void>();
  const hidden=(document:string)=>controller.hasHiddenQuestions()?Decoration.set(questionSections(document).filter(section=>controller.isHidden(section.target)).map(section=>Decoration.replace({block:true}).range(section.from,section.to))):Decoration.none;
  // Direct StateField decorations can hide complete multiline sections. The
  // underlying live response remains untouched, preserving its writer hash.
  const dismissed=StateField.define<DecorationSet>({
    create:state=>hidden(state.doc.toString()),
    update:(value,transaction)=>{
      if(transaction.effects.some(effect=>effect.is(refreshDismissed)))return hidden(transaction.state.doc.toString());
      if(!transaction.docChanged)return value;
      // Ordinary typing only maps existing ranges. Structural edits can create
      // a marker, change a code fence, or change the hidden section itself.
      let structural=false;
      transaction.changes.iterChanges((from,to,_from,_to,inserted)=>{
        if(/[\n`~<>]/.test(inserted.toString())||/[\n`~<>]/.test(transaction.startState.doc.sliceString(from,to)))structural=true;
        const line=transaction.startState.doc.lineAt(from);
        if(from-line.from<=4&&(/^\s/.test(inserted.toString())||/^\s*(?:`|~|>)/.test(line.text)))structural=true;
        value.between(Math.max(0,from-1),Math.min(transaction.startState.doc.length,to+1),()=>{structural=true;});
      });
      return structural?hidden(transaction.state.doc.toString()):value.map(transaction.changes);
    },
    provide:field=>[EditorView.decorations.from(field),EditorView.atomicRanges.of(view=>view.state.field(field))],
  });
  const dismissalUpdates=ViewPlugin.fromClass(class {
    private unsubscribe:()=>void;
    constructor(view:EditorView){let revision=controller.visibilityRevision;this.unsubscribe=controller.subscribe(()=>{if(revision===controller.visibilityRevision)return;revision=controller.visibilityRevision;view.dispatch({effects:refreshDismissed.of(undefined)});});}
    destroy(){this.unsubscribe();}
  });
  class AnswerWidget extends WidgetType {
    private unsubscribe?:()=>void;
    constructor(readonly target:QuestionTarget){super();}
    eq(other:AnswerWidget){return questionKey(this.target)===questionKey(other.target);}
    toDOM(view:EditorView){const path=view.state.field(editorInfoField,false)?.file?.path;const result=questionButton(controller,this.target,target=>open(target,path),view.dom.ownerDocument);this.unsubscribe=result.unsubscribe;return result.button;}
    destroy(){this.unsubscribe?.();}
  }
  const build=(view:EditorView)=>{
    const doc=view.state.doc.toString(),ranges=[];
    // Obsidian exposes livePreview on the view; source mode keeps ordinary Markdown.
    const live=view.contentDOM.closest('.markdown-source-view')?.classList.contains('is-live-preview');
    if(!live)return Decoration.none;
    const regexp=/^> \[Answer\]\(t3-question:([^\s)]+)\)$/gm;
    for(const match of doc.matchAll(regexp)){const target=parseQuestionToken(match[1]);if(target&&!controller.isDismissed(target))ranges.push(Decoration.replace({widget:new AnswerWidget(target)}).range(match.index+2,match.index+match[0].length));}
    return Decoration.set(ranges);
  };
  const plugin=ViewPlugin.fromClass(class {
    decorations:DecorationSet;
    constructor(view:EditorView){this.decorations=build(view);}
    update(update:ViewUpdate){if(update.docChanged||update.startState.field(editorLivePreviewField,false)!==update.state.field(editorLivePreviewField,false)||update.transactions.some(transaction=>transaction.effects.some(effect=>effect.is(refreshDismissed))))this.decorations=build(update.view);}
  },{decorations:value=>value.decorations});
  return [plugin,EditorView.atomicRanges.of(view=>view.plugin(plugin)?.decorations??Decoration.none),dismissed,dismissalUpdates];
}
