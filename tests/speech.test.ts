import {test} from 'node:test';
import assert from 'node:assert/strict';
import {environmentApi} from '../src/connection/direct';
import {SpeechSetupError,speechService,speechUpload,transcribeSpeech} from '../src/connection/speech';
import {T3HttpError} from '../src/conversations/thread-access-cache';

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
test('the machine’s own model is preferred; a cloud service is named; neither explains the setup',async()=>{
 const ready={supported:true,state:'ready'},missing={supported:true,state:'missing-model'},calls:any[]=[];
 assert.deepEqual(await speechService(api({'/api/voice/status':ready},calls),'de'),{path:'/api/voice/transcribe'});assert.equal(calls.length,1);
 for(const status of [missing,{supported:false,reason:'platform'}])assert.deepEqual(await speechService(api({'/api/voice/status':status,'/api/voice/cloud/keys':{openai:false,xai:true}}),'de'),{path:'/api/voice/cloud/xai/transcribe',cloud:'xAI'});
 await assert.rejects(speechService(api({'/api/voice/status':missing,'/api/voice/cloud/keys':{openai:false,xai:false,openrouter:true}}),'de'),SpeechSetupError);
 await assert.rejects(speechService(api({'/api/voice/status':new T3HttpError(404,'T3 returned HTTP 404.')}),'de'),SpeechSetupError);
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
