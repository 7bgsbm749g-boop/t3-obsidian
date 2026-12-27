import type {PairedConnection} from '../connection/direct';
import {localRoute} from '../connection/routes';

/** The vault's saved machine: a route ID, an environment ID, or both. */
interface VaultMachine {connectionId:string;environmentId?:string}
/** A discovered account machine that is not paired yet. */
interface DiscoveredMachine {id:string;environmentId?:string}

/** The route for No project, chosen as T3 chooses its machine, so opening the composer never asks.
 * `routes` are in Connection settings order. This computer's machine comes first, then the
 * machine last chosen on this device, then the vault's machine, then the first paired or
 * discovered machine. A vault machine that is not connected keeps its own ID: the send then
 * asks to reconnect it and never moves to another machine. */
export function pickNoProjectRoute(routes:readonly PairedConnection[],chosen?:string,vault?:VaultMachine,discovered:readonly DiscoveredMachine[]=[]):string|undefined {
  const local=routes.find(route=>localRoute(route))?.environmentId;
  if(local)return machineRoute(routes,local)?.id;
  if(chosen){
    const paired=machineRoute(routes,chosen);
    if(paired)return paired.id;
    const cloud=discovered.find(machine=>machine.environmentId===chosen);
    if(cloud)return cloud.id;
  }
  if(vault&&(vault.connectionId||vault.environmentId)){
    const route=vault.environmentId?machineRoute(routes,vault.environmentId):undefined;
    return route?.id??(vault.connectionId||`environment:${vault.environmentId}`);
  }
  return routes[0]?.id??discovered[0]?.id;
}

/** A machine's first route in Connection settings order. */
export function machineRoute(routes:readonly PairedConnection[],environmentId:string):PairedConnection|undefined {
  return routes.find(route=>route.environmentId===environmentId);
}
