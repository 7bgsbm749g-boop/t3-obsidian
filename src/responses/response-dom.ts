const hasClass=(el:Element,name:string)=>el.classList?el.classList.contains(name):(el.getAttribute('class')??'').split(/\s+/).includes(name);

/** Patch ordinary rendered Markdown in place. Native embeds and code-block
 * processors keep their new render children; plain text, folds and tool details
 * retain nodes instead of disappearing between token updates. */
export function reconcileResponseDOM(current:Element,incoming:Element){
  if(current.isEqualNode(incoming))return;
  // A matching content hash identifies the same canonical batch. Its incoming
  // shell is intentionally empty; keep details already expanded by the client.
  const ref=current.getAttribute('data-t3-tool-ref');
  if(ref&&ref===incoming.getAttribute('data-t3-tool-ref'))return;
  if(current.hasAttribute('data-t3-tool-icon')&&current.getAttribute('data-t3-tool-icon')===incoming.getAttribute('data-t3-tool-icon')&&current.childNodes.length)return;
  const timeAttr=hasClass(current,'send-to-t3-thought-time')&&hasClass(incoming,'send-to-t3-thought-time')?'data-t3-thought-at':hasClass(current,'send-to-t3-notification-time')&&hasClass(incoming,'send-to-t3-notification-time')?'data-t3-notification-at':undefined;
  if(timeAttr&&current.getAttribute(timeAttr)&&current.getAttribute(timeAttr)===incoming.getAttribute(timeAttr)&&current.childNodes.length&&!incoming.childNodes.length)return;
  const preserveOpen=current.tagName==='DETAILS',open=current.hasAttribute('open');
  const toolGroup=current.getAttribute('data-t3-tool-group');
  const preserveToolContent=preserveOpen&&(open||(current as HTMLDetailsElement).open===true)&&incoming.tagName==='DETAILS'&&!!toolGroup&&toolGroup===incoming.getAttribute('data-t3-tool-group')&&incoming.hasAttribute('data-t3-tool-ref')&&!hasClass(current,'send-to-t3-response-history')&&!hasClass(incoming,'send-to-t3-response-history');
  // Client decoration must survive token patches so the animation keeps its phase.
  const clientAttribute=(name:string,value:string)=>name==='data-t3-shine'||name==='data-t3-tool-loading'||name==='data-t3-tool-settled'||
    name==='style'&&/^\s*--send-to-t3-shine-state:\s*(running|paused);?\s*$/.test(value);
  for(const attribute of Array.from(current.attributes))if(!incoming.hasAttribute(attribute.name)&&!(preserveOpen&&attribute.name==='open')&&!clientAttribute(attribute.name,attribute.value))current.removeAttribute(attribute.name);
  for(const attribute of Array.from(incoming.attributes))if(!(preserveOpen&&attribute.name==='open')&&current.getAttribute(attribute.name)!==attribute.value)current.setAttribute(attribute.name,attribute.value);
  const identity=(el:Element)=>el.getAttribute('data-t3-subagent-key')??el.getAttribute('data-t3-worktree-setup')??el.getAttribute('data-worktree-setup-stage')??el.getAttribute('data-t3-tool-group')??el.getAttribute('data-t3-tool-key')??el.getAttribute('data-t3-tool-id')??(el.hasAttribute('data-t3-answer-id')?`answer:${el.getAttribute('data-t3-answer-id')}`:el.hasAttribute('data-t3-tasks-id')?`tasks:${el.getAttribute('data-t3-tasks-id')}`:null);
  const keyed=new Map(Array.from(current.children).map(el=>[identity(el),el]).filter(([key])=>!!key) as [string,Element][]);
  const incomingKeys=new Set(Array.from(incoming.children).map(identity).filter(Boolean));
  let cursor=current.firstChild;
  for(const next of Array.from(incoming.childNodes)){
    const key=next.nodeType===1?identity(next as Element):null;
    const matching=key?keyed.get(key):undefined;
    if(matching&&matching!==cursor){current.insertBefore(matching,cursor);cursor=matching;}
    const native=next.nodeType===1&&!(next as Element).hasAttribute('data-t3-subagent-key')&&!(next as Element).hasAttribute('data-t3-subagent-id')&&((next as Element).matches('a, button, .internal-embed, [class*="block-language-"], .math, .mermaid'));
    const oldKey=cursor?.nodeType===1?identity(cursor as Element):null;
    if(cursor&&!native&&key===oldKey&&cursor.nodeType===next.nodeType&&(next.nodeType!==1||(cursor as Element).tagName===(next as Element).tagName)){
      if(next.nodeType===1){
        const currentChild=cursor as Element,incomingChild=next as Element;
        if(!(preserveToolContent&&hasClass(currentChild,'send-to-t3-tool-group-content')&&hasClass(incomingChild,'send-to-t3-tool-group-content')&&currentChild.childNodes.length&&!incomingChild.childNodes.length)){
          reconcileResponseDOM(currentChild,incomingChild);
        }
      }
      else if(cursor.nodeValue!==next.nodeValue)cursor.nodeValue=next.nodeValue;
      cursor=cursor.nextSibling;
    }else {current.insertBefore(next,cursor);if(cursor&&!(oldKey&&incomingKeys.has(oldKey))){const old=cursor;cursor=cursor.nextSibling;old.remove();}}
  }
  while(cursor){const old=cursor;cursor=cursor.nextSibling;old.remove();}
  if(preserveOpen)current.toggleAttribute('open',open);
}
