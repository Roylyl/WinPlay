const fitGap=()=>viewport?.strictPixels===false?4/(window.devicePixelRatio||1):0;
function updateFit(){
 const box=canvas.getBoundingClientRect();
 canvas.style.objectFit=winplayGeometry.coversRoundingGap(box.width,box.height,canvas.width,canvas.height,fitGap())?'cover':'contain';
}
let viewport;function pixelViewport(){if(!viewport)return;if(viewport.strictPixels===false){document.body.style.width='100%';document.body.style.height='100%';canvas.style.width='100%';canvas.style.height='100%';updateFit();return}const scale=window.devicePixelRatio||1;document.body.style.width=viewport.width/scale+'px';document.body.style.height=viewport.height/scale+'px';canvas.style.width=viewport.width/scale+'px';canvas.style.height=viewport.height/scale+'px';updateFit()}
const canvas=document.getElementById('screen'),ctx=canvas.getContext('2d',{alpha:false});let count=0,lastStats=performance.now(),visible=false,decodedWidth=0,decodedHeight=0;
const painter=new WinPlayLatestVideoPainter({schedule:callback=>requestAnimationFrame(callback),cancel:id=>cancelAnimationFrame(id),fail:reason=>winplay.input({command:'decode-error',reason}),draw(frame){if(canvas.width!==frame.displayWidth||canvas.height!==frame.displayHeight){canvas.width=frame.displayWidth;canvas.height=frame.displayHeight;updateFit();winplay.input({command:'video-size',width:frame.displayWidth,height:frame.displayHeight})}ctx.drawImage(frame,0,0,canvas.width,canvas.height);if(!visible){visible=true;winplay.input({command:'video-visible',width:frame.displayWidth,height:frame.displayHeight})}}});
const receiver=new WinPlayVideoReceiver({Decoder:VideoDecoder,Chunk:EncodedVideoChunk,ack:(frame,state)=>winplay.input({command:'video-ack',frameId:frame.frameId,generation:frame.generation,...state}),reset:()=>painter.clear(),requestKey:()=>winplay.input({command:'request-keyframe'}),fail:reason=>winplay.input({command:'decode-error',reason}),recover:reason=>winplay.input({command:'video-recovery',reason}),output(frame){decodedWidth=frame.displayWidth;decodedHeight=frame.displayHeight;count++;painter.submit(frame)}});
window.addEventListener('unload',()=>{painter.close();receiver.close()});
window.addEventListener('resize',pixelViewport);
winplay.on(m=>{
 if(m.type==='video-viewport'){viewport=m;pixelViewport()}
 if(m.type==='video-config')receiver.configure(m);
 if(m.type==='video-frame')receiver.decode(m);
 if(m.type==='simulation-mouse-settings'){
  if(['enabled','reverseVertical','reverseHorizontal'].some(key=>m[key]!==mouseSettings[key])){
   endWheel();knobWheel.reset();
  }
  mouseSettings=m;
 }
});
const knobWheel=winplayKnobWheel.createKnobWheel();
let mouseSettings={enabled:true,reverseVertical:false,reverseHorizontal:false,backEnabled:true};
let dragPointer,middlePointer,last={x:.5,y:.5},wheelActive=false,wheelTimer,wheelFrame,wheelX=0,wheelY=0;
const touch=(p,down)=>winplay.input({command:'touch',x:p.x,y:p.y,down});
function point(e,clamp=false){return winplayGeometry.coordinates(e.clientX,e.clientY,canvas.getBoundingClientRect(),decodedWidth,decodedHeight,clamp,fitGap())}
function releaseMiddle(pointerId=middlePointer){
 if(middlePointer===undefined||middlePointer!==pointerId)return;
 middlePointer=undefined;
 if(canvas.hasPointerCapture(pointerId))canvas.releasePointerCapture(pointerId);
 winplay.input({command:'knob',action:'press',down:false});
}
canvas.addEventListener('pointerdown',event=>{
 if(dragPointer!==undefined||!decodedWidth||!decodedHeight)return;
 const middle=event.button===1&&event.pointerType==='mouse';
 if(middle?(!document.hasFocus()||middlePointer!==undefined):event.button!==0)return;
 const p=point(event);
 if(!p)return;
 if(middle){
  event.preventDefault();
  endWheel();knobWheel.reset();
  canvas.setPointerCapture(event.pointerId);
  middlePointer=event.pointerId;
  winplay.input({command:'knob',action:'press',down:true});
  return;
 }
 releaseMiddle();endWheel();knobWheel.reset();
 dragPointer=event.pointerId;last=p;canvas.setPointerCapture(event.pointerId);touch(p,true);
});
canvas.addEventListener('pointermove',event=>{
 if(!(event.buttons&4))releaseMiddle(event.pointerId);
 if(dragPointer!==event.pointerId)return;
 const p=point(event,true);
 if(p){last=p;touch(p,true)}
});
function release(pointerId=dragPointer){if(dragPointer!==undefined&&dragPointer===pointerId){dragPointer=undefined;touch(last,false)}}
canvas.addEventListener('pointerup',event=>{if(event.button===0)release(event.pointerId);if(event.button===1)releaseMiddle(event.pointerId)});
for(const name of ['pointercancel','lostpointercapture'])canvas.addEventListener(name,event=>{release(event.pointerId);releaseMiddle(event.pointerId)});
canvas.addEventListener('auxclick',event=>{if(event.button===1&&document.hasFocus())event.preventDefault()});
window.addEventListener('blur',()=>{release();releaseMiddle();endWheel();knobWheel.reset()});
window.addEventListener('pagehide',()=>releaseMiddle());
window.addEventListener('contextmenu',event=>{
 if(event.button!==2||!mouseSettings.backEnabled||!document.hasFocus())return;
 event.preventDefault();
 release();releaseMiddle();endWheel();knobWheel.reset();
 winplay.input({command:'knob',action:'back'});
});
function endWheel(){clearTimeout(wheelTimer);cancelAnimationFrame(wheelFrame);wheelFrame=0;wheelX=wheelY=0;if(wheelActive){wheelActive=false;touch(last,false)}}
canvas.addEventListener('wheel',event=>{
 event.preventDefault();
 if(dragPointer!==undefined||!decodedWidth||!decodedHeight)return;
 const p=point(event);
 if(!p)return;
 if(mouseSettings.enabled){
  if(!document.hasFocus())return;
  const steps=knobWheel.read(event,mouseSettings);
  if(steps===null)return;
  if(steps){releaseMiddle();winplayKnobWheel.sendKnobRotation(steps,winplay.input)}
  else winplay.input({command:'knob',action:'rotate',steps:0});
  return;
 }
 if(!wheelActive){last=p;wheelActive=true;touch(last,true)}
 const box=canvas.getBoundingClientRect(),area=winplayGeometry.contentRect(box.width,box.height,decodedWidth,decodedHeight,fitGap());
 const delta=winplayGeometry.wheelDelta(event.deltaX,event.deltaY,event.deltaMode,area.width,area.height,window.devicePixelRatio||1);
 wheelX+=delta.x;wheelY-=delta.y;
 if(!wheelFrame)wheelFrame=requestAnimationFrame(()=>{
  wheelFrame=0;
  last={x:Math.max(.02,Math.min(.98,last.x-Math.max(-.04,Math.min(.04,wheelX)))),y:Math.max(.02,Math.min(.98,last.y-Math.max(-.04,Math.min(.04,wheelY))))};
  wheelX=wheelY=0;
  touch(last,true);
 });
 clearTimeout(wheelTimer);
 wheelTimer=setTimeout(endWheel,180);
},{passive:false});
window.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();winplay.input({command:'video-minimize'})}});setInterval(()=>{const now=performance.now();if(now-lastStats>=1000){winplay.input({command:'decoded',fps:count*1000/(now-lastStats),width:decodedWidth,height:decodedHeight});count=0;lastStats=now}},1000);

