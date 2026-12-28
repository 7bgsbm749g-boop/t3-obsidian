import {Platform} from 'obsidian';

/** Puts the cursor back into the message box `input` after an action in `area`: a press leaves the focus on its button,
 * or nowhere when the button goes away. A focus that is somewhere else by now stays there. On mobile it would open the keyboard. */
export function returnCursor(area:HTMLElement,input:HTMLElement){
  const {activeElement,body}=area.ownerDocument;
  if(Platform.isMobile||activeElement&&activeElement!==body&&!area.contains(activeElement))return;
  input.focus({preventScroll:true});
}
