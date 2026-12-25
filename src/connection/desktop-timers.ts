import {Platform} from 'obsidian';

// Renderer timers can throttle in a background window. Native timers keep the
// connection coordination running while Obsidian is hidden.
export async function desktopTimers(){
  if(Platform.isDesktop){
  const {setInterval,clearInterval}=await import('node:timers');
  return {
    interval(this:void,callback:()=>void,milliseconds:number):()=>void {
      const timer=setInterval(callback,milliseconds);timer.unref();
      return ()=>clearInterval(timer);
    },
  };
  }
  throw Error('Native coordination timers require desktop Obsidian.');
}
