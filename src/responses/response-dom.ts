const hasClass=(el:Element,name:string)=>el.classList?el.classList.contains(name):(el.getAttribute('class')??'').split(/\s+/).includes(name);
const NON_IMAGE_EMBED=['markdown-embed','canvas-embed','pdf-embed'];
function renderedImage(el:Element):Element|null {
  const image=el.querySelector('img');
  return image&&image.getAttribute('src')?image:null;
}
function isNonImageEmbed(el:Element):boolean {
  return NON_IMAGE_EMBED.some(name=>el.classList?.contains(name));
}
function embedImage(el:Element):Element|null {
  if(isNonImageEmbed(el))return null;
  const direct=Array.from(el.children).find(child=>child.tagName.toUpperCase()==='IMG'&&child.getAttribute('src'));
  if(direct)return direct;
  return el.classList?.contains('image-embed')?renderedImage(el):null;
}
function isBrokenImage(image:Element):boolean {
  const img=image as HTMLImageElement;
  return img.complete===true&&img.naturalWidth===0;
}
function hasBrokenEmbedImage(el:Element):boolean {
  if(el.classList?.contains('internal-embed')){const image=embedImage(el);if(image&&isBrokenImage(image))return true;}
  if(!el.firstElementChild)return false;
  for(const embed of Array.from(el.querySelectorAll('.internal-embed'))){const image=embedImage(embed);if(image&&isBrokenImage(image))return true;}
  return false;
}

function preserveRenderedImage(current:Element,incoming:Element):boolean {
  const imageKey=current.getAttribute('data-t3-image-key');
  if(imageKey&&imageKey===incoming.getAttribute('data-t3-image-key')){
    const state=current.getAttribute('data-t3-image-state');
    if(state==='loading'||state==='error')return false;
    const currentImage=renderedImage(current);
    if(!currentImage)return false;
    const incomingImage=renderedImage(incoming);
    if(incomingImage){
      const alt=incomingImage.getAttribute('alt');
      if(alt!==null&&currentImage.getAttribute('alt')!==alt)currentImage.setAttribute('alt',alt);
      const currentButton=current.querySelector('button.send-to-t3-image-open');
      const incomingButton=incoming.querySelector('button.send-to-t3-image-open');
      const label=incomingButton?.getAttribute('aria-label');
      if(currentButton&&label!==null&&label!==undefined&&currentButton.getAttribute('aria-label')!==label)currentButton.setAttribute('aria-label',label);
    }
    for(const attribute of Array.from(incoming.attributes)){
      if(attribute.name==='data-t3-image-state')continue;
      if(attribute.name==='class'){for(const name of attribute.value.split(/\s+/).filter(Boolean))current.classList?.add(name);continue;}
      if(current.getAttribute(attribute.name)!==attribute.value)current.setAttribute(attribute.name,attribute.value);
    }
    return true;
  }
  if(current.classList?.contains('internal-embed')&&incoming.classList?.contains('internal-embed')){
    if(isNonImageEmbed(current)||isNonImageEmbed(incoming))return false;
    const src=current.getAttribute('src')??current.getAttribute('data-src');
    const incomingSrc=incoming.getAttribute('src')??incoming.getAttribute('data-src');
    if(!src||src!==incomingSrc)return false;
    if((current.getAttribute('alt')??'')!==(incoming.getAttribute('alt')??''))return false;
    const currentImage=embedImage(current);
    if(!currentImage||isBrokenImage(currentImage))return false;
    const incomingImage=embedImage(incoming);
    return !incomingImage||incomingImage.getAttribute('src')===currentImage.getAttribute('src');
  }
  return false;
}

/** Patch ordinary rendered Markdown in place. Native embeds and code-block
 * processors keep their new render children except already-rendered images;
 * plain text, folds and tool details retain nodes between token updates. */
export function reconcileResponseDOM(current:Element,incoming:Element){
  if(current.isEqualNode(incoming)&&!hasBrokenEmbedImage(current))return;
  if(preserveRenderedImage(current,incoming))return;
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
  const identity=(el:Element)=>{
    const imageKey=el.getAttribute('data-t3-image-key');
    if(imageKey)return `image:${imageKey}`;
    if(el.classList?.contains('internal-embed')&&!isNonImageEmbed(el)){
      const src=el.getAttribute('src')??el.getAttribute('data-src');
      if(src)return `embed:${src}\0${el.getAttribute('alt')??''}`;
    }
    return el.getAttribute('data-t3-subagent-key')??el.getAttribute('data-t3-worktree-setup')??el.getAttribute('data-worktree-setup-stage')??el.getAttribute('data-t3-tool-group')??el.getAttribute('data-t3-tool-key')??el.getAttribute('data-t3-tool-id')??(el.hasAttribute('data-t3-answer-id')?`answer:${el.getAttribute('data-t3-answer-id')}`:el.hasAttribute('data-t3-tasks-id')?`tasks:${el.getAttribute('data-t3-tasks-id')}`:null);
  };
  const keyed=new Map<string,Element[]>();
  for(const el of Array.from(current.children)){
    const k=identity(el);if(!k)continue;
    let list=keyed.get(k);if(!list){list=[];keyed.set(k,list);}
    list.push(el);
  }
  const incomingCounts=new Map<string,number>();
  for(const el of Array.from(incoming.children)){
    const k=identity(el);
    if(k)incomingCounts.set(k,(incomingCounts.get(k)??0)+1);
  }
  let cursor=current.firstChild;
  for(const next of Array.from(incoming.childNodes)){
    const key=next.nodeType===1?identity(next as Element):null;
    if(key){
      const remaining=(incomingCounts.get(key)??0)-1;
      if(remaining>0)incomingCounts.set(key,remaining);else incomingCounts.delete(key);
    }
    const matching=key?keyed.get(key)?.shift():undefined;
    if(matching&&matching!==cursor){current.insertBefore(matching,cursor);cursor=matching;}
    if(cursor?.nodeType===1&&next.nodeType===1&&(cursor as Element).tagName===(next as Element).tagName&&preserveRenderedImage(cursor as Element,next as Element)){
      cursor=cursor.nextSibling;continue;
    }
    const native=next.nodeType===1&&!(next as Element).hasAttribute('data-t3-subagent-key')&&!(next as Element).hasAttribute('data-t3-subagent-id')&&!(next as Element).hasAttribute('data-t3-open-tool-group')&&((next as Element).matches('a, button, .internal-embed, [class*="block-language-"], .math, .mermaid'));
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
    }else {current.insertBefore(next,cursor);if(cursor&&!(oldKey&&incomingCounts.has(oldKey))){const old=cursor;cursor=cursor.nextSibling;old.remove();}}
  }
  while(cursor){const old=cursor;cursor=cursor.nextSibling;old.remove();}
  if(preserveOpen)current.toggleAttribute('open',open);
}
