import {isRecord,entries} from '../shared/values';
import {Buffer} from 'buffer/';
import {contentHash} from '../responses/completion';
import {responseIds,responseFrame} from '../responses/response-container';
import {streamBlocks} from '../responses/stream-block';
import {runImportReceipts} from '../conversations/run-import-receipt';
import {inRanges,markdownCodeRanges} from '../responses/reply-html';
import {markdownText,mergeSpans as union,subtractSpans} from './smart-markdown';
import {changedEdits} from '../responses/coordinated-merge';
import {noteIdentityRanges} from './note-identity';

export type Span=[number,number];
interface PackedText {hash:string;encoding:'text'|'gzip';data:string}
interface NoteIdentity {path:string;revision:number;deleted?:boolean;renamedAt?:number}
interface ResponseText {noteId:string;body:string;before:string;after:string;offset:number}
interface NoteEditText {noteId:string;source:PackedText;added:Span[]}
export interface SmartCapture {noteId:string;source:PackedText;covered:Span[];parents:string[]}
interface SentText extends SmartCapture {destination:string}
interface SmartRecovery {checkedAt:number;noteId:string;revision:number;documentHash:string;sourceHash:string;responses:string[];proof:string}
export interface SmartSendData {recoveries?:Record<string,SmartRecovery>;version:1;notes:Record<string,NoteIdentity>;responses:Record<string,ResponseText>;noteEdits?:Record<string,NoteEditText>;bodies:Record<string,PackedText>;heads:Record<string,SentText>;retired:string[]}
const empty=():SmartSendData=>({version:1,notes:{},responses:{},noteEdits:{},bodies:{},heads:{},retired:[]});
type Projection=Awaited<ReturnType<typeof computeSourceProjection>>;
type ProjectionEntry={document:string;signature:string;work:Promise<Projection>;characters:number};
type Preparation=Awaited<ReturnType<typeof computeSmartSend>>;
type PreparationEntry={projection:Projection;signature:string;generation:readonly unknown[];work:Promise<Preparation>;characters:number};
type HistoryIndex={preparationGeneration?:number;preparation?:PreparationEntry;responses?:SmartSendData['responses'];edits?:SmartSendData['noteEdits'];byNote:Map<string,ResponseText[]>;editsByNote:Map<string,NoteEditText[]>;projections:Map<string,ProjectionEntry>};
const historyIndexes=new WeakMap<SmartSendData,HistoryIndex>();
function historyIndex(data:SmartSendData){
  let index=historyIndexes.get(data);
  if(!index){index={byNote:new Map(),editsByNote:new Map(),projections:new Map()};historyIndexes.set(data,index);}
  if(index.responses!==data.responses||index.edits!==data.noteEdits){
    index.responses=data.responses;index.edits=data.noteEdits;index.byNote=new Map();index.editsByNote=new Map();
    for(const record of Object.values(data.responses)){const entries=index.byNote.get(record.noteId)??[];entries.push(record);index.byNote.set(record.noteId,entries);}
    for(const edit of Object.values(data.noteEdits??{})){const entries=index.editsByNote.get(edit.noteId)??[];entries.push(edit);index.editsByNote.set(edit.noteId,entries);}
  }
  return index;
}
function historyChanged(data:SmartSendData){const index=historyIndexes.get(data);if(index){index.responses=undefined;index.edits=undefined;}}
const decoded=new Map<string,string>();
function cache(hash:string,text:string){
  decoded.delete(hash);if(text.length>2_000_000)return text;
  let size=text.length;for(const body of decoded.values())size+=body.length;
  while(decoded.size&&(decoded.size>=24||size>2_000_000)){const id=decoded.keys().next().value!;size-=decoded.get(id)!.length;decoded.delete(id);}
  decoded.set(hash,text);return text;
}
const packedTexts=new Map<string,PackedText>();
function retainPacked(value:PackedText){
  if(value.data.length<=1_000_000){packedTexts.delete(value.hash);packedTexts.set(value.hash,{...value});let size=[...packedTexts.values()].reduce((sum,entry)=>sum+entry.data.length,0);while(packedTexts.size>16||size>1_000_000){const key=packedTexts.keys().next().value!;size-=packedTexts.get(key)!.data.length;packedTexts.delete(key);}}
  return value;
}
/** Snapshot immutable receipt values without serializing their large strings. */
export function snapshotSmartSend(data:SmartSendData):SmartSendData{return {...data,notes:{...data.notes},responses:{...data.responses},noteEdits:{...data.noteEdits},bodies:{...data.bodies},heads:{...data.heads},...(data.recoveries?{recoveries:{...data.recoveries}}:{}),retired:[...data.retired]};}
export async function packText(text:string):Promise<PackedText>{
  const hash=contentHash(text);cache(hash,text);const previous=packedTexts.get(hash);if(previous){packedTexts.delete(hash);packedTexts.set(hash,previous);return {...previous};}
  if(text.length>512&&typeof CompressionStream!=='undefined'&&typeof DecompressionStream!=='undefined'){
    const bytes=new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    const data=Buffer.from(bytes).toString('base64');if(data.length<text.length)return retainPacked({hash,encoding:'gzip',data});
  }
  return retainPacked({hash,encoding:'text',data:text});
}
export async function unpackText(packed:PackedText){
  const cached=decoded.get(packed.hash);if(cached!==undefined)return cached;
  let text:string;
  if(packed.encoding==='gzip'){
    if(typeof DecompressionStream==='undefined')throw Error('This client cannot read the Smart Send record. Update Obsidian before sending.');
    text=await new Response(new Blob([new Uint8Array(Buffer.from(packed.data,'base64'))]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }else text=packed.data;
  if(contentHash(text)!==packed.hash)throw Error('The Smart Send record failed its content check.');
  return cache(packed.hash,text);
}
const packed=(p:unknown):p is PackedText=>isRecord(p)&&typeof p.hash==='string'&&/^[0-9a-f]{64}$/.test(p.hash)&&(p.encoding==='text'||p.encoding==='gzip')&&typeof p.data==='string';
const spans=(s:unknown):s is Span[]=>Array.isArray(s)&&s.every((v:unknown)=>Array.isArray(v)&&v.length===2&&typeof v[0]==='number'&&typeof v[1]==='number'&&Number.isSafeInteger(v[0])&&Number.isSafeInteger(v[1])&&v[0]>=0&&v[1]>=v[0]);
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every((part:unknown)=>typeof part==='string');
export function loadSmartSend(value:unknown):SmartSendData{
  const out=empty();if(!isRecord(value)||value.version!==1)return out;
  for(const [id,n] of entries(value.notes))if(isRecord(n)&&typeof n.path==='string'&&typeof n.revision==='number'&&Number.isSafeInteger(n.revision)&&(n.renamedAt===undefined||typeof n.renamedAt==='number'&&Number.isSafeInteger(n.renamedAt)&&n.renamedAt<=n.revision))out.notes[id]=n as unknown as NoteIdentity;
  for(const [id,b] of entries(value.bodies))if(packed(b)&&b.hash===id)out.bodies[id]=b;
  for(const [id,r] of entries(value.responses))if(isRecord(r)&&typeof r.noteId==='string'&&typeof r.body==='string'&&typeof r.before==='string'&&typeof r.after==='string'&&typeof r.offset==='number'&&Number.isSafeInteger(r.offset))out.responses[id]=r as unknown as ResponseText;
  for(const [id,e] of entries(value.noteEdits))if(isRecord(e)&&typeof e.noteId==='string'&&packed(e.source)&&spans(e.added)){
    const source=e.source;if(e.added.every(([,to])=>source.encoding!=='text'||to<=source.data.length))out.noteEdits![id]={noteId:e.noteId,source,added:e.added};
  }
  for(const [id,h] of entries(value.heads))if(isRecord(h)&&typeof h.noteId==='string'&&typeof h.destination==='string'&&packed(h.source)&&spans(h.covered)&&strings(h.parents))out.heads[id]=h as unknown as SentText;
  for(const [key,r] of entries(value.recoveries))if(isRecord(r)&&typeof r.checkedAt==='number'&&Number.isSafeInteger(r.checkedAt)&&typeof r.noteId==='string'&&typeof r.revision==='number'&&typeof r.documentHash==='string'&&typeof r.sourceHash==='string'&&strings(r.responses)&&r.responses.length>0&&r.responses.length<=256&&typeof r.proof==='string'&&key===contentHash(JSON.stringify([r.noteId,r.revision,r.documentHash,r.sourceHash]))) (out.recoveries??={})[key]=r as unknown as SmartRecovery;
  trimRecoveries(out);
  out.retired=Array.isArray(value.retired)?value.retired.filter((id:unknown):id is string=>typeof id==='string'):[];return out;
}
/** Immutable receipts merge by union. A confirmed successor retires only the
 * exact predecessors it read; simultaneous device branches both survive. */
export function mergeSmartSend(...values:unknown[]):SmartSendData{
  const out=empty(),retired=new Set<string>();
  for(const value of values){const data=loadSmartSend(value);Object.assign(out.bodies,data.bodies);Object.assign(out.responses,data.responses);Object.assign(out.noteEdits!,data.noteEdits);Object.assign(out.heads,data.heads);if(data.recoveries)for(const [key,r] of Object.entries(data.recoveries))if(!out.recoveries?.[key]||r.checkedAt>out.recoveries[key].checkedAt||r.checkedAt===out.recoveries[key].checkedAt&&JSON.stringify(r)>JSON.stringify(out.recoveries[key]))(out.recoveries??={})[key]=r;for(const id of data.retired)retired.add(id);
    for(const [id,n] of Object.entries(data.notes)){const old=out.notes[id];
      // A client can see a remote rename as delete/create before settings
      // arrive. Its deletion of the old location cannot erase a known move.
      const move=n.renamedAt??0,previous=old?.renamedAt??0;
      if(!old||move>previous||move===previous&&(n.revision>old.revision||n.revision===old.revision&&JSON.stringify(n)>JSON.stringify(old)))out.notes[id]=n;}}
  for(const h of Object.values(out.heads))for(const id of h.parents)retired.add(id);
  for(const id of retired)delete out.heads[id];out.retired=[...retired].sort();trimRecoveries(out);return out;
}
export function smartNote(data:SmartSendData,path:string,preferred?:string){
  if(preferred&&data.notes[preferred]?.path===path&&!data.notes[preferred].deleted)return preferred;
  const existing=Object.entries(data.notes).find(([,n])=>n.path===path&&!n.deleted);if(existing)return existing[0];
  let id=contentHash(path);while(data.notes[id]){const old=data.notes[id];id=contentHash(JSON.stringify([id,old.path,old.revision,old.deleted]));}
  data.notes[id]={path,revision:Date.now()};return id;
}
export function moveSmartNotes(data:SmartSendData,before:string,after?:string,folder=false){
  const revision=Math.max(Date.now(),...Object.values(data.notes).map(n=>n.revision+1));
  for(const [id,n] of Object.entries(data.notes))if(!n.deleted&&(n.path===before||folder&&n.path.startsWith(before+'/')))data.notes[id]={...n,path:after===undefined?n.path:after+n.path.slice(before.length),revision,...(after===undefined?{deleted:true}:{renamedAt:revision})};
}
function noteIdentities(data:SmartSendData,id:string){
  const note=data.notes[id];return new Set([id,...Object.entries(data.notes).filter(([,n])=>!n.deleted&&n.path===note?.path).map(([id])=>id)]);
}
export const smartDestination=(environment:string,project:string,thread:string)=>JSON.stringify([environment,project,thread]);
function lines(text:string){let offset=0;return text.split('\n').map(value=>{const item={text:value,from:offset,to:offset+value.length};offset+=value.length+1;return item;});}
/** Hunt–Szymanski line matching, with bounded work for pathological repeated
 * lines. Blank separators carry no delivery information. */
function matchingLines(before:string,after:string):Array<[number,number]>{
  const a=lines(before),b=lines(after),positions=new Map<string,number[]>();
  a.forEach((line,index)=>{if(line.text.trim()){const p=positions.get(line.text)??[];p.push(index);positions.set(line.text,p);}});
  const tails:number[]=[],nodes:Array<{a:number;b:number;prev?:number}>=[],ends:number[]=[];let work=0;
  for(let j=0;j<b.length;j++)for(const i of [...(positions.get(b[j].text)??[])].reverse()){
    if(++work>2_000_000){const result:Array<[number,number]>=[];let previous=-1;b.forEach((line,index)=>{const p=positions.get(line.text)?.find(n=>n>previous);if(p!==undefined){result.push([p,index]);previous=p;}});return result;}
    let l=0,r=tails.length;while(l<r){const m=(l+r)>>>1;if(tails[m]<i)l=m+1;else r=m;}
    if(tails[l]===i)continue;const node=nodes.push({a:i,b:j,prev:l?ends[l-1]:undefined})-1;tails[l]=i;ends[l]=node;
  }
  const out:Array<[number,number]>=[];let at=ends.at(-1);while(at!==undefined){const node=nodes[at];out.push([node.a,node.b]);at=node.prev;}return out.reverse();
}
function textCoverage(before:string,after:string,covered:Span[]){
  if(before===after)return covered;
  const a=lines(before),b=lines(after),out:Span[]=[],unchanged:Array<[number,number,number]>=[];
  let l=0,r=0;
  for(const [i,j] of [...matchingLines(before,after),[a.length,b.length]]){
    const endA=a[i]?.from??before.length,endB=b[j]?.from??after.length;
    let prefix=0;while(l+prefix<endA&&r+prefix<endB&&before[l+prefix]===after[r+prefix])prefix++;
    if(prefix)unchanged.push([l,l+prefix,r]);
    let suffix=0;while(endA-suffix>l+prefix&&endB-suffix>r+prefix&&before[endA-suffix-1]===after[endB-suffix-1])suffix++;
    if(suffix)unchanged.push([endA-suffix,endA,endB-suffix]);
    if(i<a.length&&j<b.length){unchanged.push([a[i].from,a[i].to,b[j].from]);l=a[i].to;r=b[j].to;}
  }
  for(const [start,end,target] of unchanged)for(const [from,to] of covered){const l=Math.max(start,from),r=Math.min(end,to);if(r>l)out.push([target+l-start,target+r-start]);}
  return out;
}
function mappedCoverage(before:string,after:string,covered:Span[]){
  if(before===after)return covered;
  const a=markdownText(before),b=markdownText(after);
  return b.map(textCoverage(a.text,b.text,a.map(covered)),true);
}
/** Capture only staged replacements, before the checked final write. Mapping
 * these spans later keeps ordinary typing outside and inside the agent edit. */
export async function rememberNoteEdits(data:SmartSendData,path:string,id:string,before:string,after:string){
  const added:Span[]=[];let shift=0;
  for(const edit of changedEdits(before,after)){
    if(edit.text.trim()){
      let from=edit.from+shift,to=from+edit.text.length;
      // A minimal diff can retain an old word edge or its punctuation. Keep
      // the resulting edited token together instead of sending its residue.
      if(/\S/.test(after[from]))while(from>0&&/\S/.test(after[from-1]))from--;
      if(/\S/.test(after[to-1]))while(to<after.length&&/\S/.test(after[to]))to++;
      added.push([from,to]);
    }
    shift+=edit.text.length-(edit.to-edit.from);
  }
  if(!added.length)return false;
  const noteId=smartNote(data,path),source=await packText(after),ranges=union(added),key=`${id}:${contentHash(JSON.stringify([source.hash,ranges]))}`,next={noteId,source,added:ranges};
  const edits=data.noteEdits??={};if(JSON.stringify(edits[key])===JSON.stringify(next))return false;
  edits[key]=next;historyChanged(data);return true;
}
/** Keep exact rendered output once, compressed and addressed by content. */
export async function rememberResponse(data:SmartSendData,path:string,id:string,body:string,before:string,after:string,offset:number){
  if(!body.trim())return;
  const noteId=smartNote(data,path),packedBody=await packText(body);data.bodies[packedBody.hash]=packedBody;
  const key=`${id}:${packedBody.hash}`,next={noteId,body:packedBody.hash,before:before.slice(-160),after:after.slice(0,160),offset};
  if(JSON.stringify(data.responses[key])===JSON.stringify(next))return false;
  data.responses[key]=next;historyChanged(data);return true;
}
/** Recover unique top-level canonical replies while skipping prose inside work folds. */
export async function rememberRecoveredResponses(data:SmartSendData,path:string,idPrefix:string,document:string,messages:ReadonlyArray<{id:string;role:string;streaming:boolean;text:string}>,candidates:(text:string)=>Iterable<string>,beforeMessage?:()=>void){
  const blocks=streamBlocks(document);
  for(const message of messages){
    beforeMessage?.();
    if(message.role!=='assistant'||message.streaming||!message.text.trim())continue;
    for(const body of new Set(candidates(message.text))){
      const at=document.indexOf(body);if(at<0)continue;
      // Require a unique canonical response on complete lines outside work folds.
      if(at>0&&document[at-1]!=='\n'||at+body.length<document.length&&document[at+body.length]!=='\n'||document.indexOf(body,at+body.length)>=0)continue;
      if(blocks.some(block=>at<block.to&&at+body.length>block.from))continue;
      await rememberResponse(data,path,`${idPrefix}:${message.id}`,body,document.slice(0,at),document.slice(at+body.length),at);
    }
  }
}
function uniqueTextOffset(document:string,text:string){
  if(!text.trim())return -1;
  const at=document.indexOf(text);return at>=0&&document.lastIndexOf(text)===at?at:-1;
}
function storedReplyEdge(document:string,body:string,end=false){
  // Shorter edges retain inline additions near the beginning or end. Each
  // candidate must still identify exactly one occurrence in this note.
  for(const length of [160,80,40,20]){
    const text=end?body.slice(-length):body.slice(0,length),at=uniqueTextOffset(document,text);
    if(at>=0)return at+(end?text.length:0);
  }
  return -1;
}
/** Locate edited output from the stored reply itself. Substantive surrounding
 * text can recover a changed edge; whitespace separators never prove a match. */
function editedResponseRange(document:string,body:string,record:ResponseText):Span|undefined{
  const start=storedReplyEdge(document,body),end=storedReplyEdge(document,body.trimEnd(),true);
  const before=uniqueTextOffset(document,record.before),after=uniqueTextOffset(document,record.after);
  const left=start>=0?start:before>=0?before+record.before.length:!record.before?0:-1;
  const right=end>=0?end:after>=0?after:!record.after?document.length:-1;
  if(left<0||right<left)return;
  return [left,right];
}
/** Cache the exact computed projection, rather than retaining every decoded
 * reply. Relevant receipt signatures preserve cache hits across unrelated saves. */
export function sourceProjection(data:SmartSendData,noteId:string,document:string):Promise<Projection>{
  const index=historyIndex(data),identities=noteIdentities(data,noteId);
  const records=[...identities].flatMap(id=>index.byNote.get(id)??[]),edits=[...identities].flatMap(id=>index.editsByNote.get(id)??[]);
  const signature=JSON.stringify([records,edits.map(edit=>[edit.source.hash,edit.added]),records.map(record=>!!data.bodies[record.body])]);
  const old=index.projections.get(noteId);
  if(old?.document===document&&old.signature===signature){index.projections.delete(noteId);index.projections.set(noteId,old);return old.work;}
  const work=computeSourceProjection(data,document,records,edits);
  if(document.length<=1_000_000){
    const entry={document,signature,work,characters:document.length+signature.length};index.projections.delete(noteId);index.projections.set(noteId,entry);
    const trim=()=>{let total=[...index.projections.values()].reduce((sum,value)=>sum+value.characters,0);while(index.projections.size>4||total>2_000_000){const key=index.projections.keys().next().value!;total-=index.projections.get(key)!.characters;index.projections.delete(key);}};
    trim();
    void work.then(result=>{entry.characters+=result.text.length;trim();},()=>{if(index.projections.get(noteId)===entry)index.projections.delete(noteId);});
  }
  return work;
}
async function computeSourceProjection(data:SmartSendData,document:string,records:ResponseText[],edits:NoteEditText[]){
  const removed:Span[]=[],known:Span[]=[];
  removed.push(...noteIdentityRanges(document).map(({from,to})=>[from,to] as Span));
  let comparison:ReturnType<typeof markdownText>|undefined;
  for(const edit of edits)removed.push(...mappedCoverage(await unpackText(edit.source),document,edit.added));
  const receipts=[...runImportReceipts(document)],code=receipts.length?markdownCodeRanges(document):[];
  for(const {from,to} of receipts)if(!code.some(([start,end])=>from<end&&to>start))removed.push([from,to]);
  for(const id of responseIds(document)){const frame=responseFrame(document,id);if(frame)removed.push([frame.from,frame.to]);}
  for(const record of records){
    const body=await unpackText(data.bodies[record.body]??(()=>{throw Error('The saved agent response is missing.');})());
    const matches:number[]=[];let at=document.indexOf(body);while(at>=0){matches.push(at);at=document.indexOf(body,at+Math.max(1,body.length));}
    if(matches.length){
      const matching=matches.filter(at=>(!record.before||document.slice(0,at).endsWith(record.before))&&(!record.after||document.slice(at+body.length).startsWith(record.after)));
      const chosen=matching.length===1?matching[0]:matches.length===1?matches[0]:undefined;
      if(chosen!==undefined){removed.push([chosen,chosen+body.length]);known.push([chosen,chosen+body.length]);}continue;
    }
    const current=comparison??=markdownText(document),original=markdownText(body);
    const found=uniqueTextOffset(current.text,original.text),range=found>=0?[found,found+original.text.length] as Span:
      editedResponseRange(current.text,original.text,{...record,before:markdownText(record.before).text,after:markdownText(record.after).text});
    if(!range)continue;
    const [left,right]=range;
    const raw=current.map([range],true);if(!raw.length)continue;
    known.push([raw[0][0],raw.at(-1)![1]]);
    const matched=current.map(textCoverage(original.text,current.text.slice(left,right),[[0,original.text.length]]).map(([from,to])=>[left+from,left+to] as Span),true);
    // Keep container line endings when removing text from a reformatted reply.
    for(const [from,to] of matched)for(const match of document.slice(from,to).matchAll(/[^\r\n]+/g))removed.push([from+match.index,from+match.index+match[0].length]);
  }
  // A known edited response is handled by its recorded text, so additions
  // inside its completed history remain ordinary source. Legacy histories
  // without a rendered response record retain their generated-callout rule.
  for(const block of streamBlocks(document))if(!known.some(([from,to])=>from<block.to&&to>block.from))removed.push([block.from,block.to]);
  // Removing generated prose must not leave empty emphasis or callout syntax
  // that a later comparison would interpret as newly typed literal text.
  if(removed.length){
    const view=comparison??markdownText(document),coverage=view.map(union(removed)),retained=new Map<string,boolean>();
    for(const mark of view.marks){
      const scope=mark.container??mark.content,key=scope.join(':');
      if(!retained.has(key))retained.set(key,subtractSpans(view.map([scope]),coverage).some(([from,to])=>!!view.text.slice(from,to).trim()));
      if(!retained.get(key))removed.push(...mark.syntax);
    }
  }
  const ranges=union(removed),segments:Array<{rawFrom:number;rawTo:number;from:number}>=[];let text='',cursor=0;
  for(const [from,to] of [...ranges,[document.length,document.length] as Span]){if(from>cursor){segments.push({rawFrom:cursor,rawTo:from,from:text.length});text+=document.slice(cursor,from);}cursor=Math.max(cursor,to);}
  return {text,segments};
}
/** An explicit selection keeps all selected content and formatting. Private
 * tracking comments remain excluded; examples inside code stay literal text.
 * `more` are further ranges to leave out. */
export function explicitSelectionText(document:string,[start,end]:Span,more:readonly {from:number;to:number}[]=[]):string {
  const code=markdownCodeRanges(document);
  const hidden=union([...more,...noteIdentityRanges(document),...[...runImportReceipts(document)].filter(receipt=>!inRanges(code,receipt.from))].map(({from,to})=>[from,to] as Span));
  let text='',cursor=start;
  for(const [from,to] of hidden){
    if(to<=cursor||from>=end)continue;
    text+=document.slice(cursor,Math.max(cursor,from));cursor=Math.min(end,to);
  }
  return text+document.slice(cursor,end);
}
/** A content plan is not send authority. Only one exact revision is retained;
 * callers must still perform canonical-note, credential and dispatch checks. */
export function clearSmartSendPreparation(data:SmartSendData){const index=historyIndexes.get(data);if(index){index.preparation=undefined;index.preparationGeneration=(index.preparationGeneration??0)+1;}}
export async function prepareSmartSend(data:SmartSendData,path:string,destination:string,document:string,scope?:Span,generation:readonly unknown[]=[]){
  const index=historyIndex(data),selection=scope&&[...scope] as Span,epoch=[...generation],cacheGeneration=index.preparationGeneration;
  try{
    const noteId=smartNote(data,path),projection=await sourceProjection(data,noteId,document);
    const identities=noteIdentities(data,noteId),heads=Object.entries(data.heads).filter(([,h])=>identities.has(h.noteId)&&h.destination===destination);
    const signature=JSON.stringify([path,data.notes[noteId],destination,selection,heads]),old=index.preparation;
    let work:Promise<Preparation>;
    if(old?.projection===projection&&old.signature===signature&&old.generation.length===epoch.length&&epoch.every((value,n)=>value===old.generation[n]))work=old.work;
    else{
      // Snapshot the small mutable receipt fields before asynchronous decoding.
      work=computeSmartSend(noteId,projection,heads.map(([id,head])=>[id,{...head,source:{...head.source},covered:head.covered.map(([from,to]):Span=>[from,to]),parents:[...head.parents]}]),selection);
      const entry={projection,signature,generation:epoch,work,characters:document.length+projection.text.length+signature.length};
      if(index.preparationGeneration===cacheGeneration)index.preparation=entry.characters<=2_000_000?entry:undefined;
      void work.then(result=>{
        if(index.preparation!==entry)return;
        entry.characters+=result.text.length+result.capture.source.data.length+16*(result.ranges.length+result.capture.covered.length);
        if(entry.characters>2_000_000)index.preparation=undefined;
      },()=>{if(index.preparation===entry)index.preparation=undefined;});
    }
    const plan=await work;
    // Every consumer owns its capture; queued requests cannot mutate the cache.
    return {text:plan.text,capture:{...plan.capture,source:{...plan.capture.source},covered:plan.capture.covered.map(([from,to]):Span=>[from,to]),parents:[...plan.capture.parents]},ranges:plan.ranges.map(([from,to]):Span=>[from,to])};
  }catch(error){index.preparation=undefined;throw error;}
}
async function computeSmartSend(noteId:string,projection:Projection,heads:Array<[string,SentText]>,scope?:Span){
  const current=projection.text;
  let covered:Span[]=[];for(const [,head] of heads)covered.push(...mappedCoverage(await unpackText(head.source),current,head.covered));covered=union(covered);
  const requested:Span[]=scope?projection.segments.flatMap(segment=>{const from=Math.max(scope[0],segment.rawFrom),to=Math.min(scope[1],segment.rawTo);return to>from?[[segment.from+from-segment.rawFrom,segment.from+to-segment.rawFrom] as Span]:[];}):[[0,current.length]];
  const added=subtractSpans(requested,covered),view=markdownText(current);
  const text=view.render(view.map(added));
  const capture:SmartCapture={noteId,source:await packText(current),covered:union([...covered,...added]),parents:heads.map(([id])=>id)};
  // Retain exact source coordinates before the generated-response projection
  // is discarded. Steering consumes only this newly sent source.
  const ranges:Span[]=projection.segments.flatMap(segment=>added.flatMap(([from,to])=>{
    const left=Math.max(from,segment.from),right=Math.min(to,segment.from+segment.rawTo-segment.rawFrom);
    return right>left&&view.map([[left,right]]).some(range=>view.text.slice(...range).trim())?[[segment.rawFrom+left-segment.from,segment.rawFrom+right-segment.from] as Span]:[];
  }));
  return {text,capture,ranges};
}
export function confirmSmartSend(data:SmartSendData,id:string,destination:string,capture:SmartCapture){
  if(data.heads[id]||data.retired.includes(id))return;
  data.heads[id]={...capture,destination};data.retired=[...new Set([...data.retired,...capture.parents])].sort();for(const parent of data.retired)delete data.heads[parent];
}

/** Exact note bytes and source membership are required even after a reload.
 * Receipts reference the provenance records they proved; losing one restores
 * the blocking recovery gate. No transcript or credential is stored here. */
export function smartRecovery(data:SmartSendData,path:string,document:string,source:string){
  const noteId=smartNote(data,path),revision=data.notes[noteId].revision,documentHash=contentHash(document),sourceHash=contentHash(source);
  return {key:contentHash(JSON.stringify([noteId,revision,documentHash,sourceHash])),noteId,revision,documentHash,sourceHash};
}
function recoveryProof(data:SmartSendData,refs:string[]){
  return contentHash(JSON.stringify(refs.map(id=>[id,data.responses[id]])));
}
export function hasSmartRecovery(data:SmartSendData,key:string){
  const r=data.recoveries?.[key];if(!r)return false;
  const note=data.notes[r.noteId];
  return !!note&&!note.deleted&&note.revision===r.revision&&r.responses.every(id=>data.responses[id]?.noteId===r.noteId&&data.bodies[data.responses[id].body])&&r.proof===recoveryProof(data,r.responses);
}
export function rememberSmartRecovery(data:SmartSendData,identity:ReturnType<typeof smartRecovery>,responses:string[]){
  if(!responses.length||responses.length>256)return;
  const {key,...receipt}=identity;
  (data.recoveries??={})[key]={...receipt,checkedAt:Date.now(),responses,proof:recoveryProof(data,responses)};trimRecoveries(data);
}
function trimRecoveries(data:SmartSendData){
  const entries=Object.entries(data.recoveries??{}).sort(([a,left],[b,right])=>right.checkedAt-left.checkedAt||a.localeCompare(b));
  for(const [key] of entries.slice(128))delete data.recoveries![key];
}
