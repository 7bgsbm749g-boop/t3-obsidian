import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {webcrypto} from 'node:crypto';
import {refreshAccount,discoverMachines,CloudError,CLOUD} from '../src/connection/cloud';
globalThis.indexedDB=indexedDB;
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
const response=(data:any,status=200)=>new Response(JSON.stringify(data),{status});
const account={accessToken:'cloud-access',refreshToken:'refresh-secret',expiresAt:Date.now()+300000,identity:'Account'};

test('an account refresh rotates its tokens and an error does not expose the server description',async()=>{
 const refreshed=await refreshAccount({...account,expiresAt:0},(async(_u:any,o:any)=>{assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');const body=new URLSearchParams(o.body);assert.equal(body.get('client_id'),CLOUD.clientId);assert.equal(body.get('refresh_token'),'refresh-secret');return response({access_token:'rotated',refresh_token:'rotated-refresh',expires_in:600,token_type:'bearer'});}) as any);assert.equal(refreshed.refreshToken,'rotated-refresh');
 await assert.rejects(refreshAccount({...account,expiresAt:0},(async()=>response({error:'access_denied',error_description:'SECRET'},400)) as any),e=>e instanceof CloudError&&!e.message.includes('SECRET'));
});

test('cloud discovery uses only the account token at the relay and rejects unsafe machine addresses',async()=>{
 const machine={environmentId:'env',name:'Laptop',url:'https://t3.example'};
 const mock=async(url:any,o:any)=>{assert.equal(url,CLOUD.relay+'/v1/environments');assert.equal(o.headers.Authorization,'Bearer cloud-access');assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');return response({environments:[{environmentId:'env',label:'Laptop',endpoint:{httpBaseUrl:machine.url}}]});};
 assert.deepEqual(await discoverMachines(account,mock as any),[machine]);
 await assert.rejects(discoverMachines(account,(async()=>response({environments:[{environmentId:'env',label:'Bad',endpoint:{httpBaseUrl:'http://private-server'}}]})) as any),/HTTPS/);
 assert.deepEqual(await discoverMachines(account,(async()=>response({environments:[]})) as any),[]);
});
