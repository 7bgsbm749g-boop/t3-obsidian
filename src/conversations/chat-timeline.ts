import {inlineTurnMessages,turnForMessage,type InlineActivity,type InlineMessage,type InlineSubagent,type InlineThreadState,type InlineTurn} from './inline-thread';
import {incomingDisplayTurn,steeringBoundary,steeringSegments,type InlineSteering} from './inline-steering';
import {visibleInlineInput} from '../responses/input-presentation';
import {responseWork} from '../responses/response-work';
import {responseActivityLabel,responseActivityRow} from '../responses/response-activity';
import {currentTurn,delegatedWork,turnById} from './inline-delegation';
import type {SubagentSource} from '../responses/response-subagents';

export interface ChatSegment {id:string;turnId:string;input?:InlineMessage;progress:InlineMessage[];final?:InlineMessage;results:Array<{id:string;text:string}>;history:Array<{id:string;text:string;kind:'prose'|'work';createdAt?:string;sequence:number}>;activity?:string;label:string;active:boolean;steer:boolean;timing?:{startedAt:string;finishedAt?:string}}

interface MessageSnap {
  ref:InlineMessage;id:string;role:string;text:string;turnId:string|null;
  streaming:boolean;createdAt?:string;updatedAt?:string;sequence?:number;
}
interface ActivitySnap {
  ref:InlineActivity;id:string;kind:string;summary:string;turnId:string|null;
  createdAt?:string;sequence?:number;payload?:Record<string,unknown>;
}
interface CachedTurnSegments {
  sourceKey:string;
  turnRef:InlineTurn;turnState:string;turnStartedAt?:string|null;turnRequestedAt?:string;turnCompletedAt?:string|null;turnAssistantMessageId?:string|null;
  currentTurnRef?:InlineTurn;currentCompletedAt?:string|null;currentAssistantMessageId?:string|null;
  groupMessages:MessageSnap[];
  turnMessages:MessageSnap[];
  nullMessages:MessageSnap[];
  turnActivities:ActivitySnap[];
  nullActivities:ActivitySnap[];
  segments:ChatSegment[];
}
interface CachedWork {
  sourceKey:string;
  phase:string;
  active:boolean;
  paused:boolean;
  pausedLabel:string;
  turnActivities:ActivitySnap[];
  nullActivities:ActivitySnap[];
  reasoningMessages:MessageSnap[];
  boundarySig:string;
  worktreeSetup?:InlineThreadState['worktreeSetup'];
  work:ReturnType<typeof responseWork>;
  activity:string;
}

const TERMINAL_TURN_STATES=new Set(['completed','error','failed','interrupted','cancelled']);
const MAX_CACHED_TURNS=256;
const MAX_CACHED_WORK=64;
const completedTurnCache=new Map<string,CachedTurnSegments>();
const turnWorkCache=new Map<string,CachedWork>();

function snapMessages(list:InlineMessage[]):MessageSnap[]{
  return list.map(m=>({ref:m,id:m.id,role:m.role,text:m.text,turnId:m.turnId,streaming:m.streaming,createdAt:m.createdAt,updatedAt:m.updatedAt,sequence:m.sequence}));
}
function sameMessages(snaps:MessageSnap[],list:InlineMessage[]):boolean{
  if(snaps.length!==list.length)return false;
  for(let i=0;i<snaps.length;i++){
    const s=snaps[i],m=list[i];
    if(s.ref!==m||s.id!==m.id||s.role!==m.role||s.text!==m.text||s.turnId!==m.turnId||s.streaming!==m.streaming||s.createdAt!==m.createdAt||s.updatedAt!==m.updatedAt||s.sequence!==m.sequence)return false;
  }
  return true;
}
function snapActivities(list:InlineActivity[]):ActivitySnap[]{
  return list.map(a=>({ref:a,id:a.id,kind:a.kind,summary:a.summary,turnId:a.turnId,createdAt:a.createdAt,sequence:a.sequence,payload:a.payload}));
}
function sameActivities(snaps:ActivitySnap[],list:InlineActivity[]):boolean{
  if(snaps.length!==list.length)return false;
  for(let i=0;i<snaps.length;i++){
    const s=snaps[i],a=list[i];
    if(s.ref!==a||s.id!==a.id||s.kind!==a.kind||s.summary!==a.summary||s.turnId!==a.turnId||s.createdAt!==a.createdAt||s.sequence!==a.sequence||s.payload!==a.payload)return false;
  }
  return true;
}
function putBounded<K,V>(cache:Map<K,V>,key:K,value:V,max:number){
  if(cache.has(key))cache.delete(key);
  else if(cache.size>=max){
    const oldest=cache.keys().next();
    if(!oldest.done)cache.delete(oldest.value);
  }
  cache.set(key,value);
}

/** A workspace view of canonical runs. Uses the stream box's work presentation,
 * never its Markdown response boundaries, note reservations or final writer. */
export function chatTimeline(state:InlineThreadState,source?:SubagentSource):ChatSegment[]{
  const result:ChatSegment[]=[],groups=new Map<string,InlineMessage[]>();
  const sourceKey=source?`${source.environmentId}\0${source.threadId}`:'';

  // Single O(M + A + C) index pass so per-turn projections stay O(turn size) instead of O(S * (M + A)).
  const allMessagesByTurn=new Map<string,InlineMessage[]>();
  const nullTurnMessages:InlineMessage[]=[];
  const displayCandidates:InlineMessage[]=[];
  for(const message of state.messages){
    if(message.turnId){
      let bucket=allMessagesByTurn.get(message.turnId);
      if(!bucket){bucket=[];allMessagesByTurn.set(message.turnId,bucket);}
      bucket.push(message);
    }else{
      nullTurnMessages.push(message);
    }
    if((message.role==='user'||message.role==='assistant')&&!message.delegatedCompletion)displayCandidates.push(message);
  }
  const messages=(displayCandidates.length>200?displayCandidates.slice(-200):displayCandidates)
    .sort((a,b)=>a.createdAt&&b.createdAt?a.createdAt.localeCompare(b.createdAt)||(a.sequence??0)-(b.sequence??0):0);

  const activitiesByTurn=new Map<string,InlineActivity[]>();
  const nullTurnActivities:InlineActivity[]=[];
  for(const activity of state.activities){
    if(activity.turnId){
      let bucket=activitiesByTurn.get(activity.turnId);
      if(!bucket){bucket=[];activitiesByTurn.set(activity.turnId,bucket);}
      bucket.push(activity);
    }else{
      nullTurnActivities.push(activity);
    }
  }

  const subagentsByRun=new Map<string,InlineSubagent[]>();
  let hasSubagents=false;
  if(state.subagents){
    for(const child of Object.values(state.subagents)){
      hasSubagents=true;
      let bucket=subagentsByRun.get(child.runId);
      if(!bucket){bucket=[];subagentsByRun.set(child.runId,bucket);}
      bucket.push(child);
    }
  }
  const hasWorktreeHandoffs=Boolean(state.worktreeHandoffs&&Object.keys(state.worktreeHandoffs).length);
  let hasDelegatedTurns=false;
  if(state.turns){
    for(const turn of Object.values(state.turns)){
      if(turn.delegatedParentRunId||turn.delegatedCompletion?.delivery){hasDelegatedTurns=true;break;}
    }
  }
  if(!hasDelegatedTurns&&(state.latestTurn?.delegatedParentRunId||state.latestTurn?.delegatedCompletion?.delivery))hasDelegatedTurns=true;
  const needsDelegatedWork=hasSubagents||hasWorktreeHandoffs||hasDelegatedTurns;

  let turnIdsForDisplay:string[]|undefined;
  const unboundUserIds=new Set<string>();
  for(const message of messages){
    let resolvedTurn=message.turnId??undefined;
    if(!resolvedTurn){
      resolvedTurn=turnForMessage(state,message.id);
      if(!resolvedTurn){
        turnIdsForDisplay??=[...new Set([...Object.keys(state.turns??{}),...(state.latestTurn?[state.latestTurn.turnId]:[]),...messages.flatMap(item=>item.turnId?[item.turnId]:[])])];
        resolvedTurn=incomingDisplayTurn(state,message,turnIdsForDisplay);
      }
    }
    const turnId=resolvedTurn??`input:${message.id}`;
    if(!resolvedTurn&&message.role==='user')unboundUserIds.add(message.id);
    let group=groups.get(turnId);
    if(!group){group=[];groups.set(turnId,group);}
    group.push(message);
  }

  for(const [turnId,group] of groups){
    const turn=turnById(state,turnId);
    const curTurn=currentTurn(state,turnId);
    const rawTurnMessages=allMessagesByTurn.get(turnId)??[];
    const rawTurnActivities=activitiesByTurn.get(turnId)??[];
    let hasSubagentOrNoticeActivity=false,hasWorktreeSetupActivity=false;
    for(const activity of rawTurnActivities){
      if(activity.kind==='response.subagent'||activity.kind==='response.notification')hasSubagentOrNoticeActivity=true;
      else if(activity.kind==='response.worktree-setup')hasWorktreeSetupActivity=true;
    }
    const turnHasSubagents=subagentsByRun.has(turnId);
    let groupCacheable=!!turn&&TERMINAL_TURN_STATES.has(turn.state)&&state.session?.activeTurnId!==turnId&&
      !hasWorktreeHandoffs&&!hasDelegatedTurns&&!turnHasSubagents&&!hasSubagentOrNoticeActivity&&!hasWorktreeSetupActivity;
    if(groupCacheable){
      for(const message of group){
        if(message.streaming||state.inputBoundaries?.[message.id]||state.starts?.[message.id]?.failed){groupCacheable=false;break;}
      }
    }
    const cacheKey=`${sourceKey}\0${turnId}`;
    if(groupCacheable&&turn){
      const cached=completedTurnCache.get(cacheKey);
      if(cached&&cached.sourceKey===sourceKey&&cached.turnRef===turn&&cached.turnState===turn.state&&
        cached.turnStartedAt===turn.startedAt&&cached.turnRequestedAt===turn.requestedAt&&cached.turnCompletedAt===turn.completedAt&&
        cached.turnAssistantMessageId===turn.assistantMessageId&&cached.currentTurnRef===curTurn&&
        cached.currentCompletedAt===curTurn?.completedAt&&cached.currentAssistantMessageId===curTurn?.assistantMessageId&&
        sameMessages(cached.groupMessages,group)&&sameMessages(cached.turnMessages,rawTurnMessages)&&
        sameMessages(cached.nullMessages,nullTurnMessages)&&sameActivities(cached.turnActivities,rawTurnActivities)&&
        sameActivities(cached.nullActivities,nullTurnActivities)){
        for(const seg of cached.segments)result.push(seg);
        continue;
      }
    }

    const scopedMessages=nullTurnMessages.length?[...rawTurnMessages,...nullTurnMessages]:rawTurnMessages;
    const scopedActivities=nullTurnActivities.length?[...rawTurnActivities,...nullTurnActivities]:rawTurnActivities;
    const scopedSubagents=hasSubagents?(hasSubagentOrNoticeActivity?state.subagents:turnHasSubagents?Object.fromEntries(subagentsByRun.get(turnId)!.map(child=>[child.id,child])):undefined):undefined;
    const scopedState:InlineThreadState={...state,messages:scopedMessages,activities:scopedActivities,subagents:scopedSubagents};

    const groupById=new Map<string,InlineMessage>();
    const assistants:InlineMessage[]=[];
    let finalCache:[InlineMessage|undefined]|undefined;
    const finalMessage=()=>(finalCache??=[inlineTurnMessages(scopedState,turnId).at(-1)])[0];
    const inputs:InlineSteering[]=[];

    for(let idx=0;idx<group.length;idx++){
      const message=group[idx];
      groupById.set(message.id,message);
      if(message.role==='assistant'){
        assistants.push(message);
        continue;
      }
      if(message.role!=='user')continue;
      const canObserve=Boolean(message.text.trim())&&!unboundUserIds.has(message.id)&&(!state.starts?.[message.id]?.failed||incomingDisplayTurn(scopedState,message,[turnId])===turnId);
      if(!canObserve){
        inputs.push({messageId:message.id,text:message.text,before:[],createdAt:message.createdAt});
        continue;
      }
      const observedBoundary=state.inputBoundaries?.[message.id]?.filter(item=>item.turnId===turnId);
      if(observedBoundary){
        inputs.push({messageId:message.id,text:message.text,before:steeringBoundary(observedBoundary),confirmed:true,createdAt:message.createdAt,position:'live'});
        continue;
      }
      if(assistants.length===0){
        inputs.push({messageId:message.id,text:message.text,before:[],confirmed:true,createdAt:message.createdAt,position:'recovered'});
        continue;
      }
      const preceding=assistants.filter(item=>item.turnId===turnId&&(!message.createdAt||!item.createdAt||item.createdAt<message.createdAt));
      if(!preceding.length){
        inputs.push({messageId:message.id,text:message.text,before:[],confirmed:true,createdAt:message.createdAt,position:'recovered'});
        continue;
      }
      const final=finalMessage();
      // An unwitnessed snapshot has no exact prefix. Keep text updated after
      // the input, including the completed final message, below that input.
      const before=steeringBoundary(preceding).filter(item=>!item.streaming&&(!message.createdAt||(!item.updatedAt||item.updatedAt<=message.createdAt)&&item.id!==final?.id));
      inputs.push({messageId:message.id,text:message.text,before,confirmed:true,createdAt:message.createdAt,position:'recovered'});
    }

    const turnSegments:ChatSegment[]=[];
    let currentSegment:ChatSegment|undefined;
    for(const piece of steeringSegments(assistants,inputs)){
      const original=piece.messageId?groupById.get(piece.messageId):undefined;
      if(!original)continue;
      if(piece.role==='user'||!currentSegment){
        currentSegment={id:original.id,turnId,progress:[],results:[],history:[],label:'',active:false,steer:piece.role==='user'&&turnSegments.length>0};
        turnSegments.push(currentSegment);
      }
      if(piece.role==='user')currentSegment.input={...original,text:visibleInlineInput(piece.text)};
      else currentSegment.progress.push({...original,text:piece.text,createdAt:currentSegment.input?.createdAt&&original.createdAt&&original.createdAt<currentSegment.input.createdAt?currentSegment.input.createdAt:original.createdAt});
    }

    const delegated=needsDelegatedWork?delegatedWork(state,[turnId]):{waiting:false,running:turn?.state==='running'||turn?.state==='queued',paused:false,label:''};

    for(let i=0;i<turnSegments.length;i++){
      const segment=turnSegments[i];
      const next=turnSegments[i+1],last=!next;
      segment.active=last&&(delegated.waiting||delegated.running||state.session?.activeTurnId===turnId||['running','starting','preparing','waiting'].includes(turn?.state??'')||!turn&&segment.progress.some(message=>message.streaming));
      const phase=segment.active?'running':turn?.state==='error'||turn?.state==='failed'?'error':'complete';
      if(last&&phase==='complete'&&(turn?.state==='completed'||!turn)){
        const selected=finalMessage();
        // Provider child transcripts can contain completed prose without a run.
        // Its display group has no canonical turn to select an answer from.
        const final=selected?segment.progress.find(message=>message.id===selected.id):!turn?segment.progress.at(-1):undefined;
        if(final&&!final.streaming){segment.final=final;segment.progress=segment.progress.filter(message=>message.id!==final.id);}
      }
      const start=segment.input?.createdAt??turn?.startedAt??turn?.requestedAt,end=next?.input?.createdAt??(!segment.active?turn?.completedAt:undefined);
      if(start)segment.timing={startedAt:start,...(end?{finishedAt:end}:{})};
      segment.label=phase==='error'?'Failed':turn?.state==='interrupted'||turn?.state==='cancelled'?'Stopped':segment.active?(delegated.paused?delegated.label:'Working'):segment.steer?'Continued':'Worked';

      const canCacheWork=!turnHasSubagents&&!hasSubagentOrNoticeActivity;
      let work:ReturnType<typeof responseWork>|undefined;
      let activityText='';
      if(canCacheWork){
        const reasoning:InlineMessage[]=[];
        const sigParts:string[]=[];
        for(const m of scopedMessages){
          if(m.role==='reasoning'){
            if(m.turnId===turnId)reasoning.push(m);
          }else{
            sigParts.push(`${m.turnId??''}\0${m.createdAt??''}\0${m.sequence??0}\0${m.text.trim()?1:0}`);
          }
        }
        const boundarySig=sigParts.join('\n');
        const pausedLabel=delegated.paused?delegated.label:'';
        const workKey=`${sourceKey}\0${turnId}\0${phase}\0${segment.active?1:0}`;
        const cachedWork=turnWorkCache.get(workKey);
        if(cachedWork&&cachedWork.sourceKey===sourceKey&&cachedWork.phase===phase&&cachedWork.active===segment.active&&
          cachedWork.paused===delegated.paused&&cachedWork.pausedLabel===pausedLabel&&
          (!hasWorktreeSetupActivity||cachedWork.worktreeSetup===state.worktreeSetup)&&
          cachedWork.boundarySig===boundarySig&&sameMessages(cachedWork.reasoningMessages,reasoning)&&
          sameActivities(cachedWork.turnActivities,rawTurnActivities)&&sameActivities(cachedWork.nullActivities,nullTurnActivities)){
          work=cachedWork.work;
          activityText=cachedWork.activity;
        }else{
          work=responseWork(scopedState,[turnId],turnId,phase,'collapse',delegated.paused,text=>text,source);
          activityText=segment.active?(work.currentEmission?.body??responseActivityRow(delegated.paused?delegated.label:responseActivityLabel(scopedState,turnId,work.toolGroups),work.currentTool?.tool.icon,work.activityGroup?.id)):'';
          putBounded(turnWorkCache,workKey,{
            sourceKey,phase,active:segment.active,paused:delegated.paused,pausedLabel,
            turnActivities:snapActivities(rawTurnActivities),nullActivities:snapActivities(nullTurnActivities),
            reasoningMessages:snapMessages(reasoning),boundarySig,
            worktreeSetup:hasWorktreeSetupActivity?state.worktreeSetup:undefined,
            work,activity:activityText,
          },MAX_CACHED_WORK);
        }
      }else{
        work=responseWork(scopedState,[turnId],turnId,phase,'collapse',delegated.paused,text=>text,source);
        activityText=segment.active?(work.currentEmission?.body??responseActivityRow(delegated.paused?delegated.label:responseActivityLabel(scopedState,turnId,work.toolGroups),work.currentTool?.tool.icon,work.activityGroup?.id)):'';
      }

      const hasStart=Boolean(start),startAt=start?Date.parse(start):NaN;
      const nextStart=next?.input?.createdAt,hasNextStart=Boolean(nextStart),nextStartAt=nextStart?Date.parse(nextStart):NaN;
      const inSegment=(row:{createdAt?:string})=>{
        const at=Date.parse(row.createdAt??'');
        return !Number.isFinite(at)?last:(!hasStart||at>=startAt)&&(!hasNextStart||at<nextStartAt);
      };
      const rows=work.historyRows.filter(inSegment);
      // Generated pages are results, not hidden work. Match the editor stream.
      segment.results=work.htmlRows.filter(inSegment).map(row=>({id:row.id,text:row.body}));
      segment.history=[
        ...segment.progress.map(message=>({id:message.id,text:message.text,kind:'prose' as const,createdAt:message.createdAt,sequence:message.sequence??0})),
        ...rows.map((row,rowIndex)=>({id:'work:'+('groupId' in row?row.groupId:row.id??rowIndex),text:row.body,kind:'work' as const,createdAt:row.createdAt,sequence:row.sequence})),
      ].sort((a,b)=>(Date.parse(a.createdAt??'')||0)-(Date.parse(b.createdAt??'')||0)||a.sequence-b.sequence);
      segment.activity=activityText;
    }

    if(groupCacheable&&turn&&turnSegments.every(seg=>!seg.active)){
      putBounded(completedTurnCache,cacheKey,{
        sourceKey,
        turnRef:turn,turnState:turn.state,turnStartedAt:turn.startedAt,turnRequestedAt:turn.requestedAt,turnCompletedAt:turn.completedAt,turnAssistantMessageId:turn.assistantMessageId,
        currentTurnRef:curTurn,currentCompletedAt:curTurn?.completedAt,currentAssistantMessageId:curTurn?.assistantMessageId,
        groupMessages:snapMessages(group),turnMessages:snapMessages(rawTurnMessages),nullMessages:snapMessages(nullTurnMessages),
        turnActivities:snapActivities(rawTurnActivities),nullActivities:snapActivities(nullTurnActivities),
        segments:turnSegments,
      },MAX_CACHED_TURNS);
    }

    for(const seg of turnSegments)result.push(seg);
  }
  return result;
}
