import {responseControlsChanged} from './response-controls-event';
import {ChangeSet,EditorSelection,Transaction,type TransactionSpec} from '@codemirror/state';
import {isolateHistory} from '@codemirror/commands';
import {nativeMarkdownView,editorCM} from '../shared/native-editor';
import {errorText} from '../shared/values';
import {scheduleTimeout as setTimeout} from '../shared/clock';
import type {MarkdownView,TFile} from 'obsidian';
import {regionBody,selectionAnchor} from '../conversations/inline-thread';
import {completedSelectionDraft,type InlineSteering} from '../conversations/inline-steering';
import {changedEdits,mergeSavedEdits} from './coordinated-merge';
import {changedInterval} from '../shared/changed-interval';
import {advanceProjection,editableDisplayRange,projectResponses,savedProjection,savedToDisplay,displayToSaved,displayedHistory,historySource,responseRegion,type LocalResponse,type ResponseProjection} from './native-response-projection';
import {ResponseScroll,type ResponseScrollState} from './response-scroll';
import {presentToolGroups,historyToolBody,recoverToolGroups,compactToolGroups,assertCanonicalToolGroups,canonicalToolGroup,toolDisplayOffset,type ToolPresentation} from './response-tool-presentation';
import {responseFrame} from './response-container';
import {ownFoldKey} from './stream-block';
import {localResponseBindings} from './local-response-binding';
import {movedResponse,responseMoveEffect,guardResponseMoveHistory,type ResponseMove} from './response-move';
import {registerNativeDocumentState} from './native-document-state';

interface NativeViewConflict {base:string;local:string;incoming:string;reason:string;awaitingCompletion?:boolean;unsafeIncoming?:boolean}
interface CaretRegion {from:number;to:number;before?:number;after?:number;edges:boolean}
// A native pane replaces its Markdown view/adapters when navigating. Retain
// only small runtime control state, keyed by the original vault file identity.
const scrollStates=new WeakMap<object,Map<TFile,ResponseScrollState>>();
const unsafeOrdinaryLine=/`{3,}|~{3,}|<!|-->|<\?|\?>|\]\]>|<(?:\/?(?:pre|code|script|style|textarea|details)\b)|:::|t3-inline|t3-response|t3-progress|data-t3-|]:/i;
const unsafeOrdinaryEdit=/[\n\r\u2028\u2029`~<>\\:[\]]/;
const unsafeOrdinaryAdjacent=/[`~\\]/;
const unsafeOrdinaryContentStart=/^[\s#\-*+_=><`~[\\:0-9"'(]/;
/** Return the offset of the first ordinary content character after any leading
 * CommonMark block prefix (up to 3 spaces, blockquote/list markers, ATX heading),
 * or -1 if the line can open, close, or alter a structural Markdown/HTML context. */
function safeOrdinaryLineStart(text:string):number {
  if(unsafeOrdinaryLine.test(text))return -1;
  if(text[0]==='\t'||text.startsWith('    '))return -1;
  let pos=/^ {0,3}/.exec(text)![0].length;
  for(;;){
    const rest=text.slice(pos);
    const quote=/^> {0,3}/.exec(rest);
    if(quote){pos+=quote[0].length;continue;}
    const list=/^(?:[-*+]|\d{1,9}[.)]) {1,4}/.exec(rest);
    if(list){pos+=list[0].length;continue;}
    break;
  }
  const heading=/^#{1,6} +/.exec(text.slice(pos));
  if(heading)pos+=heading[0].length;
  if(pos>=text.length||unsafeOrdinaryContentStart.test(text[pos]))return -1;
  return pos;
}
/** Native rendering with a separate saved projection. */
export class NativeResponseView {
  private originalGet:MarkdownView['getViewData'];
  private originalSet:MarkdownView['setViewData'];
  private originalSave:MarkdownView['save'];
  private originalRequestSave:MarkdownView['requestSave'];
  private requestSaveWrapper:MarkdownView['requestSave'];
  private saveFences=0;
  private deferredSave=false;
  private saveBaseline?:{descriptor:PropertyDescriptor;value:unknown};
  private checkedDocuments=new WeakMap<object,ResponseProjection>();
  private checkedTools=new WeakMap<object,ReturnType<typeof compactToolGroups>>();
  private caretRegions=new WeakMap<ResponseProjection,CaretRegion[]>();
  private getWrapper:MarkdownView['getViewData'];
  private setWrapper:MarkdownView['setViewData'];
  private saveWrapper:MarkdownView['save'];
  private projection:ResponseProjection;
  private responses:LocalResponse[]=[];
  private savedTools:ToolPresentation={canonical:'',display:'',groups:[]};
  // View-local rendering backing follows native undo history. Completed tool
  // groups can be deleted and restored.
  private savedToolHistory=new Map<string,{canonical:string;placeholder:string;count:number}>();
  private responseTools=new Map<string,ToolPresentation>();
  private lazyTools=new Map<string,string>();private lazyToolCharacters=0;
  private lazyToolParents=new Map<string,string>();
  private compactTools=true;
  private base:string;
  private diskBase:string;
  private blocked?:NativeViewConflict;
  private blockedDisplay?:string;
  private disposed=false;
  private unloading=false;
  private file:TFile|null;
  private materialized=new Set<string>();
  private localMaterialized=new Set<string>();
  private knownLocal=new Set<string>();
  private ownSave?:{text:string;native?:boolean};
  private incomingRevision=0;
  private materialization?:{after:string;ids:string[]};
  private scroll:ResponseScroll;
  private moveEditor?:object;
  private releaseMoveHistory?:()=>void;
  private releaseDocumentState?:()=>void;
  private caretEditor?:object;
  private releaseCaretFocus?:()=>void;
  constructor(readonly view:MarkdownView,saved:string,private conflict:(record:NativeViewConflict)=>void,private readSaved:()=>Promise<string|undefined>,private normalizeIncoming?:(text:string)=>string,private committedIncoming?:(text:string)=>readonly string[],initial?:{set:MarkdownView['setViewData'];clear:boolean}){
    this.file=view.file;this.base=saved;this.diskBase=saved;this.projection=this.buildProjection(saved,[]);
    const pane=view.leaf??view;let notes=scrollStates.get(pane);
    if(!notes){notes=new Map();scrollStates.set(pane,notes);}
    let scrollState=this.file?notes.get(this.file):undefined;
    if(!scrollState){scrollState={};if(this.file)notes.set(this.file,scrollState);}
    while(notes.size>64)notes.delete(notes.keys().next().value!);
    this.scroll=new ResponseScroll(view,()=>this.currentProjection(),scrollState);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Capture the original identity for exact restoration; each invocation uses the native receiver with .call().
    this.originalGet=view.getViewData;this.originalSet=view.setViewData;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Capture the original identity for exact restoration; each invocation uses the native receiver with .call().
    this.originalSave=view.save;
    this.originalRequestSave=view.requestSave;
    this.requestSaveWrapper=()=>{if(this.unloading&&this.blocked)return;if(this.saveFences){this.deferredSave=true;return;}return this.originalRequestSave.call(view);};
    let initializing=!!initial;
    this.getWrapper=()=>{if(initializing)return saved;const text=this.saved();this.observeNativeSave(text);return text;};
    this.setWrapper=(incoming,clear)=>this.incoming(incoming,clear);
    this.saveWrapper=async clear=>{
      if(this.unloading&&this.blocked)return;
      if(this.saveFences){this.deferredSave=true;return;}
      // With no local response or outstanding native write, unchanged bytes
      // need no save. In particular, do not read a multi-megabyte file twice
      // merely to discover that there is nothing to write. External updates
      // still arrive through the normal incoming-note path.
      if(!clear&&!this.responses.length&&!this.blocked&&!this.ownSave&&nativeMarkdownView(view).saving!==true&&this.saved()===this.diskBase)return;
      const file=view.file;
      const previousDisk=await this.readSaved();
      if(this.saveFences){this.deferredSave=true;return;}
      if(this.disposed||view.file!==file)return;
      if(previousDisk!==undefined){
        // Obsidian's save can return before its debounce reaches disk. Recognize
        // that exact own intent on the next read before merging a later edit or
        // undo against the older baseline. The actual disk bytes remain proof.
        this.acknowledgeOwnSave(previousDisk);
        // A completed file can arrive before its native notification.
        // Check only previously saved response anchors here. Ordinary autosave
        // can bypass view.save, and cross-pane echoes can be ahead of disk; an
        // ordinary difference alone must never overwrite edits or native undo.
        const lost=this.responses.some(response=>{
          try{return !!responseRegion(this.diskBase,response.id)&&!responseRegion(previousDisk,response.id);}catch{return true;}
        });
        if(lost)this.incoming(previousDisk,false);
        this.diskBase=previousDisk;
      }
      const intended=this.saved(),previousBase=this.base;
      // Native document changes schedule autosave for local streaming too.
      // Do not touch the file when its saved projection is already identical.
      if(clear||previousDisk!==intended){this.ownSave={text:intended};await this.originalSave.call(view,clear);}
      const disk=await this.readSaved();
      // Save return alone is not proof. Without adopting a verified own save,
      // a later external edit containing the same ordinary edit could be
      // misclassified as an overlap against an old baseline.
      if(!this.blocked&&view.file===file&&disk===intended){this.diskBase=disk;if(this.base===previousBase)this.base=intended;if(this.ownSave?.text===intended)this.ownSave=undefined;}
    };
    view.getViewData=this.getWrapper;view.setViewData=this.setWrapper;view.save=this.saveWrapper;view.requestSave=this.requestSaveWrapper;
    this.releaseDocumentState=registerNativeDocumentState(view,{
      read:()=>this.getWrapper(),
      baseline:()=>this.blocked?undefined:this.diskBase,
      adopt:text=>{this.reconcileDisk(text);return !this.blocked&&this.diskBase===text;}
    });
    // Install the save boundary before native parsing. Large retained tool
    // output never needs to enter the Live Preview editor merely to be hidden
    // by the next layout event. The canonical file remains the save source.
    if(initial)try{initial.set.call(view,this.projection.display,initial.clear);}catch(error){
      try{initial.set.call(view,saved,initial.clear);this.unwrap();}
      catch{this.block({base:saved,local:saved,incoming:saved,unsafeIncoming:true,reason:'The native editor could not load the retained tool output.'});}
      throw error;
    }finally{initializing=false;}
    // Native loading can create the editor before it restores the saved caret.
    // Run before the next paint; later selection transactions use the same guard.
    void Promise.resolve().then(()=>this.correctCaret());
  }
  responseBody(id:string){return this.responses.find(response=>response.id===id)?.body??regionBody(this.displayed(),id)?.body;}
  registerLocalBindings(ids:readonly string[]){for(const id of ids)this.knownLocal.add(id);}
  private localIds(document:string){return new Set([...this.knownLocal,...localResponseBindings(document).map(binding=>binding.id)]);}
  scrollControl(key:string){return !this.blocked&&!this.disposed?this.scroll.control(key):undefined;}
  /** Text whose fold index stays valid while live replies in this view grow. */
  historySource(document:string){
    if(this.blocked)return document;
    // A checked edit has its projection before this view adopts it.
    const doc=editorCM(this.view.editor)?.state.doc,projection=[this.projection,doc&&this.checkedDocuments.get(doc)].find(value=>value?.display===document);
    return projection?historySource(projection):document;
  }
  /** Live replies that this fold belongs to. */
  liveReplies(key:string){return this.responses.filter(response=>ownFoldKey(response.body)===key).map(response=>response.id);}
  stopControl(key:string):string|undefined {
    if(this.blocked||this.disposed||this.unloading||this.view.file!==this.file||!key.endsWith(':active'))return;
    const matches=this.responses.filter(response=>ownFoldKey(response.body)===key);
    return matches.length===1&&matches[0].stoppable?matches[0].id:undefined;
  }
  toggleScroll(key:string){if(!this.blocked&&!this.disposed)this.scroll.toggle(key);}
  moveControl(key:string):string|undefined {
    if(this.blocked||this.disposed||this.unloading||this.saveFences||this.materialization||this.view.file!==this.file||this.view.getMode()==='preview'||!key.endsWith(':active'))return;
    const matches=this.responses.filter(response=>response.movable&&ownFoldKey(response.body)===key);
    return matches.length===1?matches[0].id:undefined;
  }
  private displayedSavedOffset(offset:number){
    let shift=0;
    for(const group of this.savedTools.groups){
      if(offset>group.canonicalFrom&&offset<group.canonicalTo)throw Error('The drop position is inside a retained tool group.');
      if(offset>=group.canonicalTo)shift+=group.placeholder.length-(group.canonicalTo-group.canonicalFrom);
    }
    for(const range of this.projection.ranges){
      if(offset>range.savedFrom&&offset<range.savedTo)throw Error('The drop position is inside another response.');
      if(offset>=range.savedTo)shift+=range.displayTo-range.displayFrom-(range.savedTo-range.savedFrom);
    }
    return offset+shift;
  }
  moveTarget(key:string,displayOffset:number):{saved:number;display:number}|undefined {
    const id=this.moveControl(key);if(!id)return;
    const projection=this.currentProjection(),position=this.mapSelection(displayOffset,displayOffset).from;
    if(position.kind!=='saved')return;
    const moved=movedResponse(projection.saved,id,position.offset);if(!moved)return;
    return {saved:moved.offset,display:this.displayedSavedOffset(moved.offset)};
  }
  moveResponse(key:string,displayOffset:number):boolean {
    const id=this.moveControl(key),target=id&&this.moveTarget(key,displayOffset),cm=editorCM(this.view.editor);
    if(!id||!target||!cm?.dispatch)return false;
    const before=this.saved(),next=movedResponse(before,id,target.saved);if(!next||next.text===before)return false;
    this.scroll.suspend();
    cm.dispatch(cm.state.update({effects:responseMoveEffect.of({id,key,before,after:next.text,edits:next.edits,inverse:next.inverse}),annotations:[Transaction.userEvent.of('move.response'),isolateHistory.of('full')],filter:false,scrollIntoView:false}));
    const moved=this.saved()===next.text;if(moved)this.view.requestSave();return moved;
  }
  toolGroup(ref:string):string|undefined {
    const known=this.savedToolHistory.get(ref)?.canonical??this.lazyTools.get(ref)??[...this.responseTools.values()].map(presentation=>canonicalToolGroup(presentation,ref)).find(body=>body!==undefined);
    if(known!==undefined)return known;
    const parentRef=this.lazyToolParents.get(ref);
    const parent=parentRef&&(this.savedToolHistory.get(parentRef)?.canonical??[...this.responseTools.values()].map(presentation=>canonicalToolGroup(presentation,parentRef)).find(body=>body!==undefined));
    return parent?canonicalToolGroup(presentToolGroups(historyToolBody(parent),false),ref):undefined;
  }
  renderToolBody(body:string,parentRef?:string){
    const presentation=presentToolGroups(body,false);
    for(const group of presentation.groups){
      if(parentRef){this.lazyToolParents.delete(group.ref);this.lazyToolParents.set(group.ref,parentRef);while(this.lazyToolParents.size>4096)this.lazyToolParents.delete(this.lazyToolParents.keys().next().value!);}
      const original=body.slice(group.canonicalFrom,group.canonicalTo),previous=this.lazyTools.get(group.ref);
      if(previous!==undefined){this.lazyTools.delete(group.ref);this.lazyToolCharacters-=previous.length;}
      this.lazyTools.set(group.ref,original);this.lazyToolCharacters+=original.length;
      while(this.lazyTools.size>256||this.lazyToolCharacters>8_000_000){const [ref,text]=this.lazyTools.entries().next().value!;this.lazyTools.delete(ref);this.lazyToolCharacters-=text.length;}
    }
    return presentation.display;
  }
  private presentationCompactGroups(presentation=this.savedTools):ReturnType<typeof compactToolGroups> {
    return presentation.groups.map(group=>({from:group.displayFrom,to:group.displayTo,ref:group.ref,text:group.placeholder,complete:true}));
  }
  private displayedSavedTools(projection:ResponseProjection):ReturnType<typeof compactToolGroups> {
    let shift=0,rangeIndex=0;
    return this.savedTools.groups.map(group=>{
      while(rangeIndex<projection.ranges.length&&projection.ranges[rangeIndex].savedTo<=group.canonicalFrom){
        const range=projection.ranges[rangeIndex++];
        shift+=(range.displayTo-range.displayFrom)-(range.savedTo-range.savedFrom);
      }
      return {from:group.displayFrom+shift,to:group.displayTo+shift,ref:group.ref,text:group.placeholder,complete:true};
    });
  }
  private displayCompactGroups(compact:ReturnType<typeof compactToolGroups>,ranges:readonly {savedFrom:number;savedTo:number;displayFrom:number;displayTo:number}[]):ReturnType<typeof compactToolGroups> {
    if(!compact.length||!ranges.length)return compact;
    let shift=0,rangeIndex=0;
    return compact.map(group=>{
      while(rangeIndex<ranges.length&&ranges[rangeIndex].savedTo<=group.from){
        const range=ranges[rangeIndex++];
        shift+=(range.displayTo-range.displayFrom)-(range.savedTo-range.savedFrom);
      }
      return shift?{...group,from:group.from+shift,to:group.to+shift}:group;
    });
  }
  private canonicalOffsetFromGroups(compact:ReturnType<typeof compactToolGroups>,offset:number){
    let shift=0;
    for(const actual of compact){const group=this.savedToolHistory.get(actual.ref);if(!group||actual.text!==group.placeholder)throw Error('The retained tool summary changed.');if(offset<=actual.from)break;if(offset<actual.to)throw Error('The saved offset is inside a tool summary.');shift+=group.canonical.length-(actual.to-actual.from);}
    return offset+shift;
  }
  private canonicalOffset(display:string,offset:number){
    const compact=display===this.savedTools.display?this.presentationCompactGroups(this.savedTools):compactToolGroups(display);
    return this.canonicalOffsetFromGroups(compact,offset);
  }
  private restoreSavedTools(display:string,presentation=this.savedTools,compact?:ReturnType<typeof compactToolGroups>){
    if(display===presentation.display)return presentation.canonical;
    let cursor=0;const parts:string[]=[],counts=new Map<string,number>();
    for(const actual of compact??compactToolGroups(display)){
      const group=this.savedToolHistory.get(actual.ref),count=(counts.get(actual.ref)??0)+1;counts.set(actual.ref,count);
      if(!group||!actual.complete||actual.text!==group.placeholder||count>group.count)throw Error('The retained tool summary changed or was copied.');
      parts.push(display.slice(cursor,actual.from),group.canonical);cursor=actual.to;
    }
    parts.push(display.slice(cursor));return parts.join('');
  }
  private canonicalProjection(projection:ResponseProjection,presentation=this.savedTools,compact?:ReturnType<typeof compactToolGroups>):ResponseProjection {
    const groups=compact??(projection.saved===presentation.display?this.presentationCompactGroups(presentation):compactToolGroups(projection.saved));
    const saved=this.restoreSavedTools(projection.saved,presentation,groups);
    return {...projection,saved,ranges:projection.ranges.map(range=>({...range,savedFrom:this.canonicalOffsetFromGroups(groups,range.savedFrom),savedTo:this.canonicalOffsetFromGroups(groups,range.savedTo)}))};
  }
  private buildProjection(saved:string,responses:readonly LocalResponse[]):ResponseProjection {
    assertCanonicalToolGroups(saved);for(const response of responses)assertCanonicalToolGroups(response.body);
    const compact=this.view.getState?.().source!==true;
    const savedTools=compact?presentToolGroups(saved):{canonical:saved,display:saved,groups:[]},responseTools=new Map<string,ToolPresentation>();
    const counts=new Map<string,number>();
    for(const group of savedTools.groups){
      const count=(counts.get(group.ref)??0)+1;counts.set(group.ref,count);
      this.savedToolHistory.set(group.ref,{canonical:saved.slice(group.canonicalFrom,group.canonicalTo),placeholder:group.placeholder,count:Math.max(count,this.savedToolHistory.get(group.ref)?.count??0)});
    }
    const displayed=responses.map(response=>{const presentation=compact?presentToolGroups(response.body):{canonical:response.body,display:response.body,groups:[]};responseTools.set(response.id,presentation);return {...response,body:presentation.display};});
    const projection=this.canonicalProjection(projectResponses(savedTools.display,displayed),savedTools);
    this.savedTools=savedTools;this.responseTools=responseTools;this.compactTools=compact;
    this.checkedDocuments=new WeakMap();
    this.checkedTools=new WeakMap();
    return projection;
  }
  private restoreSaved(display:string){return this.restoreSavedTools(savedProjection(display,this.projection));}
  /** Obsidian's source mode serializes its immutable CodeMirror document.
   * The same document object always yields the same bytes, so the idle tick
   * reuses one string instead of rebuilding the whole note on every read. */
  private displayCache?:{doc:object;text:string;projection:ResponseProjection};
  private savedCache?:{display:string;projection:ResponseProjection;tools:unknown;saved:string};
  private sourceDocument():object|undefined {
    const view=this.view as MarkdownView&{currentMode?:unknown;editMode?:{cm?:unknown}},cm=editorCM(this.view.editor);
    // Only Obsidian's own source mode reads this exact editor's document.
    return cm&&view.currentMode!==undefined&&view.currentMode===view.editMode&&view.editMode?.cm===cm?cm.state.doc:undefined;
  }
  private displayed():string {
    const doc=this.sourceDocument(),cache=this.displayCache;
    if(doc&&cache?.doc===doc){
      // Share the validated projection's string so later exact comparisons
      // with it are identity checks. Compare once per projection.
      if(cache.projection!==this.projection){cache.projection=this.projection;if(cache.text===this.projection.display)cache.text=this.projection.display;}
      return cache.text;
    }
    let text=this.originalGet.call(this.view);
    if(text===this.projection.display)text=this.projection.display;
    this.displayCache=doc?{doc,text,projection:this.projection}:undefined;
    return text;
  }
  private nativeCheckpoint(){return this.saveBaseline?this.saveBaseline.value:nativeMarkdownView(this.view).lastSavedData;}
  /** TextFileView's debounce retains its original save function. Its call to
   * getViewData is followed synchronously by lastSavedData and saving=true.
   * Observe that capture on the next microtask; ordinary reads and incoming
   * pane updates alone are not evidence of a native save. Disk readback still
   * has to match before this checkpoint advances the merge baseline. */
  private observeNativeSave(text:string){
    const native=nativeMarkdownView(this.view);
    if(this.saveFences||native.saving!==false||native.lastSavedData===text)return;
    const revision=this.incomingRevision;
    void Promise.resolve().then(()=>{
      if(this.disposed||this.view.file!==this.file||revision!==this.incomingRevision||native.saving!==true)return;
      if(this.nativeCheckpoint()===text)this.ownSave={text,native:true};
    });
  }
  private acknowledgeOwnSave(document:string){
    if(this.ownSave?.text!==document)return;
    if(this.ownSave.native){
      const native=nativeMarkdownView(this.view),checkpoint=this.nativeCheckpoint();
      if(native.saving!==false)return;
      if(checkpoint!==document){this.ownSave=undefined;return;}
    }
    // A conflict may have been recorded before the captured autosave was
    // observed. Rebase only on this proven own write, never on arbitrary disk
    // text or a common prefix. Keep current local typing for the retry.
    if(this.blocked&&!this.blocked.unsafeIncoming)this.blocked={...this.blocked,base:document};
    this.base=document;this.diskBase=document;this.ownSave=undefined;
  }
  saved():string {
    if(this.blocked)throw Error(this.blocked.reason);
    return this.localSaved();
  }
  /** Discovery can schedule recovery for a blocked pane. This is a read-only
   * projection; all file writes continue to use saved() and the save fence. */
  recoveryDocument():string {return this.blocked&&this.displayed()===this.blockedDisplay?this.blocked.local:this.localSaved();}
  private localSaved():string {
    const display=this.displayed(),memo=this.savedCache;
    // Unchanged native bytes and the same validated projection give the same
    // saved text. Any edit yields a new display string and a full check.
    if(memo&&memo.display===display&&memo.projection===this.projection&&memo.tools===this.savedTools)return memo.saved;
    const saved=this.checkedSaved(display);
    this.savedCache={display,projection:this.projection,tools:this.savedTools,saved};
    return saved;
  }
  private checkedSaved(display:string):string {
    if(!this.projection.ranges.length&&display===this.projection.saved)return display;
    const doc=editorCM(this.view.editor)?.state.doc,cached=doc&&this.checkedDocuments.get(doc);
    if(cached&&cached.display===display){this.projection=cached;return cached.saved;}
    // Reuse only this view's already validated projection and only when its
    // actual native bytes are identical. Every ordinary edit takes the full
    // projection path; a cached whole-note snapshot never strips changed text.
    return display===this.projection.display?this.projection.saved:this.restoreSaved(display);
  }
  currentProjection():ResponseProjection{
    if(this.blocked)throw Error(this.blocked.reason);
    if(this.displayed()===this.projection.display)return this.projection;
    const doc=editorCM(this.view.editor)?.state.doc,cached=doc&&this.checkedDocuments.get(doc);
    if(cached&&cached.display===this.displayed())return this.projection=cached;
    const saved=this.saved();
    this.projection=this.buildProjection(saved,this.responses);
    return this.projection;
  }
  /** Prompt/context reads retain full tool output and local response bodies.
   * This is deliberately separate from the saved projection and CM offsets. */
  canonicalDisplayed(){return projectResponses(this.saved(),this.responses).display;}
  sourceSelections(document:string,ranges:readonly [number,number][]){
    const current=projectResponses(this.saved(),this.responses);
    // The live response can grow while the chooser or image preparation waits.
    // Compare ordinary source, then map through the captured response lengths.
    if(savedProjection(document,current)!==current.saved)throw Error('The source note changed before steering.');
    const projection={...current,display:document,ranges:current.ranges.map(range=>{const captured=responseRegion(document,range.id)!;return {...range,displayFrom:captured.from,displayTo:captured.to};})};
    return ranges.map(([from,to])=>{
      if(projection.ranges.some(range=>from<range.displayTo&&to>range.displayFrom))throw Error('Generated responses cannot be consumed as steering source.');
      const start=displayToSaved(projection,from),end=displayToSaved(projection,to);
      if(start.kind!=='saved'||end.kind!=='saved')throw Error('The steering source overlaps a response.');
      return selectionAnchor(projection.saved,projection.saved.slice(start.offset,end.offset),start.offset,end.offset);
    });
  }
  canonicalSelection(from:number,to:number){
    const projection=this.currentProjection();
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<from||to>projection.display.length)throw Error('The selected display range changed.');
    const groups=compactToolGroups(projection.display),reference=groups.some(group=>from<group.to&&to>group.from);
    // A partial compact summary names its complete retained tool group. Never
    // treat a few placeholder characters as the selected canonical output.
    let expandedFrom=from,expandedTo=to;
    for(const group of groups){if(from>group.from&&from<group.to)expandedFrom=group.from;if(to>group.from&&to<group.to)expandedTo=group.to;}
    const mapped=this.mapSelection(expandedFrom,expandedTo),canonical=projectResponses(projection.saved,this.responses);
    const position=(value:typeof mapped.from)=>{
      if(value.kind==='saved')return savedToDisplay(canonical,value.offset);
      const range=canonical.ranges.find(range=>range.id===value.id);if(!range)throw Error('The selected response changed.');
      const offset=range.displayFrom+value.offset;if(offset<range.displayFrom||offset>range.displayTo)throw Error('The selected response offset changed.');return offset;
    };
    const start=position(mapped.from),end=position(mapped.to);if(start>end||end>canonical.display.length)throw Error('The canonical selection changed.');
    return {document:canonical.display,start,end,text:canonical.display.slice(start,end),reference:reference||mapped.from.kind==='response'||mapped.to.kind==='response'};
  }
  mapSelection(from:number,to:number){
    const projection=this.currentProjection();
    const position=(offset:number,end:boolean)=>{
      const found=displayToSaved(projection,offset);
      if(found.kind==='saved')return {kind:'saved' as const,offset:this.canonicalOffset(savedProjection(projection.display,projection),found.offset)};
      const {id,offset:local}=found,range=projection.ranges.find(range=>range.id===id)!,prefix=responseFrame(this.projection.display,id)!.bodyFrom-range.displayFrom,presentation=this.responseTools.get(id);
      if(!presentation||local<prefix||local>prefix+presentation.display.length)return found;
      const mapped=toolDisplayOffset(presentation,local-prefix);return {kind:'response' as const,id,offset:prefix+(mapped.kind==='canonical'?mapped.offset:end?mapped.to:mapped.from)};
    };
    return {from:position(from,false),to:position(to,true)};
  }
  setResponses(responses:readonly LocalResponse[],inputs:readonly {id:string;steering:InlineSteering[]}[]=[]){
    if(this.disposed)throw Error('Native response view is disposed.');
    if(this.blocked)throw Error(this.blocked.reason);
    const cm=editorCM(this.view.editor);
    if(cm?.dispatch&&cm!==this.moveEditor){this.releaseMoveHistory?.();this.moveEditor=cm;this.releaseMoveHistory=guardResponseMoveHistory(cm,(transaction,move)=>this.moveTransaction(transaction,move));}
    const before=this.saved();let saved=before;
    for(const input of inputs)if(responses.some(response=>response.id===input.id))saved=completedSelectionDraft(saved,input.id,input.steering);
    if(saved===before&&this.compactTools===(this.view.getState?.().source!==true)&&responses.length===this.responses.length&&responses.every((response,index)=>response.id===this.responses[index].id&&response.body===this.responses[index].body&&response.movable===this.responses[index].movable&&response.stoppable===this.responses[index].stoppable&&response.followable===this.responses[index].followable&&response.followPaused===this.responses[index].followPaused)&&this.displayed()===this.projection.display){this.correctCaret();return;}
    const projection=this.buildProjection(saved,responses);
    this.responses=responses.map(response=>({...response}));this.projection=projection;
    for(const response of responses)this.materialized.delete(response.id);
    this.render(projection.display,false);
    if(saved!==before)this.view.requestSave();
  }
  private notifyControls(){
    const element=this.view.contentEl,win=element?.ownerDocument.defaultView;
    if(win)element.dispatchEvent(new win.Event(responseControlsChanged,{bubbles:true}));
  }
  private render(display:string,clear:boolean){
    this.notifyControls();
    const current=this.displayed(),change=changedInterval(current,display);
    if(!change){this.correctCaret();this.scroll.updated();return;}
    const cm=editorCM(this.view.editor);
    if(!clear&&this.view.getMode()!=='preview'&&cm){
      // Streaming updates map selections and ordinary undo history without
      // becoming user undo steps. Native rendering and folds stay in place.
      const edit={from:change.from,to:change.to,insert:change.text},changes=cm.state.changes(edit);
      const heightEffect=this.scroll.preserveHeight(display,changes);
      const selection=this.outsideResponseSelection(cm.state.selection.map(changes),cm.state.selection,this.projection);
      cm.dispatch({changes,...(selection?{selection}:{}),effects:heightEffect?[heightEffect]:[],annotations:[Transaction.addToHistory.of(false),Transaction.userEvent.of('send-to-t3-projection')],filter:false,scrollIntoView:false});
    }else {this.scroll.clearHeight();this.originalSet.call(this.view,display,clear);}
    this.scroll.updated();
  }
  private incoming(incoming:string,clear:boolean){
    if(this.disposed)return this.originalSet.call(this.view,incoming,clear);
    this.incomingRevision++;
    if(this.view.file!==this.file){this.unwrap();return this.originalSet.call(this.view,incoming,clear);}
    // Another pane can echo the committed file with remaining local response
    // bodies still displayed. Compare the exact saved projection to the
    // durable materialization intent, rather than those transient bodies.
    if(this.normalizeIncoming){try{incoming=this.normalizeIncoming(incoming);}catch{/* Preserve ambiguous boundaries for the conflict path. */}}
    if(this.materialization?.after===incoming){
      const intent=this.materialization;
      if(this.resolveCommitted(incoming,intent.ids,clear))this.materialization=undefined;return;
    }
    const committed=this.committedIncoming?.(incoming)??[];
    if(committed.length){this.resolveCommitted(incoming,committed,clear);return;}
    if(this.blocked)throw Error(this.blocked.reason);
    // Obsidian synchronizes native editor data between panes before disk
    // autosave. Its setViewData payload can therefore be a displayed document.
    // Strip only this view's exact registered marker pairs; malformed/missing
    // pairs still take the preserved-conflict path below.
    if(this.projection.ranges.length){try{incoming=savedProjection(incoming,this.projection);}catch{/* Final materialization or damaged boundaries: retain exact incoming bytes. */}}
    if(compactToolGroups(incoming).length){
      try{incoming=this.restoreSavedTools(incoming);}catch(error){
        const local=this.saved();let canonical=local,unsafeIncoming=true;
        try{canonical=recoverToolGroups(incoming,this.savedTools);assertCanonicalToolGroups(canonical);projectResponses(canonical,this.responses);unsafeIncoming=false;}catch{/* Retain the save boundary until recovery or a file switch. */}
        this.block({base:this.base,local,incoming:canonical,unsafeIncoming,reason:errorText(error)});return;
      }
    }
    const local=this.saved();
    // A local binding ends when its block disappears through Sync or an edit.
    const localIds=this.localIds(this.base);
    for(const id of localIds)this.localMaterialized.add(id);
    this.responses=this.responses.filter(response=>!localIds.has(response.id)||!!responseRegion(incoming,response.id));
    if(this.ownSave?.text===incoming&&(!this.ownSave.native||this.nativeCheckpoint()===incoming))this.base=incoming;
    const edits=changedEdits(this.base,local);
    if([...this.materialized].some(id=>!this.localMaterialized.has(id)&&responseRegion(incoming,id))){this.block({base:this.base,local,incoming,reason:'An incoming note resurrected an already materialized response anchor.'});return;}
    // Obsidian may load our own just-saved projection during a mode switch or
    // echo. Identical local/incoming edits are already the same revision.
    const merge=incoming===local?{ok:true as const,text:local}:mergeSavedEdits(this.base,incoming,edits);
    if(!merge.ok){this.block({base:this.base,local,incoming,reason:merge.reason});return;}
    try{
      // A disappearance is not sufficient proof of final materialization or
      // deletion. Do not let a stale Sync version erase an active registration.
      const projection=this.buildProjection(merge.text,this.responses);
      this.base=incoming;this.projection=projection;
      this.render(projection.display,clear);
      if(merge.text!==incoming)this.view.requestSave();
    }catch(error){
      const reason=errorText(error);
      // Sync can deliver the final note before its independent completion
      // receipt. Preserve both versions and fence autosave while the manager
      // obtains proof; a missing marker alone is not a user-edit conflict.
      const awaitingCompletion=reason==='The exact durable response anchor is missing.';
      this.block({base:this.base,local,incoming,reason,...(awaitingCompletion?{awaitingCompletion:true}:{})});
    }
  }
  editSaved(saved:string){
    if(this.blocked)throw Error(this.blocked.reason);
    this.projection=this.buildProjection(saved,this.responses);this.render(this.projection.display,false);this.view.requestSave();
  }
  conflictRecord(){return this.blocked;}
  reconcileDisk(document:string){
    this.acknowledgeOwnSave(document);
    if(this.blocked){if(!this.blocked.unsafeIncoming)this.adoptSaved(document);this.saved();return;}
    if(document!==this.diskBase){this.incoming(document,false);if(!this.blocked)this.diskBase=document;}
  }
  /** A newly attached pane can already contain unsaved ordinary text. Use
   * the native saved baseline and a fenced full disk read before treating its
   * creation bytes as a final-write snapshot. Compact summaries never supply
   * canonical backing for this boundary. */
  initializeDiskBaseline(disk:string,materializing=false){
    if(this.blocked){if(materializing)return;throw Error(this.blocked.reason);}
    const local=this.saved(),baseline=typeof this.saveBaseline?.value==='string'?this.saveBaseline.value:this.base;
    try{assertCanonicalToolGroups(baseline);assertCanonicalToolGroups(disk);}catch(error){
      const reason=errorText(error);
      this.block({base:this.base,local,incoming:local,unsafeIncoming:true,reason});throw error;
    }
    // A separately verified pending commit can have removed its anchor before
    // the native file notification. Retain the full original native baseline
    // for resolveCommitted's ordinary-edit merge; this does not adopt bytes.
    if(materializing){this.base=baseline;this.diskBase=baseline;return;}
    const merge=disk===local?{ok:true as const,text:local}:mergeSavedEdits(baseline,disk,changedEdits(baseline,local));
    if(!merge.ok){this.block({base:baseline,local,incoming:disk,reason:merge.reason});throw Error(merge.reason);}
    try{
      const projection=this.buildProjection(merge.text,this.responses);
      this.base=disk;this.diskBase=disk;this.projection=projection;this.render(projection.display,false);
      if(merge.text!==disk)this.view.requestSave();
    }catch(error){const reason=errorText(error);this.block({base:baseline,local,incoming:disk,reason});throw error;}
  }
  markMaterialized(id:string){if(this.localIds(this.base).has(id))this.localMaterialized.add(id);this.materialized.add(id);}
  /** Reconcile a fresh saved revision with current ordinary typing. Conflicting
   * edits stay visible; reading disk never authorizes discarding the editor. */
  adoptSaved(saved:string,completed:readonly string[]=[]){
    if(this.disposed||!this.blocked)return false;
    let projection:ResponseProjection;
    const responses=this.responses.filter(response=>!completed.includes(response.id));
    let merged:string;
    try{
      if([...this.materialized,...completed].some(id=>responseRegion(saved,id)))return false;
      const local=this.recoveryDocument(),result=mergeSavedEdits(this.blocked.base,saved,changedEdits(this.blocked.base,local));
      if(!result.ok){this.blocked={...this.blocked,local,incoming:saved};return false;}
      merged=result.text;projection=this.buildProjection(merged,responses);
    }catch{return false;}
    this.responses=responses;this.base=saved;this.diskBase=saved;this.ownSave=undefined;this.blocked=undefined;this.unloading=false;this.projection=projection;
    for(const id of completed)this.materialized.add(id);
    this.render(projection.display,false);if(merged!==saved)this.view.requestSave();return true;
  }
  hasMaterialized(id:string){return this.materialized.has(id);}
  responseIds(){return this.responses.map(response=>response.id);}
  resolveCommitted(saved:string,ids:readonly string[],clear=false){
    if(this.disposed)return false;
    const base=this.blocked?.base??this.base;
    for(const id of this.localIds(base))this.localMaterialized.add(id);
    // A native file update can load the exact verified bytes before this runs.
    // The old projection no longer has anchors in that committed document.
    const local=this.displayed()===saved?this.blocked?.local??this.base:this.recoveryDocument();
    const merge=mergeSavedEdits(base,saved,changedEdits(base,local));
    if(!merge.ok){if(!this.blocked||this.blocked.awaitingCompletion)this.block({base,local,incoming:saved,reason:merge.reason});return false;}
    const responses=this.responses.filter(r=>!ids.includes(r.id));
    let projection:ResponseProjection;
    try{
      if(ids.some(id=>responseRegion(saved,id)))throw Error('The saved result still contains a response anchor.');
      projection=this.buildProjection(merge.text,responses);
    }catch(error){if(!this.blocked||this.blocked.awaitingCompletion)this.block({base,local,incoming:saved,reason:errorText(error)});return false;}
    // All validation precedes this single transition. A failed merge cannot
    // retire a response, clear a conflict or briefly render an empty anchor.
    this.blocked=undefined;this.unloading=false;this.base=saved;this.diskBase=saved;this.ownSave=undefined;this.responses=responses;this.projection=projection;
    for(const id of ids)this.markMaterialized(id);
    this.render(projection.display,clear);
    if(merge.text!==saved)this.view.requestSave();return true;
  }
  isDisposed(){return this.disposed;}
  private unwrap(){
    this.releaseCaretFocus?.();this.releaseCaretFocus=undefined;this.caretEditor=undefined;
    this.releaseDocumentState?.();this.releaseDocumentState=undefined;
    this.scroll.dispose();
    this.releaseMoveHistory?.();this.releaseMoveHistory=undefined;this.moveEditor=undefined;
    if(this.view.getViewData===this.getWrapper)this.view.getViewData=this.originalGet;
    if(this.view.setViewData===this.setWrapper)this.view.setViewData=this.originalSet;
    if(this.view.save===this.saveWrapper)this.view.save=this.originalSave;
    if(this.view.requestSave===this.requestSaveWrapper)this.view.requestSave=this.originalRequestSave;
    this.savedToolHistory.clear();this.displayCache=undefined;this.savedCache=undefined;
    this.lazyTools.clear();this.lazyToolCharacters=0;
    this.lazyToolParents.clear();
    this.disposed=true;
    this.notifyControls();
  }
  private block(record:NativeViewConflict){this.scroll.suspend();this.blockedDisplay=this.displayed();this.blocked=record;this.notifyControls();this.conflict(record);}
  /** Install before vault.process, which can notify native views synchronously.
   * The incoming bytes may be displayed, but the save is unconfirmed until the
   * disk readback succeeds. */
  prepareMaterialization(before:string,after:string,ids:readonly string[]){
    if(this.saved()!==before)throw Error('The native saved projection changed before materialization.');
    // The caller has read this exact saved revision and checked every pane.
    // Another pane may have saved a new registration before this pane's own
    // save acknowledgement advanced its baseline. Materialize against that
    // checked revision, not the earlier document without the registration.
    this.base=before;
    this.materialization={after,ids:[...ids]};
  }
  cancelMaterialization(){this.materialization=undefined;}
  /** Cancel the constructor-bound debounce and drain any save that already
   * captured bytes before taking the final-write snapshot. New autosaves wait
   * until checked materialization and disk readback have both finished. */
  async beginFinalSave(review=false):Promise<()=>void>{
    this.saveFences++;let released=false;
    const release=()=>{if(released)return;released=true;if(--this.saveFences===0){
      const baseline=this.saveBaseline;if(baseline){Object.defineProperty(this.view,'lastSavedData',{...baseline.descriptor,value:baseline.value});this.saveBaseline=undefined;}
      if(this.deferredSave){this.deferredSave=false;this.originalRequestSave.call(this.view);}
    }};
    try{
      (this.originalRequestSave as typeof this.originalRequestSave&{cancel?:()=>void})?.cancel?.();
      if(!review&&!this.blocked)this.saved();
      if(this.saveFences===1){
        // TextFileView's requestSave closes over its constructor-bound save.
        // That debounce cannot be cancelled through requestSave. While held,
        // its unchanged-data check must see the same honest saved projection
        // as getViewData. Keep the real baseline separately for later saves.
        const descriptor=Object.getOwnPropertyDescriptor(this.view,'lastSavedData');
        if(descriptor){
          if(!descriptor.configurable||!('value' in descriptor))throw Error('This native save cannot be fenced safely.');
          this.saveBaseline={descriptor,value:descriptor.value};
          Object.defineProperty(this.view,'lastSavedData',{configurable:true,enumerable:descriptor.enumerable,get:()=>this.blocked?this.saveBaseline!.value:this.saved(),set:value=>{this.saveBaseline!.value=value;}});
        }
        if(nativeMarkdownView(this.view).dirty)this.deferredSave=true;
      }
      const drain=async()=>{while(nativeMarkdownView(this.view).saving){await new Promise<void>(resolve=>setTimeout(resolve,10));}};
      await drain();
      const disk=await this.readSaved();
      if(this.disposed||this.view.file!==this.file)throw Error('The native view closed before final delivery.');
      if(disk!==undefined){
        this.acknowledgeOwnSave(disk);
        if(!review&&this.blocked&&!this.blocked.unsafeIncoming)this.adoptSaved(disk);
      }
      if(!review)this.saved();
      return release;
    }catch(error){release();throw error;}
  }
  private moveTransaction(transaction:Transaction,move:ResponseMove):TransactionSpec|undefined {
    if(transaction.docChanged||this.moveControl(move.key)!==move.id)return;
    try{
      const current=this.saved(),merged=mergeSavedEdits(move.before,current,move.edits);
      if(!merged.ok)return;
      const next=this.buildProjection(merged.text,this.responses),start=transaction.startState.doc;
      const edits=changedEdits(start.toString(),next.display).map(edit=>({from:edit.from,to:edit.to,insert:edit.text}));
      const selection=transaction.startState.selection.map(ChangeSet.of(edits,start.length));
      this.projection=next;
      return {changes:edits,selection,annotations:[Transaction.addToHistory.of(false),Transaction.userEvent.of('send-to-t3-projection')],filter:false,scrollIntoView:false};
    }catch{return;}
  }
  private protectedCaretRegions(projection:ResponseProjection):CaretRegion[]{
    let regions=this.caretRegions.get(projection);if(regions)return regions;
    regions=projection.ranges.map(range=>({from:range.displayFrom,to:range.displayTo,before:range.displayFrom,after:range.displayTo,edges:false}));
    for(const block of displayedHistory(projection))regions.push({from:block.from,to:block.to,before:block.from>0?block.from-1:undefined,after:block.to<projection.display.length?block.to+1:undefined,edges:true});
    regions.sort((a,b)=>a.from-b.from);this.caretRegions.set(projection,regions);return regions;
  }
  private correctCaret(){
    if(this.disposed||this.view.file!==this.file||this.view.getMode()==='preview')return;
    const cm=editorCM(this.view.editor);if(!cm?.state||!cm.dispatch)return;
    if(cm!==this.caretEditor){
      this.releaseCaretFocus?.();this.caretEditor=cm;
      const focus=()=>this.correctCaret();cm.contentDOM?.addEventListener?.('focus',focus,true);
      this.releaseCaretFocus=()=>cm.contentDOM?.removeEventListener?.('focus',focus,true);
    }
    try{
      const projection=this.currentProjection();
      // A note consisting solely of history has no source position outside it.
      // Keep native text focus out, without inserting a saved padding line.
      if(this.view.getState?.().source!==true&&this.protectedCaretRegions(projection).some(region=>region.edges&&region.before===undefined&&region.after===undefined)){cm.contentDOM?.blur?.();return;}
      const selection=this.outsideResponseSelection(cm.state.selection,cm.state.selection,projection);
      if(selection)cm.dispatch({selection,filter:false,scrollIntoView:false});
    }catch{/* A conflicting note remains available for recovery. */}
  }
  private outsideResponseSelection(selection:EditorSelection,previous:EditorSelection,projection:ResponseProjection):EditorSelection|undefined {
    if(this.view.getState?.().source===true)return;
    const protectedRegions=this.protectedCaretRegions(projection);if(!protectedRegions.length)return;
    let changed=false;
    const ranges=selection.ranges.map((caret,index)=>{
      if(!caret.empty&&caret.from===0&&caret.to===projection.display.length)return caret;
      const containing=(position:number)=>protectedRegions.find(range=>range.edges?position>=range.from&&position<=range.to:position>range.from&&position<range.to);
      const response=containing(caret.head),anchorResponse=containing(caret.anchor);
      if(!response&&!anchorResponse)return caret;
      const old=previous.ranges[index]?.head??previous.main.head;
      // Native callout editing selects the whole body, rather than placing a
      // cursor. Keep that path outside too. Browser text selection remains
      // independent; note-wide selections with endpoints outside still work.
      if(response&&response===anchorResponse){
        const before=response.before??response.after,after=response.after??response.before;
        if(before===undefined||after===undefined)return caret;
        const head=old<=response.from?after:old>=response.to?before:caret.head-response.from<response.to-caret.head?before:after;
        changed=true;
        return EditorSelection.cursor(head);
      }
      const forward=caret.anchor<caret.head;
      changed=true;
      return EditorSelection.range(anchorResponse?(forward?anchorResponse.before??anchorResponse.after:anchorResponse.after??anchorResponse.before)??caret.anchor:caret.anchor,response?(forward?response.after??response.before:response.before??response.after)??caret.head:caret.head);
    });
    return changed?EditorSelection.create(ranges,selection.mainIndex):undefined;
  }
  filterTransaction(transaction:Transaction):Transaction|TransactionSpec[] {
    if(this.disposed)return transaction;
    const cm=editorCM(this.view.editor);
    if(!cm?.state||cm.state!==transaction.startState)return transaction;
    if(!transaction.docChanged){
      if(!transaction.selection)return transaction;
      try{
        const projection=this.checkedDocuments.get(transaction.startState.doc)??this.currentProjection();
        const selection=this.outsideResponseSelection(transaction.newSelection,transaction.startState.selection,projection);
        // A caret inside a native callout makes Live Preview expose its HTML.
        // Correct it in the same transaction, before Obsidian can render it.
        return selection?[transaction,{selection,sequential:true}]:transaction;
      }catch{return transaction;}
    }
    if(this.unloading)return [];
    try{
      // A compact shell is presentation, not editable output. Ordinary edits
      // may remove its whole range; partial edits would lose retained bytes.
      let current:string|undefined;
      const currentText=()=>current??(current=transaction.startState.doc.toString());
      let projection=this.checkedDocuments.get(transaction.startState.doc);
      let groups=this.checkedTools.get(transaction.startState.doc);
      if(!groups){
        const text=currentText();
        if(text===this.projection.display){
          projection??=this.projection;
          this.checkedDocuments.set(transaction.startState.doc,projection);
          groups=this.displayedSavedTools(projection);
        }else{
          const allGroups=compactToolGroups(text);
          transaction.changes.iterChangedRanges((from,to)=>{if(allGroups.some(group=>from<group.to&&to>group.from&&!(from<=group.from&&to>=group.to)||from===to&&from>group.from&&from<group.to))throw Error('The retained tool summary is only partly edited.');});
          if(!projection){projection=this.buildProjection(this.restoreSaved(text),this.responses);this.checkedDocuments.set(transaction.startState.doc,projection);}
          groups=allGroups.filter(group=>!projection!.ranges.some(range=>group.from>=range.displayFrom&&group.to<=range.displayTo));
        }
        this.checkedTools.set(transaction.startState.doc,groups);
      }
      if(!projection){
        const text=currentText();
        projection=text===this.projection.display?this.projection:this.buildProjection(this.restoreSaved(text),this.responses);
        this.checkedDocuments.set(transaction.startState.doc,projection);
      }
      transaction.changes.iterChangedRanges((from,to)=>{
        if(!editableDisplayRange(projection,from,to))throw Error('Generated response text is protected.');
        if(groups.some(group=>from<group.to&&to>group.from&&!(from<=group.from&&to>=group.to)||from===to&&from>group.from&&from<group.to))throw Error('The retained tool summary is only partly edited.');
      });
      // A same-line edit strictly after an unchanged safe block prefix, outside
      // every response range, history block and retained tool summary, without
      // structural delimiters, cannot alter Markdown flow, code, HTML, response
      // boundaries or retained shells. Map proven ranges and canonical bytes
      // directly; structural edits keep the full validation below.
      const regions=this.protectedCaretRegions(projection);
      let ordinary=true;
      transaction.changes.iterChanges((from,to,fromB,toB,inserted)=>{
        if(!ordinary)return;
        const before=transaction.startState.doc.lineAt(from),after=transaction.newDoc.lineAt(fromB);
        if(to>before.to||toB>after.to){ordinary=false;return;}
        if(regions.some(region=>before.from<=region.to&&before.to>=region.from)||groups.some(group=>before.from<=group.to&&before.to>=group.from)){ordinary=false;return;}
        const beforeStart=safeOrdinaryLineStart(before.text),afterStart=safeOrdinaryLineStart(after.text);
        if(beforeStart<0||afterStart!==beforeStart||from<before.from+beforeStart||before.text.slice(0,beforeStart)!==after.text.slice(0,beforeStart)){ordinary=false;return;}
        if(before.number>1&&transaction.startState.doc.line(before.number-1).text.includes(']:')){ordinary=false;return;}
        const prevChar=from>before.from?before.text[from-before.from-1]:'',nextChar=to<before.to?before.text[to-before.from]:'';
        if(unsafeOrdinaryAdjacent.test(prevChar)||unsafeOrdinaryAdjacent.test(nextChar)||unsafeOrdinaryEdit.test(inserted.toString()+transaction.startState.doc.sliceString(from,to)))ordinary=false;
      });
      let next:ResponseProjection;
      if(ordinary){
        const savedOffset=(position:number)=>{
          let shift=0;
          for(const group of groups){
            if(position<group.to)break;
            const retained=this.savedToolHistory.get(group.ref);
            if(!retained)throw Error('The retained tool details are unavailable.');
            shift+=retained.canonical.length-(group.to-group.from);
          }
          for(const range of projection.ranges){
            if(position<range.displayTo)break;
            shift+=(range.savedTo-range.savedFrom)-(range.displayTo-range.displayFrom);
          }
          return position+shift;
        };
        let saved='',display='',savedCursor=0,displayCursor=0;
        transaction.changes.iterChanges((from,to,_fromB,_toB,inserted)=>{
          const text=inserted.toString(),start=savedOffset(from),end=savedOffset(to);
          saved+=projection.saved.slice(savedCursor,start)+text;savedCursor=end;
          display+=projection.display.slice(displayCursor,from)+text;displayCursor=to;
        });
        saved+=projection.saved.slice(savedCursor);
        display+=projection.display.slice(displayCursor);
        const ranges=projection.ranges.map(range=>{
          const displayFrom=transaction.changes.mapPos(range.displayFrom,1),displayTo=transaction.changes.mapPos(range.displayTo,-1),shift=displayFrom-range.displayFrom;
          return {...range,displayFrom,displayTo,savedFrom:range.savedFrom+shift,savedTo:range.savedTo+shift};
        });
        next={saved,display,ranges};
        this.caretRegions.set(next,regions.map(region=>{
          const from=transaction.changes.mapPos(region.from,1),to=transaction.changes.mapPos(region.to,-1);
          return region.edges?{from,to,before:from>0?from-1:undefined,after:to<display.length?to+1:undefined,edges:true}:{from,to,before:from,after:to,edges:false};
        }));
        this.checkedTools.set(transaction.newDoc,groups.map(group=>({...group,from:transaction.changes.mapPos(group.from,1),to:transaction.changes.mapPos(group.to,-1)})));
      }else {
        const advanced=advanceProjection(transaction,projection);
        const compact=advanced.saved===this.savedTools.display?this.presentationCompactGroups(this.savedTools):compactToolGroups(advanced.saved);
        next=this.canonicalProjection(advanced,this.savedTools,compact);
        this.checkedTools.set(transaction.newDoc,this.displayCompactGroups(compact,advanced.ranges));
      }
      this.checkedDocuments.set(transaction.newDoc,next);
      if(this.blocked)this.blocked={...this.blocked,local:next.saved};
      const selection=this.outsideResponseSelection(transaction.newSelection,transaction.startState.selection.map(transaction.changes),next);
      return selection?[transaction,{selection,sequential:true}]:transaction;
    }catch{return [];}
  }
  /** Remove local output before unwrapping the save boundary. A conflict must
   * first reach a safe saved projection; unwrapping a blocked view could save bad data. */
  dispose(detached=false){
    if(this.disposed)return;
    this.scroll.dispose();
    if(this.view.file!==this.file){this.unwrap();return;}
    if(this.blocked?.unsafeIncoming){this.unloading=true;return;}
    // Unload must retain the user's current ordinary buffer, including typing
    // after a conflict. Transient response bodies still stay out of autosave.
    let saved=this.recoveryDocument();
    if(this.blocked){const merge=mergeSavedEdits(this.blocked.base,this.blocked.incoming,changedEdits(this.blocked.base,saved));if(merge.ok)saved=merge.text;}
    try{assertCanonicalToolGroups(saved);}catch{this.unloading=true;return;}
    if(detached){
      // Native close can still ask for data after the leaf disappears. Keep
      // exact canonical bytes available without rebuilding a dead editor.
      // If Obsidian reuses this view, its next load restores native methods.
      this.unwrap();
      const view=this.view,originalGet=this.originalGet,originalSet=this.originalSet,get=()=>saved,set:MarkdownView['setViewData']=(incoming,clear)=>{
        if(view.getViewData===get)view.getViewData=originalGet;
        if(view.setViewData===set)view.setViewData=originalSet;
        return originalSet.call(view,incoming,clear);
      };
      view.getViewData=get;view.setViewData=set;return;
    }
    this.responses=[];this.projection=projectResponses(saved,[]);this.render(saved,false);
    this.unwrap();
  }
}
