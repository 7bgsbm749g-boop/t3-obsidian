import {isRecord as object} from '../shared/values';

/** Sync status is diagnostic evidence only, never final-save permission. */
export function localSyncEvidence(app:unknown){
  try{
    if(!object(app)||!object(app.internalPlugins))return {provider:'external-or-none'};
    const plugins=app.internalPlugins,registered=object(plugins.plugins)&&object(plugins.plugins.sync)?plugins.plugins.sync:undefined;
    const sync=typeof plugins.getEnabledPluginById==='function'?Reflect.apply(plugins.getEnabledPluginById,plugins,['sync']) as unknown:registered?.enabled?registered.instance:undefined;
    if(!object(sync)||!sync.vaultId)return {provider:'external-or-none'};
    return {provider:'obsidian-core',status:typeof sync.getStatus==='function'?Reflect.apply(sync.getStatus,sync,[]) as unknown:undefined};
  }catch{return {provider:'unknown'};}
}
