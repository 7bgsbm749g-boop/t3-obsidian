import {acquireT3UnaryRpc} from '../connection/t3-rpc';
import type {ThreadAccess} from './thread-stream';

/** HTTP status is retained without storing response bodies or credentials. `reason` is T3's own short code for the refusal. */
export class T3HttpError extends Error {
  readonly name='T3HttpError';
  constructor(readonly status:number,message:string,readonly reason?:string){super(message);}
}
/** A successful reply that is not JSON. T3 answers a path that it does not know with its web page. */
export class T3ContentError extends Error {readonly name='T3ContentError';}

interface Entry {access:ThreadAccess;borrowed:ThreadAccess;expires:number;rejected?:boolean}

/** The cache owns credentials. Consumers borrow access that renews itself. */
export class ThreadAccessCache {
  private entries=new Map<string,Entry>();
  private opening=new Map<string,Promise<Entry>>();
  private blocked=new Map<string,{until:number;error:unknown}>();
  private stopped=false;
  constructor(private createAccess:(environmentId:string,rejected?:boolean)=>Promise<ThreadAccess>,private now=Date.now){}

  async get(environmentId:string):Promise<ThreadAccess>{return (await this.acquire(environmentId)).borrowed;}

  private async acquire(environmentId:string):Promise<Entry>{
    if(this.stopped)throw Error('The response host has stopped.');
    const current=this.entries.get(environmentId);
    if(current&&current.expires>this.now())return current;
    const pending=this.opening.get(environmentId);if(pending)return pending;
    const blocked=this.blocked.get(environmentId);
    if(blocked&&blocked.until>this.now())throw blocked.error;
    // Defer the factory until the shared pending promise is registered.
    const work=Promise.resolve().then(async()=>{
      const previous=this.entries.get(environmentId);
      this.entries.delete(environmentId);
      if(this.stopped)throw Error('The response host has stopped.');
      const access=await this.createAccess(environmentId,previous?.rejected);
      if(this.stopped)throw Error('The response host has stopped.');
      const expires=Math.min(this.now()+180_000,access.expiresAt===undefined?Infinity:access.expiresAt-5000);
      const entry:Entry={access,expires,borrowed:{
        get origin(){return access.origin;},
        get diagnosticRoute(){return access.diagnosticRoute;},
        get expiresAt(){return access.expiresAt;},
        api:Object.assign<ThreadAccess['api'],Pick<ThreadAccess['api'],'acquireUnaryRpc'>>((path,payload,options)=>this.request(environmentId,path,payload,options),{
          // Acquisition sends no operation, so a renewed credential can repeat it.
          acquireUnaryRpc:signal=>this.perform(environmentId,access=>acquireT3UnaryRpc(access.api,access.origin,undefined,signal),true),
        }),
      }};
      for(const name of ['importCacheIdentity','capabilities'] as const)Object.defineProperty(entry.borrowed.api,name,{get:()=>this.entries.get(environmentId)?.access.api[name]});
      this.entries.set(environmentId,entry);this.blocked.delete(environmentId);return entry;
    });
    this.opening.set(environmentId,work);
    try{return await work;}finally{if(this.opening.get(environmentId)===work)this.opening.delete(environmentId);}
  }

  private invalidate(environmentId:string,entry:Entry){
    if(this.entries.get(environmentId)===entry){entry.expires=0;entry.rejected=true;}
  }

  private async request(environmentId:string,path:string,payload?:unknown,options?:{signal?:AbortSignal}):Promise<unknown>{
    // Reads and stream-ticket creation are safe to retry. Dispatch never is.
    return this.perform(environmentId,access=>access.api(path,payload,options),payload===undefined&&!path.split('?')[0].endsWith('/dispatch')||path==='/api/auth/websocket-ticket');
  }
  private async perform<T>(environmentId:string,operation:(access:ThreadAccess)=>Promise<T>,retry:boolean):Promise<T>{
    const entry=await this.acquire(environmentId);
    try{return await operation(entry.access);}
    catch(error){
      if(!(error instanceof T3HttpError)||error.status!==401)throw error;
      this.invalidate(environmentId,entry);
      if(!retry)throw error;
      const fresh=await this.acquire(environmentId);
      try{
        return await operation(fresh.access);
      }catch(retryError){
        if(retryError instanceof T3HttpError&&retryError.status===401&&this.entries.get(environmentId)===fresh){
          this.invalidate(environmentId,fresh);this.blocked.set(environmentId,{until:this.now()+5000,error:retryError});
        }
        throw retryError;
      }
    }
  }

  dispose(){this.stopped=true;this.entries.clear();this.blocked.clear();}
}
