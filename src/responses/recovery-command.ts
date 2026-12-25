import {isRecord,isUuid} from '../shared/values';
export interface RecoveryCommand {version:1;id:string;kind:'response-recovery-info'|'retry-response-save';bindingId:string;hash?:string}
interface RecoveryInfo {id:string;notePath:string;currentHash:string;proofHash:string;proposedHash:string;proposedCharacters:number}
export interface RecoveryCommandResult {id:string;ok:boolean;recovery?:RecoveryInfo;status?:string}
export function isRecoveryCommand(value:unknown):value is RecoveryCommand{return isRecord(value)&&(value.kind==='response-recovery-info'||value.kind==='retry-response-save');}
export function validateRecoveryCommand(input:unknown):RecoveryCommand {
  if(!isRecord(input))throw Error('Invalid command object.');
  const value=input as unknown as RecoveryCommand;
  if(value.version!==1||!isUuid(value.id)||!isUuid(value.bindingId)||!isRecoveryCommand(value))throw Error('Choose the exact device response binding.');
  if(value.kind==='retry-response-save'&&!/^[0-9a-f]{64}$/.test(value.hash??''))throw Error('Review the current response recovery hash before retrying its save.');
  return value;
}
