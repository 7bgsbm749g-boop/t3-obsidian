import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';

/** The pauses between the attempts while Obsidian is open. The last one repeats. */
export const WAITING_PAUSES_MS=[1000,3000,10_000,30_000,60_000];

/** Messages that wait for their machine. They need no action from the user: `deliver` runs
 * again until it reports that a message is finished. A closed Obsidian keeps no timer. */
export class WaitingSends<T> {
  private waiting=new Set<T>();
  private pass:Promise<void>|undefined;
  private timer:TimerHandle|undefined;
  private attempts=0;
  private stopped=false;
  constructor(private deliver:(item:T)=>Promise<boolean>,private hidden:()=>boolean){}
  get items():T[]{return [...this.waiting];}
  add(item:T){this.waiting.add(item);this.schedule();}
  delete(item:T){this.waiting.delete(item);}
  /** Attempt all waiting messages now, in their order. */
  flush():Promise<void>{
    cancelTimeout(this.timer);
    return this.pass??=this.attempt().finally(()=>{this.pass=undefined;this.schedule();});
  }
  /** Call when Obsidian opens or the network returns. */
  opened(){this.attempts=0;if(this.waiting.size&&!this.stopped&&!this.hidden())void this.flush();}
  dispose(){this.stopped=true;cancelTimeout(this.timer);}
  private async attempt(){
    this.attempts++;
    for(const item of this.items){
      if(this.stopped)return;
      if(this.waiting.has(item)&&await this.deliver(item).catch(()=>false))this.waiting.delete(item);
    }
    if(!this.waiting.size)this.attempts=0;
  }
  private schedule(){
    cancelTimeout(this.timer);
    if(this.stopped||this.pass||!this.waiting.size||this.hidden())return;
    this.timer=scheduleTimeout(()=>void this.flush(),WAITING_PAUSES_MS[Math.min(this.attempts,WAITING_PAUSES_MS.length-1)]);
  }
}
