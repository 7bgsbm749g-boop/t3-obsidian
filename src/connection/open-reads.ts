/** The reads from T3 that still wait for data. A phone that closed their connection repeats
 * them ever more slowly, so a read can stay silent for a minute after Obsidian opens. */
interface OpenRead {silent:boolean;end:(reason:Error)=>void}
const reads=new Set<OpenRead>();

export function trackRead(end:OpenRead['end']){
  const read:OpenRead={silent:false,end};reads.add(read);
  return {heard(){read.silent=false;},done(){reads.delete(read);}};
}
/** Call at the return. A read stays marked until it receives data. */
export function markReads(){for(const read of reads)read.silent=true;}
/** Every caller of a marked read sees a lost connection. Returns how many reads ended. */
export function endSilentReads():number{
  const silent=[...reads].filter(read=>read.silent);
  for(const read of silent)read.end(Error('The connection did not continue after Obsidian opened.'));
  return silent.length;
}
