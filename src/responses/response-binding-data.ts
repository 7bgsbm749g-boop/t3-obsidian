import {isRecord} from '../shared/values';
import {validateResponseRequest,type ResponseRequest} from './response-model';
import {validSteeringInput} from '../conversations/inline-steering';
import {localFinalIdentity} from './local-final-cache';

interface ResponseCompletion {identity:string;turnId:string;outputHash:string}
interface ResponseBindingEntry {version:1;clock:number;actor:string;request:ResponseRequest;completion?:ResponseCompletion}
export type ResponseBindingData=Record<string,ResponseBindingEntry>;
const keys=['initialOwner','localMessageId','localStage','importTurn','keepIntermediate','intermediateMode','finalAnswerFormat','initialInput','independent','destinationSection','threadTitle','id','vaultId','notePath','threadId','messageId','projectId','threadEnvironmentId','initialHash','createdAt'] as const;

const deepFrozen=new WeakSet<object>();
const validatedRequests=new WeakSet<ResponseRequest>();
const validatedEntries=new WeakSet<ResponseBindingEntry>();
const validatedData=new WeakSet<ResponseBindingData>();
const sortedData=new WeakSet<ResponseBindingData>();
const canonicalCache=new WeakMap<object,string>();
const identities=new WeakMap<ResponseRequest,string>();
const requests=new WeakMap<ResponseBindingData,readonly ResponseRequest[]>();

function cloneAndFreeze<T>(value:T):T {
  if(typeof value==='number')return (Number.isFinite(value)?value:null) as unknown as T;
  if(typeof value!=='object'||value===null)return value;
  if(deepFrozen.has(value))return value;
  const toJson=(value as {toJSON?:unknown}).toJSON;
  if(typeof toJson==='function')return cloneAndFreeze((toJson as ()=>unknown).call(value)) as T;
  if(Array.isArray(value)){
    const list=value as readonly unknown[],items=new Array<unknown>(list.length);
    for(let i=0;i<list.length;i++){
      const item=list[i];
      items[i]=item===undefined||typeof item==='function'||typeof item==='symbol'?null:cloneAndFreeze(item);
    }
    Object.freeze(items);
    deepFrozen.add(items);
    return items as unknown as T;
  }
  const source=value as Record<string,unknown>,copy:Record<string,unknown>={};
  for(const key in source){
    if(!Object.hasOwn(source,key))continue;
    const child=source[key];
    if(child!==undefined&&typeof child!=='function'&&typeof child!=='symbol')copy[key]=cloneAndFreeze(child);
  }
  Object.freeze(copy);
  deepFrozen.add(copy);
  return copy as T;
}
function freezeCompletion(completion:ResponseCompletion):ResponseCompletion {
  const copy:ResponseCompletion={identity:completion.identity,turnId:completion.turnId,outputHash:completion.outputHash};
  Object.freeze(copy);deepFrozen.add(copy);return copy;
}
function freezeEntry(entry:ResponseBindingEntry):ResponseBindingEntry {
  Object.freeze(entry);deepFrozen.add(entry);validatedEntries.add(entry);return entry;
}
function freezeData(data:ResponseBindingData,sorted=false):ResponseBindingData {
  Object.freeze(data);deepFrozen.add(data);validatedData.add(data);
  if(sorted)sortedData.add(data);
  return data;
}
function bindingIdentity(request:ResponseRequest):string {
  if(!validatedRequests.has(request))return localFinalIdentity(request);
  let value=identities.get(request);
  if(value===undefined){value=localFinalIdentity(request);identities.set(request,value);}
  return value;
}
function sameValue(a:unknown,b:unknown):boolean {
  if(a===b)return true;
  if(typeof a!=='object'||typeof b!=='object'||a===null||b===null)return false;
  if(Array.isArray(a)){
    if(!Array.isArray(b)||a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!sameValue(a[i]===undefined?null:a[i],b[i]===undefined?null:b[i]))return false;
    return true;
  }
  if(Array.isArray(b))return false;
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>;
  let count=0;
  for(const key in left){
    if(!Object.hasOwn(left,key)||left[key]===undefined)continue;
    count++;
    if(!Object.hasOwn(right,key)||!sameValue(left[key],right[key]))return false;
  }
  for(const key in right)if(Object.hasOwn(right,key)&&right[key]!==undefined)count--;
  return count===0;
}
function canonical(value:unknown):string {
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(deepFrozen.has(value)){
    const cached=canonicalCache.get(value);
    if(cached!==undefined)return cached;
  }
  let result:string;
  if(Array.isArray(value)){
    const list=value as readonly unknown[],parts=new Array<string>(list.length);
    for(let i=0;i<list.length;i++){
      const child=list[i];
      parts[i]=child===undefined||typeof child==='function'||typeof child==='symbol'?'null':canonical(child);
    }
    result=`[${parts.join(',')}]`;
  }else if(isRecord(value)&&typeof value.toJSON!=='function'){
    const sorted=Object.keys(value).sort(),parts:string[]=[];
    for(const key of sorted){
      const child=value[key];
      if(child!==undefined&&typeof child!=='function'&&typeof child!=='symbol')parts.push(`${JSON.stringify(key)}:${canonical(child)}`);
    }
    result=`{${parts.join(',')}}`;
  }else{
    result=JSON.stringify(value);
  }
  if(deepFrozen.has(value))canonicalCache.set(value,result);
  return result;
}
const sameCompletion=(a:ResponseCompletion,b:ResponseCompletion)=>a===b||a.identity===b.identity&&a.turnId===b.turnId&&a.outputHash===b.outputHash;
const validCompletion=(completion:unknown,identity:string):ResponseCompletion|undefined=>{
  if(!isRecord(completion)||completion.identity!==identity||typeof completion.turnId!=='string'||completion.turnId.length===0||completion.turnId.length>1000||typeof completion.outputHash!=='string'||!/^[a-f0-9]{64}$/.test(completion.outputHash))return;
  return freezeCompletion({identity:completion.identity,turnId:completion.turnId,outputHash:completion.outputHash});
};

/** Shared routing and user choices only. Checkpoints, received prose and final
 * recovery bodies remain in the device's existing local stores. */
export function compactResponseBinding(request:ResponseRequest):ResponseRequest {
  if(validatedRequests.has(request))return request;
  if(!isRecord(request)||!isRecord(request.host))throw Error('Invalid hosted response job.');
  const value:Record<string,unknown>={version:4,localOnly:true,nativeProjection:true,responseContainer:true};
  for(const key of keys)if(request[key]!==undefined)value[key]=request[key];
  value.host={environmentId:request.host.environmentId,workspaceRoot:request.host.workspaceRoot,directory:request.host.directory,...(request.host.connectionId?{connectionId:request.host.connectionId}:{})};
  if(request.localSteering?.length){
    if(!Array.isArray(request.localSteering))throw Error('Invalid saved response input.');
    value.localSteering=request.localSteering.map(input=>{
      if(!validSteeringInput(input))throw Error('Invalid saved response input.');
      return {messageId:input.messageId,text:input.text,before:[],...(input.selection?{selection:input.selection}:{}),...(input.selections?{selections:input.selections}:{}),...(input.sourceResponseId?{sourceResponseId:input.sourceResponseId}:{}),...(input.confirmed?{confirmed:true}:{}),...(input.label?{label:input.label}:{}),...(input.createdAt?{createdAt:input.createdAt}:{})};
    });
  }
  const validated=cloneAndFreeze(validateResponseRequest(value));
  validatedRequests.add(validated);
  return validated;
}
export function loadResponseBindingData(value:unknown):ResponseBindingData {
  if(typeof value==='object'&&value!==null&&validatedData.has(value as ResponseBindingData))return value as ResponseBindingData;
  const result:ResponseBindingData={};
  if(!isRecord(value))return freezeData(result,true);
  for(const [id,entry] of Object.entries(value))try{
    if(typeof entry==='object'&&entry!==null&&validatedEntries.has(entry as ResponseBindingEntry)){
      const validated=entry as ResponseBindingEntry;
      if(validated.request.id===id)result[id]=validated;
      continue;
    }
    if(!isRecord(entry)||entry.version!==1||typeof entry.clock!=='number'||!Number.isSafeInteger(entry.clock)||entry.clock<0||typeof entry.actor!=='string'||!entry.actor||entry.actor.length>200||!isRecord(entry.request)||entry.request.localOnly!==true||entry.request.version!==4||entry.request.nativeProjection!==true||entry.request.responseContainer!==true)continue;
    const request=compactResponseBinding(entry.request as unknown as ResponseRequest);
    if(request.id!==id)continue;
    const completion=entry.completion!==undefined?validCompletion(entry.completion,bindingIdentity(request)):undefined;
    result[id]=freezeEntry({version:1,clock:entry.clock,actor:entry.actor,request,...(completion?{completion}:{})});
  }catch{/* Invalid settings never create a response or replace note text. */}
  return freezeData(result);
}
function hasOwnKeys(record:Record<string,unknown>):boolean {
  for(const key in record)if(Object.hasOwn(record,key))return true;
  return false;
}
export function mergeResponseBindingData(...sources:unknown[]):ResponseBindingData {
  const loaded:ResponseBindingData[]=[];
  for(const source of sources){
    if(!source)continue;
    const data=loadResponseBindingData(source);
    if(!loaded.includes(data)&&hasOwnKeys(data))loaded.push(data);
  }
  if(!loaded.length)return freezeData({},true);
  if(loaded.length===1&&sortedData.has(loaded[0]))return loaded[0];
  const first=loaded[0];
  const result:ResponseBindingData={...first};
  let changed=false,added=false;
  for(let s=1;s<loaded.length;s++){
    const source=loaded[s];
    for(const id in source){
      if(!Object.hasOwn(source,id))continue;
      const next=source[id],old=result[id];
      if(!old){result[id]=next;changed=true;added=true;continue;}
      if(old===next)continue;
      let winner:ResponseBindingEntry;
      if(next.clock!==old.clock)winner=next.clock>old.clock?next:old;
      else if(next.actor!==old.actor)winner=next.actor>old.actor?next:old;
      else if(old.request===next.request||sameValue(old.request,next.request))winner=old;
      else winner=canonical(next.request)>canonical(old.request)?next:old;
      const other=winner===old?next:old;
      let merged=winner;
      if(other.completion){
        if(winner.completion){
          if(!sameCompletion(winner.completion,other.completion)&&other.completion.identity===winner.completion.identity){
            const chosen=canonical(old.completion!).localeCompare(canonical(next.completion!))>0?old.completion!:next.completion!;
            if(chosen!==winner.completion)merged=freezeEntry({version:1,clock:winner.clock,actor:winner.actor,request:winner.request,completion:chosen});
          }
        }else if(other.completion.identity===bindingIdentity(winner.request)){
          merged=freezeEntry({version:1,clock:winner.clock,actor:winner.actor,request:winner.request,completion:other.completion});
        }
      }
      if(merged!==old){result[id]=merged;changed=true;}
    }
  }
  if(!changed&&sortedData.has(first))return first;
  if(!added&&sortedData.has(first))return freezeData(result,true);
  const sortedKeys=Object.keys(result);
  let isSorted=true;
  for(let i=1;i<sortedKeys.length;i++)if(sortedKeys[i-1].localeCompare(sortedKeys[i])>0){isSorted=false;break;}
  if(!isSorted)sortedKeys.sort((a,b)=>a.localeCompare(b));
  const ordered:ResponseBindingData={};
  for(const key of sortedKeys)ordered[key]=result[key];
  return freezeData(ordered,true);
}
export function updateResponseBindingData(data:ResponseBindingData,request:ResponseRequest,actor:string,now=Date.now()):ResponseBindingData {
  const compact=compactResponseBinding(request),old=data[request.id];
  if(old&&(old.request===compact||sameValue(old.request,compact)))return data;
  const identity=bindingIdentity(compact);
  const completion=old?.completion?.identity===identity?{identity:old.completion.identity,turnId:old.completion.turnId,outputHash:old.completion.outputHash}:undefined;
  return {...data,[request.id]:{version:1,clock:Math.max(now,(old?.clock??0)+1),actor,request:compact,...(completion?{completion}:{})}};
}
/** A portable terminal hint avoids a live watch. The receiving device still
 * verifies the canonical result and its own note before any materialization. */
export function completeResponseBinding(data:ResponseBindingData,request:ResponseRequest,turnId:string,outputHash:string,actor:string){
  const entry=data[request.id];if(!entry)return data;
  const identity=bindingIdentity(request);
  if(bindingIdentity(entry.request)!==identity)return data;
  const completion:ResponseCompletion={identity,turnId,outputHash};
  if(entry.completion&&sameCompletion(entry.completion,completion))return data;
  return {...data,[request.id]:{...entry,clock:Math.max(Date.now(),entry.clock+1),actor,completion}};
}
export function responseBindingRequests(data:ResponseBindingData){let value=requests.get(data);if(!value){value=Object.values(data).map(entry=>entry.request);requests.set(data,value);}return value;}
