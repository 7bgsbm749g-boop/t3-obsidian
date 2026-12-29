import {installDomFactories} from './dom-factories';
import {parseHTML} from 'linkedom';
import {reconcileResponseDOM} from '../src/responses/response-dom';
import {streamBlocks} from '../src/responses/stream-block';
import {historyFixture} from './fixtures/stream-history';
import {containerBody} from '../src/responses/response-container';
import test from 'node:test';
import assert from 'node:assert/strict';
import {presentToolGroups,canonicalToolGroup,toolDisplayOffset,recoverToolGroups,compactToolGroups,assertCanonicalToolGroups,mountToolGroups,watchDocumentToolGroups,historyToolBody} from '../src/responses/response-tool-presentation';
import {installResponsePresentation} from '../src/responses/response-presentation';
import {renderResponseToolGroup,type ResponseTool,type ResponseToolGroup} from '../src/responses/response-tools';
const tool=(id:string):ResponseTool=>({id,turnId:'turn',key:JSON.stringify(['turn',id]),status:'completed',label:'Ran npm',activeLabel:'Running npm',icon:'terminal',action:'command',sequence:1});
const group=(id='group',count=2):ResponseToolGroup=>({id,turnId:'turn',tools:Array.from({length:count},(_,i)=>tool(String(i)))});
// Notes saved by older releases can hold tool rows with their output.
const html=(id='group',output='exact output',count=2)=>renderResponseToolGroup(group(id,count)).replace(/<div class="send-to-t3-tool"[^>]*>[\s\S]*?<\/div>/g,(row)=>row.replace('<div','<details').replace(/<\/div>$/,'</details>').replace(/(<span data-t3-tool-icon=[\s\S]*?<\/span><span>[\s\S]*?<\/span>)/,()=>'<summary><span>Ran npm</span></summary><pre><code>'+output.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\r\n?|\n/g,'&#10;')+'</code></pre>'));
test('large nested generated groups leave CodeMirror while exact canonical bytes and summaries remain available',()=>{
 const original=html('large','🎯 private detail '.repeat(1500),20),canonical='Before.\n\n> '+original+'\n\nFinal prose.\n',p=presentToolGroups(canonical);
 assert.ok(canonical.length>300_000);assert.ok(p.display.length<800);assert.equal(p.canonical,canonical);assert.equal(p.groups.length,1);assert.equal(p.groups[0].ref.length,64);assert.equal(canonicalToolGroup(p,p.groups[0].ref),original);assert.equal(p.groups[0].canonicalTo-p.groups[0].canonicalFrom,original.length);assert.match(p.display,/Ran 20 commands/);assert.doesNotMatch(p.display,/private detail/);assert.deepEqual(toolDisplayOffset(p,2),{kind:'canonical',offset:2});assert.deepEqual(toolDisplayOffset(p,p.groups[0].displayFrom+10),{kind:'tool',ref:p.groups[0].ref,from:p.groups[0].canonicalFrom,to:p.groups[0].canonicalTo});assert.deepEqual(toolDisplayOffset(p,p.display.length),{kind:'canonical',offset:canonical.length});
});
test('compact groups have no instructional text while details wait to load',()=>{
 // Notes saved by older releases can still hold a live tool row.
 const completed=renderResponseToolGroup(group()),running=completed.replace('class="send-to-t3-tool-group"','class="send-to-t3-response-activity"').replace(/><summary>.*?<\/summary>/,' data-t3-live-tool="true"><summary><span data-t3-tool-icon="terminal" aria-hidden="true"></span><span>Running npm</span> <span class="send-to-t3-inline-spinner" aria-label="Loading"></span></summary>');
 for(const canonical of [completed,running]){
  const p=presentToolGroups(canonical);
  assert.equal(p.groups.length,1);
  assert.match(p.display,/<div class="send-to-t3-tool-group-content"><\/div><\/details>$/);
  assert.equal(canonicalToolGroup(p,p.groups[0].ref),canonical);
 }
 const live=presentToolGroups(running).display;
 assert.match(live,/data-t3-live-tool="true"/);assert.match(live,/Running npm/);assert.match(live,/inline-spinner/);
});

test('mixed and thought-only batches retain formatted summaries and exact canonical bytes',()=>{
 const text='# Heading\n\n**Bold** and *emphasis* with [link](https://example.com "Title").\n\n2. First\n3. Second\n\n> Quote\n\n---\n\nLine  \nbreak\n\n![image](https://example.com/image.png "Image")\n\n```ts\nconst exact = `<script>`;\n```\n\n<script>literal</script> [unsafe](javascript:alert(1))';
 for(const tools of [[],group().tools]){
  const original=renderResponseToolGroup({...group(),tools,thoughts:[{id:'thought',turnId:'turn',role:'reasoning',text,streaming:false,createdAt:'2026-10-30T01:00:00Z',sequence:0}]});
  const p=presentToolGroups(original);assert.equal(p.groups.length,1);assert.match(p.display,/Thought/);assert.doesNotMatch(p.display,/Heading/);assert.match(original,/<strong>Bold<\/strong>/);assert.match(original,/&lt;script&gt;/);assert.doesNotMatch(original,/<script>|href="javascript:/);
  assert.equal(canonicalToolGroup(p,p.groups[0].ref),original);
 }
});
test('tool bytes are restored exactly while ordinary edits stay on both sides',()=>{
 const first=html('first','one'),second=html('second','two'),canonical='Before\n'+first+'\nBetween\n'+second+'\nAfter',p=presentToolGroups(canonical),edited=p.display.replace('Before','Edited before').replace('Between','New middle').replace('After','Edited after');
 assert.equal(recoverToolGroups(edited,p),'Edited before\n'+first+'\nNew middle\n'+second+'\nEdited after');assert.equal(p.groups.length,2);assert.deepEqual(toolDisplayOffset(p,p.groups[1].displayFrom-1),{kind:'canonical',offset:p.groups[1].canonicalFrom-1});
 assert.throws(()=>recoverToolGroups(edited.replace(p.groups[0].placeholder,''),p),/cannot be recovered/);assert.throws(()=>recoverToolGroups(p.groups[1].placeholder+p.groups[0].placeholder,p),/identity/);assert.equal(presentToolGroups(p.display).display,p.display);
});
test('arbitrary Markdown, quoted HTML, code fences, raw literal containers and escaped tags remain byte identical',()=>{
 const original=html();
 for(const example of ['```html\n'+original+'\n```','> ~~~\n> '+original+'\n> ~~~','`'+original+'`','`` preceding\n'+original+'\nfollowing ``','    '+original,'<pre><code>'+original+'</code></pre>','<textarea>'+original+'</textarea>','<!-- '+original+' -->','\\'+original,'<details><summary>User details</summary><div>user output</div></details>',original.replace('send-to-t3-tool-group-content','user-content'),original.replace('data-t3-tool-key=','data-other-key='),original.replace('</div></details>','</div>'),original.replace('<summary>','<script>unsafe</script><summary>')]){
  const p=presentToolGroups(example);assert.equal(p.display,example);assert.equal(p.groups.length,0);
 }
 const mixed='```html\n'+original+'\n```\n\n> '+original+'\n';assert.equal(presentToolGroups(mixed).groups.length,1);
});
test('backticks, escaped closing tags and quote characters in generated output do not corrupt following groups',()=>{
 const first=html('ticks','`one` ``two`` <details> "quoted" > & </details>'),second=html('next','`unmatched'),p=presentToolGroups(first+'\n'+second);
 assert.equal(p.groups.length,2);assert.equal(canonicalToolGroup(p,p.groups[0].ref),first);assert.equal(canonicalToolGroup(p,p.groups[1].ref),second);
 const a=presentToolGroups(first),b=presentToolGroups(first);assert.equal(a.groups[0].ref,b.groups[0].ref);assert.notEqual(a.groups[0].ref,presentToolGroups(html('ticks','changed')).groups[0].ref);
});
test('unmatched generated summaries are rejected while literal copies remain ordinary bytes',()=>{
 const p=presentToolGroups(html()),compact=p.display;
 assert.equal(compactToolGroups(compact).length,1);assert.throws(()=>assertCanonicalToolGroups(compact),/no canonical/);
 for(const literal of ['```html\n'+compact+'\n```','> ~~~\n> '+compact+'\n> ~~~','`'+compact+'`','`` preceding\n'+compact+'\nfollowing ``','    '+compact,'<pre><code>'+compact+'</code></pre>','<textarea>'+compact+'</textarea>','<!-- '+compact+' -->','\\'+compact,'<details data-t3-tool-ref="ordinary"><summary>User details</summary></details>']){
  assert.equal(compactToolGroups(literal).length,0);assert.doesNotThrow(()=>assertCanonicalToolGroups(literal));
 }
 const literal='```html\n'+compact+'\n```\n';assert.equal(recoverToolGroups(literal+compact,p),literal+p.canonical);
 const prior=html('backtick','`unmatched'),next=prior+'\n'+compact;assert.equal(compactToolGroups(next).length,1);assert.throws(()=>assertCanonicalToolGroups(next),/no canonical/);
 const malformed=compact.replace('</div></details>','');assert.equal(compactToolGroups(malformed)[0].complete,false);assert.throws(()=>assertCanonicalToolGroups(malformed),/no canonical/);assert.throws(()=>recoverToolGroups(malformed,p),/cannot be recovered/);
 assert.doesNotThrow(()=>assertCanonicalToolGroups('```html\n'+malformed+'\n```'));
 for(const changed of [compact.replace(' data-t3-tool-ref=',' data-custom="changed" data-t3-tool-ref='),compact.replace(`data-t3-tool-ref="${p.groups[0].ref}"`,`data-t3-tool-ref='${p.groups[0].ref}'`)])assert.throws(()=>assertCanonicalToolGroups(changed),/no canonical/);
});
test('damaged known summaries recover exact backing and surrounding edits, while changed identities stay unresolved',()=>{
 const canonical='Before\n'+html('first','retained first')+'\nAfter',p=presentToolGroups(canonical),damaged=p.display.replace('Before','Incoming before').replace('After','Incoming after').replace('Ran 2 commands','Changed summary');
 assert.equal(recoverToolGroups(damaged,p),canonical.replace('Before','Incoming before').replace('After','Incoming after'));
 for(const ref of ['', 'f'.repeat(64),'unknown']){
  const changed=damaged.replace(p.groups[0].ref,ref);assert.equal(compactToolGroups(changed).length,1);assert.throws(()=>recoverToolGroups(changed,p),/identity/);
 }
 assert.throws(()=>recoverToolGroups(damaged+p.groups[0].placeholder,p),/cannot be recovered/);
});
test('stopped summaries are preserved without changing lifecycle status',()=>{
 const g=group(),stopped={...g,tools:g.tools.map(t=>({...t,status:'stopped',label:'Stopped npm'}))},s=presentToolGroups(renderResponseToolGroup(stopped));assert.match(s.display,/2 stopped or declined/);
});
class FakeElement {
 children:FakeElement[]=[];parent?:FakeElement;attrs:Record<string,string>={};events=new Map<string,Set<()=>unknown>>();open=false;isConnected=true;className='';textContent='';
 ownerDocument=installDomFactories({createElement:()=>new FakeElement()});
 constructor(public tag='div'){}
 get childNodes(){return this.children;}
 append(...children:FakeElement[]){for(const child of children){child.parent=this;this.children.push(child);}}
 contains(el:FakeElement):boolean{return this===el||this.children.some(c=>c.contains(el));}
 getAttribute(name:string){return this.attrs[name]??null;}
 querySelectorAll(selector:string):FakeElement[]{const result:FakeElement[]=[];for(const child of this.children){if(selector==='details[data-t3-tool-ref]'&&child.tag==='details'&&child.attrs['data-t3-tool-ref'])result.push(child);result.push(...child.querySelectorAll(selector));}return result;}
 querySelector(selector:string):FakeElement|undefined{for(const child of this.children){if(selector==='.send-to-t3-tool-group-content'&&child.className==='send-to-t3-tool-group-content')return child;const found=child.querySelector(selector);if(found)return found;}}
 addEventListener(name:string,fn:()=>unknown){const listeners=this.events.get(name)??new Set();listeners.add(fn);this.events.set(name,listeners);}
 removeEventListener(name:string,fn:()=>unknown){this.events.get(name)?.delete(fn);}
 async toggle(open:boolean){this.open=open;await Promise.all([...(this.events.get('toggle')??[])].map(fn=>fn()));}
 replaceChildren(...children:FakeElement[]){this.children=[];this.append(...children);}
}
function dom(ref:string){const root=new FakeElement(),details=new FakeElement('details'),target=new FakeElement();details.attrs['data-t3-tool-ref']=ref;target.className='send-to-t3-tool-group-content';details.append(target);root.append(details);return {root,details,target};}
function renderMock(original:string,target:HTMLElement){const content=new FakeElement(),output=new FakeElement('pre');content.className='send-to-t3-tool-group-content';output.textContent=original;content.append(output);(target as unknown as FakeElement).append(content);}
test('expansion alone resolves and renders full output through the supplied safe renderer',async()=>{
 const original=html('lazy','<script>literal & private</script>'),p=presentToolGroups(original),h=dom(p.groups[0].ref);let reads=0,renders=0;
 const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,ref=>{reads++;assert.equal(ref,p.groups[0].ref);return canonicalToolGroup(p,ref);},(body,target)=>{renders++;assert.equal(body,original);renderMock(body,target);});
 assert.equal(reads,0);assert.equal(renders,0);await h.details.toggle(true);assert.equal(reads,1);assert.equal(renders,1);assert.equal(h.target.children[0].textContent,original);await h.details.toggle(false);await h.details.toggle(true);assert.equal(reads,1);dispose();await h.details.toggle(true);assert.equal(renders,1);
});
test('closed, detached and disposed groups reject late lazy output and do not change the document',async()=>{
 for(const state of ['closed','detached','disposed']){
  const original=html(),p=presentToolGroups(original),h=dom(p.groups[0].ref);let resolve!:(body:string)=>void,renders=0;const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,()=>new Promise<string>(r=>{resolve=r;}),(body,target)=>{renders++;renderMock(body,target);});
  const opening=h.details.toggle(true);if(state==='closed')await h.details.toggle(false);if(state==='detached')h.details.isConnected=false;if(state==='disposed')dispose();resolve(original);await opening;assert.equal(renders,0);assert.equal(h.target.children.length,0);dispose();
 }
});
test('a connected group with a replaced reference rejects old output before resolve and during render',async()=>{
 for(const phase of ['resolve','render']){
  const original=html('original','retained original'),p=presentToolGroups(original),replacement=presentToolGroups(html('replacement')).groups[0].ref,h=dom(p.groups[0].ref);let proceed!:(value?:string)=>void,started!:()=>void,renders=0;
  const gate=new Promise<string|undefined>(resolve=>{proceed=resolve;}),renderStarted=new Promise<void>(resolve=>{started=resolve;});
  const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,()=>phase==='resolve'?gate.then(()=>original):original,async(body,target)=>{renders++;renderMock(body,target);started();if(phase==='render')await gate;});
  const opening=h.details.toggle(true);if(phase==='render')await renderStarted;h.details.attrs['data-t3-tool-ref']=replacement;proceed();await opening;
  assert.equal(renders,phase==='render'?1:0);assert.equal(h.target.children.length,0);assert.equal(p.canonical,original);assert.equal(h.details.attrs['data-t3-tool-ref'],replacement);dispose();
 }
});
test('unknown and corrupt references fail closed before rendering',async()=>{
 const p=presentToolGroups(html()),h=dom(p.groups[0].ref),errors:unknown[]=[];let renders=0;const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,()=>html('changed'),()=>{renders++;},error=>errors.push(error));await h.details.toggle(true);assert.equal(errors.length,1);assert.equal(renders,0);assert.equal(h.target.children.length,0);dispose();assert.equal(canonicalToolGroup(p,'unknown'),undefined);
});

test('cached tool presentations cannot share mutable ranges with another editor',()=>{
 const source='Before\n\n'+html('cached range','retained details')+'\n\nAfter',first=presentToolGroups(source),expected=presentToolGroups(source);
 first.groups[0].placeholder='Changed by caller';first.groups[0].canonicalTo=0;first.groups.length=0;
 assert.deepEqual(presentToolGroups(source),expected);
});

test('flow context preserves quoted paragraph starts and cross-line inline code examples',()=>{
 const source=html('flow context');
 for(const text of ['> Before\n>\n> '+source+'\n>\n> After','Before\n\n'+source+'\n\nAfter'])assert.equal(presentToolGroups(text).groups.length,1);
 for(const text of ['`Before\n'+source+'\nAfter`','> `Before\n> '+source+'\n> After`','````html\n\n'+source+'\n\n````','<pre>\n\n'+source+'\n\n</pre>'])assert.equal(presentToolGroups(text).groups.length,0);
});

test('collapsed generated history retains its exact header, final answer and canonical body',()=>{
 const {body}=historyFixture(),source='Before\n\n'+body+'\n\nAfter',header=body.split('\n')[0],p=presentToolGroups(source);
 assert.equal(p.groups.length,1);assert.match(p.display,/send-to-t3-response-history/);assert.ok(p.display.includes(header));assert.ok(p.display.includes('Final answer stays.'));assert.ok(!p.display.includes('Checking.'));
 assert.equal(recoverToolGroups(p.display.replace('Before','Edited before'),p),source.replace('Before','Edited before'));
 const retained=canonicalToolGroup(p,p.groups[0].ref)!;assert.ok(historyToolBody(retained).includes('Checking.'));assert.equal(compactToolGroups(p.display)[0].ref,p.groups[0].ref);
 assert.equal(presentToolGroups(source,false).groups.length,0);assert.deepEqual(presentToolGroups(source),p);
 for(const literal of ['````md\n'+body+'\n````','> Example\n>\n'+body.split('\n').map(line=>'> '+line).join('\n'),body.replace('[!t3-progress]-','[!t3-progress]+'),containerBody('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',body)])assert.ok(!presentToolGroups(literal).display.includes('class="send-to-t3-response-history"'));
});

test('a retained history expands through the supplied renderer without an extra output wrapper',async()=>{
 const {body}=historyFixture(),p=presentToolGroups(body),ref=p.groups[0].ref,h=dom(ref);h.details.attrs.class='send-to-t3-response-history extra-class';let rendered='';
 const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,key=>canonicalToolGroup(p,key),(text,target)=>{rendered=text;const content=new FakeElement('p');content.textContent=text;(target as unknown as FakeElement).append(content);});
 assert.equal(rendered,'');await h.details.toggle(true);assert.ok(rendered.includes('Checking.'));assert.equal(rendered.trim(),streamBlocks(body)[0].text.split('\n').slice(1).map(line=>line.replace(/^> ?/,'')).join('\n').trim());assert.equal(h.target.children[0].tag,'p');dispose();
});

test('compressed flow context keeps raw HTML terminators, code examples and quote boundaries exact',()=>{
 const {body}=historyFixture(),normal=html('flow boundaries','Output with a `literal` code example.');
 for(const prefix of ['', '```md\n','<pre>\n','<textarea>\n','<!--\n','<?target\n','<![CDATA[\n','[a]: /x\n','> quote\n>\n'])for(const ending of ['', '?>', ']]>', '-->']){
  const tool=normal.replace('data-t3-tool-summary="', 'data-t3-tool-summary="'+ending),source=prefix+tool+'\n\n'+body;
  const expected=streamBlocks(source).filter(block=>block.complete&&!block.tracked&&block.text.startsWith('> [!t3-progress]- '));
  const p=presentToolGroups(source),histories=p.groups.filter(group=>group.placeholder.includes('class="send-to-t3-response-history"'));
  assert.equal(histories.length,expected.length,prefix+' '+ending);
 }
});

test('an open retained batch reloads a changed reference without another user toggle',async()=>{
 const first=html('stream','old result'),next=html('stream','updated exact result'),before=presentToolGroups(first),after=presentToolGroups(next),h=dom(before.groups[0].ref);
 let changed!:()=>void,disconnected=false,reads=0;
 class Observer {constructor(callback:()=>void){changed=callback;}observe(){}disconnect(){disconnected=true;}}
 (h.details.ownerDocument as any).defaultView={MutationObserver:Observer};
 const dispose=mountToolGroups(h.details as unknown as HTMLDetailsElement,ref=>{reads++;return ref===before.groups[0].ref?first:next;},renderMock);
 await h.details.toggle(true);assert.equal(h.target.children[0].textContent,first);
 h.details.attrs['data-t3-tool-ref']=after.groups[0].ref;changed();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.details.open,true);assert.equal(reads,2);assert.equal(h.target.children[0].textContent,next);
 changed();await new Promise(resolve=>setImmediate(resolve));assert.equal(reads,2);
 dispose();assert.equal(disconnected,true);
});

test('an open tool group stays populated across reconcileResponseDOM and patches new tool rows in place',async()=>{
 const first=renderResponseToolGroup(group('live',1)),next=renderResponseToolGroup({...group('live',2),tools:[{...tool('0'),status:'completed',label:'Ran first'},{...tool('1'),status:'inProgress',label:'Running second'}]});
 const before=presentToolGroups(first),after=presentToolGroups(next);
 const {document,window}=parseHTML(`<html><body><div id="host">${before.display}</div></body></html>`);
 const win={createDiv:()=>document.createElement('div')};
 (document as any).win=win;
 let notifyObserver:(()=>void)|undefined;
 class Observer {constructor(callback:()=>void){notifyObserver=callback;}observe(){}disconnect(){notifyObserver=undefined;}}
 (window as any).MutationObserver=Observer;
 const host=document.getElementById('host')!,details=host.querySelector('details')! as unknown as HTMLDetailsElement;
 details.setAttribute('open','');(details as any).open=true;
 const dispose=mountToolGroups(details,ref=>ref===before.groups[0].ref?first:ref===after.groups[0].ref?next:undefined,(canonical,target)=>{target.innerHTML=canonical;});
 await new Promise(resolve=>setImmediate(resolve));
 const firstRow=details.querySelector('.send-to-t3-tool')!;
 const iconHolder=firstRow.querySelector('[data-t3-tool-icon]')!;
 const hydratedSvg=document.createElement('svg');iconHolder.appendChild(hydratedSvg);
 assert.equal(details.getAttribute('data-t3-tool-settled'),before.groups[0].ref);

 // Incoming streaming update carries a newer ref with an empty placeholder shell.
 const incoming=document.createElement('div');incoming.innerHTML=after.display;
 reconcileResponseDOM(host,incoming);
 assert.equal(host.querySelector('details'),details,'details element stays mounted');
 assert.equal(details.getAttribute('data-t3-tool-ref'),after.groups[0].ref);
 assert.equal(details.querySelector('.send-to-t3-tool'),firstRow,'existing tool row stays visible before async reload finishes');
 assert.equal(details.querySelector('.send-to-t3-tool-group-content')!.childNodes.length,1);

 // MutationObserver triggers mountToolGroups reload, which patches in place.
 notifyObserver?.();
 await new Promise(resolve=>setImmediate(resolve));
 const rows=Array.from(details.querySelectorAll('.send-to-t3-tool'));
 assert.equal(rows.length,2);
 assert.equal(rows[0],firstRow,'existing tool row DOM node is patched in place');
 assert.equal(rows[0].querySelector('svg'),hydratedSvg,'hydrated tool icon survives in-place patch');
 assert.match(rows[1].textContent!,/Running second/);
 assert.equal(details.hasAttribute('data-t3-tool-loading'),false);
 assert.equal(details.getAttribute('data-t3-tool-settled'),after.groups[0].ref);
 dispose();
});

test('widget replacement remounts a retained open tool group, patches new rows, rehydrates icons, and preserves thought timestamps',async()=>{
 const thought={id:'thought-1',turnId:'turn',role:'reasoning' as const,text:'Thinking carefully.',streaming:false,createdAt:'2026-10-30T01:00:00Z',sequence:0};
 const first=renderResponseToolGroup({...group('live',1),thoughts:[thought],tools:[{...tool('0'),status:'completed',label:'Ran first',icon:'terminal'}]});
 const next=renderResponseToolGroup({...group('live',2),thoughts:[thought],tools:[{...tool('0'),status:'completed',label:'Ran first',icon:'search'},{...tool('1'),status:'inProgress',label:'Reading file',icon:'file'}]});
 const before=presentToolGroups(first),after=presentToolGroups(next);
 const foldMarkup=(display:string)=>`<div class="cm-embed-block"><div class="callout" data-callout="t3-progress"><div class="callout-title"><span class="send-to-t3-fold-key" data-t3-fold="thread:active"></span>Working</div><div class="callout-content">${display}</div></div></div>`;
 const {document,window}=parseHTML(`<!doctype html><html><body><div class="workspace-leaf-content"><div class="cm-content">${foldMarkup(before.display)}</div></div></body></html>`);
 const root=document as unknown as Document&{win:any};
 root.win={createDiv:()=>root.createElement('div')};
 const savedObserver=globalThis.MutationObserver;
 let hubDeliver:(records:any[])=>void=()=>{};
 let mounts=0,disposes=0;
 class MockObserver {
  constructor(private readonly callback:(records:any[])=>void){}
  observe(target:Node){if(target===root.body)hubDeliver=records=>this.callback(records);}
  disconnect(){}
 }
 (globalThis as any).MutationObserver=MockObserver;
 const icon=(element:HTMLElement,name:string)=>{const svg=root.createElement('svg');svg.setAttribute('data-icon',name);element.append(svg);};
 const resolve=(ref:string)=>ref===before.groups[0].ref?first:ref===after.groups[0].ref?next:undefined;
 const render=(canonical:string,target:HTMLElement)=>{target.innerHTML=canonical;};
 const stopPresentation=installResponsePresentation(root,icon);
 const stopWatch=watchDocumentToolGroups(root,details=>{
  mounts++;
  const dispose=mountToolGroups(details,resolve,render,undefined,icon);
  return ()=>{disposes++;dispose();};
 });
 try{
  const content=root.querySelector('.cm-content')!;
  const oldBlock=content.firstElementChild!,oldFold=oldBlock.querySelector('.callout')!;
  const details=oldFold.querySelector('details')! as unknown as HTMLDetailsElement;
  details.setAttribute('open','');
  details.dispatchEvent(new window.Event('toggle',{bubbles:true}));
  await new Promise(resolve=>setImmediate(resolve));
  await Promise.resolve();await Promise.resolve();
  // Presentation hydrates thought timestamp on newly mounted rows.
  hubDeliver([{type:'childList',target:details.querySelector('.send-to-t3-tool-group-content')!,addedNodes:Array.from(details.querySelector('.send-to-t3-tool-group-content')!.children),removedNodes:[]}]);
  await Promise.resolve();await Promise.resolve();

  const firstRow=details.querySelector('.send-to-t3-tool')!;
  const initialThoughtTime=details.querySelector<HTMLElement>('.send-to-t3-thought-time')!;
  const initialThoughtText=initialThoughtTime.textContent!,initialThoughtTitle=initialThoughtTime.title;
  assert.ok(initialThoughtText.length>0,'thought timestamp is hydrated initially');
  assert.equal(firstRow.querySelector('[data-t3-tool-icon] svg')?.getAttribute('data-icon'),'terminal');
  assert.equal(details.getAttribute('data-t3-tool-settled'),before.groups[0].ref);
  assert.equal(mounts,1);assert.equal(disposes,0);

  // CodeMirror replaces the embed block with a fresh widget carrying a newer ref.
  const holder=root.createElement('div');holder.innerHTML=foldMarkup(after.display);
  const newBlock=holder.firstElementChild!,newFold=newBlock.querySelector('.callout')!;
  oldBlock.replaceWith(newBlock);
  hubDeliver([{type:'childList',target:content,addedNodes:[newBlock],removedNodes:[oldBlock]}]);
  assert.equal(disposes,1,'disconnect disposes the detached tool-group loader');

  // Presentation reconciles and reinserts the retained open fold/details without a toggle event.
  await Promise.resolve();await Promise.resolve();
  assert.ok(newBlock.querySelector('.callout')===oldFold,'retained active fold is swapped back in');
  assert.ok(newBlock.querySelector('details')===details,'retained open details is reinserted');
  assert.equal(details.getAttribute('data-t3-tool-ref'),after.groups[0].ref);
  hubDeliver([{type:'childList',target:newBlock,addedNodes:[oldFold],removedNodes:[newFold]}]);
  await new Promise(resolve=>setImmediate(resolve));
  await Promise.resolve();await Promise.resolve();

  assert.equal(mounts,2,'reinserted open tool group is remounted without a toggle event');

  const rows=Array.from(details.querySelectorAll('.send-to-t3-tool'));
  assert.equal(rows.length,2,'remounted open tool group patches the new row');
  assert.ok(rows[0]===firstRow,'existing tool row stays mounted in place');
  assert.equal(rows[0].querySelector('[data-t3-tool-icon] svg')?.getAttribute('data-icon'),'search','changed tool icon is rehydrated');
  assert.equal(rows[1].querySelector('[data-t3-tool-icon] svg')?.getAttribute('data-icon'),'file','new tool row icon is hydrated');
  assert.match(rows[1].textContent!,/Reading file/);
  const thoughtTime=details.querySelector<HTMLElement>('.send-to-t3-thought-time')!;
  assert.ok(thoughtTime===initialThoughtTime,'thought timestamp element stays mounted');
  assert.equal(thoughtTime.textContent,initialThoughtText,'thought timestamp text survives in-place reload');
  assert.equal(thoughtTime.title,initialThoughtTitle,'thought timestamp title survives in-place reload');
  assert.equal(details.hasAttribute('data-t3-tool-loading'),false);
  assert.equal(details.getAttribute('data-t3-tool-settled'),after.groups[0].ref);
 }finally{stopWatch();stopPresentation();globalThis.MutationObserver=savedObserver;}
});

test('streaming prefix and checkpoint fast paths match cold presentation across fences, HTML, backticks and multi-group growth',()=>{
 const g0=html('g0','first output',2),g1=html('g1','second output',3),g2=html('g2','third output',1);
 const compareCold=(warmInput:string,collapseHistory=true)=>{
  const warm=presentToolGroups(warmInput,collapseHistory);
  // Bust presentationCache prefix matching with a distinct inert prefix line, then compare shifted results.
  const pad=`<!-- pad-${Math.random().toString(36).slice(2)} -->\n\n`;
  const cold=presentToolGroups(pad+warmInput,collapseHistory);
  assert.equal(warm.display,cold.display.slice(pad.length),`display mismatch for ${warmInput.slice(0,120)}`);
  assert.equal(warm.groups.length,cold.groups.length,`group count mismatch for ${warmInput.slice(0,120)}`);
  for(let i=0;i<warm.groups.length;i++){
   assert.equal(warm.groups[i].ref,cold.groups[i].ref);
   assert.equal(warm.groups[i].placeholder,cold.groups[i].placeholder);
   assert.equal(warm.groups[i].canonicalFrom,cold.groups[i].canonicalFrom-pad.length);
   assert.equal(warm.groups[i].canonicalTo,cold.groups[i].canonicalTo-pad.length);
   assert.equal(warm.groups[i].displayFrom,cold.groups[i].displayFrom-pad.length);
   assert.equal(warm.groups[i].displayTo,cold.groups[i].displayTo-pad.length);
  }
 };

 // 1. Multi-group streaming inside a quoted progress callout + trailing prose with fences, backticks, and HTML tags.
 const header='> [!t3-progress]+ **Bench · Working for** 0s <span class="send-to-t3-fold-key" data-t3-fold="t:active"></span>';
 const steps=[
  `${header}\n>\n> ${g0}\n>\n> <button class="send-to-t3-response-activity"><span>Working</span></button>`,
  `${header}\n>\n> ${g0}\n>\n> Phase 1 \`a < b\` done.\n>\n> ${g1}\n>\n> <button class="send-to-t3-response-activity"><span>Working</span></button>`,
  `${header}\n>\n> ${g0}\n>\n> Phase 1 \`a < b\` done.\n>\n> ${g1}\n>\n> ${g2}\n>\n> Streaming <span class="send-to-t3-stream-tail">Map&lt;K, V&gt;</span>`,
  `${header}\n>\n> ${g0}\n>\n> Phase 1 \`a < b\` done.\n>\n> ${g1}\n>\n> ${g2}\n>\n> \`\`\`ts\n> const a = 1;\n> \`\`\`\n>\n> More prose.`,
  `${header}\n>\n> ${g0}\n>\n> Phase 1 \`a < b\` done.\n>\n> ${g1}\n>\n> ${g2}\n>\n> ~~~\n> tilde fence\n> ~~~\n>\n> Tail.`,
 ];
 for(const step of steps)compareCold(step);

 // 2. Adversarial fence/HTML/backtick/setext transitions appended after a prior cached presentation.
 const adversarialPairs:[string,string][]=[
  [`${g0}\n\`\`\`md\n\ntext`,`${g0}\n\`\`\`md\n\ntext\n\n${g1}`],
  [`\`\`\`md\n${g0}\n\nopen`,`\`\`\`md\n${g0}\n\nopen\n\`\`\`\n\n${g1}`],
  [`~~~\n${g0}\n\nopen`,`~~~\n${g0}\n\nopen\n~~~\n\n${g1}`],
  [`${g0}\n\n\`\`\`md\n${g1}`,`${g0}\n\n\`\`\`md\n${g1}\n\`\`\`\n\n${g2}`],
  [`<pre>\n${g0}\n\nopen`,`<pre>\n${g0}\n\nopen\n</pre>\n\n${g1}`],
  [`<!--\n${g0}\n\nopen`,`<!--\n${g0}\n\nopen\n-->\n\n${g1}`],
  [`\`open\n${g0}\nAfter`,`\`open\n${g0}\nAfter\``],
  [`\`open\n${g0}\n\nAfter`,`\`open\n${g0}\n\nAfter\``],
  [`${g0}\nAfter`,`${g0}\nAfter\n===`],
  [`- ${g0}\n\nitem`,`- ${g0}\n\n    ${g1}`],
 ];
 for(const [first,second] of adversarialPairs){
  presentToolGroups(first);
  compareCold(second);
 }

 // 3. History block wrapping a tool group of identical inner text must never collide in placeholder cache.
 const rawTool=renderResponseToolGroup(group('same-body',1));
 const wrappedHistory=`> [!t3-progress]- **Done · Worked for** 1s <span class="send-to-t3-fold-key" data-t3-fold="same:complete"></span>\n>\n> ${rawTool}`;
 const asTool=presentToolGroups(rawTool);
 const asHistory=presentToolGroups(wrappedHistory);
 assert.equal(asTool.groups.length,1);
 assert.equal(asHistory.groups.length,1);
 assert.match(asTool.display,/class="send-to-t3-tool-group"/);
 assert.match(asHistory.display,/class="send-to-t3-response-history"/);
 assert.equal(presentToolGroups(rawTool).display,asTool.display);
});
