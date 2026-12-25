import type {ResponseRequest,ResponseState} from './response-model';
import type {InlineBindingCheckpoint} from '../conversations/inline-thread';
/** Passive native-display record shapes. There is no authority, client or lease runtime. */
export interface FinalResponseIntent {checkpoint?:InlineBindingCheckpoint;turnIds?:string[];messageId:string;turnId:string|null;sequence:number;body:string;phase:'complete'|'interrupted'}
export interface FinalResponseGrant extends FinalResponseIntent {actor:string;token:string}
export interface ResponseRecord {finalWriter?:FinalResponseGrant;coordinated?:boolean;migrating?:boolean;request:ResponseRequest;owner:string;epoch:number;expiresAt:number;revision:number;responseRemovedAt?:number;stopRequestedAt?:number;discardResponse?:boolean;stoppedBody?:string;state?:ResponseState}
