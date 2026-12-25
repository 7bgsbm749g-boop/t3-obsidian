/** One refresh at a time. Callers join a refresh that runs. A forced refresh
 * needs the state after its request, so it waits for an unforced one and then
 * reads again. Repeated forced requests share one, which can be a large read. */
export class SharedRefresh {
  private running?:{work:Promise<void>;force:boolean};
  run(force:boolean,refresh:()=>Promise<void>):Promise<void> {
    const earlier=this.running;
    if(earlier&&(earlier.force||!force))return earlier.work;
    const work=earlier?earlier.work.catch(()=>{}).then(refresh):refresh(),current={work,force};
    this.running=current;
    const ended=()=>{if(this.running===current)this.running=undefined;};void work.then(ended,ended);
    return work;
  }
}
