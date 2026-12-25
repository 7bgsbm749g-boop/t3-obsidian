import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readPrivateStorageRoute} from '../src/storage/private-storage';

test('a private storage route is read only for its own vault and never points inside it',()=>{
  const route={version:1,workspaceRoot:'/vault',configDir:'.obsidian',storageRoot:'/private'},read=(value:unknown)=>readPrivateStorageRoute(JSON.stringify(value),'/vault','.obsidian');
  assert.equal(readPrivateStorageRoute(undefined,'/vault','.obsidian'),undefined);
  assert.deepEqual(read(route),route);assert.equal(read({...route,storageRoot:'D:\\private'})?.storageRoot,'D:\\private');
  for(const change of [{storageRoot:'/vault'},{storageRoot:'/vault/inside'},{storageRoot:'relative'},{workspaceRoot:'/other'},{configDir:'.other'},{version:2}])assert.throws(()=>read({...route,...change}),/Invalid/);
});
