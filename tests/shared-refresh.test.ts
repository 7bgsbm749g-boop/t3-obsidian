import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SharedRefresh} from '../src/shared/shared-refresh';

test('a forced refresh starts after an unforced one, and later callers join it',async()=>{
 const refreshes=new SharedRefresh(),started:string[]=[],ends:Array<(error?:Error)=>void>=[];
 const run=(name:string,force:boolean)=>refreshes.run(force,()=>{started.push(name);return new Promise<void>((resolve,reject)=>{ends.push(error=>error?reject(error):resolve());});});
 const timer=run('timer',false),joined=run('joined',false),forced=run('forced',true),again=run('again',true),later=run('later',false);
 assert.deepEqual(started,['timer']);assert.equal(joined,timer);assert.equal(again,forced);assert.equal(later,forced);
 ends[0](Error('offline'));await assert.rejects(timer,/offline/);await Promise.resolve();assert.deepEqual(started,['timer','forced'],'A failed read does not stop the forced one');
 ends[1]();await forced;
 const next=run('next',false);assert.deepEqual(started,['timer','forced','next']);ends[2]();await next;
});
