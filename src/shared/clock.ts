export type TimerHandle=number|ReturnType<typeof setTimeout>;
interface RuntimeClock {
  setTimeout(this:void,callback:()=>void,milliseconds:number):TimerHandle;
  clearTimeout(this:void,handle:TimerHandle|undefined):void;
  setInterval(this:void,callback:()=>void,milliseconds:number):TimerHandle;
  clearInterval(this:void,handle:TimerHandle|undefined):void;
}

// Node-based service tests have no browser window. Resolve their host clock at
// call time so the Node test timer API can control it. Obsidian captures the
// owning window and uses that same owner to schedule and cancel each timer.
const fallback={
  get setTimeout(){return setTimeout;},
  get clearTimeout(){return clearTimeout;},
  get setInterval(){return setInterval;},
  get clearInterval(){return clearInterval;},
};
type TimerWindow=Pick<Window,'setTimeout'|'clearTimeout'|'setInterval'|'clearInterval'>;
function createClock(owner?:TimerWindow):RuntimeClock{
  const timeoutWindow=owner&&typeof owner.setTimeout==='function'&&typeof owner.clearTimeout==='function'?owner:undefined;
  const intervalWindow=owner&&typeof owner.setInterval==='function'&&typeof owner.clearInterval==='function'?owner:undefined;
  return {
    setTimeout(callback,milliseconds){
      return timeoutWindow?timeoutWindow.setTimeout(callback,milliseconds):fallback.setTimeout(callback,milliseconds);
    },
    clearTimeout(handle){
      if(handle===undefined)return;
      if(timeoutWindow&&typeof handle==='number')timeoutWindow.clearTimeout(handle);
      else fallback.clearTimeout(handle);
    },
    setInterval(callback,milliseconds){
      return intervalWindow?intervalWindow.setInterval(callback,milliseconds):fallback.setInterval(callback,milliseconds);
    },
    clearInterval(handle){
      if(handle===undefined)return;
      if(intervalWindow&&typeof handle==='number')intervalWindow.clearInterval(handle);
      else fallback.clearInterval(handle);
    },
  };
}
const serviceClock=createClock(typeof window==='undefined'?undefined:window);
export const scheduleTimeout=serviceClock.setTimeout,cancelTimeout=serviceClock.clearTimeout;
export function clockForDocument(document?:Document):RuntimeClock{
  return document?.defaultView?createClock(document.defaultView):serviceClock;
}
