import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localSyncEvidence} from '../src/storage/local-sync-state';
test('Sync evidence reports the status of the native Sync plugin',()=>{
 for(const status of ['synced','syncing','paused','disconnected','error']){
  const app={internalPlugins:{getEnabledPluginById:()=>({vaultId:'remote',getStatus:()=>status})}};
  assert.deepEqual(localSyncEvidence(app),{provider:'obsidian-core',status});
 }
});
test('missing or failing private Sync APIs give evidence without a status',()=>{
 for(const app of [{},null])assert.deepEqual(localSyncEvidence(app),{provider:'external-or-none'});
 assert.deepEqual(localSyncEvidence({internalPlugins:{getEnabledPluginById(){throw Error('Unsupported');}}}),{provider:'unknown'});
});
