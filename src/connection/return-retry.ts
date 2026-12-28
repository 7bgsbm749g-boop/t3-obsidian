import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';
import {T3ContentError,T3HttpError} from '../conversations/thread-access-cache';
import type {Request} from '../app/bridge';
import {endSilentReads,markReads} from './open-reads';
import {signInRequired} from './sign-in-state';
import {T3RpcError} from './t3-rpc';

/** The phone connects again within a few seconds after Obsidian opens. */
export const RETURN_PAUSES_MS=[250,2000,5000];
/** A connection that survived the absence answers within this time. */
export const SILENT_READ_MS=2000;
/** An older message can surprise the user, or was sent from another device meanwhile. */
export const UNSENT_LIFETIME_MS=12*60*60_000;

const answered=(error:unknown)=>error instanceof T3HttpError||error instanceof T3RpcError||error instanceof T3ContentError||signInRequired(error);

/** Phones cut the connection of an app in the background: iOS suspends it, and Android
 * closes its network after about four seconds. A step of a send that failed because of
 * that runs again when Obsidian opens, and a step whose read stays silent then starts
 * again. An answer from T3 is final and never repeated. */
export class ReturnRetry {
  /** Counts the moments at which open connections were lost. */
  private losses=0;
  private stopped=false;
  private running=0;
  private overdue=false;
  private limit:TimerHandle|undefined;
  private waiting=new Set<()=>void>();
  constructor(private enabled:()=>boolean,private hidden:()=>boolean){}
  /** Call at every change of the page visibility. */
  visibilityChanged(){
    cancelTimeout(this.limit);this.overdue=false;
    if(this.hidden()){this.losses++;return;}
    this.wake();
    if(!this.enabled()||this.stopped)return;
    markReads();
    this.limit=scheduleTimeout(()=>{this.overdue=true;if(this.running)this.endReads();},SILENT_READ_MS);
  }
  /** `repeatable` runs after each failure, before the wait. It must refuse a step
   * that can have changed something on the machine. */
  async run<T>(step:()=>Promise<T>,repeatable:(error:unknown)=>boolean|Promise<boolean>=()=>true):Promise<T>{
    let away=this.enabled()&&this.hidden(),losses=this.losses,pauses=0;
    // This step can share a read that began before the return.
    if(this.overdue)this.endReads();
    this.running++;
    try{for(;;){
      try{return await step();}
      catch(error){
        if(!this.enabled()||this.stopped||answered(error))throw error;
        if(this.hidden()||losses!==this.losses){away=true;losses=this.losses;pauses=0;}
        if(!away||pauses===RETURN_PAUSES_MS.length||!await repeatable(error))throw error;
        await this.opened(RETURN_PAUSES_MS[pauses++]);
        if(this.stopped)throw error;
      }
    }}finally{this.running--;}
  }
  dispose(){this.stopped=true;cancelTimeout(this.limit);this.wake();}
  private endReads(){if(endSilentReads())this.losses++;}
  private wake(){for(const resume of [...this.waiting])resume();this.waiting.clear();}
  private async opened(pause:number){
    do{
      if(this.hidden())await new Promise<void>(resolve=>{this.waiting.add(resolve);});
      if(!this.stopped)await new Promise<void>(resolve=>{scheduleTimeout(resolve,pause);});
    }while(this.hidden()&&!this.stopped);
  }
}

/** A request without `requestedAt` was saved by a version that did not mark sent commands. */
export function possiblySent(request:Request):boolean{
  return !!request.acceptedThreadId||!!request.directPlan&&(!!request.directPlan.dispatched||request.requestedAt===undefined);
}
/** T3 never got this request, and it is still useful to send it. An agent repeats its own
 * commands, and a message into a running response belongs to a turn that has probably ended. */
export function neverSent(request:Request,now=Date.now()):boolean{
  return !request.cleanupOnly&&!possiblySent(request)&&!request.agentCommand&&!request.inlineSteering&&!request.inlineFollow&&request.connection.transport==='direct'&&request.requestedAt!==undefined&&now-request.requestedAt<UNSENT_LIFETIME_MS;
}
