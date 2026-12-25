import { sha256 } from '@noble/hashes/sha2';
import { Buffer } from 'buffer/';
export type CompletionAction = 'keep' | 'archive' | 'delete';
export interface CompletionSettings {action: CompletionAction; archiveFolder: string}
export interface NoteCompletion {
  notePath: string; contentHash: string; ctime: number; action: CompletionAction; archiveFolder: string;
}
let desktopContentHash:((text:string)=>string)|undefined;
/** Desktop installs its native implementation after the platform check. Keep
 * the portable path available without loading any Node module on mobile. */
export function installContentHasher(hash:(text:string)=>string){
  desktopContentHash=hash;
  return ()=>{if(desktopContentHash===hash)desktopContentHash=undefined;};
}
export function contentHash(text: string) {return desktopContentHash?desktopContentHash(text):Buffer.from(sha256(new TextEncoder().encode(text))).toString('hex');}
