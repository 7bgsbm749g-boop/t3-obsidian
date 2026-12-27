import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveJobOptions} from '../src/conversations/job-options';
test('explicit false wins and legacy retention normalizes only new resolved jobs',()=>{
  const defaults={enabled:true,keepIntermediate:true};
  assert.deepEqual(resolveJobOptions(defaults,{inline:{enabled:false}}),{version:1,inline:{enabled:false,intermediateMode:'collapse',finalAnswerFormat:'raw-markdown'}});
  assert.deepEqual(defaults,{enabled:true,keepIntermediate:true});
});

for(const mode of ['remove','keep','collapse'] as const)test(`new jobs use the progress box despite saved ${mode} preferences`,()=>{
  const saved={enabled:true,intermediateMode:mode};
  assert.equal(resolveJobOptions(saved).inline.intermediateMode,'collapse');
});

for(const format of [undefined,'formatted','raw-markdown'] as const)test(`new jobs use T3 unquoted Markdown despite saved ${format} preferences`,()=>{
  const saved={enabled:true,finalAnswerFormat:format};
  assert.equal(resolveJobOptions(saved).inline.finalAnswerFormat,'raw-markdown');
});

test('model selections are frozen with the resolved job without mutating the composer draft',()=>{
 const draft={modelSelection:{instanceId:'p',model:'m',options:[{id:'effort',value:'high'}]}};
 const resolved=resolveJobOptions({enabled:true},draft);draft.modelSelection.options[0].value='low';
 assert.equal(resolved.modelSelection?.options?.[0].value,'high');
});

test('inlineNote option is preserved only when enabled',()=>{
 assert.equal(resolveJobOptions({enabled:true}).inlineNote,undefined);
 assert.equal(resolveJobOptions({enabled:true},{inlineNote:false,inlineUserPrompt:'Ask'}).inlineNote,undefined);
 assert.equal(resolveJobOptions({enabled:true},{inlineNote:false,inlineUserPrompt:'Ask'}).inlineUserPrompt,undefined);
 assert.equal(resolveJobOptions({enabled:true},{inlineNote:true}).inlineNote,true);
 assert.equal(resolveJobOptions({enabled:true},{inlineNote:true,inlineUserPrompt:'   '}).inlineUserPrompt,undefined);
 assert.equal(resolveJobOptions({enabled:true},{inlineNote:true,inlineUserPrompt:'Ask'}).inlineUserPrompt,'Ask');
});

test('composer catalogs mark unavailable models so sends can expose only available models and advertised options',async()=>{
 const {composerModels,composerModelLabel}=await import('../src/conversations/composer-models');
 const catalog=composerModels({providers:[{enabled:false,instanceId:'disabled',models:[{slug:'wrong'}]},{enabled:true,availability:'unavailable',instanceId:'offline',models:[{slug:'wrong'}]},{enabled:true,instanceId:'active',displayName:'Provider',slashCommands:[{name:'compact'},{name:'usage-limits'}],models:[{slug:'model',shortName:'Model',capabilities:{optionDescriptors:[{id:'reasoningEffort',label:'Effort',role:'reasoning',type:'select',options:[{id:'high',label:'High'}]}]}}]}]});
 assert.equal(catalog.find(model=>model.selection.instanceId==='offline')?.disabled,true);const models=catalog.filter(model=>!model.disabled);
 assert.deepEqual(models[0].commands.map(command=>command.name),['compact']);assert.equal(models.length,1);assert.equal(models[0].selection.instanceId,'active');assert.equal(models[0].options[0].options[0].id,'high');
 assert.equal(composerModelLabel({...models[0].selection,options:[{id:'reasoningEffort',value:'high'}]},models),'Model High');
});
