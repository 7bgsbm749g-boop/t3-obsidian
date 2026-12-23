import {Notice,Setting} from 'obsidian';
import {scheduleTimeout,cancelTimeout} from '../shared/clock';
import {toError} from '../shared/values';
import {AgentFleet,fleetSummary,type FleetHost} from './fleet';
export type AgentToolsHost=FleetHost;
/** Status reads run in the background. Only explicit buttons change setup. */
export class AgentToolsSettings {
  private fleet:AgentFleet;private busy=false;private again=false;private checking=false;private element?:HTMLElement;
  private expanded=new Set<string>();private drafts=new Map<string,{base:readonly string[];text:string}>();private stale=false;private editors=new Set<unknown>();private saving=new Set<string>();private notified='';private timer?:ReturnType<typeof scheduleTimeout>;private lastScan=0;
  constructor(host:AgentToolsHost){this.fleet=new AgentFleet(host);}
  dispose(){if(this.timer!==undefined)cancelTimeout(this.timer);this.element=undefined;}
  private refresh(){if(this.element?.isConnected)this.render(this.element);}
  private refreshLater(){if(this.typing())this.stale=true;else this.refresh();}
  private details(el:HTMLElement,name:string){
    const details=el.createEl('details',{cls:'t3-settings-details'}),summary=details.createEl('summary',{text:name});
    details.open=this.expanded.has(name);
    // Native settings can consume the default click. Keep the ordinary
    // summary keyboard/click behavior explicit and retain expansion on refresh.
    summary.addEventListener('click',event=>{event.preventDefault();details.open=!details.open;if(details.open)this.expanded.add(name);else this.expanded.delete(name);});
    details.addEventListener('toggle',()=>{if(details.open)this.expanded.add(name);else this.expanded.delete(name);});
    return details;
  }
  /** Explicit setup after the user connects a computer, or a retry. Only user
   * actions call this; background checks never change agent settings. */
  connect(){return this.run('connect');}
  private async run(kind:'connect'|'disconnect'){
    // A computer connected during a setup gets its own setup afterwards.
    if(this.busy){if(kind==='connect')this.again=true;return;}this.busy=true;this.refreshLater();
    try{await this.fleet.run(kind);this.lastScan=Date.now();}catch(error){new Notice(toError(error).message,12000);}
    finally{this.busy=false;this.refreshLater();}
    if(this.again){this.again=false;await this.run('connect');}
  }
  private vaultFolders(el:HTMLElement){
    const machines=this.fleet.snapshot.filter(machine=>machine.vaults||machine.error);if(!machines.length)return;
    const details=this.details(el,'Vault folders');
    details.createEl('p',{text:'Agents can search and read the vaults in these folders while Obsidian is closed. Add the full path of each vault folder that is kept on the T3 computer, for example by Obsidian Sync. One path per line. Edits still go through the open app.'});
    details.createEl('p',{text:'All agents on that computer can use these folders, in any conversation. Notes that they read go to their model provider.'});
    for(const machine of machines){
      if(!machine.vaults){new Setting(details).setName(machine.name).setDesc('This computer could not be checked: '+machine.error!);continue;}
      const {folders,error}=machine.vaults,shown=folders.join('\n'),saving=this.saving.has(machine.id);
      new Setting(details).setName(machine.name).setDesc(error??(folders.length?`${folders.length} vault ${folders.length===1?'folder':'folders'}`:'No vault folders. Agents can read notes only while Obsidian is open.'));
      const draft=this.drafts.get(machine.id),input=details.createEl('textarea',{cls:'t3-agent-vaults'});input.value=draft?.text??shown;input.disabled=saving;this.editors.add(input);
      input.placeholder=machine.windows?'C:\\Users\\you\\Vaults\\Notes':'/home/you/vaults/Notes';input.spellcheck=false;input.setAttribute('aria-label',machine.name+' vault folders');
      // Keep the list that a draft started from: a later scan can show a new one.
      const base=draft?.base??folders;
      input.addEventListener('input',()=>{if(input.value===shown)this.drafts.delete(machine.id);else this.drafts.set(machine.id,{base,text:input.value});});
      new Setting(details).addButton(button=>button.setButtonText(saving?'Saving…':'Save folders').setDisabled(saving).onClick(()=>{void this.saveVaultFolders(machine.id,base,input.value);}));
    }
  }
  private async saveVaultFolders(id:string,base:readonly string[],text:string){
    if(this.saving.has(id))return;this.saving.add(id);this.drafts.set(id,{base,text});this.refresh();
    try{
      const {folders,unlikely}=await this.fleet.saveVaultFolders(id,base,text);this.drafts.delete(id);
      const targets=this.fleet.snapshot.find(machine=>machine.id===id)?.targets??[],ready=targets.some(target=>target.available!==false)&&targets.every(target=>target.available===false||target.installed&&!target.needsUpdate&&!target.custom);
      new Notice(!folders.length?'Vault folders cleared. The agent tools can no longer read saved notes on this computer.':'Vault folders saved. '+(ready?'Agents can use them now.':'Agents that already have the current agent tools can use them now. Others need the current tools and a new session.')+(unlikely.length?` Check ${unlikely.join(', ')}: T3 found no settings folder there with the name that this vault uses, or it has no permission to read the folder.`:''),12000);
    }
    catch(error){new Notice(toError(error).message,12000);}
    finally{this.saving.delete(id);this.refreshLater();}
  }
  /** A redraw would take the cursor and the phone keyboard away. */
  private typing(){return this.editors.has(this.element?.ownerDocument.activeElement);}
  render(el:HTMLElement){
    this.element=el;this.stale=false;this.editors.clear();el.empty();if(this.timer!==undefined)cancelTimeout(this.timer);
    new Setting(el).setName('Agent note editing').setHeading();
    const machines=this.fleet.snapshot,targets=machines.flatMap(machine=>machine.targets);
    const summary=fleetSummary(machines),{configured}=summary;
    const state=!this.lastScan?'checking':summary.state;
    const setups=(count:number)=>`${count} agent ${count===1?'setup':'setups'}`;
    const status=el.createDiv({cls:'t3-agent-status'});status.dataset.state=state;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    status.createEl('strong',{text:state==='checking'?'Checking agent tools…':state==='needed'?'Agent tools need attention':state==='unchecked'?'Some computers could not be checked':state==='ready'?'Agent tools are set up':machines.length?'No available agents found in T3':'Connect a T3 computer above'});
    status.createEl('p',{text:state==='needed'?'Set up agent tools to fix the items below. Existing setups are kept.':state==='unchecked'?(configured?`${setups(configured)} configured on the computers that answered. `:'')+'When the computers below are online and signed in, set up agent tools again.':state==='ready'?`${setups(configured)} across ${machines.length} ${machines.length===1?'computer':'computers'}. Start a new agent session after setup.`:machines.length?'Checks run automatically while this section is open.':'Connecting a computer also sets up its agents so they can read and edit notes.'});
    if(state==='needed'||state==='unchecked'){
      const list=status.createEl('ul');for(const issue of summary.issues.slice(0,6))list.createEl('li',{text:issue});
      if(summary.issues.length>6)status.createEl('p',{text:`${summary.issues.length-6} more in Computers and agents.`});
    }
    // Connecting a computer sets up its agents. This button only retries, for
    // example after an offline computer returns or for existing connections.
    if(this.busy)el.createEl('p',{text:'Setting up agent tools…',cls:'t3-agent-progress'});
    else if(state!=='checking'&&(state==='needed'||state==='unchecked'||machines.some(machine=>!machine.manual)))
      new Setting(el).setDesc('Applies to all connected computers and available agents. Does not change your T3 connections or stop current sessions.')
        .addButton(button=>button.setButtonText('Set up agent tools').setCta().setDisabled(this.checking).onClick(()=>{void this.run('connect');}));
    if(machines.length){
      const details=this.details(el,'Computers and agents');
      for(const machine of machines){
        new Setting(details).setName(machine.name).setDesc(machine.error??(machine.targets.length?`${machine.targets.filter(target=>target.installed&&!target.custom).length} of ${machine.targets.length} configured`:'No enabled, installed agents found.'));
        for(const target of machine.targets)details.createEl('p',{text:`${target.provider.name}: ${target.error??(target.available===false?'Disabled or unavailable; Remove agent tools can remove the retained setup.':target.custom?'Existing custom setup kept; connection not verified.':target.needsUpdate?'Update available':target.installed?'Configured'+(target.lastConnected?' · An agent has loaded the tools.':' · Start a new session to load the tools.'):'Needs setup')}`,cls:target.error?'t3-error':undefined});
        for(const target of machine.unsupported)details.createEl('p',{text:`${target.name}: automatic setup is not available for this harness yet.`,cls:'t3-agent-warning'});
      }
      details.createEl('p',{text:'The tools use Python 3.10 or later on the T3 computer. Custom or conflicting settings need review and are never replaced.'});
    }
    this.vaultFolders(el);
    const advanced=this.details(el,'Advanced agent setup');
    new Setting(advanced).setName('Remove agent tools').setDesc('Removes only this plugin’s agent setup. Current sessions keep running, and your T3 connections and vault folders stay. Clear the vault folders to stop note access for sessions that still have the tools.')
      .addButton(button=>button.setButtonText('Remove').setDisabled(this.busy||this.checking||!targets.some(target=>target.owned)).onClick(()=>{void this.run('disconnect');}));
    new Setting(advanced).setName('Manual setup').setHeading();
    advanced.createEl('p',{text:'For other MCP clients or a custom agent configuration, use the server definition for the computer where the agent runs. Setting up agent tools prepares these files. Keep your other servers and approve only this server in your agent.'});
    for(const machine of machines){
      new Setting(advanced).setName(machine.name).setDesc(machine.manual?machine.manual.path:'Set up agent tools when this computer is online to prepare the shared tools.');
      if(machine.manual){const config=advanced.createEl('textarea',{cls:'t3-agent-config'});config.readOnly=true;config.value=machine.manual.config;config.setAttribute('aria-label',machine.name+' MCP configuration');}
    }
    advanced.createEl('p',{text:'Python 3.10 or later must be available on that computer. Add the definition using your harness’s MCP settings, then start a new agent session. This prepares the same editing tools and skill.'});
    const signature=machines.flatMap(machine=>machine.targets.filter(target=>target.available!==false&&!target.custom&&!target.installed).map(target=>machine.id+':'+target.provider.id)).sort().join('|');
    if(signature&&signature!==this.notified&&!this.busy){this.notified=signature;new Notice('Agent tools are not set up for all connected agents. Use Set up agent tools in Connection settings.',8000);}
    const scan=async()=>{
      if(this.checking||!this.element?.isConnected)return;
      if(this.busy){this.timer=scheduleTimeout(()=>{void scan();},30_000);return;}this.checking=true;
      const before=JSON.stringify(this.fleet.snapshot);let changed=!this.lastScan;
      try{await this.fleet.scan();changed||=before!==JSON.stringify(this.fleet.snapshot);this.lastScan=Date.now();}catch(error){if(this.element?.isConnected)new Notice(toError(error).message,8000);}
      finally{this.checking=false;this.stale||=changed;if(this.element?.isConnected){if(this.stale&&!this.typing())this.refresh();else this.timer=scheduleTimeout(()=>{void scan();},30_000);}}
    };
    this.timer=scheduleTimeout(()=>{void scan();},this.lastScan?30_000:0);
  }
}
