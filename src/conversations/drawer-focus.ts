export const drawerFocusClass='t3-composer-focused';

/** The composer that marked each sidebar last. Only that one may remove the mark. */
const owners=new WeakMap<Element,HTMLElement>();

/** Marks the mobile sidebar around `composer` while the composer has focus, so
 * that the stylesheet can end the sidebar at the keyboard. Obsidian removes the
 * view on a tab change, which does not always send `focusout`, so focus on any
 * other field in the sidebar also ends the mark. */
export function markDrawerFocus(composer:HTMLElement):()=>void {
  let drawer:Element|null=null;
  const elsewhere=(event:Event)=>{if(!composer.contains(event.target as Node))clear();};
  const clear=()=>{
    if(!drawer)return;
    drawer.removeEventListener('focusin',elsewhere);
    if(owners.get(drawer)===composer){owners.delete(drawer);drawer.classList.remove(drawerFocusClass);}
    drawer=null;
  };
  const focused=()=>{
    clear();drawer=composer.closest('.workspace-drawer');if(!drawer)return;
    owners.set(drawer,composer);drawer.classList.add(drawerFocusClass);drawer.addEventListener('focusin',elsewhere);
  };
  const left=(event:FocusEvent)=>{
    // While another app is in front, the composer stays the active element.
    const next=event.relatedTarget as Node|null??composer.ownerDocument.activeElement;
    if(!next||!composer.contains(next))clear();
  };
  composer.addEventListener('focusin',focused);composer.addEventListener('focusout',left);
  return ()=>{composer.removeEventListener('focusin',focused);composer.removeEventListener('focusout',left);clear();};
}
