import {forEachBounded} from '../shared/bounded-work';
import {toError} from '../shared/values';
import type {AgentProvider,AgentSetupState,AgentStatus,ManualSetup,SavedVaultFolders,VaultFolders} from './setup';
export interface AgentMachine {id:string;name:string}
export interface AgentTarget extends AgentStatus {available?:boolean;provider:AgentProvider;error?:string}
export interface MachineSetup extends AgentMachine {targets:AgentTarget[];unsupported:AgentSetupState['unsupported'];windows?:boolean;manual?:ManualSetup;vaults?:VaultFolders;error?:string}
export interface FleetHost {
  prepare?(id:string,runtime:string):Promise<ManualSetup>;machines():AgentMachine[];inspect(id:string):Promise<AgentSetupState>;status(id:string,provider:AgentProvider):Promise<AgentStatus>;
  install(id:string,provider:AgentProvider,runtime:string):Promise<unknown>;remove(id:string,provider:AgentProvider):Promise<void>;
  saveVaultFolders(id:string,shown:readonly string[],input:string):Promise<SavedVaultFolders>;
}
export type FleetState='needed'|'unchecked'|'ready'|'empty';
export interface FleetSummary {state:FleetState;configured:number;needed:number;issues:string[]}
/** Names every computer and agent that needs attention. A computer that could
 * not be checked (for example, offline) does not make working setups on the
 * other computers look broken. */
export function fleetSummary(machines:readonly MachineSetup[]):FleetSummary{
  const issues:string[]=[];let configured=0,needed=0,active=0,setupProblem=false;
  for(const machine of machines){
    if(machine.error){issues.push(`${machine.name}: ${machine.error}`);continue;}
    for(const target of machine.targets){
      if(target.available===false)continue;active++;
      const name=`${machine.name} · ${target.provider.name}`;
      if(target.custom){setupProblem=true;issues.push(`${name}: existing custom setup kept; connection not verified.`);}
      else if(target.error){needed++;issues.push(`${name}: ${target.error}`);}
      else if(!target.installed){needed++;issues.push(`${name}: needs setup.`);}
      else if(target.needsUpdate){needed++;issues.push(`${name}: update available.`);}
      else configured++;
    }
    for(const item of machine.unsupported){setupProblem=true;issues.push(`${machine.name} · ${item.name}: automatic setup is not available for this harness yet.`);}
  }
  const state:FleetState=needed||setupProblem?'needed':machines.some(machine=>machine.error)?'unchecked':active?'ready':'empty';
  return {state,configured,needed,issues};
}
/** Two machines at a time; provider settings on one machine stay serialized. */
export class AgentFleet {
  snapshot:MachineSetup[]=[];private checking?:Promise<MachineSetup[]>;private saved=new Map<string,VaultFolders>();private action?:Promise<void>;
  constructor(private host:FleetHost){}
  scan():Promise<MachineSetup[]>{
    if(this.checking)return this.checking;
    this.saved.clear();
    const work=(async()=>{
      const machines=[...new Map(this.host.machines().map(machine=>[machine.id,machine])).values()],results=new Map<string,MachineSetup>();
      await forEachBounded(machines,2,async machine=>{
        const result:MachineSetup={...machine,targets:[],unsupported:[]};results.set(machine.id,result);
        try{
          const state=await this.host.inspect(machine.id);result.windows=state.windows;result.unsupported=state.unsupported??[];result.manual=state.manual;result.vaults=state.vaults;
          for(const provider of [...state.providers,...state.inactive??[]]){const available=state.providers.some(item=>item.id===provider.id);try{result.targets.push({provider,available,...await this.host.status(machine.id,provider)});}catch(error){result.targets.push({provider,available,installed:false,owned:false,error:toError(error).message});}}
        }catch(error){result.error=toError(error).message;}
      });
      // A save during this scan is newer than the list that the scan read.
      return this.snapshot=machines.map(machine=>{const result=results.get(machine.id)!,vaults=this.saved.get(machine.id);return vaults?{...result,vaults}:result;});
    })();this.checking=work;void work.finally(()=>{if(this.checking===work)this.checking=undefined;}).catch(()=>{});return work;
  }
  /** Shows the saved list at once: a scan can wait for an offline computer. */
  async saveVaultFolders(id:string,shown:readonly string[],input:string){
    const saved=await this.host.saveVaultFolders(id,shown,input),vaults={folders:saved.folders};this.saved.set(id,vaults);
    this.snapshot=this.snapshot.map(machine=>machine.id===id?{...machine,vaults}:machine);
    return saved;
  }
  /** A scan that started before this call can miss a newly connected
   * computer. Wait for it, then read the current list. */
  private async fresh(){while(this.checking)await this.checking.catch(()=>undefined);return this.scan();}
  run(kind:'connect'|'disconnect'):Promise<void>{
    if(this.action)return this.action;
    const work=(async()=>{
      const machines=await this.fresh();
      await forEachBounded(machines,2,async machine=>{
        if(machine.error)return;
        if(kind==='connect'&&this.host.prepare&&!machine.manual){try{machine.manual=await this.host.prepare(machine.id,machine.windows?'python':'python3');}catch(error){machine.error=toError(error).message;return;}}
        for(const target of machine.targets){
          if(kind==='connect'&&(target.available===false||target.custom||target.installed&&!target.needsUpdate))continue;
          if(kind==='disconnect'&&!target.owned)continue;
          try{if(kind==='connect')await this.host.install(machine.id,target.provider,machine.windows?'python':'python3');else await this.host.remove(machine.id,target.provider);target.error=undefined;}
          catch(error){target.error=toError(error).message;}
        }
      });
      const machineFailures=new Map(machines.filter(machine=>machine.error).map(machine=>[machine.id,machine.error!]));
      const failures=new Map(machines.flatMap(machine=>machine.targets.filter(target=>target.error).map(target=>[machine.id+':'+target.provider.id,target.error!])));
      await this.fresh();for(const machine of this.snapshot){if(machineFailures.has(machine.id))machine.error=machineFailures.get(machine.id);}
      for(const machine of this.snapshot)for(const target of machine.targets){const error=failures.get(machine.id+':'+target.provider.id);if(error)target.error=error;}
    })();this.action=work;void work.finally(()=>{if(this.action===work)this.action=undefined;}).catch(()=>{});return work;
  }
}
