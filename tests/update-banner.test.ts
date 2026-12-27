import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {updateTitle,type UpdateState} from '../src/app/plugin-updates';
const compiled=build({entryPoints:['src/app/update-banner.ts'],bundle:true,platform:'browser',format:'cjs',write:false});
async function fixture(body='Release description.\n\n## What’s Changed\n- **Fix** a saved reply.\n- [Full changelog](https://github.com/example/repo/compare/1...2)'){
 const {document}=parseHTML('<html><body><main><article>Existing note</article></main></body></html>'),module={exports:{} as any};let sanitized=0;
 runInNewContext((await compiled).outputFiles[0].text,{module,exports:module.exports,document,require:()=>({sanitizeHTMLToDom:(html:string)=>{sanitized++;return document.createRange().createContextualFragment(html);}})});
 const root=document.querySelector('main')!;let updates=0,dismissals=0;
 const banner=new module.exports.UpdateBanner(root,()=>{updates++;},()=>{dismissals++;});const state:UpdateState={release:{version:'0.0.451',tag:'0.0.451',body,assets:{} as any},busy:false,message:updateTitle('0.0.451')};
 return {root,banner,state,formatReleaseNotes:module.exports.formatReleaseNotes as (body:string)=>string,sanitized:()=>sanitized,updates:()=>updates,dismissals:()=>dismissals,buttons:()=>Array.from(root.querySelectorAll('button'))};
}
test('banner shows the update heading and renders GitHub prose, headings and bullets below it',async()=>{
 const f=await fixture();f.banner.render(f.state);
 assert.equal(f.root.firstElementChild!.getAttribute('aria-label'),'T3 Code update');
 assert.equal(f.root.querySelector('.t3-update-banner-title')!.textContent,'Update available for t3-obsidian (v0.0.451)');
 const notes=f.root.querySelector('.t3-update-banner-notes')!;assert.equal(notes.getAttribute('aria-label'),'Release notes');assert.equal(notes.getAttribute('tabindex'),'0');
 assert.match(notes.querySelector('p')!.textContent!,/Release description/);assert.equal(notes.querySelector('h2')!.textContent,'What’s Changed');assert.equal(notes.querySelectorAll('li').length,2);assert.equal(notes.querySelector('strong')!.textContent,'Fix');assert.equal(f.sanitized(),1);
 const link=notes.querySelector('a')!;assert.equal(link.getAttribute('href'),'https://github.com/example/repo/compare/1...2');assert.equal(link.getAttribute('rel'),'noopener noreferrer');assert.equal(link.getAttribute('target'),'_blank');
 assert.equal(f.root.querySelector('.t3-update-banner')!.children[1],notes);
 const actions=f.root.querySelector('.t3-update-banner-actions')!;assert.equal(actions.parentElement,notes.parentElement);assert.equal(notes.nextElementSibling,actions);assert.equal(f.root.querySelector('.t3-update-banner-header button'),null);
});
test('the scrollable notes reserve only the corner occupied by the buttons',async()=>{
 const f=await fixture(),doc=f.root.ownerDocument,{Event}=doc.defaultView!;
 let resize!:()=>void,disconnected=false;
 Object.defineProperty(doc,'defaultView',{value:{
  CSS:{supports:()=>true},getComputedStyle:()=>({fontSize:'15px'}),
  ResizeObserver:class{
   constructor(callback:()=>void){resize=callback;}
   observe(){}
   disconnect(){disconnected=true;}
  }
 }});
 f.banner.render(f.state);
 const banner=f.root.firstElementChild!,header=banner.querySelector('.t3-update-banner-header')!;
 const notes=banner.querySelector<HTMLElement>('.t3-update-banner-notes')!,actions=banner.querySelector('.t3-update-banner-actions')!;
 Object.assign(notes,{setCssProps(props:Record<string,string>){for(const [key,value] of Object.entries(props))notes.style.setProperty(key,value);},scrollHeight:600,clientHeight:200});
 Object.assign(header,{clientWidth:348});
 Object.assign(actions,{getBoundingClientRect:()=>({width:160,height:44})});
 resize();
 assert.ok(banner.classList.contains('t3-update-wrap'));
 assert.equal(notes.style.getPropertyValue('--t3-actions-width'),'160px');
 assert.equal(notes.style.getPropertyValue('--t3-actions-height'),'44px');
 for(const [top,offset] of [[80,80],[-5,0],[450,400]]){
  notes.scrollTop=top;notes.dispatchEvent(new Event('scroll'));
  assert.equal(notes.style.getPropertyValue('--t3-notes-scroll'),offset+'px');
 }
 Object.assign(header,{clientWidth:254});resize();
 assert.ok(!banner.classList.contains('t3-update-wrap'));
 f.banner.render(null);assert.ok(disconnected);
 const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(css,/\.t3-update-banner-notes::before\s*\{[^}]*shape-outside:\s*inset\(/);
 assert.match(css,/\.t3-update-banner-notes\s*\{[^}]*overflow:\s*auto\b/);
});
test('the banner clears the header once and adds no safe-area gap above its title',()=>{
 const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 const banner=css.match(/^\.t3-update-banner\s*\{([^}]*)\}/m)![1],phone=css.match(/^body\.is-phone \.t3-update-banner\s*\{([^}]*)\}/m)![1];
 assert.match(banner,/\btop:\s*calc\(var\(--safe-area-inset-top\b[^;]*--header-height/);
 for(const rule of [banner,phone])assert.doesNotMatch(rule,/padding[^;]*safe-area/);
 assert.match(phone,/\btop:[^;]*--view-header-top-offset[^;]*--view-header-height[^;]*--size-4-2/);
});
test('actions and status remain separate from the heading and notes during update or failure',async()=>{
 const f=await fixture();f.banner.render(f.state);f.buttons()[0].click();f.buttons()[1].click();assert.equal(f.updates(),1);assert.equal(f.dismissals(),1);
 for(const [busy,message] of [[true,'Updating…'],[false,'Update failed. Try again.']] as const){
  f.banner.render({...f.state,busy,message});assert.equal(f.root.querySelectorAll('.t3-update-banner').length,1);assert.equal(f.root.querySelector('.t3-update-banner-title')!.textContent,updateTitle('0.0.451'));assert.equal(f.root.querySelector('[role="status"]')!.textContent,message);assert.ok(f.buttons().every(button=>button.disabled===busy));assert.equal(f.root.querySelectorAll('li').length,2);
 }
 f.banner.render(null);assert.equal(f.root.textContent,'Existing note');
});
test('missing notes have a clear fallback; long release descriptions retain every item',async()=>{
 const f=await fixture('   ');f.banner.render(f.state);assert.match(f.root.textContent!,/No release notes were provided/);assert.equal(f.sanitized(),0);
 f.banner.render({...f.state,release:{...f.state.release,body:Array.from({length:200},(_,i)=>`- Change ${i+1}`).join('\n')}});assert.equal(f.root.querySelectorAll('li').length,200);assert.match(f.root.textContent!,/Change 200/);assert.equal(f.buttons().length,2);
});
test('GitHub notes cannot inject HTML handlers, scripts, unsafe links or vault embeds',async()=>{
 const f=await fixture('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[unsafe](javascript:alert%281%29)\n\n![[Private note]]');f.banner.render(f.state);
 assert.equal(f.root.querySelector('script, img, [onerror], .internal-embed'),null);assert.equal(f.root.querySelector('a')!.getAttribute('href'),'');assert.match(f.root.textContent!,/<script>/);assert.match(f.root.textContent!,/Private note/);
});
test('generated release notes strip leading Source commit and trailing Full Changelog boilerplate',async()=>{
 const generated="Source commit: 86781407b82d9de032e07edbf291bcbb40c89315\n\n## What's Changed\n* Fix banner layout by @user in https://github.com/example/repo/pull/12\n\n\n**Full Changelog**: https://github.com/example/repo/compare/0.0.474...0.0.475\n";
 const f=await fixture(generated);
 assert.equal(f.formatReleaseNotes(generated),"## What's Changed\n* Fix banner layout by @user in https://github.com/example/repo/pull/12");
 f.banner.render(f.state);
 const notes=f.root.querySelector('.t3-update-banner-notes')!;
 assert.equal(notes.firstElementChild!.tagName,'H2');
 assert.equal(notes.firstElementChild!.textContent,"What's Changed");
 assert.equal(notes.querySelectorAll('li').length,1);
 assert.equal(notes.querySelector('p'),null);
 assert.doesNotMatch(notes.textContent!,/Source commit|Full Changelog/);
});
test('formatReleaseNotes handles plain Full Changelog, commits URLs, CRLF, and boilerplate-only bodies',async()=>{
 const f=await fixture("Source commit: 67357ad7\r\n\r\n**Full Changelog**: https://github.com/example/repo/commits/0.0.1\r\n");
 assert.equal(f.formatReleaseNotes("## What's Changed\r\n- Fix\r\n\r\nFull Changelog: https://github.com/example/repo/compare/0.0.1...0.0.2\r\n"),"## What's Changed\n- Fix");
 assert.equal(f.formatReleaseNotes("Source commit: 67357ad7\n\n## What's Changed\n- First release\n\n**Full Changelog**: https://github.com/example/repo/commits/0.0.1"),"## What's Changed\n- First release");
 f.banner.render(f.state);
 assert.match(f.root.querySelector('.t3-update-banner-notes')!.textContent!,/No release notes were provided/);
 assert.equal(f.sanitized(),0);
});
test('formatReleaseNotes preserves custom user-written notes and non-footer mentions',async()=>{
 const f=await fixture();
 const customNotes=[
  'Summary of this release.\n\n- Faster streaming\n- Cleaner layout',
  'Full Changelog: see the documentation for details.',
  '## Notes\n\nSource commit: 86781407b82d9de032e07edbf291bcbb40c89315',
  '**Full Changelog**: https://github.com/example/repo/compare/1...2\n\nThanks to everyone who tested.',
  '## Highlights\n- [Full changelog](https://github.com/example/repo/compare/1...2)',
 ];
 for(const note of customNotes)assert.equal(f.formatReleaseNotes(note),note);
});
