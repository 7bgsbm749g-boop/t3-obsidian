import {test} from 'node:test';
import assert from 'node:assert/strict';
import {finishedStreamBlocks,streamBlocks,streamBlock,removeStreamBlock,streamBlockCacheStatus} from '../src/responses/stream-block';
import {initialRegion} from '../src/conversations/inline-thread';
import {historyFixture,interruptedHistoryFixture} from './fixtures/stream-history';
test('saved interrupted history can close with its existing active fold identity',()=>{
  for(const title of ['New thread','A *marked* title · Interrupted','Title with \\ slashes']){
    const {body,key}=interruptedHistoryFixture(title),note='Before\n\n'+body+'\n\nAfter';
    assert.ok(key.endsWith(':active'));assert.equal(streamBlock(note,key)?.complete,true);
    assert.equal(streamBlock(note,key)?.tracked,false);
    const removed=removeStreamBlock(note,key);
    assert.equal(removed.text,note.slice(0,removed.from)+note.slice(removed.to));
    assert.ok(removed.text.startsWith('Before\n\n'));assert.ok(removed.text.endsWith('\n\nAfter'));
    assert.ok(!removed.text.includes('Retained interrupted output.'));
  }
});
test('interrupted previews and duplicate identities stay protected',()=>{
  const {body,key}=interruptedHistoryFixture(),id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const tracked=initialRegion(id).text.replace(/\*\*T3 · Working(?: for)?\*\*[\s\S]*?(?=<!-- t3-inline:end:)/,body);
  assert.equal(streamBlock(tracked,key)?.tracked,true);assert.throws(()=>removeStreamBlock(tracked,key),/changed/);
  assert.equal(streamBlock(body+'\n\n'+body,key),undefined);assert.throws(()=>removeStreamBlock(body+'\n\n'+body,key),/changed/);
  // A title or progress paragraph mentioning Interrupted is not terminal.
  const active=body.replace(' · Interrupted**',' · Working**').replace('Retained interrupted output.',' · Interrupted**');
  assert.equal(streamBlock(active,key)?.complete,false);assert.throws(()=>removeStreamBlock(active,key),/changed/);
});
test('exact Markdown history removal keeps the final answer and surrounding note bytes',()=>{
  const {body,key}=historyFixture(),note='Before\n\n'+body+'\n\nAfter';
  const block=streamBlock(note,key)!;assert.ok(block.complete);assert.ok(block.text.includes('Checking.'));assert.ok(!block.text.includes('Final answer stays.'));
  const removed=removeStreamBlock(note,key);
  assert.equal(removed.text,note.slice(0,removed.from)+note.slice(removed.to));
  assert.ok(removed.text.includes('Final answer stays.'));assert.ok(removed.text.startsWith('Before\n\n'));assert.ok(removed.text.endsWith('\n\nAfter'));assert.ok(!removed.text.includes('Checking.'));
});
test('terminal preview, active output and duplicates cannot be removed',()=>{
  const {body,key}=historyFixture(),id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const tracked=initialRegion(id).text.replace(/\*\*T3 · Working(?: for)?\*\*[\s\S]*?(?=<!-- t3-inline:end:)/,body);
  assert.equal(streamBlock(tracked,key)?.tracked,true);assert.throws(()=>removeStreamBlock(tracked,key),/changed/);
  const active=historyFixture(true);assert.equal(streamBlock(active.body,active.key)?.complete,false);assert.throws(()=>removeStreamBlock(active.body,active.key),/changed/);
  assert.equal(streamBlock(body+'\n\n'+body,key),undefined);assert.throws(()=>removeStreamBlock(body+'\n\n'+body,key),/changed/);
});
test('fenced and nested history examples do not create a removable block',()=>{
  const {body}=historyFixture();assert.equal(streamBlocks('```md\n'+body+'\n```').length,0);
  assert.equal(streamBlocks('> [!note] Example\n'+body.split('\n').map(line=>'> '+line).join('\n')).length,0);
});
test('tracking marker examples in code do not mark a completed block as active',()=>{
  const {body,key}=historyFixture(),marker='<!-- t3-inline:start:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee -->';
  for(const example of ['```md\n'+marker+'\n```','`'+marker+'`']){
    const note=example+'\n\n'+body;
    assert.equal(streamBlock(note,key)?.tracked,false);
    assert.ok(removeStreamBlock(note,key).text.includes(example));
  }
});

test('large notes retain their history index between repeated layout refreshes',()=>{
 const {body,key}=historyFixture(),note='A large ordinary paragraph '+ 'retained text '.repeat(160000)+'\n\n'+body;
 assert.ok(note.length>2_000_000);
 const first=streamBlock(note,key)!;assert.ok(first.complete);assert.ok(!first.tracked);
 const before=streamBlockCacheStatus();
 for(let i=0;i<30;i++)assert.deepEqual(streamBlock(note,key),first);
 const after=streamBlockCacheStatus();assert.equal(after.sourceParses,before.sourceParses);assert.equal(after.hits-before.hits,30);assert.ok(after.characters<=after.maxCharacters);
 assert.equal(streamBlock(note.replace(':complete',':active'),key),undefined);
});

test('a repeated fold key cannot identify a block for removal',()=>{
  const {key,body}=historyFixture();
  assert.ok(streamBlock(body,key));
  const duplicate=body+'\n\n'+body+'\n\n'+body;
  assert.equal(streamBlocks(duplicate).length,3);
  assert.equal(streamBlock(duplicate,key),undefined);
  assert.throws(()=>removeStreamBlock(duplicate,key));
});

test('finished history is found without a parse of unfinished or unrelated notes',()=>{
  const {body}=historyFixture(),stopped=interruptedHistoryFixture().body,active=historyFixture(true).body;
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',tracked=initialRegion(id).text.replace(/\*\*T3 · Working(?: for)?\*\*[\s\S]*?(?=<!-- t3-inline:end:)/,body);
  for(const note of [body,stopped,'Before\n\n'+body+'\n\n'+stopped,tracked,'```md\n'+body+'\n```','> [!note]\n'+body.split('\n').map(line=>'> '+line).join('\n'),body.replaceAll('\n','\r\n')])
    assert.deepEqual(finishedStreamBlocks(note),streamBlocks(note).filter(block=>block.complete&&!block.tracked));
  assert.equal(finishedStreamBlocks(body).length,1);assert.equal(finishedStreamBlocks(stopped).length,1);
  const before=streamBlockCacheStatus();assert.deepEqual(finishedStreamBlocks(active+'\n\nA line about · Interrupted'),[]);assert.deepEqual(streamBlockCacheStatus(),before);
});
