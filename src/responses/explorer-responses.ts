import type {ResponseRequest} from './response-model';
import type {InlineTurn} from '../conversations/inline-thread';

export interface CompletionSource {environmentId:string;projectId:string;threadId:string;runId:string;completedAt?:string}
/** Only canonical run timestamps can acknowledge a result in T3. */
export function completionSource(request:Pick<ResponseRequest,'threadEnvironmentId'|'projectId'|'threadId'>,turn:InlineTurn|undefined):CompletionSource|undefined {
  if(!turn||turn.state!=='completed'||!turn.turnId||!request.threadEnvironmentId||!request.projectId||!request.threadId)return;
  return {environmentId:request.threadEnvironmentId,projectId:request.projectId,threadId:request.threadId,runId:turn.turnId,
    ...(turn.completedAt&&Number.isFinite(Date.parse(turn.completedAt))?{completedAt:turn.completedAt}:{})};
}

/** A read-only projection of response bindings, never a second run lifecycle. */
export interface ExplorerResponse {
  id:string;notePath:string;
  active:boolean;input:boolean;complete:boolean;completionId:string;completion?:CompletionSource;
}
export interface NoteIndicator {active:number;input:number;complete:number;total:number;unread?:number}
export function noteIndicators(responses:ExplorerResponse[],exists:(path:string)=>boolean):Map<string,NoteIndicator> {
  const notes=new Map<string,NoteIndicator>();
  for(const response of responses){
    if(!exists(response.notePath))continue;
    const note=notes.get(response.notePath)??{active:0,input:0,complete:0,total:0};
    note.active+=Number(response.active);note.input+=Number(response.input);note.complete+=Number(response.complete);note.total++;
    notes.set(response.notePath,note);
  }
  return notes;
}
