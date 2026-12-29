import {escapeHtml as html,isRecord,records,parseJson} from '../shared/values';
import type {InlineActivity,InlineMessage,InlineThreadState} from '../conversations/inline-thread';
import {resolveT3McpToolDefinition} from './t3-tool-catalogue';
import {micromark} from 'micromark';
import {thoughtPresentation} from './response-thought';
type ToolAction='command'|'edit'|'read'|'browser'|'device'|'search'|'code-search'|'thread'|'link-pr'|'unlink-pr'|'list-prs'|'other';
export interface ResponseTool {id:string;turnId:string;key:string;status:string;label:string;activeLabel:string;icon:string;action:ToolAction;createdAt?:string;startedAt?:string;sequence:number;files?:string[];sourceName?:string;sourceIcon?:string;threadUrl?:string}
export interface ResponseToolGroup {id:string;turnId:string;createdAt?:string;sequence?:number;tools:ResponseTool[];thoughts?:InlineMessage[]}
const emptyObject:Record<string,unknown>=Object.freeze({});
const object=(value:unknown):Record<string,unknown>=>isRecord(value)?value:emptyObject;
const string=(value:unknown)=>typeof value==='string'?value.trim():'';
const compact=(value:string)=>value.replace(/\s+/g,' ').slice(0,160);
const done=(status:string)=>['completed','failed','declined','stopped'].includes(status);
/** Unwrap shell launchers for the label. */
export function commandProgram(command:string):string {
  let value=command.trim();
  for(let n=0;n<4;n++){
    const wrapped=/^(?:\S*[\\/])?(?:bash|sh|zsh|dash|fish|powershell(?:\.exe)?|pwsh(?:\.exe)?|cmd(?:\.exe)?)\s+(?:-[\w]+\s+)*?(?:-[\w]*c|\/c|-command)\s+([\s\S]+)$/i.exec(value);
    if(!wrapped)break;value=wrapped[1].trim();if((value.startsWith("'")&&value.endsWith("'"))||(value.startsWith('"')&&value.endsWith('"')))value=value.slice(1,-1);
  }
  value=value.replace(/^(?:cd\s+[^;&]+\s*&&\s*|(?:[A-Za-z_][\w]*=\S+\s+)+)/,'');
  const program=/^(?:sudo\s+|env\s+)?([^\s;&|]+)/.exec(value)?.[1]?.replace(/^['"]|['"]$/g,'').split(/[\\/]/).at(-1);
  return program&&/^[\w.+-]+$/.test(program)?program:'command';
}
function changedFiles(value:unknown,depth=0,result=new Set<string>()):Set<string> {
  if(depth>4)return result;
  if(Array.isArray(value)){for(const item of value as unknown[])changedFiles(item,depth+1,result);return result;}
  const record=object(value);
  for(const key of ['path','filePath','relativePath','filename','newPath','oldPath'])if(string(record[key]))result.add(string(record[key]));
  for(const key of ['item','result','input','data','changes','files','edits','patch','patches','operations'])if(record[key])changedFiles(record[key],depth+1,result);
  return result;
}
const maxJsonCacheEntries=512,maxStructuredInputChars=2_000_000,maxOutputMetaChars=4_000_000;
const structuredInputCache=new Map<string,Record<string,unknown>>();
let structuredInputChars=0;
function parseStructuredInput(raw:string):Record<string,unknown> {
  if(!raw.trimStart().startsWith('{'))return {};
  const cached=structuredInputCache.get(raw);
  if(cached!==undefined){structuredInputCache.delete(raw);structuredInputCache.set(raw,cached);return cached;}
  let parsed:Record<string,unknown>={};
  try{parsed=object(parseJson(raw));}catch{/* Provider summaries may be plain text. */}
  if(raw.length<=maxStructuredInputChars){
    structuredInputCache.set(raw,parsed);structuredInputChars+=raw.length;
    while(structuredInputCache.size>maxJsonCacheEntries||structuredInputChars>maxStructuredInputChars){
      const oldest=structuredInputCache.keys().next().value!;structuredInputCache.delete(oldest);structuredInputChars-=oldest.length;
    }
  }
  return parsed;
}
type OutputThreadMeta={threadTitle:string;targetUrl:string;outerUrl:string};
const outputMetaCache=new Map<string,OutputThreadMeta|null>();
let outputMetaChars=0;
function parseOutputThreadMeta(value:string):OutputThreadMeta|null {
  if(value.length>=100000||!value.trimStart().startsWith('{')||(!value.includes('"thread"')&&!value.includes('"title"')&&!value.includes('\\u')))return null;
  const cached=outputMetaCache.get(value);
  if(cached!==undefined){outputMetaCache.delete(value);outputMetaCache.set(value,cached);return cached;}
  let meta:OutputThreadMeta|null=null;
  try{
    const parsed=object(parseJson(value));
    if(parsed.thread||parsed.title){
      const target=object(parsed.thread??parsed);
      meta={threadTitle:string(target.title),targetUrl:string(target.link??target.url),outerUrl:string(parsed.link??parsed.url)};
    }
  }catch{/* Plain text outputs are not metadata. */}
  if(value.length<=maxOutputMetaChars){
    outputMetaCache.set(value,meta);outputMetaChars+=value.length;
    while(outputMetaCache.size>maxJsonCacheEntries||outputMetaChars>maxOutputMetaChars){
      const oldest=outputMetaCache.keys().next().value!;outputMetaCache.delete(oldest);outputMetaChars-=oldest.length;
    }
  }
  return meta;
}
interface ActivityFields {sourceName?:string;sourceIcon?:string;input:Record<string,unknown>;threadTitle?:string;threadUrl?:string;status:string;name?:string;path?:string;kind:unknown;itemType:unknown;requestKind:unknown;query?:string;command?:string;exitCode?:number;files?:string[]}
interface CachedActivityEntry {
  kind:string;summary:string;payload:unknown;
  pStatus:unknown;pTitle:unknown;pItemType:unknown;pRequestKind:unknown;pFiles:unknown;pFilesLen:number;pData:unknown;
  dToolName:unknown;dServer:unknown;dTool:unknown;dCommand:unknown;dInput:unknown;dOutput:unknown;dResult:unknown;dPath:unknown;dExitCode:unknown;dKind:unknown;dFiles:unknown;dFilesLen:number;dItem:unknown;dState:unknown;dToolSource:unknown;dToolIcon:unknown;
  iCommand:unknown;iInput:unknown;iResult:unknown;iPath:unknown;iExitCode:unknown;iChanges:unknown;iChangesLen:number;
  value:ActivityFields;
}
const activityFieldsCache=new WeakMap<InlineActivity,CachedActivityEntry>();
function fields(activity:InlineActivity):ActivityFields {
  const p=object(activity.payload),data=object(p.data),item=object(data.item);
  const pFilesLen=Array.isArray(p.files)?p.files.length:-1,dFilesLen=Array.isArray(data.files)?data.files.length:-1,iChangesLen=Array.isArray(item.changes)?item.changes.length:-1;
  const dToolName=data.toolName;
  const cached=activityFieldsCache.get(activity);
  if(cached&&
    cached.kind===activity.kind&&cached.summary===activity.summary&&cached.payload===activity.payload&&
    cached.pStatus===p.status&&cached.pTitle===p.title&&cached.pItemType===p.itemType&&cached.pRequestKind===p.requestKind&&cached.pFiles===p.files&&cached.pFilesLen===pFilesLen&&cached.pData===p.data&&
    cached.dToolName===dToolName&&cached.dServer===data.server&&cached.dTool===data.tool&&cached.dCommand===data.command&&cached.dInput===data.input&&cached.dOutput===data.output&&cached.dResult===data.result&&cached.dPath===data.path&&Object.is(cached.dExitCode,data.exitCode)&&cached.dKind===data.kind&&cached.dFiles===data.files&&cached.dFilesLen===dFilesLen&&cached.dItem===data.item&&cached.dState===data.state&&cached.dToolSource===data.toolSource&&cached.dToolIcon===data.toolIcon&&
    cached.iCommand===item.command&&cached.iInput===item.input&&cached.iResult===item.result&&cached.iPath===item.path&&Object.is(cached.iExitCode,item.exitCode)&&cached.iChanges===item.changes&&cached.iChangesLen===iChangesLen){
    return cached.value;
  }
  const input=object(item.input??data.input??object(data.state).input),result=object(item.result??data.result??data.output);
  const command=string(item.command)||string(input.command)||string(result.command)||string(data.command);
  const name=string(dToolName)||[string(data.server),string(data.tool)].filter(Boolean).join('.')||string(p.title)||string(activity.summary).replace(/ started$/i,'');
  const rawInput=item.input??data.input;
  const structuredInput=typeof rawInput==='string'?parseStructuredInput(rawInput):object(rawInput);
  const path=string(input.path??input.file_path??data.path??item.path);
  const exitCode=item.exitCode??result.exitCode??data.exitCode;
  const status=string(p.status)||(activity.kind==='tool.completed'?'completed':'inProgress');
  const files=changedFiles(data),allFiles:unknown[]=[...(Array.isArray(p.files)?p.files as unknown[]:[]),...(Array.isArray(data.files)?data.files as unknown[]:[])];for(const file of allFiles){const filePath=typeof file==='string'?file:object(file).path;if(string(filePath))files.add(string(filePath));}
  const query=string(structuredInput.query??structuredInput.q??records(structuredInput.search_query)[0]?.q);
  const source=object(data.toolSource),icon=object(data.toolIcon??source.icon);
  const safeImage=(value:unknown)=>typeof value==='string'&&/^https:\/\//.test(value)?value:undefined;
  const initialTarget=object(result.thread??result);
  let threadTitle=string(initialTarget.title),targetUrl=string(initialTarget.link??initialTarget.url),threadLink=string(result.link??result.url);
  if(typeof data.output==='string'){
    const meta=parseOutputThreadMeta(data.output);
    if(meta){threadTitle=meta.threadTitle;targetUrl=meta.targetUrl;threadLink=meta.outerUrl||threadLink;}
  }else if(data.output&&typeof data.output==='object'){
    for(const value of [...records(data.output).map(row=>row.text),...records(object(data.output).content).map(row=>row.text)])if(typeof value==='string'){
      const meta=parseOutputThreadMeta(value);
      if(meta){threadTitle=meta.threadTitle;targetUrl=meta.targetUrl;threadLink=meta.outerUrl||threadLink;}
    }
  }
  const threadUrl=targetUrl||threadLink;
  const value:ActivityFields={sourceName:string(source.name)||undefined,sourceIcon:safeImage(icon.faviconUrl??icon.logoUrl),input:structuredInput,threadTitle:threadTitle||undefined,threadUrl:threadUrl.startsWith('t3-thread://')?threadUrl:undefined,status,name:/^(?:Tool|Tool updated)$/i.test(name)?undefined:name||undefined,path:path||undefined,kind:data.kind,itemType:p.itemType,requestKind:p.requestKind,query:query||undefined,
    command:command||undefined,
    exitCode:typeof exitCode==='number'?exitCode:undefined,
    files:files.size?[...files]:undefined};
  activityFieldsCache.set(activity,{
    kind:activity.kind,summary:activity.summary,payload:activity.payload,
    pStatus:p.status,pTitle:p.title,pItemType:p.itemType,pRequestKind:p.requestKind,pFiles:p.files,pFilesLen,pData:p.data,
    dToolName,dServer:data.server,dTool:data.tool,dCommand:data.command,dInput:data.input,dOutput:data.output,dResult:data.result,dPath:data.path,dExitCode:data.exitCode,dKind:data.kind,dFiles:data.files,dFilesLen,dItem:data.item,dState:data.state,dToolSource:data.toolSource,dToolIcon:data.toolIcon,
    iCommand:item.command,iInput:item.input,iResult:item.result,iPath:item.path,iExitCode:item.exitCode,iChanges:item.changes,iChangesLen,
    value,
  });
  return value;
}
function toolAction(info:ReturnType<typeof fields>):ToolAction {
  const name=info.name??'',clean=name.replace(/^mcp__t3_code__|^mcp__t3-code__|^(?:t3-code|t3_code)[.·] */,'');
  const t3=/^(?:mcp__(?:t3_code|t3-code)__|(?:t3-code|t3_code)[.·] *)/.test(name);
  if(t3){if(clean==='link_pull_request')return 'link-pr';if(clean==='unlink_pull_request')return 'unlink-pr';if(clean==='list_thread_pull_requests')return 'list-prs';if(clean.startsWith('preview_'))return 'browser';if(clean.startsWith('device_'))return 'device';if(clean.startsWith('t3_thread_'))return 'thread';}
  if(info.requestKind==='file-read'||info.itemType==='image_view'||info.kind==='read'||/^(?:Read|Read file|Reading file)$/i.test(name)||/read.?file|view.?image/i.test(name))return 'read';
  if(info.requestKind==='file-change'||info.itemType==='file_change'||info.kind==='edit'||/apply.?patch|edit|write.?file/i.test(name)||info.files?.length)return 'edit';
  if(info.command||info.itemType==='command_execution'||info.requestKind==='command')return 'command';
  if(info.itemType==='web_search'||/^(?:web[._]run|mcp__web__run)$/.test(name))return /grep/i.test(name)?'code-search':'search';
  return 'other';
}
function presentation(info:ReturnType<typeof fields>){
  const {command,path,status}=info,name=info.name??'';
  const definition=resolveT3McpToolDefinition(name,info.input);
  if(definition){
    const [action,running,completed,detail]=definition.labels;
    const verb=status==='failed'?`Failed to ${action.toLowerCase()}`:status==='declined'?`Declined to ${action.toLowerCase()}`:status==='stopped'?`Stopped ${running.toLowerCase()}`:done(status)?completed:running;
    const target=definition.summaryAction==='thread-read'?(info.threadTitle??'a T3 thread'):detail;
    const icon=definition.icon==='pull-request'?'git-pull-request':definition.icon==='browser'?'globe':definition.icon==='device'?'smartphone':'messages-square';
    return {label:compact(`${verb} ${target}`),icon};
  }
  if(info.sourceName){
    const verb=status==='failed'?'Failed to use':status==='declined'?'Declined to use':status==='stopped'?'Stopped using':done(status)?'Used':'Using';
    return {label:compact(`${verb} ${info.sourceName} · ${name.split(/__|[.]/).at(-1)?.replace(/_/g,' ')??'tool'}`),icon:'plug'};
  }
  const clean=name.replace(/^mcp__t3_code__|^mcp__[^_]+__|^functions[._]/,'').split('.').at(-1)??name;
  let target=command?commandProgram(command):compact(clean).replace(/_/g,' '),icon=command?'terminal':'wrench',action='run';
  if(info.itemType==='web_search'||/^(?:web[._]run|mcp__web__run)$/.test(name)){action='search';target=info.query?`“${compact(info.query)}”`:'web';icon='search';}
  else if(/view.?image|image.?view/i.test(clean)){action='view';target=path?.split(/[\\/]/).at(-1)||'image';icon='image';}
  else if(/read.?file|^read$|^reading file$|file.?read/i.test(clean)||info.kind==='read'){action='read';target=path?.split(/[\\/]/).at(-1)||'file';icon='file-text';}
  else if(/search|^rg$|^grep$/.test(command?target:clean)){action='search';icon='search';}
  else if(/apply.?patch|edit|write.?file/i.test(clean)){action='edit';icon='pencil';}
  else if(/preview|browser|fetch|web/i.test(clean)){action='view';icon='globe';}
  if(info.itemType==='file_change'||info.requestKind==='file-change'){
    action='edit';icon='pencil';target=info.files?.length===1?info.files[0].split(/[\\/]/).at(-1)!:info.files?.length?`${info.files.length} files`:'files';
  }
  const verbs:Record<string,[string,string]>={run:['Running','Ran'],read:['Reading','Read'],view:['Viewing','Viewed'],search:['Searching','Searched'],edit:['Editing','Edited']};
  const verb=status==='failed'?'Failed':status==='declined'?'Declined':status==='stopped'?'Stopped':verbs[action][done(status)?1:0];
  const legacy=!command&&/^(?:Running|Searching|Editing|Writing|Viewing|Opening|Fetching)\b/i.test(target);
  return {label:!target?(done(status)?'Tool finished':'Working'):compact(legacy&&!done(status)?target:`${verb} ${target}`),icon};
}
/** Merge exact lifecycle IDs. Sparse and out-of-order starts can add details,
 * but cannot reopen a tool with terminal evidence. */
interface CachedMergedTool {key:string;turnId:string;id:string;items:InlineActivity[];fields:ActivityFields[];createdAts:(string|undefined)[];sequences:(number|undefined)[];tool:ResponseTool;at:number}
const mergedToolCache=new WeakMap<InlineActivity,CachedMergedTool>();
const toolActivityKind=/^tool\.(started|updated|completed)$/;
export function responseTools(state:InlineThreadState,turns:string[]):ResponseTool[] {
  const singleTurn=turns.length===1?turns[0]:undefined;
  const turnSet=singleTurn===undefined?new Set(turns):undefined;
  const groups=new Map<string,{turnId:string;id:string;items:InlineActivity[]}>();
  for(const a of state.activities){
    const turnId=a.turnId??'';
    if(singleTurn!==undefined?turnId!==singleTurn:!turnSet!.has(turnId))continue;
    if(!toolActivityKind.test(a.kind)||a.payload?.itemType==='reasoning')continue;
    const p=object(a.payload);if(!p.toolCallId&&!p.title&&!p.data)continue;
    const id=string(p.toolCallId)||`legacy:${string(p.itemType)}:${string(p.title)||string(a.summary).replace(/ started$/i,'')}`;
    const mapKey=`${turnId}\0${id}`;
    let group=groups.get(mapKey);if(!group){group={turnId:a.turnId!,id,items:[]};groups.set(mapKey,group);}group.items.push(a);
  }
  const built:Array<{tool:ResponseTool;at:number}>=[];
  for(const {turnId,id,items} of groups.values()){
    let orderedItems:InlineActivity[],firstOrder:number;
    if(items.length===1){
      orderedItems=items;
      firstOrder=items[0].sequence??(Date.parse(items[0].createdAt??'')||0);
    }else if(items.length===2){
      const o0=items[0].sequence??(Date.parse(items[0].createdAt??'')||0);
      const o1=items[1].sequence??(Date.parse(items[1].createdAt??'')||0);
      if(o0<=o1){orderedItems=items;firstOrder=o0;}
      else {orderedItems=[items[1],items[0]];firstOrder=o1;}
    }else {
      const sorted=items.map(item=>({item,order:item.sequence??(Date.parse(item.createdAt??'')||0)})).sort((a,b)=>a.order-b.order);
      orderedItems=sorted.map(entry=>entry.item);firstOrder=sorted[0].order;
    }
    const currentFields:ActivityFields[]=new Array<ActivityFields>(orderedItems.length);
    for(let i=0;i<orderedItems.length;i++)currentFields[i]=fields(orderedItems[i]);
    const anchor=orderedItems[orderedItems.length-1];
    const cached=mergedToolCache.get(anchor);
    let cacheHit=!!cached&&cached.turnId===turnId&&cached.id===id&&cached.items.length===orderedItems.length;
    if(cacheHit){
      for(let i=0;i<orderedItems.length;i++){
        if(cached!.items[i]!==orderedItems[i]||cached!.fields[i]!==currentFields[i]||cached!.createdAts[i]!==orderedItems[i].createdAt||cached!.sequences[i]!==orderedItems[i].sequence){cacheHit=false;break;}
      }
    }
    if(cacheHit){
      const tool=cached!.tool;
      built.push({tool:{...tool,...(tool.files?{files:[...tool.files]}:{})},at:cached!.at});
      continue;
    }
    const key=JSON.stringify([turnId,id]);
    let info:ActivityFields={...currentFields[0]},position=orderedItems[0];
    for(let index=1;index<orderedItems.length;index++){
      const a=orderedItems[index],next=currentFields[index],terminal=done(info.status);
      if(!terminal||done(next.status))position=a;
      const mergedFiles=info.files?.length||next.files?.length?[...new Set([...(info.files??[]),...(next.files??[])])]:undefined;
      const merged:ActivityFields={...info};
      for(const [k,v] of Object.entries(next) as Array<[keyof ActivityFields,unknown]>){
        if(v===undefined)continue;
        if(k==='status'&&terminal&&!done(next.status))continue;
        if(terminal&&!done(next.status)&&info[k]!==undefined)continue;
        (merged as unknown as Record<string,unknown>)[k]=v;
      }
      if(mergedFiles)merged.files=mergedFiles;
      info=merged;
    }
    if(info.exitCode!==undefined&&info.exitCode!==0&&done(info.status))info={...info,status:'failed'};
    const shown=presentation(info);
    const activeStatus=['failed','declined','stopped'].includes(info.status)?info.status:'inProgress';
    const activeLabel=activeStatus===info.status?shown.label:presentation({...info,status:activeStatus}).label;
    const tool:ResponseTool={id,key,turnId,createdAt:position.createdAt,startedAt:orderedItems[0].createdAt,sequence:firstOrder,...info,...shown,action:toolAction(info),activeLabel};
    const at=Date.parse(position.createdAt??'');
    mergedToolCache.set(anchor,{key,turnId,id,items:[...orderedItems],fields:currentFields,createdAts:orderedItems.map(item=>item.createdAt),sequences:orderedItems.map(item=>item.sequence),tool,at});
    built.push({tool:{...tool,...(tool.files?{files:[...tool.files]}:{})},at});
  }
  built.sort((a,b)=>(Number.isFinite(a.at)&&Number.isFinite(b.at)?a.at-b.at:0)||a.tool.sequence-b.tool.sequence);
  return built.map(entry=>entry.tool);
}

const boundaryKinds=new Set(['user-input.requested','approval.requested','context-compaction','response.plan','response.proposed-plan','response.notification','response.subagent','response.html','response.image']);
const parsedOrder=(a:{at:number;sequence:number},b:{at:number;sequence:number})=>a.at-b.at||a.sequence-b.sequence;
/** Thoughts and tools are peers in one batch. Only intervening public content
 * or a turn boundary splits the batch. Canonical ordinals resolve tied times. */
export function responseToolGroups(state:InlineThreadState,turns:string[]):ResponseToolGroup[] {
  const turnSet=new Set(turns);
  const boundaries=[
    ...state.messages.filter(m=>m.role!=='reasoning'&&m.text.trim()).map(m=>({turnId:m.turnId,at:Date.parse(m.createdAt??'')||0,sequence:m.sequence??0})),
    ...state.activities.filter(a=>boundaryKinds.has(a.kind)).map(a=>({turnId:a.turnId,at:Date.parse(a.createdAt??'')||0,sequence:a.sequence??0})),
    ...Object.values(state.subagents??{}).filter(child=>child.createdAt||child.startedAt).map(child=>({turnId:child.runId,at:Date.parse(child.createdAt??child.startedAt??'')||0,sequence:0})),
  ].sort(parsedOrder);
  const entries=[
    ...responseTools(state,turns).map(tool=>({tool,thought:undefined,turnId:tool.turnId,createdAt:tool.createdAt,at:Date.parse(tool.createdAt??'')||0,sequence:tool.sequence})),
    ...state.messages.filter(m=>m.role==='reasoning'&&turnSet.has(m.turnId??'')&&m.text.trim()).map(thought=>({tool:undefined,thought,turnId:thought.turnId!,createdAt:thought.createdAt,at:Date.parse(thought.createdAt??'')||0,sequence:thought.sequence??0})),
  ].sort(parsedOrder);
  // Both lists use the same order, so one pass finds the boundaries between
  // neighbouring entries. Long replies repeat this on every live update.
  const result:ResponseToolGroup[]=[];let boundary=0;
  for(const entry of entries){
    let group=result.at(-1),split=group?.turnId!==entry.turnId;
    for(;boundary<boundaries.length&&parsedOrder(boundaries[boundary],entry)<=0;boundary++){
      const {turnId}=boundaries[boundary];if(turnId===entry.turnId||turnId===null)split=true;
    }
    if(!group||split){
      group={id:'',turnId:entry.turnId,createdAt:entry.createdAt,sequence:entry.sequence,tools:[],thoughts:[]};result.push(group);
    }
    if(entry.tool)group.tools.push(entry.tool);else group.thoughts!.push(entry.thought);
  }
  // Concurrent calls can finish out of order. The earliest canonical identity
  // keeps fold choices while thoughts, tools and lifecycle results arrive.
  for(const group of result){
    const identities=[
      ...group.tools.map(tool=>({key:tool.key,at:Date.parse(tool.startedAt??tool.createdAt??'')||0,sequence:tool.sequence})),
      ...(group.thoughts??[]).map(thought=>({key:thoughtKey(thought),at:Date.parse(thought.createdAt??'')||0,sequence:thought.sequence??0})),
    ];
    group.id=encodeURIComponent(identities.sort(parsedOrder)[0].key);
  }
  return result;
}
export const timelineOrder=(a:{createdAt?:string;sequence:number},b:{createdAt?:string;sequence:number})=>(Date.parse(a.createdAt??'')||0)-(Date.parse(b.createdAt??'')||0)||a.sequence-b.sequence;
const thoughtKey=(thought:InlineMessage)=>JSON.stringify([thought.turnId,'thought',thought.id]);

/** The latest successful call keeps the activity row live while the turn runs.
 * Actual results remain completed. A new timeline entry replaces that label. */
export function currentResponseToolGroup(state:InlineThreadState,turnId:string,groups=responseToolGroups(state,[turnId])):{tool:ResponseTool;active:boolean}|undefined {
  const group=groups.filter(g=>g.turnId===turnId).at(-1);if(!group)return;
  const latest=group.tools.at(-1);if(!latest)return;
  const at=Date.parse(latest.createdAt??'');
  if(Number.isFinite(at)&&(state.messages.some(m=>(m.turnId===turnId||m.turnId===null)&&m.text.trim()&&timelineOrder({createdAt:m.createdAt,sequence:m.sequence??0},latest)>0)||state.activities.some(a=>a.turnId===turnId&&boundaryKinds.has(a.kind)&&timelineOrder({createdAt:a.createdAt,sequence:a.sequence??0},latest)>0)))return;
  const tool=group.tools.filter(t=>t.status==='inProgress').at(-1)??latest;
  if(tool.status==='failed')return;
  return {tool,active:tool.status==='inProgress'||tool.status==='completed'};
}

interface CachedRenderedGroup {
  id:string;
  tools:Array<{id:string;key:string;status:string;label:string;icon:string;action:ToolAction;createdAt?:string;sequence:number;sourceIcon?:string;sourceName?:string;threadUrl?:string;files?:string[]}>;
  thoughts:Array<{id:string;turnId:string|null;text:string;createdAt?:string;sequence?:number}>;
  html:string;
}
const renderedGroupCache:CachedRenderedGroup[]=[];
let renderedGroupChars=0;
const maxRenderedGroups=32,maxRenderedGroupChars=4_000_000;
const sameFiles=(a?:string[],b?:string[])=>a===b||!!a&&!!b&&a.length===b.length&&a.every((value,index)=>value===b[index]);
function sameRenderedGroup(entry:CachedRenderedGroup,group:ResponseToolGroup,thoughts:readonly InlineMessage[]):boolean {
  if(entry.id!==group.id||entry.tools.length!==group.tools.length||entry.thoughts.length!==thoughts.length)return false;
  for(let i=0;i<group.tools.length;i++){
    const a=entry.tools[i],b=group.tools[i];
    if(a.id!==b.id||a.key!==b.key||a.status!==b.status||a.label!==b.label||a.icon!==b.icon||a.action!==b.action||a.createdAt!==b.createdAt||a.sequence!==b.sequence||a.sourceIcon!==b.sourceIcon||a.sourceName!==b.sourceName||a.threadUrl!==b.threadUrl||!sameFiles(a.files,b.files))return false;
  }
  for(let i=0;i<thoughts.length;i++){
    const a=entry.thoughts[i],b=thoughts[i];
    if(a.id!==b.id||a.turnId!==b.turnId||a.text!==b.text||a.createdAt!==b.createdAt||a.sequence!==b.sequence)return false;
  }
  return true;
}

export function renderResponseToolGroup(group:ResponseToolGroup):string {
  const thoughts=group.thoughts??[];
  for(let i=renderedGroupCache.length-1;i>=0;i--){
    const entry=renderedGroupCache[i];
    if(sameRenderedGroup(entry,group,thoughts)){
      if(i!==renderedGroupCache.length-1){renderedGroupCache.splice(i,1);renderedGroupCache.push(entry);}
      return entry.html;
    }
  }
  const stopped=group.tools.filter(t=>t.status==='stopped'||t.status==='declined').length;
  const count=thoughts.length;
  const batch=[summarizeResponseTools(group.tools),count?(count===1?'Thought':`Thought (×${count})`):''].filter(Boolean).join(' · ');
  const label=`${batch}${stopped?` · ${stopped} stopped or declined`:''}`;
  const summary=`<span data-t3-tool-icon="${html(group.tools.length?new Set(group.tools.map(tool=>tool.icon)).size===1?group.tools[0].icon:'wrench':'brain')}" aria-hidden="true"></span><span>${html(label)}</span>`;
  const entries=[
    ...group.tools.map(tool=>({at:Date.parse(tool.createdAt??'')||0,sequence:tool.sequence,body:renderResponseTool(tool)})),
    ...thoughts.map(thought=>({at:Date.parse(thought.createdAt??'')||0,sequence:thought.sequence??0,body:renderResponseThought(thought)})),
  ].sort(parsedOrder);
  const rendered=`<details class="send-to-t3-tool-group" data-t3-tool-group="${html(group.id)}" data-t3-tool-summary="${html(batch)}"><summary>${summary}</summary><div class="send-to-t3-tool-group-content">${entries.map(entry=>entry.body).join('')}</div></details>`;
  if(rendered.length<=maxRenderedGroupChars){
    renderedGroupCache.push({
      id:group.id,
      tools:group.tools.map(t=>({id:t.id,key:t.key,status:t.status,label:t.label,icon:t.icon,action:t.action,createdAt:t.createdAt,sequence:t.sequence,sourceIcon:t.sourceIcon,sourceName:t.sourceName,threadUrl:t.threadUrl,files:t.files?[...t.files]:undefined})),
      thoughts:thoughts.map(th=>({id:th.id,turnId:th.turnId,text:th.text,createdAt:th.createdAt,sequence:th.sequence})),
      html:rendered,
    });
    renderedGroupChars+=rendered.length;
    while(renderedGroupCache.length>maxRenderedGroups||renderedGroupChars>maxRenderedGroupChars){
      renderedGroupChars-=renderedGroupCache.shift()!.html.length;
    }
  }
  return rendered;
}

const thoughtRenderCache=new Map<string,{label:string;expandable:boolean;body?:string}>();
let thoughtCachedCharacters=0;
const maxThoughtEntries=256,maxThoughtCharacters=4_000_000;
function cachedThoughtRender(text:string){
  const cached=thoughtRenderCache.get(text);
  if(cached){thoughtRenderCache.delete(text);thoughtRenderCache.set(text,cached);return cached;}
  const {label,expandable}=thoughtPresentation(text);
  // micromark escapes raw HTML and unsafe URLs by default. Preserve the full
  // public Markdown while the one-line label identifies its topic.
  const body=expandable?micromark(text).replace(/\r\n?|\n/g,'&#10;'):undefined;
  const entry={label,expandable,body};
  const size=text.length+(body?.length??0);
  if(size<=maxThoughtCharacters){
    thoughtRenderCache.set(text,entry);thoughtCachedCharacters+=size;
    while(thoughtRenderCache.size>maxThoughtEntries||thoughtCachedCharacters>maxThoughtCharacters){
      const [oldestKey,oldestValue]=thoughtRenderCache.entries().next().value!;
      thoughtRenderCache.delete(oldestKey);thoughtCachedCharacters-=oldestKey.length+(oldestValue.body?.length??0);
    }
  }
  return entry;
}

function renderResponseThought(thought:InlineMessage):string {
  const at=Date.parse(thought.createdAt??'');
  const time=Number.isFinite(at)?`<span class="send-to-t3-thought-time" data-t3-thought-at="${at}"></span>`:'';
  const {label,expandable,body}=cachedThoughtRender(thought.text);
  const row=`<span data-t3-tool-icon="brain" aria-hidden="true"></span><span class="send-to-t3-thought-label" title="${html(label)}">${html(label)}</span>${time}`;
  const attributes=`class="send-to-t3-thought" data-t3-tool-key="${html(thoughtKey(thought))}"`;
  if(!expandable)return `<div ${attributes}>${row}</div>`;
  return `<details ${attributes}><summary>${row}</summary><div class="send-to-t3-thought-content">${body}</div></details>`;
}

/** T3's first-seen action order, distinct changed-file count and sentence form. */
export function summarizeResponseTools(tools:ResponseTool[]):string {
  const actions=new Map<ToolAction,ResponseTool[]>();
  for(const tool of tools){const entries=actions.get(tool.action)??[];entries.push(tool);actions.set(tool.action,entries);}
  const labels=[...actions].map(([action,entries])=>{
    const count=action==='edit'?new Set(entries.flatMap(t=>t.files??[])).size+entries.filter(t=>!t.files?.length).length:entries.length;
    const plural=(word:string)=>count===1?word:word+'s';
    switch(action){
      case 'command':return `Ran ${count} ${plural('command')}`;
      case 'edit':return `Changed ${count} ${plural('file')}`;
      case 'read':return `Read ${count} ${plural('file')}`;
      case 'browser':return `Used browser ${count} ${plural('time')}`;
      case 'device':return `Used device controls ${count} ${plural('time')}`;
      case 'search':return `Searched the web ${count} ${plural('time')}`;
      case 'code-search':return `Searched code ${count} ${plural('time')}`;
      case 'thread':return `Used T3 thread controls ${count} ${plural('time')}`;
      case 'link-pr':return `Linked ${count} ${plural('pull request')}`;
      case 'unlink-pr':return `Unlinked ${count} ${plural('pull request')}`;
      case 'list-prs':return count===1?'Checked linked pull requests':`Checked linked pull requests ${count} times`;
      default:return `Used ${count} ${plural('tool')}`;
    }
  }).map((label,index)=>index?label.charAt(0).toLowerCase()+label.slice(1):label);
  return labels.length<2?labels[0]??'':labels.length===2?labels.join(' and '):`${labels.slice(0,-1).join(', ')}, and ${labels.at(-1)}`;
}
function toolGlyph(tool:ResponseTool){return tool.sourceIcon?`<img src="${html(tool.sourceIcon)}" alt="${html(tool.sourceName??'Tool source')}" class="send-to-t3-tool-source-icon">`:`<span data-t3-tool-icon="${html(tool.icon)}" aria-hidden="true"></span>`;}
export function renderResponseTool(tool:ResponseTool):string {
  return `<div class="send-to-t3-tool" data-t3-tool-id="${html(tool.id)}" data-t3-tool-key="${html(tool.key)}" data-t3-tool-status="${html(tool.status)}">${toolGlyph(tool)}${tool.threadUrl?`<a href="${html(tool.threadUrl)}">${html(tool.label)}</a>`:`<span>${html(tool.label)}</span>`}</div>`;
}
