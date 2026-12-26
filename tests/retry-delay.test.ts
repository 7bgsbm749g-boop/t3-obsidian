import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RetryDelay} from '../src/shared/retry-delay';

for(const [duration,expected] of [[0,[0,5000,15_000,35_000,65_000,95_000]],[24_000,[0,30_000,65_000,105_000]]] as const)test(`failures that take ${duration/1000} seconds are spaced out up to a limit`,()=>{
 let now=0;const delay=new RetryDelay(4000,29_000,()=>now),attempts:number[]=[];
 // A regular check starts an attempt when one is allowed and none is running.
 for(let check=0;check<=120_000;check+=5000)if(check>=now){now=check;if(delay.ready('offline')){attempts.push(check);now+=duration;delay.failed('offline');}}
 assert.deepEqual(attempts,expected);assert.equal(delay.ready('online'),true);
});
test('success or new connectivity ends the pause',()=>{
 let now=0;const delay=new RetryDelay(4000,29_000,()=>now);
 delay.failed('machine');delay.failed('machine');now=4000;assert.equal(delay.ready('machine'),false);delay.succeeded('machine');assert.equal(delay.ready('machine'),true);
 delay.failed('machine');now+=4000;assert.equal(delay.ready('machine'),true,'Success starts again from the first delay');
 delay.failed('machine');delay.failed('other');delay.retry('machine');assert.equal(delay.ready('machine'),true);assert.equal(delay.ready('other'),false,'A change on one machine keeps the pause of the others');
 delay.failed('machine');delay.clear();assert.equal(delay.ready('machine')&&delay.ready('other'),true);
});
