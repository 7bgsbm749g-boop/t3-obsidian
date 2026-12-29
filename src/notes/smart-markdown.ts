import {parse,preprocess} from 'micromark';
import {subtokenize} from 'micromark-util-subtokenize';
import {gfmStrikethrough} from 'micromark-extension-gfm-strikethrough';
import type {Span} from './smart-send';

const views=new Map<string,ReturnType<typeof parseMarkdownText>>();
let cachedCharacters=0;
export function markdownText(source:string){
  const cached=views.get(source);if(cached)return cached;
  const view=parseMarkdownText(source);
  if(source.length<=2_000_000){
    views.set(source,view);cachedCharacters+=source.length;
    while(views.size>8||cachedCharacters>2_000_000){const oldest=views.keys().next().value!;views.delete(oldest);cachedCharacters-=oldest.length;}
  }
  return view;
}
function isSortedDisjoint(items:readonly Span[]):boolean{
  for(let i=0;i<items.length;i++){
    const [from,to]=items[i];
    if(to<=from||i>0&&from<items[i-1][1])return false;
  }
  return true;
}
export function mergeSpans(items:Span[]):Span[]{
  const out:Span[]=[];
  for(const [from,to] of items.filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0])){const last=out.at(-1);if(last&&from<=last[1])last[1]=Math.max(to,last[1]);else out.push([from,to]);}
  return out;
}
export function subtractSpans(wanted:Span[],covered:Span[]):Span[]{
  if(!wanted.length)return [];
  if(!covered.length){
    const out:Span[]=[];
    for(const [from,to] of wanted)if(to>from)out.push([from,to]);
    return out;
  }
  const cov=isSortedDisjoint(covered)?covered:mergeSpans(covered);
  if(!cov.length){
    const out:Span[]=[];
    for(const [from,to] of wanted)if(to>from)out.push([from,to]);
    return out;
  }
  let sortedWanted=true;
  for(let i=1;i<wanted.length;i++)if(wanted[i][0]<wanted[i-1][0]){sortedWanted=false;break;}
  const firstCovering=(from:number)=>{
    let low=0,high=cov.length;
    while(low<high){const mid=(low+high)>>>1;if(cov[mid][1]<=from)low=mid+1;else high=mid;}
    return low;
  };
  const out:Span[]=[];
  let base=sortedWanted?firstCovering(wanted[0][0]):0;
  for(let w=0;w<wanted.length;w++){
    const [from,to]=wanted[w];
    if(to<=from)continue;
    if(sortedWanted){while(base<cov.length&&cov[base][1]<=from)base++;}
    else base=firstCovering(from);
    let cursor=from;
    for(let j=base;j<cov.length;j++){
      const [left,right]=cov[j];
      if(left>=to)break;
      if(left>cursor)out.push([cursor,left]);
      if(right>cursor)cursor=right;
      if(cursor>=to)break;
    }
    if(cursor<to)out.push([cursor,to]);
  }
  return out;
}
function trimBounds(text:string,from:number,to:number):[number,number]{
  let start=from,end=to;
  while(start<end&&/\s/.test(text[start]))start++;
  while(end>start&&/\s/.test(text[end-1]))end--;
  return [start,end];
}
/** Comparison omits parsed decoration, never literal code, escapes or URLs.
 * Offsets and wrapper pairs keep selections and outgoing Markdown intact. */
function parseMarkdownText(source:string){
  const marks:Array<{content:Span;syntax:Span[];container?:Span}>=[];
  if(!/[*_~>]/.test(source)&&!/\[[ xX]\][ \t]/.test(source)){
    const len=source.length;
    const map=(spans:Span[])=>{
      const out:Span[]=[];
      for(const [from,to] of spans){const left=from>0?from:0,right=to<len?to:len;if(right>left)out.push([left,right]);}
      return isSortedDisjoint(out)?out:mergeSpans(out);
    };
    return {text:source,map,marks,
      render:(spans:Span[])=>{
        const base=mergeSpans(spans);
        if(!base.length)return '';
        const partsOut:string[]=[];
        for(const [from,to] of base){
          const left=from>0?from:0,right=to<len?to:len;
          if(right<=left)continue;
          const value=source.slice(left,right);
          if(value.trim())partsOut.push(value);
        }
        return partsOut.join('\n');
      },
    };
  }
  const tasks:Span[]=[],headers:Span[]=[],quotes:Span[]=[];
  // eslint-disable-next-line no-unsanitized/method -- micromark's document() is a Markdown tokenizer, not the DOM Document API.
  const events=parse({extensions:[gfmStrikethrough({singleTilde:false})]}).document().write(preprocess()(source,undefined,true));
  while(!subtokenize(events)){/* Continue until all nested tokenizer events have been expanded. */}
  for(const [kind,token] of events){
    const name=token.type,from=token.start.offset,to=token.end.offset;
    if(name==='blockQuote'&&kind==='exit'){quotes.pop();continue;}
    if(kind!=='enter')continue;
    if(name==='listItemPrefix'&&/^\[[ xX]\](?=[ \t])/.test(source.slice(to)))tasks.push([to,to+3]);
    if(['emphasis','strong','strikethrough'].includes(name)){
      const width=name==='emphasis'?1:2;
      marks.push({content:[from,to],syntax:[[from,from+width],[to-width,to]]});
    }
    if(name==='blockQuotePrefix'&&!headers.some(([a,b])=>a<=from&&b>=to)){
      marks.push({content:[from,source.indexOf('\n',to)<0?source.length:source.indexOf('\n',to)],container:quotes.at(-1),syntax:[[from,to]]});
    }
    if(name==='blockQuote'){
      quotes.push([from,to]);
      const header=/^(?:>\s*)+\[![\w-]+\][+-]?(?:[ \t]+|(?=\n|$))/.exec(source.slice(from,to));
      if(header){const syntax:Span=[from,from+header[0].length+(source[from+header[0].length]==='\n'?1:0)];headers.push(syntax);marks.push({content:[from,to],syntax:[syntax]});}
    }
  }
  const ignored=mergeSpans(marks.flatMap(mark=>mark.syntax)),segments:Array<{raw:Span;plain:Span}>=[];
  let text='';
  for(const raw of subtractSpans([[0,source.length]],ignored)){const from=text.length;text+=source.slice(...raw);segments.push({raw,plain:[from,text.length]});}
  const map=(spans:Span[],reverse=false)=>{
    const out:Span[]=[];
    for(const [from,to] of spans){
      let low=0,high=segments.length;
      while(low<high){const middle=(low+high)>>>1;if((reverse?segments[middle].plain:segments[middle].raw)[1]<=from)low=middle+1;else high=middle;}
      for(let i=low;i<segments.length;i++){
        const segment=segments[i],[a,b]=reverse?segment.plain:segment.raw,[target]=reverse?segment.raw:segment.plain;
        if(a>=to)break;const left=Math.max(from,a),right=Math.min(to,b);if(right>left)out.push([target+left-a,target+right-a]);
      }
    }
    return mergeSpans(out);
  };
  let sortedMarks=marks;
  for(let i=1;i<marks.length;i++)if(marks[i].content[0]<marks[i-1].content[0]){sortedMarks=[...marks].sort((a,b)=>a.content[0]-b.content[0]);break;}
  const taskText=map(tasks);
  return {text,map,marks,
    render:(spans:Span[])=>{
      const base=mergeSpans(spans);
      if(!base.length)return '';
      let renderSpans=base;
      if(taskText.length){
        const matchedTasks:Span[]=[];
        let ti=0,si=0;
        while(ti<taskText.length&&si<base.length){
          const [a,b]=taskText[ti],[from,to]=base[si];
          if(b<=from){ti++;continue;}
          if(to<=a){si++;continue;}
          matchedTasks.push(taskText[ti++]);
        }
        if(matchedTasks.length)renderSpans=mergeSpans([...base,...matchedTasks]);
      }
      const partsOut:string[]=[];
      let segCursor=0,markCursor=0;
      const active:typeof sortedMarks=[];
      for(const [spanFrom,spanTo] of renderSpans){
        const [trimFrom,trimTo]=trimBounds(text,spanFrom,spanTo);
        if(trimFrom>=trimTo)continue;
        while(segCursor<segments.length&&segments[segCursor].plain[1]<=trimFrom)segCursor++;
        let rawFrom=-1,rawTo=-1;
        for(let i=segCursor;i<segments.length;i++){
          const segment=segments[i],[a,b]=segment.plain;
          if(a>=trimTo)break;
          const left=trimFrom>a?trimFrom:a,right=trimTo<b?trimTo:b;
          if(right>left){
            const mappedFrom=segment.raw[0]+left-a,mappedTo=segment.raw[0]+right-a;
            if(rawFrom<0)rawFrom=mappedFrom;
            rawTo=mappedTo;
          }
        }
        if(rawFrom<0)continue;
        let keep=0;
        for(let i=0;i<active.length;i++)if(active[i].content[1]>rawFrom)active[keep++]=active[i];
        active.length=keep;
        while(markCursor<sortedMarks.length&&sortedMarks[markCursor].content[0]<rawTo){
          const mark=sortedMarks[markCursor++];
          if(mark.content[1]>rawFrom)active.push(mark);
        }
        const leading=trimFrom>spanFrom?text.slice(spanFrom,trimFrom):'';
        const trailing=trimTo<spanTo?text.slice(trimTo,spanTo):'';
        let body:string;
        if(!active.length){
          body=source.slice(rawFrom,rawTo);
        }else{
          let minFrom=rawFrom,maxTo=rawTo,contiguous=true;
          const outside:Span[]=[];
          for(let i=0;i<active.length;i++){
            const syntax=active[i].syntax;
            for(let j=0;j<syntax.length;j++){
              const s=syntax[j],[a,b]=s;
              if(a>=rawFrom&&b<=rawTo)continue;
              outside.push(s);
              if(contiguous&&b>=rawFrom&&a<=rawTo){
                if(a<minFrom)minFrom=a;
                if(b>maxTo)maxTo=b;
              }else contiguous=false;
            }
          }
          if(!outside.length)body=source.slice(rawFrom,rawTo);
          else if(contiguous)body=source.slice(minFrom,maxTo);
          else body=mergeSpans([[rawFrom,rawTo],...outside]).map(range=>source.slice(...range)).join('');
        }
        const rendered=leading+body+trailing;
        if(rendered.trim())partsOut.push(rendered);
      }
      return partsOut.join('\n');
    },
  };
}
