import {createRequire} from 'node:module';
const hostRequire=createRequire(import.meta.url);
const hostEditor=/^(?:@codemirror|@lezer)\//;
import {parseHTML} from 'linkedom';
import {installDomFactories} from './dom-factories';
import {runInNewContext as run,type Context,type RunningCodeInNewContextOptions} from 'node:vm';
const none=()=>{},completed=new WeakSet<object>();
const fill=(target:any,members:Record<string,unknown>)=>{for(const [name,value] of Object.entries(members))if(!(name in target))target[name]=value;};
/** Give a started plugin the host members that every Obsidian version has. */
function completeHost(api:any,context:Context){
  const window=context.window??={};
  fill(window,{addEventListener:none,removeEventListener:none,setInterval:()=>0,clearInterval:none});
  fill(context,{MutationObserver:class{observe(){}disconnect(){}}});
  if(context.document&&!context.document.body){const {document}=parseHTML('<html><head></head><body></body></html>');installDomFactories(document);context.document=context.activeDocument=document;}
  api.MarkdownView??=class{};
  api.Plugin=class extends api.Plugin{
    constructor(...args:unknown[]){
      super(...args);
      const host=this as any;if(!host.app)return;
      for(const name of ['registerDomEvent','registerView','registerEditorExtension','registerMarkdownPostProcessor','registerMarkdownCodeBlockProcessor','registerInterval'])fill(host,{[name]:none});
      host.app.vault??={};host.app.metadataCache??={};
      fill(host.app.vault,{on:none,adapter:{}});fill(host.app.metadataCache,{getFirstLinkpathDest:()=>null});fill(host.app.workspace,{offref:none,iterateAllLeaves:none});
    }
  };
}
/** Obsidian exposes activeDocument alongside document. Source modules can
 * therefore use its public pop-out API in the same small VM fixtures. */
export function runInNewContext(code:string,context:Context={},options?:RunningCodeInNewContextOptions){
  // Standard browser API used by connection owners at plugin construction.
  // Preserve explicitly injected controllers used by cancellation fixtures.
  if(!('AbortController' in context))context.AbortController=AbortController;
  const sourceRequire=context.require;
  if(typeof sourceRequire==='function')context.require=(id:string)=>{
    // Editor SDK modules are portable host dependencies, not Node capabilities.
    // Keep the original strict fixture loader for every Node module.
    if(hostEditor.test(id))return hostRequire(id);
    const value=sourceRequire(id);
    if(id==='obsidian'&&value?.Plugin&&!completed.has(value)){completed.add(value);completeHost(value,context);}
    if(id==='obsidian'&&value&&!value.FileSystemAdapter)value.FileSystemAdapter=class FileSystemAdapter {};
    if(id==='obsidian'&&value&&!value.Component)value.Component=class Component {};
    if(id==='obsidian'&&value?.Platform&&typeof value.Platform.isDesktop!=='boolean')value.Platform.isDesktop=!value.Platform.isMobile;
    return value;
  };
  if(typeof context.fetch==='function'){if(!context.window)context.window={fetch:context.fetch};else if(!context.window.fetch)context.window.fetch=context.fetch;}
  if(context.document&&typeof context.document.createElement==='function')installDomFactories(context.document);
  if(!('activeDocument' in context)&&'document' in context)context.activeDocument=context.document;
  return run(code,context,options);
}
