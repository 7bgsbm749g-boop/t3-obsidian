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
const composerWith=(tabs:NoteComposer['tabs'],locked=true):NoteComposer=>({tabs,tab:tabs[0],locked});

test('a composer comes back with its tabs, open tab, lock and shared texts',()=>{
  const shared=emptyText('Same'),composer=composerWith([existing('a',shared),createTab({target:'new',projectKey:'q',chosen:true,name:'Sol',text:shared,overrides:{interactionMode:'plan',modelSelection:{instanceId:'codex',model:'sol'}}}),createTab({target:'new',chosen:true,text:emptyText('Refused')})]);
  composer.tab=composer.tabs[1];
  const back=restoredComposer(JSON.parse(JSON.stringify(storedComposer(composer))));
  assert.deepEqual(back.tabs.map(tab=>[tab.text.prompt,tab.target,tab.projectKey,tab.destination?.threadId,tab.name]),[['Same','existing','p','a',undefined],['Same','new','q',undefined,'Sol'],['Refused','new',undefined,undefined,undefined]]);
  assert.equal(back.tabs.indexOf(back.tab),1);assert.deepEqual(back.tab.overrides,{interactionMode:'plan',modelSelection:{instanceId:'codex',model:'sol'}});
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
test('a composer for one thread shares the text of the open tab',()=>{
  const composer=composerWith([existing('a',emptyText('First')),existing('b',emptyText('Second'))],false);composer.tab=composer.tabs[1];
  const one=oneTab(composer);assert.deepEqual(one.tabs.map(tab=>[tab.text.prompt,tab.target]),[['Second','default']]);one.tab.text.prompt='Edited';
  assert.deepEqual(composer.tabs.map(tab=>tab.text.prompt),['First','Edited']);const single=noteComposer('Only');assert.equal(oneTab(single),single);
});
test('a composer follows its note and ends with it',()=>{
  const h=store();h.composers.get('A.md').tab.text.prompt='Text';h.composers.save('A.md');h.values[KEY+'B.md']={tabs:[{text:'Not opened yet',target:'default'}],open:0,locked:true};
  h.composers.move('A.md','Folder/A.md');h.composers.move('B.md','Folder/B.md');h.composers.move('A.md','Folder/A.md');
  assert.deepEqual(Object.keys(h.values).sort(),[KEY+'Folder/A.md',KEY+'Folder/B.md']);assert.deepEqual(h.texts('Folder/A.md'),['Text']);assert.deepEqual(h.texts('Folder/B.md'),['Not opened yet']);assert.deepEqual(h.texts('A.md'),['']);
  h.composers.delete('Folder/A.md');assert.deepEqual(Object.keys(h.values),[KEY+'Folder/B.md']);assert.deepEqual(h.texts('Folder/A.md'),['']);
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
  const h=store(),composer=h.composers.get('Note.md'),text=emptyText(),late=(id:string,newThread=true)=>({text:'Compare',threadId:id,newThread,modelSelection:{instanceId:'codex',model:'sol'}});
  composer.tabs=[existing('a',text),existing('b',text),existing('c',text)];composer.tab=composer.tabs[0];
  h.composers.undelivered('Note.md',late('a'));assert.deepEqual(composer.tabs.map(tab=>[tab.target,tab.text.prompt]),[['new','Compare'],['existing',''],['existing','']]);assert.deepEqual(composer.tabs[0].overrides.modelSelection,{instanceId:'codex',model:'sol'});
  h.composers.undelivered('Note.md',late('b',false));assert.deepEqual(composer.tabs.map(tab=>[tab.target,tab.text.prompt]),[['new','Compare'],['existing','Compare'],['existing','']]);assert.equal(composer.tabs[0].text,composer.tabs[1].text);
  composer.tabs[2].text.prompt='Newer';h.composers.undelivered('Note.md',late('c',false));assert.equal(composer.tabs[2].text.prompt,'Newer');
  h.composers.undelivered('Note.md',late('closed'));assert.deepEqual(h.texts(),['Compare','Compare','Newer'],'its tab was closed');
  const single=store();single.composers.undelivered('Note.md',late('a'));assert.deepEqual(single.texts(),['Compare']);
});
