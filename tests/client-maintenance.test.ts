import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {validateClientCommand} from '../src/app/client-command';

test('failure logs and diagnostic settings retain their existing validation',()=>{
 const command={version:1,id:randomUUID(),kind:'send-failure-log',since:'2026-10-09T17:40:00Z'};
 for(const value of [command,{version:1,id:randomUUID(),kind:'client-status'},{version:1,id:randomUUID(),kind:'diagnostic-settings',diagnosticPreferences:{connection:true}}])assert.equal(validateClientCommand(value),value);
 for(const value of [{...command,since:'yesterday'},{...command,kind:'client-status'},{...command,releaseVersion:'0.0.429'},{...command,runtimeSha256:{}},{version:1,id:randomUUID(),kind:'app:save'}])assert.throws(()=>validateClientCommand(value));
});
