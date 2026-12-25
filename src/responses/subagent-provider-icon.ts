import {glyphs} from '../conversations/provider-icons';
export const subagentGlyph=(driver?:string)=>driver==='codex'||driver==='claudeAgent'?glyphs[driver]:undefined;
export function subagentProviderIcon(driver?:string):string {
 const glyph=subagentGlyph(driver);
 return glyph?`<svg aria-hidden="true" viewBox="${glyph.viewBox}" fill="currentColor"><path fill-rule="evenodd" clip-rule="evenodd" d="${glyph.paths[0].d}"/></svg>`:'<span data-t3-tool-icon="bot"></span>';
}
