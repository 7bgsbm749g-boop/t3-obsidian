import {setIcon} from 'obsidian';
import {subagentGlyph} from '../responses/subagent-provider-icon';

/** Render only our bundled T3 glyph paths, never provider-supplied markup. */
export function setComposerProviderIcon(element:HTMLElement,driver?:string){
  element.empty();
  const glyph=subagentGlyph(driver);
  if(!glyph){setIcon(element,'bot');return;}
  const svg=element.createSvg('svg',{attr:{viewBox:glyph.viewBox,'aria-hidden':'true',fill:'currentColor'}});
  svg.createSvg('path',{attr:{d:glyph.paths[0].d,'fill-rule':'evenodd','clip-rule':'evenodd'}});
}
