import {replaceControlCharacters} from '../shared/values';
/** Tells the agent that no note receives the replies, so that it does not register a stream for them. */
export const SIDEBAR_REPLIES='Replies: stay in T3. This chat has no note stream.';
/** The only plugin-authored suffix on a sent user message. */
export function obsidianFooter(vault:string,notePath?:string,sharedVaultId?:string,sidebar=false):string {
  const line=(value:string)=>replaceControlCharacters(value,true);
  const scope=notePath&&sharedVaultId&&/^[a-zA-Z0-9_-]{1,128}$/.test(sharedVaultId)?`\nShared vault ID: ${sharedVaultId}`:'';
  return `\n\nSent from Obsidian.\nVault: ${line(vault)}\nNote: ${line(notePath??'(no note open)')}${scope}${sidebar?'\n'+SIDEBAR_REPLIES:''}`;
}
