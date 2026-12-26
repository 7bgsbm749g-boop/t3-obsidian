/** A single changed interval deliberately treats separated edits as one area.
 * This can ask for resolution more often, but cannot guess at repeated text. */
export function changedInterval(before:string,after:string):{from:number;to:number;text:string}|undefined {
  if(before===after)return;
  let from=0,to=before.length,end=after.length;
  while(from<to&&from<end&&before[from]===after[from])from++;
  while(to>from&&end>from&&before[to-1]===after[end-1]){to--;end--;}
  return {from,to,text:after.slice(from,end)};
}
