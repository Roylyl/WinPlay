'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ui=path.join(__dirname,'../src/ui'),settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 let focused=true,receive,id=0;const sent=[],raf=new Map(),timers=new Map();
 class Node{
  constructor(){this.handlers={};this.style={};this.captures=new Set()}
  addEventListener(name,fn){(this.handlers[name]??=[]).push(fn)}emit(name,data={}){const event={preventDefault(){},pointerId:1,pointerType:'mouse',button:0,buttons:1,clientX:640,clientY:360,deltaX:0,deltaY:0,deltaMode:0,timeStamp:0,...data};for(const fn of this.handlers[name]||[])fn(event)}
  setPointerCapture(id){this.captures.add(id)}hasPointerCapture(id){return this.captures.has(id)}releasePointerCapture(id){this.captures.delete(id);this.emit('lostpointercapture',{pointerId:id})}
  getBoundingClientRect(){return {left:0,top:0,width:1280,height:720}}getContext(){return {drawImage(){}}}
 }
 const canvas=new Node(),window=new Node(),document=new Node();document.body=new Node();document.hasFocus=()=>focused;document.getElementById=()=>canvas;
 class Decoder{static async isConfigSupported(){return {supported:true}}constructor(api){this.api=api;this.state='unconfigured';this.decodeQueueSize=0}configure(){this.state='configured'}close(){this.state='closed'}decode(){this.api.output({displayWidth:1280,displayHeight:720,close(){},clone(){return {...this}}})}}
 const context=vm.createContext({window,document,console,performance:{now:()=>0},setInterval:()=>0,clearInterval(){},setTimeout(fn){timers.set(++id,fn);return id},clearTimeout(i){timers.delete(i)},requestAnimationFrame(fn){raf.set(++id,fn);return id},cancelAnimationFrame(i){raf.delete(i)},VideoDecoder:Decoder,EncodedVideoChunk:class{constructor(m){Object.assign(this,m)}},winplay:{input:m=>sent.push(m),on:fn=>receive=fn,call:async()=>({})}});
 for(const file of ['geometry.js','video-decoder.js','video-painter.js','knob-wheel.js','peripheral-client.js','video.js'])vm.runInContext(fs.readFileSync(path.join(ui,file),'utf8'),context);
 return {canvas,window,document,sent,context,receive:m=>receive(m),focus(value){focused=value;window.emit(value?'focus':'blur')},ready(epoch='a',sequence=1,extra={}){receive({type:'peripheral-state',ready:true,epoch,sequence,...extra})},async configure(generation=1){receive({type:'video-config',data:[1,100,0,31,255,225,0],generation});await settle()},frame(generation=1,reset=false){receive({type:'video-frame',data:[0,0,0,1,0x65],timestamp:1,frameId:1,generation,reset})},paint(){for(const [i,fn] of [...raf]){raf.delete(i);fn()}},inputs(){return sent.filter(m=>m.command==='knob'||m.command==='touch')}};
}
test('video input requires both event readiness and an actual current-generation painted frame; zero steps stay local',async()=>{
 const h=fixture();h.ready();h.canvas.emit('wheel',{deltaY:100});h.window.emit('contextmenu',{button:2});assert.equal(h.inputs().length,0);
 await h.configure();h.frame();assert.ok(h.sent.some(m=>m.command==='video-input-ready'&&m.generation===1));
 h.canvas.emit('wheel',{deltaY:50});assert.equal(h.inputs().length,0);h.canvas.emit('wheel',{deltaY:50,timeStamp:20});assert.equal(h.inputs()[0].steps,1);assert.equal(h.inputs()[0].controlEpoch,'a');assert.ok(h.inputs()[0].requestId);
 await h.configure(2);h.canvas.emit('wheel',{deltaY:100});assert.equal(h.inputs().length,1);h.frame(2);h.canvas.emit('wheel',{deltaY:100});assert.equal(h.inputs().length,1);h.paint();h.canvas.emit('wheel',{deltaY:100});assert.equal(h.inputs().length,2);assert.ok(h.sent.some(m=>m.command==='video-input-ready'&&m.generation===2));
});
test('video reset generation clears middle ownership, residual wheel and old touch without replay',async()=>{
 const h=fixture();h.ready();await h.configure();h.frame();h.canvas.emit('pointerdown',{button:1,buttons:4});const down=h.inputs()[0];h.canvas.emit('wheel',{deltaY:50});
 h.frame(3,true);await settle();h.paint();const up=h.inputs()[1];assert.equal(up.down,false);assert.equal(up.pressId,down.pressId);assert.ok(h.sent.some(m=>m.command==='video-input-ready'&&m.generation===3));h.canvas.emit('pointerup',{button:1,buttons:0});assert.equal(h.inputs().length,2);
 h.canvas.emit('wheel',{deltaY:50,timeStamp:10});assert.equal(h.inputs().length,2);
 h.receive({type:'peripheral-state',ready:false,epoch:'b',sequence:2});h.ready('b',3);h.canvas.emit('wheel',{deltaY:50,timeStamp:20});assert.equal(h.inputs().length,2);
});
test('focused middle and Back remain independent of wheel mapping; touch scrolling keeps its direction',async()=>{
 const h=fixture();h.ready();await h.configure();h.frame();h.receive({type:'simulation-mouse-settings',enabled:false,backEnabled:true});h.canvas.emit('pointerdown',{button:1,buttons:4});h.window.emit('mouseup',{button:1,buttons:0});assert.deepEqual(h.inputs().map(m=>m.down),[true,false]);
 h.window.emit('contextmenu',{button:2});assert.equal(h.inputs()[2].action,'back');h.canvas.emit('wheel',{deltaY:50});h.paint();const touch=h.inputs().filter(m=>m.command==='touch');assert.ok(touch[1].y>touch[0].y);
 h.receive({type:'simulation-mouse-settings',enabled:true,backEnabled:true});h.focus(false);const count=h.inputs().length;h.canvas.emit('wheel',{deltaY:100});h.canvas.emit('pointerdown',{button:1,buttons:4});h.window.emit('contextmenu',{button:2});assert.equal(h.inputs().length,count);
});
test('ordinary left touch and touch-wheel preserve their independent valid-image path',async()=>{
 const h=fixture();await h.configure();h.frame();h.canvas.emit('pointerdown');h.canvas.emit('pointerup',{buttons:0});assert.deepEqual(h.inputs().map(m=>m.command),['touch','touch']);
 h.receive({type:'simulation-mouse-settings',enabled:false,backEnabled:true});h.canvas.emit('wheel',{deltaY:100});h.paint();assert.ok(h.inputs().filter(m=>m.command==='touch').length>=4);assert.equal(h.inputs().filter(m=>m.command==='knob').length,0);
});
test('late results and owner removal affect only their exact press token',async()=>{
 const h=fixture();h.ready();await h.configure();h.frame();h.canvas.emit('pointerdown',{button:1,buttons:4});const first=h.inputs()[0];h.ready('a',2,{selectOwner:{source:'video',pressId:first.pressId}});h.ready('a',3,{selectOwner:{source:'main',pressId:55}});h.canvas.emit('pointerup',{button:1,buttons:0});assert.equal(h.inputs().length,1);
 h.canvas.emit('pointerdown',{button:1,buttons:4});const next=h.inputs()[1];h.receive({type:'peripheral-result',epoch:'a',requestId:first.requestId,status:'rejected'});h.window.emit('mouseup',{button:1});assert.equal(h.inputs()[2].pressId,next.pressId);
});
