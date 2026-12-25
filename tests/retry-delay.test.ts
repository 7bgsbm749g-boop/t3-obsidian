import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RetryDelay} from '../src/shared/retry-delay';

test('repeated failures space out attempts up to a limit, for each target alone',()=>{
 let now=0;const delay=new RetryDelay(4500,29_500,()=>now),attempts:number[]=[];
 for(;now<=120_000;now+=5000)if(delay.ready('offline')){attempts.push(now);delay.failed('offline',now);}
 assert.deepEqual(attempts,[0,5000,15_000,35_000,65_000,95_000]);assert.equal(delay.ready('online'),true);
});
test('a slow failure does not extend its pause, and success or new connectivity ends it',()=>{
 let now=0;const delay=new RetryDelay(4500,29_500,()=>now);
 now=12_000;delay.failed('machine',0);assert.equal(delay.ready('machine'),true);
 delay.failed('machine',now);assert.equal(delay.ready('machine'),false);delay.succeeded('machine');assert.equal(delay.ready('machine'),true);
 delay.failed('machine',now);assert.equal(delay.ready('machine'),false);now+=4500;assert.equal(delay.ready('machine'),true,'Success starts again from the first delay');
 delay.failed('machine',now);delay.failed('other',now);delay.clear();assert.equal(delay.ready('machine')&&delay.ready('other'),true);
});
