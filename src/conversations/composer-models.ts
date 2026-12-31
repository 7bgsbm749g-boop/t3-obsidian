import {isRecord,records} from '../shared/values';
import {acquireT3UnaryRpc,type T3Api} from '../connection/t3-rpc';
import type {ModelSelection,RuntimeMode} from './model-defaults';
export interface ComposerOption {id:string;label:string;type:'select'|'boolean';role?:string;currentValue?:string|boolean;options:{id:string;label:string;isDefault?:boolean}[]}
export interface ComposerModel {selection:ModelSelection;label:string;provider:string;driver?:string;isLegacy?:boolean;isFavorite?:boolean;disabled?:boolean;options:ComposerOption[];runtimeModes:RuntimeMode[];plan:boolean;commands:{name:string;description?:string}[];skills:{name:string;path:string;description?:string;displayName?:string;scope?:string}[]}
export interface ComposerSettings {modelSelection?:ModelSelection;runtimeMode?:RuntimeMode;interactionMode?:'default'|'plan'}
const modes:RuntimeMode[]=['approval-required','auto-accept-edits','auto','full-access'];
/** T3 only refreshes on picker open when catalog-only refresh is supported.
 * A failed background refresh must not hide a usable existing catalog. */
export async function readComposerModels(rpc:{call(method:string,input:Record<string,unknown>):Promise<unknown>},cwd?:string,refresh=false):Promise<ComposerModel[]>{
 let config=await rpc.call('server.getConfig',{});
 if(refresh&&isRecord(config)&&isRecord(config.environment)&&isRecord(config.environment.capabilities)&&config.environment.capabilities.modelCatalogRefresh===true){
  try{await rpc.call('server.refreshProviders',{modelCatalogOnly:true});config=await rpc.call('server.getConfig',{});}catch{/* Keep the last server catalog, as T3 does when its background refresh fails. */}
 }
 return composerModels(config,cwd);
}
export async function searchWorkspaceFiles(access:{api:T3Api;origin:string},cwd:string,query:string):Promise<string[]>{
 const rpc=await acquireT3UnaryRpc(access.api,access.origin);
 try{const result=await rpc.call('projects.searchEntries',{cwd,query:query.slice(0,256),limit:100,kind:'file'});return isRecord(result)?records(result.entries).flatMap(row=>typeof row.path==='string'?[row.path]:[]):[];}finally{rpc.close();}
}
/** Only server-advertised model capabilities become controls. No invented
 * effort values, provider IDs, skills, or permission modes. The T3-only usage
 * panel is not a provider command and is not offered without that UI. */
export function composerModels(config:unknown,cwd?:string):ComposerModel[]{
 if(!isRecord(config)||!Array.isArray(config.providers))throw Error('T3 did not return a provider catalog.');
 return records(config.providers).filter(provider=>provider.enabled).flatMap(provider=>{
  if(typeof provider.instanceId!=='string')return [];
  const workspace=records(provider.workspaceSnapshots).find(row=>row.cwd===cwd),commands=records(workspace?.slashCommands??provider.slashCommands),skills=records(workspace?.skills??provider.skills);
  return records(provider.models).flatMap(model=>{
   if(typeof model.slug!=='string')return [];
   const descriptors=records((isRecord(model.capabilities)?model.capabilities.optionDescriptors:undefined)??workspace?.optionDescriptors??provider.optionDescriptors);
   const settings=isRecord(config.settings)?config.settings:{},preferences=isRecord(settings.providerModelPreferences)?settings.providerModelPreferences[provider.instanceId as string]:undefined;
   if(isRecord(preferences)&&Array.isArray(preferences.hiddenModels)&&preferences.hiddenModels.includes(model.slug))return [];
   const options=descriptors.flatMap((option):ComposerOption[]=>typeof option.id==='string'&&typeof option.label==='string'&&(option.type==='select'||option.type==='boolean')?[{id:option.id,label:option.label,type:option.type,role:typeof option.role==='string'?option.role:undefined,currentValue:typeof option.currentValue==='string'||typeof option.currentValue==='boolean'?option.currentValue:undefined,options:records(option.options).flatMap(choice=>typeof choice.id==='string'&&typeof choice.label==='string'?[{id:choice.id,label:choice.label,isDefault:choice.isDefault===true}]:[])}]:[]);
   return [{isLegacy:model.isLegacy===true,isFavorite:records(settings.favorites).some(favorite=>favorite.provider===provider.instanceId&&favorite.model===model.slug),disabled:provider.availability==='unavailable'||provider.status==='error'||provider.status==='disabled'||model.isUnavailable===true,selection:{instanceId:provider.instanceId as string,model:model.slug},label:typeof model.shortName==='string'?model.shortName:typeof model.name==='string'?model.name:model.slug,driver:typeof provider.driver==='string'?provider.driver:undefined,provider:typeof provider.displayName==='string'?provider.displayName:String(provider.driver??provider.instanceId),options,runtimeModes:Array.isArray(provider.supportedRuntimeModes)?provider.supportedRuntimeModes.filter((mode):mode is RuntimeMode=>modes.includes(mode as RuntimeMode)):modes,plan:provider.showInteractionModeToggle===true,commands:commands.flatMap(row=>typeof row.name==='string'&&row.name!=='usage-limits'?[{name:row.name,description:typeof row.description==='string'?row.description:undefined}]:[]),skills:skills.flatMap(row=>row.enabled&&row.userInvocable!==false&&typeof row.name==='string'&&typeof row.path==='string'?[{name:row.name,path:row.path,...(typeof row.shortDescription==='string'?{description:row.shortDescription}:typeof row.description==='string'?{description:row.description}:{}),...(typeof row.displayName==='string'?{displayName:row.displayName}:{}),...(typeof row.scope==='string'?{scope:row.scope}:{})}]:[])}];
  });
 });
}
export const composerModel=(models:ComposerModel[],selection?:ModelSelection)=>models.find(model=>model.selection.instanceId===selection?.instanceId&&model.selection.model===selection?.model);
export const isReasoning=(option:ComposerOption)=>option.role==='reasoning'||/effort|reasoning|thought|thinking/i.test(option.id)||option.id==='variant';
export function composerModelLabel(selection:ModelSelection|undefined,models:ComposerModel[]):string {
 if(!selection)return 'Choose model';const model=composerModel(models,selection);
 const reasoning=model?.options.filter(option=>option.type==='select'&&isReasoning(option))??[];
 const labels=reasoning.flatMap(option=>{const raw=selection.options?.find(value=>value.id===option.id)?.value;const value=(typeof raw==='string'||typeof raw==='boolean'?raw:undefined)??option.currentValue??option.options.find(choice=>choice.isDefault)?.id;return value===undefined?[]:[option.options.find(choice=>choice.id===value)?.label??String(value)];});
 if(!model)for(const value of selection.options??[])if(typeof value.value==='string'&&(/effort|reasoning|thought|thinking/i.test(value.id)||value.id==='variant'))labels.push(value.value);
 return [model?.label??selection.model,...labels].join(' ');
}

export function readComposerSettings(value:unknown):ComposerSettings {
 if(!isRecord(value))return {};const result:ComposerSettings={};
 const model=value.modelSelection;
 if(isRecord(model)&&typeof model.instanceId==='string'&&model.instanceId&&typeof model.model==='string'&&model.model){result.modelSelection={instanceId:model.instanceId,model:model.model,...(Array.isArray(model.options)?{options:records(model.options).flatMap(option=>typeof option.id==='string'&&(typeof option.value==='string'||typeof option.value==='boolean')?[{id:option.id,value:option.value}]:[])}:{})};}
 if(modes.includes(value.runtimeMode as RuntimeMode))result.runtimeMode=value.runtimeMode as RuntimeMode;
 if(value.interactionMode==='plan'||value.interactionMode==='default')result.interactionMode=value.interactionMode;
 return result;
}
