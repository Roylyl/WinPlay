(function(scope){
 const stepSize=100;

 function createKnobWheel(){
  let remainder=0,lastAxis,lastTime=-Infinity;
  return {
   reset(){remainder=0;lastAxis=undefined;lastTime=-Infinity},
   read(event,{reverseVertical=false,reverseHorizontal=false}={}){
    // By default right/down are clockwise. Diagonal motion uses the dominant axis.
    const horizontal=Math.abs(event.deltaX)>Math.abs(event.deltaY);
    const unit=event.deltaMode===1?stepSize/3:event.deltaMode===2?stepSize:1;
    const reversed=horizontal?reverseHorizontal:reverseVertical;
    const delta=(horizontal?event.deltaX:event.deltaY)*unit*(reversed?-1:1);
    if(!Number.isFinite(delta)||!delta||event.ctrlKey)return null;
    if(horizontal!==lastAxis||event.timeStamp-lastTime>220||Math.sign(remainder)!==Math.sign(delta))remainder=0;
    lastAxis=horizontal;
    lastTime=event.timeStamp;
    remainder+=delta;
    const steps=Math.trunc(remainder/stepSize)||0;
    remainder-=steps*stepSize;
    return Number.isSafeInteger(steps)?steps:null;
   }
  };
 }

 function sendKnobRotation(steps,input){
  while(steps!==0){
   const step=Math.max(-12,Math.min(12,steps));
   input({command:'knob',action:'rotate',steps:step});
   steps-=step;
  }
 }

 const exports={createKnobWheel,sendKnobRotation};
 if(typeof module!=='undefined')module.exports=exports;else scope.winplayKnobWheel=exports;
})(globalThis);
