import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {BackgroundHold,INAUDIBLE_LEVEL,LONGEST_HOLD_MS} from '../src/connection/background-hold';

function fixture(enabled=true){
  const calls:string[]=[];
  return {calls,hold:new BackgroundHold(()=>enabled,()=>{calls.push('play');return {stop:()=>{calls.push('stop');}};})};
}

test('a send holds one sound, which starts at once and stops with the send',()=>{
  const {hold,calls}=fixture(),end=hold.begin();
  assert.deepEqual(calls,['play']);
  end();end();assert.deepEqual(calls,['play','stop']);
});

test('overlapping parts of a send share the sound until the last one ends',()=>{
  const {hold,calls}=fixture(),preparing=hold.begin(),dispatch=hold.begin();
  preparing();assert.deepEqual(calls,['play']);
  dispatch();assert.deepEqual(calls,['play','stop']);
  hold.begin()();assert.deepEqual(calls,['play','stop','play','stop']);
});

test('other platforms play nothing',()=>{
  const {hold,calls}=fixture(false);
  hold.begin()();assert.deepEqual(calls,[]);
});

test('a send that never ends stops the sound at the limit, and unload stops it at once',()=>{
  mock.timers.enable({apis:['setTimeout']});
  try{
    const slow=fixture(),end=slow.hold.begin();
    mock.timers.tick(LONGEST_HOLD_MS-1);assert.deepEqual(slow.calls,['play']);
    mock.timers.tick(1);assert.deepEqual(slow.calls,['play','stop']);
    end();assert.deepEqual(slow.calls,['play','stop']);
    const unloaded=fixture();unloaded.hold.begin();unloaded.hold.dispose();
    assert.deepEqual(unloaded.calls,['play','stop']);
  }finally{mock.timers.reset();}
});

/** The parts of Web Audio that the sound uses. */
function webAudio(calls:string[],options:{resume?:()=>Promise<void>}={}){
  return class {
    destination='speaker';
    createConstantSource(){
      const offset={value:1};
      return {offset,connect:(to:unknown)=>calls.push(`connect:${String(to)}:${offset.value}`),start:()=>calls.push('start'),stop:()=>calls.push('stop')};
    }
    resume(){calls.push('resume');return options.resume?.()??Promise.resolve();}
    close(){calls.push('close');return Promise.resolve();}
  };
}
async function withGlobals(values:Record<string,unknown>,run:()=>Promise<void>){
  const before=Object.keys(values).map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)] as const);
  for(const [name,value] of Object.entries(values))Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
  try{await run();}finally{for(const [name,old] of before)if(old)Object.defineProperty(globalThis,name,old);else Reflect.deleteProperty(globalThis,name);}
}

test('the sound is inaudible but not silent, and leaves the audio session of a recording alone',async()=>{
  const calls:string[]=[],audioSession=Object.freeze({type:'auto'});
  await withGlobals({AudioContext:webAudio(calls),navigator:{audioSession}},async()=>{
    const end=new BackgroundHold(()=>true).begin();
    assert.deepEqual(calls,[`connect:speaker:${INAUDIBLE_LEVEL}`,'start','resume']);
    assert.ok(INAUDIBLE_LEVEL>0&&INAUDIBLE_LEVEL<1e-4);
    end();assert.deepEqual(calls.slice(3),['stop','close']);
  });
});

test('refused or missing audio never fails the send',async()=>{
  const calls:string[]=[];
  await withGlobals({AudioContext:webAudio(calls,{resume:()=>Promise.reject(Error('NotAllowedError'))})},async()=>{
    const end=new BackgroundHold(()=>true).begin();await new Promise(resolve=>setImmediate(resolve));
    assert.doesNotThrow(end);assert.equal(calls.at(-1),'close');
  });
  await withGlobals({AudioContext:undefined},async()=>{assert.doesNotThrow(()=>new BackgroundHold(()=>true).begin()());});
});
