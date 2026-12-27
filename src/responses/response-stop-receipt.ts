import type {LocalSavePendingReason} from './local-response-save';

export interface ResponseStopReceipt {
  version:1;bindingId:string;commandId:string;epoch:number;revision:number;
  hostRecorded:boolean;runTerminal:boolean;finalSaved:boolean;finalWriterPending:boolean;
  pendingSaveReason?:LocalSavePendingReason;
}
