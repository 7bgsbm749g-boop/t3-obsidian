import type {ThreadAccess} from '../conversations/thread-stream';
import type {PairedConnection} from './direct';
import {toError} from '../shared/values';
import {connectionDeadline} from './connection-setup';

export interface EnvironmentAccessIO {
  /** Preferred endpoints first; all candidates must identify the same machine. */
  paired:readonly PairedConnection[];
  openPaired(connection:PairedConnection,signal:AbortSignal):Promise<ThreadAccess>;
}

/** Environment identity selects the machine; a saved pairing is only one
 * route to it. Establish access before exposing any operation to a caller.
 * Never retry a caller's read or mutation through another route here. */
export async function environmentAccess(environmentId:string,io:EnvironmentAccessIO):Promise<ThreadAccess>{
  let failure:unknown;
  for(const connection of io.paired.filter(connection=>connection.environmentId===environmentId)){
    try{return await connectionDeadline(setup=>io.openPaired(connection,setup));}catch(error){failure??=error;}
  }
  if(failure!==undefined)throw toError(failure);
  throw Error('Connect this device to the thread machine to take over responses.');
}
