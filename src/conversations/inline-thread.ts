import {readThreadStreamItem} from '../connection/thread-events';
import {isRecord} from '../shared/values';
import type {ThreadSnapshot,WireRuntimeRequest,WireTurnItem} from '../connection/wire-types';
import {escapeReplyHtml,inRanges,markdownCodeRanges} from '../responses/reply-html';
import {markdownFlowEvents} from '../notes/markdown-flow';
import {contentHash} from '../responses/completion';
import {pendingQuestions,renderAnswerButton} from '../interaction/questions';
import {interactiveApproval,pendingApprovals,renderApproval} from '../interaction/approvals';
import {runTimer,type IntermediateMode,type RunTiming,type FinalAnswerFormat} from '../responses/response-presentation';
import {completeBlocksEnd,selectionRange,steeringSegments,type InlineSteering} from './inline-steering';
import {responseActivityLabel,responseActivityRow} from '../responses/response-activity';
import {visibleInlineInput} from '../responses/input-presentation';
import {responseWork} from '../responses/response-work';
import {applyV2ControlEvent,responseRun} from '../connection/orchestration-v2';
import {responseEmissions,renderProviderError} from '../responses/response-emissions';
import {renderSubmittedAnswer,type SubmittedAnswer} from '../responses/response-answers';
import {resultActivitySuperseded} from '../responses/image-results';
import {responseHtmlResults,renderHtmlResult} from '../responses/html-results';
import {containerStart,responseFrame,responseIds,responseBoundaries} from '../responses/response-container';
import {currentTurn,delegatedWork,turnsFor} from './inline-delegation';
import {mergeWorktreeHandoffs,resolveWorktreeHandoffs,type InlineWorktreeHandoff} from './inline-worktree';
import {readWorktreeSetup,type WorktreeSetup} from '../projects/worktree-setup';
import type {FailedContinuation} from '../responses/failed-continuation';

export interface SelectionAnchor {text:string;start:number;end:number;before:string;after:string}
export interface InlineMessage {id:string;role:string;text:string;turnId:string|null;streaming:boolean;itemId?:string;sequence?:number;updatedAt?:string;createdAt?:string;context?:unknown;createdBy?:string;creationSource?:string;senderThreadId?:string|null;senderThreadTitle?:string;delegatedCompletion?:{parentRunId:string;generation:number;taskIds:string[]}}
export interface InlineActivity {id:string;kind:string;summary:string;turnId:string|null;createdAt?:string;sequence?:number;payload?:Record<string,unknown>}
export interface InlineTurn {turnId:string;state:string;messageId?:string;requestedAt?:string;startedAt?:string|null;completedAt?:string|null;assistantMessageId?:string|null;ordinal?:number;/** The run asked for a worktree and did not start in one. */awaitsWorktree?:boolean;/** The run was cancelled before it started. */skipped?:boolean;delegatedParentRunId?:string;delegatedCompletion?:{disposition:string;delivery?:{messageId:string;generation:number;taskIds:string[]}|null}}
export interface InlineSubagent {childThreadId?:string|null;remoteChild?:unknown;id:string;runId:string;title?:string;status:string;origin?:string;completionWake?:string;completionDelivery?:{state:string;observedByRunId?:string};createdAt?:string;startedAt?:string|null;completedAt?:string|null;updatedAt?:string;driver?:string;providerInstanceId?:string;model?:string|null;modelSelection?:unknown;effort?:string;displayDetail?:string;result?:string|null;progress?:string}
export interface InlineStartRequest {messageId:string;requestedAt:string;sequence:number;activeTurnId?:string;turnId?:string;failed?:boolean}
interface InlineBinding {turnId:string;kind:'explicit'|'timestamp'|'start'|'steer';sequence?:number}
export interface InlineBindingCheckpoint {failedContinuations?:Record<string,FailedContinuation>;worktreeSetup?:WorktreeSetup;protocolVersion?:2;bindings?:Record<string,InlineBinding>;starts?:Record<string,InlineStartRequest>;turns?:Record<string,InlineTurn>;subagents?:Record<string,InlineSubagent>;worktreeHandoffs?:Record<string,InlineWorktreeHandoff>;sequence?:number;inputBoundaries?:Record<string,InlineMessage[]>;inputTurns?:Record<string,string>;session?:{status:string;activeTurnId:string|null;lastError?:string|null};latestTurn?:InlineTurn;htmlResults?:InlineActivity[];imageResults?:InlineActivity[]}
export interface InlineThreadState extends InlineBindingCheckpoint {modelSelection?:import('./model-defaults').ModelSelection;runtimeMode?:string;interactionMode?:'default'|'plan';title?:string;messages:InlineMessage[];activities:InlineActivity[];historyComplete?:boolean;legacyMessageIds?:string[];v2Requests?:Record<string,WireRuntimeRequest>;v2Controls?:Record<string,WireTurnItem>}

export function selectionAnchor(document:string,text:string,start:number,end:number):SelectionAnchor {
  if(!text.trim()||document.slice(start,end)!==text)throw Error('The selected text changed. Select it again before asking T3.');
  return {text,start,end,before:document.slice(Math.max(0,start-24),start),after:document.slice(end,end+24)};
}

export function insertionOffset(document:string,anchor:SelectionAnchor):number {
  const range=selectionRange(document,anchor);
  if(!range)throw Error('The selected text moved or changed. Select it again before asking T3.');
  const lineEnd=document.indexOf('\n',range.to);
  return safeInsertionOffset(document,lineEnd<0?document.length:lineEnd+1);
}

/** Append a response after the note, provided it cannot become code-fence text. */
export function endInsertionOffset(document:string):number {
  return safeInsertionOffset(document,document.length);
}

function safeInsertionOffset(document:string,offset:number):number {
  const open=unclosedTailFence(document.slice(0,offset));
  if(!open)return offset;
  const closed=offset<document.length?codeFences(document).find(fence=>fence.start===open.start&&fence.fences>=2):undefined;
  if(!closed)throw Error('The selection is inside an unclosed Markdown code fence. Close the fence and try again.');
  const lineEnd=document.indexOf('\n',closed.end);
  return lineEnd<0?document.length:lineEnd+1;
}

export function startMarker(id:string){return `<!-- t3-inline:start:${id} -->`;}
export function endMarker(id:string){return `<!-- t3-inline:end:${id} -->`;}
export function activeInlineIds(document:string):string[]{
  return responseIds(document).filter(id=>/^(?:> \[!t3-progress\][+-] )?\*\*[^\n]+ · (?:Sending…?|Importing|Working(?: for)?|Waiting for subagents|Waiting for answer(?=\*\* <span class="send-to-t3-run-timer" data-t3-start="\d+" aria)|Reconnecting)\*\*/m.test(regionBody(document,id)?.body??''));
}
export function failedInlineIds(document:string):string[]{
  return responseIds(document).filter(id=>/^(?:> \[!t3-progress\][+-] )?\*\*[^\n]+ · Error\*\*/m.test(regionBody(document,id)?.body??''));
}
export interface InitialInlineInput {messageId:string;text:string;label?:string;answer?:SubmittedAnswer}
function renderInitialInput(input:InitialInlineInput,createdAt?:string){return input.answer?renderSubmittedAnswer(input.answer,input.text,createdAt):renderInlineInput(input.text,input.label);}

const quoteLines=(lines:string[])=>lines.map(line=>line?`> ${line}`:'>').join('\n');

/** The same neutral user quote is used for initial questions and steering. */
export function renderInlineInput(text:string,label='You'):string {
  const heading=label.replace(/[\r\n\t]+/g,' ').replace(/[\\`*_{}[\]()#+.!>|]/g,'\\$&').slice(0,200);
  return `> [!t3-steering] ${heading}\n${quoteLines(closeOpenFence(visibleInlineInput(text)).split('\n'))}`;
}

export function initialRegion(id:string,initialInput?:InitialInlineInput,threadTitle?:string,mode:IntermediateMode='remove',timing?:RunTiming,phase:'running'|'sending'|'importing'='running'):{text:string;bodyHash:string} {
  const status=`${mode==='collapse'?'> [!t3-progress]+ ':''}**${inlineThreadLabel(threadTitle)} · Working for**${timing?' '+runTimer(timing):''} <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>`;
  const contents=[...(initialInput?[renderInitialInput(initialInput,timing?.startedAt)]:[]),responseActivityRow()].join('\n\n');
  const body=phase!=='running'?renderInlineTurn({messages:[],activities:[]},'',id,phase,mode,undefined,undefined,initialInput,threadTitle,timing).trimEnd():status+(mode==='collapse'?'\n>\n'+quoteLines(contents.split('\n')):'\n\n'+contents);
  // The final blank line also closes the quote in Obsidian Live Preview when
  // this response is the last block in the note.
  return {text:`\n${startMarker(id)}\n${body}\n${endMarker(id)}\n\n`,bodyHash:contentHash(body)};
}

export function regionBody(document:string,id:string):{from:number;to:number;body:string}|null {
  if(document.includes(containerStart(id))){try{const frame=responseFrame(document,id);return frame?{from:frame.bodyFrom,to:frame.bodyTo,body:frame.body}:null;}catch{return null;}}
  return trackedRegion(document,id);
}
function markerLines(document:string) {
  const matches=[...document.matchAll(/<!-- t3-inline:(start|end):([a-z0-9-]+) -->/g)];
  if(!matches.length)return [];
  const code=markdownCodeRanges(document);
  return matches
    .filter(match=>!inRanges(code,match.index));
}
function trackedRegion(document:string,id:string):{from:number;to:number;body:string}|null {
  // An absent exact boundary cannot form a valid region. Avoid parsing an
  // unrelated historical response's whole Markdown document in this case.
  if(!document.includes(startMarker(id))||!document.includes(endMarker(id)))return null;
  const lines=markerLines(document).filter(match=>match[2]===id);
  if(lines.length!==2||lines[0][1]!=='start'||lines[1][1]!=='end')return null;
  const from=lines[0].index+lines[0][0].length+1,to=lines[1].index-1;
  return to>=from?{from,to,body:document.slice(from,to)}:null;
}

/** Remove a completed reply's tracking lines with the final body in one edit. */
export function finalizeRegion(document:string,id:string,expectedHash:string,finalBody:string):{from:number;to:number;text:string}|null {
  if(document.includes(containerStart(id))){
    try{const frame=responseFrame(document,id);if(!frame||contentHash(frame.body)!==expectedHash)return null;return {from:frame.from,to:frame.to,text:`\n${finalBody.replace(/\n+$/,'')}`};}catch{return null;}
  }
  const found=regionBody(document,id);
  if(!found||contentHash(found.body)!==expectedHash||markerLines(found.body).length)return null;
  const start=startMarker(id),end=endMarker(id);
  const from=found.from-start.length-1,endFrom=found.to+1;
  if(document.slice(from,from+start.length)!==start||document.slice(endFrom,endFrom+end.length)!==end)return null;
  // The hidden start marker occupies a line in Live Preview. Keep that line
  // empty when finalizing so the reply does not jump up after it disappears.
  return {from,to:endFrom+end.length,text:`\n${finalBody.replace(/\n+$/,'')}`};
}

/** Keep exact prompt evidence independently of a snapshot's recent transcript. */
export function inlineBindingCheckpoint(state:InlineThreadState):InlineBindingCheckpoint {
  const imageResults=state.activities.filter(activity=>activity.kind==='response.image'&&Array.isArray(activity.payload?.imageSources)&&activity.payload.imageSources.length);
  const htmlResults=state.activities.filter(activity=>activity.kind==='response.html');
  return {failedContinuations:state.failedContinuations,worktreeSetup:state.worktreeSetup,protocolVersion:state.protocolVersion,bindings:state.bindings,starts:state.starts,turns:turnsFor(state),subagents:state.subagents,worktreeHandoffs:state.worktreeHandoffs,sequence:state.sequence,inputBoundaries:state.inputBoundaries,inputTurns:state.inputTurns,session:state.session?{status:state.session.status,activeTurnId:state.session.activeTurnId}:undefined,latestTurn:state.latestTurn,...(htmlResults.length?{htmlResults}:{}),...(imageResults.length?{imageResults}:{})};
}
function retiredV1Turn(turn:InlineTurn):InlineTurn {
  return ['preparing','starting','running','waiting','queued'].includes(turn.state)?{...turn,state:'interrupted'}:turn;
}
function legacyMessages(state:InlineThreadState,turns:Record<string,InlineTurn>,bindings?:Record<string,InlineBinding>){
  if(!state.legacyMessageIds?.length)return state.messages;
  const imported=new Set(state.legacyMessageIds);
  let assistantTurns:Map<string,string[]>|undefined;
  const turnsForAssistant=(messageId:string)=>{
    if(!assistantTurns){
      assistantTurns=new Map();
      for(const turn of Object.values(turns))if(turn.assistantMessageId){
        const list=assistantTurns.get(turn.assistantMessageId);
        if(list)list.push(turn.turnId);else assistantTurns.set(turn.assistantMessageId,[turn.turnId]);
      }
    }
    return assistantTurns.get(messageId)??[];
  };
  return state.messages.map(message=>{
    if(message.turnId||!imported.has(message.id))return message;
    const ids=message.role==='user'&&bindings?.[message.id]?[bindings[message.id].turnId]:message.role==='assistant'?turnsForAssistant(message.id):[];
    return ids.length===1?{...message,turnId:ids[0]}:message;
  });
}
export function restoreInlineBindings(state:InlineThreadState,saved?:InlineBindingCheckpoint):InlineThreadState {
  if(state.protocolVersion===2&&saved&&saved.protocolVersion!==2)saved={...saved,sequence:undefined,starts:undefined,session:undefined,latestTurn:undefined};
  if(saved?.sequence!==undefined&&state.sequence!==undefined&&saved.sequence>state.sequence)return {...saved,messages:[],activities:[...saved.htmlResults??[],...saved.imageResults??[]].filter(activity=>validActivity(activity)&&['response.html','response.image'].includes(activity.kind)),historyComplete:false};
  const turns={...saved?.turns};
  for(const [id,turn] of Object.entries(turnsFor(state)))turns[id]={...turns[id],...turn,...(turns[id]?.messageId?{messageId:turns[id].messageId,requestedAt:turns[id].requestedAt}:{})};
  for(const [messageId,binding] of Object.entries(saved?.bindings??{}))if(state.legacyMessageIds?.includes(messageId)&&!state.turns?.[binding.turnId]&&turns[binding.turnId])turns[binding.turnId]=retiredV1Turn(turns[binding.turnId]);
  const latestTurn=state.latestTurn??saved?.latestTurn;
  const bindings={...saved?.bindings,...state.bindings};
  const activities=state.historyComplete===true?state.activities:[...[...saved?.htmlResults??[],...saved?.imageResults??[]].filter(activity=>validActivity(activity)&&['response.html','response.image'].includes(activity.kind)&&!resultActivitySuperseded(activity,state.activities)),...state.activities];
  return establishBindings({...state,failedContinuations:{...saved?.failedContinuations,...state.failedContinuations},worktreeSetup:state.worktreeSetup??saved?.worktreeSetup,worktreeHandoffs:mergeWorktreeHandoffs(saved?.worktreeHandoffs,state.worktreeHandoffs),activities,messages:legacyMessages(state,turns,bindings),subagents:{...saved?.subagents,...state.subagents},session:state.session??saved?.session,inputBoundaries:{...saved?.inputBoundaries,...state.inputBoundaries},inputTurns:{...saved?.inputTurns,...state.inputTurns},sequence:state.sequence??saved?.sequence,latestTurn:latestTurn?turns[latestTurn.turnId]??latestTurn:undefined,turns,bindings,starts:{...saved?.starts,...state.starts}});
}
function establishBindings(state:InlineThreadState):InlineThreadState {
  const bindings={...state.bindings},turns={...state.turns},starts={...state.starts};
  if(state.latestTurn)turns[state.latestTurn.turnId]={...turns[state.latestTurn.turnId],...state.latestTurn};
  // Canonical recovery can confirm observed steering even when the feed stops
  // before its next output. Require the saved exact request and active run,
  // output created afterwards, and no authoritative newer primary association.
  const startEntries=Object.entries(starts);
  if(startEntries.some(([,request])=>!request.failed&&!request.turnId&&request.activeTurnId)){
    const turnsByRequestedAt=new Map<string,{count:number;firstId:string}>();
    for(const t of Object.values(turns))if(t.requestedAt!==undefined){
      const entry=turnsByRequestedAt.get(t.requestedAt);
      if(entry)entry.count++;else turnsByRequestedAt.set(t.requestedAt,{count:1,firstId:t.turnId});
    }
    const maxAssistantCreated=new Map<string,number>();
    for(const m of state.messages)if(m.role==='assistant'&&m.turnId!==null){
      const parsed=Date.parse(m.createdAt??'');
      if(Number.isFinite(parsed)){
        const prev=maxAssistantCreated.get(m.turnId);
        if(prev===undefined||parsed>prev)maxAssistantCreated.set(m.turnId,parsed);
      }
    }
    for(const [id,request] of startEntries)if(!request.failed&&!request.turnId&&request.activeTurnId){
      const turn=turns[request.activeTurnId],created=Date.parse(request.requestedAt);
      const reqEntry=turnsByRequestedAt.get(request.requestedAt);
      const crossed=!!reqEntry&&(reqEntry.count>1||reqEntry.firstId!==request.activeTurnId);
      const active=state.session?.activeTurnId===request.activeTurnId||turn?.state==='completed'&&Date.parse(turn.completedAt??'')>=created;
      const latestAssistant=maxAssistantCreated.get(request.activeTurnId);
      if(!crossed&&active&&latestAssistant!==undefined&&latestAssistant>=created)starts[id]={...request,turnId:request.activeTurnId};
    }
  }
  let userCreatedAtCounts:Map<string,number>|undefined;
  let turnsByMessageId:Map<string,Set<string>>|undefined;
  let unboundTurnsByRequestedAt:Map<string,Set<string>>|undefined;
  const ensureIndexes=()=>{
    if(turnsByMessageId)return;
    userCreatedAtCounts=new Map();
    for(const m of state.messages)if(m.role==='user'&&m.createdAt)userCreatedAtCounts.set(m.createdAt,(userCreatedAtCounts.get(m.createdAt)??0)+1);
    turnsByMessageId=new Map();
    unboundTurnsByRequestedAt=new Map();
    for(const t of Object.values(turns)){
      if(t.messageId){
        let set=turnsByMessageId.get(t.messageId);
        if(!set){set=new Set();turnsByMessageId.set(t.messageId,set);}
        set.add(t.turnId);
      }else if(t.requestedAt){
        let set=unboundTurnsByRequestedAt.get(t.requestedAt);
        if(!set){set=new Set();unboundTurnsByRequestedAt.set(t.requestedAt,set);}
        set.add(t.turnId);
      }
    }
  };
  const recordTurnMessage=(turn:InlineTurn,messageId:string)=>{
    turns[turn.turnId]={...turn,messageId};
    if(!turnsByMessageId)return;
    if(!turn.messageId&&turn.requestedAt){
      const unbound=unboundTurnsByRequestedAt!.get(turn.requestedAt);
      unbound?.delete(turn.turnId);
    }
    let set=turnsByMessageId.get(messageId);
    if(!set){set=new Set();turnsByMessageId.set(messageId,set);}
    set.add(turn.turnId);
  };
  for(const message of state.messages){
    if(message.role!=='user')continue;
    if(message.turnId&&message.delegatedCompletion&&turns[message.turnId])turns[message.turnId]={...turns[message.turnId],delegatedParentRunId:message.delegatedCompletion.parentRunId};
    const request=starts[message.id];
    if(request?.failed)continue;
    if(message.turnId){
      bindings[message.id]={turnId:message.turnId,kind:'explicit'};
      const turn=turns[message.turnId];
      if(turn&&!turn.messageId&&(!message.createdAt||turn.requestedAt===message.createdAt))recordTurnMessage(turn,message.id);
      continue;
    }
    ensureIndexes();
    const byMsg=turnsByMessageId!.get(message.id);
    const byTime=message.createdAt&&userCreatedAtCounts!.get(message.createdAt)===1?unboundTurnsByRequestedAt!.get(message.createdAt):undefined;
    const matchCount=(byMsg?.size??0)+(byTime?.size??0);
    // A provider turn shared by steering must not steal the primary timestamp.
    if(matchCount===1){
      const turnId=byMsg?.size?byMsg.values().next().value!:byTime!.values().next().value!;
      const matched=turns[turnId],kind=matched.messageId===message.id?'start':'timestamp',previous=bindings[message.id];
      recordTurnMessage(matched,message.id);
      // This sequence marks when the association was first observed, not the
      // global watermark of every later snapshot. Exact start event sequences
      // remain in starts and are never replaced by this inferred evidence.
      bindings[message.id]={turnId,kind,sequence:previous?.turnId===turnId&&previous.kind===kind?previous.sequence:state.sequence};continue;
    }
    if(request?.turnId&&!bindings[message.id])bindings[message.id]={turnId:request.turnId,kind:request.activeTurnId===request.turnId?'steer':'start',sequence:state.sequence};
  }
  for(const [id,binding] of Object.entries(bindings)){
    const request=starts[id],turn=turns[binding.turnId];
    // Canonical latestTurn.requestedAt may be the provider's session-start
    // timestamp. Once the exact primary message is proven, retain its actual
    // start request timestamp independently of that provider clock.
    if(request&&!request.failed&&binding.kind!=='steer'&&turn?.messageId===id){
      turns[binding.turnId]={...turn,requestedAt:request.requestedAt};
      starts[id]={...request,turnId:binding.turnId};
    }
  }
  return resolveWorktreeHandoffs({...state,bindings,starts,turns,latestTurn:state.latestTurn?turns[state.latestTurn.turnId]:undefined});
}

export function applyThreadItem(previous:InlineThreadState,input:unknown):{state:InlineThreadState;sequence?:number} {
  const item=readThreadStreamItem(input);
  if(item.kind==='snapshot'&&item.snapshot.thread.protocolVersion===2&&previous.protocolVersion!==2)previous={...previous,sequence:undefined};
  const sequence=item.kind==='snapshot'?item.snapshot.snapshotSequence:item.kind==='event'?item.event.sequence:undefined;
  if(sequence!==undefined&&(!Number.isSafeInteger(sequence)||sequence<0))return {state:previous};
  if(previous.sequence!==undefined&&sequence!==undefined&&(sequence<previous.sequence||item.kind==='event'&&sequence===previous.sequence))return {state:previous};
  let state=sequence===undefined?previous:{...previous,sequence};
  const finish=(next:InlineThreadState)=>({state:establishBindings(next),sequence});
  if(item.kind==='snapshot'){
    const thread=item.snapshot.thread;
    const turns=turnsFor(state);
    for(const [id,turn] of Object.entries(thread.turns??{}))turns[id]={...turns[id],...turn};
    let latestTurn=thread.latestTurn??undefined;
    if(latestTurn){
      const saved=turns[latestTurn.turnId];
      latestTurn={...saved,...latestTurn,...(saved?.messageId?{messageId:saved.messageId,requestedAt:saved.requestedAt}:{})};
      turns[latestTurn.turnId]=latestTurn;
    }
    // V1 import preserves transcript IDs but removes provider runs. Retained
    // old response bindings are terminal; never attach them to a new app run.
    if(thread.protocolVersion===2)for(const [messageId,binding] of Object.entries(state.bindings??{})){
      if(thread.legacyMessageIds?.includes(messageId)&&!thread.turns?.[binding.turnId]&&turns[binding.turnId])turns[binding.turnId]=retiredV1Turn(turns[binding.turnId]);
    }
    const messages=legacyMessages({...state,messages:thread.messages.filter(validMessage),legacyMessageIds:thread.legacyMessageIds},turns,state.bindings);
    const currentActivities:InlineActivity[]=Array.isArray(thread.activities)?thread.activities.filter(validActivity):[];
    const activities=item.snapshot.page?.hasMore?[...state.activities.filter(activity=>['response.html','response.image'].includes(activity.kind)&&!resultActivitySuperseded(activity,currentActivities)),...currentActivities]:currentActivities;
    return finish({...state,protocolVersion:thread.protocolVersion,legacyMessageIds:thread.legacyMessageIds,title:typeof thread.title==='string'?thread.title:state.title,messages,activities,session:thread.session??undefined,latestTurn,turns,subagents:{...state.subagents,...thread.subagents},worktreeHandoffs:mergeWorktreeHandoffs(state.worktreeHandoffs,thread.worktreeHandoffs),v2Requests:thread.v2Requests,v2Controls:thread.v2Controls,historyComplete:!item.snapshot.page?.hasMore});
  }
  if(item.kind!=='event')return {state:previous};
  const event=item.event;
  const {type,payload:p}=event;
  if(type==='thread.worktree-setup'){
    const setup=readWorktreeSetup(p,event.aggregateId);
    if(!setup||state.worktreeSetup&&setup.sequence<=state.worktreeSetup.sequence)return {state:previous};
    return finish({...state,worktreeSetup:setup});
  }
  if(type==='thread.run-updated'&&typeof p.id==='string'){
    const turn={...state.turns?.[p.id],...responseRun(p,state.messages)},turns:Record<string,InlineTurn>={...state.turns,[p.id]:turn};
    const queued=p.status==='queued',newest=!queued&&(!state.latestTurn||p.ordinal>=(state.latestTurn.ordinal??0));
    const latestTurn=newest?turn:state.latestTurn;
    const ownsActive=state.session?.activeTurnId===p.id;
    const active=Object.values(turns).filter(t=>t.state==='running').sort((a,b)=>(a.ordinal??0)-(b.ordinal??0)).at(-1);
    const session=active?{status:'running',activeTurnId:active.turnId}:newest||ownsActive?{status:turn.state==='error'?'error':turn.state==='interrupted'?'stopped':'ready',activeTurnId:null}:state.session;
    return finish({...state,turns,latestTurn,session});
  }
  if(type==='v2.turn-item.updated'||type==='v2.runtime-request.updated'||type==='v2.subagent.updated')return finish(applyV2ControlEvent(state,event));
  if(type==='thread.metadata-updated'&&typeof p.title==='string')return finish({...state,title:p.title});
  if(type==='thread.message-sent'&&typeof p.messageId==='string'&&typeof p.text==='string'&&typeof p.role==='string'){
    const old=state.messages.find(m=>m.id===p.messageId);
    const senderThreadId=p.senderThreadId!==undefined?p.senderThreadId:old?.senderThreadId;
    const senderThreadTitle=senderThreadId?state.messages.find(m=>m.senderThreadId===senderThreadId&&m.senderThreadTitle)?.senderThreadTitle:undefined;
    const message:InlineMessage={id:p.messageId,role:p.role,turnId:p.turnId??null,streaming:p.streaming===true,text:old&&!p.replace?(p.streaming?old.text+p.text:p.text||old.text):p.text,itemId:p.itemId??old?.itemId,updatedAt:p.updatedAt??old?.updatedAt,createdAt:old?.createdAt??p.createdAt,context:p.context??old?.context,createdBy:p.createdBy??old?.createdBy,creationSource:p.creationSource??old?.creationSource,senderThreadId,senderThreadTitle,delegatedCompletion:p.delegatedCompletion??old?.delegatedCompletion};
    const latestTurn=p.role==='assistant'&&p.turnId&&state.latestTurn&&state.latestTurn.turnId===p.turnId?{...state.latestTurn,assistantMessageId:p.messageId}:state.latestTurn;
    const starts={...state.starts};
    // T3's detail stream omits start requests. A message-mode question
    // resolution and its exact async-answer message carry the same accepted
    // start identity; retain it for the subsequent provider lifecycle. Native
    // answers, bare appended messages and mismatched timestamps prove no start.
    if(p.role==='user'&&p.messageId.startsWith('async-answer:')&&typeof p.createdAt==='string'&&Number.isFinite(Date.parse(p.createdAt))&&!starts[p.messageId]){
      const requestId=p.messageId.slice('async-answer:'.length);
      const resolved=state.activities.find(activity=>activity.kind==='user-input.resolved'&&activity.payload?.requestId===requestId&&activity.payload.responseMode==='message'&&activity.payload.answers&&activity.createdAt===p.createdAt);
      if(resolved)starts[p.messageId]={messageId:p.messageId,requestedAt:p.createdAt,sequence:event.sequence,activeTurnId:state.session?.status==='running'?state.session.activeTurnId??undefined:undefined};
    }
    // A projected prompt plus its start request while the same primary run is
    // active can follow that run's subsequent output. Never use a late prior
    // run, a bare user append, or output created before the request.
    if(p.role==='assistant'&&p.turnId&&state.session?.status==='running'&&state.session.activeTurnId===p.turnId){
      for(const [id,request] of Object.entries(starts))if(!request.failed&&!request.turnId&&request.activeTurnId===p.turnId&&event.sequence>request.sequence&&Date.parse(p.createdAt??'')>=Date.parse(request.requestedAt))starts[id]={...request,turnId:p.turnId};
    }
    const inputBoundaries=p.role==='user'&&!old&&!state.inputBoundaries?.[message.id]?{...state.inputBoundaries,[message.id]:state.messages.filter(m=>m.role==='assistant'&&m.turnId===state.session?.activeTurnId).map(m=>({...m}))}:state.inputBoundaries;
    const inputTurns=p.role==='user'&&!old&&state.session?.status==='running'&&state.session.activeTurnId?{...state.inputTurns,[message.id]:state.session.activeTurnId}:state.inputTurns;
    return finish({...state,inputTurns,inputBoundaries,starts,latestTurn,messages:old?state.messages.map(m=>m.id===message.id?message:m):[...state.messages,message]});
  }
  return finish(state);
}
export function snapshotState(snapshot:ThreadSnapshot):InlineThreadState{return applyThreadItem({messages:[],activities:[]},{kind:'snapshot',snapshot}).state;}
function validMessage(value:unknown):value is InlineMessage{return isRecord(value)&&typeof value.id==='string'&&typeof value.role==='string'&&typeof value.text==='string'&&typeof value.streaming==='boolean';}
function validActivity(value:unknown):value is InlineActivity{return isRecord(value)&&typeof value.id==='string'&&typeof value.kind==='string'&&typeof value.summary==='string';}

/** Bind only exact projected IDs, start-request evidence, or unique primary
 * timestamps. A transcript interval alone cannot exclude unrelated/late runs. */
export function turnForMessage(state:InlineThreadState,messageId:string):string|undefined {
  const message=state.messages.find(m=>m.id===messageId&&m.role==='user');
  if(state.starts?.[messageId]?.failed)return;
  if(message?.turnId)return message.turnId;
  if(state.bindings?.[messageId])return state.bindings[messageId].turnId;
  if(!message)return;
  const turns=turnsFor(state);
  const matches=Object.values(turns).filter(t=>t.messageId===messageId||!t.messageId&&message.createdAt&&t.requestedAt===message.createdAt&&state.messages.filter(m=>m.role==='user'&&m.createdAt===message.createdAt).length===1);
  return matches.length===1?matches[0].turnId:undefined;
}

function safeStatus(value:string){return value.replace(/[\r\n\t]+/g,' ').replace(/[\\`*_{}[\]()#+.!>|]/g,'\\$&').slice(0,180);}
function codeFences(text:string):Array<{start:number;end:number;sequence:string;fences:number}> {
  if(!text.includes('```')&&!text.includes('~~~'))return [];
  const result:Array<{start:number;end:number;sequence:string;fences:number}>=[];
  let open:{start:number;sequence?:string;fences:number}|undefined;
  for(const [kind,token] of markdownFlowEvents(text)){
    if(kind==='enter'&&token.type==='codeFenced')open={start:token.start.offset,fences:0};
    else if(kind==='enter'&&token.type==='codeFencedFence'&&open)open.fences++;
    else if(kind==='enter'&&token.type==='codeFencedFenceSequence'&&open&&!open.sequence)open.sequence=text.slice(token.start.offset,token.end.offset);
    else if(kind==='exit'&&token.type==='codeFenced'&&open){if(open.sequence)result.push({start:open.start,end:token.end.offset,sequence:open.sequence,fences:open.fences});open=undefined;}
  }
  return result;
}
function unclosedTailFence(text:string):{start:number;prefix:string;sequence:string}|undefined {
  const last=codeFences(text).at(-1);
  if(!last||last.fences>=2||last.end<text.length&&/\S|\n\r?\n/.test(text.slice(last.end)))return;
  const lineStart=last.start?text.lastIndexOf('\n',last.start-1)+1:0;
  return {start:last.start,prefix:text.slice(lineStart,last.start).replace(/[^>\t]/g,' '),sequence:last.sequence};
}
function closeOpenFence(text:string):string {
  let result=text;
  for(let step=0;step<4;step++){
    const open=unclosedTailFence(result);if(!open)break;
    result+=`${result.endsWith('\n')?'':'\n'}${open.prefix}${open.sequence}`;
  }
  return result;
}

function tableCells(line:string):string[]|null {
  if(/^ {4}|^\t|^ {0,3}>/.test(line))return null;
  const cells:string[]=[];
  let cell='',escaped=false,backticks=0,wikiLink=false;
  for(let index=0;index<line.length;index++){
    const char=line[index];
    if(escaped){cell+=char;escaped=false;continue;}
    if(char==='\\'){cell+=char;escaped=true;continue;}
    if(char==='`'){
      let end=index+1;while(line[end]==='`')end++;
      const length=end-index;
      backticks=backticks===length?0:backticks||length;
      cell+=line.slice(index,end);index=end-1;continue;
    }
    if(!backticks&&line.slice(index,index+2)==='[['){wikiLink=true;cell+='[[';index++;continue;}
    if(wikiLink&&line.slice(index,index+2)===']]'){wikiLink=false;cell+=']]';index++;continue;}
    if(char==='|'&&!backticks&&!wikiLink){cells.push(cell);cell='';continue;}
    cell+=char;
  }
  cells.push(cell);
  if(cells.length<2)return null;
  if(!cells[0].trim())cells.shift();
  if(!cells.at(-1)?.trim())cells.pop();
  return cells.length?cells:null;
}

function tableStart(lines:string[],index:number):boolean {
  if(index+1>=lines.length)return false;
  const header=tableCells(lines[index]),delimiter=tableCells(lines[index+1]);
  return !!header&&!!delimiter&&header.length===delimiter.length&&delimiter.every(cell=>/^:?-{2,}:?$/.test(cell.trim()));
}

function headingLine(line:string):boolean {
  return /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line);
}

/** Keep prose in the visible reply quote, but render blocks that Obsidian Live
 * Preview handles poorly inside quotes at the document's top level. */
function responseModes(lines:string[]):Array<'quote'|'raw'|'table'> {
  const modes:Array<'quote'|'raw'|'table'>=lines.map(()=>'quote');
  for(let index=0;index<lines.length;){
    const fence=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if(fence&&!(fence[1][0]==='`'&&fence[2].includes('`'))){
      const character=fence[1][0],length=fence[1].length,start=index++;
      while(index<lines.length){
        const closing=/^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[index++]);
        if(closing&&closing[1][0]===character&&closing[1].length>=length)break;
      }
      for(let line=start;line<index;line++)modes[line]='raw';
      continue;
    }
    if(tableStart(lines,index)){
      const start=index;index+=2;
      const columns=tableCells(lines[start])!.length;
      while(index<lines.length&&lines[index].trim()&&tableCells(lines[index])?.length===columns)index++;
      for(let line=start;line<index;line++)modes[line]='table';
      continue;
    }
    if(headingLine(lines[index])){modes[index]='raw';index++;continue;}
    index++;
  }
  return modes;
}

export function quoteResponse(text:string):string {
  const lines=escapeReplyHtml(text).split('\n'),modes=responseModes(lines);
  const segments:Array<{mode:'quote'|'raw'|'table';lines:string[]}>=[];
  for(let index=0;index<lines.length;index++){
    const last=segments.at(-1);
    if(last?.mode===modes[index])last.lines.push(lines[index]);
    else segments.push({mode:modes[index],lines:[lines[index]]});
  }
  if(segments.length===1&&segments[0].mode==='quote')return quoteLines(lines);
  return segments.map(segment=>{
    while(segment.lines[0]==='')segment.lines.shift();
    while(segment.lines.at(-1)==='')segment.lines.pop();
    return segment.mode==='quote'?quoteLines(segment.lines):segment.lines.join('\n');
  }).filter(Boolean).join('\n\n');
}

export const recoveredReplyCandidates=(text:string)=>[quoteResponse(text.trim()),escapeReplyHtml(text.replace(/\n+$/,''))];

/** Completed blocks use normal Markdown. The growing tail stays literal until
 * a blank-line boundary outside a fence, so incomplete syntax cannot repeatedly
 * turn an existing paragraph into a table, heading, or code widget. */
function streamingResponse(text:string):string {
  const boundary=completeBlocksEnd(text);
  const prefix=text.slice(0,boundary).trimEnd(),tail=text.slice(boundary);
  const escaped=tail.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/:::\//g,'&#58;::/').replace(/\n/g,'&#10;');
  return (prefix?closeOpenFence(escapeReplyHtml(prefix))+(tail?'\n\n':''):'')+(tail?`<span class="send-to-t3-stream-tail">${escaped}</span>`:'');
}

/** Select the completed turn's prose consistently for rendering and assets. */
export function inlineTurnMessages(state:InlineThreadState,turnId:string,keepIntermediate=false):InlineMessage[] {
  const messages=state.messages.filter(m=>m.turnId===turnId&&m.role==='assistant');
  const finalId=state.latestTurn?.turnId===turnId?state.latestTurn.assistantMessageId:state.turns?.[turnId]?.assistantMessageId;
  let final=messages.find(m=>m.id===finalId)??messages.at(-1);
  // Some providers seal a checkpoint against the last commentary paragraph
  // just before delivering final prose. Arrival order cannot repair that ID:
  // use only finalized messages created strictly later and before completion.
  const turn=currentTurn(state,turnId);
  const completed=Date.parse(turn?.completedAt??'');
  let latest=Date.parse(final?.createdAt??'');
  if(Number.isFinite(completed)&&Number.isFinite(latest))for(const message of messages){
    const created=Date.parse(message.createdAt??'');
    if(!message.streaming&&created>latest&&created<=completed){final=message;latest=created;}
  }
  return keepIntermediate?messages:final?[final]:[];
}

/** Keep terminal turn evidence when later snapshots omit older metadata.
 * Failed partial output must not become a final answer during continuation. */
export function rememberInlineTurns(state:InlineThreadState,turnIds:string[],saved:Record<string,InlineTurn>={}):Record<string,InlineTurn> {
  const result={...saved};
  for(const turnId of turnIds){
    const phase=turnPhase(state,turnId),turn=currentTurn(state,turnId);
    if(phase==='error'||phase==='interrupted')result[turnId]={...turn,turnId,state:phase};
    else if(phase==='complete'){
      const final=inlineTurnMessages(state,turnId).at(-1);
      if(final&&!final.streaming)result[turnId]={...turn,turnId,state:'completed',assistantMessageId:final.id};
    }
  }
  return result;
}

export function renderInlineTurn(state:InlineThreadState,turnId:string,threadId:string,phase:'sending'|'importing'|'running'|'reconnecting'|'complete'|'interrupted'|'error'|'cancelled'='running',mode:IntermediateMode='remove',environmentId?:string,conversation?:{messages:InlineMessage[];steering:InlineSteering[];preserveHistory?:boolean},initialInput?:InitialInlineInput,threadTitle?:string,timing?:RunTiming,format:FinalAnswerFormat='raw-markdown'):string {
  // Transport retries keep the normal live display and its last known activity.
  if(phase==='reconnecting')phase='running';
  const retain=mode!=='remove';
  const pending=environmentId?pendingQuestions(state.activities).filter(request=>request.turnId===turnId||request.turnId===null||conversation?.messages.some(m=>m.turnId===request.turnId)):[];
  // Completion and final-message delivery can arrive separately. Keep terminal
  // controls terminal, but close history only after the final text is present.
  const completedFinal=phase==='complete'?inlineTurnMessages(state,turnId).at(-1):undefined;
  const finalReady=!!completedFinal&&!completedFinal.streaming;
  const messages=inlineTurnMessages(state,turnId,phase!=='complete'||retain);
  // A continuation uses the same transcript as steering, even before the first
  // steer. Keep the final-only preference for unsteered completed responses.
  const transcript=conversation&&(phase!=='complete'||retain||conversation.steering.length||conversation.preserveHistory)?conversation:undefined;
  const segments=transcript?steeringSegments(transcript.messages,transcript.steering.filter(input=>input.confirmed)):[];
  const all=conversation?.messages??inlineTurnMessages(state,turnId,true);
  const finalIds=new Set<string>();
  // Never guess which live paragraph is the final answer. Completed earlier
  // turns remain identifiable while a continuation or question answer runs.
  for(const turn of new Set(all.map(message=>message.turnId).filter((id):id is string=>!!id))){
    if(turnPhase(state,turn)==='complete'){
      const final=inlineTurnMessages({...state,messages:all},turn).at(-1);if(final)finalIds.add(final.id);
    }
  }
  if(finalReady&&completedFinal)finalIds.add(completedFinal.id);
  const quotedFinal=(id?:string)=>format==='formatted'&&!!id&&finalIds.has(id);
  const growing=(id?:string)=>phase==='running'&&!!all.find(message=>message.id===id)?.streaming;
  const formatProse=(text:string)=>closeOpenFence(escapeReplyHtml(text.replace(/\n+$/,'')));
  const assistant=(text:string,id?:string)=>quotedFinal(id)?closeOpenFence(quoteResponse(text.trim())):growing(id)?streamingResponse(text):formatProse(text);
  const label=inlineThreadLabel(state.title??threadTitle);
  const answer=pending.length?' '+renderAnswerButton({environmentId:environmentId!,threadId,requestId:pending[0].requestId}):'';
  // The run stops at this question. It continues during other questions.
  const blocked=phase==='running'&&pending.some(request=>request.responseMode!=='message');
  const delegated=delegatedWork(state,[turnId]),waiting=phase==='running'&&delegated.paused;
  const handoffError=phase==='error'&&delegated.handoffFailed?'Worktree continuation failed. The response output has been kept.':'';
  const pendingLabel=phase==='importing'?'Importing':'Sending';
  const heading=`**${label} · ${phase==='sending'||phase==='importing'?pendingLabel:blocked?'Waiting for answer':delegated.moving&&phase==='running'?'Moving to worktree':waiting?'Waiting for subagents':phase==='running'?'Working for':phase==='cancelled'?'Stopped':phase==='interrupted'?'Interrupted':'Error'}**`;
  const timer=timing?' '+runTimer(timing):'';
  const spinner=['running','sending','importing'].includes(phase)&&!blocked?' <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>':'';
  const displayedTurns=[...new Set([turnId,...all.map(message=>message.turnId).filter((id):id is string=>!!id)])];
  const {toolGroups,imageRows,workRows,historyRows,currentTool,currentEmission,activityGroup}=responseWork(state,displayedTurns,turnId,phase,mode,waiting,text=>closeOpenFence(escapeReplyHtml(text.trim())),environmentId?{environmentId,threadId}:undefined);
  const htmlResults=responseHtmlResults(state.activities,displayedTurns,environmentId,threadId);
  const htmlBodies:Array<{body:string;at:number;sequence?:number}>=htmlResults.map(reference=>({body:renderHtmlResult(reference),at:Date.parse(state.activities.find(activity=>activity.kind==='response.html'&&activity.payload?.itemId===reference.itemId)?.createdAt??'')||0}));
  if(mode!=='collapse')htmlBodies.push(...imageRows.map(row=>({body:row.body,at:Date.parse(row.createdAt??'')||0,sequence:row.sequence})));
  if(mode!=='collapse')htmlBodies.push(...responseEmissions(state,displayedTurns,text=>closeOpenFence(escapeReplyHtml(text.trim())),undefined,environmentId?{environmentId,threadId}:undefined).filter(item=>item.kind==='response.proposed-plan'||item.kind==='response.plan'&&(retain||phase!=='complete')).map(item=>({body:item.body,at:Date.parse(item.createdAt??'')||0,sequence:item.sequence})));
  htmlBodies.sort((a,b)=>a.at-b.at||(a.sequence??0)-(b.sequence??0));
  let htmlIndex=0;
  const htmlBefore=(at=Infinity,sequence=Infinity)=>{const parts:string[]=[];while(htmlIndex<htmlBodies.length&&(htmlBodies[htmlIndex].at<at||htmlBodies[htmlIndex].at===at&&(htmlBodies[htmlIndex].sequence??0)<=sequence))parts.push(htmlBodies[htmlIndex++].body);return parts.length?parts.join('\n\n')+'\n\n':'';};
  // The session repeats the canonical error item. Show that message once, in
  // its timeline position; older sessions without an item use the same row.
  const lastError=phase==='error'&&(!state.latestTurn||state.latestTurn.turnId===turnId)?state.session?.lastError:undefined;
  const errorShown=lastError&&state.activities.some(activity=>activity.turnId===turnId&&activity.kind==='response.notification'&&activity.payload?.error&&
    (typeof activity.payload.text==='string'?activity.payload.text:activity.summary).trim()===lastError.trim());
  const errorStatus=lastError&&!errorShown?renderProviderError(`session-error:${turnId}`,lastError,state.latestTurn?.completedAt??state.turns?.[turnId]?.completedAt??undefined):'';
  // Each task item stays at its recorded timeline position. Updates to the
  // same item replace it; distinct items keep their own disclosure identity.
  // Entries of another turn can split a group, so the label can only reuse
  // these groups when this is the only displayed turn.
  const activityLabel=!spinner||waiting||currentEmission?'':phase==='running'?responseActivityLabel(state,turnId,displayedTurns.length===1?toolGroups:undefined):pendingLabel;
  const renderBottom=(groupId?:string)=>spinner?`\n\n${waiting?responseActivityRow(delegated.label):currentEmission?.body??responseActivityRow(activityLabel,currentTool?.tool.icon,groupId)}`:'';
  const bottom=renderBottom(activityGroup?.id);
  // A late answer resumes below the completed transcript. Keep its indicator
  // beside the most recent input, including before any follow-up prose arrives.
  const followupIndex=phase!=='complete'&&transcript?.preserveHistory?segments.reduce((last,segment,index)=>segment.role==='user'?index:last,-1):-1;
  const renderInput=(input:InlineSteering|typeof segments[number])=>input.answer?renderSubmittedAnswer(input.answer,input.text,input.createdAt):renderInlineInput(input.text,input.label);
  let prose=transcript?segments.reduce((body,segment,index)=>{
    const rendered=segment.role==='user'?renderInput(segment):assistant(segment.text,segment.messageId);
    const embedded=mode!=='collapse'?htmlBefore(Date.parse(segment.createdAt??all.find(message=>message.id===segment.messageId)?.createdAt??'')||0,all.find(message=>message.id===segment.messageId)?.sequence??Infinity):'';
    const next=(body?body+'\n\n':'')+embedded+rendered;
    return index===followupIndex?`${next}\n\n${heading}${timer}${spinner}${answer}`:next;
  },''):messages.map(message=>message.text.replace(/\n+$/,'')?assistant(message.text,message.id):'').filter(Boolean).join('\n\n');
  if(mode!=='collapse'&&htmlBodies.length){
    if(!transcript)prose=messages.map(message=>htmlBefore(Date.parse(message.createdAt??'')||0,message.sequence??Infinity)+assistant(message.text,message.id)).filter(Boolean).join('\n\n');
    const remaining=htmlBefore();if(remaining)prose+=(prose?'\n\n':'')+remaining.trimEnd();
  }
  // Separate the quote from the inline end marker. Without the blank line,
  // Obsidian treats the marker as a lazy continuation of the last paragraph.
  const approvals=!['complete','interrupted','cancelled'].includes(phase)?pendingApprovals(state.activities).filter(request=>request.turnId===turnId).map(request=>environmentId&&interactiveApproval(request.kind)?renderApproval(request,{environmentId,threadId,requestId:request.requestId}):'Action needed in T3: '+safeStatus(request.summary)).join('\n\n'):'';
  const input=initialInput?`${renderInitialInput(initialInput,timing?.startedAt)}\n\n`:'';
  if(mode==='collapse'){
    const pieces=steeringSegments(all,conversation?.steering.filter(item=>item.confirmed)??[]);
    const title=phase==='complete'?`**${label} · ${pending.length?'Waiting for answer':finalReady?'Worked for':'Working for'}**`:heading;
    // Native work folds keep chronological history and steering segments.
    // Only the current completed turn's
    // last final-message piece stays outside. Frozen prefixes of that same
    // message still belong before their steering input inside the history.
    const finalId=finalReady?inlineTurnMessages({...state,messages:all},turnId).at(-1)?.id:undefined;
    const finalIndex=finalId?pieces.reduce((last,piece,index)=>piece.role==='assistant'&&piece.messageId===finalId?index:last,-1):-1;
    // Initial questions and continuation prompts share steering's history
    // placement. Keep their exact input record separate from turn bindings.
    const history:string[]=[...(initialInput?[renderInitialInput(initialInput,timing?.startedAt)]:[])];let final='';
    let toolIndex=0;
    const toolsBefore=(at=Infinity,sequence=Infinity)=>{while(toolIndex<historyRows.length){const row=historyRows[toolIndex],time=Date.parse(row.createdAt??'')||0;if(time>at||time===at&&row.sequence>sequence)break;history.push(historyRows[toolIndex++].body);}};
    for(const [index,piece] of pieces.entries()){
      const message=state.messages.find(message=>message.id===piece.messageId)??all.find(message=>message.id===piece.messageId),createdAt=piece.createdAt??message?.createdAt;if(createdAt)toolsBefore(Date.parse(createdAt),message?.sequence??Infinity);
      if(index===finalIndex)final=assistant(piece.text,piece.messageId);
      else if(piece.role==='user')history.push(renderInput(piece));
      else if(piece.text.trim())history.push(growing(piece.messageId)?streamingResponse(piece.text):closeOpenFence(escapeReplyHtml(piece.text.trim())));
    }
    toolsBefore();
    // Only offer a group action when its target is in this fold's history.
    const currentHistoryGroup=workRows.find(row=>row.groupId===activityGroup?.id);
    const activity=renderBottom(currentHistoryGroup&&history.includes(currentHistoryGroup.body)?activityGroup?.id:undefined);
    if(activity)history.push(activity.trim());
    // Inputs from every source share one response fold and its total timer.
    // Steering and automatic continuations must not replace its live identity.
    // Completion alone changes the key so the finished history defaults closed.
    const fold=`> [!t3-progress]${finalReady?'-':'+'} ${title}${timer}${spinner}${answer} <span class="send-to-t3-fold-key" data-t3-fold="${encodeURIComponent(`${threadId}:${timing?.startedAt??turnId}:0`)+(finalReady?':complete':':active')}"></span>`+(history.length?'\n>\n'+quoteLines(history.join('\n\n').split('\n')):'');
    const status=handoffError||errorStatus||approvals;
    return fold+(htmlBodies.length?'\n\n'+htmlBodies.map(value=>value.body).join('\n\n'):'')+(final?'\n\n'+final:'')+(status?'\n\n'+status:'')+'\n';
  }
  const toolHistory=(retain||phase!=='complete'?historyRows:[]).map(item=>item.body).join('\n\n');
  if(phase==='complete')return input+(prose?`${prose}\n`:'')+(toolHistory?'\n'+toolHistory+'\n':'')+(answer?`\n${answer.trim()}\n`:'');
  const status=handoffError?'\n\n'+handoffError:errorStatus?'\n\n'+errorStatus:approvals?'\n\n'+approvals:'';
  const contents=[input.trimEnd(),prose].filter(Boolean).join('\n\n');
  const body=contents?`\n\n${contents}\n`:'';
  return `${followupIndex<0?heading+timer+spinner+answer:''}${status}${body}${toolHistory?'\n\n'+toolHistory:''}${bottom}${bottom?'\n':''}`;
}

export function turnPhase(state:InlineThreadState,turnId:string):'running'|'complete'|'interrupted'|'error' {
  if(state.latestTurn?.turnId===turnId&&['completed','interrupted','error'].includes(state.latestTurn.state))return state.latestTurn.state==='completed'?'complete':state.latestTurn.state as 'interrupted'|'error';
  if(state.session?.activeTurnId===turnId)return 'running';
  const known=state.turns?.[turnId];
  if(known&&['completed','interrupted','error'].includes(known.state))return known.state==='completed'?'complete':known.state as 'interrupted'|'error';
  const messages=state.messages.filter(m=>m.turnId===turnId&&m.role==='assistant');
  // In a complete canonical transcript, a newer user-anchored primary turn establishes a
  // boundary: finalized prose entirely before it is no longer streaming.
  // Require timestamps and the actual newer prompt; partial windows, fan-out
  // turns, pending blocking questions and late/streaming messages cannot seal it.
  const boundary=state.latestTurn?.requestedAt,newer=boundary?Date.parse(boundary):NaN;
  if(state.historyComplete&&state.latestTurn?.turnId!==turnId&&Number.isFinite(newer)&&
    state.messages.some(m=>m.role==='user'&&m.createdAt===boundary)&&messages.length&&
    messages.every(m=>!m.streaming&&m.createdAt&&Date.parse(m.createdAt)<newer)&&
    !pendingQuestions(state.activities).some(q=>q.turnId===turnId&&q.responseMode!=='message')){
    return 'complete';
  }
  // A newer session's error/ready status says nothing about this older turn.
  if(state.latestTurn&&state.latestTurn.turnId!==turnId)return 'running';
  if(messages.length&&messages.every(m=>!m.streaming)&&state.session&&['ready','stopped','interrupted','error'].includes(state.session.status))return state.session.status==='error'?'error':state.session.status==='interrupted'?'interrupted':'complete';
  return 'running';
}

/** Generated selections are context, including selections crossing markers. */
export function selectionOverlapsInlineResponse(document:string,range:{start:number;end:number}):boolean {
  if(responseBoundaries(document).some(boundary=>boundary.format==='container'&&boundary.kind==='start'&&(()=>{try{const frame=responseFrame(document,boundary.id);return !!frame&&range.end>frame.from&&range.start<frame.to;}catch{return false;}})()))return true;
  return [...document.matchAll(/<!-- t3-inline:start:([0-9a-f-]{36}) -->/gi)].some(match=>{
    const region=regionBody(document,match[1]);
    return !!region&&range.end>match.index&&range.start<region.to+1+endMarker(match[1]).length;
  });
}

/** Find the response containing the cursor/selection. */
export function inlineTargetAt(document:string,offset:number):string|undefined {
  return responseIds(document).find(id=>{const region=regionBody(document,id);return region&&offset>=region.from&&offset<=region.to;});
}

/** Preserve ordinary follow-up steering when the note has one running reply.
 * Several replies need a cursor-scoped or explicit target. */
export function inlineSteeringTarget(document:string,offset:number,responseId?:string):string|undefined {
  if(responseId)return responseId;
  const active=activeInlineIds(document),cursor=inlineTargetAt(document,offset);
  if(cursor)return active.includes(cursor)?cursor:undefined;
  return active.length===1?active[0]:undefined;
}
export function hasResponseMarkers(document:string,id:string){return responseBoundaries(document).some(boundary=>boundary.id===id);}
/** Thread titles are plain display text, never executable Markdown or HTML. */
function inlineThreadLabel(title?:string){
  const text=(title??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,160);
  return text?text.replace(/[\\`*_{}[\]()#!|]/g,'\\$&').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'):'T3';
}
