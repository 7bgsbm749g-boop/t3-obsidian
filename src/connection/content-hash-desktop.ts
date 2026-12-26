import {Platform} from 'obsidian';
import {installContentHasher} from '../responses/completion';

/** OpenSSL consumes the string directly, avoiding the portable SHA loop and
 * its full-size temporary Uint8Array. Hash bytes and formatting stay identical. */
export async function installDesktopContentHash(){
  if(Platform.isDesktop){
    const {createHash}=await import('node:crypto');
    return installContentHasher(text=>createHash('sha256').update(text,'utf8').digest('hex'));
  }
  throw Error('This feature requires Obsidian on desktop.');
}
