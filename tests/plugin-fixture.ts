import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {runInNewContext} from './obsidian-context';

/** Load the built plugin with only the supplied Obsidian API; every other module load fails.
 * The limit stops an endless loop at load. It is wall time, so a busy machine needs the margin. */
export async function loadPlugin(api:any,globals:Record<string,unknown>={}){
  const module={exports:{} as any};
  runInNewContext(await readFile('dist/main.js','utf8'),{module,exports:module.exports,require:(id:string)=>{assert.equal(id,'obsidian');return api;},crypto:webcrypto,URL,TextEncoder,TextDecoder,console,document:{createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML;}})},...globals},{timeout:30_000});
  return module;
}
