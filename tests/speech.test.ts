import {test} from 'node:test';
import assert from 'node:assert/strict';
import {environmentApi} from '../src/connection/direct';
import {SpeechSetupError,speechService,speechUpload,transcribeSpeech} from '../src/connection/speech';
import {T3ContentError,T3HttpError} from '../src/conversations/thread-access-cache';

const api=(replies:Record<string,unknown>,calls:any[]=[])=>(async(path:string,payload?:unknown)=>{calls.push([path,payload]);const reply=replies[path];if(reply instanceof Error)throw reply;return reply;}) as any;

test('the upload frame holds the options length, the options, then Float32 samples',()=>{
 const samples=new Float32Array([9,0,.5,-1]).subarray(1),body=speechUpload(samples),length=new DataView(body.buffer).getUint32(0,true);
 const options=JSON.parse(new TextDecoder().decode(body.subarray(4,4+length)));
 assert.equal(options.speechLanguage,'auto');assert.equal(options.speechSilenceFiltering,true);
 assert.deepEqual([...new Float32Array(body.slice(4+length).buffer)],[0,.5,-1]);
});
test('samples that overshoot full scale are limited, because T3 refuses the whole recording otherwise',()=>{
 const samples=new Float32Array([1.25,-1.5,.5]),body=speechUpload(samples),length=new DataView(body.buffer).getUint32(0,true);
 assert.deepEqual([...new Float32Array(body.slice(4+length).buffer)],[1,-1,.5]);assert.equal(samples[0],1.25);
});
test('16-bit samples mark the options length and take half the bytes',()=>{
 const samples=new Float32Array([9,0,.5,-1,1.5]).subarray(1),body=speechUpload(samples,'de',true),header=new DataView(body.buffer).getUint32(0,true),length=header-0x8000_0000;
 assert.ok(length>0);assert.equal(JSON.parse(new TextDecoder().decode(body.subarray(4,4+length))).speechLanguage,'de');
 assert.deepEqual([...new Int16Array(body.slice(4+length).buffer)],[0,16384,-32768,32767]);
});
test('16-bit samples go only to a machine that reads them',async()=>{
 const sizes=async(capabilities?:Record<string,unknown>)=>{const calls:any[]=[];await transcribeSpeech(Object.assign(api({'/api/voice/transcribe':{text:''}},calls),{capabilities}),{path:'/api/voice/transcribe'},new Float32Array(1000));return calls[0][1].byteLength;};
 assert.equal(await sizes()-await sizes({voicePcm16:true}),2000);assert.equal(await sizes({voicePcm16:false}),await sizes());
});
test('the machine’s own model is preferred; a cloud service is named; neither explains the setup',async()=>{
 const ready={supported:true,state:'ready'},missing={supported:true,state:'missing-model'},calls:any[]=[];
 assert.deepEqual(await speechService(api({'/api/voice/status':ready},calls),'de'),{path:'/api/voice/transcribe'});assert.equal(calls.length,1);
 for(const status of [missing,{supported:false,reason:'platform'}])assert.deepEqual(await speechService(api({'/api/voice/status':status,'/api/voice/cloud/keys':{openai:false,xai:true}}),'de'),{path:'/api/voice/cloud/xai/transcribe',cloud:'xAI'});
 await assert.rejects(speechService(api({'/api/voice/status':missing,'/api/voice/cloud/keys':{openai:false,xai:false,openrouter:true}}),'de'),SpeechSetupError);
 await assert.rejects(speechService(api({'/api/voice/status':new T3HttpError(404,'T3 returned HTTP 404.')}),'de'),SpeechSetupError);
 await assert.rejects(speechService(api({'/api/voice/status':missing,'/api/voice/cloud/keys':new T3ContentError('T3 returned an invalid response; response contents withheld.')}),'de'),T3ContentError);
});
test('a refusal says what the user can do, and an unknown one keeps its status',async()=>{
 const refused=async(service:any,reason?:string,status=422)=>{try{await transcribeSpeech(api({[service.path]:new T3HttpError(status,`T3 returned HTTP ${status}.`,reason)}),service,new Float32Array(1));}catch(error){return (error as Error).message;}return '';};
 const cloud={path:'/api/voice/cloud/openai/transcribe',cloud:'OpenAI'},local={path:'/api/voice/transcribe'};
 assert.match(await refused(cloud,'rejected-key'),/^OpenAI refused the key\. Check its permissions and billing/);assert.match(await refused(cloud,'rate-limit'),/^OpenAI reached a usage limit/);
 assert.match(await refused(local,'speech_busy',400),/busy with other speech/);assert.equal(await refused(local,'constructor',400),'T3 returned HTTP 400.');assert.equal(await refused(local,undefined,500),'T3 returned HTTP 500.');
});
test('a model that cannot detect the language is told the user’s language when it knows it',async()=>{
 const fixed={supported:true,state:'ready',supportsLanguageDetection:false,languages:['en','de','es','fr']},told=async(status:unknown,language:string)=>(await speechService(api({'/api/voice/status':status}),language)).language;
 assert.equal(await told(fixed,'de'),'de');assert.equal(await told(fixed,'pt-BR'),undefined);assert.equal(await told({...fixed,languages:['en','pt']},'pt-BR'),'pt');
 assert.equal(await told({...fixed,supportsLanguageDetection:true},'de'),undefined);assert.equal(await told({supported:true,state:'ready'},'de'),undefined);
 const path='/api/voice/transcribe',calls:any[]=[];await transcribeSpeech(api({[path]:{text:'Hallo.'}},calls),{path,language:'de'},new Float32Array(1));
 const body=calls[0][1] as Uint8Array;assert.equal(JSON.parse(new TextDecoder().decode(body.subarray(4,4+new DataView(body.buffer).getUint32(0,true)))).speechLanguage,'de');
});
test('an invalid transcription is rejected and text is trimmed',async()=>{
 const service={path:'/api/voice/transcribe'},samples=new Float32Array(2);
 assert.equal(await transcribeSpeech(api({[service.path]:{text:' Spoken. '}}),service,samples),'Spoken.');
 await assert.rejects(transcribeSpeech(api({[service.path]:{}}),service,samples),/invalid transcription/);
});
test('T3 without voice input sends its web page, and a refused request its reason',async()=>{
 const url='https://fixture.example',replies:Record<string,()=>Response>={'/.well-known/t3/environment':()=>Response.json({environmentId:'env',label:'Fixture',orchestrationProtocolVersion:2,capabilities:{voicePcm16:true}}),
  '/api/voice/status':()=>new Response('<!doctype html><title>T3</title>',{headers:{'content-type':'text/html'}}),
  '/api/voice/transcribe':()=>Response.json({_tag:'EnvironmentRequestInvalidError',code:'invalid_request',reason:'speech_busy',traceId:'private'},{status:400}),
  '/api/page':()=>new Response('{"reason":"thread_not_found"}',{status:404,headers:{'content-type':'text/html'}}),'/api/odd':()=>Response.json({reason:'Free text from a server'},{status:404})};
 const connection=await environmentApi({id:'c',url,environmentId:'env'} as any,{token:'synthetic',expiresAt:Date.now()+600_000,environmentId:'env',url},(async(target:any)=>replies[String(target).slice(url.length)]()) as any);
 assert.equal(connection.capabilities?.voicePcm16,true);
 await assert.rejects(speechService(connection,'de'),(error:unknown)=>error instanceof SpeechSetupError&&/Update T3 on this machine/.test(error.message));
 await assert.rejects(transcribeSpeech(connection,{path:'/api/voice/transcribe'},new Float32Array(1)),/busy with other speech/);
 for(const [path,reason] of [['/api/voice/transcribe','speech_busy'],['/api/page',undefined],['/api/odd',undefined]] as const)await assert.rejects(connection(path),(error:unknown)=>error instanceof T3HttpError&&error.reason===reason&&!/private|Free text/.test(error.message));
});
test('the authenticated transport sends audio as raw bytes and other requests as JSON',async()=>{
 const url='https://fixture.example',requests:any[]=[];
 const fetcher=async(target:any,options:any)=>{if(String(target).endsWith('/.well-known/t3/environment'))return Response.json({environmentId:'env',label:'Fixture',orchestrationProtocolVersion:2});requests.push([target,options]);return Response.json({text:'Spoken.'});};
 const connection=await environmentApi({id:'c',url,environmentId:'env'} as any,{token:'synthetic',expiresAt:Date.now()+600_000,environmentId:'env',url},fetcher as any);
 assert.equal(await transcribeSpeech(connection,{path:'/api/voice/transcribe'},new Float32Array(2)),'Spoken.');
 await connection('/api/other',{a:1});
 const [[target,audio],[,json]]=requests;
 assert.equal(target,url+'/api/voice/transcribe');assert.equal(audio.headers['Content-Type'],'application/octet-stream');assert.ok(audio.body instanceof Uint8Array);assert.equal(audio.headers.Authorization,'Bearer synthetic');
 assert.equal(json.headers['Content-Type'],'application/json');assert.equal(json.body,'{"a":1}');
});
