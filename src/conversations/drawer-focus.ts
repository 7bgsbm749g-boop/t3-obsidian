export const drawerFocusClass='t3-composer-focused';

/** Marks the mobile sidebar around `composer` while the composer has focus, so
 * that the stylesheet can end the sidebar at the keyboard. The stylesheet also
 * asks for focus inside the sidebar, because removing a focused element does not
 * always send `focusout`. */
export function markDrawerFocus(composer:HTMLElement):()=>void {
  let drawer:Element|null=null;
  const clear=()=>{drawer?.classList.remove(drawerFocusClass);drawer=null;};
  const focused=()=>{clear();drawer=composer.closest('.workspace-drawer');drawer?.classList.add(drawerFocusClass);};
  const left=(event:FocusEvent)=>{if(!event.relatedTarget||!composer.contains(event.relatedTarget as Node))clear();};
  composer.addEventListener('focusin',focused);composer.addEventListener('focusout',left);
  return ()=>{composer.removeEventListener('focusin',focused);composer.removeEventListener('focusout',left);clear();};
}
