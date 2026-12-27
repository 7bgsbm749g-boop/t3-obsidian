import type {ResponseRequest} from '../../src/responses/response-model';
import {responseRegion} from '../../src/responses/native-response-projection';

/** The in-note descriptor that earlier versions saved before a response anchor. */
export const responseBindingComment=(request:ResponseRequest)=>`<!-- t3-response-binding:${request.id}:${encodeURIComponent(JSON.stringify(request)).replace(/-/g,'%2D')} -->`;
export function withLocalResponseBinding(document:string,request:ResponseRequest){
  const region=responseRegion(document,request.id)!;
  return document.slice(0,region.from)+responseBindingComment(request)+'\n'+document.slice(region.from);
}
