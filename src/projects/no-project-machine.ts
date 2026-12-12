import type {PairedConnection} from '../connection/direct';
import {localRoute} from '../connection/routes';

/** The vault's saved machine: a route ID, an environment ID, or both. */
export interface VaultMachine {connectionId:string;environmentId?:string}

/** The route for No project, chosen as T3 chooses its machine, so opening the composer never asks.
 * `routes` are in Connection settings order. This computer's machine comes first, then the
 * machine last chosen on this device, then the vault's machine, then the first machine.
 * A vault machine that is not connected keeps its own ID: the send then asks to
 * reconnect it and never moves to another machine. */
export function pickNoProjectRoute(routes:readonly PairedConnection[],chosen?:string,vault?:VaultMachine):string|undefined {
  const local=routes.find(route=>localRoute(route))?.environmentId;
  const known=[local,chosen].find(id=>!!id&&routes.some(route=>route.environmentId===id));
  if(known)return machineRoute(routes,known)?.id;
  if(vault&&(vault.connectionId||vault.environmentId)){
    const route=vault.environmentId?machineRoute(routes,vault.environmentId):undefined;
    return route?.id??(vault.connectionId||`environment:${vault.environmentId}`);
  }
  return routes[0]?.id;
}

/** A machine's first route in Connection settings order. */
export function machineRoute(routes:readonly PairedConnection[],environmentId:string):PairedConnection|undefined {
  return routes.find(route=>route.environmentId===environmentId);
}
