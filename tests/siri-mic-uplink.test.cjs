'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {EventEmitter} = require('node:events');
const path = require('node:path');
const vm = require('node:vm');

function load(file, globals) {
  const module = {exports:{}};
  const context = vm.createContext({AbortController,Buffer,URL,Uint8Array,console:{},module,exports:module.exports,
    __dirname:path.dirname(path.resolve(file)),...globals});
  vm.runInContext(readFileSync(file,'utf8'),context,{filename:file});
  return {context,exports:module.exports};
}

function fixture(wired = false) {
  const sockets = [], packets = [], events = [];
  const process = Object.assign(new EventEmitter(),{connected:true,send:message=>events.push(message)});
  const dgram = {createSocket(family) {
    const socket = Object.assign(new EventEmitter(),{family,bound:false,closed:false});
    socket.address=()=>{if(!socket.bound)throw Error('unbound');return socket.options;};
    socket.bind=(options,onBound)=>{socket.options=options;socket.onBound=onBound;return socket;};
    socket.finishBind=()=>{socket.bound=true;socket.onBound?.();};
    socket.send=(data,port,address)=>{
      if(socket.sendError)throw Error('send failed');
      if(wired&&!socket.bound)throw Error('unbound');
      packets.push({data:Buffer.from(data),port,address});
    };
    socket.close=()=>{socket.closed=true;};
    sockets.push(socket);
    return socket;
  }};
  if(wired){
    const net={isIP:require('node:net').isIP,createServer(){throw Error('unexpected listener');}};
    const {exports:usb}=load('src/wired/usb-sockets.cjs',{
      require:name=>name==='node:dgram'?dgram:name==='node:net'?net:{}
    });
    usb.installScope({index:7,local:'fe80::1',peer:'fe80::2',address:'fe80::1%7'});
  }
  const media=load('build/engine/media.js',{process,
    require:name=>name==='node:dgram'?dgram:require(name==='./protocol/crypto'? '../build/engine/protocol/crypto':name)
  }).exports;
  const workerPath=wired?'src/wired/receiver.cjs':'build/engine/run.js';
  const worker=load(workerPath,{process,require(name){
    if(name.endsWith('cluster'))return require('../build/engine/cluster');
    if(/(?:^|[\\/])media$/.test(name))return media;
    if(/(?:^|[\\/])workerPeripheral$/.test(name))return {createWorkerPeripheral:()=>({handle:()=>false})};
    return name==='node:path'?path:{};
  }});
  function verified(value){vm.runInContext(`active=${value?'{hasVerifiedSession:true}':'undefined'}`,worker.context);}
  function mic(id,data,samples){return process.listeners('message')[0]({command:'mic',id,data,samples});}
  function open(){return media.openMicUplink(Buffer.alloc(32),{phone:wired?'fe80::2':'192.0.2.2',port:5010,
    payloadType:100,codec:'pcm',sampleRate:48000,channels:1,frameMs:20});}
  return {sockets,packets,events,media,mic,open,verified};
}

test('RTP sequence preserves the header and rolls over separately from the timestamp',()=>{
  const f=fixture();
  const id=f.open();
  f.sockets[0].finishBind();
  f.media.micPacket(id,Buffer.from([1]),960);
  f.media.micPacket(id,Buffer.from([2]),170);
  assert.equal(f.packets[0].data.subarray(0,8).toString('hex'),'8064000000000000');
  assert.equal(f.packets[1].data.subarray(0,8).toString('hex'),'80640001000003c0');
  for(let i=2;i<=65536;i++){
    f.media.micPacket(id,Buffer.from([3]),1);
    if(i<65535)f.packets.pop();
  }
  assert.equal(f.packets.at(-2).data.readUInt16BE(2),65535);
  assert.equal(f.packets.at(-1).data.readUInt16BE(2),0);
});

test('both transports preserve speech and call levels when media is muted',()=>{
  const {media}=fixture();
  const settings={mediaVolume:0,callVolume:0.42};
  assert.equal(media.audioStreamVolume(1,settings),1);
  assert.equal(media.audioStreamVolume(2,settings),0.42);
  assert.equal(media.audioStreamVolume(3,settings),0);
  assert.equal(media.audioStreamVolume(4,settings),0);
});

for(const wired of [false,true])test(`${wired?'wired':'wireless'} worker accepts typed-array views only on the verified bound stream`,async()=>{
  const f=fixture(wired);
  f.verified(true);
  const id=f.open();
  assert.equal(f.events.some(m=>m.type==='mic-open'),false);
  const shared=Uint8Array.from([9,1,2,9]);
  await f.mic(id,shared.subarray(1,3),320);
  assert.equal(f.packets.length,0);
  f.sockets[0].finishBind();
  if(wired)assert.equal(f.sockets[0].options.address,'fe80::1%7');
  assert.equal(f.events.filter(m=>m.type==='mic-open').length,1);
  f.verified(false);
  await f.mic(id,shared,320);
  f.verified(true);
  for(const data of [{},'text',new ArrayBuffer(4),new DataView(new ArrayBuffer(4)),new Uint8Array(0),new Uint8Array(65501)]){
    await f.mic(id,data,320);
  }
  await f.mic(id+1,shared,320);
  await f.mic(id,shared,-1);
  await f.mic(id,shared.subarray(1,3),320);
  assert.equal(f.packets.length,1);
  assert.equal(f.packets[0].address,wired?'fe80::2%7':'192.0.2.2');
  assert.deepEqual(f.media.decryptAudio(Buffer.alloc(32),f.packets[0].data),Buffer.from([1,2]));
  assert.equal(f.events.filter(m=>m.type==='mic-state'&&m.state==='sending').length,1);
});

test('closing during bind or a bind/send failure cannot restart capture or stop CarPlay',()=>{
  const f=fixture(true);
  const retired=f.open();
  f.media.closeMicUplink(retired);
  f.sockets[0].finishBind();
  assert.equal(f.events.some(m=>m.type==='mic-open'&&m.id===retired),false);
  const failedBind=f.open();
  f.sockets[1].emit('error',new Error('bind failed at private endpoint'));
  f.sockets[1].finishBind();
  assert.equal(f.events.some(m=>m.type==='mic-open'&&m.id===failedBind),false);
  const failedSend=f.open();
  f.sockets[2].finishBind();
  f.sockets[2].sendError=true;
  assert.doesNotThrow(()=>f.media.micPacket(failedSend,Buffer.from([1]),20));
  f.media.micPacket(failedSend,Buffer.from([1]),20);
  assert.equal(f.sockets.every(s=>s.closed),true);
  assert.equal(f.events.filter(m=>m.type==='mic-state'&&m.state==='error').length,2);
  assert.equal(f.events.some(m=>m.type==='stopped'),false);
  assert.equal(JSON.stringify(f.events).includes('private endpoint'),false);
});
