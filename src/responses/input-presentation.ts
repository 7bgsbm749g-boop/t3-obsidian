import {hasControlCharacters} from '../shared/values';
import {inRanges,markdownCodeRanges} from './reply-html';

export const INLINE_REPLY_INSTRUCTION='Answer in the T3 thread. The Obsidian plugin will insert your reply.';
export const THREAD_REPLY_INSTRUCTION='Answer in the T3 thread.';

/** Hide only the generated trailing delivery footer. Canonical messages and
 * selection receipts retain their exact bytes; old checkpoints use this same
 * presentation path after recovery. Quoted/code examples remain ordinary input.
 * Title seeds may strip the generated suffix even inside unfinished code. */
export function visibleInlineInput(text:string,options:{stripFooterInsideCode?:boolean}={}):string {
  // Older saved sends appended task IDs here. Read that format for display;
  // current sends carry note properties without adding a task-specific suffix.
  const candidate=/\n\nSent from Obsidian\.\nVault: ([^\r\n]+)\nNote: ([^\r\n]+)(?:\nTaskflow task ID: [\w-]{1,256})*(?:\nShared vault ID: [a-zA-Z0-9_-]{1,128})?(?:\nReplies: [^\r\n]{1,200})?\n?$/.exec(text);
  const clean=candidate&&!candidate.slice(1).some(value=>hasControlCharacters(value,true))?candidate:null;
  const footer=clean??/\n\nSent from Obsidian\.\nObsidian vault: ("(?:[^"\\\r\n]|\\.)*")\nDestination note path: ("(?:[^"\\\r\n]|\\.)*")\s*$/.exec(text);
  if(!footer||!text.slice(0,footer.index).trim()||!options.stripFooterInsideCode&&inRanges(markdownCodeRanges(text),footer.index+2))return text;
  if(!clean)try{JSON.parse(footer[1]);JSON.parse(footer[2]);}catch{return text;}
  // Full-note sends can already end in a newline before the footer is added.
  // Normalize that boundary before recognizing the generated instruction.
  let visible=text.slice(0,footer.index).replace(/\n+$/,'');
  for(const instruction of clean?[]:[INLINE_REPLY_INSTRUCTION,THREAD_REPLY_INSTRUCTION]){
    const suffix=`\n\n${instruction}`;
    if(visible.endsWith(suffix)){visible=visible.slice(0,-suffix.length);break;}
  }
  return visible;
}
