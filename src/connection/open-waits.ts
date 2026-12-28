/** The requests to T3 that still wait for an answer. A phone that closed their connection
 * repeats them ever more slowly, so a request can stay silent for a minute after Obsidian
 * opens. Only a request that can safely run again belongs here: a read, or a command that
 * has left the device, because T3 answers a repeated command with its first result. */
interface OpenWait {silent:boolean;end:(reason:Error)=>void}
const waits=new Set<OpenWait>();

export function trackWait(end:OpenWait['end']){
  const wait:OpenWait={silent:false,end};waits.add(wait);
  return {heard(){wait.silent=false;},done(){waits.delete(wait);}};
}
/** Call at the return. A request stays marked until it receives data. */
export function markWaits(){for(const wait of waits)wait.silent=true;}
/** Every caller of a marked request sees a lost connection. Returns how many ended. */
export function endSilentWaits():number{
  const silent=[...waits].filter(wait=>wait.silent);
  for(const wait of silent)wait.end(Error('The connection did not continue after Obsidian opened.'));
  return silent.length;
}
