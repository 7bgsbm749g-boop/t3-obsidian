/** Spaces out attempts to reach something that keeps failing. */
export class RetryDelay {
  private failures=new Map<string,{count:number;at:number}>();
  constructor(private first:number,private longest:number,private now:()=>number=Date.now){}
  ready(key:string):boolean {return this.now()>=(this.failures.get(key)?.at??-Infinity);}
  failed(key:string):void {
    const count=(this.failures.get(key)?.count??0)+1;
    this.failures.set(key,{count,at:this.now()+Math.min(this.longest,this.first*2**Math.min(count-1,16))});
  }
  succeeded(key:string):void {this.retry(key);}
  /** Something about this target changed, so the next attempt needs no pause. */
  retry(key:string):void {this.failures.delete(key);}
  /** Connectivity can have changed for every target. */
  clear():void {this.failures.clear();}
}
