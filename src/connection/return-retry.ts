import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';
import {T3ContentError,T3HttpError} from '../conversations/thread-access-cache';
import {acceptedRequestThread,type Request} from '../app/bridge';
import {endSilentWaits,markWaits} from './open-waits';
import {signInRequired} from './sign-in-state';
import {T3RpcError} from './t3-rpc';

/** The phone connects again within a few seconds after Obsidian opens. */
export const RETURN_PAUSES_MS=[250,2000,5000];
/** A connection that survived the absence answers within this time. */
export const SILENT_WAIT_MS=2000;
/** An older message can surprise the user, or was sent from another device meanwhile. */
export const WAITING_LIFETIME_MS=12*60*60_000;
/** A message that ends Obsidian must not do so at every start. */
export const WAITING_STARTS=5;

/** T3 or its sign-in answered. A lost connection gives no answer. */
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
    markWaits();
    this.limit=scheduleTimeout(()=>{this.overdue=true;if(this.running)this.endReads();},SILENT_WAIT_MS);
  }
  /** `repeatable` runs after each failure, before the wait. It must refuse a step
   * that would change something twice. */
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
  private endReads(){if(endSilentWaits())this.losses++;}
  private wake(){for(const resume of [...this.waiting])resume();this.waiting.clear();}
  private async opened(pause:number){
    do{
      if(this.hidden())await new Promise<void>(resolve=>{this.waiting.add(resolve);});
      if(!this.stopped)await new Promise<void>(resolve=>{scheduleTimeout(resolve,pause);});
    }while(this.hidden()&&!this.stopped);
  }
}

/** The commands of this request possibly reached T3. A request without `requestedAt` was
 * saved by a version that did not mark sent commands. */
export function possiblySent(request:Request):boolean{
  return !!request.directPlan&&(!!request.directPlan.dispatched||request.requestedAt===undefined);
}
/** The plugin can finish this send without the user. If T3 possibly has the message, the
 * same saved commands run again, and T3 answers with their first result. A message into a
 * running response that never left belongs to a turn that has probably ended. An agent
 * repeats its own commands, and an inline edit ends with its open note. */
export function awaitsDelivery(request:Request,now=Date.now()):boolean{
  return !request.cleanupOnly&&!request.agentCommand&&!request.inlineAgentPath&&!acceptedRequestThread(request)&&request.connection.transport==='direct'
    &&request.requestedAt!==undefined&&now-request.requestedAt<WAITING_LIFETIME_MS&&(request.starts??0)<=WAITING_STARTS
    &&(possiblySent(request)||!request.inlineSteering&&!request.inlineFollow);
}
