import {isRecord,optionalString} from '../shared/values';

/** A thread from T3's list that runs, waits for an answer or has background work. */
export function isRemoteThreadBusy(thread:Record<string,unknown>):boolean {
  const session=isRecord(thread.session)?thread.session:undefined;
  const latestTurn=isRecord(thread.latestTurn)?thread.latestTurn:undefined;
  const status=optionalString(thread.status);
  const activityStatus=optionalString(thread.activityRunStatus);
  const pendingRequest=isRecord(thread.pendingRuntimeRequest)?thread.pendingRuntimeRequest:undefined;
  const pendingTasks=Array.isArray(thread.pendingBackgroundTasks)?thread.pendingBackgroundTasks:undefined;
  return Boolean(
    optionalString(thread.activeRunId)
    ||optionalString(session?.activeTurnId)
    ||latestTurn?.state==='running'
    ||(status&&['preparing','starting','running','waiting'].includes(status))
    ||(activityStatus&&['preparing','starting','running','waiting'].includes(activityStatus))
    ||thread.hasPendingApprovals===true
    ||thread.hasPendingUserInput===true
    ||(pendingRequest&&(!pendingRequest.status||pendingRequest.status==='pending'))
    ||thread.backgroundLiveness===true
    ||(pendingTasks&&pendingTasks.length>0),
  );
}
