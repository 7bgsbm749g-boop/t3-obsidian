export const composerBottomInsetProperty='--t3-composer-bottom-inset';

/** Measure how many pixels a visible desktop `.status-bar` overlaps the bottom
 * of `container` where the floating composer launcher sits. Returns `undefined`
 * when the pane is not laid out so callers keep the CSS fallback. */
export function statusBarOverlap(container:HTMLElement,launcher?:HTMLElement):number|undefined{
  const doc=container.ownerDocument;
  if(doc?.body?.classList?.contains('is-mobile'))return 0;
  if(!doc||typeof container.getBoundingClientRect!=='function')return undefined;
  const pane=container.getBoundingClientRect();
  if(pane.width<=0||pane.height<=0)return undefined;
  const button=typeof launcher?.getBoundingClientRect==='function'?launcher.getBoundingClientRect():undefined;
  const left=button&&button.width>0?button.left:pane.right-64;
  const right=button&&button.width>0?button.right:pane.right;
  const win=doc.defaultView;
  let overlap=0;
  for(const bar of Array.from(doc.querySelectorAll?.<HTMLElement>('.status-bar')??[])){
    if(typeof bar.getBoundingClientRect!=='function')continue;
    const style=win?.getComputedStyle?.(bar);
    if(style&&(style.display==='none'||style.visibility==='hidden'))continue;
    const rect=bar.getBoundingClientRect();
    if(rect.height<=0||rect.width<=0)continue;
    if(rect.right<=left||rect.left>=right)continue;
    if(rect.top<=pane.top||rect.top>=pane.bottom)continue;
    if(rect.bottom<pane.bottom-Math.max(rect.height,32))continue;
    overlap=Math.max(overlap,Math.ceil(pane.bottom-rect.top));
  }
  return overlap;
}

export function syncComposerLauncherInset(container:HTMLElement,launcher?:HTMLElement):number|undefined{
  if(!container.style)return undefined;
  const doc=container.ownerDocument;
  if(doc?.body?.classList?.contains('is-mobile')){
    container.style.removeProperty?.(composerBottomInsetProperty);
    return 0;
  }
  const overlap=statusBarOverlap(container,launcher);
  if(overlap===undefined)return undefined;
  const value=`${overlap}px`;
  if(container.style.getPropertyValue?.(composerBottomInsetProperty)!==value){
    container.style.setProperty?.(composerBottomInsetProperty,value);
  }
  return overlap;
}

interface DocumentWatch {
  observer?:ResizeObserver;
  observed:Set<HTMLElement>;
  onResize:()=>void;
  win:Window|null;
}

/** Keep each tracked note pane's `--t3-composer-bottom-inset` synced with any
 * overlapping desktop `.status-bar` across pane and status-bar resizes. */
export class ComposerLauncherLayout {
  private entries=new Map<HTMLElement,HTMLElement>();
  private docs=new Map<Document,DocumentWatch>();

  track(container:HTMLElement,launcher:HTMLElement){
    this.entries.set(container,launcher);
    this.watch(container);
    syncComposerLauncherInset(container,launcher);
  }

  untrack(container:HTMLElement){
    if(!this.entries.delete(container))return;
    container.style?.removeProperty?.(composerBottomInsetProperty);
    for(const [doc,watch] of [...this.docs]){
      if(watch.observed.delete(container))watch.observer?.unobserve(container);
      if(![...this.entries.keys()].some(item=>item.ownerDocument===doc))this.releaseDocument(doc);
    }
  }

  update(){
    for(const [container,launcher] of this.entries){
      if(!container.isConnected||!launcher.isConnected)continue;
      this.watch(container);
      syncComposerLauncherInset(container,launcher);
    }
    for(const [doc,watch] of [...this.docs]){
      if(![...this.entries.keys()].some(item=>item.ownerDocument===doc)){this.releaseDocument(doc);continue;}
      if(watch.observer){
        for(const target of [...watch.observed]){
          if(!target.isConnected||target.ownerDocument!==doc){watch.observer.unobserve(target);watch.observed.delete(target);}
        }
      }
    }
  }

  dispose(){
    for(const container of [...this.entries.keys()])container.style?.removeProperty?.(composerBottomInsetProperty);
    this.entries.clear();
    for(const doc of [...this.docs.keys()])this.releaseDocument(doc);
  }

  private watch(container:HTMLElement){
    const doc=container.ownerDocument;
    let watch=this.docs.get(doc);
    if(!watch){
      const win=doc.defaultView;
      const syncDocument=()=>{
        for(const [item,launcher] of this.entries){
          if(item.ownerDocument===doc&&item.isConnected&&launcher.isConnected){
            syncComposerLauncherInset(item,launcher);
          }
        }
      };
      const ResizeObserverCtor=win?.ResizeObserver??(typeof ResizeObserver!=='undefined'?ResizeObserver:undefined);
      const observer=ResizeObserverCtor?new ResizeObserverCtor(()=>syncDocument()):undefined;
      const onResize=()=>syncDocument();
      win?.addEventListener('resize',onResize);
      watch={observer,observed:new Set(),onResize,win};
      this.docs.set(doc,watch);
    }
    if(watch.observer){
      const targets=[container,...Array.from(doc.querySelectorAll<HTMLElement>('.status-bar'))];
      for(const target of targets){
        if(!watch.observed.has(target)){watch.observer.observe(target);watch.observed.add(target);}
      }
      for(const target of [...watch.observed]){
        if(!target.isConnected||target.ownerDocument!==doc){watch.observer.unobserve(target);watch.observed.delete(target);}
      }
    }
  }

  private releaseDocument(doc:Document){
    const watch=this.docs.get(doc);
    if(!watch)return;
    this.docs.delete(doc);
    watch.observer?.disconnect();
    watch.observed.clear();
    watch.win?.removeEventListener('resize',watch.onResize);
  }
}
