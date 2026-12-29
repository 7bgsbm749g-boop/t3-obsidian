import {isRecord,entries} from '../shared/values';
import {forEachBounded} from '../shared/bounded-work';
import {Buffer} from 'buffer/';
import {contentHash} from '../responses/completion';
import {containerStart,responseBoundaries,type ResponseBoundary} from '../responses/response-container';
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
let decodedChars=0;
function cache(hash:string,text:string){
  const existing=decoded.get(hash);
  if(existing!==undefined){decoded.delete(hash);decodedChars-=existing.length;}
  if(text.length>2_000_000)return text;
  while(decoded.size&&(decoded.size>=512||decodedChars+text.length>2_000_000)){
    const id=decoded.keys().next().value!;
    decodedChars-=decoded.get(id)!.length;
    decoded.delete(id);
  }
  decoded.set(hash,text);decodedChars+=text.length;return text;
}
function cachedText(hash:string):string|undefined{
  const cached=decoded.get(hash);
  if(cached!==undefined){decoded.delete(hash);decoded.set(hash,cached);}
  return cached;
}
async function prefetchPacked(items:readonly PackedText[]):Promise<void>{
  const uncached:PackedText[]=[],seen=new Set<string>();
  for(const item of items){
    if(decoded.has(item.hash)||seen.has(item.hash))continue;
    seen.add(item.hash);
    uncached.push(item);
  }
  if(uncached.length<=1)return;
  let prefetchedChars=0;
  await forEachBounded(uncached,8,async item=>{
    if(prefetchedChars>=1_800_000)return;
    const text=await unpackText(item);
    prefetchedChars+=text.length;
  });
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
  const cached=cachedText(packed.hash);if(cached!==undefined)return cached;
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
type TextLine={text:string;from:number;to:number};
function lines(text:string):TextLine[]{let offset=0;return text.split('\n').map(value=>{const item={text:value,from:offset,to:offset+value.length};offset+=value.length+1;return item;});}
/** Hunt–Szymanski line matching, with bounded work for pathological repeated
 * lines. Blank separators carry no delivery information. */
function matchingLines(a:readonly TextLine[],b:readonly TextLine[]):Array<[number,number]>{
  const positions=new Map<string,number[]>();
  for(let index=0;index<a.length;index++){const text=a[index].text;if(text.trim()){let p=positions.get(text);if(!p){p=[];positions.set(text,p);}p.push(index);}}
  const tails:number[]=[],nodes:Array<{a:number;b:number;prev?:number}>=[],ends:number[]=[];let work=0;
  for(let j=0;j<b.length;j++){
    const p=positions.get(b[j].text);
    if(!p)continue;
    for(let k=p.length-1;k>=0;k--){
      const i=p[k];
      if(++work>2_000_000){const result:Array<[number,number]>=[];let previous=-1;for(let bi=0;bi<b.length;bi++){const found=positions.get(b[bi].text)?.find(n=>n>previous);if(found!==undefined){result.push([found,bi]);previous=found;}}return result;}
      let l=0,r=tails.length;while(l<r){const m=(l+r)>>>1;if(tails[m]<i)l=m+1;else r=m;}
      if(tails[l]===i)continue;const node=nodes.push({a:i,b:j,prev:l?ends[l-1]:undefined})-1;tails[l]=i;ends[l]=node;
    }
  }
  const out:Array<[number,number]>=[];let at=ends.at(-1);while(at!==undefined){const node=nodes[at];out.push([node.a,node.b]);at=node.prev;}return out.reverse();
}
function isSortedDisjoint(items:readonly Span[]):boolean{
  for(let i=0;i<items.length;i++){
    const [from,to]=items[i];
    if(to<=from||i>0&&from<items[i-1][1])return false;
  }
  return true;
}
export function textCoverage(before:string,after:string,covered:Span[]):Span[]{
  if(before===after)return covered;
  if(!covered.length)return [];
  const a=lines(before),b=lines(after),out:Span[]=[],unchanged:Array<[number,number,number]>=[];
  const matched=matchingLines(a,b);
  let l=0,r=0;
  for(let m=0;m<=matched.length;m++){
    const i=m<matched.length?matched[m][0]:a.length,j=m<matched.length?matched[m][1]:b.length;
    const endA=a[i]?.from??before.length,endB=b[j]?.from??after.length;
    let prefix=0;while(l+prefix<endA&&r+prefix<endB&&before[l+prefix]===after[r+prefix])prefix++;
    if(prefix)unchanged.push([l,l+prefix,r]);
    let suffix=0;while(endA-suffix>l+prefix&&endB-suffix>r+prefix&&before[endA-suffix-1]===after[endB-suffix-1])suffix++;
    if(suffix)unchanged.push([endA-suffix,endA,endB-suffix]);
    if(i<a.length&&j<b.length){unchanged.push([a[i].from,a[i].to,b[j].from]);l=a[i].to;r=b[j].to;}
  }
  if(!unchanged.length)return out;
  const spans=isSortedDisjoint(covered)?covered:union(covered);
  let u=0,c=0;
  while(u<unchanged.length&&c<spans.length){
    const [start,end,target]=unchanged[u],[from,to]=spans[c];
    if(to<=start){c++;continue;}
    if(end<=from){u++;continue;}
    const left=start>from?start:from,right=end<to?end:to;
    if(right>left)out.push([target+left-start,target+right-start]);
    if(end<to)u++;
    else if(to<end)c++;
    else{u++;c++;}
  }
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
function responseFrameRanges(document:string):Span[]{
  const boundaries=responseBoundaries(document);
  if(!boundaries.length)return [];
  const byId=new Map<string,Array<{token:ResponseBoundary;index:number}>>(),seenStarts=new Set<string>(),startOrder:string[]=[];
  for(let index=0;index<boundaries.length;index++){
    const token=boundaries[index];
    let own=byId.get(token.id);
    if(!own){own=[];byId.set(token.id,own);}
    own.push({token,index});
    if(token.kind==='start'&&!seenStarts.has(token.id)){seenStarts.add(token.id);startOrder.push(token.id);}
  }
  const ranges:Span[]=[];
  for(const id of startOrder){
    const own=byId.get(id)!;
    if(own.length!==2||own[0].token.kind!=='start'||own[1].token.kind!=='end'||own[0].token.format!==own[1].token.format)throw Error('Missing, duplicate or reversed response boundaries.');
    const start=own[0].token,end=own[1].token;
    if(start.format==='container'&&start.text!==containerStart(id))throw Error('Malformed response container boundaries.');
    if(own[1].index!==own[0].index+1)throw Error('Nested response boundaries.');
    const padding=start.format==='container'?'\n\n':'\n';
    const bodyFrom=start.to+(document.slice(start.to,start.to+padding.length)===padding?padding.length:0),bodyTo=end.from-(document.slice(end.from-padding.length,end.from)===padding?padding.length:0);
    if(bodyTo<bodyFrom)throw Error('Malformed response container spacing.');
    ranges.push([start.from,end.to]);
  }
  return ranges;
}
async function computeSourceProjection(data:SmartSendData,document:string,records:ResponseText[],edits:NoteEditText[]){
  const removed:Span[]=[],known:Span[]=[];
  removed.push(...noteIdentityRanges(document).map(({from,to})=>[from,to] as Span));
  let comparison:ReturnType<typeof markdownText>|undefined;
  if(edits.length)await prefetchPacked(edits.map(edit=>edit.source));
  for(const edit of edits){
    const source=cachedText(edit.source.hash)??await unpackText(edit.source);
    removed.push(...mappedCoverage(source,document,edit.added));
  }
  const receipts=[...runImportReceipts(document)],code=receipts.length?markdownCodeRanges(document):[];
  for(const {from,to} of receipts)if(!code.some(([start,end])=>from<end&&to>start))removed.push([from,to]);
  removed.push(...responseFrameRanges(document));
  const recordBodies=records.map(record=>data.bodies[record.body]??(()=>{throw Error('The saved agent response is missing.');})());
  if(recordBodies.length)await prefetchPacked(recordBodies);
  for(let i=0;i<records.length;i++){
    const record=records[i],packedBody=recordBodies[i];
    const body=cachedText(packedBody.hash)??await unpackText(packedBody);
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
    const merged=union(removed);
    if(comparison){
      const coverage=comparison.map(merged),retained=new Map<string,boolean>();
      for(const mark of comparison.marks){
        const scope=mark.container??mark.content,key=scope.join(':');
        if(!retained.has(key))retained.set(key,subtractSpans(comparison.map([scope]),coverage).some(([from,to])=>!!comparison.text.slice(from,to).trim()));
        if(!retained.get(key))removed.push(...mark.syntax);
      }
    }else{
      removeEmptyMarkSyntax(document,merged,removed);
    }
  }
  const ranges=union(removed),segments:Array<{rawFrom:number;rawTo:number;from:number}>=[];let text='',cursor=0;
  for(const [from,to] of [...ranges,[document.length,document.length] as Span]){if(from>cursor){segments.push({rawFrom:cursor,rawTo:from,from:text.length});text+=document.slice(cursor,from);}cursor=Math.max(cursor,to);}
  return {text,segments};
}
/** Remove empty emphasis/callout syntax without reparsing blank-line-isolated
 * generated blocks whose entire text is already removed. */
function removeEmptyMarkSyntax(document:string,merged:Span[],removed:Span[]){
  let hasExternalMarkChar=false,cursor=0;
  for(const [from,to] of merged){
    if(from>cursor&&(cursor>0&&document[cursor-1]!=='\n'||/[*_~>]/.test(document.slice(cursor,from)))){hasExternalMarkChar=true;break;}
    cursor=to;
  }
  if(!hasExternalMarkChar&&cursor<document.length&&(cursor>0&&document[cursor-1]!=='\n'||/[*_~>]/.test(document.slice(cursor))))hasExternalMarkChar=true;
  if(!hasExternalMarkChar)return;
  // Find blank-line-isolated removed ranges outside any open fenced code or raw HTML block.
  const isolated:Span[]=[];
  let openFence='',openHtml:RegExp|undefined,lineStart=0,rangeIndex=0;
  const stepContainers=(upTo:number)=>{
    while(lineStart<upTo){
      const nl=document.indexOf('\n',lineStart),lineEnd=nl<0?document.length:nl;
      if(lineEnd>upTo)break;
      const line=document.slice(lineStart,lineEnd);
      if(openHtml){if(openHtml.test(line))openHtml=undefined;}
      else if(openFence){
        const close=/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
        if(close&&close[1][0]===openFence[0]&&close[1].length>=openFence.length)openFence='';
      }else{
        const fence=/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
        if(fence&&(fence[1][0]!=='`'||!fence[2].includes('`')))openFence=fence[1];
        else if(/^ {0,3}<!--/.test(line)&&!/-->/.test(line))openHtml=/-->/;
        else if(/^ {0,3}<(pre|script|style|textarea)(?:[\s>]|$)/i.test(line)){
          const tag=/^ {0,3}<(pre|script|style|textarea)/i.exec(line)![1];
          const closer=new RegExp(`</${tag}>`,'i');
          if(!closer.test(line))openHtml=closer;
        }
      }
      lineStart=nl<0?document.length:nl+1;
    }
  };
  while(rangeIndex<merged.length){
    const [from,to]=merged[rangeIndex++];
    const leftNl=from>0&&document[from-1]==='\n'?(from>1&&document[from-2]==='\n'?2:1):0;
    const rightNl=to<document.length&&document[to]==='\n'?(to+1<document.length&&document[to+1]==='\n'?2:1):0;
    const startsClean=from===0||leftNl===2||leftNl===1&&(from===1||document[from]==='\n');
    const endsClean=to===document.length||rightNl===2||rightNl===1&&(to+1===document.length||to>from&&document[to-1]==='\n')||to-from>=2&&document[to-1]==='\n'&&document[to-2]==='\n';
    if(!startsClean||!endsClean||from>0&&to<document.length&&leftNl+rightNl<2)continue;
    stepContainers(from);
    if(openFence||openHtml)continue;
    stepContainers(to);
    if(!openFence&&!openHtml)isolated.push([from,to]);
  }
  if(!isolated.length){
    const view=markdownText(document),coverage=view.map(merged),retained=new Map<string,boolean>();
    for(const mark of view.marks){
      const scope=mark.container??mark.content,key=scope.join(':');
      if(!retained.has(key))retained.set(key,subtractSpans(view.map([scope]),coverage).some(([from,to])=>!!view.text.slice(from,to).trim()));
      if(!retained.get(key))removed.push(...mark.syntax);
    }
    return;
  }
  // Build compact document omitting isolated removed blocks, preserving blank-line boundaries.
  const chunks:Array<{rawFrom:number;rawTo:number;reducedFrom:number}>=[];
  const reducedParts:string[]=[],reducedRemoved:Span[]=[];
  let rawCursor=0,reducedLen=0,mi=0;
  for(let ii=0;ii<=isolated.length;ii++){
    const nextFrom=ii<isolated.length?isolated[ii][0]:document.length;
    if(nextFrom>rawCursor){
      const chunkFrom=reducedLen;
      chunks.push({rawFrom:rawCursor,rawTo:nextFrom,reducedFrom:chunkFrom});
      reducedParts.push(document.slice(rawCursor,nextFrom));
      reducedLen+=nextFrom-rawCursor;
      while(mi<merged.length&&merged[mi][1]<=rawCursor)mi++;
      for(let k=mi;k<merged.length&&merged[k][0]<nextFrom;k++){
        const l=merged[k][0]>rawCursor?merged[k][0]:rawCursor,r=merged[k][1]<nextFrom?merged[k][1]:nextFrom;
        if(r>l)reducedRemoved.push([chunkFrom+l-rawCursor,chunkFrom+r-rawCursor]);
      }
    }
    if(ii<isolated.length)rawCursor=isolated[ii][1];
  }
  const reduced=reducedParts.join('');
  if(!reduced.length||!/[*_~>]/.test(reduced)||!reducedRemoved.length&&!reduced.includes('>'))return;
  const mapBack=(offset:number,end=false):number=>{
    let low=0,high=chunks.length;
    while(low<high){
      const mid=(low+high)>>>1,chunkEnd=chunks[mid].reducedFrom+chunks[mid].rawTo-chunks[mid].rawFrom;
      if(end?chunkEnd<offset:chunkEnd<=offset)low=mid+1;else high=mid;
    }
    if(low<chunks.length)return chunks[low].rawFrom+offset-chunks[low].reducedFrom;
    return chunks[chunks.length-1].rawTo;
  };
  const view=markdownText(reduced),coverage=view.map(reducedRemoved),retained=new Map<string,boolean>();
  for(const mark of view.marks){
    const scope=mark.container??mark.content,key=scope.join(':');
    if(!retained.has(key))retained.set(key,subtractSpans(view.map([scope]),coverage).some(([from,to])=>!!view.text.slice(from,to).trim()));
    if(!retained.get(key))for(const [a,b] of mark.syntax)removed.push([mapBack(a),mapBack(b,true)]);
  }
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
  if(heads.length>1)await prefetchPacked(heads.map(([,head])=>head.source));
  let covered:Span[]=[];for(const [,head] of heads){const source=cachedText(head.source.hash)??await unpackText(head.source);covered.push(...mappedCoverage(source,current,head.covered));}covered=union(covered);
  const requested:Span[]=scope?projection.segments.flatMap(segment=>{const from=Math.max(scope[0],segment.rawFrom),to=Math.min(scope[1],segment.rawTo);return to>from?[[segment.from+from-segment.rawFrom,segment.from+to-segment.rawFrom] as Span]:[];}):[[0,current.length]];
  const added=subtractSpans(requested,covered),view=markdownText(current);
  const text=view.render(view.map(added));
  const capture:SmartCapture={noteId,source:await packText(current),covered:union([...covered,...added]),parents:heads.map(([id])=>id)};
  // Retain exact source coordinates before the generated-response projection
  // is discarded. Steering consumes only this newly sent source.
  const ranges:Span[]=[];
  let si=0,ai=0;
  while(si<projection.segments.length&&ai<added.length){
    const segment=projection.segments[si],segEnd=segment.from+segment.rawTo-segment.rawFrom,[from,to]=added[ai];
    if(to<=segment.from){ai++;continue;}
    if(segEnd<=from){si++;continue;}
    const left=from>segment.from?from:segment.from,right=to<segEnd?to:segEnd;
    if(right>left&&view.map([[left,right]]).some(range=>view.text.slice(...range).trim()))ranges.push([segment.rawFrom+left-segment.from,segment.rawFrom+right-segment.from]);
    if(to<segEnd)ai++;
    else if(segEnd<to)si++;
    else{si++;ai++;}
  }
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
