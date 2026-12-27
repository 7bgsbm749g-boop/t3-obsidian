import {commandId} from '../connection/direct';
import {inlineTurnMessages,turnForMessage,turnPhase,type InlineThreadState,type InlineTurn} from './inline-thread';
import {delegatedTurnIds,turnById,turnsFor} from './inline-delegation';
import {followInlineQuestions,inlineQuestionPhase} from '../interaction/inline-questions';
import {responseHtmlResults,type HtmlResultReference} from '../responses/html-results';
import {visibleInlineInput} from '../responses/input-presentation';
import {localSavePendingMessage,type LocalSavePendingReason} from '../responses/local-response-save';
import {isRunInput} from './run-input';
import type {ThreadTarget} from './thread-target';
import {errorText} from '../shared/values';

export interface RunImportResult {duplicate:boolean;following:boolean;saveState:'saved'|'pending'|'streaming';pendingReason?:LocalSavePendingReason;savedTurnId?:string}
export function runImportResultMessage(result:RunImportResult){
  const message=result.saveState==='saved'?(result.duplicate?'This response is already saved in the note.':'Response imported and saved.'):
    result.saveState==='pending'?`Response is not saved yet. ${localSavePendingMessage(result.pendingReason??'saving')}`:
      result.duplicate?'Existing response reattached; waiting for T3 to finish.':'Response attached; catching up with T3.';
  return message+(result.following?' Later responses are also attached, including completed runs.':'');
}

export interface ImportRun {
  messageId:string;turnId?:string;prompt:string;createdAt:string;
  status:'Running'|'Completed'|'Interrupted'|'Failed'|'Unavailable';
  unavailable?:string;turn?:InlineTurn;
  preview?:{body:string;html:HtmlResultReference[]};
}
/** Availability is one rule, independent of the reason text. Keep diagnostics
 * in importRuns so a stale selection can still explain an attachment failure. */
export function availableImportRun(run:ImportRun){return run.status!=='Unavailable'&&run.unavailable===undefined&&!!run.turnId&&!!run.turn;}
const unsaveable=new WeakSet<ImportRun>(),delegatedGroup=new WeakMap<ImportRun,(savedTurnId?:string)=>string[]>();
/** A completed run with no assistant prose, no active or delivered continuation,
 * and no pending message-type question cannot reach a verified final save. */
export function unsaveableCompletedRun(state:InlineThreadState,turnId:string):boolean {
  if(turnPhase(state,turnId)!=='complete'||inlineTurnMessages(state,turnId).length)return false;
  const questions=followInlineQuestions(state,[turnId]);
  if(questions.waiting)return false;
  const finalTurnId=questions.turnId??turnId;
  return inlineQuestionPhase(state,finalTurnId,questions.follows)==='complete'&&!inlineTurnMessages(state,finalTurnId).length;
}
export const IMPORT_PREVIEW_TEXT_LIMIT=24_000;
/** The display crop never needs an entire multi-megabyte Markdown document.
 * This limit affects the preview only; the imported response is unchanged. */
export function importPreviewText(body:string){
  if(body.length<=IMPORT_PREVIEW_TEXT_LIMIT)return body;
  const prefix=body.slice(0,IMPORT_PREVIEW_TEXT_LIMIT),paragraph=prefix.lastIndexOf('\n\n');
  return paragraph>IMPORT_PREVIEW_TEXT_LIMIT/2?prefix.slice(0,paragraph):prefix;
}
export function importRunPreview(state:InlineThreadState,run:ImportRun,environmentId:string,threadId:string){
  return {body:run.turnId?importPreviewText(inlineTurnMessages(state,run.turnId).map(message=>message.text).join('\n\n')):'',html:responseHtmlResults(state.activities,run.turnId?[run.turnId]:[],environmentId,threadId)};
}
/** Only exact source associations can attach a response; prose is not evidence. */
export function importRuns(state:InlineThreadState):ImportRun[]{
  const roots=new Set<string>(),turns=turnsFor(state),linked=new Set<string>();
  for(const turn of Object.values(turns)){
    if(turn.delegatedParentRunId){linked.add(turn.turnId);linked.add(turn.delegatedParentRunId);}
    const target=turn.delegatedCompletion?.delivery?.messageId&&Object.values(turns).find(item=>item.messageId===turn.delegatedCompletion!.delivery!.messageId);
    if(target){linked.add(turn.turnId);linked.add(target.turnId);}
  }
  for(const handoff of Object.values(state.worktreeHandoffs??{}))if(handoff.status==='scheduled'&&handoff.turnId){linked.add(handoff.sourceTurnId);linked.add(handoff.turnId);}
  for(const child of Object.values(state.subagents??{}))if(child.origin==='app_owned'&&child.completionWake==='always'&&child.completionDelivery?.observedByRunId){linked.add(child.runId);linked.add(child.completionDelivery.observedByRunId);}
  return state.messages.filter(isRunInput).map(message=>{
    const turnId=turnForMessage(state,message.id),createdAt=message.createdAt??'';
    const run:ImportRun={messageId:message.id,turnId,prompt:visibleInlineInput(message.text),createdAt,status:'Unavailable'};
    if(!state.historyComplete)run.unavailable='The complete T3 history is unavailable. Reconnect and try again.';
    else if(!turnId)run.unavailable='T3 has no exact prompt-to-run record for this response. Its text cannot safely be imported as a run.';
    else if(roots.has(turnId))run.unavailable='This message steers another response. Select that run’s first prompt.';
    else if(!Number.isFinite(Date.parse(createdAt)))run.unavailable='T3 has no valid start time for this prompt.';
    else {
      const phase=turnPhase(state,turnId),active=state.session?.activeTurnId===turnId||state.latestTurn?.turnId===turnId&&state.latestTurn.state==='running';
      if(phase==='running'&&!active)run.unavailable='T3 has no completion record for this older response. Its current state cannot be verified.';
      else {
        run.status=phase==='complete'?'Completed':phase==='error'?'Failed':phase==='interrupted'?'Interrupted':'Running';
        const known=turnById(state,turnId);
        run.turn={...known,turnId,messageId:message.id,requestedAt:createdAt,state:known?.state??(phase==='complete'?'completed':phase==='error'?'error':phase==='interrupted'?'interrupted':'running')};
        if(run.status==='Completed'&&unsaveableCompletedRun(state,turnId))unsaveable.add(run);
        else if(linked.has(turnId)){
          const ids=delegatedTurnIds(state,[turnId]);
          delegatedGroup.set(run,savedTurnId=>{if(!savedTurnId)return ids;const at=ids.indexOf(savedTurnId),limit=turns[savedTurnId]?.ordinal;return at>=0?ids.slice(0,at+1):limit!==undefined?ids.filter(id=>(turns[id]?.ordinal??Infinity)<=limit):[turnId];});
        }
      }
    }
    if(turnId)roots.add(turnId);
    return run;
  }).reverse();
}
const IMPORT_NAMESPACE='80c8acde-423d-5c56-86b2-0111455e1959';
export function importBindingId(source:ThreadTarget,messageId:string,notePath:string){
  return commandId(IMPORT_NAMESPACE,JSON.stringify([source.environmentId,source.projectId,source.threadId,messageId,notePath]));
}
export function importFollowId(source:ThreadTarget,notePath:string){
  return commandId(IMPORT_NAMESPACE,JSON.stringify(['follow',source.environmentId,source.projectId,source.threadId,notePath]));
}

/** A finite snapshot in conversation order. Follow starts only after the final
 * selected run. Continue past pending answers, active saves, and an isolated
 * verification wait; stop on note or write errors or two consecutive slow
 * verification checks so retries resume without duplicates. */
export async function attachAllImportRuns(runs:ImportRun[],follow:boolean,attach:(run:ImportRun,follow:boolean,followAfter?:string,followOnly?:boolean)=>Promise<RunImportResult>,now:()=>number=Date.now):Promise<RunImportResult>{
  const available=runs.filter(availableImportRun),ordered=available.filter(run=>!unsaveable.has(run)).reverse();
  if(!ordered.length)throw Error('No available runs to import.');
  const followAfter=available[0].messageId,covered=new Set<string>();
  let duplicate=true,streaming=false,following=false,processed=0,slow=0,last:ImportRun|undefined;
  for(let i=0;i<ordered.length;i++){
    const run=ordered[i];if(run.turnId&&covered.has(run.turnId))continue;
    const isLast=ordered.slice(i+1).every(next=>!!next.turnId&&covered.has(next.turnId));
    let result:RunImportResult;const started=now();
    try{result=await attach(run,follow&&isLast,followAfter);}
    catch(error){throw Error(`${processed} of ${ordered.length} runs processed. ${errorText(error)} Retry All runs to resume without duplicates.`);}
    processed++;last=run;duplicate&&=result.duplicate;streaming||=result.saveState!=='saved';following||=result.following;
    slow=result.pendingReason==='verification'&&now()-started>5_000?slow+1:0;
    if(result.saveState==='pending'&&(!['answer','verification','saving'].includes(result.pendingReason??'')||slow>1))throw Error(`${processed} of ${ordered.length} runs processed. ${runImportResultMessage(result)} Retry All runs after the save issue is resolved.`);
    const group=delegatedGroup.get(run);
    if(group)for(const id of group(result.duplicate&&result.saveState==='saved'?result.savedTurnId??run.turnId:undefined))covered.add(id);
  }
  if(follow&&!following&&last){
    try{following=(await attach(last,true,followAfter,true)).following;}
    catch(error){throw Error(`${processed} of ${ordered.length} runs processed. ${errorText(error)} Retry All runs to resume without duplicates.`);}
  }
  return {duplicate,following,saveState:streaming?'streaming':'saved'};
}
