import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveNewThreadModel,resolveNewThreadDefaults,readNewThreadDefaults,readWorkspaceMode} from '../src/conversations/model-defaults';
import {modelConfig,settingsSocket} from './rpc-fixture';

test('new threads use the configured environment default without adding reasoning options',()=>{
  const config=modelConfig();
  assert.deepEqual(resolveNewThreadModel(config,{id:'p'}),{instanceId:'codex',model:'gpt-5.6-sol'});
  assert.equal(Object.hasOwn(resolveNewThreadModel(config,{id:'p'}),'options'),false);
});

test('project overrides preserve configured reasoning and explicit automatic selection',()=>{
  const config:any=modelConfig();
  const model={instanceId:'codex',model:'project-model',options:[{id:'reasoningEffort',value:'medium'},{id:'fastMode',value:false}]};
  config.settings.projectSettingsOverrides.p={defaultModelSelection:model};
  assert.deepEqual(resolveNewThreadModel(config,{id:'p'}),model);
  config.settings.projectSettingsOverrides.p.defaultModelSelection=null;
  assert.deepEqual(resolveNewThreadModel(config,{id:'p'}),{instanceId:'codex',model:'automatic-model'});
  assert.equal(resolveNewThreadModel(config,{id:'other'}).model,'gpt-5.6-sol');
});

test('legacy project defaults apply only before migration, and resets ignore stale aggregates',()=>{
  const config:any=modelConfig(),project={id:'p',defaultModelSelection:{instanceId:'codex',model:'legacy'}};
  assert.equal(resolveNewThreadModel(config,project).model,'gpt-5.6-sol');
  config.settings.projectSettingsFolded=false;
  assert.equal(resolveNewThreadModel(config,project).model,'legacy');
  config.settings.projectSettingsOverrides.p={defaultModelSelection:null};
  assert.equal(resolveNewThreadModel(config,project).model,'automatic-model');
});

test('disabled project overrides inherit global defaults, unavailable globals use an enabled provider catalog',()=>{
  const config:any=modelConfig();
  config.providers.push({instanceId:'disabled',enabled:false,status:'ready',models:[{slug:'wrong'}]});
  config.settings.projectSettingsOverrides.p={defaultModelSelection:{instanceId:'disabled',model:'wrong',options:[{id:'reasoningEffort',value:'xhigh'}]}};
  assert.equal(resolveNewThreadModel(config,{id:'p'}).model,'gpt-5.6-sol');
  config.providers[0].availability='unavailable';
  config.providers.push({instanceId:'other',enabled:true,status:'ready',models:[{slug:'custom',isCustom:true},{slug:'provider-default',isDefault:true}]});
  assert.deepEqual(resolveNewThreadModel(config,{id:'p'}),{instanceId:'other',model:'provider-default'});
  config.providers[2].status='error';
  assert.throws(()=>resolveNewThreadModel(config,{id:'p'}),/No default model/);
});

test('an explicitly chosen provider is retained during probe errors; missing config never guesses',()=>{
  const config=modelConfig();config.providers[0].status='error';
  assert.equal(resolveNewThreadModel(config,{id:'p'}).model,'gpt-5.6-sol');
  for(const invalid of [undefined,{}, {providers:[],settings:{}}])assert.throws(()=>resolveNewThreadModel(invalid,{id:'p'}),/model defaults/);
});

test('new-thread access follows T3 environment and project defaults independently of model overrides',()=>{
  const config:any=modelConfig();
  for(const mode of ['full-access','approval-required','auto-accept-edits','auto']){
    config.settings.defaultRuntimeMode=mode;
    assert.equal(resolveNewThreadDefaults(config,{id:'p'}).runtimeMode,mode);
    config.settings.projectSettingsOverrides.p={defaultRuntimeMode:'full-access',defaultModelSelection:{instanceId:'codex',model:'project-model'}};
    const defaults=resolveNewThreadDefaults(config,{id:'p'});
    assert.equal(defaults.runtimeMode,'full-access');assert.equal(defaults.modelSelection.model,'project-model');
    assert.equal(resolveNewThreadDefaults(config,{id:'other'}).runtimeMode,mode);
    delete config.settings.projectSettingsOverrides.p;
  }
  delete config.settings.defaultRuntimeMode;
  assert.equal(resolveNewThreadDefaults(config,{id:'p'}).runtimeMode,'full-access','Older settings retain T3\'s Full Access default');
  config.settings.defaultRuntimeMode='auto';config.settings.projectSettingsOverrides.p={defaultRuntimeMode:undefined};
  assert.equal(resolveNewThreadDefaults(config,{id:'p'}).runtimeMode,'auto');
  delete config.settings.projectSettingsOverrides.p;
  config.settings.defaultRuntimeMode='invalid';
  assert.throws(()=>resolveNewThreadDefaults(config,{id:'p'}),/invalid access default/);
  config.settings.defaultRuntimeMode='full-access';config.settings.projectSettingsOverrides.p={defaultRuntimeMode:null};
  assert.throws(()=>resolveNewThreadDefaults(config,{id:'p'}),/invalid access default/);
});

test('authenticated thread defaults share one config snapshot and close on invalid access settings',async()=>{
  for(const invalid of [false,true]){
    let closed=false,reads=0;const config:any=modelConfig();
    config.settings.projectSettingsOverrides.p={defaultRuntimeMode:invalid?'invalid':'auto'};
    const Socket=settingsSocket(()=>config,()=>reads++);
    class TrackedSocket extends Socket {close(){closed=true;super.close();}}
    const api=async()=>({ticket:'ephemeral'});
    const result=readNewThreadDefaults(api,'https://selected.example',{id:'p'},url=>new TrackedSocket(url) as any);
    if(invalid)await assert.rejects(result,/invalid access default/);else assert.deepEqual(await result,{modelSelection:config.settings.defaultModelSelection,runtimeMode:'auto',workspaceStrategy:{type:'root'}});
    assert.equal(reads,1);assert.equal(closed,true);
  }
});

test('workspace defaults inherit environment and project settings without changing access',()=>{
 const config:any=modelConfig();
 config.settings.defaultThreadEnvMode='worktree';config.settings.newWorktreesStartFromOrigin=true;
 assert.deepEqual(resolveNewThreadDefaults(config,{id:'p'}).workspaceStrategy,{type:'worktree',baseRef:'HEAD',startFromOrigin:true});
 config.settings.projectSettingsOverrides.p={defaultThreadEnvMode:'local'};
 assert.deepEqual(resolveNewThreadDefaults(config,{id:'p'}).workspaceStrategy,{type:'root'});
 config.settings.projectSettingsOverrides.p={defaultThreadEnvMode:null};
 assert.equal(resolveNewThreadDefaults(config,{id:'p'}).workspaceStrategy?.type,'worktree');
 assert.equal(resolveNewThreadDefaults(config,{id:'other',defaultThreadEnvMode:'local'}).workspaceStrategy?.type,'worktree');
 config.settings.projectSettingsFolded=false;
 assert.deepEqual(resolveNewThreadDefaults(config,{id:'other',defaultThreadEnvMode:'local'}).workspaceStrategy,{type:'root'});
 config.settings.defaultThreadEnvMode='invalid';
 assert.throws(()=>resolveNewThreadDefaults(config,{id:'p'}),/invalid workspace default/);
});

test('workspace preparation uses the repository branch and keeps non-repository projects local',async()=>{
 for(const [isRepo,current] of [[true,true],[true,false],[false,false]]){
  const config:any=modelConfig();config.settings.defaultThreadEnvMode='worktree';
  const Socket=settingsSocket(()=>config,undefined,(tag,payload)=>{
   assert.equal(tag,'vcs.listRefs');assert.deepEqual(payload,{cwd:'/project',refKind:'local',limit:1,refresh:true});
   return {isRepo,refs:isRepo?[{name:'topic',current}]:[]};
  });
  const api:any=async()=>({ticket:'test'});
  const defaults=await readNewThreadDefaults(api,'https://t3.example',{id:'p',workspaceRoot:'/project'},url=>new Socket(url) as any);
  assert.deepEqual(defaults.workspaceStrategy,isRepo?{type:'worktree',baseRef:current?'topic':'HEAD',startFromOrigin:false}:{type:'root'});
 }
});

const workspaceApi:any=async()=>({ticket:'test'});
const workspaceSocket=(config:any,isRepo:boolean,calls:string[]=[],file='')=>{
 const Socket=settingsSocket(()=>config,undefined,(tag,payload)=>{calls.push(payload.relativePath??tag);assert.equal(payload.cwd,'/project');return tag==='projects.readFile'?{contents:'ref: refs/heads/topic\n'}:{isRepo,refs:isRepo?[{name:'topic',current:true}]:[]};},()=>{calls.push('t3.json');return file;});
 return (url:string)=>new Socket(url) as any;
};
test('a chosen workspace replaces the default of T3 in both directions',async()=>{
 for(const [setting,choice] of [['worktree','local'],['local','worktree']] as const){
  const config:any=modelConfig(),calls:string[]=[];config.settings.defaultThreadEnvMode=setting;
  const defaults=await readNewThreadDefaults(workspaceApi,'https://t3.example',{id:'p',workspaceRoot:'/project'},workspaceSocket(config,true,calls),async()=>({id:'p'}),true,choice);
  assert.deepEqual(defaults.workspaceStrategy,choice==='local'?{type:'root'}:{type:'worktree',baseRef:'topic',startFromOrigin:false});
  assert.deepEqual(calls,choice==='local'?[]:['.git/HEAD'],'the project folder needs no branch');
 }
});
test('a chosen worktree never becomes a thread in the project folder',async()=>{
 await assert.rejects(readNewThreadDefaults(workspaceApi,'https://t3.example',{id:'p',workspaceRoot:'/project'},workspaceSocket(modelConfig(),false),undefined,false,'worktree'),/not a Git repository/);
});
test('the t3.json of a repository decides when nobody set the workspace in T3',async()=>{
 const config:any=modelConfig(),project={id:'p',workspaceRoot:'/project'};delete config.settings.defaultThreadEnvMode;
 const read=async(file:string,calls:string[]=[])=>[await readWorkspaceMode(workspaceApi,'https://t3.example',config,project,workspaceSocket(config,true,[],file)),(await readNewThreadDefaults(workspaceApi,'https://t3.example',project,workspaceSocket(config,true,calls,file),async()=>project,true)).workspaceStrategy.type];
 const worktree=['worktree','worktree'],folder=['local','root'],calls:string[]=[];
 assert.deepEqual(await read('{"defaultThreadEnvMode":"worktree"}',calls),worktree);assert.deepEqual(calls.sort(),['.git/HEAD','t3.json'],'both are read once');
 assert.deepEqual(await read('\uFEFF{\n // "https://example.com", a comment\n "iconPath":"a//b.svg", /* one, } */ "defaultThreadEnvMode":"worktree",\n}'),worktree,'comments and trailing commas');
 for(const file of ['','{"defaultThreadEnvMode":"local"}','{"defaultThreadEnvMode":"other"}','{"iconPath":"a.svg"}','not JSON','null'])assert.deepEqual(await read(file),folder,file);
 for(const value of ['local','worktree']){config.settings.defaultThreadEnvMode=value;assert.deepEqual(await read(`{"defaultThreadEnvMode":"${value==='local'?'worktree':'local'}"}`),value==='local'?folder:worktree,'the setting of T3 comes first');}
});
test('a t3.json that this device may not read counts as missing, and a lost connection does not',async()=>{
 const config:any=modelConfig(),project={id:'p',workspaceRoot:'/project'};delete config.settings.defaultThreadEnvMode;
 const socket=(error:unknown)=>{const Socket=settingsSocket(()=>config,undefined,()=>({isRepo:true,refs:[{name:'topic',current:true}]}),()=>{throw error;});return (url:string)=>new Socket(url) as any;};
 const read=(error:unknown)=>readWorkspaceMode(workspaceApi,'https://t3.example',config,project,socket(error));
 assert.equal(await read(Object.assign(Error('No access'),{kind:'EnvironmentAuthorizationError'})),'local');await assert.rejects(read(Error('Synthetic loss')));
});
test('the composer gets the workspace default of a repository, and no choice for another folder',async()=>{
 const config:any=modelConfig(),read=(isRepo:boolean,calls:string[]=[])=>readWorkspaceMode(workspaceApi,'https://t3.example',config,{id:'p',workspaceRoot:'/project'},workspaceSocket(config,isRepo,calls));
 assert.equal(await read(true),'local');
 config.settings.defaultThreadEnvMode='worktree';assert.equal(await read(true),'worktree');assert.equal(await read(false),undefined);
 config.settings.projectSettingsOverrides.p={defaultThreadEnvMode:'local'};assert.equal(await read(true),'local');
 // The project of an older server can have a setting that this read does not see.
 const calls:string[]=[];config.settings.projectSettingsFolded=false;assert.equal(await read(true,calls),undefined);assert.deepEqual(calls,[]);
});
