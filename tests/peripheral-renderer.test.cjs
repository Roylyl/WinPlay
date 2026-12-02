'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const root=require('node:path').join(__dirname,'../src/ui');
const removedStatusIds=['peripheral-feedback','peripheral-siri','peripheral-rotation','peripheral-speech','peripheral-mic'];
function fixture(settings={}){
 const nodes=new Map(),listeners=[],sent=[],timers=new Map();let focused=true,timer=0,now=0;
 class ClockDate extends Date{static now(){return now}}
 const markup=fs.readFileSync(root+'/index.html','utf8');
 class Node{
  constructor(id){const tag=id&&markup.match(new RegExp('<[^>]*\\bid="'+id+'"[^>]*>'))?.[0]||'';this.handlers={};this.dataset={};this.style={};this.attrs={};this.captured=new Set();this.disabled=/\sdisabled(?:\s|>|=)/.test(tag);this.hidden=/\shidden(?:\s|>|=)/.test(tag);this.textContent=''}
  addEventListener(name,fn){(this.handlers[name]??=[]).push(fn)}
  emit(name,event={}){event={preventDefault(){},button:0,buttons:1,pointerId:1,pointerType:'mouse',...event};for(const fn of this.handlers[name]||[])fn(event);this['on'+name]?.(event)}
  setAttribute(key,value){this.attrs[key]=String(value)}removeAttribute(key){delete this.attrs[key]}toggleAttribute(key,on){if(on)this.attrs[key]='';else delete this.attrs[key]}
  setPointerCapture(id){this.captured.add(id)}hasPointerCapture(id){return this.captured.has(id)}releasePointerCapture(id){this.captured.delete(id);this.emit('lostpointercapture',{pointerId:id})}
  focus(){}getBoundingClientRect(){return {left:0,top:0,width:104,height:104}}
 }
 const node=id=>{assert.ok(!removedStatusIds.includes(id),'Removed status node accessed: '+id);if(!nodes.has(id))nodes.set(id,new Node(id));return nodes.get(id)},window=new Node(),document=new Node();document.hasFocus=()=>focused;document.hidden=false;
 const context=vm.createContext({window,document,console,config:{wheelAsKnob:true,simulationBackEnabled:true,...settings},running:true,resetPeripheralInput:undefined,$:node,text(id,value){node(id).dataset.i18n=value;node(id).textContent=value},save:async()=>{},setTimeout(fn,delay){timers.set(++timer,{fn,delay});return timer},clearTimeout(id){timers.delete(id)},winplay:{input:m=>sent.push(m),on:fn=>listeners.push(fn)},Date:ClockDate,performance:{now:()=>0}});
 for(const file of ['knob-wheel.js','peripheral-client.js'])if(fs.existsSync(root+'/'+file))vm.runInContext(fs.readFileSync(root+'/'+file,'utf8'),context);
 const source=fs.readFileSync(root+'/app.js','utf8'),start=source.indexOf('function bindPeripherals('),end=source.indexOf('const donationMethods=',start);
 vm.runInContext(source.slice(start,end)+'\nbindPeripherals();',context);
 return {node,sent,window,document,context,timers,advanceClock(ms){now+=ms},flush(delay){for(const [id,value] of [...timers])if(value.delay===delay){timers.delete(id);value.fn()}},receive:m=>listeners.forEach(fn=>fn(m)),focus(value){focused=value;window.emit(value?'focus':'blur')},ready(epoch='one',sequence=1,extra={}){this.receive({type:'peripheral-state',ready:true,epoch,sequence,...extra})}};
}
test('Siri is gated by event readiness and stays disabled until its current send completes',()=>{
 const h=fixture();assert.equal(h.node('voice-button').disabled,true);h.node('voice-button').emit('click');assert.equal(h.sent.length,0);
 h.ready();assert.equal(h.node('voice-button').disabled,false);h.node('voice-button').emit('click');assert.equal(h.sent.length,1);assert.equal(h.sent[0].controlEpoch,'one');assert.ok(h.sent[0].requestId>0);assert.equal(h.node('voice-button').disabled,true);
 h.advanceClock(300);h.flush(260);assert.equal(h.node('voice-button').disabled,true);h.node('voice-button').emit('click');assert.equal(h.sent.length,1);
 h.receive({type:'peripheral-result',epoch:'one',requestId:h.sent[0].requestId,status:'written'});assert.equal(h.node('voice-button').disabled,false);assert.equal(h.sent.length,1);
});

test('coalesced clockwise and counterclockwise samples preserve their ordered full steps',()=>{
 const h=fixture();h.ready();const point=degrees=>({clientX:52+40*Math.cos(degrees*Math.PI/180),clientY:52+40*Math.sin(degrees*Math.PI/180)});
 h.node('knob').emit('pointerdown',point(0));h.node('knob').emit('pointermove',{...point(0),getCoalescedEvents:()=>[point(20),point(0)]});assert.deepEqual(h.sent.filter(m=>m.action==='rotate').map(m=>m.steps),[1,-1]);
});
test('a stale release cannot become a new generation press, focus and capture cleanup are real',()=>{
 const h=fixture();h.ready();h.node('knob-press').emit('pointerdown');const down=h.sent[0];assert.ok(down.pressId);h.receive({type:'peripheral-state',ready:false,epoch:'two',sequence:2});h.ready('two',3);h.node('knob-press').emit('pointerup');assert.equal(h.sent.length,1);assert.equal(h.node('knob-press').captured.size,0);
 h.focus(false);h.node('knob-right').emit('click');h.node('voice-button').emit('click');assert.equal(h.sent.length,1);
});
test('an older snapshot or result cannot unlock controls in a new unavailable channel',()=>{
 const h=fixture();h.ready('one',10);h.node('voice-button').emit('click');const request=h.sent[0];h.node('voice-button').emit('click');assert.equal(h.sent.length,1);
 h.receive({type:'peripheral-state',ready:false,epoch:'two',sequence:11});h.receive({type:'peripheral-state',ready:true,epoch:'one',sequence:9});assert.equal(h.node('voice-button').disabled,true);
 h.advanceClock(300);h.receive({type:'peripheral-result',epoch:'one',requestId:request.requestId,status:'written'});h.flush(100);assert.equal(h.node('voice-button').disabled,true);assert.equal(h.sent.length,1);
 h.ready('two',12,{speechActive:true,micState:'sending'});assert.equal(h.node('voice-button').disabled,false);assert.equal(h.sent.length,1);
});

test('the sidebar footer contains only its connection indicator and state, with no peripheral text or version',()=>{
 const markup=fs.readFileSync(root+'/index.html','utf8'),footer=markup.slice(markup.indexOf('class="side-footer"'),markup.indexOf('</aside>'));
 for(const id of removedStatusIds)assert.ok(!markup.includes('id="'+id+'"'),'Removed text region still exists: '+id);
 assert.match(footer,/id="side-dot"/);assert.match(footer,/id="side-status"/);assert.doesNotMatch(footer,/id="version"|data-i18n="版本"|peripheral-/);assert.match(markup,/id="about-version"/);
 const h=fixture();
 for(const [index,micState] of ['binding','waiting','closed','error','capturing','sending'].entries()){
  h.ready('one',index+1,{speechActive:index===4,micState});assert.equal(h.node('voice-button').disabled,false);assert.equal(h.sent.length,0);
 }
 h.receive({type:'peripheral-state',ready:false,epoch:'two',sequence:7});assert.equal(h.node('voice-button').disabled,true);
});

test('pending owner does not lose its press on unrelated state and canceled owner cannot release a replacement',()=>{
 const h=fixture();h.ready();h.node('knob-press').emit('pointerdown');const down=h.sent[0];
 h.ready('one',2,{speechActive:true});assert.equal(h.node('knob-press').attrs['aria-pressed'],'true');
 h.ready('one',3,{selectOwner:{source:'main',pressId:down.pressId}});h.ready('one',4,{selectOwner:{source:'video',pressId:2}});assert.equal(h.node('knob-press').attrs['aria-pressed'],'false');assert.equal(h.sent.length,1);
 h.node('knob-press').emit('pointerup');assert.equal(h.sent.length,1);
 h.node('knob-press').emit('pointerdown',{pointerId:2});const next=h.sent[1];h.receive({type:'peripheral-result',epoch:'one',requestId:down.requestId,status:'rejected'});assert.equal(h.node('knob-press').attrs['aria-pressed'],'true');h.node('knob-press').emit('pointermove',{pointerId:2,buttons:4});assert.equal(h.sent[2].pressId,next.pressId);assert.equal(h.sent[2].down,false);
});
test('keyboard press is one pair, accessible click remains available, and pointerup contributes its last angle',()=>{
 const h=fixture();h.ready();const press=h.node('knob-press');press.emit('keydown',{key:'Enter'});press.emit('keydown',{key:'Enter',repeat:true});press.emit('keyup',{key:'Enter'});press.emit('click',{detail:0});assert.deepEqual(h.sent.map(m=>m.down),[true,false]);h.flush(0);press.emit('click',{detail:0});assert.deepEqual(h.sent.map(m=>m.down),[true,false,true,false]);
 const knob=h.node('knob');knob.emit('pointerdown',{clientX:92,clientY:52});knob.emit('pointerup',{clientX:52,clientY:92,buttons:0});assert.deepEqual(h.sent.filter(m=>m.action==='rotate').map(m=>m.steps),[6]);
});
test('a missing send result releases Siri pending state and its late reply cannot complete a later request',()=>{
 const h=fixture();h.ready();h.node('voice-button').emit('click');const first=h.sent[0];h.advanceClock(1800);h.flush(1800);assert.equal(h.node('voice-button').disabled,false);
 h.node('voice-button').emit('click');const next=h.sent[1];assert.ok(next.requestId>first.requestId);assert.equal(h.node('voice-button').disabled,true);
 h.advanceClock(300);h.receive({type:'peripheral-result',epoch:'one',requestId:first.requestId,status:'written'});assert.equal(h.node('voice-button').disabled,true);
 h.receive({type:'peripheral-result',epoch:'one',requestId:next.requestId,status:'written'});assert.equal(h.node('voice-button').disabled,false);assert.equal(h.sent.length,2);
});

test('Back sits immediately after knob press',()=>{
 const markup=fs.readFileSync(root+'/index.html','utf8'),actions=markup.match(/<div class="actions">(?:(?!<\/div>)[\s\S])*id="knob-press"(?:(?!<\/div>)[\s\S])*<\/div>/)?.[0];
 assert.ok(actions);assert.match(actions,/id="knob-press"[^>]*>[\s\S]*?<\/button>\s*<button\b[^>]*id="knob-back"[^>]*>回退<\/button>/);
});

test('Back requires a ready focused channel and is independent of the right-click setting',()=>{
 for(const simulationBackEnabled of [false,true]){
  const h=fixture({simulationBackEnabled});assert.equal(h.node('knob-back').disabled,true);h.node('knob-back').emit('click');assert.equal(h.sent.length,0);
  h.ready();assert.equal(h.node('knob-back').disabled,false);h.node('knob-back').emit('click');assert.equal(h.sent.length,1);assert.equal(h.sent[0].command,'knob');assert.equal(h.sent[0].action,'back');assert.equal(h.sent[0].controlEpoch,'one');assert.ok(h.sent[0].requestId>0);
  h.focus(false);assert.equal(h.node('knob-back').disabled,true);h.node('knob-back').emit('click');assert.equal(h.sent.length,1);
 }
});
test('main-window rotation keeps local glow and sends one action without echoing the written result',()=>{
 const h=fixture();h.ready();h.node('knob-right').emit('click');const request=h.sent[0];assert.equal(request.action,'rotate');assert.equal(request.steps,1);assert.equal(h.node('knob').attrs['data-turning'],'');const angle=h.node('knob-face').style.transform;
 h.receive({type:'peripheral-result',epoch:'one',requestId:request.requestId+1,status:'written'});h.receive({type:'peripheral-result',epoch:'one',requestId:request.requestId,status:'written'});assert.equal(h.sent.length,1);assert.equal(h.node('knob-face').style.transform,angle);
 h.flush(220);assert.equal(h.node('knob').attrs['data-turning'],undefined);
});

test('video rotation glow requires the current ready epoch and nonzero verified motion',()=>{
 const h=fixture();h.receive({type:'knob-wheel-motion',epoch:'one',steps:1});assert.equal(h.node('knob').attrs['data-turning'],undefined);
 h.ready();for(const motion of [{epoch:'old',steps:1},{epoch:'one',steps:0}])h.receive({type:'knob-wheel-motion',...motion});assert.equal(h.node('knob').attrs['data-turning'],undefined);assert.equal(h.node('knob-face').style.transform,undefined);
 h.receive({type:'knob-wheel-motion',epoch:'one',steps:-1});assert.equal(h.node('knob').attrs['data-turning'],'');assert.equal(h.node('knob-face').style.transform,'rotate(-15deg)');assert.equal(h.sent.length,0);h.flush(220);assert.equal(h.node('knob').attrs['data-turning'],undefined);
});

test('epoch changes clear rotation gestures and old results or motion cannot restart them',()=>{
 const h=fixture();h.ready();h.node('knob').emit('pointerdown',{clientX:92,clientY:52});h.node('knob').emit('pointermove',{clientX:52,clientY:92});const request=h.sent[0],angle=h.node('knob-face').style.transform;
 assert.equal(h.node('knob').captured.size,1);assert.equal(h.node('knob').attrs['data-turning'],'');
 h.receive({type:'peripheral-state',ready:false,epoch:'two',sequence:2});h.ready('two',3);assert.equal(h.node('knob').captured.size,0);assert.equal(h.node('knob').attrs['data-turning'],undefined);
 h.receive({type:'peripheral-result',epoch:'one',requestId:request.requestId,status:'written'});h.receive({type:'knob-wheel-motion',epoch:'one',steps:1});h.node('knob').emit('pointermove',{clientX:12,clientY:52});assert.equal(h.node('knob').attrs['data-turning'],undefined);assert.equal(h.node('knob-face').style.transform,angle);assert.equal(h.sent.length,1);
 h.receive({type:'knob-wheel-motion',epoch:'two',steps:1});assert.equal(h.node('knob').attrs['data-turning'],'');assert.equal(h.sent.length,1);
});

test('rejected busy and unknown results quietly clear pending state without reviving removed UI',()=>{
 for(const [status,reason] of [['rejected','focus'],['rejected','not-ready'],['busy','busy'],['unknown','timed-out']]){
  const h=fixture();h.ready();h.node('voice-button').emit('click');const request=h.sent[0];assert.equal(h.node('voice-button').disabled,true);h.advanceClock(300);
  h.receive({type:'peripheral-result',epoch:'one',requestId:request.requestId,status,reason});assert.equal(h.node('voice-button').disabled,false);assert.equal(h.sent.length,1);
  h.node('knob-back').emit('click');const back=h.sent[1];h.receive({type:'peripheral-result',epoch:'one',requestId:back.requestId,status:'written'});h.flush(100);assert.equal(h.sent.length,2);
 }
});
test('a retired Siri result cannot clear a pending Siri request in the current epoch',()=>{
 const h=fixture();h.ready();h.node('voice-button').emit('click');const old=h.sent[0];h.receive({type:'peripheral-state',ready:false,epoch:'two',sequence:2});h.advanceClock(300);h.ready('two',3);h.node('voice-button').emit('click');const current=h.sent[1];assert.equal(current.controlEpoch,'two');assert.ok(current.requestId>old.requestId);
 h.advanceClock(300);h.receive({type:'peripheral-result',epoch:'one',requestId:old.requestId,status:'written'});assert.equal(h.node('voice-button').disabled,true);assert.equal(h.sent.length,2);
 h.receive({type:'peripheral-result',epoch:'two',requestId:current.requestId,status:'written'});assert.equal(h.node('voice-button').disabled,false);
});

module.exports={fixture};
