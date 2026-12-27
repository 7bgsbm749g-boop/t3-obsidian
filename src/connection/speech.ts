import type {T3Api} from './t3-rpc';
import {isRecord} from '../shared/values';
import {T3ContentError,T3HttpError} from '../conversations/thread-access-cache';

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

/** This bit in the options' length marks 16-bit samples. */
const PCM16_FLAG=0x8000_0000;

/** T3's upload frame: the options' byte length, the options, then little-endian samples: Float32, or 16-bit integers with half the bytes.
 * Decoding and resampling loud speech can overshoot full scale, and T3 refuses a recording with one sample outside it. */
export function speechUpload(recorded:Float32Array,language='auto',pcm16=false):Uint8Array<ArrayBuffer>{
 const limited=recorded.map(sample=>Math.max(-1,Math.min(1,sample))),samples=pcm16?Int16Array.from(limited,sample=>Math.round(sample*(sample<0?32768:32767))):limited;
 const options=new TextEncoder().encode(JSON.stringify({...OPTIONS,speechLanguage:language})),body=new Uint8Array(4+options.byteLength+samples.byteLength);
 new DataView(body.buffer).setUint32(0,options.byteLength+(pcm16?PCM16_FLAG:0),true);body.set(options,4);
 body.set(new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength),4+options.byteLength);
 return body;
}

/** What the user can do about a refusal, by the reason that T3 gives. */
const REFUSALS:Readonly<Record<string,(cloud:string)=>string>>={
 'missing-key':cloud=>`This T3 machine no longer has a key for ${cloud}. Add one in T3’s voice settings.`,
 'key-changed':cloud=>`The key for ${cloud} changed before the recording was sent.`,
 'unreadable-key':cloud=>`This T3 machine cannot read its key for ${cloud}. Unlock its key storage, or save the key again in T3’s voice settings.`,
 'rejected-key':cloud=>`${cloud} refused the key. Check its permissions and billing, or change it in T3’s voice settings.`,
 'rate-limit':cloud=>`${cloud} reached a usage limit. Check the quota of the account, or try again later.`,
 'model-unavailable':cloud=>`The speech model is not available on ${cloud}. Check which models the key can use.`,
 'unavailable':cloud=>`${cloud} could not transcribe the recording. Try again later.`,
 'speech_busy':()=>'This T3 machine is busy with other speech. Try again in a moment.',
 'invalid_audio':()=>'T3 could not read the recording.',
 'speech_unavailable':()=>'This T3 machine cannot run a speech model. Add a cloud speech key in T3’s voice settings.',
 'speech_model_unmatched':()=>'The speech model on this T3 machine is not ready. Check it in T3’s voice settings.',
};
/** `asking` is the request that shows whether T3 has voice input at all: without it, T3 sends its web page. */
async function voiceRequest<T>(work:()=>Promise<T>,{asking=false,cloud='The cloud service'}={}):Promise<T>{
 try{return await work();}catch(error){
  if(error instanceof T3HttpError&&error.status===404||asking&&error instanceof T3ContentError)throw new SpeechSetupError('Update T3 on this machine to use voice input.',{cause:error});
  const refusal=error instanceof T3HttpError&&error.reason!==undefined&&Object.hasOwn(REFUSALS,error.reason)?REFUSALS[error.reason]:undefined;
  throw refusal?Error(refusal(cloud),{cause:error}):error;
 }
}

/** The machine's own model when one is installed, else the first cloud service it has a key for.
 * T3 takes the speech for English when a model cannot detect the language and is not told `language`, the user's own. */
export function speechService(api:T3Api,language:string,signal?:AbortSignal):Promise<SpeechService>{return voiceRequest(async()=>{
 const status=await voiceRequest(()=>api('/api/voice/status',undefined,{signal}),{asking:true});
 if(isRecord(status)&&status.supported===true&&status.state!=='missing-model'){
  const [spoken]=language.toLowerCase().split('-'),tell=status.supportsLanguageDetection===false&&Array.isArray(status.languages)&&status.languages.includes(spoken);
  return {path:'/api/voice/transcribe',...(tell?{language:spoken}:{})};
 }
 const keys=await api('/api/voice/cloud/keys',undefined,{signal});
 for(const [provider,cloud] of Object.entries(CLOUD_PROVIDERS))if(isRecord(keys)&&keys[provider]===true)return {path:`/api/voice/cloud/${provider}/transcribe`,cloud};
 throw new SpeechSetupError('Voice input is not set up on this T3 machine. Install a speech model or add a cloud speech key in T3’s voice settings.');
});}

export function transcribeSpeech(api:T3Api,service:SpeechService,samples:Float32Array,signal?:AbortSignal):Promise<string>{return voiceRequest(async()=>{
 const result=await api(service.path,speechUpload(samples,service.language,api.capabilities?.voicePcm16===true),{signal});
 if(!isRecord(result)||typeof result.text!=='string')throw Error('T3 returned an invalid transcription.');
 return result.text.trim();
},{cloud:service.cloud});}
