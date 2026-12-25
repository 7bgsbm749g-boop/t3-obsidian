import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceChildPath,workspaceParentPath,projectCreationDefaults,rememberProjectCreationLocation,loadProjectCreationLocations} from '../src/projects/workspace-picker';

test('workspace folder names stay within their parent on Linux and Windows',()=>{
  assert.equal(workspaceChildPath('/work','Café project'),'/work/Café project');
  assert.equal(workspaceChildPath('/','project'),'/project');
  assert.equal(workspaceChildPath('C:\\Work\\','project'),'C:\\Work\\project');
  for(const name of ['','..','../escape','child/leaf','child\\leaf','NUL','com1.txt','tail.','new\nfolder'])assert.throws(()=>workspaceChildPath('/work',name));
});

test('workspace parents preserve POSIX, Windows drive and network roots',()=>{
  for(const [path,parent] of [['/work/app/','/work'],['/app','/'],['/','/'],['C:\\Projects\\app','C:\\Projects'],['C:\\app','C:\\'],['C:\\','C:\\'],['\\\\server\\share\\app','\\\\server\\share'],['\\\\server\\share','\\\\server\\share']])assert.equal(workspaceParentPath(path),parent);
});

test('saved defaults select the most recent machine, restore per-machine folders and survive connection aliases',()=>{
  const machines=[{id:'desktop',environmentId:'desktop'},{id:'laptop-new',environmentId:'laptop'},{id:'vps',environmentId:'vps'}];
  const locations=[{connectionId:'laptop-old',environmentId:'laptop',parentPath:'C:\\Projects',selectedAt:'2026-10-20T12:00:00Z'},{connectionId:'vps',environmentId:'vps',parentPath:'/work',selectedAt:'2026-10-20T11:00:00Z'}];
  assert.deepEqual(projectCreationDefaults(locations,machines),{machineId:'laptop-new',parentPath:'C:\\Projects'});
  assert.deepEqual(projectCreationDefaults(locations,machines,'vps'),{machineId:'vps',parentPath:'/work'});
  assert.deepEqual(projectCreationDefaults(locations,[machines[0]]),{machineId:'desktop',parentPath:'~'});
  const next=rememberProjectCreationLocation(locations,{...locations[1],parentPath:'/new',selectedAt:'2026-10-20T13:00:00Z'});
  assert.equal(next.length,2);assert.equal(projectCreationDefaults(next,machines).parentPath,'/new');
});

test('a location saved without a connection follows its environment to a remote machine',()=>{
  const locations=[{connectionId:'',environmentId:'desktop-a',deviceId:'a',parentPath:'C:\\Projects',selectedAt:'2026-10-20T12:00:00Z'}];
  assert.equal(projectCreationDefaults(locations,[{id:'remote',environmentId:'desktop-a'}]).parentPath,'C:\\Projects');
  const remote={...locations[0],connectionId:'remote',deviceId:undefined};
  assert.equal(projectCreationDefaults([remote],[{id:'other',environmentId:'desktop-a'},{id:'remote',environmentId:'desktop-a'}]).machineId,'remote');
  assert.deepEqual(loadProjectCreationLocations([null,{}, {...locations[0],selectedAt:'invalid'},...locations]),locations);
});
