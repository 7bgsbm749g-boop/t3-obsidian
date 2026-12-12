import type {PairedConnection} from '../connection/direct';
import {localRoute} from '../connection/routes';

/** The machine for No project, chosen as T3 chooses it, so opening the composer never asks.
 * `routes` are in Connection settings order. This computer's machine comes first, then the
 * machine last chosen on this device, then the vault's machine, then the first machine.
 * A vault machine that is not connected is still returned: the send then asks to reconnect it
 * and never moves to another machine. */
export function noProjectEnvironment(routes:readonly PairedConnection[],chosen?:string,vault?:string):string|undefined {
  const local=routes.find(route=>localRoute(route))?.environmentId;
  return [local,chosen].find(id=>!!id&&routes.some(route=>route.environmentId===id))??vault??routes[0]?.environmentId;
}

/** A machine's first route in Connection settings order. */
export function machineRoute(routes:readonly PairedConnection[],environmentId:string):PairedConnection|undefined {
  return routes.find(route=>route.environmentId===environmentId);
}
