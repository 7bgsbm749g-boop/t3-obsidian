import {safeNotePath} from './response-model';
import {responseIds} from './response-container';

export class DuplicateResponseLocation extends Error {
  constructor(readonly paths:string[]){super(`This response block appears in multiple notes: ${paths.join('; ')}. Review the response destination to resume streaming.`);}
}

/** Track only known destinations and observed changes. Never enumerate the vault. */
export class ResponseNoteLocator {
  private notes=new Map<string,Set<string>>();
  private dirty=new Set<string>();
  constructor(private read:(path:string)=>Promise<string|undefined>){}
  remember(path:string,document:string|undefined){
    this.dirty.delete(path);
    if(document===undefined){this.notes.delete(path);return;}
    const ids=new Set(responseIds(document));
    if(ids.size)this.notes.set(path,ids);else this.notes.delete(path);
  }
  changed(path:string){if(safeNotePath(path))this.dirty.add(path);}
  deleted(path:string){for(const key of [...this.notes.keys(),...this.dirty])if(key===path||key.startsWith(path+'/')){this.notes.delete(key);this.dirty.delete(key);}}
  renamed(before:string,after:string){
    for(const [path,ids] of [...this.notes])if(path===before||path.startsWith(before+'/')){
      const next=after+path.slice(before.length);this.notes.delete(path);this.notes.set(next,ids);this.dirty.add(next);
    }
    this.deleted(before);this.changed(after);
  }
  private async refresh(path:string){const document=await this.read(path);this.remember(path,document);return document;}
  private async refreshDirty(){await Promise.all([...this.dirty].map(path=>this.refresh(path)));}
  private candidates(id:string){return [...this.notes].filter(([,ids])=>ids.has(id)).map(([path])=>path);}
  async locate(id:string,preferred:string):Promise<string|undefined>{
    const document=await this.refresh(preferred);
    await this.refreshDirty();
    let paths=this.candidates(id);
    if(paths.includes(preferred)&&paths.length>1){for(const path of paths)if(path!==preferred)await this.refresh(path);paths=this.candidates(id);}
    if(!paths.includes(preferred)){
      for(const path of paths)await this.refresh(path);
      paths=this.candidates(id);
      // A known rename is authoritative. Missing anchors in an existing note
      // still reach the writer's conflict guard; never search unrelated notes.
      return document===undefined?undefined:preferred;
    }
    if(paths.length>1)throw new DuplicateResponseLocation(paths.sort());
    if(paths.length)return paths[0];
    // An existing note with a removed/edited block must still reach the writer's
    // conflict guard. A missing file is a temporary move/Sync wait, not conflict.
    return document===undefined?undefined:preferred;
  }
}
