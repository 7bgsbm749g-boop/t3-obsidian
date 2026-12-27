import {abortableRead,requestAborted} from '../connection/t3-api';
import type {ThreadAccess} from './thread-stream';

/** Abandon a caller's read without cancelling shared connection setup. */
export async function readImportAccess<T>(open:()=>Promise<ThreadAccess>,read:(access:ThreadAccess)=>Promise<T>,signal?:AbortSignal):Promise<T>{
  requestAborted(signal);
  const access=await abortableRead(open(),signal);requestAborted(signal);
  return abortableRead(read(access),signal);
}
