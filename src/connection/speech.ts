import type {T3Api} from './t3-rpc';
import {isRecord} from '../shared/values';
import {T3HttpError} from '../conversations/thread-access-cache';

/** Nothing on the machine can transcribe a recording until the user changes its setup. */
export class SpeechSetupError extends Error {}
/** T3 reads mono audio at this rate only. */
export const SPEECH_SAMPLE_RATE=16_000;
/** OpenRouter also needs a chosen model, which T3 keeps per device, so it is not offered. */
const CLOUD_PROVIDERS={openai:'OpenAI',xai:'xAI',elevenlabs:'ElevenLabs'} as const;
/** `cloud` names the outside company that receives the recording. `language` is set for a model that must be told. */
export interface SpeechService {path:string;cloud?:string;language?:string}
/** T3's own defaults. Its clients keep these preferences per device and do not share them. */
const OPTIONS={speechTranslateToEnglish:false,speechCustomWords:[],speechRemoveFillerWords:true,speechSilenceFiltering:true};

/** T3's upload frame: the options' byte length, the options, then little-endian Float32 samples.
 * Decoding and resampling loud speech can overshoot full scale, and T3 refuses a recording with one sample outside it. */
export function speechUpload(recorded:Float32Array,language='auto'):Uint8Array<ArrayBuffer>{
 const samples=recorded.map(sample=>Math.max(-1,Math.min(1,sample)));
 const options=new TextEncoder().encode(JSON.stringify({...OPTIONS,speechLanguage:language})),body=new Uint8Array(4+options.byteLength+samples.byteLength);
 new DataView(body.buffer).setUint32(0,options.byteLength,true);body.set(options,4);
 body.set(new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength),4+options.byteLength);
 return body;
}

async function voiceRequest<T>(work:()=>Promise<T>):Promise<T>{
 try{return await work();}catch(error){
  if(error instanceof T3HttpError&&error.status===404)throw new SpeechSetupError('Update T3 on this machine to use voice input.',{cause:error});
  throw error;
 }
}

/** The machine's own model when one is installed, else the first cloud service it has a key for.
 * T3 takes the speech for English when a model cannot detect the language and is not told `language`, the user's own. */
export function speechService(api:T3Api,language:string,signal?:AbortSignal):Promise<SpeechService>{return voiceRequest(async()=>{
 const status=await api('/api/voice/status',undefined,{signal});
 if(isRecord(status)&&status.supported===true&&status.state!=='missing-model'){
  const [spoken]=language.toLowerCase().split('-'),tell=status.supportsLanguageDetection===false&&Array.isArray(status.languages)&&status.languages.includes(spoken);
  return {path:'/api/voice/transcribe',...(tell?{language:spoken}:{})};
 }
 const keys=await api('/api/voice/cloud/keys',undefined,{signal});
 for(const [provider,cloud] of Object.entries(CLOUD_PROVIDERS))if(isRecord(keys)&&keys[provider]===true)return {path:`/api/voice/cloud/${provider}/transcribe`,cloud};
 throw new SpeechSetupError('Voice input is not set up on this T3 machine. Install a speech model or add a cloud speech key in T3’s voice settings.');
});}

export function transcribeSpeech(api:T3Api,service:SpeechService,samples:Float32Array,signal?:AbortSignal):Promise<string>{return voiceRequest(async()=>{
 const result=await api(service.path,speechUpload(samples,service.language),{signal});
 if(!isRecord(result)||typeof result.text!=='string')throw Error('T3 returned an invalid transcription.');
 return result.text.trim();
});}
