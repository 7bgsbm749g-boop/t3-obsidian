import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSmartSend,prepareSmartSend,confirmSmartSend,rememberResponse,mergeSmartSend,type Span} from '../src/notes/smart-send';
import {markdownText,mergeSpans,subtractSpans} from '../src/notes/smart-markdown';

const path='Formatting.md',destination='machine/project/thread',original='Check playlist order.\nCheck repeated tracks.\nCheck failed reads.';
const formats={
  strike:(text:string)=>text.split('\n').map(line=>`~~${line}~~`).join('\n'),
  bold:(text:string)=>text.split('\n').map(line=>`**${line}**`).join('\n'),
  italic:(text:string)=>text.split('\n').map(line=>`_${line}_`).join('\n'),
  quote:(text:string)=>text.split('\n').map(line=>'> '+line).join('\n'),
  callout:(text:string)=>'> [!note]+\n'+text.split('\n').map(line=>'> '+line).join('\n'),
  nested:(text:string)=>'> [!tip]-\n'+text.split('\n').map(line=>'> > ~~**'+line+'**~~').join('\n'),
};
async function sent(text:string){const data=loadSmartSend(undefined),plan=await prepareSmartSend(data,path,destination,text);confirmSmartSend(data,'first',destination,plan.capture);return data;}

for(const [name,format] of Object.entries(formats))test(`${name} changes preserve confirmed coverage in both directions`,async()=>{
  assert.equal((await prepareSmartSend(await sent(original),path,destination,format(original))).text,'');
  assert.equal((await prepareSmartSend(await sent(format(original)),path,destination,original)).text,'');
});
test('only additions are sent from a reformatted callout, retaining its current Markdown',async()=>{
  const data=await sent(original),current=formats.callout(formats.strike(original)+'\n**Also check timeouts.**');
  const next=await prepareSmartSend(data,path,destination,current);
  assert.equal(next.text.trim(),'> [!note]+\n> **Also check timeouts.**');
  confirmSmartSend(data,'second',destination,next.capture);
  assert.equal((await prepareSmartSend(mergeSmartSend(JSON.parse(JSON.stringify(data))),path,destination,current)).text,'');
  assert.match((await prepareSmartSend(data,path,'other-thread',current)).text,/Check playlist order/);
});
test('added words keep balanced emphasis without resending surrounding words',async()=>{
  const data=await sent('Build a timer.');
  assert.equal((await prepareSmartSend(data,path,destination,'Build a **blue timer**.')).text,'**blue** ');
});
test('a scoped send covers only selected content inside nested formatting',async()=>{
  const current=formats.callout('~~First request.~~\n**Second request.**'),from=current.indexOf('First'),data=loadSmartSend(undefined);
  const first=await prepareSmartSend(data,path,destination,current,[from,from+'First request.'.length]);
  assert.equal(first.text,'> [!note]+\n> ~~First request.~~');confirmSmartSend(data,'first',destination,first.capture);
  const next=await prepareSmartSend(data,path,destination,current);
  assert.equal(next.text.trim(),'> [!note]+\n> **Second request.**');
});
test('a second occurrence remains new after moving both occurrences into a callout',async()=>{
  const next=await prepareSmartSend(await sent('Same sentence.'),path,destination,formats.callout('Same sentence.\nSame sentence.'));
  assert.equal(next.text.trim(),'> [!note]+\n> Same sentence.');
});
for(const [name,format] of Object.entries(formats))test(`saved replies remain excluded after ${name} formatting, while user additions survive`,async()=>{
  const data=await sent('Before\n\nAfter');await rememberResponse(data,path,'reply',original,'Before\n\n','\n\nAfter',8);
  const current='Before\n\n'+format(original.replace('Check repeated tracks.','Check repeated tracks.\nMy added question.'))+'\n\nAfter';
  const next=await prepareSmartSend(data,path,destination,current);
  assert.match(next.text,/My added question/);assert.doesNotMatch(next.text,/Check playlist|Check repeated|Check failed|Before|After/);
  confirmSmartSend(data,'second',destination,next.capture);
  assert.equal((await prepareSmartSend(data,path,destination,current)).text,'');
});
for(const [before,after] of [
  ['`value * 2`','`value ** 2`'],
  ['```md\n> [!note]\n~~literal~~\n```','```md\n> [!warning]\n~~literal changed~~\n```'],
  ['    ~~literal~~','    ~~literal changed~~'],
  ['\\*literal\\*','\\*literal changed\\*'],
  ['[Link](https://example.com/one)','[Link](https://example.com/two)'],
  ['- [ ] Check it','- [x] Check it'],
  ['- [x] Check it','- [ ] Check it'],
  ['Use 12 tracks.','Use 15 tracks.'],
])test(`meaningful changes remain eligible: ${before.split('\n')[0]}`,async()=>{
  assert.ok((await prepareSmartSend(await sent(before),path,destination,after)).text.trim());
});
test('emphasis changes inside link labels preserve their URL and coverage',async()=>{
  const before='Read [the docs](https://example.com/docs)',after='Read [**the docs**](https://example.com/docs)';
  assert.equal((await prepareSmartSend(await sent(before),path,destination,after)).text,'');
});
test('new source retains its complete Markdown, including a custom callout title',async()=>{
  const text='> [!note] Custom title\n> **First request.**\n>\n> _Second request._';
  assert.equal((await prepareSmartSend(loadSmartSend(undefined),path,destination,text)).text,text);
});
test('a changed custom callout title remains new text',async()=>{
  const before='> [!note] Old title\n> Same body.',after='> [!warning]- New title\n> Same body.';
  const next=await prepareSmartSend(await sent(before),path,destination,after);
  assert.match(next.text,/New/);assert.doesNotMatch(next.text,/Same body/);
});

test('two-pointer subtractSpans matches naive interval subtraction across edge cases',()=>{
  const naive=(wanted:Span[],covered:Span[]):Span[]=>{
    const cov=mergeSpans(covered),out:Span[]=[];
    for(const [from,to] of wanted){
      let cursor=from;
      for(const [left,right] of cov){
        if(right<=cursor||left>=to)continue;
        if(left>cursor)out.push([cursor,left]);
        cursor=Math.max(cursor,right);
      }
      if(cursor<to)out.push([cursor,to]);
    }
    return out;
  };
  const cases:Array<[string,Span[],Span[]]>=[
    ['empty wanted',[],[[0,10]]],
    ['empty covered',[[0,10],[15,20]],[]],
    ['empty degenerate spans',[[0,0],[5,10],[10,10]],[[3,3],[7,7]]],
    ['exact cover',[[0,10]],[[0,10]]],
    ['adjacent covered spans',[[0,20]],[[0,5],[5,12],[12,20]]],
    ['partial adjacent cuts',[[0,20]],[[2,5],[5,8],[14,18]]],
    ['boundary touching non-overlapping',[[5,10],[15,20]],[[0,5],[10,15],[20,25]]],
    ['overlapping covered spans',[[0,30]],[[5,15],[10,20],[18,22]]],
    ['unsorted covered spans',[[0,30]],[[20,25],[3,8],[10,15]]],
    ['overlapping wanted spans',[[0,12],[6,18],[15,25]],[[4,9],[14,20]]],
    ['unsorted wanted spans',[[20,30],[0,10],[10,20]],[[5,12],[18,24]]],
    ['large disjoint lists',Array.from({length:600},(_,i):Span=>[i*20,i*20+15]),Array.from({length:600},(_,i):Span=>[i*20+3,i*20+11])],
  ];
  for(const [label,wanted,covered] of cases)assert.deepEqual(subtractSpans(wanted,covered),naive(wanted,covered),label);
});

test('two-pointer render preserves nested callout, task-list, plain-text, and multi-span formatting',()=>{
  const plain='First plain line.\nSecond plain line.\nThird plain line.';
  const plainView=markdownText(plain);
  assert.equal(plainView.text,plain);
  assert.equal(plainView.marks.length,0);
  assert.equal(plainView.render([[0,17],[plain.indexOf('Third'),plain.length]]),'First plain line.\nThird plain line.');

  const rich='> [!tip]-\n> > ~~**First**~~ and _second_\n> > - [x] Done task\n> > - [ ] Open task\n\nPlain middle.\n\n**Final** line.';
  const view=markdownText(rich);
  const firstAt=view.text.indexOf('First'),openBox=view.text.indexOf('[ ] Open task')+1,finalAt=view.text.indexOf('Final');
  const rendered=view.render([[firstAt,firstAt+5],[openBox,openBox+1],[finalAt,finalAt+10]]);
  assert.match(rendered,/\[!tip\]-/);
  assert.match(rendered,/~~\*\*First\*\*~~/);
  assert.match(rendered,/\[ \]/);
  assert.match(rendered,/\*\*Final\*\* line/);
  assert.doesNotMatch(rendered,/Done task|Plain middle/);
});
