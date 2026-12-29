import {installDomFactories} from './dom-factories';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {createRequire} from 'node:module';
import {EditorState} from '@codemirror/state';
import {questionUrl,pendingQuestions} from '../src/interaction/questions';
import {questionBlock} from './question-block';
import {projectResponses,responseAnchor} from '../src/responses/native-response-projection';

class Element {
  children:Element[]=[];textContent='';value='';checked=false;disabled=false;hidden=false;name='';type='';selectionStart=0;dataset:Record<string,string>={};onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;onfocus?:()=>void;
  constructor(public tag='div',options:any={}){this.textContent=options.text??'';this.type=options.type??'';}
  closest(){return null;}
  focus(){}
  click(){this.checked=this.type==='checkbox'?!this.checked:true;this.onchange?.();this.onclick?.();}
  addClass(){} addEventListener(){} empty(){this.children=[];}replaceChildren(){this.children=[];}
  createEl(tag:string,options?:any){const child=new Element(tag,options);this.children.push(child);return child;}
  createDiv(options?:any){return this.createEl('div',options);}
  querySelectorAll(selector:string):Element[]{return this.children.flatMap(child=>[...(selector.split(',').includes(child.tag)?[child]:[]),...child.querySelectorAll(selector)]);}createSpan(options:any={}){return Reflect.apply(this.createEl,this,['span',options]);}
}
const target={environmentId:'environment',threadId:'thread',requestId:'request'};
async function harness(){
  const result=await build({stdin:{contents:"export * from './src/interaction/question-ui'; export * from './src/interaction/question-controller';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
  const module={exports:{} as any},realRequire=createRequire(import.meta.url);
  runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{}:realRequire(id),document:{createElement:(tag:string)=>new Element(tag)},console,setTimeout,clearTimeout});
  const activities:any[]=[{id:'opened',kind:'user-input.requested',summary:'Question',turnId:'turn',payload:{requestId:'request',responseMode:'message',questions:[
    {id:'choice',header:'Choice',question:'Which one?',options:[{label:'First',description:'First description',value:'native-first'},{label:'Second',description:'Second description'}]},
    {id:'multi',header:'Multiple',question:'Which ones?',multiSelect:true,options:[{label:'A',description:'A description'},{label:'B',description:'B description'}]},
    {id:'text',header:'Text',question:'Details?',options:[]},
  ]}}];
  const sent:any[]=[],saved:any[]=[];
  const controller=new module.exports.QuestionController(async()=>({api:async(_path:string,payload?:any)=>{if(payload){sent.push(payload);return {};}return {thread:{id:'thread',activities}};}}),{load:()=>[],save:(records:any)=>{saved.push(JSON.parse(JSON.stringify(records)));}},()=> 'command');
  await controller.refresh([target]);
  return {controller,sent,saved,activities,module};
}

test('Dismiss hides the whole question in native projection and source mode before remote reads finish',async()=>{
  const h=await harness(),section=questionBlock(pendingQuestions(h.activities)[0],target),id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const projection=projectResponses('Before\n'+responseAnchor(id)+'\nAfter',[{id,body:'> Retained answer\n\n'+section}]);
  const extension=h.module.exports.questionEditorExtension(h.controller,()=>{}),field=extension[2];
  let state=EditorState.create({doc:projection.display,extensions:[field]}),reads=0;
  const subscription=extension[3].create({dispatch:(spec:any)=>{state=state.update(spec).state;}});
  h.controller.access=()=>{reads++;return new Promise(()=>{});};
  assert.equal(state.field<any>(field).size,0);
  void h.controller.submit(target,true);
  assert.equal(h.controller.isDismissed(target),true);assert.equal(state.field<any>(field).size,1);
  const hidden:string[]=[];state.field<any>(field).between(0,state.doc.length,(from:number,to:number)=>hidden.push(state.doc.sliceString(from,to)));assert.deepEqual(hidden,[section]);
  assert.equal(state.doc.toString(),projection.display,'Keep saved anchors and live writer hashes intact');
  state=state.update({changes:{from:0,insert:'New outside edit\n'}}).state;assert.equal(state.field<any>(field).size,1,'A new projection cannot restore dismissed controls');
  assert.ok(h.saved.at(-1)[0].dismissed);assert.equal(h.sent.length,0);
  await new Promise(resolve=>setTimeout(resolve,0));assert.equal(reads,1);subscription.destroy();h.controller.dispose();
});

test('Live Preview replaces only question links with answer controls and leaves source mode readable',async()=>{
  const h=await harness(),text=`Before\n> [Answer](${questionUrl(target)})\nAfter`;
  const extension=h.module.exports.questionEditorExtension(h.controller,()=>{}),plugin=extension[0];
  const view=(live:boolean)=>({state:EditorState.create({doc:text}),contentDOM:{closest:()=>({classList:{contains:()=>live}})}});
  const instance=plugin.create(view(true));const ranges:string[]=[];instance.decorations.between(0,text.length,(from:number,to:number)=>{ranges.push(text.slice(from,to));});
  assert.deepEqual(ranges,[`[Answer](${questionUrl(target)})`]);assert.equal(plugin.create(view(false)).decorations.size,0);
  h.controller.dispose();
});

test('ordinary typing maps dismissed ranges and status updates do not send editor transactions',async()=>{
  const h=await harness();
  const section=questionBlock(pendingQuestions(h.activities)[0],target),extension=h.module.exports.questionEditorExtension(h.controller,()=>{}),field=extension[2];
  let state=EditorState.create({doc:'Synthetic prose '.repeat(30000)+'\n'+section,extensions:[field]}),updates=0;
  const subscription=extension[3].create({dispatch:(spec:any)=>{updates++;state=state.update(spec).state;}});
  h.controller.record(target).dismissed=true;
  await h.controller.refresh([target]);assert.equal(updates,1);assert.equal(state.field<any>(field).size,1);
  for(let i=0;i<20;i++)state=state.update({changes:{from:100,insert:'x'}}).state;
  const ranges:string[]=[];state.field<any>(field).between(0,state.doc.length,(from:number,to:number)=>ranges.push(state.doc.sliceString(from,to)));assert.deepEqual(ranges,[section]);
  await h.controller.refresh([target]);assert.equal(updates,1,'no dismissal changes, no editor transaction');
  subscription.destroy();h.controller.dispose();
});

test('confirmed answers hide the complete generated question while an acknowledgement keeps it visible',async()=>{
  const h=await harness(),section=questionBlock(pendingQuestions(h.activities)[0],target),extension=h.module.exports.questionEditorExtension(h.controller,()=>{}),field=extension[2];
  let state=EditorState.create({doc:'Before\n\n'+section+'\n\nAfter',extensions:[field]});const subscription=extension[3].create({dispatch:(spec:any)=>{state=state.update(spec).state;}});
  for(const question of h.controller.view(target).request.questions)h.controller.draft(target,question.id,{text:'Yes'});await h.controller.submit(target);assert.equal(state.field<any>(field).size,0);
  h.activities.push({id:'answered',kind:'user-input.resolved',payload:{requestId:'request',answers:{text:'Yes'}}});await h.controller.refresh([target]);
  assert.equal(state.field<any>(field).size,1);assert.equal(state.doc.toString().includes(section),true);subscription.destroy();h.controller.dispose();
});

test('native HTML question links become tracked controls and mismatched targets stay untouched',async()=>{
  const h=await harness();let bound:any,opens=0;
  const token=questionUrl(target).slice('t3-question:'.length),row={hidden:false,getAttribute:()=>token};
  const link={getAttribute:()=>questionUrl(target),closest:()=>row,replaceWith:(button:any)=>{bound=button;bound.isConnected=true;bound.closest=()=>row;}};
  const other={...link,closest:()=>({getAttribute:()=>encodeURIComponent(JSON.stringify({...target,requestId:'other'}))}),replaceWith:()=>{throw Error('A mismatched row must not be bound');}};
  const dispose=h.module.exports.installQuestionLinks(installDomFactories({querySelectorAll:()=>[link,other],createElement:(tag:string)=>new Element(tag)}),h.controller,()=>opens++);
  assert.ok(bound);assert.equal(bound.disabled,false);assert.equal(h.controller.watchedTargets().filter((item:any)=>item.requestId==='request').length,1);
  h.activities.push({id:'answered',kind:'user-input.resolved',payload:{requestId:'request',answers:{text:'Yes'}}});await h.controller.refresh([target]);assert.equal(row.hidden,true);assert.equal(bound.disabled,true);assert.equal(opens,0);
  dispose();h.controller.dispose();
});
