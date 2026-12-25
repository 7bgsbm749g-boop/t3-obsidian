import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {validateClientCommand} from '../src/app/client-command';

test('legacy reload requests are rejected even with a complete release description',()=>{
 const command={version:1,id:randomUUID(),kind:'reload-client',releaseVersion:'0.0.429',runtimeSha256:{'main.js':'a'.repeat(64),'manifest.json':'b'.repeat(64),'styles.css':'c'.repeat(64)}};
 assert.throws(()=>validateClientCommand(command),/Invalid client command/);
});
test('failure logs and diagnostic settings retain their existing validation',()=>{
 const command={version:1,id:randomUUID(),kind:'send-failure-log',since:'2026-10-09T17:40:00Z'};
 for(const value of [command,{version:1,id:randomUUID(),kind:'client-status'},{version:1,id:randomUUID(),kind:'diagnostic-settings',diagnosticPreferences:{connection:true}}])assert.equal(validateClientCommand(value),value);
 for(const value of [{...command,since:'yesterday'},{...command,kind:'client-status'},{...command,releaseVersion:'0.0.429'},{...command,runtimeSha256:{}},{version:1,id:randomUUID(),kind:'app:save'}])assert.throws(()=>validateClientCommand(value));
});
