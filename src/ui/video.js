const fitGap=()=>viewport?.strictPixels===false?4/(window.devicePixelRatio||1):0;
function updateFit(){const box=canvas.getBoundingClientRect();canvas.style.objectFit=winplayGeometry.coversRoundingGap(box.width,box.height,canvas.width,canvas.height,fitGap())?'cover':'contain'}
let viewport;function pixelViewport(){if(!viewport)return;if(viewport.strictPixels===false){document.body.style.width='100%';document.body.style.height='100%';canvas.style.width='100%';canvas.style.height='100%';updateFit();return}const scale=window.devicePixelRatio||1;document.body.style.width=viewport.width/scale+'px';document.body.style.height=viewport.height/scale+'px';canvas.style.width=viewport.width/scale+'px';canvas.style.height=viewport.height/scale+'px';updateFit()}
const canvas=document.getElementById('screen'),ctx=canvas.getContext('2d',{alpha:false});
let count=0,lastStats=performance.now(),visible=false,decodedWidth=0,decodedHeight=0,inputFrameReady=false,videoGeneration;
const knobWheel=winplayKnobWheel.createKnobWheel();
let mouseSettings={enabled:true,reverseVertical:false,reverseHorizontal:false,backEnabled:true};
let dragPointer,middlePress,last={x:.5,y:.5},wheelActive=false,wheelTimer,wheelFrame,wheelX=0,wheelY=0;
const client=new WinPlayPeripheralClient({send:winplay.input,focused:()=>document.hasFocus()&&!document.hidden,
 invalidate(){releaseMiddle(undefined,false);knobWheel.reset()},
 change(state){if(!middlePress)return;const owner=state.selectOwner;if(owner?.source==='video'&&owner.pressId===middlePress.pressId)middlePress.observed=true;else if(middlePress.observed)releaseMiddle(undefined,false)},
 result(result,request){if(request.action==='press'&&request.down&&result.status!=='written'&&middlePress?.pressId===request.pressId)releaseMiddle(undefined,false)}
});
function canTouch(){return inputFrameReady}
function canPeripheral(){return inputFrameReady&&client.available()}
const touch=(p,down)=>winplay.input({command:'touch',x:p.x,y:p.y,down});
function point(e,clamp=false){return winplayGeometry.coordinates(e.clientX,e.clientY,canvas.getBoundingClientRect(),decodedWidth,decodedHeight,clamp,fitGap())}
function releaseMiddle(pointerId=middlePress?.id,send=true){
 if(!middlePress||middlePress.id!==pointerId)return;const old=middlePress;middlePress=undefined;
 if(canvas.hasPointerCapture(old.id))canvas.releasePointerCapture(old.id);
 if(send)client.send({command:'knob',action:'press',down:false,pressId:old.pressId},{release:true,epoch:old.epoch});
}
function release(pointerId=dragPointer){if(dragPointer===undefined||dragPointer!==pointerId)return;dragPointer=undefined;if(canvas.hasPointerCapture(pointerId))canvas.releasePointerCapture(pointerId);touch(last,false)}
function endWheel(){clearTimeout(wheelTimer);cancelAnimationFrame(wheelFrame);wheelFrame=0;wheelX=wheelY=0;if(wheelActive){wheelActive=false;touch(last,false)}}
function clearGestures(send=true){release();releaseMiddle(undefined,send);endWheel();knobWheel.reset()}
function resetVideoInput(){clearGestures();inputFrameReady=false;decodedWidth=decodedHeight=0}
const painter=new WinPlayLatestVideoPainter({schedule:callback=>requestAnimationFrame(callback),cancel:id=>cancelAnimationFrame(id),fail:reason=>{resetVideoInput();winplay.input({command:'decode-error',reason})},draw(frame){
 if(canvas.width!==frame.displayWidth||canvas.height!==frame.displayHeight){canvas.width=frame.displayWidth;canvas.height=frame.displayHeight;updateFit();winplay.input({command:'video-size',width:frame.displayWidth,height:frame.displayHeight})}
 ctx.drawImage(frame,0,0,canvas.width,canvas.height);decodedWidth=frame.displayWidth;decodedHeight=frame.displayHeight;
 if(!inputFrameReady){inputFrameReady=true;winplay.input({command:'video-input-ready',generation:videoGeneration})}
 if(!visible){visible=true;winplay.input({command:'video-visible',width:frame.displayWidth,height:frame.displayHeight})}
}});
const receiver=new WinPlayVideoReceiver({Decoder:VideoDecoder,Chunk:EncodedVideoChunk,ack:(frame,state)=>winplay.input({command:'video-ack',frameId:frame.frameId,generation:frame.generation,...state}),reset:()=>{painter.clear();resetVideoInput()},requestKey:()=>winplay.input({command:'request-keyframe'}),fail:reason=>{resetVideoInput();winplay.input({command:'decode-error',reason})},recover:reason=>{resetVideoInput();winplay.input({command:'video-recovery',reason})},output(frame){count++;painter.submit(frame)}});
window.addEventListener('unload',()=>{clearGestures();painter.close();receiver.close()});window.addEventListener('resize',pixelViewport);
winplay.on(m=>{
 client.receive(m);
 if(m.type==='video-viewport'){viewport=m;pixelViewport()}
 if(m.type==='video-config'){videoGeneration=m.generation;resetVideoInput();painter.clear();receiver.configure(m,true)}
 if(m.type==='video-frame'){
  if(m.reset){videoGeneration=m.generation;resetVideoInput();painter.clear()}
  if(m.generation===videoGeneration)receiver.decode(m);else winplay.input({command:'video-ack',frameId:m.frameId,generation:m.generation,ready:false});
 }
 if(m.type==='simulation-mouse-settings'){
  if(['enabled','reverseVertical','reverseHorizontal'].some(key=>m[key]!==mouseSettings[key])){endWheel();knobWheel.reset()}
  mouseSettings=m;
 }
});
winplay.call('state').then(state=>client.update(state?.peripheral)).catch(()=>{});
canvas.addEventListener('pointerdown',event=>{
 if(dragPointer!==undefined||!canTouch())return;
 const middle=event.button===1&&event.pointerType==='mouse';if(middle?(!canPeripheral()||!!middlePress):event.button!==0)return;
 const p=point(event);if(!p)return;
 if(middle){
  event.preventDefault();endWheel();knobWheel.reset();canvas.setPointerCapture(event.pointerId);
  middlePress={id:event.pointerId,pressId:client.nextPress(),epoch:client.state.epoch,observed:false};
  if(!client.send({command:'knob',action:'press',down:true,pressId:middlePress.pressId}))releaseMiddle(undefined,false);
  return;
 }
 releaseMiddle();endWheel();knobWheel.reset();dragPointer=event.pointerId;last=p;canvas.setPointerCapture(event.pointerId);touch(p,true);
});
canvas.addEventListener('pointermove',event=>{
 if(event.pointerType==='mouse'&&!(event.buttons&4))releaseMiddle(event.pointerId);
 if(dragPointer!==event.pointerId)return;
 if(!canTouch()||(event.pointerType==='mouse'&&!(event.buttons&1))){release(event.pointerId);return}
 const p=point(event,true);if(p){last=p;touch(p,true)}
});
canvas.addEventListener('pointerup',event=>{if(event.button===0)release(event.pointerId);if(event.button===1)releaseMiddle(event.pointerId)});
for(const name of ['pointercancel','lostpointercapture'])canvas.addEventListener(name,event=>{release(event.pointerId);releaseMiddle(event.pointerId)});
window.addEventListener('mouseup',event=>{if(event.button===0)release();if(event.button===1)releaseMiddle()});
canvas.addEventListener('auxclick',event=>{if(event.button===1&&document.hasFocus())event.preventDefault()});
window.addEventListener('blur',()=>clearGestures());window.addEventListener('pagehide',()=>clearGestures());document.addEventListener('visibilitychange',()=>{if(document.hidden)clearGestures()});
window.addEventListener('contextmenu',event=>{
 if(event.button!==2||!mouseSettings.backEnabled||!canPeripheral())return;event.preventDefault();clearGestures();client.send({command:'knob',action:'back'});
});
canvas.addEventListener('wheel',event=>{
 event.preventDefault();if(dragPointer!==undefined||!canTouch())return;const p=point(event);if(!p)return;
 if(mouseSettings.enabled){if(!canPeripheral())return;const steps=knobWheel.read(event,mouseSettings);if(steps===null)return;if(steps){releaseMiddle();winplayKnobWheel.sendKnobRotation(steps,action=>client.send(action))}return}
 if(event.ctrlKey)return;
 if(!wheelActive){last=p;wheelActive=true;touch(last,true)}
 const box=canvas.getBoundingClientRect(),area=winplayGeometry.contentRect(box.width,box.height,decodedWidth,decodedHeight,fitGap());
 const delta=winplayGeometry.wheelDelta(event.deltaX,event.deltaY,event.deltaMode,area.width,area.height,window.devicePixelRatio||1);wheelX+=delta.x;wheelY-=delta.y;
 if(!wheelFrame)wheelFrame=requestAnimationFrame(()=>{wheelFrame=0;if(!canTouch()){endWheel();return}last={x:Math.max(.02,Math.min(.98,last.x-Math.max(-.04,Math.min(.04,wheelX)))),y:Math.max(.02,Math.min(.98,last.y-Math.max(-.04,Math.min(.04,wheelY))))};wheelX=wheelY=0;touch(last,true)});
 clearTimeout(wheelTimer);wheelTimer=setTimeout(endWheel,180);
},{passive:false});
window.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();winplay.input({command:'video-minimize'})}});setInterval(()=>{const now=performance.now();if(now-lastStats>=1000){winplay.input({command:'decoded',fps:count*1000/(now-lastStats),width:decodedWidth,height:decodedHeight});count=0;lastStats=now}},1000);
