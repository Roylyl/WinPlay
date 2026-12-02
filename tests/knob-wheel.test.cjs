'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {createKnobWheel,sendKnobRotation}=require('../src/ui/knob-wheel.js');

function scroll(wheel,x,y,time=0,options={}){
 return wheel.read({deltaX:x,deltaY:y,deltaMode:0,timeStamp:time,...options});
}

test('down and right turn clockwise, up and left turn counterclockwise',()=>{
 const wheel=createKnobWheel();
 assert.equal(scroll(wheel,0,-100),-1);
 assert.equal(scroll(wheel,100,0),1);
 assert.equal(scroll(wheel,0,100),1);
 assert.equal(scroll(wheel,-100,0),-1);
 assert.equal(scroll(wheel,100,80),1);
 assert.equal(scroll(wheel,100,100),1);
});

test('vertical and horizontal inversion independently reverse the dominant axis',()=>{
 const wheel=createKnobWheel();
 for(const reverseVertical of [false,true]){
  for(const reverseHorizontal of [false,true]){
   const mode={reverseVertical,reverseHorizontal};
   const read=(deltaX,deltaY)=>wheel.read({deltaX,deltaY,deltaMode:0,timeStamp:0},mode);
   assert.equal(read(10,-100),reverseVertical?1:-1);
   assert.equal(read(10,100),reverseVertical?-1:1);
   assert.equal(read(100,10),reverseHorizontal?-1:1);
   assert.equal(read(-100,10),reverseHorizontal?1:-1);
  }
 }
});

test('high-resolution input accumulates on one axis within an uninterrupted gesture',()=>{
 const wheel=createKnobWheel();
 assert.equal(scroll(wheel,55,0),0);
 assert.equal(scroll(wheel,0,-55,10),0);
 assert.equal(scroll(wheel,0,-45,20),-1);
 assert.equal(scroll(wheel,0,-55,25),0);
 assert.equal(scroll(wheel,0,55,30),0);
 assert.equal(scroll(wheel,0,45,260),0);
 assert.equal(scroll(wheel,0,55,280),1);
 assert.equal(scroll(wheel,0,80,290),0);
 wheel.reset();
 assert.equal(scroll(wheel,0,20,300),0);
});

test('line and page units are supported while zero motion and pinch are ignored',()=>{
 const wheel=createKnobWheel();
 assert.equal(scroll(wheel,3,0,0,{deltaMode:1}),1);
 assert.equal(scroll(wheel,0,1,0,{deltaMode:2}),1);
 assert.equal(scroll(wheel,0,0),null);
 assert.equal(scroll(wheel,0,Infinity),null);
 assert.equal(scroll(wheel,100,0,0,{ctrlKey:true}),null);
});

test('long wheel turns retain all steps within the existing HID message limit',()=>{
 const commands=[];
 sendKnobRotation(-29,message=>commands.push(message));
 assert.deepEqual(commands.map(({steps})=>steps),[-12,-12,-5]);
 assert.ok(commands.every(({command,action})=>command==='knob'&&action==='rotate'));
});

test('invalid and oversized rotation batches never enter an unbounded IPC loop',()=>{
 for(const steps of [NaN,Infinity,-Infinity,1.5,0,Number.MAX_SAFE_INTEGER,385]){
  let calls=0;assert.equal(sendKnobRotation(steps,()=>{if(++calls>32)throw Error('unbounded batch')}),false);assert.equal(calls,0);
 }
 let calls=0;assert.equal(sendKnobRotation(384,()=>{calls++}),true);assert.equal(calls,32);
 calls=0;assert.equal(sendKnobRotation(29,()=>{calls++;return null}),false);assert.equal(calls,1);
});
test('pinch, invalid deltas, and unit changes do not reuse earlier partial motion',()=>{
 const wheel=createKnobWheel();assert.equal(scroll(wheel,0,50),0);assert.equal(scroll(wheel,0,20,10,{ctrlKey:true}),null);assert.equal(scroll(wheel,0,50,20),0);
 assert.equal(scroll(wheel,0,1,30,{deltaMode:1}),0);assert.equal(scroll(wheel,NaN,50,40),null);assert.equal(scroll(wheel,0,50,50),0);
});
