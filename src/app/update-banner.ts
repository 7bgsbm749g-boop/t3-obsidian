import {sanitizeHTMLToDom} from 'obsidian';
import {micromark} from 'micromark';
import {updateTitle,type UpdateState} from './plugin-updates';

const SOURCE_COMMIT_HEADER=/^Source commit:[ \t]*`?[0-9a-f]{7,64}`?[ \t]*(?:\n+|$)/i;
const FULL_CHANGELOG_FOOTER=/(?:^|\n+)(?:\*\*Full Changelog\*\*:|\*\*Full Changelog:\*\*|Full Changelog:)[ \t]*(?:<https:\/\/github\.com\/[^\s>]+\/(?:compare|commits)\/[^\s>]+>|https:\/\/github\.com\/[^\s]+\/(?:compare|commits)\/[^\s]+|\[[^\]]+\]\(https:\/\/github\.com\/[^\s)]+\/(?:compare|commits)\/[^\s)]+\))[ \t]*$/i;

export function formatReleaseNotes(body:string):string{
  return body
    .replace(/\r\n?/g,'\n')
    .trim()
    .replace(SOURCE_COMMIT_HEADER,'')
    .replace(FULL_CHANGELOG_FOOTER,'')
    .trim();
}

/** A non-modal notification at the top of the main workspace. */
export class UpdateBanner {
  private element?:HTMLElement;
  private resize?:ResizeObserver;
  constructor(private container:HTMLElement,private update:()=>void,private dismiss:()=>void){}
  render(state:UpdateState|null){
    this.resize?.disconnect();this.resize=undefined;
    this.element?.remove();this.element=undefined;if(!state)return;
    const doc=this.container.ownerDocument,element=doc.win.createDiv();element.className='t3-update-banner';element.setAttribute('role','region');element.setAttribute('aria-label','T3 Code update');
    const header=doc.win.createDiv();header.className='t3-update-banner-header';element.append(header);
    const title=doc.win.createEl('strong');title.className='t3-update-banner-title';title.textContent=updateTitle(state.release.version);header.append(title);
    const actions=doc.win.createDiv();actions.className='t3-update-banner-actions';
    const update=doc.win.createEl('button');update.textContent=state.busy?'Updating…':'Update';update.className='mod-cta';update.disabled=state.busy;update.addEventListener('click',this.update);actions.append(update);
    const dismiss=doc.win.createEl('button');dismiss.textContent='Dismiss';dismiss.disabled=state.busy;dismiss.addEventListener('click',this.dismiss);actions.append(dismiss);
    const notes=doc.win.createDiv();notes.className='t3-update-banner-notes markdown-rendered';notes.setAttribute('role','region');notes.setAttribute('aria-label','Release notes');notes.tabIndex=0;
    const formatted=formatReleaseNotes(state.release.body);
    if(formatted){
      // CommonMark escapes raw HTML and unsafe URLs. The host sanitizer adds
      // its native DOM rules without enabling vault embeds or post-processors.
      notes.append(sanitizeHTMLToDom(micromark(formatted)));
      for(const link of Array.from(notes.querySelectorAll('a'))){link.setAttribute('target','_blank');link.setAttribute('rel','noopener noreferrer');}
    }else notes.textContent='No release notes were provided for this release.';
    element.append(notes,actions);
    if(state.message!==title.textContent){const status=doc.win.createDiv();status.className='t3-update-banner-message';status.setAttribute('role','status');status.textContent=state.message;element.append(status);}
    this.container.prepend(element);this.element=element;
    this.wrapNotes(header,notes,actions);
  }
  private wrapNotes(header:HTMLElement,notes:HTMLElement,actions:HTMLElement){
    const win=notes.ownerDocument.defaultView;
    // Blocks with their own scrolling or borders need an unobstructed row.
    if(!win?.ResizeObserver||!win.CSS.supports('shape-outside','inset(0)')||!win.CSS.supports('float','inline-end')||notes.querySelector('pre, blockquote, hr'))return;
    this.resize=new win.ResizeObserver(()=>{
      const {width,height}=actions.getBoundingClientRect();
      // The title spans the same width but doesn't resize when notes reflow.
      const room=header.clientWidth-width;
      this.element?.classList.toggle('t3-update-wrap',room>=10*parseFloat(win.getComputedStyle(notes).fontSize));
      notes.setCssProps({'--t3-actions-width':width+'px','--t3-actions-height':height+'px'});
    });
    this.resize.observe(actions);
    this.resize.observe(header);
    // Keep the float aligned with the buttons, excluding elastic overscroll.
    notes.addEventListener('scroll',()=>{
      const offset=Math.max(0,Math.min(notes.scrollTop,notes.scrollHeight-notes.clientHeight));
      notes.setCssProps({'--t3-notes-scroll':offset+'px'});
    },{passive:true});
  }
}
