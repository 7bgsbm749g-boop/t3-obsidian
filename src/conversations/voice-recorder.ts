import {SPEECH_SAMPLE_RATE} from '../connection/speech';

function microphoneError(error:unknown):Error{
 const name=error instanceof Error||typeof DOMException==='function'&&error instanceof DOMException?error.name:'';
 const message=name==='NotAllowedError'?'Allow microphone access for Obsidian in your system settings, then try again.':name==='NotFoundError'?'No microphone was found.':'The microphone could not be started.';
 return Object.assign(Error(message),{cause:error});
}

/** One recording from the default microphone. The microphone is released on finish and on cancel.
 * It uses the main window: Obsidian refuses the microphone to a pop-out window. */
export class VoiceRecorder {
 private chunks:Blob[]=[];private released=false;private meter?:{context:AudioContext;analyser:AnalyserNode;samples:Float32Array<ArrayBuffer>};
 private constructor(private stream:MediaStream,private recorder:MediaRecorder){
  recorder.addEventListener('dataavailable',event=>{this.chunks.push(event.data);});
  // The meter only drives the animation: without it, recording still works.
  try{const context=new AudioContext(),analyser=context.createAnalyser();analyser.fftSize=1024;context.createMediaStreamSource(stream).connect(analyser);this.meter={context,analyser,samples:new Float32Array(analyser.fftSize)};}catch{this.meter=undefined;}
 }
 /** How loud the microphone is now, from 0 to 1. */
 level():number{
  if(!this.meter)return 0;const {analyser,samples}=this.meter;analyser.getFloatTimeDomainData(samples);
  return Math.min(1,8*Math.sqrt(samples.reduce((sum,sample)=>sum+sample*sample,0)/samples.length));
 }
 static async start():Promise<VoiceRecorder>{
  let stream:MediaStream|undefined;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const recording=new VoiceRecorder(stream,new MediaRecorder(stream));recording.recorder.start();return recording;
  }catch(error){stream?.getTracks().forEach(track=>track.stop());throw microphoneError(error);}
 }
 private release(){if(this.released)return;this.released=true;void this.meter?.context.close();this.meter=undefined;this.stream.getTracks().forEach(track=>track.stop());}
 cancel(){if(this.recorder.state!=='inactive')this.recorder.stop();this.release();}
 /** Mono samples at T3's rate. The recording stays, so this can run again. */
 async finish():Promise<Float32Array>{
  if(this.recorder.state!=='inactive'){const stopped=new Promise<void>(resolve=>this.recorder.addEventListener('stop',()=>resolve(),{once:true}));this.recorder.stop();await stopped;}
  this.release();
  const recorded=await new Blob(this.chunks,{type:this.recorder.mimeType}).arrayBuffer();if(!recorded.byteLength)return new Float32Array();
  // Rendering into one channel at the target rate mixes down and resamples.
  const decoded=await new OfflineAudioContext(1,1,SPEECH_SAMPLE_RATE).decodeAudioData(recorded);
  const context=new OfflineAudioContext(1,Math.max(1,decoded.length),SPEECH_SAMPLE_RATE),source=context.createBufferSource();
  source.buffer=decoded;source.connect(context.destination);source.start();
  return (await context.startRendering()).getChannelData(0);
 }
}
