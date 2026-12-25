import {Decoration,EditorView,ViewPlugin,WidgetType,type DecorationSet,type ViewUpdate} from '@codemirror/view';
import {Notice,editorLivePreviewField} from 'obsidian';
import type {Extension} from '@codemirror/state';
import {approvalLinks,approvalOptions,type ApprovalTarget,type ApprovalDecision} from './approvals';
import {questionKey} from './questions';
import {ApprovalController} from './approval-controller';

export function approvalButton(controller:ApprovalController,target:ApprovalTarget,decision:ApprovalDecision,doc:Document=activeDocument){
  const button=doc.win.createEl('button');button.className=`send-to-t3-approval-button${decision==='accept'?' mod-cta':''}`;
  const update=()=>{
    const view=controller.view(target),saved=controller.record(target).command,option=(view.request?.options??approvalOptions(undefined)).find(option=>option.decision===decision),label=option?.label??(decision==='decline'?'Decline':decision);
    button.textContent=view.status==='resolved'?'Resolved':view.status==='submitting'&&saved?.decision===decision?'Sending…':saved&&view.status==='error'&&saved.decision===decision?`Retry ${label.toLowerCase()}`:label;
    button.disabled=!option||['loading','resolved','unavailable','submitting'].includes(view.status)||!!saved&&saved.decision!==decision||!!saved&&!controller.record(target).uncertain;
    button.title=view.detail??option?.warning??label;
    button.setAttribute('aria-label',button.textContent);
  };
  update();button.addEventListener('click',event=>{
    event.preventDefault();event.stopPropagation();
    void controller.submit(target,decision).catch(error=>new Notice(error instanceof Error?error.message:'Cannot send the approval decision.',8000));
  });
  const unsubscribe=controller.subscribe(update),unwatch=controller.watch(target);
  return {button,unsubscribe:()=>{unsubscribe();unwatch();}};
}

/** Source mode retains links; Live Preview replaces only valid approval controls. */
export function approvalEditorExtension(controller:ApprovalController):Extension {
  class ApprovalWidget extends WidgetType {
    private unsubscribe?:()=>void;
    constructor(readonly target:ApprovalTarget,readonly decision:ApprovalDecision){super();}
    eq(other:ApprovalWidget){return questionKey(this.target)===questionKey(other.target)&&this.decision===other.decision;}
    toDOM(view:EditorView){const result=approvalButton(controller,this.target,this.decision,view.dom.ownerDocument);this.unsubscribe=result.unsubscribe;return result.button;}
    destroy(){this.unsubscribe?.();}
  }
  const build=(view:EditorView)=>{
    if(!view.contentDOM.closest('.markdown-source-view')?.classList.contains('is-live-preview'))return Decoration.none;
    return Decoration.set(approvalLinks(view.state.doc.toString()).map(link=>Decoration.replace({widget:new ApprovalWidget(link.target,link.decision)}).range(link.from,link.to)));
  };
  const plugin=ViewPlugin.fromClass(class {
    decorations:DecorationSet;
    constructor(view:EditorView){this.decorations=build(view);}
    update(update:ViewUpdate){if(update.docChanged||update.startState.field(editorLivePreviewField,false)!==update.state.field(editorLivePreviewField,false))this.decorations=build(update.view);}
  },{decorations:value=>value.decorations});
  return [plugin,EditorView.atomicRanges.of(view=>view.plugin(plugin)?.decorations??Decoration.none)];
}
