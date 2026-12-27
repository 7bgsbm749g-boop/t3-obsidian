import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completionSource,noteIndicators,type ExplorerResponse} from '../src/responses/explorer-responses';
import {folderNotePath} from '../src/projects/folder-note-adapter';
test('completion sources require exact successful run evidence and never invent a timestamp',()=>{
  const request={threadEnvironmentId:'machine',projectId:'project',threadId:'thread'};
  assert.equal(completionSource(request,undefined),undefined);
  assert.equal(completionSource(request,{turnId:'failed',state:'error',completedAt:'2026-10-20T10:01:00Z'}),undefined);
  assert.deepEqual(completionSource(request,{turnId:'run',state:'completed',completedAt:'invalid'}),{environmentId:'machine',projectId:'project',threadId:'thread',runId:'run'});
  assert.deepEqual(completionSource(request,{turnId:'run',state:'completed',completedAt:'2026-10-20T10:01:00Z'}),{environmentId:'machine',projectId:'project',threadId:'thread',runId:'run',completedAt:'2026-10-20T10:01:00Z'});
});
test('several replies and mirrored destinations aggregate independently',()=>{
  const a:ExplorerResponse={id:'binding',notePath:'Note.md',active:true,input:false,complete:false,completionId:'run'},b={...a,id:'second',active:false,input:true},mirror={...a,id:'mirror',notePath:'Mirror.md'};
  const responses=[a,b,mirror],notes=noteIndicators(responses,()=>true);
  assert.deepEqual(notes.get('Note.md'),{active:1,input:1,complete:0,total:2});assert.equal(notes.get('Mirror.md')?.active,1);
  assert.equal(noteIndicators(responses,path=>path!=='Mirror.md').has('Mirror.md'),false);
});
test('folder-notes adapter matches inside/parent storage, templates, fixed names, extension priority and absence',()=>{
  const settings={folderNoteName:'{{folder_name}}',folderNoteType:'.md',storageLocation:'insideFolder',supportedFileTypes:['md','canvas']};
  assert.equal(folderNotePath('App',settings,path=>path==='App/App.md'),'App/App.md');
  assert.equal(folderNotePath('Parent/App',{...settings,storageLocation:'parentFolder'},path=>path==='Parent/App.md'),'Parent/App.md');
  assert.equal(folderNotePath('App',{...settings,folderNoteName:'_index'},path=>path==='App/_index.md'),'App/_index.md');
  assert.equal(folderNotePath('App',{...settings,folderNoteName:'About {{folder_name}}'},path=>path==='App/About App.canvas'),'App/About App.canvas');
  assert.equal(folderNotePath('App',undefined,()=>true),undefined);assert.equal(folderNotePath('App',settings,()=>false),undefined);
});
