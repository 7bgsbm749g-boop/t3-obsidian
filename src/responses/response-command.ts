import {isRecord,isUuid} from '../shared/values';
import {safeNotePath} from './response-model';
const RESPONSE_COMMANDS=['resolve-response-location','response-status','resume-response','remove-response'] as const;
export interface ImportSource {threadId:string;projectId:string;environmentId:string}
export type ResponseCommand={version:1;id:string;kind:typeof RESPONSE_COMMANDS[number];bindingId:string;hash?:string;notePath?:string};
export function isResponseCommand(value:unknown):value is ResponseCommand{return isRecord(value)&&typeof value.kind==='string'&&((RESPONSE_COMMANDS as readonly string[]).includes(value.kind));}
export function validateResponseCommand(input:unknown):ResponseCommand {
  if(!isRecord(input))throw Error('Invalid command object.');
  const value=input as unknown as ResponseCommand;
  if(value.version!==1||!isUuid(value.id)||!isResponseCommand(value)||!isUuid(value.bindingId))throw Error('Choose the exact response binding UUID.');
  if(value.kind==='resolve-response-location'&&!/^([0-9a-f]{64})$/.test(value.hash??''))throw Error('A reviewed original or current note hash is required.');
  if(value.kind==='resolve-response-location'&&!safeNotePath(value.notePath))throw Error('Choose the exact intended note path.');
  return value;
}
