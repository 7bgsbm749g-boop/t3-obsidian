import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readImportAccess} from '../src/conversations/import-access';
import type {ThreadAccess} from '../src/conversations/thread-stream';

function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};}
const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
const access:ThreadAccess={origin:'https://synthetic.invalid',api:async()=>({})};

test('cancelled connection setup returns promptly and a late access starts no read',async()=>{
 const controller=new AbortController(),opening=deferred<ThreadAccess>();let reads=0;
 const work=readImportAccess(()=>opening.promise,async()=>{reads++;return 'unexpected';},controller.signal);
 controller.abort();await assert.rejects(work,{name:'AbortError'});
 opening.resolve(access);await drain();assert.equal(reads,0);
});

test('cancellation returns promptly even if the read ignores the signal',async()=>{
 const controller=new AbortController(),pending=deferred<string>();let reading=false;
 const work=readImportAccess(async()=>access,()=>{reading=true;return pending.promise;},controller.signal);
 await drain();assert.equal(reading,true);controller.abort();await assert.rejects(work,{name:'AbortError'});
 pending.resolve('obsolete');await drain();
});

test('reads return their result or error while pre-cancelled reads do not open access',async()=>{
 assert.equal(await readImportAccess(async()=>access,async()=>42),42);
 await assert.rejects(readImportAccess(async()=>access,async()=>{throw Error('Read failed');}),/Read failed/);
 const controller=new AbortController();controller.abort();
 await assert.rejects(readImportAccess(async()=>{assert.fail('Do not start cancelled setup');},async()=>42,controller.signal),{name:'AbortError'});
});
