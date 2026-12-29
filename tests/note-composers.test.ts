import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clearSent,continueThread,createTab,emptyText,noteComposer,NoteComposers,oneTab,restoredComposer,storedComposer,type ComposerText,type NoteComposer} from '../src/conversations/note-composers';

const KEY='send-to-t3-code-composer-v1:';
function store(values:Record<string,unknown>={}){
  const composers=new NoteComposers({load:key=>values[key],save:(key,value)=>{if(value===null)delete values[key];else values[key]=JSON.parse(JSON.stringify(value));}});
  return {values,composers,texts:(path='Note.md')=>composers.get(path).tabs.map(tab=>tab.text.prompt)};
}
const thread=(id:string)=>({threadId:id,projectKey:'p',label:'Thread '+id});
const existing=(id:string,text:ComposerText)=>createTab({target:'existing',destination:thread(id),projectKey:'p',chosen:true,text});
const composerWith=(tabs:NoteComposer['tabs'],locked=true):NoteComposer=>({tabs,tab:tabs[0],locked,references:new Map()});

test('a composer comes back with its tabs, open tab, lock and shared texts',()=>{
  const shared=emptyText('Same'),composer=composerWith([existing('a',shared),createTab({target:'new',projectKey:'q',chosen:true,name:'Sol',text:shared,overrides:{interactionMode:'plan',workspace:'worktree',modelSelection:{instanceId:'codex',model:'sol'}}}),createTab({target:'new',chosen:true,text:emptyText('Refused')})]);
  composer.tab=composer.tabs[1];
  const back=restoredComposer(JSON.parse(JSON.stringify(storedComposer(composer))));
  assert.deepEqual(back.tabs.map(tab=>[tab.text.prompt,tab.target,tab.projectKey,tab.destination?.threadId,tab.name]),[['Same','existing','p','a',undefined],['Same','new','q',undefined,'Sol'],['Refused','new',undefined,undefined,undefined]]);
  assert.equal(back.tabs.indexOf(back.tab),1);assert.deepEqual(back.tab.overrides,{interactionMode:'plan',workspace:'worktree',modelSelection:{instanceId:'codex',model:'sol'}});
  assert.equal(back.tabs[0].text,back.tabs[1].text,'a change of one changes both');assert.notEqual(back.tabs[0].text,back.tabs[2].text);
  composer.locked=false;const own=restoredComposer(storedComposer(composer));assert.notEqual(own.tabs[0].text,own.tabs[1].text);assert.equal(own.locked,false);
});
test('an inserted note is not stored, and an unused composer stores nothing',()=>{
  const composer=noteComposer();assert.equal(storedComposer(composer),undefined);
  Object.assign(composer.tab.text,{prompt:'Note body.\n\nExplain this',inlineNote:true,insertedNote:'Note body.'});
  assert.equal(storedComposer(composer)!.tabs[0].text,'Explain this');
});
test('damaged stored data opens a usable composer',()=>{
  for(const value of [undefined,null,'text',{},{tabs:'x'},{tabs:[]},{tabs:[null,{target:'new'}]}])assert.deepEqual(restoredComposer(value).tabs.map(tab=>[tab.text.prompt,tab.target]),[['','default']]);
  const back=restoredComposer({tabs:[{text:'Kept',target:'existing'},{text:'Other',target:'somewhere',thread:{threadId:5},modelSelection:{model:1}}],open:9,locked:'no'});
  assert.deepEqual(back.tabs.map(tab=>[tab.text.prompt,tab.target,tab.destination,tab.overrides]),[['Kept','default',undefined,{}],['Other','default',undefined,{}]]);assert.equal(back.tab,back.tabs[0]);
});
test('sent texts leave their tabs; a refused one stays, and a lock joins the tabs when no text is left',()=>{
  const shared=emptyText('Compare'),composer=composerWith([existing('a',shared),existing('b',shared),existing('c',shared)]),[a,b,c]=composer.tabs;
  clearSent(composer,new Map([[a,'Compare'],[c,'Compare']]));assert.deepEqual(composer.tabs.map(tab=>tab.text.prompt),['','Compare','']);assert.equal(a.text,c.text);
  clearSent(composer,new Map([[b,'Compare']]));assert.ok(composer.tabs.every(tab=>tab.text===a.text&&!tab.text.prompt));
  a.text.prompt='Typed during the send';clearSent(composer,new Map([[a,'Compare']]));assert.equal(a.text.prompt,'Typed during the send');
});
test('a tab that started a thread shows the model of that thread before the models are read again',()=>{
  const tab=createTab({target:'new',text:emptyText(),defaultSelection:{instanceId:'codex',model:'astra'},overrides:{inline:{enabled:true},interactionMode:'plan',modelSelection:{instanceId:'claudeAgent',model:'haiku'}}});
  continueThread(tab,thread('a'),'Haiku');assert.deepEqual([tab.name,tab.defaultSelection,tab.overrides],['Haiku',{instanceId:'claudeAgent',model:'haiku'},{inline:{enabled:true}}]);
});
test('with a closed lock, the tabs without a text get the next one together',()=>{
  const shared=emptyText('Compare'),composer=composerWith([existing('a',shared),existing('b',shared),existing('c',shared)]),[a,b,c]=composer.tabs;
  // The results of one send come one after the other.
  clearSent(composer,new Map([[a,'Compare']]));clearSent(composer,new Map([[c,'Compare']]));
  assert.equal(a.text,c.text);assert.deepEqual([a.text.prompt,b.text.prompt],['','Compare']);
  Object.assign(a.text,{prompt:'Note.\n\nNext',inlineNote:true,insertedNote:'Note.'});clearSent(composer,new Map([[a,'Next'],[c,'Next']]));assert.deepEqual(composer.tabs.map(tab=>tab.text.prompt),['','Compare',''],'the words of the user decide');
});
test('a composer for one thread shares the text of the open tab',()=>{
  const composer=composerWith([existing('a',emptyText('First')),existing('b',emptyText('Second'))],false);composer.tab=composer.tabs[1];
  const one=oneTab(composer);assert.deepEqual(one.tabs.map(tab=>[tab.text.prompt,tab.target]),[['Second','default']]);one.tab.text.prompt='Edited';
  assert.deepEqual(composer.tabs.map(tab=>tab.text.prompt),['First','Edited']);const single=noteComposer('Only');assert.equal(oneTab(single),single);assert.equal(oneTab(single,true),single);
  single.tab.chosen=true;const usual=oneTab(single,true);assert.deepEqual([usual.tab.target,usual.tab.text===single.tab.text,usual.references===single.references],['default',true,true]);
});
test('a composer follows its note and ends with it',()=>{
  const h=store();h.composers.get('A.md').tab.text.prompt='Text';h.composers.save('A.md');h.values[KEY+'B.md']={tabs:[{text:'Not opened yet',target:'default'}],open:0,locked:true};
  h.composers.move('A.md','Folder/A.md');h.composers.move('B.md','Folder/B.md');h.composers.move('A.md','Folder/A.md');
  assert.deepEqual(Object.keys(h.values).sort(),[KEY+'Folder/A.md',KEY+'Folder/B.md']);assert.deepEqual(h.texts('Folder/A.md'),['Text']);assert.deepEqual(h.texts('Folder/B.md'),['Not opened yet']);assert.deepEqual(h.texts('A.md'),['']);
  h.composers.delete('Folder/A.md');assert.deepEqual(Object.keys(h.values),[KEY+'Folder/B.md']);assert.deepEqual(h.texts('Folder/A.md'),['']);
});
test('a renamed folder takes the composers of its notes along',()=>{
  const h=store({[KEY+'Old/A.md']:{tabs:[{text:'Not opened',target:'default'}],open:0,locked:true}});h.composers.get('Old/B.md').tab.text.prompt='Opened';h.composers.save('Old/B.md');
  // A note whose path did not change yet.
  for(const name of ['A.md','B.md'])h.composers.move('Old/'+name,'Old/'+name);
  for(const name of ['A.md','B.md'])h.composers.move('Old/'+name,'New/'+name);
  assert.deepEqual(Object.keys(h.values).sort(),[KEY+'New/A.md',KEY+'New/B.md']);assert.deepEqual([h.texts('New/A.md'),h.texts('New/B.md')],[['Not opened'],['Opened']]);
});
test('a note that Obsidian Sync deletes and writes again at another path keeps its composer',()=>{
  const h=store(),mark={mtime:1000.4,size:20};h.composers.get('A.md').tab.text.prompt='Text';h.composers.save('A.md');
  h.composers.delete('A.md',mark);assert.deepEqual(h.values,{});h.composers.created('Other.md',{mtime:1001,size:21});assert.deepEqual(h.texts('Other.md'),['']);
  assert.equal(h.composers.created('B.md',{mtime:1001,size:20}),'A.md','its messages move too');assert.deepEqual(h.texts('B.md'),['Text']);assert.deepEqual(Object.keys(h.values),[KEY+'B.md']);
  h.composers.created('C.md',{mtime:1001,size:20});assert.deepEqual(h.texts('C.md'),[''],'one note takes it');
});
test('a new note with the earlier path of another one gets its own messages back',()=>{
  const h=store();h.composers.get('Untitled.md');h.composers.move('Untitled.md','Idea.md');h.composers.get('Idea.md').tab.text.prompt='About the idea';
  h.composers.undelivered('Untitled.md',{text:'About the new note',threadId:'x',newThread:true});
  assert.deepEqual([h.texts('Untitled.md'),h.texts('Idea.md')],[['About the new note'],['About the idea']]);
});
test('the other texts behind a closed lock come back after a restart',()=>{
  const shared=emptyText('Shared'),composer=composerWith([existing('a',shared),existing('b',shared)]);composer.tabs[1].kept=emptyText('Second');
  assert.deepEqual(restoredComposer(JSON.parse(JSON.stringify(storedComposer(composer)))).tabs.map(tab=>[tab.text.prompt,tab.kept?.prompt]),[['Shared',undefined],['Shared','Second']]);
});
test('a late delivery goes to the tab with the model of the message',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText('Compare'),tab=(model:string)=>createTab({target:'new',chosen:true,text,overrides:{modelSelection:{instanceId:'codex',model}}});
  composer.tabs=[tab('sol'),tab('astra')];composer.tab=composer.tabs[0];
  h.composers.delivered('Note.md',{text:'Compare',threadId:'b',newThread:true,modelSelection:{instanceId:'codex',model:'astra'}},thread('b'));
  assert.deepEqual(composer.tabs.map(tab=>[tab.text.prompt,tab.destination?.threadId]),[['Compare',undefined],['','b']]);
});
test('a late delivery empties the tab of the message, and shows it in the open composer',()=>{
  const h=store(),composer=h.composers.get('Note.md');let shown=0;composer.view={refresh:()=>{shown++;}};
  composer.tabs=[createTab({target:'new',chosen:true,name:'Sol',text:emptyText('One')}),existing('b',emptyText('Two'))];composer.tab=composer.tabs[0];composer.locked=false;
  h.composers.delivered('Note.md',{text:'Other text',threadId:'x',newThread:true},thread('x'));assert.equal(shown,0);
  h.composers.delivered('Note.md',{text:'One',threadId:'a',newThread:true},thread('a'));assert.deepEqual(composer.tabs.map(tab=>[tab.text.prompt,tab.destination?.threadId,tab.name]),[['','a','Sol'],['Two','b',undefined]]);assert.equal(shown,1);
  h.composers.delivered('Note.md',{text:'Two',threadId:'b',newThread:false},thread('b'));assert.deepEqual(h.texts(),['','']);
  const single=store();single.composers.get('Note.md').tab.text.prompt='Ask';single.composers.delivered('Note.md',{text:'Ask',threadId:'a',newThread:true},thread('a'));assert.deepEqual(single.values,{},'nothing is left to store');
});
test('a message that T3 refused later goes back to its tab, but not over a newer text',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText(),late=(id:string,newThread=true)=>({text:'Compare',threadId:id,newThread,modelSelection:{instanceId:'codex',model:'sol'},workspace:'worktree' as const});
  composer.tabs=[existing('a',text),existing('b',text),existing('c',text)];composer.tab=composer.tabs[0];
  h.composers.undelivered('Note.md',late('a'));assert.deepEqual(composer.tabs.map(tab=>[tab.target,tab.text.prompt]),[['new','Compare'],['existing',''],['existing','']]);assert.deepEqual(composer.tabs[0].overrides,{modelSelection:{instanceId:'codex',model:'sol'},workspace:'worktree'});
  h.composers.undelivered('Note.md',late('b',false));assert.deepEqual(composer.tabs.map(tab=>[tab.target,tab.text.prompt]),[['new','Compare'],['existing','Compare'],['existing','']]);assert.equal(composer.tabs[0].text,composer.tabs[1].text);
  composer.tabs[2].text.prompt='Newer';h.composers.undelivered('Note.md',late('c',false));assert.equal(composer.tabs[2].text.prompt,'Newer');
  h.composers.undelivered('Note.md',late('closed'));assert.deepEqual(h.texts(),['Compare','Compare','Newer'],'its tab was closed, and another tab has the text');
  h.composers.undelivered('Note.md',{...late('closed',false),text:'Only copy',projectKey:'q'});h.composers.undelivered('Note.md',{...late('closed too'),text:'New thread'});
  assert.deepEqual(composer.tabs.slice(3).map(tab=>[tab.text.prompt,tab.target,tab.destination?.threadId,tab.projectKey]),[['Only copy','existing','closed','q'],['New thread','new',undefined,undefined]]);
  const single=store();single.composers.undelivered('Note.md',late('a'));assert.deepEqual(single.texts(),['Compare']);
});

const newTab=(text:ComposerText,projectKey:string,model:string,effort?:string)=>createTab({target:'new',chosen:true,projectKey,text,overrides:{modelSelection:{instanceId:'codex',model,...(effort?{options:[{id:'effort',value:effort}]}:{})}}});
test('a late delivery goes to the tab with the project and the options of the message',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText('Compare');
  composer.tabs=[newTab(text,'p','sol','high'),newTab(text,'q','sol','low'),newTab(text,'q','sol','high')];composer.tab=composer.tabs[0];
  h.composers.delivered('Note.md',{text:'Compare',threadId:'b',projectKey:'q',newThread:true,modelSelection:{instanceId:'codex',model:'sol',options:[{id:'effort',value:'high'}]}},thread('b'));
  assert.deepEqual(composer.tabs.map(tab=>[tab.text.prompt,tab.destination?.threadId]),[['Compare',undefined],['Compare',undefined],['','b']]);
});
test('a late delivery goes to the tab with the workspace of the message',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText('Compare'),tab=(workspace?:'local'|'worktree')=>{const item=newTab(text,'p','sol');item.overrides.workspace=workspace;return item;};
  composer.tabs=[tab(),tab('worktree')];composer.tab=composer.tabs[0];
  h.composers.delivered('Note.md',{text:'Compare',threadId:'b',projectKey:'p',newThread:true,modelSelection:{instanceId:'codex',model:'sol'},workspace:'worktree'},thread('b'));
  assert.deepEqual(composer.tabs.map(tab=>tab.destination?.threadId),[undefined,'b']);
});
test('a late delivery goes to the tab of its thread, and the texts behind the lock stay',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText('Compare');
  composer.tabs=[createTab({target:'default',text,kept:emptyText('Private')}),existing('b',text)];composer.tab=composer.tabs[0];
  h.composers.delivered('Note.md',{text:'Compare',threadId:'b',projectKey:'p',newThread:false},thread('b'));
  assert.deepEqual(composer.tabs.map(tab=>[tab.text.prompt,tab.kept?.prompt,tab.destination?.threadId]),[['Compare','Private',undefined],['',undefined,'b']]);
  const one=store(),{tab}=one.composers.get('Note.md'),send={text:'Compare',threadId:'b',newThread:false};Object.assign(tab,{text:emptyText('Compare'),kept:emptyText('Private')});
  one.composers.delivered('Note.md',send,thread('b'));assert.deepEqual(restoredComposer(one.values[KEY+'Note.md']).tabs.map(tab=>[tab.text.prompt,tab.kept?.prompt]),[['','Private']]);
  Object.assign(tab,{text:emptyText('Compare'),kept:emptyText('Compare')});one.composers.delivered('Note.md',send,thread('b'));assert.deepEqual(one.values,{},'the same words were sent');
});
test('the thread of a new tab never replaces the thread of another one',()=>{
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText('Compare');
  composer.tabs=[{...existing('a',text),chosen:undefined,defaultSelection:{instanceId:'codex',model:'sol'}},createTab({target:'new',chosen:true,text})];composer.tab=composer.tabs[0];
  h.composers.delivered('Note.md',{text:'Compare',threadId:'b',newThread:true,modelSelection:{instanceId:'codex',model:'sol'}},thread('b'));
  assert.deepEqual(composer.tabs.map(tab=>[tab.text.prompt,tab.destination?.threadId]),[['Compare','a'],['','b']]);
});
test('a returned message of a composer without tabs has its thread and model again',()=>{
  const model={instanceId:'codex',model:'sol'},back=(newThread:boolean)=>{const h=store();h.composers.undelivered('Note.md',{text:'Ask',threadId:'x',projectKey:'q',newThread,modelSelection:model});const [tab]=restoredComposer(h.values[KEY+'Note.md']).tabs;return [tab.text.prompt,tab.target,tab.destination?.threadId,tab.projectKey,tab.chosen,tab.overrides.modelSelection];};
  assert.deepEqual(back(true),['Ask','new',undefined,'q',true,model]);assert.deepEqual(back(false),['Ask','existing','x','q',true,model]);
});
test('a tab with other tabs is stored with the usual thread that it showed',()=>{
  const tab=(destination:any)=>createTab({target:'default',text:emptyText('Text'),destination}),stored=(tabs:NoteComposer['tabs'])=>storedComposer(composerWith(tabs))!.tabs.map(item=>[item.target,item.thread?.threadId]);
  const steered={...thread('a'),responseId:'reply'},other=createTab({target:'new',chosen:true,text:emptyText('Other')});
  assert.deepEqual(stored([tab(steered),other]),[['existing','a'],['new',undefined]]);assert.deepEqual(stored([tab({...steered,unavailable:true}),other])[0],['default',undefined]);
  assert.deepEqual(stored([tab({...steered,unavailable:true,waiting:true}),other])[0],['existing','a'],'an open question ends, and the thread stays');
  assert.deepEqual(stored([tab(steered)]),[['default',undefined]],'without other tabs, the note decides');
});
test('a composer for one thread names the composer of its note',()=>{
  const composer=composerWith([existing('a',emptyText('First')),existing('b',emptyText('Second'))],false);
  const view=oneTab(composer);assert.deepEqual([view.source!.composer===composer,view.source!.tab===composer.tab],[true,true]);assert.equal(view.tab.text,composer.tab.text);assert.equal(oneTab(noteComposer()).source,undefined);
});
