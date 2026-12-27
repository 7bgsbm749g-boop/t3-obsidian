const DOTS=40;
/** Points spread evenly by the golden angle, some pulled inside so the ball looks filled. */
const POINTS=Array.from({length:DOTS},(_,index)=>{
 const y=1-2*(index+.5)/DOTS,ring=Math.sqrt(1-y*y),angle=index*2.39996,depth=.62+.38*Math.abs(Math.sin(index*4.7));
 return {x:depth*ring*Math.cos(angle),y:depth*y,z:depth*ring*Math.sin(angle),size:.75+.5*Math.abs(Math.sin(index*12.9))};
});
const TILT={cos:Math.cos(.35),sin:Math.sin(.35)};

/** A turning ball of dots in place of the microphone icon. It swells with the voice and tightens while
 * `busy`. The dots take the button's text color, so they follow the theme. */
export class VoiceOrb {
 busy=false;
 private canvas:HTMLCanvasElement;private window:Window|null;private frame?:number;private last?:number;private turn=0;private swell=0;private squeeze=0;
 constructor(private button:HTMLElement,private level:()=>number){
  button.empty();button.classList.add('t3-voice-orb');this.canvas=button.createEl('canvas',{attr:{'aria-hidden':'true'}});
  this.window=button.ownerDocument.defaultView;this.next();
 }
 stop(){if(this.frame!==undefined)this.window?.cancelAnimationFrame(this.frame);this.frame=undefined;this.canvas.remove();this.button.classList.remove('t3-voice-orb');}
 private next(){this.frame=this.window?.requestAnimationFrame(time=>{this.draw(time);this.next();});}
 private draw(time:number){
  const width=this.canvas.clientWidth,context=this.canvas.getContext('2d');if(!width||!context)return;
  const seconds=Math.min(.05,(time-(this.last??time))/1000);this.last=time;
  this.swell+=((this.busy?0:this.level())-this.swell)*Math.min(1,seconds*9);this.squeeze+=(Number(this.busy)-this.squeeze)*Math.min(1,seconds*7);
  if(!this.window!.matchMedia('(prefers-reduced-motion: reduce)').matches)this.turn+=seconds*(.55+.9*this.swell+3.2*this.squeeze);
  const ratio=this.window!.devicePixelRatio||1,pixels=Math.round(width*ratio);if(this.canvas.width!==pixels)this.canvas.width=this.canvas.height=pixels;
  context.setTransform(ratio,0,0,ratio,0,0);context.clearRect(0,0,width,width);context.fillStyle=this.window!.getComputedStyle(this.button).color;
  const radius=width*(.39+.07*this.swell-.12*this.squeeze),cos=Math.cos(this.turn),sin=Math.sin(this.turn);
  for(const point of POINTS){
   const x=point.x*cos+point.z*sin,z=point.z*cos-point.x*sin,y=point.y*TILT.cos-z*TILT.sin,near=(point.y*TILT.sin+z*TILT.cos+1)/2;
   context.globalAlpha=.3+.7*near;context.beginPath();context.arc(width/2+x*radius,width/2+y*radius,width*.0375*point.size*(.4+.85*near),0,2*Math.PI);context.fill();
  }
 }
}
