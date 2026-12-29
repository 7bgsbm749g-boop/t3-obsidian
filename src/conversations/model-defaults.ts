import {hasControlCharacters,isRecord,records} from '../shared/values';
import {acquireT3UnaryRpc,type T3Api,type T3RpcConnection,type SocketFactory} from '../connection/t3-rpc';

export interface ModelSelection {instanceId:string;model:string;options?:{id:string;value:unknown}[]}
export type RuntimeMode='approval-required'|'auto-accept-edits'|'auto'|'full-access';
/** Where T3 starts a new thread: in the project folder or in a worktree of its own. */
export type WorkspaceMode='local'|'worktree';
export type WorkspaceStrategy={type:'root'}|{type:'worktree';baseRef:string;startFromOrigin:boolean};
export interface NewThreadDefaults {modelSelection:ModelSelection;runtimeMode:RuntimeMode;workspaceStrategy:WorkspaceStrategy}
interface Provider {instanceId:string;enabled:boolean;availability?:string;status:string;models:{slug:string;isDefault?:boolean;isCustom?:boolean}[]}
interface Project {id:string;workspaceRoot?:string;defaultModelSelection?:ModelSelection|null;defaultThreadEnvMode?:'local'|'worktree'|null}

/** Match T3's project override, migration, and provider-picker precedence. */
export function resolveNewThreadModel(config:unknown,project:Project):ModelSelection {
  if(!isRecord(config)||!isRecord(config.settings)||!Object.hasOwn(config.settings,'defaultModelSelection')||!Array.isArray(config.providers))throw Error('T3 did not return its model defaults. Update T3.');
  const settings=config.settings,providers=readProviders(config.providers);
  const storedOverrides=isRecord(settings.projectSettingsOverrides)?settings.projectSettingsOverrides[project.id]:undefined;
  const overrides:Record<string,unknown>={
    ...(!settings.projectSettingsFolded&&project.defaultModelSelection!=null?{defaultModelSelection:project.defaultModelSelection}:{}),
    ...(isRecord(storedOverrides)?storedOverrides:{}),
  };
  let selection:unknown=settings.defaultModelSelection;
  if(Object.hasOwn(overrides,'defaultModelSelection')){
    const override=overrides.defaultModelSelection;
    // A disabled project provider inherits the environment default. An explicit
    // null instead means automatic selection, even when the environment is fixed.
    if(override==null||isRecord(override)&&providers.some(p=>p.instanceId===override.instanceId&&p.enabled))selection=override;
  }
  if(selection!=null&&(!isRecord(selection)||typeof selection.instanceId!=='string'||!selection.instanceId||typeof selection.model!=='string'||!selection.model))throw Error('T3 returned an invalid default model. Choose a default in T3 settings and retry.');
  const selected=selection==null?null:selection as unknown as ModelSelection;
  const available=providers.filter(p=>p.enabled&&p.availability!=='unavailable');
  const requested=available.find(p=>p.instanceId===selected?.instanceId);
  if(requested&&selected)return {...selected,...(selected.options?{options:selected.options.map(option=>({...option}))}:{})};
  const provider=available.find(p=>p.status==='ready')??available.find(p=>p.status!=='error');
  const models=provider?.models??[];
  const model=models.find(m=>m.isDefault&&!m.isCustom)?.slug??models.find(m=>!m.isCustom)?.slug??models[0]?.slug;
  if(!provider||!model)throw Error('No default model is available on this T3 machine. Choose an enabled provider and default model in T3 settings, then retry.');
  return {instanceId:provider.instanceId,model};
}

/** The workspace that T3 has in its settings. It leaves the setting out when nobody made a choice. */
function workspaceSetting(settings:Record<string,unknown>,project:Project):WorkspaceMode|undefined {
  const overrides=isRecord(settings.projectSettingsOverrides)?settings.projectSettingsOverrides[project.id]:undefined;
  const mode=(isRecord(overrides)?overrides.defaultThreadEnvMode:undefined)??(!settings.projectSettingsFolded?project.defaultThreadEnvMode:undefined)??settings.defaultThreadEnvMode??undefined;
  if(mode!==undefined&&mode!=='local'&&mode!=='worktree')throw Error('T3 returned an invalid workspace default. Choose a workspace mode in T3 settings and retry.');
  return mode;
}

/** The text of an optional file. Nothing when it is missing, too long, or not open to this pairing. */
async function readOptionalFile(rpc:T3RpcConnection,cwd:string,relativePath:string):Promise<string|undefined>{
  try{
    const file=await rpc.call('projects.readFile',{cwd,relativePath,allowMissing:true});
    return isRecord(file)&&!file.truncated&&typeof file.contents==='string'?file.contents:undefined;
  }catch(error){
    if(!isRecord(error)||!['ProjectReadFileError','EnvironmentAuthorizationError'].includes(String(error.kind)))throw error;
  }
}

/** The default that a repository has in its t3.json. As in T3, the file can have comments and trailing commas,
 * and a file that is not valid counts as missing. */
function repositoryWorkspace(contents=''):WorkspaceMode|undefined {
  const plain=contents.replace(/^\uFEFF/,'').replace(/("(?:[^"\\]|\\.)*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,(_match,text?:string)=>text??' ')
    .replace(/("(?:[^"\\]|\\.)*")|,(\s*[}\]])/g,(_match,text?:string,end?:string)=>text??end??'');
  let file:unknown;try{file=JSON.parse(plain);}catch{return;}
  const mode=isRecord(file)?file.defaultThreadEnvMode:undefined;
  return mode==='local'||mode==='worktree'?mode:undefined;
}

/** The workspace of a thread without a choice: the settings of T3, then the t3.json of the repository. */
async function defaultWorkspace(rpc:T3RpcConnection,settings:Record<string,unknown>,project:Project,fileRead?:Promise<string|undefined>):Promise<WorkspaceMode>{
  return workspaceSetting(settings,project)??repositoryWorkspace(project.workspaceRoot?await (fileRead??readOptionalFile(rpc,project.workspaceRoot,'t3.json')):undefined)??'local';
}

/** The workspace that a new thread gets without a choice, or nothing where T3 has no choice:
 * only a Git repository can have worktrees. */
export async function readWorkspaceMode(api:T3Api,origin:string,config:unknown,project:Project,makeSocket?:SocketFactory):Promise<WorkspaceMode|undefined>{
  // An older server keeps the project setting in the project, which this read does not have.
  if(!project.workspaceRoot||!isRecord(config)||!isRecord(config.settings)||config.settings.projectSettingsFolded!==true)return;
  const rpc=await acquireT3UnaryRpc(api,origin,makeSocket);
  try{
    const [refs,mode]=await Promise.all([rpc.call('vcs.listRefs',{cwd:project.workspaceRoot,refKind:'local',limit:1}),defaultWorkspace(rpc,config.settings,project)]);
    if(!isRecord(refs)||typeof refs.isRepo!=='boolean')throw Error('T3 did not return the project repository status.');
    return refs.isRepo?mode:undefined;
  }finally{rpc.close();}
}

/** Use the same project/environment access setting as T3's new-thread UI.
 * Older configurations omit this key; T3's own default is Full Access. */
export function resolveNewThreadDefaults(config:unknown,project:Project,workspace?:WorkspaceMode):NewThreadDefaults {
  const modelSelection=resolveNewThreadModel(config,project);
  if(!isRecord(config)||!isRecord(config.settings))throw Error('T3 did not return its model defaults.');
  const overrides=isRecord(config.settings.projectSettingsOverrides)?config.settings.projectSettingsOverrides[project.id]:undefined;
  const projectMode=isRecord(overrides)?overrides.defaultRuntimeMode:undefined;
  const runtimeMode=projectMode!==undefined?projectMode:config.settings.defaultRuntimeMode!==undefined?config.settings.defaultRuntimeMode:'full-access';
  if(typeof runtimeMode!=='string'||!['approval-required','auto-accept-edits','auto','full-access'].includes(runtimeMode))throw Error('T3 returned an invalid access default. Choose an access mode in T3 settings and retry.');
  const workspaceMode=workspace??workspaceSetting(config.settings,project);
  const fromOrigin=config.settings.newWorktreesStartFromOrigin??false;
  if(typeof fromOrigin!=='boolean')throw Error('T3 returned an invalid worktree origin default.');
  return {modelSelection,runtimeMode:runtimeMode as RuntimeMode,workspaceStrategy:workspaceMode==='worktree'?{type:'worktree',baseRef:'HEAD',startFromOrigin:fromOrigin}:{type:'root'}};
}

async function readRepositoryHead(rpc:T3RpcConnection,cwd:string):Promise<string|undefined>{
  const head=(await readOptionalFile(rpc,cwd,'.git/HEAD'))?.trimEnd()??'';
  if(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(head))return 'HEAD';
  // Read only a normal clone's symbolic local branch. Linked worktrees,
  // nested folders and unfamiliar HEAD formats use T3's VCS API.
  const branch=/^ref: refs\/heads\/(.+)$/u.exec(head)?.[1];
  if(branch&&!hasControlCharacters(branch,true)&&!/[ ~^:?*[\\]/u.test(branch)&&!branch.startsWith('-')&&!branch.includes('..')&&!branch.includes('@{'))return branch;
}

export async function readNewThreadDefaults(api:T3Api,origin:string,project:Project,makeSocket?:SocketFactory,readLegacyProject?:()=>Promise<Project>,parallelHead=false,workspace?:WorkspaceMode):Promise<NewThreadDefaults>{
  const rpc=await acquireT3UnaryRpc(api,origin,makeSocket);
  try{
    const configRead=rpc.call('server.getConfig',{});
    // These reads are optional until fresh defaults need them. Start them
    // on the same connection to avoid a second round trip on that path.
    const fileRead=parallelHead&&!workspace&&project.workspaceRoot?readOptionalFile(rpc,project.workspaceRoot,'t3.json'):undefined;
    void fileRead?.catch(()=>{});
    const headRead=parallelHead&&workspace!=='local'&&project.workspaceRoot?readRepositoryHead(rpc,project.workspaceRoot):undefined;
    void headRead?.catch(()=>{});
    const config=await configRead;
    const migrated=isRecord(config)&&isRecord(config.settings)&&config.settings.projectSettingsFolded===true;
    // Current servers migrate aggregate defaults into projectSettingsOverrides.
    if(readLegacyProject&&!migrated)project=await readLegacyProject();
    const defaults=resolveNewThreadDefaults(config,project,workspace??(isRecord(config)&&isRecord(config.settings)?await defaultWorkspace(rpc,config.settings,project,fileRead):undefined));
    if(defaults.workspaceStrategy.type==='worktree'&&project.workspaceRoot){
      const head=migrated&&readLegacyProject?await (headRead??readRepositoryHead(rpc,project.workspaceRoot)):undefined;
      if(head){defaults.workspaceStrategy.baseRef=head;return defaults;}
      const readRefs=(cwd:string)=>rpc.call('vcs.listRefs',{cwd,refKind:'local',limit:1,refresh:true});
      let status=migrated
        ?await readRefs(project.workspaceRoot)
        :await rpc.call('vcs.refreshStatus',{cwd:project.workspaceRoot,localOnly:true});
      // A moved project must not silently become a root launch.
      if(migrated&&readLegacyProject&&isRecord(status)&&status.isRepo===false){
        const current=await readLegacyProject();
        if(current.workspaceRoot&&current.workspaceRoot!==project.workspaceRoot)status=await readRefs(current.workspaceRoot);
      }
      if(!isRecord(status)||typeof status.isRepo!=='boolean')throw Error('T3 did not return the project repository status.');
      // The ref endpoint puts the checked-out local branch first. It reads
      // refs without scanning the worktree or computing changes and upstream status.
      const current=records(status.refs)[0];
      const refName=migrated?(current?.current===true?current.name:undefined):status.refName;
      // Non-repository folders and No project stay in their T3-managed folder.
      if(!status.isRepo&&workspace)throw Error('This project folder is not a Git repository, so T3 cannot make a worktree. Send again to work in the project folder.');
      if(!status.isRepo)defaults.workspaceStrategy={type:'root'};
      else if(migrated&&!Array.isArray(status.refs))throw Error('T3 did not return project refs.');
      else if(typeof refName==='string'&&refName)defaults.workspaceStrategy.baseRef=refName;
    }
    return defaults;
  }
  finally{rpc.close();}
}

function readProviders(value:unknown):Provider[]{
  return records(value).map(provider=>{
    if(typeof provider.instanceId!=='string'||typeof provider.enabled!=='boolean'||typeof provider.status!=='string')throw Error('T3 returned an invalid provider catalog.');
    const models=records(provider.models).map(model=>{
      if(typeof model.slug!=='string')throw Error('T3 returned an invalid model catalog.');
      return {slug:model.slug,isDefault:model.isDefault===true,isCustom:model.isCustom===true};
    });
    return {instanceId:provider.instanceId,enabled:provider.enabled,status:provider.status,availability:typeof provider.availability==='string'?provider.availability:undefined,models};
  });
}
