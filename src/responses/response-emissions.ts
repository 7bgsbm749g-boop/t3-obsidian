import type {InlineSubagent,InlineThreadState} from '../conversations/inline-thread';
import {turnById} from '../conversations/inline-delegation';
import {renderWorktreeSetup,worktreeSetupPhase} from '../projects/worktree-setup';
import {runTimer} from './response-presentation';
import {renderResponseTasks} from './response-tasks';
import {renderProposedPlan} from './response-plan';
import {escapeHtml as html,isRecord} from '../shared/values';
import {timelineOrder} from './response-tools';
import {notificationSubagents,renderSubagent,type SubagentSource} from './response-subagents';

interface ResponseEmission {id:string;turnId:string|null;createdAt?:string;sequence:number;body:string;active:boolean;kind:string}
const compactionTokens=(count:number)=>{
  for(const [scale,unit] of [[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'K']] as const){
    if(count>=scale){const value=count/scale;return value.toFixed(value>=100?0:value>=10?1:2).replace(/\.0+$/,'')+unit;}
  }
  return String(Math.round(count));
};
const quoteLines=(lines:string[])=>lines.map(line=>line?`> ${line}`:'>').join('\n');
// Blank lines alone let consecutive Markdown quotes merge. A zero-size HTML
// block makes each native callout a separate block, including inside progress.
const separateCallout=(body:string)=>`<!-- t3-display-block -->\n\n${body}\n\n<!-- t3-display-block -->`;

/** Provider messages are plain text, as in T3's timeline, never Markdown/HTML. */
export function renderProviderError(id:string,text:string,createdAt?:string):string {
  const at=Date.parse(createdAt??'');
  const time=Number.isFinite(at)?`<time class="send-to-t3-notification-time" data-t3-notification-at="${at}" datetime="${html(new Date(at).toISOString())}"></time>`:'';
  return `<div class="send-to-t3-provider-error" data-t3-emission-id="${html(id)}"><div class="send-to-t3-provider-error-header"><span data-t3-tool-icon="circle-alert" aria-hidden="true"></span><span>Provider error</span>${time}</div><div class="send-to-t3-provider-error-message">${html(text)}</div></div>`;
}

/** Public timeline emissions are display data, never run completion evidence. */
export function responseEmissions(state:InlineThreadState,turns:string[],markdown:(text:string)=>string,activeTurn?:string,source?:SubagentSource):ResponseEmission[] {
  const result:ResponseEmission[]=[];
  const seen=new Set<string>();
  for(const activity of state.activities){
    if(!turns.includes(activity.turnId??''))continue;
    const p=activity.payload??{};let body:string,active=false;
    if(activity.kind==='response.subagent'&&isRecord(p.subagent)){
      const saved=p.subagent as unknown as InlineSubagent,child=state.subagents?.[saved.id]??saved;seen.add(child.id);
      body=renderSubagent(child,source);
    }else if(activity.kind==='response.worktree-setup'){
      const phase=worktreeSetupPhase(activity,state.worktreeSetup);
      const turn=turnById(state,activity.turnId??'');
      const agentStarted=Number.isFinite(Date.parse(turn?.startedAt??''))&&Date.parse(turn!.startedAt!)>=Date.parse(activity.createdAt??'');
      // Preparation is transient. Keep failures visible, but remove a ready
      // panel from both the live row and saved history when the agent starts.
      if(phase==='done'||agentStarted&&phase==='running')continue;
      active=activity.turnId===activeTurn;
      body=renderWorktreeSetup(activity,state.worktreeSetup,active);
      active&&=body.includes('data-worktree-setup-phase="running"');
    }else if(activity.kind==='context-compaction'){
      const running=p.status==='inProgress';
      active=running&&!!activeTurn&&activity.turnId===activeTurn;
      const before=p.beforeTokenCount,after=p.afterTokenCount;
      const counts=typeof before==='number'&&Number.isFinite(before)&&before>=0&&typeof after==='number'&&Number.isFinite(after)&&after>=0?` ${compactionTokens(before)} → ${compactionTokens(after)} tokens`:'';
      const timer=activity.createdAt?runTimer({startedAt:activity.createdAt,...(typeof p.completedAt==='string'?{finishedAt:p.completedAt}:{})}):'';
      const label=running?(active?'Compacting for':'Context compaction'):p.status==='failed'?'Context compaction failed':p.status==='stopped'?'Context compaction stopped':'Context compacted'+counts;
      body=`<span class="send-to-t3-context" data-t3-emission-id="${html(activity.id)}"><span data-t3-tool-icon="minimize-2" aria-hidden="true"></span><span>${label}${active&&timer?' '+timer:''}</span>${active?' <span class="send-to-t3-inline-spinner" aria-label="Loading"></span>':''}</span>`;
    }else if(activity.kind==='response.proposed-plan'){
      body=renderProposedPlan(activity.id,p);
      if(!body)continue;
    }else if(activity.kind==='response.plan'){
      body=renderResponseTasks(activity.id,p);
      if(!body)continue;
    }else if(activity.kind==='response.notification'){
      const children=notificationSubagents(state,p.source);
      const taskIds=isRecord(p.source)&&p.source.kind==='delegated_task'&&Array.isArray(p.source.taskIds)?p.source.taskIds:[];
      const represented=new Set(children.map(child=>child.id));
      // A partial match cannot replace text describing unknown tasks.
      if(children.length&&taskIds.every(id=>typeof id==='string'&&represented.has(id))){
        body=children.map(child=>renderSubagent(child,source,{id:activity.id,outcome:typeof p.outcome==='string'?p.outcome:'unknown',createdAt:activity.createdAt})).join('');
      }else{
        const text=typeof p.text==='string'?p.text:activity.summary;if(!text.trim())continue;
        body=p.error?renderProviderError(activity.id,text,activity.createdAt):separateCallout(`> [!t3-notification] Notice\n>\n${quoteLines(markdown(text).split('\n'))}`);
      }
    }else continue;
    result.push({id:activity.id,turnId:activity.turnId,createdAt:activity.createdAt,sequence:activity.sequence??0,body,active,kind:activity.kind});
  }
  for(const child of Object.values(state.subagents??{}))if(turns.includes(child.runId)&&!seen.has(child.id))result.push({id:`subagent:${child.id}`,turnId:child.runId,createdAt:child.createdAt??child.startedAt??undefined,sequence:0,body:renderSubagent(child,source),active:false,kind:'response.subagent'});
  return result.sort(timelineOrder);
}
