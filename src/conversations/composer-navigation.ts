import type {App,Events,Platform,Plugin} from 'obsidian';

// Obsidian 1.16 uses the same ordered command list for Settings → Navigation
// and the native bar. These methods are internal, so check the host at runtime.
interface NavigationHost {
  hasNativeNavbar?():boolean;
  vault:{
    getConfig?(key:string):unknown;
    setConfig?(key:string,commands:string[]):void;
  };
}

const navigationKey='mobileNavbarCommands';

export function supportsPhoneNavigation(platform:typeof Platform&{isFoldable?:boolean}){
  return platform.isIosApp&&platform.isPhone&&!platform.isFoldable;
}

export function watchComposerNavigation(plugin:Plugin,commandId:string,changed:(native:boolean)=>void){
  const {app}=plugin;
  const events:Events=app.vault;
  changed(useComposerNavigation(app,commandId));
  plugin.registerEvent(events.on('config-changed',key=>{
    if(key==='mobileNativeInterface')changed(useComposerNavigation(app,commandId));
  }));
}

/** Once the native bar owns the launcher, respect moves and removals in Settings. */
function useComposerNavigation(app:App&NavigationHost,commandId:string):boolean{
  let pinned=false;
  try{
    if(!app.hasNativeNavbar?.())return false;
    const {vault}=app;
    const order=vault.getConfig?.(navigationKey);
    if(!isCommandList(order))return false;
    pinned=order.includes(commandId);
    const key=`${commandId}:navigation-installed`;
    if(app.loadLocalStorage(key)===true)return true;
    if(!pinned){
      if(!vault.setConfig)return false;
      // Obsidian allocates overflow before it hides unused history arrows.
      // Keep the command near the front, after Tabs and Search by default.
      const next=[...order];
      next.splice(2,0,commandId);
      vault.setConfig(navigationKey,next);
      const saved=vault.getConfig?.(navigationKey);
      pinned=isCommandList(saved)&&saved.includes(commandId);
      if(!pinned)return false;
    }
    app.saveLocalStorage(key,true);
    return true;
  }catch{
    // A failed local marker write must not duplicate an existing native button.
    return pinned;
  }
}

function isCommandList(value:unknown):value is string[]{
  return Array.isArray(value)&&value.every(id=>typeof id==='string');
}
