import type {ResponseRecord} from './response-record';
import type {LocalSavePendingReason} from './local-response-save';

export interface ResponseStopReceipt {
  version:1;bindingId:string;commandId:string;epoch:number;revision:number;
  hostRecorded:boolean;runTerminal:boolean;finalSaved:boolean;finalWriterPending:boolean;
  pendingSaveReason?:LocalSavePendingReason;
}
export function responseRunTerminal(record:ResponseRecord){
  // A permanent final grant contains the exact completed turn even if an
  // older host checkpoint still describes its previous running state.
  if(record.finalWriter)return ['complete','interrupted'].includes(record.finalWriter.phase);
  const state=record.state,turn=state?.bindingCheckpoint?.turns?.[state.turnId??''];
  return !!state&&(['complete','interrupted'].includes(state.status)||!!state.finishedAt&&['complete','interrupted'].includes(state.finalPhase??'')||!!turn&&['completed','interrupted','cancelled','error'].includes(turn.state));
}
