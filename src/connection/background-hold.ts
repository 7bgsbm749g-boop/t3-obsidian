import {scheduleTimeout,cancelTimeout,type TimerHandle} from '../shared/clock';

/** iOS ends the extra time itself after about 30 seconds. A longer sound has no use. */
export const LONGEST_HOLD_MS=30_000;
/** About 96 dB below full scale: people cannot hear it, but WebKit does not count it as silence. */
export const INAUDIBLE_LEVEL=2**-16;
interface HeldSound {stop():void}

/** iOS suspends Obsidian about a second after the screen locks, which cuts off a
 * send that is still connecting. WebKit asks iOS for time to finish while a page
 * plays audio, and for ten seconds after the audio stops. iOS interrupts this
 * sound at the lock, so the send then has about ten seconds to reach T3. */
export class BackgroundHold {
  private holds=0;
  private sound?:HeldSound;
  private limit?:TimerHandle;
  constructor(private enabled:()=>boolean,private open:()=>HeldSound=openInaudibleSound){}
  /** Start in the event of the tap that sends. The result ends this hold once. */
  begin():()=>void{
    if(!this.enabled())return ()=>{};
    this.holds++;
    if(!this.sound)this.start();
    let ended=false;
    return ()=>{if(ended)return;ended=true;if(--this.holds===0)this.stop();};
  }
  dispose(){this.stop();}
  private start(){
    // Without the sound, the send works as it does without a hold.
    try{this.sound=this.open();this.limit=scheduleTimeout(()=>this.stop(),LONGEST_HOLD_MS);}catch{this.stop();}
  }
  private stop(){
    cancelTimeout(this.limit);this.limit=undefined;
    const sound=this.sound;this.sound=undefined;
    try{sound?.stop();}catch{/* The sound has no other owner. */}
  }
}
/** Web Audio mixes with other apps and does not end a recording in Obsidian. A
 * media element would stop the music of other apps, or need an audio session
 * type that does not allow recording. */
function openInaudibleSound():HeldSound{
  const context=new AudioContext(),source=context.createConstantSource();
  source.offset.value=INAUDIBLE_LEVEL;source.connect(context.destination);source.start();
  void context.resume().catch(()=>{/* iOS can refuse the sound. */});
  return {stop:()=>{source.stop();void context.close().catch(()=>{});}};
}
