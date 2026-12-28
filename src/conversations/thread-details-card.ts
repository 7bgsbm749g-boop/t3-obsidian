import {Menu,setIcon,type App} from 'obsidian';
import {errorText,isRecord} from '../shared/values';
import {readChangedFiles,readDetails,type DetailsSource,type ThreadDetails} from './thread-details';
import type {SidebarTarget} from './sidebar-thread-model';
import type {ThreadAccess} from './thread-stream';

const items={
  environment:'Environment',workspace:'Local checkout or worktree',branch:'Branch and pull request',
  changes:'Changes',lineage:'Lineage',sideChats:'Side chats',
};
type Item=keyof typeof items;
const keys=Object.keys(items) as Item[];
const preferenceKey='t-three-code-thread-details-v1';
function preferences(app:App){
  const value:unknown=app.loadLocalStorage(preferenceKey);
  const valid=(input:unknown):Item[]=>Array.isArray(input)?keys.filter(key=>input.includes(key)):[];
  const hidden=isRecord(value)?valid(value.hidden):[];
  const saved=isRecord(value)?value.order:null;
  const order=Array.isArray(saved)?[...new Set([...saved.filter((id):id is Item=>keys.some(key=>key===id)),...keys])]:keys.slice();
  return {hidden,order};
}

function row(el:HTMLElement,icon:string,label:string,tag:'button'|'div'|'a'='div'){
  const line=el.createEl(tag,{cls:'t3-detail-row',attr:{title:label}});
  if(tag==='button')line.setAttribute('type','button');
  setIcon(line.createSpan({cls:'t3-detail-icon'}),icon);
  line.createSpan({cls:'t3-detail-label',text:label,attr:{dir:'auto'}});
  return line;
}
function counts(el:HTMLElement,value:{insertions:number;deletions:number}){
  const group=el.createSpan({cls:'t3-detail-counts',attr:{'aria-label':`${value.insertions} additions, ${value.deletions} deletions`}});
  group.createSpan({cls:value.insertions?'t3-detail-added':'',text:'+'+String(value.insertions)});
  group.createSpan({cls:value.deletions?'t3-detail-removed':'',text:'-'+String(value.deletions)});
}

export interface DetailsHost {
  access:(environmentId:string)=>Promise<ThreadAccess>;
  open(target:SidebarTarget):void;
}

/** The owner is one note leaf or chat. A new request retires all work for the old card. */
export class ThreadDetailsCard {
  private current?:{element:HTMLElement;request:AbortController;data?:ThreadDetails};
  constructor(private app:App,private container:HTMLElement,readonly button:HTMLElement,private host:DetailsHost){
    button.setAttribute('aria-expanded','false');
  }
  close(){
    if(!this.current)return;
    this.current.request.abort();
    this.current.element.remove();
    this.current=undefined;
    this.button.setAttribute('aria-expanded','false');
  }
  toggle(source:DetailsSource){
    if(this.current)this.close();else this.show(source);
  }
  private show(source:DetailsSource){
    this.close();
    const request=new AbortController(),{signal}=request;
    const element=this.container.createEl('aside',{cls:'t3-thread-details',attr:{'aria-label':'Thread details',tabindex:'-1'}});
    this.current={element,request};
    this.button.setAttribute('aria-expanded','true');
    const doc=element.ownerDocument;
    const dismiss=()=>{this.close();this.button.focus({preventScroll:true});};
    doc.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.defaultPrevented&&this.container.contains(doc.activeElement)){
        event.preventDefault();dismiss();
      }
    },{signal});
    doc.addEventListener('pointerdown',event=>{
      if(this.container.clientWidth>=800||!doc.defaultView||!(event.target instanceof doc.defaultView.Element))return;
      if(!element.contains(event.target)&&!this.button.contains(event.target)&&!event.target.closest('.menu'))this.close();
    },{signal,capture:true});
    element.addEventListener('contextmenu',event=>{
      if((event.target as Element).closest('a')||doc.getSelection()?.isCollapsed===false)return;
      event.preventDefault();event.stopPropagation();this.menu(element,source,event);
    });
    const status=element.createDiv({cls:'t3-detail-section',attr:{role:'status'}});
    row(status,'loader','Loading thread details…');
    element.focus({preventScroll:true});
    void readDetails(source,this.host.access,signal).then(data=>{
      if(!signal.aborted&&this.current){this.current.data=data;this.render(element,data,signal);}
    }).catch(error=>{
      if(signal.aborted)return;
      element.empty();
      const section=element.createDiv({cls:'t3-detail-section'});
      section.createDiv({cls:'t3-detail-message',text:errorText(error),attr:{role:'alert'}});
      row(section,'refresh-cw','Retry','button').onclick=()=>this.show(source);
    });
  }
  private menu(element:HTMLElement,source:DetailsSource,event:MouseEvent){
    const prefs=preferences(this.app),menu=new Menu();
    const update=()=>{
      if(!element.isConnected)return;
      this.app.saveLocalStorage(preferenceKey,prefs);
      if(this.current?.data)this.render(element,this.current.data,this.current.request.signal);
    };
    menu.addItem(item=>item.setTitle('Show in thread details').setIsLabel(true));
    for(const key of prefs.order)menu.addItem(item=>item.setTitle(items[key]).setChecked(!prefs.hidden.includes(key)).onClick(()=>{
      prefs.hidden=prefs.hidden.includes(key)?prefs.hidden.filter(id=>id!==key):[...prefs.hidden,key];update();
    }));
    menu.addSeparator();
    menu.addItem(item=>item.setTitle('Reset to default').setIcon('rotate-ccw').onClick(()=>{prefs.order=keys.slice();prefs.hidden=[];update();}));
    menu.addItem(item=>item.setTitle('Refresh').setIcon('refresh-cw').onClick(()=>{if(element.isConnected)this.show(source);}));
    menu.showAtMouseEvent(event);
  }
  private render(el:HTMLElement,data:ThreadDetails,signal:AbortSignal){
    el.empty();
    const prefs=preferences(this.app);
    const {source,worktree,changes}=data;
    const cwd=worktree??source.workspaceRoot;
    let section:HTMLElement|undefined,lastGroup='',drag:Item|undefined;
    const move=(from:Item,to:Item)=>{
      const index=prefs.order.indexOf(to);
      prefs.order.splice(prefs.order.indexOf(from),1);
      prefs.order.splice(index,0,from);
      this.app.saveLocalStorage(preferenceKey,prefs);
      this.render(el,data,signal);
    };
    const block=(id:Item,group:string)=>{
      if(!section||lastGroup!==group)section=el.createDiv({cls:'t3-detail-section'});
      lastGroup=group;
      const part=section.createDiv({cls:'t3-detail-block'});
      part.dataset.item=id;
      const label='Move '+items[id]+' up or down with the arrow keys';
      const grip=part.createEl('button',{cls:'clickable-icon t3-detail-grip',attr:{type:'button',title:label,'aria-label':label}});
      setIcon(grip,'grip-vertical');
      grip.draggable=true;
      grip.ondragstart=event=>{drag=id;event.dataTransfer?.setData('text/plain',items[id]);};
      grip.ondragend=()=>{drag=undefined;};
      grip.onkeydown=event=>{
        if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
        event.preventDefault();event.stopPropagation();
        const visible=Array.from(el.querySelectorAll<HTMLElement>('.t3-detail-block'));
        const next=visible[visible.indexOf(part)+(event.key==='ArrowUp'?-1:1)];
        const target=keys.find(key=>key===next?.dataset.item);
        if(!target)return;
        move(id,target);
        el.querySelector<HTMLElement>(`[data-item="${id}"] .t3-detail-grip`)?.focus();
      };
      part.ondragover=event=>{if(drag&&drag!==id)event.preventDefault();};
      part.ondrop=event=>{
        if(!drag||drag===id)return;
        event.preventDefault();
        move(drag,id);
      };
      return part;
    };
    for(const id of prefs.order){
      if(prefs.hidden.includes(id))continue;
      switch(id){
        case 'environment':{
          const line=row(block(id,'workspace'),source.local?'monitor':'server',source.machine);
          if(cwd)line.title=source.machine+' · '+cwd;
          if(prefs.hidden.includes('workspace')||!data.branch&&!worktree)setIcon(line.createSpan({cls:'t3-detail-icon'}),worktree?'folder-git-2':'folder');
          break;
        }
        case 'workspace':{
          if(!worktree&&!data.branch&&!prefs.hidden.includes('environment'))break;
          const name=worktree?worktree.split(/[\\/]/).filter(Boolean).pop()||'Worktree':'Local checkout';
          row(block(id,'workspace'),worktree?'folder-git-2':'folder',name).title=cwd??name;
          break;
        }
        case 'branch':{
          if(!data.branch&&!data.links.length)break;
          const git=block(id,'git');
          if(data.branch)row(git,'git-branch',data.branch);
          for(const link of data.links){
            const issue=link.icon==='circle-dot'&&link.title;
            const label=issue?link.title:link.label+(link.title?': '+link.title:'');
            const line=row(git,link.icon,label,'a');
            line.setAttribute('href',link.url);line.setAttribute('rel','noopener noreferrer');line.setAttribute('target','_blank');
            line.title=[link.label,link.title,link.state].filter(Boolean).join(' · ');
            if(['open','merged','closed'].includes(link.state))line.dataset.state=link.state;
            if(issue)git.createDiv({cls:'t3-detail-issue',text:link.label});
          }
          break;
        }
        case 'changes':{
          if(data.unavailable)row(block(id,'git'),'refresh-cw','Retry repository status','button').onclick=()=>this.show(source);
          if(!changes)break;
          const git=block(id,'git'),button=row(git,'file-diff','Changes','button');
          if(changes.base)button.createSpan({cls:'t3-detail-muted',text:'vs '+changes.base});
          counts(button,changes);
          const list=git.createDiv({cls:'t3-detail-list',attr:{role:'status'}});
          list.hidden=true;
          button.setAttribute('aria-expanded','false');
          button.onclick=()=>{
            list.hidden=!list.hidden;button.setAttribute('aria-expanded',String(!list.hidden));
            if(list.hidden||list.childElementCount)return;
            list.createDiv({cls:'t3-detail-message',text:'Loading files…'});
            void (changes.files?Promise.resolve(changes.files):readChangedFiles(data,this.host.access,signal)).then(files=>{
              if(signal.aborted||!list.isConnected)return;
              list.empty();
              if(!files.length)list.createDiv({cls:'t3-detail-message',text:'No changed files'});
              for(const file of files.slice(0,200))counts(row(list,'file',file.path),file);
              if(files.length>200)list.createDiv({cls:'t3-detail-message',text:`Showing 200 of ${files.length} files`});
            }).catch(()=>{if(!signal.aborted){list.empty();row(list,'refresh-cw','Retry file list','button').onclick=()=>{list.empty();list.hidden=true;button.click();};}});
          };
          break;
        }
        case 'lineage':case 'sideChats':{
          const relatives=data.relations.filter(item=>(item.target.kind==='side-chat')===(id==='sideChats'));
          if(!relatives.length)break;
          const group=block(id,id),running=relatives.filter(item=>item.running).length;
          group.createDiv({cls:'t3-detail-heading',text:items[id]+(running?` · ${running} running`:'')});
          const list=group.createDiv({cls:'t3-detail-list'});
          for(const {target,running} of relatives){
            const button=row(list,target.kind==='side-chat'?'messages-square':target.kind==='subagent'?'bot':'git-fork',target.title,'button');
            if(running)button.createSpan({cls:'t3-detail-running',attr:{'aria-label':'Running'}});
            button.onclick=()=>this.host.open(target);
          }
          break;
        }
      }
    }
    if(!section)row(el.createDiv({cls:'t3-detail-section'}),'sliders-horizontal','Choose what to show','button').onclick=event=>this.menu(el,source,event);
  }
}
