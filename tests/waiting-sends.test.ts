import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {WaitingSends,WAITING_PAUSES_MS} from '../src/connection/waiting-sends';

const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
async function withTimers(run:(advance:(ms:number)=>Promise<void>)=>Promise<void>){
  mock.timers.enable({apis:['setTimeout']});
  try{await run(async ms=>{await settle();mock.timers.tick(ms);await settle();});}finally{mock.timers.reset();}
}
/** A machine that finishes a message only while it is reachable. */
function fixture(){
  const state={hidden:false,reachable:false,attempts:[] as string[]};
  const sends=new WaitingSends<string>(async item=>{state.attempts.push(item);if(item==='broken')throw Error('Synthetic failure');return state.reachable;},()=>state.hidden);
  return {state,sends};
}

test('waiting messages are attempted in order, with longer pauses, until they are finished',()=>withTimers(async advance=>{
  const {state,sends}=fixture();sends.add('first');sends.add('second');
  for(const [index,pause] of [...WAITING_PAUSES_MS,WAITING_PAUSES_MS.at(-1)!].entries()){
    await advance(pause-1);assert.equal(state.attempts.length,2*index);
    await advance(1);assert.deepEqual(state.attempts.slice(2*index),['first','second']);
  }
  state.reachable=true;await advance(WAITING_PAUSES_MS.at(-1)!);assert.deepEqual(sends.items,[]);
  const count=state.attempts.length;await advance(10*WAITING_PAUSES_MS.at(-1)!);assert.equal(state.attempts.length,count);
}));
test('a closed Obsidian attempts nothing, and its return attempts at once',()=>withTimers(async advance=>{
  const {state,sends}=fixture();state.hidden=true;state.reachable=true;sends.add('message');sends.opened();
  await advance(60*60_000);assert.deepEqual(state.attempts,[]);
  state.hidden=false;sends.opened();await settle();assert.deepEqual(state.attempts,['message']);assert.deepEqual(sends.items,[]);
}));
test('one attempt runs at a time, and a failure of one message does not stop the others',()=>withTimers(async advance=>{
  const {state,sends}=fixture();sends.add('broken');sends.add('message');state.reachable=true;
  await Promise.all([sends.flush(),sends.flush()]);
  assert.deepEqual(state.attempts,['broken','message']);assert.deepEqual(sends.items,['broken']);
  sends.dispose();await advance(10*WAITING_PAUSES_MS.at(-1)!);assert.equal(state.attempts.length,2);
}));
