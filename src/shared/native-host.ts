import type {App,View,WorkspaceLeaf} from 'obsidian';

interface NativeViewRegistry {
  getTypeByExtension?(extension:string):string|undefined;
  getViewCreatorByType?(type:string):((leaf:WorkspaceLeaf)=>View)|undefined;
  viewByType?:Record<string,((leaf:WorkspaceLeaf)=>View)|undefined>;
}
export interface NativeSwitcher {
  app:App;
  renderSuggestion(suggestion:{type?:string;file?:{path:string}},element:HTMLElement):unknown;
}
interface NativeHost {
  commands:{executeCommandById(id:string):boolean};
  viewRegistry?:NativeViewRegistry;
  internalPlugins?:{getPluginById?(id:string):{instance?:{QuickSwitcherModal?:{prototype:NativeSwitcher}}}|undefined};
}
export function nativeHost(app:App):App&NativeHost{return app as App&NativeHost;}
