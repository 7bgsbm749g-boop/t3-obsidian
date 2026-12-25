import {setIcon} from 'obsidian';
import {glyphs} from './provider-icons';

/** Render only our bundled T3 glyph paths, never provider-supplied markup. */
export function setComposerProviderIcon(element:HTMLElement,driver?:string){
  element.empty();
  if(driver!=='codex'&&driver!=='claudeAgent'){setIcon(element,'bot');return;}
  const glyph=glyphs[driver],svg=element.createSvg('svg',{attr:{viewBox:glyph.viewBox,'aria-hidden':'true',fill:'currentColor'}});
  svg.createSvg('path',{attr:{d:glyph.paths[0].d,'fill-rule':'evenodd','clip-rule':'evenodd'}});
}
