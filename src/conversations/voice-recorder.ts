import {SPEECH_SAMPLE_RATE} from '../connection/speech';
import {cancelTimeout,scheduleTimeout,type TimerHandle} from '../shared/clock';

/** 25 minutes take 96 MB as Float32 samples. T3 Connect takes requests of up to 100 MB. */
const LONGEST_MINUTES=25;

function microphoneError(error:unknown):Error{
 const name=error instanceof Error||typeof DOMException==='function'&&error instanceof DOMException?error.name:'';
 const message=name==='NotAllowedError'?'Allow microphone access for Obsidian in your system settings, then try again.':name==='NotFoundError'?'No microphone was found.':name==='NotReadableError'?'The microphone is in use by another app. Close that app, then try again.':'The microphone could not be started.';
 return Object.assign(Error(message),{cause:error});
}

/** One recording from the default microphone. The microphone is released when the recording stops.
 * It uses the main window: Obsidian refuses the microphone to a pop-out window. */
export class VoiceRecorder {
 private chunks:Blob[]=[];private released=false;private stopped:Promise<void>;private limit?:TimerHandle;private meter?:{context:AudioContext;analyser:AnalyserNode;samples:Float32Array<ArrayBuffer>};
 private constructor(private stream:MediaStream,private recorder:MediaRecorder){
  recorder.addEventListener('dataavailable',event=>{this.chunks.push(event.data);});
  this.stopped=new Promise(resolve=>recorder.addEventListener('stop',()=>resolve(),{once:true}));
  // The meter only drives the animation: without it, recording still works.
  let context:AudioContext|undefined;
  try{context=new AudioContext();const analyser=context.createAnalyser();analyser.fftSize=1024;context.createMediaStreamSource(stream).connect(analyser);this.meter={context,analyser,samples:new Float32Array(analyser.fftSize)};}catch{void context?.close();}
 }
 /** How loud the microphone is now, from 0 to 1. */
 level():number{
  if(!this.meter)return 0;const {analyser,samples}=this.meter;analyser.getFloatTimeDomainData(samples);
  return Math.min(1,8*Math.sqrt(samples.reduce((sum,sample)=>sum+sample*sample,0)/samples.length));
 }
 /** `ended` gets the reason when the recording cannot go on. */
 static async start(ended:(reason:string)=>void):Promise<VoiceRecorder>{
  let stream:MediaStream|undefined,recording:VoiceRecorder|undefined;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   recording=new VoiceRecorder(stream,new MediaRecorder(stream));recording.recorder.start();
   for(const track of stream.getTracks())track.addEventListener('ended',()=>ended('The microphone disconnected.'),{once:true});
   recording.limit=scheduleTimeout(()=>ended(`A recording can be ${LONGEST_MINUTES} minutes long.`),LONGEST_MINUTES*60_000);
   return recording;
  }catch(error){if(recording)recording.release();else stream?.getTracks().forEach(track=>track.stop());throw microphoneError(error);}
 }
 private release(){if(this.released)return;this.released=true;cancelTimeout(this.limit);void this.meter?.context.close();this.meter=undefined;this.stream.getTracks().forEach(track=>track.stop());}
 stop(){if(this.recorder.state!=='inactive')this.recorder.stop();this.release();}
 /** Mono samples at T3's rate. The recording stays, so this can run again. */
 async finish():Promise<Float32Array>{
  this.stop();await this.stopped;
  const recorded=await new Blob(this.chunks,{type:this.recorder.mimeType}).arrayBuffer();if(!recorded.byteLength)return new Float32Array();
  // Rendering into one channel at the target rate mixes down and resamples.
  const decoded=await new OfflineAudioContext(1,1,SPEECH_SAMPLE_RATE).decodeAudioData(recorded);
  const context=new OfflineAudioContext(1,Math.max(1,decoded.length),SPEECH_SAMPLE_RATE),source=context.createBufferSource();
  source.buffer=decoded;source.connect(context.destination);source.start();
  return (await context.startRendering()).getChannelData(0);
 }
}
