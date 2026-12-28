import {test} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {deviceState,writeDeviceStates} from '../src/storage/device-state';
import {sharedStateDatabase,closeSharedStateDatabase} from '../src/storage/local-state';

function setup(t:import('node:test').TestContext){
  closeSharedStateDatabase();globalThis.indexedDB=new IDBFactory();
  t.after(()=>closeSharedStateDatabase());
}
test('concurrent device operations reuse one connection and retain independent checkpoints',async t=>{
  setup(t);let opens=0;
  const open=indexedDB.open.bind(indexedDB);t.mock.method(indexedDB,'open',(...args:Parameters<typeof indexedDB.open>)=>{opens++;return open(...args);});
  await Promise.all([deviceState('pending',{phase:'prepared'}),deviceState('other-device',{pending:[]})]);
  assert.equal(opens,1);
  assert.deepEqual(await deviceState('pending'),{phase:'prepared'});
  await deviceState('pending',{phase:'created'});
  closeSharedStateDatabase();
  assert.deepEqual(await deviceState('pending'),{phase:'created'});
  assert.deepEqual(await deviceState('other-device'),{pending:[]});assert.equal(opens,2);
});
test('batched replicas commit together and a clone failure rolls back all earlier puts',async t=>{
  setup(t);
  await writeDeviceStates([['bindings',{destinations:['First.md','Second.md']}],['history',{revision:1}]]);
  await assert.rejects(writeDeviceStates([['bindings',{destinations:[]}],['history',()=>{}]]),/clone|cloned/i);
  closeSharedStateDatabase();
  assert.deepEqual(await deviceState('bindings'),{destinations:['First.md','Second.md']});
  assert.deepEqual(await deviceState('history'),{revision:1});
});
test('aborted durable checkpoints reject and do not erase the last replayable command',async t=>{
  setup(t);await deviceState('pending',{phase:'prepared',messageId:'stable'});
  const connections=Object.getPrototypeOf(await sharedStateDatabase()) as IDBDatabase,{transaction}=connections;
  t.mock.method(connections,'transaction',function(this:IDBDatabase,...args:Parameters<typeof transaction>){
    const tx=transaction.apply(this,args);queueMicrotask(()=>tx.abort());return tx;
  });
  await assert.rejects(deviceState('pending',{phase:'started'}),/storage|requests/);
  t.mock.restoreAll();closeSharedStateDatabase();
  assert.deepEqual(await deviceState('pending'),{phase:'prepared',messageId:'stable'});
});
test('version changes release the shared connection and failed opens can retry',async t=>{
  setup(t);await deviceState('retained',{id:'same-command'});
  const upgrade=indexedDB.open('send-to-t3-code',4);
  await new Promise<void>((resolve,reject)=>{upgrade.onsuccess=()=>{upgrade.result.close();resolve();};upgrade.onerror=()=>reject(upgrade.error);upgrade.onblocked=()=>reject(Error('Shared connection blocked upgrade'));});
  await assert.rejects(deviceState('retained'),/open local/);
  // Simulate a new installation/renderer after the failed versioned open.
  globalThis.indexedDB=new IDBFactory();
  await deviceState('new',{phase:'prepared'});assert.deepEqual(await deviceState('new'),{phase:'prepared'});
});

test('closing with a live transaction preserves its final save and unrelated opaque settings',async t=>{
  setup(t);const db=await sharedStateDatabase();
  const transaction=db.transaction('devices','readwrite');
  const complete=new Promise<void>((resolve,reject)=>{transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error);});
  transaction.objectStore('devices').put({pending:[],unknown:{nested:['preserve',7]}},'final');
  closeSharedStateDatabase();await complete;
  assert.deepEqual(await deviceState('final'),{pending:[],unknown:{nested:['preserve',7]}});
});

type Ending=string|null;
/** The system ends the first transactions, with this error or without one. */
async function endTransactions(t:import('node:test').TestContext,reason:Ending,count=1){
  const connections=Object.getPrototypeOf(await sharedStateDatabase()) as IDBDatabase,{transaction}=connections;let ended=0;
  const mock=t.mock.method(connections,'transaction',function(this:IDBDatabase,...args:Parameters<typeof transaction>){
    const tx=transaction.apply(this,args);if(ended<count){ended++;queueMicrotask(()=>(tx as unknown as {_abort(name:Ending):void})._abort(reason));}return tx;
  });
  return ()=>{mock.mock.restore();return ended;};
}
for(const reason of [null,'UnknownError'])test(`an operation that the system ended ${reason?'with '+reason:'without an error'} works once more`,async t=>{
  setup(t);await deviceState('pending',{phase:'prepared'});
  let ended=await endTransactions(t,reason);
  await deviceState('pending',{phase:'started'});assert.equal(ended(),1);
  ended=await endTransactions(t,reason);
  assert.deepEqual(await deviceState('pending'),{phase:'started'});assert.equal(ended(),1);
  ended=await endTransactions(t,reason);
  await writeDeviceStates([['bindings',{revision:2}],['history',{revision:3}]]);assert.equal(ended(),1);
  assert.deepEqual(await deviceState('bindings'),{revision:2});assert.deepEqual(await deviceState('history'),{revision:3});
});
test('a closed connection whose close event did not arrive is replaced',async t=>{
  setup(t);(await sharedStateDatabase()).close();
  await deviceState('pending',{phase:'closed'});assert.deepEqual(await deviceState('pending'),{phase:'closed'});
});
test('a repeated write does not replace a newer value',async t=>{
  setup(t);await endTransactions(t,null);
  await Promise.all([deviceState('pending',{revision:1}),deviceState('pending',{revision:2})]);
  assert.deepEqual(await deviceState('pending'),{revision:2});
});
test('full storage fails a write at once, and a second ended transaction fails it too',async t=>{
  setup(t);await deviceState('pending',{phase:'prepared'});
  let ended=await endTransactions(t,'QuotaExceededError',9);
  await assert.rejects(deviceState('pending',{phase:'started'}),/Free device storage/);assert.equal(ended(),1);
  ended=await endTransactions(t,null,9);
  await assert.rejects(deviceState('pending',{phase:'started'}),/Free device storage/);assert.equal(ended(),2);
  assert.deepEqual(await deviceState('pending'),{phase:'prepared'});
});
