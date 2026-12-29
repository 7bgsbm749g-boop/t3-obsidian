import {Buffer} from 'buffer/';
import {isRecord,records} from '../shared/values';
import {forEachBounded} from '../shared/bounded-work';
import {contentHash} from '../responses/completion';
import {COMMAND_DIRECTORY,COMMAND_MAX_BYTES,type CommandFiles} from './connect-command-host';

type Rpc={call(tag:string,payload:unknown):Promise<unknown>};
const CHUNK_BYTES=24_000;
const CHUNK_CONCURRENCY=32;
function concatBytes(chunks:readonly Uint8Array[],total:number):Uint8Array{
  if(chunks.length===1)return chunks[0];
  const combined=new Uint8Array(total);
  let offset=0;
  for(const chunk of chunks){combined.set(chunk,offset);offset+=chunk.length;}
  return combined;
}
/** T3 bounds text reads. Large snapshots use immutable, checksum-addressed
 * chunks so a truncated read can never become a valid edit proposal. `plain`
 * files are for other programs: the exact text is at their path. */
function scopedFiles(rpc:Rpc,workspaceRoot:string,directory:string,plain=false):CommandFiles {
  function checked(path:string){if(!path.startsWith(directory+'/')||path.length>1000||!/^[a-zA-Z0-9_./-]+$/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Invalid Obsidian transport path.');return path;}
  const rawRead=async(path:string)=>{
    try{
      const result=await rpc.call('projects.readFile',{cwd:workspaceRoot,relativePath:checked(path)});
      if(!isRecord(result)||result.truncated||typeof result.contents!=='string')throw Error('T3 could not return the complete Obsidian request.');
      return result.contents;
    }catch(error){if(isRecord(error)&&error.kind==='ProjectReadFileError')return;throw error;}
  };
  const rawWrite=async(path:string,contents:string)=>{await rpc.call('projects.writeFile',{cwd:workspaceRoot,relativePath:checked(path),contents});};
  return {
    async read(path){
      const raw=await rawRead(path);if(raw===undefined||plain)return raw;
      let value:unknown;try{value=JSON.parse(raw) as unknown;}catch{return raw;}
      if(!isRecord(value)||value.schema!=='t3-obsidian-blob-v1')return raw;
      if(typeof value.hash!=='string'||!/^[a-f0-9]{64}$/.test(value.hash)||typeof value.bytes!=='number'||value.bytes<0||value.bytes>COMMAND_MAX_BYTES||!Number.isInteger(value.parts)||Number(value.parts)<1||Number(value.parts)>Math.ceil(COMMAND_MAX_BYTES/CHUNK_BYTES))throw Error('Invalid Obsidian transport manifest.');
      const hash=value.hash,parts=Number(value.parts),chunks=new Array<Uint8Array>(parts);
      let size=0,failed=false;
      await forEachBounded(Array.from({length:parts},(_,index)=>index),CHUNK_CONCURRENCY,async index=>{
        if(failed)return;
        try{
          const part=await rawRead(path+'.parts/'+hash+'/'+index+'.txt');
          if(failed)return;
          if(part===undefined||part.length%4!==0||!/^[A-Za-z0-9+/]*(?:==|=)?$/.test(part))throw Error('An Obsidian request chunk is missing or invalid.');
          const bytes=Buffer.from(part,'base64');
          size+=bytes.length;if(size>COMMAND_MAX_BYTES)throw Error('The Obsidian request is too large.');
          chunks[index]=bytes;
        }catch(error){failed=true;throw error;}
      });
      let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(concatBytes(chunks,size));}catch{throw Error('The Obsidian request encoding changed during transfer.');}
      if(size!==value.bytes||contentHash(text)!==hash)throw Error('The Obsidian request changed during transfer.');return text;
    },
    async write(path,text){
      const bytes=new TextEncoder().encode(text);if(bytes.length>COMMAND_MAX_BYTES)throw Error('The Obsidian request is too large.');
      if(plain||bytes.length<=CHUNK_BYTES){await rawWrite(path,text);return;}
      const hash=contentHash(text),parts=Math.ceil(bytes.length/CHUNK_BYTES);
      let failed=false;
      await forEachBounded(Array.from({length:parts},(_,index)=>index),CHUNK_CONCURRENCY,async index=>{
        if(failed)return;
        try{
          const start=index*CHUNK_BYTES,end=Math.min(bytes.length,start+CHUNK_BYTES);
          await rawWrite(path+'.parts/'+hash+'/'+index+'.txt',Buffer.from(bytes.buffer,bytes.byteOffset+start,end-start).toString('base64'));
        }catch(error){failed=true;throw error;}
      });
      await rawWrite(path,JSON.stringify({schema:'t3-obsidian-blob-v1',hash,bytes:bytes.length,parts}));
    },
    async list(path){
      try{
        const result=await rpc.call('projects.listEntries',{cwd:workspaceRoot,directoryPath:path===directory?path:checked(path)});
        if(!isRecord(result)||result.truncated||!Array.isArray(result.entries))throw Error('T3 returned an incomplete Obsidian request list.');
        return records(result.entries).filter(entry=>entry.kind==='file'&&typeof entry.path==='string'&&entry.path.startsWith(path+'/')&&!entry.path.slice(path.length+1).includes('/')).map(entry=>checked(String(entry.path)));
      }catch(error){if(isRecord(error)&&['ProjectListEntriesError','ProjectEntriesError'].includes(String(error.kind)))return [];throw error;}
    },
  };
}
export function connectCommandFiles(rpc:Rpc,workspaceRoot:string):CommandFiles{return scopedFiles(rpc,workspaceRoot,COMMAND_DIRECTORY);}
/** Separate allowlisted scope: installing agent tools never widens commands.
 * Python runs these files, so what is stored must be the source itself. */
export function connectAgentFiles(rpc:Rpc,workspaceRoot:string):CommandFiles{return scopedFiles(rpc,workspaceRoot,'.t3-obsidian/agent-tools',true);}

/** Plain JSONL files are directly readable by agents; no blob manifests. */
export function connectDiagnosticFiles(rpc:Rpc,workspaceRoot:string):CommandFiles{return scopedFiles(rpc,workspaceRoot,'.t3-obsidian/diagnostics',true);}
