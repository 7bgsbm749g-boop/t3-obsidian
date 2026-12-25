/** Mirror Obsidian's per-window DOM factories in the small native-host ports. */
export function installDomFactories(document:any){
 const win=document.defaultView??{};
 const createEl=(tag:string,options:any={})=>{const element=document.createElement(tag);if(typeof options==='string')element.className=options;else {if(options.cls)element.className=options.cls;if(options.text)element.textContent=options.text;for(const [key,value] of Object.entries(options.attr??{}))element.setAttribute(key,String(value));}return element;};
 Object.assign(win,{createEl,createDiv:(options?:any)=>createEl('div',options),createSpan:(options?:any)=>createEl('span',options),createSvg:(tag:string)=>document.createElementNS('http://www.w3.org/2000/svg',tag)});
 document.win=win;return document;
}
/** Mirror the helpers that Obsidian adds to elements. */
export function installElementHelpers({document,HTMLElement}:any){
 const proto=HTMLElement.prototype;
 proto.createEl=function(tag:string,options:any={}){const el=document.createElement(tag);el.textContent=options.text??'';el.className=options.cls??'';for(const [name,value] of Object.entries(options.attr??{}))el.setAttribute(name,String(value));this.appendChild(el);return el;};
 proto.createDiv=function(options:any){return this.createEl('div',options);};proto.createSpan=function(options:any){return this.createEl('span',options);};
 proto.setCssProps=function(props:Record<string,string>){for(const [name,value] of Object.entries(props))this.style.setProperty(name,value);};
 proto.empty=function(){this.replaceChildren();};proto.setText=function(text:string){this.textContent=text;};
 proto.addClass=function(name:string){this.classList.add(name);};proto.toggleClass=function(name:string,on:boolean){this.classList.toggle(name,on);};
}
