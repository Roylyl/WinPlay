(function(scope){
 const stepSize=100;

 function createKnobWheel(){
  let remainder=0,lastAxis,lastMode,lastTime=-Infinity;
  return {
   reset(){remainder=0;lastAxis=undefined;lastMode=undefined;lastTime=-Infinity},
   read(event,{reverseVertical=false,reverseHorizontal=false}={}){
    // By default right/down are clockwise. Diagonal motion uses the dominant axis.
    const horizontal=Math.abs(event.deltaX)>Math.abs(event.deltaY);
    const unit=event.deltaMode===1?stepSize/3:event.deltaMode===2?stepSize:1;
    const reversed=horizontal?reverseHorizontal:reverseVertical;
    const delta=(horizontal?event.deltaX:event.deltaY)*unit*(reversed?-1:1);
    if(!Number.isFinite(event.deltaX)||!Number.isFinite(event.deltaY)||!Number.isFinite(delta)||event.ctrlKey){this.reset();return null}
    if(!delta)return null;
    if(horizontal!==lastAxis||event.deltaMode!==lastMode||event.timeStamp-lastTime>220||event.timeStamp<lastTime||Math.sign(remainder)!==Math.sign(delta))remainder=0;
    lastAxis=horizontal;
    lastMode=event.deltaMode;
    lastTime=event.timeStamp;
    remainder+=delta;
    const steps=Math.trunc(remainder/stepSize)||0;
    remainder-=steps*stepSize;
    return Number.isSafeInteger(steps)?steps:null;
   }
  };
 }

 function sendKnobRotation(steps,input){
  // Bound synchronous IPC work. Normal gestures retain every step; oversized or
  // invalid batches are rejected, never replayed into a later control epoch.
  if(!Number.isSafeInteger(steps)||!steps||Math.abs(steps)>12*32)return false;
  while(steps!==0){
   const step=Math.max(-12,Math.min(12,steps));
   if(input({command:'knob',action:'rotate',steps:step})===null)return false;
   steps-=step;
  }
  return true;
 }

 const exports={createKnobWheel,sendKnobRotation};
 if(typeof module!=='undefined')module.exports=exports;else scope.winplayKnobWheel=exports;
})(globalThis);
