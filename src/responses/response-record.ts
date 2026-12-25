import type {ResponseRequest,ResponseState} from './response-model';
export interface ResponseRecord {request:ResponseRequest;epoch:number;revision:number;state?:ResponseState}
