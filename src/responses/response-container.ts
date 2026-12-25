import {markdownCodeRanges} from './reply-html';

export const containerStart=(id:string)=>`:::send-to-t3-response data-t3-response="${id}"`;
export const containerEnd=':::/send-to-t3-response';
export const containerBody=(id:string,body:string)=>`${containerStart(id)}\n\n${body}\n\n${containerEnd}`;
/** True when only a full parse can show that a body leaves its own container
 * intact. The end line follows a blank line without indentation, so inline or
 * indented code, quotes and lists cannot contain it. Only a boundary in the
 * body or an unquoted fence that stays open can. A fence without indentation is
 * outside every list, so its own closing line ends it. A masked `<` is a space.
 * A regular expression also starts a line at U+2028 and U+2029; Markdown does not. */
export function containerNeedsParse(body:string):boolean {
  if(/<!-- t3-(?:inline|response):|data-t3-response=|:::\/send-to-t3-response|[\u2028\u2029]/.test(body))return true;
  let open='';
  for(const [,indent,fence,rest] of body.matchAll(/^([ <]*)(`{3,}|~{3,})([^\r\n]*)/gm)){
    if(indent.length>3)continue;
    if(open){if(fence[0]===open[0]&&fence.length>=open.length&&/^[ \t<]*$/.test(rest))open='';}
    else if(fence[0]!=='`'||!rest.includes('`')){if(indent)return true;open=fence;}
  }
  return !!open;
}
export interface ResponseBoundary {id:string;kind:'start'|'end';format:'inline'|'response'|'container';from:number;to:number;text:string}
export interface ResponseFrame {from:number;to:number;bodyFrom:number;bodyTo:number;body:string;format:ResponseBoundary['format']}

const htmlCodeTags=/<(?:(?:pre|code)\b[^<>]*|\/(?:pre|code)\s*)>/gi;
/** Extents of HTML code, from its tags in document order. Its text can hold
 * literal directives. A tag in Markdown code or after a backslash can be one that
 * a reply only names, so it reaches no further than its line. Generated rows have
 * each code element on one line, whatever backticks and backslashes they hold. */
export function htmlCodeRanges(tags:ReadonlyArray<{from:number;to:number;text:string}>,oneLine:(from:number,to:number)=>boolean,literal:(from:number)=>boolean):Array<[number,number]>{
  const ranges:Array<[number,number]>=[],closing=new Int32Array(tags.length);let pre=-1,code=-1;
  for(let index=tags.length;index--;){
    const {text}=tags[index],close=text[1]==='/',isPre=/p/i.test(text[close?2:1]);
    closing[index]=close?-1:isPre?pre:code;if(close){if(isPre)pre=index;else code=index;}
  }
  for(let index=0;index<tags.length;index++){
    const end=closing[index];if(end<0)continue;
    const {from}=tags[index],{to}=tags[end];
    if(!oneLine(from,to)&&literal(from))continue;
    ranges.push([from,to]);index=end;
  }
  return ranges;
}
export function escapedAt(document:string,position:number):boolean{let count=0;while(position>count&&document[position-count-1]==='\\')count++;return count%2===1;}

/** Parse a complete Markdown container, excluding literal code. Its directive
 * lines leave the body's native Markdown grammar unchanged. Legacy comments
 * remain readable. Ordinary directives cannot close a response container. */
export function responseBoundaries(document:string):ResponseBoundary[]{
  if(!document.includes('<!-- t3-')&&!document.includes('data-t3-response='))return [];
  const expression=/<!-- t3-(inline|response):(start|end):([a-z0-9-]+) -->|:::[A-Za-z][\w-]* data-t3-response="[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"|:::\/send-to-t3-response/g;
  const candidates=[...document.matchAll(expression)];if(!candidates.length)return [];
  const code=markdownCodeRanges(document),boundaries:ResponseBoundary[]=[],sections:Array<ResponseBoundary|undefined>=[];
  // Native tool groups store escaped commands/output in HTML code elements.
  // Their literal directive text must not close the enclosing live response.
  const inCode=(at:number)=>code.some(([start,end])=>at>=start&&at<end);
  for(const range of htmlCodeRanges([...document.matchAll(htmlCodeTags)].map(({index,0:text})=>({from:index,to:index+text.length,text})),(from,to)=>!document.slice(from,to).includes('\n'),from=>escapedAt(document,from)||inCode(from)))code.push(range);
  for(const match of candidates){
    const from=match.index,to=from+match[0].length;
    if(inCode(from)||escapedAt(document,from))continue;
    if(match[1]){boundaries.push({id:match[3],kind:match[2] as 'start'|'end',format:match[1] as 'inline'|'response',from,to,text:match[0]});continue;}
    if(match[0]===containerEnd){
      const opening=sections.pop();if(opening)boundaries.push({...opening,kind:'end',from,to,text:match[0]});
    }else{
      const id=/\bdata-t3-response="([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})"/.exec(match[0])?.[1];
      const opening=id?{id,kind:'start' as const,format:'container' as const,from,to,text:match[0]}:undefined;
      sections.push(opening);if(opening)boundaries.push(opening);
    }
  }
  return boundaries.sort((a,b)=>a.from-b.from);
}

export function responseIds(document:string):string[]{return [...new Set(responseBoundaries(document).filter(token=>token.kind==='start').map(token=>token.id))];}
export function insideResponse(document:string,offset:number):boolean{
  const open=new Set<string>();for(const boundary of responseBoundaries(document)){if(boundary.from>=offset)break;if(boundary.kind==='start')open.add(boundary.id);else open.delete(boundary.id);}return open.size>0;
}
export function containsResponseBoundary(document:string,id:string):boolean {
  return document.includes(`data-t3-response="${id}"`)||document.includes(`<!-- t3-inline:start:${id} -->`)||document.includes(`<!-- t3-inline:end:${id} -->`)||document.includes(`<!-- t3-response:start:${id} -->`)||document.includes(`<!-- t3-response:end:${id} -->`);
}
export function responseFrame(document:string,id:string,format?:ResponseBoundary['format']):ResponseFrame|undefined{
  if(!containsResponseBoundary(document,id))return;
  const boundaries=responseBoundaries(document),own=boundaries.filter(token=>token.id===id&&(!format||token.format===format));
  if(!own.length)return;
  if(own.length!==2||own[0].kind!=='start'||own[1].kind!=='end'||own[0].format!==own[1].format)throw Error('Missing, duplicate or reversed response boundaries.');
  const [start,end]=own;
  if(start.format==='container'&&(start.text!==containerStart(id)||end.text!==containerEnd))throw Error('Malformed response container boundaries.');
  if(boundaries.some(token=>token.from>start.from&&token.from<end.from))throw Error('Nested response boundaries.');
  const padding=start.format==='container'?'\n\n':'\n';
  // Structural identity survives text typed beside an inner edge. Projection
  // still requires the exact empty anchor; explicit checked repair can retain
  // every such byte outside it instead of losing the user's text.
  const bodyFrom=start.to+(document.slice(start.to,start.to+padding.length)===padding?padding.length:0),bodyTo=end.from-(document.slice(end.from-padding.length,end.from)===padding?padding.length:0);
  if(bodyTo<bodyFrom)throw Error('Malformed response container spacing.');
  return {from:start.from,to:end.to,bodyFrom,bodyTo,body:document.slice(bodyFrom,bodyTo),format:start.format};
}
