import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {build} from './build-fixture';
import {runInNewContext} from './obsidian-context';
import {installElementHelpers} from './dom-factories';
import {changeSummary,readChangedFiles,readDetails} from '../src/conversations/thread-details';
import type {ThreadDetailsCard} from '../src/conversations/thread-details-card';

const source={environmentId:'machine',projectId:'project',threadId:'root',workspaceRoot:'/project',machine:'Desktop',local:true,scratch:false};
const root={id:'root',projectId:'project',worktreePath:'/worktrees/search',lineage:{rootThreadId:'root'}};
const file={path:'search.ts',insertions:12,deletions:1};
const status={isRepo:true,refName:'search',workingTree:{files:[file],insertions:12,deletions:1}};
const child={id:'child',title:'Search',projectId:'project',lineage:{rootThreadId:'root',parentThreadId:'root',relationshipToParent:'subagent'}};
const signal=()=>new AbortController().signal;
function fixture(threads:unknown[],repository:unknown=status,preview?:unknown){
  const calls:unknown[]=[];
  let leases=0;
  const access=async(id:string)=>{
    assert.equal(id,source.environmentId);
    const api=Object.assign(async()=>{throw Error('Unexpected HTTP request');},{acquireUnaryRpc:async()=>{
      leases++;
      return {closed:false,close(){leases--;},async call(name:string,input:unknown){
        calls.push([name,input]);
        if(name==='orchestration.getThreadFamily')return {threads};
        if(name==='review.getDiffPreview')return preview;
        if(name==='vcs.refreshStatus')return repository;
        throw Error('Unexpected RPC');
      }};
    }});
    return {api,origin:'https://example.invalid'};
  };
  return {access,calls,leases:()=>leases};
}

test('phone notes reserve the full header in both card position and scroll height',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const card=css.match(/^\.t3-thread-details\s*\{([^}]*)\}/m)![1];
  const phone=css.match(/^body\.is-phone \.workspace-leaf-content\[data-type="markdown"\] > \.t3-thread-details\s*\{([^}]*)\}/m)?.[1]??'';
  assert.match(phone,/--t3-details-header-bottom:\s*calc\(\s*var\(--view-header-top-offset,[^;]*\+\s*var\(--view-header-height,/);
  assert.match(phone,/var\(--safe-area-inset-top, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(card,/--t3-details-header-bottom:\s*var\(--header-height, 40px\)/);
  assert.match(card,/top:\s*calc\(var\(--t3-details-header-bottom\) \+ 12px\)/);
  assert.match(card,/max-height:\s*calc\(100% - var\(--t3-details-header-bottom\) - var\(--t3-composer-bottom-inset,/);
});

test('the linked machine and thread determine the checkout before any git read',async()=>{
  for(const row of [undefined,{...root,archivedAt:'today'},{...root,deletedAt:'today'},{...root,projectId:'another'},{...root,id:'other'}]){
    const h=fixture([row]);
    await assert.rejects(readDetails(source,h.access,signal()),/unavailable/);
    assert.deepEqual(h.calls,[['orchestration.getThreadFamily',{threadId:'root'}]]);
    assert.equal(h.leases(),0);
  }
  for(const path of [null,root.worktreePath]){
    const h=fixture([{...root,worktreePath:path}]);
    const data=await readDetails(source,h.access,signal());
    assert.deepEqual(h.calls[1],['vcs.refreshStatus',{cwd:path??source.workspaceRoot,localOnly:true}]);
    assert.equal(data.branch,'search');
    assert.deepEqual(data.changes?.files,[file]);assert.equal(h.leases(),0);
  }
  const h=fixture([root]);
  assert.equal((await readDetails({...source,scratch:true},h.access,signal())).branch,undefined);
  assert.equal(h.calls.length,1);
});

test('only direct relations and usable tracker links appear, even when Git is unavailable',async()=>{
  const url='https://example.org/pull/2',pr={number:2,url,snapshot:{state:'merged',title:'Search'}};
  const h=fixture([{...root,pullRequests:[pr,pr,{...pr,url:'javascript:alert(1)'},{...pr,url:'https://name:password@example.org'},{...pr,url:'https://example.org/pull/3',source:'stack-dismissed'}],
    issues:[{displayKey:'APP-12',title:'Search',url:'https://example.org/APP-12'}]},child,
    {...child,id:'side',lineage:{...child.lineage,sideChat:true}}, {...child,id:'gone',deletedAt:'today'},
    {...child,id:'other',projectId:'another'},{...child,id:'grandchild',lineage:{...child.lineage,parentThreadId:'child'}}],null);
  const data=await readDetails(source,h.access,signal());
  assert.equal(data.unavailable,true);
  assert.deepEqual(data.links.map(link=>link.label),['#2','APP-12']);
  assert.equal(data.links[0].icon,'git-merge');
  assert.deepEqual(data.relations.map(({target})=>[target.kind,target.threadId,target.parent?.threadId]),[['subagent','child','root'],['side-chat','side','root']]);
  assert.equal(h.leases(),0);
});

test('a nonempty branch comparison reads only its own file metadata on demand',async()=>{
  const branchChanges={insertions:99,deletions:2,baseRef:'origin/main'};
  const h=fixture([root],{...status,branchChanges},{cwd:root.worktreePath,sources:[{kind:'branch-range',baseRef:'origin/main',files:[{path:'other.ts',additions:99,deletions:2}]}]});
  const data=await readDetails(source,h.access,signal());
  assert.deepEqual(data.changes,{insertions:99,deletions:2,base:'origin/main'});
  assert.equal(h.calls.length,2);
  assert.deepEqual(await readChangedFiles(data,h.access,signal()),[{path:'other.ts',insertions:99,deletions:2}]);
  assert.deepEqual(h.calls[2],['review.getDiffPreview',{cwd:root.worktreePath,sourceKind:'branch-range',baseRef:'origin/main',metadataOnly:true}]);
  assert.equal(h.leases(),0);
  assert.deepEqual(changeSummary({...status,branchChanges:{...branchChanges,insertions:0,deletions:0}})?.files,[file]);
  assert.equal(changeSummary({workingTree:{...status.workingTree,filesOmitted:true}})?.files,undefined);
});

test('the card expands matching files, opens the child, and ignores a closed request',async()=>{
  const {document,window}=parseHTML('<html><body><button></button></body></html>');
  installElementHelpers(window);
  const module={exports:{} as {ThreadDetailsCard:typeof ThreadDetailsCard}};
  const code=await build({entryPoints:['src/conversations/thread-details-card.ts'],bundle:true,platform:'browser',format:'cjs',write:false});
  runInNewContext(code.outputFiles[0].text,{module,window,document,URL,setTimeout,clearTimeout,require:()=>({setIcon(){}})});
  const h=fixture([root,child]),opened:string[]=[];
  const trigger=document.querySelector('button')!;
  let saved:unknown;
  const card=new module.exports.ThreadDetailsCard({loadLocalStorage:()=>saved,saveLocalStorage:(_key:string,value:unknown)=>{saved=value;}} as any,document.body as any,trigger as any,{access:h.access,open:target=>opened.push(target.threadId)});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  card.toggle(source);card.close();await tick();
  assert.equal(document.querySelector('aside'),null);assert.equal(h.leases(),0);
  card.toggle(source);await tick();
  const buttons=document.querySelectorAll<HTMLButtonElement>('aside button.t3-detail-row');
  assert.equal(buttons.length,2);buttons[0].click();await tick();
  assert.match(document.querySelector('aside')!.textContent!,/search.ts/);
  buttons[1].click();assert.deepEqual(opened,['child']);
  const grip=document.querySelector<HTMLElement>('.t3-detail-grip')!;
  grip.onkeydown!({key:'ArrowDown',preventDefault(){},stopPropagation(){}} as KeyboardEvent);
  assert.equal(document.querySelector<HTMLElement>('.t3-detail-block')?.dataset.item,'workspace');
  assert.equal(h.calls.length,2);
  card.toggle(source);assert.equal(trigger.getAttribute('aria-expanded'),'false');
});
