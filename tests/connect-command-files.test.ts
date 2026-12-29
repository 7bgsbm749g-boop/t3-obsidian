import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectCommandFiles} from '../src/notes/connect-command-files';
import {contentHash} from '../src/responses/completion';
function fixture(){const data=new Map<string,string>(),calls:string[]=[],root='/scratch',base='.t3-obsidian/clients/test/payload.json';let truncate=false;
 const files=connectCommandFiles({call:async(tag,input:any)=>{calls.push(tag);assert.equal(input.cwd,root);if(tag==='projects.writeFile'){data.set(input.relativePath,input.contents);return {};}
 if(tag==='projects.readFile'){if(!data.has(input.relativePath))throw {kind:'ProjectReadFileError'};return {contents:data.get(input.relativePath),truncated:truncate};}
 throw Error('unsupported');}},root);
 return {files,data,calls,base,truncate:()=>truncate=true};}
test('large UTF-8 snapshots round-trip with checksum-addressed bounded chunks, without delete RPC',async()=>{
 const f=fixture(),text='😀漢字\n'.repeat(30_000);await f.files.write(f.base,text);assert.ok(f.data.size>10);assert.equal(await f.files.read(f.base),text);assert.ok(f.calls.every(call=>['projects.readFile','projects.writeFile'].includes(call)));
 const part=[...f.data.keys()].find(key=>key.endsWith('/0.txt'))!;f.data.set(part,Buffer.from('changed').toString('base64'));await assert.rejects(f.files.read(f.base),/changed/);
});
test('partial, truncated, oversized and traversal payloads fail closed',async()=>{
 const f=fixture();assert.equal(await f.files.read(f.base),undefined);await assert.rejects(f.files.write('../bad','x'),/path/);await assert.rejects(f.files.write(f.base,'x'.repeat(2_000_001)),/large/);
 await f.files.write(f.base,'x'.repeat(60_000));f.data.delete([...f.data.keys()].find(key=>key.endsWith('/1.txt'))!);await assert.rejects(f.files.read(f.base),/missing/);f.truncate();await assert.rejects(f.files.read(f.base),/complete/);
});
test('concurrent chunk writes and reads preserve exact UTF-8 byte order and write manifest after all chunks',async()=>{
 const data=new Map<string,string>(),root='/scratch',base='.t3-obsidian/clients/test/ordered.json';
 const chunksText=Array.from({length:40},(_,i)=>`[${String(i).padStart(2,'0')}]`+'😀漢字-abcdef\n'.repeat(1_350)).join('');
 const expectedParts=Math.ceil(new TextEncoder().encode(chunksText).length/24_000);
 assert.ok(expectedParts>32,'payload must exceed concurrency limit');
 let writeInFlight=0,maxWriteInFlight=0,readInFlight=0,maxReadInFlight=0;
 const writtenParts=new Set<number>();
 const writeQueue:Array<{index:number;run:()=>void}>=[];
 const readQueue:Array<{index:number;run:()=>void}>=[];
 let writeScheduled=false,readScheduled=false;
 const drain=(queue:Array<{index:number;run:()=>void}>,clear:()=>void)=>{
  const batch=queue.splice(0).sort((a,b)=>b.index-a.index);clear();
  for(const item of batch)item.run();
 };
 const files=connectCommandFiles({call:async(tag,input:any)=>{
  const match=/\/(\d+)\.txt$/.exec(input.relativePath);
  if(tag==='projects.writeFile'){
   if(input.relativePath===base){
    assert.equal(writeInFlight,0,'manifest must wait until all chunk writes finish');
    assert.equal(writtenParts.size,expectedParts,'every chunk must be written before manifest');
    data.set(input.relativePath,input.contents);return {};
   }
   assert.ok(match);const index=Number(match[1]);
   writeInFlight++;maxWriteInFlight=Math.max(maxWriteInFlight,writeInFlight);
   await new Promise<void>(resolve=>{
    writeQueue.push({index,run:()=>{data.set(input.relativePath,input.contents);writtenParts.add(index);writeInFlight--;resolve();}});
    if(!writeScheduled){writeScheduled=true;setImmediate(()=>drain(writeQueue,()=>{writeScheduled=false;}));}
   });
   return {};
  }
  if(tag==='projects.readFile'){
   if(!data.has(input.relativePath))throw {kind:'ProjectReadFileError'};
   if(!match)return {contents:data.get(input.relativePath),truncated:false};
   const index=Number(match[1]);
   readInFlight++;maxReadInFlight=Math.max(maxReadInFlight,readInFlight);
   return await new Promise(resolve=>{
    readQueue.push({index,run:()=>{readInFlight--;resolve({contents:data.get(input.relativePath),truncated:false});}});
    if(!readScheduled){readScheduled=true;setImmediate(()=>drain(readQueue,()=>{readScheduled=false;}));}
   });
  }
  throw Error('unsupported');
 }},root);
 await files.write(base,chunksText);
 assert.equal(maxWriteInFlight,32);
 assert.equal(await files.read(base),chunksText);
 assert.equal(maxReadInFlight,32);
});
test('single-chunk manifest decodes zero-copy and malformed base64 chunks fail closed',async()=>{
 const f=fixture(),text='😀漢字 single chunk';
 const bytes=new TextEncoder().encode(text),hash=contentHash(text);
 f.data.set(f.base,JSON.stringify({schema:'t3-obsidian-blob-v1',hash,bytes:bytes.length,parts:1}));
 f.data.set(`${f.base}.parts/${hash}/0.txt`,Buffer.from(bytes).toString('base64'));
 assert.equal(await f.files.read(f.base),text);
 for(const bad of ['====','A===','AAA','AA=A','A==','@@@@','AA==AA==']){
  f.data.set(`${f.base}.parts/${hash}/0.txt`,bad);
  await assert.rejects(f.files.read(f.base),/missing or invalid/);
 }
});
test('early chunk failure stops scheduling further chunks and fails closed on write and read',async()=>{
 const data=new Map<string,string>(),root='/scratch',base='.t3-obsidian/clients/test/fail.json';
 const payload='x'.repeat(40*24_000);
 let failWritePart0=true,failReadPart0=false;
 const writeRequested=new Set<number>(),readRequested=new Set<number>();
 let releaseWrite!:()=>void,releaseRead!:()=>void;
 const writeGate=new Promise<void>(resolve=>releaseWrite=resolve);
 const readGate=new Promise<void>(resolve=>releaseRead=resolve);
 const files=connectCommandFiles({call:async(tag,input:any)=>{
  const match=/\/(\d+)\.txt$/.exec(input.relativePath);
  if(tag==='projects.writeFile'){
   if(match){
    const index=Number(match[1]);writeRequested.add(index);
    if(failWritePart0){
     if(index===0)throw Error('simulated chunk write error');
     await writeGate;
    }
   }
   data.set(input.relativePath,input.contents);return {};
  }
  if(tag==='projects.readFile'){
   if(match){
    const index=Number(match[1]);readRequested.add(index);
    if(failReadPart0){
     if(index===0)throw {kind:'ProjectReadFileError'};
     await readGate;
    }
   }
   if(!data.has(input.relativePath))throw {kind:'ProjectReadFileError'};
   return {contents:data.get(input.relativePath),truncated:false};
  }
  throw Error('unsupported');
 }},root);
 await assert.rejects(files.write(base,payload),/simulated chunk write error/);
 releaseWrite();
 for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(data.has(base),false,'manifest must never be written after chunk failure');
 assert.equal(await files.read(base),undefined,'failed write leaves no readable state');
 assert.ok([...writeRequested].every(index=>index<32),'early write failure must stop scheduling new chunks');

 failWritePart0=false;await files.write(base,payload);
 failReadPart0=true;readRequested.clear();
 await assert.rejects(files.read(base),/missing or invalid/);
 releaseRead();
 for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.ok([...readRequested].every(index=>index<32),'early read failure must stop scheduling new chunks');

 const hash=contentHash('small'),oversizedBase='.t3-obsidian/clients/test/oversized.json';
 const hugeChunk=Buffer.alloc(1_000_001,65).toString('base64');
 data.set(oversizedBase,JSON.stringify({schema:'t3-obsidian-blob-v1',hash,bytes:5,parts:2}));
 data.set(`${oversizedBase}.parts/${hash}/0.txt`,hugeChunk);
 data.set(`${oversizedBase}.parts/${hash}/1.txt`,hugeChunk);
 failReadPart0=false;
 await assert.rejects(files.read(oversizedBase),/too large/);
});
