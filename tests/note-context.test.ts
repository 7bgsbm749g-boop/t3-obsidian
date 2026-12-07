import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {noteContext,mergeNoteContexts,type NoteContextRecord} from '../src/notes/note-context';
import {validateAgentCommand} from '../src/notes/note-command';
import type {ResponseRequest} from '../src/responses/response-model';

const record=():NoteContextRecord=>({messageId:randomUUID(),threadId:randomUUID(),projectId:randomUUID(),environmentId:'env',notePath:'Source.md',bindingIds:[randomUUID(),randomUUID()],createdAt:'2026-10-16T12:00:00Z'});
function bindings(send:NoteContextRecord):ResponseRequest[]{return send.bindingIds.map((id,i)=>({version:4,localOnly:true,nativeProjection:true,responseContainer:true,initialOwner:randomUUID(),id,vaultId:'vault',host:{environmentId:'host',workspaceRoot:'/vault',directory:'.obsidian/t3-code/inline/v1'},notePath:`Destination ${i}.md`,threadId:send.threadId,messageId:send.messageId,projectId:send.projectId,threadEnvironmentId:send.environmentId,initialHash:'a'.repeat(64),createdAt:send.createdAt}));}
const vault={name:'QLO2',id:'vault',workspaceRoot:'/vault'};

test('exact context lookup returns all mirrored destinations without exposing prompt or credentials',()=>{
  const send=record(),other=record(),all=bindings(send),before=JSON.stringify(all);
  const result=noteContext({version:1,id:randomUUID(),kind:'note-context',notePath:'Source.md',threadId:send.threadId,messageId:send.messageId},[other,send],all,vault);
  assert.ok(result.ok);
  assert.deepEqual(result.context.destinations.map(item=>item.notePath),['Destination 0.md','Destination 1.md']);
  assert.equal(Object.hasOwn(result.context.send,'waitForOtherThreads'),false);assert.equal(result.context.destinations[0].stagingSupported,true);
  assert.equal(JSON.stringify(all),before);assert.doesNotMatch(JSON.stringify(result),/initialHash|initialOwner|initialInput|token|prompt/);
});
test('note-only lookup lists several sends newest first and identity filters must all agree',()=>{
  const first=record(),second={...record(),createdAt:'2026-10-16T12:05:00Z'},command={version:1 as const,id:randomUUID(),kind:'note-context' as const,notePath:'Source.md'};
  const several=noteContext(command,mergeNoteContexts([first,second]),[],vault);
  assert.ok(!several.ok);assert.match(several.error,/Several sends/);
  assert.deepEqual(several.candidates,[second,first].map(({messageId,threadId,projectId,environmentId,createdAt})=>({messageId,threadId,projectId,environmentId,createdAt})));
  const exact=noteContext({...command,threadId:second.threadId,messageId:second.messageId,environmentId:second.environmentId},[first,second],bindings(second),vault);assert.equal(exact.ok,true);
  for(const change of [{messageId:randomUUID()},{notePath:'Other.md'},{environmentId:'other'}])assert.throws(()=>noteContext({...command,threadId:first.threadId,...change},[first],bindings(first),vault),/No matching/);
  assert.throws(()=>noteContext({...command,messageId:first.messageId},[first],bindings(first).map(b=>({...b,vaultId:'foreign'})),vault),/unavailable/);
});
test('nonstream sends keep context without creating a destination and histories merge deterministically',()=>{
  const send={...record(),bindingIds:[]},other=record();
  const single=noteContext({version:1,id:randomUUID(),kind:'note-context',messageId:send.messageId},[send],[],vault);assert.ok(single.ok);assert.equal(single.context.destinations.length,0);
  assert.deepEqual(mergeNoteContexts([send],[other]),mergeNoteContexts([other],[send],[send]));
  const many=Array.from({length:300},(_,i)=>({...record(),createdAt:new Date(1700000000000+i*1000).toISOString()}));
  const retained=mergeNoteContexts(many,[{...send,notePath:'../outside.md'}]);assert.equal(retained.length,256);assert.equal(retained[0].messageId,many[44].messageId);
});
test('context command validation rejects traversal, missing selectors and malformed message IDs',()=>{
  const command={version:1,id:randomUUID(),kind:'note-context',notePath:'Task.md'};
  assert.deepEqual(validateAgentCommand(command),command);
  for(const change of [{notePath:'../outside.md'},{notePath:undefined},{messageId:'bad\nidentity'},{threadId:'bad\nidentity'}])assert.throws(()=>validateAgentCommand({...command,...change}),/context lookup/);
});

test('old send contexts remain readable while their retired wait setting is ignored',()=>{
  const old={...record(),waitForOtherThreads:true},loaded=mergeNoteContexts([old]);
  assert.equal(loaded.length,1);assert.equal(loaded[0].messageId,old.messageId);
  assert.equal(Object.hasOwn(loaded[0],'waitForOtherThreads'),false);
});
