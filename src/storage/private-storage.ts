import {parseJson} from '../shared/values';
import {sameWorkspacePath} from '../projects/folder-link';
interface PrivateStorageRoute {version:1;workspaceRoot:string;configDir:string;storageRoot:string}
export function readPrivateStorageRoute(raw:string|undefined,root:string,configDir:string){
  if(raw===undefined)return undefined;
  const route:PrivateStorageRoute=parseJson(raw) as PrivateStorageRoute,absolute=(path:string)=>/^(?:\/|[a-z]:[\\/])/i.test(path),inside=(parent:string,child:string)=>{parent=parent.replace(/\\/g,'/').replace(/\/+$/,'');child=child.replace(/\\/g,'/');return sameWorkspacePath(parent,child)||child.toLowerCase().startsWith(parent.toLowerCase()+'/');};
  if(route.version!==1||!sameWorkspacePath(route.workspaceRoot,root)||route.configDir!==configDir||typeof route.storageRoot!=='string'||!absolute(route.storageRoot)||inside(root,route.storageRoot))throw Error('Invalid private vault storage route.');
  return route;
}
