import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,type StateField} from '@codemirror/state';
import {responseAnchor,renderResponse,projectResponses,savedProjection,responseRegion} from '../src/responses/native-response-projection';
import {containerBody,containerStart,containerEnd,responseFrame,responseIds,responseBoundaries,textWithoutResponseMarkers} from '../src/responses/response-container';
import {regionBody,inlineTargetAt,activeInlineIds,hasResponseMarkers,initialRegion,finalizeRegion,renderInlineInput,startMarker,endMarker} from '../src/conversations/inline-thread';
import {contentHash} from '../src/responses/completion';
import {editorStream} from '../src/responses/editor-stream';
import {ResponseNoteLocator} from '../src/responses/response-location';
import {hiddenInlineMarkerExtension,type ContainerMarkerDecorations} from '../src/conversations/inline-markers';
import {removeQuestions} from '../src/interaction/questions';
import {questionBlock} from './question-block';
import {renderApproval,clearApprovalControls} from '../src/interaction/approvals';
import {historyFixture} from './fixtures/stream-history';
import {streamBlock,removeStreamBlock} from '../src/responses/stream-block';

const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',other='11111111-2222-4333-8444-555555555555';
const legacy=(id:string)=>`${startMarker(id)}\n\n${endMarker(id)}`;
test('mixed active containers and legacy anchors keep exact saved bytes and route independently',()=>{
  const saved='Before\n'+responseAnchor(id)+'\nMiddle\n'+legacy(other)+'\nAfter';
  const projection=projectResponses(saved,[{id,body:'**Container · Working**\n\n> Live'},{id:other,body:'**Legacy · Working**\n\n> Old'}]);
  assert.equal(savedProjection(projection.display,projection),saved);
  assert.deepEqual(activeInlineIds(projection.display),[id,other]);
  for(const uuid of [id,other]){const region=regionBody(projection.display,uuid)!;assert.equal(inlineTargetAt(projection.display,region.from),uuid);}
  assert.equal(responseAnchor(other,saved),legacy(other));
});
test('complete container encloses progress, final answer and controls while history stays independently bounded',()=>{
  const {body,key}=historyFixture(),document=containerBody(id,body+'\n\nAction needed');
  const frame=responseFrame(document,id)!;assert.equal(frame.body,body+'\n\nAction needed');
  const history=streamBlock(document,key)!;assert.equal(history.tracked,true);assert.ok(history.to<document.indexOf('Final answer stays.'));
  assert.throws(()=>removeStreamBlock(document,key),/changed/);
  const final=finalizeRegion(document,id,contentHash(frame.body),body)!;
  const finished=document.slice(0,final.from)+final.text+document.slice(final.to);
  assert.equal(responseIds(finished).length,0);assert.ok(removeStreamBlock(finished,key).text.includes('Final answer stays.'));
});
test('container lookup excludes code and escaped directives, and rejects duplicates and nested boundaries',()=>{
  const literal='```html\n'+containerBody(id,'Example')+'\n```\n\n';
  const document=literal+containerBody(id,'> Reply\n\n\\:::');
  assert.deepEqual(responseIds(document),[id]);assert.equal(regionBody(document,id)?.body,'> Reply\n\n\\:::');
  assert.throws(()=>responseRegion(document+'\n'+responseAnchor(id),id),/duplicate/);
  assert.throws(()=>responseRegion(containerBody(id,responseAnchor(other)),id),/Nested/);
  assert.throws(()=>responseRegion(responseAnchor(id).replace(containerEnd,''),id),/boundaries/);
  assert.throws(()=>responseRegion(responseAnchor(id).replace('send-to-t3-response','changed-directive'),id),/Malformed/);
  assert.equal(responseBoundaries('\\'+containerStart(id)+'\n\n'+containerEnd).length,0);
});
test('ordinary section closing tags and literal examples cannot close the active container',()=>{
  const body='<section>\n\nOrdinary inner section\n\n</section>\n\n`</section>`';
  assert.equal(responseFrame(containerBody(id,body),id)?.body,body);
});
test('a generated stray closer cannot truncate the validated projection frame',()=>{
  assert.throws(()=>projectResponses(responseAnchor(id),[{id,body:'Before\n\n'+containerEnd+'\n\nAfter'}]),/boundaries|container/i);
});
test('a quoted copy of a container is content, not a second boundary of the reply that shows it',()=>{
  const saved='Before\n'+responseAnchor(id)+'\nAfter',echo=renderInlineInput('Before\n'+containerBody(id,'> Working')+'\nStop');
  for(const quoted of [echo,echo.split('\n').map(line=>'> '+line).join('\n'),echo.replace(/^/gm,'  ')]){
    const projection=projectResponses(saved,[{id,body:'> Working\n\n'+quoted}]);
    assert.equal(savedProjection(projection.display,projection),saved);
    assert.equal(responseFrame(projection.display,id)?.body,'> Working\n\n'+quoted);
    assert.deepEqual(responseIds('Before\n'+quoted+'\nAfter'),[]);assert.equal(hasResponseMarkers('Before\n'+quoted+'\nAfter',id),false);
  }
});
test('text for an agent has no response markers and leaves out its own replies',()=>{
  const document='Before\n'+containerBody(id,'> Own reply')+'\nMiddle\n'+containerBody(other,'> Other reply')+'\nStop';
  assert.equal(textWithoutResponseMarkers(document,value=>value===id),'Before\n\nMiddle\n\n> Other reply\n\nStop');
  assert.equal(textWithoutResponseMarkers(document),'Before\n\n> Own reply\n\nMiddle\n\n> Other reply\n\nStop');
  // A selection can hold one end of a reply, an older comment marker or a quoted copy.
  assert.equal(textWithoutResponseMarkers('> Tail\n\n'+containerEnd+'\nStop'),'> Tail\n\nStop');
  assert.equal(textWithoutResponseMarkers('Before\n'+legacy(id)+'\nStop'),'Before\n\nStop');
  assert.equal(textWithoutResponseMarkers('> '+containerStart(id)+'\n> Text'),'> \n> Text');
  const literal='```md\n'+containerBody(id,'Example')+'\n```\n\n`'+containerEnd+'`';assert.equal(textWithoutResponseMarkers(literal,()=>true),literal);
  assert.equal(textWithoutResponseMarkers('Ordinary ::: text'),'Ordinary ::: text');
});
test('literal legacy markers do not change container format',()=>{
  const example='```html\n'+legacy(id)+'\n```\n\n',saved=example+responseAnchor(id);
  const projection=projectResponses(saved,[{id,body:'Reply'}]);
  assert.equal(savedProjection(projection.display,projection),saved);
  assert.equal(responseAnchor(id,saved),responseAnchor(id));
});
test('new registrations use containers and retries keep the same destination',async()=>{
  let document='Before\n';const source:any={version:4,id:other,initialOwner:id,vaultId:'vault',host:{environmentId:'machine',workspaceRoot:'/vault',directory:'.obsidian/t3-code/inline/v1'},notePath:'A.md',threadId:'thread',messageId:id,projectId:'project',threadEnvironmentId:'machine',initialHash:initialRegion(other).bodyHash,createdAt:'2026-10-11T00:00:00Z',nativeProjection:true,responseContainer:true};
  const io={updateNote:async(_path:string,change:(text:string)=>string)=>document=change(document)};
  const request=await editorStream(source,'A.md',io,()=>true),original=document;
  assert.ok(document.includes('data-t3-response='));assert.ok(!document.includes('<!-- t3-inline:'));
  assert.equal(await editorStream(source,'A.md',io,()=>true).then(request=>request.id),request.id);assert.equal(document,original);
});
test('moved and duplicated saved containers use the existing destination recovery checks',async()=>{
  const notes=new Map([['Moved.md',responseAnchor(id)],['Example.md','```html\n'+responseAnchor(id)+'\n```']]);
  const locator=new ResponseNoteLocator(async path=>notes.get(path));
  locator.remember('Moved.md',notes.get('Moved.md'));assert.equal(await locator.locate(id,'Moved.md'),'Moved.md');
  notes.set('Copy.md',responseAnchor(id));locator.changed('Copy.md');await assert.rejects(locator.locate(id,'Moved.md'),/multiple notes/);
});
test('question and approval cleanup leaves controls inside active containers for the response writer',()=>{
  const target={environmentId:'machine',threadId:'thread',requestId:'request'},request:any={requestId:'request',questions:[{id:'q',header:'Question',question:'Choose',options:[]}]};
  const question=questionBlock(request,target),approval=renderApproval({requestId:'request',kind:'command',summary:'Review command',command:'pwd',options:[]} as any,target);
  const document=containerBody(id,question+'\n\n'+approval);
  assert.equal(removeQuestions(document,()=>true),document);assert.equal(clearApprovalControls(document,target),document);
});
test('Source and Live Preview hide container syntax and its extra separators, preserving legacy line layout',()=>{
  const body='**T3 · Working**\n\n> Reply',document='Before\n'+renderResponse(id,body)+'\nAfter';
  const extension=hiddenInlineMarkerExtension() as any[],field=extension[2] as StateField<ContainerMarkerDecorations>,state=EditorState.create({doc:document,extensions:[field]});
  const ranges:Array<[number,number]>=[];state.field(field).decorations.between(0,document.length,(from:number,to:number)=>{ranges.push([from,to]);});
  let visible=document;for(const [from,to] of ranges.reverse())visible=visible.slice(0,from)+visible.slice(to);
  assert.equal(visible,'Before\n\n'+body+'\n\nAfter');
  const literal='```html\n'+document+'\n```',code=EditorState.create({doc:literal,extensions:[field]});assert.equal(code.field(field).decorations.size,0);
});
