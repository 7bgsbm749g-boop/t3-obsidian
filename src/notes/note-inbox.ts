import {isRecord} from '../shared/values';
import type {ResponseRequest} from '../responses/response-model';
import type {ExplorerResponse,NoteIndicator} from '../responses/explorer-responses';
import {contentHash} from '../responses/completion';

export type InboxSection='pinned'|'working'|'regular'|'snoozed'|'settled';
export const INBOX_SECTIONS:readonly InboxSection[]=['pinned','regular','working','snoozed','settled'];
type Register<T>={value:T;clock:number;actor:string};
interface InboxEntry {pinned?:Register<boolean>;shelf?:Register<{kind:'regular'|'settled'|'snoozed';activity:string;until?:number}>}
/** Stream IDs retain note choices through moves and response removal. No note text. */
export type NoteInboxData=Record<string,InboxEntry>;
export interface InboxNote {path:string;ids:string[];activity:string;updatedAt:number;section:InboxSection;pinned:boolean;indicator:NoteIndicator;until?:number}
const newer=<T>(a:Register<T>|undefined,b:Register<T>|undefined):Register<T>|undefined=>!a?b:!b?a:b.clock>a.clock||b.clock===a.clock&&(b.actor>a.actor||b.actor===a.actor&&JSON.stringify(b.value)>JSON.stringify(a.value))?b:a;
export function mergeNoteInbox(...sources:unknown[]):NoteInboxData {
  const result:NoteInboxData=Object.create(null) as NoteInboxData;
  for(const source of sources){
    if(!isRecord(source))continue;
    for(const [id,value] of Object.entries(source)){
      if(!id||id.length>256||!isRecord(value))continue;
      const entry:InboxEntry=result[id]??{};
      for(const field of ['pinned','shelf'] as const){
        const raw=value[field];
        if(!isRecord(raw)||!Number.isSafeInteger(raw.clock)||(raw.clock as number)<0||typeof raw.actor!=='string'||!raw.actor||raw.actor.length>200)continue;
        if(field==='pinned'&&typeof raw.value==='boolean')entry.pinned=newer(entry.pinned,{value:raw.value,clock:raw.clock as number,actor:raw.actor});
        if(field==='shelf'&&isRecord(raw.value)&&['regular','settled','snoozed'].includes(String(raw.value.kind))&&typeof raw.value.activity==='string'&&raw.value.activity.length<=1024&&(raw.value.kind!=='snoozed'||typeof raw.value.until==='number'&&Number.isFinite(raw.value.until))){
          const shelf=raw.value as unknown as NonNullable<InboxEntry['shelf']>['value'];
          entry.shelf=newer(entry.shelf,{value:{kind:shelf.kind,activity:shelf.activity,...(shelf.kind==='snoozed'?{until:shelf.until}:{})},clock:raw.clock as number,actor:raw.actor});
        }
      }
      if(entry.pinned||entry.shelf)result[id]=entry;
    }
  }
  return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
function choices(data:NoteInboxData,ids:string[]):InboxEntry {
  const result:InboxEntry={};
  for(const id of ids){
    const entry=data[id];
    if(!entry)continue;
    if(entry.pinned)result.pinned=newer(result.pinned,entry.pinned);
    if(entry.shelf)result.shelf=newer(result.shelf,entry.shelf);
  }
  return result;
}
const ACTIVITY_HASH_LIMIT=4096;
const activityHashes=new Map<string,string>();
const parsedTimestamps=new Map<string,number>();
const PLAIN_JSON_ASCII=/^[ -!#-[\]-~]*$/;
const localeCompare=new Intl.Collator().compare;
function activityHash(key:string):string {
  let hash=activityHashes.get(key);
  if(hash!==undefined)return hash;
  hash=contentHash(key);
  if(activityHashes.size>=ACTIVITY_HASH_LIMIT){
    const oldest=activityHashes.keys().next().value;
    if(oldest!==undefined)activityHashes.delete(oldest);
  }
  activityHashes.set(key,hash);
  return hash;
}
function parseTimestamp(value:string):number {
  let parsed=parsedTimestamps.get(value);
  if(parsed!==undefined)return parsed;
  parsed=Date.parse(value)||0;
  if(parsedTimestamps.size>=ACTIVITY_HASH_LIMIT){
    const oldest=parsedTimestamps.keys().next().value;
    if(oldest!==undefined)parsedTimestamps.delete(oldest);
  }
  parsedTimestamps.set(value,parsed);
  return parsed;
}
function jsonScalarString(value:string|undefined):string {
  if(value===undefined)return 'null';
  return PLAIN_JSON_ASCII.test(value)?`"${value}"`:JSON.stringify(value);
}
export type InboxAction={kind:'pin';value:boolean}|{kind:'regular'|'settled'}|{kind:'snoozed';until:number};
export function changeNoteInbox(data:NoteInboxData,note:InboxNote,action:InboxAction,actor:string,now=Date.now()):NoteInboxData {
  if(action.kind==='snoozed'&&(!Number.isFinite(action.until)||action.until<=now))throw Error('Choose a future snooze time.');
  if(action.kind!=='pin'&&(note.indicator.active||note.indicator.input)&&action.kind!=='regular')throw Error('Wait for the response or answer its question before settling or snoozing this note.');
  const previous=choices(data,note.ids),clock=Math.max(now,(previous.pinned?.clock??0)+1,(previous.shelf?.clock??0)+1);
  const patch:InboxEntry=action.kind==='pin'?{pinned:{clock,actor,value:action.value}}:{shelf:{clock,actor,value:{kind:action.kind,activity:note.activity,...(action.kind==='snoozed'?{until:action.until}:{})}}};
  return mergeNoteInbox(data,Object.fromEntries(note.ids.map(id=>[id,patch])));
}
/** Bindings, not sends or folder links, define membership. Completed and stopped
 * bindings remain eligible; deleted files and other vaults never appear. */
export function inboxNotes(bindings:readonly ResponseRequest[],responses:readonly ExplorerResponse[],indicators:Map<string,NoteIndicator>,data:NoteInboxData,vaultId:string,exists:(path:string)=>boolean,now=Date.now()):InboxNote[] {
  const groups=new Map<string,{activity:Map<string,string>;updatedAt:number}>();
  const rejected=new Set<string>();
  const add=(path:string,id:string,activity:string,at=0)=>{
    let group=groups.get(path);
    if(!group){
      if(rejected.has(path))return;
      if(!path.toLowerCase().endsWith('.md')||!exists(path)){rejected.add(path);return;}
      group={activity:new Map<string,string>(),updatedAt:0};
      groups.set(path,group);
    }
    group.activity.set(id,activity);
    if(at>group.updatedAt)group.updatedAt=at;
  };
  const known=new Set<string>();
  for(const binding of bindings)if(binding.vaultId===vaultId){
    known.add(binding.id);
    const steering=binding.localSteering;
    const rawActivity=steering?.length
      ?JSON.stringify([binding.messageId,binding.localMessageId,...steering.map(input=>input.messageId)])
      :`[${jsonScalarString(binding.messageId)},${jsonScalarString(binding.localMessageId)}]`;
    add(binding.notePath,binding.id,rawActivity,parseTimestamp(binding.createdAt));
  }
  for(const response of responses)if(!known.has(response.id))add(response.notePath,response.id,response.completionId);
  const result:InboxNote[]=[];
  for(const [path,group] of groups){
    let ids:string[],entries:[string,string][];
    if(group.activity.size===1){
      const first=group.activity.entries().next().value!;
      ids=[first[0]];
      entries=[first];
    }else{
      ids=[...group.activity.keys()];
      for(let i=1;i<ids.length;i++)if(ids[i-1]>ids[i]){ids.sort();break;}
      entries=[...group.activity];
      for(let i=1;i<entries.length;i++)if(localeCompare(entries[i-1][0],entries[i][0])>0){entries.sort(([a],[b])=>localeCompare(a,b));break;}
    }
    const activity=activityHash(JSON.stringify(entries)),state=choices(data,ids),indicator=indicators.get(path)??{active:0,input:0,complete:0,total:ids.length};
    const shelf=state.shelf?.value,sameActivity=shelf?.activity===activity,pinned=state.pinned?.value??false;
    // A new send or pending input wakes old work. A finished run alone never settles it.
    const section:InboxSection=sameActivity&&!indicator.active&&!indicator.input&&shelf?.kind==='snoozed'&&(shelf.until??0)>now?'snoozed':sameActivity&&!indicator.active&&!indicator.input&&shelf?.kind==='settled'?'settled':pinned?'pinned':indicator.active?'working':'regular';
    result.push({path,ids,activity,updatedAt:group.updatedAt,section,pinned,indicator,...(section==='snoozed'?{until:shelf?.until}:{})});
  }
  return result.sort((a,b)=>a.section==='snoozed'&&b.section==='snoozed'?(a.until??0)-(b.until??0):b.updatedAt-a.updatedAt||localeCompare(a.path,b.path));
}
