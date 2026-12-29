import {unified} from 'unified';
import remarkParse from 'remark-parse';
import {parse,preprocess} from 'micromark';
import {subtokenize} from 'micromark-util-subtokenize';
import type {Root,RootContent} from 'mdast';

const parser=unified().use(remarkParse);
// Bound retained source text as well as entry count. Callers receive copies
// because reply escaping adds its own protected ranges.
const codeCache=new Map<string,Array<[number,number]>>();
let cachedCharacters=0,cachedRanges=0;
let codeSourceParses=0,codeSkippedTextGroups=0;
const maxCachedCharacters=8_000_000;
const maxCachedEntries=128,maxCachedRanges=65_536;
export function markdownCodeCacheStatus(){return {entries:codeCache.size,characters:cachedCharacters,ranges:cachedRanges,maxCharacters:maxCachedCharacters,maxEntries:maxCachedEntries,maxRanges:maxCachedRanges,sourceParses:codeSourceParses,skippedTextGroups:codeSkippedTextGroups};}

export const inRanges=(ranges:ReadonlyArray<readonly [number,number]>,offset:number)=>ranges.some(([from,to])=>offset>=from&&offset<to);

/** Source ranges remain stable even when HTML would swallow Markdown code. */
export function markdownCodeRanges(markdown:string):Array<[number,number]> {
  const cached=codeCache.get(markdown);
  if(cached){codeCache.delete(markdown);codeCache.set(markdown,cached);return cached.map(([from,to])=>[from,to]);}
  codeSourceParses++;
  const ranges:Array<[number,number]>=[];
  // Keep the same CommonMark flow grammar and offset-preserving HTML mask.
  // A complete linked text group without a literal backtick cannot contain
  // inline code. Its other inline nodes are unnecessary for this code-only
  // query, so do not allocate them. Groups with backticks use the full inline
  // grammar, including links, escapes and spans across soft/container lines.
  // eslint-disable-next-line no-unsanitized/method -- micromark's document() is a Markdown tokenizer, not the DOM Document API.
  const events=parse().document().write(preprocess()(markdown.replace(/</g,' '),undefined,true));
  for(;;){
    const checked=new Set<object>();
    for(const [kind,token,context] of events){
      if(kind!=='enter'||token.contentType!=='text'||checked.has(token))continue;
      let first=token;while(first.previous)first=first.previous;
      const group:Array<typeof token>=[];let current:typeof token|undefined=first,backticks=false;
      while(current){checked.add(current);group.push(current);if(context.sliceSerialize(current).includes('`'))backticks=true;current=current.next;}
      if(!backticks){for(const part of group)part.contentType=undefined;codeSkippedTextGroups++;}
    }
    if(subtokenize(events))break;
  }
  for(const [kind,token] of events){
    if(kind==='enter'&&(token.type==='codeFenced'||token.type==='codeIndented'||token.type==='codeText')){
      const from=token.start.offset,to=token.end.offset;
      if(from!==undefined&&to!==undefined)ranges.push([from,to]);
    }
  }
  if(markdown.length<=maxCachedCharacters&&ranges.length<=maxCachedRanges){
    codeCache.set(markdown,ranges);cachedCharacters+=markdown.length;cachedRanges+=ranges.length;
    while(codeCache.size>maxCachedEntries||cachedCharacters>maxCachedCharacters||cachedRanges>maxCachedRanges){
      const oldest=codeCache.keys().next().value!;cachedCharacters-=oldest.length;cachedRanges-=codeCache.get(oldest)!.length;codeCache.delete(oldest);
    }
  }
  return ranges.map(([from,to])=>[from,to]);
}

export function escapedAt(document:string,position:number):boolean{let count=0;while(position>count&&document[position-count-1]==='\\')count++;return count%2===1;}

const escapeTarget=/<(?:\/?[a-z][a-z0-9-]*(?=[\s/>]|$)|!--|[!?])|:::(?:\/send-to-t3-response|[a-z][\w-]* data-t3-response=")/gi;
const uriAutolink=/<[a-z][a-z0-9+.-]{1,31}:[^\s<>]*>/i;
const emailAutolink=/<[^\s<>@]+@[^\s<>@]+>/;
const htmlTagWithBacktick=/<\/?[a-z][^<>]*`[^<>]*>/i;
const indentedLine=/^(?: {4}|\t)/m;
interface EscapedReplyEntry {escaped:string;cleanPrefix:boolean}
const escapeCache=new Map<string,EscapedReplyEntry>();
let escapeCachedCharacters=0;
const maxEscapeEntries=256,maxEscapeCharacters=8_000_000;
function needsRemarkParse(markdown:string):boolean {
  return markdown.includes('[')||uriAutolink.test(markdown)||emailAutolink.test(markdown)||markdown.includes('`')&&(htmlTagWithBacktick.test(markdown)||markdown.includes('<!--'));
}
/** True when a fence may stay open past the end of `text` or sit inside a
 * nested/indented/inline construct that cannot be split at `\n\n`. */
function hasFenceOrOpen(text:string):boolean {
  if(!text.includes('```')&&!text.includes('~~~'))return false;
  let open='';
  for(const line of text.split('\n')){
    const stripped=line.endsWith('\r')?line.slice(0,-1):line;
    if(!stripped.includes('```')&&!stripped.includes('~~~'))continue;
    const match=/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(stripped);
    if(!match)return true;
    if(open){if(match[1][0]===open[0]&&match[1].length>=open.length&&/^[ \t]*$/.test(match[2]))open='';}
    else if(match[1][0]!=='`'||!match[2].includes('`'))open=match[1];
    else return true;
  }
  return !!open;
}
function cacheEscapedReply(markdown:string,escaped:string,cleanPrefix:boolean){
  const size=markdown.length+(escaped===markdown?0:escaped.length);
  if(size>maxEscapeCharacters)return;
  escapeCache.set(markdown,{escaped,cleanPrefix});escapeCachedCharacters+=size;
  while(escapeCache.size>maxEscapeEntries||escapeCachedCharacters>maxEscapeCharacters){
    const [oldestKey,oldestEntry]=escapeCache.entries().next().value!;
    escapeCache.delete(oldestKey);
    escapeCachedCharacters-=oldestKey.length+(oldestEntry.escaped===oldestKey?0:oldestEntry.escaped.length);
  }
}

/** Treat response HTML as literal Markdown, without changing code or link targets.
 * The lines that mark a live response are literal too, so that a reply which names
 * them cannot end its own container. Edit source offsets rather than serializing
 * the tree: quote/paragraph layout belongs to the inline renderer. Partial tags are
 * escaped during streaming too. */
export function escapeReplyHtml(markdown:string):string {
  if(!markdown.includes('<')&&!markdown.includes(':::'))return markdown;
  const cached=escapeCache.get(markdown);
  if(cached!==undefined){escapeCache.delete(markdown);escapeCache.set(markdown,cached);return cached.escaped;}
  const needsRemark=needsRemarkParse(markdown);
  if(!needsRemark&&escapeCache.size){
    // Streaming prose grows paragraph by paragraph after `\n\n`. Reuse an
    // already escaped clean prefix when no fence, link definition, autolink,
    // or indented code block can couple the prefix and the new tail.
    const entries=[...escapeCache.entries()];
    for(let index=entries.length-1,checked=0;index>=0&&checked<8;index--,checked++){
      const [prev,entry]=entries[index];
      if(!entry.cleanPrefix||markdown.length<=prev.length+2)continue;
      if(markdown.charCodeAt(0)!==prev.charCodeAt(0)||markdown.charCodeAt(prev.length-1)!==prev.charCodeAt(prev.length-1))continue;
      let sep=prev.length;
      while(sep<markdown.length&&(markdown.charCodeAt(sep)===32||markdown.charCodeAt(sep)===9))sep++;
      if(sep+1>=markdown.length||markdown.charCodeAt(sep)!==10||markdown.charCodeAt(sep+1)!==10)continue;
      if(!markdown.startsWith(prev))continue;
      const tail=markdown.slice(sep+2);
      if(indentedLine.test(tail))continue;
      const escapedTail=escapeReplyHtml(tail);
      const result=entry.escaped+markdown.slice(prev.length,sep)+'\n\n'+escapedTail;
      cacheEscapedReply(markdown,result,!hasFenceOrOpen(tail));
      return result;
    }
  }
  const candidates:number[]=[];
  escapeTarget.lastIndex=0;
  let match:RegExpExecArray|null;
  while((match=escapeTarget.exec(markdown))){
    if(!escapedAt(markdown,match.index))candidates.push(match.index);
  }
  if(!candidates.length){cacheEscapedReply(markdown,markdown,!needsRemark&&!hasFenceOrOpen(markdown));return markdown;}
  const protectedRanges=markdownCodeRanges(markdown);
  if(needsRemark){
    function walk(node:Root|RootContent){
      const start=node.position?.start.offset,end=node.position?.end.offset;
      if(start!==undefined&&end!==undefined){
        if(node.type==='code'||node.type==='inlineCode'||node.type==='definition'){
          protectedRanges.push([start,end]);return;
        }
        if(node.type==='link'||node.type==='image'){
          if(markdown[start]==='<')protectedRanges.push([start,end]);
          else {
            // Link labels can contain prose HTML; only protect the destination.
            const children='children' in node?node.children:[];
            const labelEnd=children.at(-1)?.position?.end.offset;
            if(labelEnd!==undefined)protectedRanges.push([labelEnd,end]);
            else if(node.type==='image')protectedRanges.push([start,end]);
          }
        }
      }
      if('children' in node)for(const child of node.children)walk(child);
    }
    walk(parser.parse(markdown));
  }
  let offsets:number[];
  if(!protectedRanges.length){
    offsets=candidates;
  }else{
    protectedRanges.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    const merged:Array<[number,number]>=[];
    for(const [from,to] of protectedRanges){
      const last=merged.at(-1);
      if(last&&from<=last[1]){if(to>last[1])last[1]=to;}
      else merged.push([from,to]);
    }
    offsets=[];
    let rangeIndex=0;
    for(const offset of candidates){
      while(rangeIndex<merged.length&&merged[rangeIndex][1]<=offset)rangeIndex++;
      if(rangeIndex>=merged.length||offset<merged[rangeIndex][0])offsets.push(offset);
    }
  }
  let result=markdown;
  if(offsets.length){
    const parts:string[]=[];let cursor=0;
    for(const offset of offsets){parts.push(markdown.slice(cursor,offset),'\\');cursor=offset;}
    parts.push(markdown.slice(cursor));
    result=parts.join('');
  }
  cacheEscapedReply(markdown,result,!needsRemark&&!hasFenceOrOpen(markdown));
  return result;
}
