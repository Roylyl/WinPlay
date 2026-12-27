const test=require('node:test');
const assert=require('node:assert/strict');
const {ClusterReceiver,instrumentDisplay}=require('../build/engine/cluster');
const {CpStack}=require('../build/engine/protocol/cpStack');
const {encodeBplist,decodeBplist}=require('../build/engine/protocol/bplist');
const {buildInfoPlist,ALT_UUID}=require('../build/engine/protocol/getInfo');
const cfg={cluster:instrumentDisplay,main:{widthPixels:1280,heightPixels:720},icons:[]};

test('instrument declaration and control address the BMW IC only',()=>{
  const [main,ic]=buildInfoPlist(cfg).displays;
  assert.equal(main.type,110);
  assert.equal(ic.type,111);
  assert.equal(ic.maxFPS,60);
  assert.equal('features' in ic,false);
  assert.equal('primaryInputDevice' in ic,false);
  assert.equal('initialURL' in ic,false);
  assert.deepEqual(buildInfoPlist(cfg).altScreenSuggestUIURLs,['maps:/car/instrumentcluster','maps:/car/instrumentcluster/map']);
  const disabled=buildInfoPlist({...cfg,cluster:undefined});
  assert.deepEqual(disabled.displays,[main]);
  assert.equal('altScreenSuggestUIURLs' in disabled,false);
  assert.equal(main.features,10);
  assert.equal(main.primaryInputDevice,3);
  assert.deepEqual([ic.widthPhysical,ic.heightPhysical],[234,110]);
  assert.equal(main.widthPhysical,200);
  assert.equal(ic.uuid,'dd44b566-fa53-4893-b573-b6344b262958');
  assert.deepEqual([ic.widthPixels,ic.heightPixels],[1920,900]);
  assert.deepEqual(ic.viewAreas[0].safeArea,{originXPixels:514,originYPixels:192,widthPixels:612,heightPixels:526});
  const stack=new CpStack(cfg),events=[];
  stack._sendEventCommand=(_,body)=>events.push(decodeBplist(body));
  stack._active={mainStreamReady:true};
  stack.setClusterStreamActive(true);
  stack.setClusterStreamActive(false);
  assert.deepEqual(events.map(e=>e.type),['showUI','forceKeyFrame','stopUI']);
  assert.ok(events.every(e=>e.params.uuid===ALT_UUID));
  assert.equal(events[0].params.url,'maps:/car/instrumentcluster/map?showCompass=user&showETA=yes&showSpeedLimit=no');
});

test('only current instrument teardown clears the map, leaving main video alive',()=>{
  const stack=new CpStack(cfg);
  let stopped=0;
  const session={clusterId:'10',clusterScreen:{stop(){stopped++}},screen:{stop(){assert.fail()}}};
  const teardown=id=>stack._handleTeardown({body:encodeBplist({streams:[{type:111,streamConnectionID:id}]})},session);
  teardown(9);
  assert.equal(stopped,0);
  teardown(10);
  assert.equal(stopped,1);
  assert.equal(session.clusterScreen,null);
});

test('instrument backpressure, stop, reconnect and keyframe recovery are independent',()=>{
  const messages=[],pauses=[],requests=[];
  const cluster=new ClusterReceiver(m=>messages.push(m));
  const stack=new CpStack(cfg);
  stack.setClusterStreamActive=value=>requests.push(value);
  stack.setClusterBackpressure=value=>pauses.push(value);
  stack.forceClusterKeyframe=()=>requests.push('key');
  cluster.command({command:'cluster-active',active:true});
  cluster.select(stack);
  const config=()=>stack.emit('cluster-video-config',Buffer.from([1,66,0,31,255,0,0]));
  const frame=(type=5)=>stack.emit('cluster-video-frame',Buffer.from([0,0,0,1,type]));
  config();
  frame(1);
  assert.deepEqual(requests,[true,'key']);
  for(let i=0;i<16;i++)frame();
  assert.deepEqual(pauses,[true]);
  const frames=messages.filter(m=>m.type==='cluster-frame');
  assert.equal(frames.length,16);
  for(const f of frames)cluster.command({...f,command:'cluster-ack'});
  assert.deepEqual(pauses,[true,false]);
  cluster.command({command:'cluster-active',active:false});
  config();frame();
  assert.equal(messages.at(-1).type,'cluster-ended');
  cluster.command({command:'cluster-active',active:true});
  config();frame();
  assert.equal(messages.at(-1).type,'cluster-frame');
  stack.emit('session-ended');
  config();frame();
  assert.equal(messages.at(-1).type,'cluster-ended');
});

test('simultaneous 110 and 111 TCP streams keep their own frames and teardown',{timeout:5000},async t=>{
  const net=require('node:net');
  const {once}=require('node:events');
  const {randomBytes}=require('node:crypto');
  const {hkdfSha512,chachaSeal,nonce64}=require('../build/engine/protocol/crypto');
  const sharedSecret=randomBytes(32);
  const stack=new CpStack(cfg);
  const session={pairVerify:{sharedSecret}};
  const streams=[{type:110,streamConnectionID:1001},{type:111,uuid:ALT_UUID,streamConnectionID:1002}];
  t.after(()=>{session.screen?.stop();session.clusterScreen?.stop()});
  const response=await stack._handleSetup({body:encodeBplist({streams})},session);
  const ports=decodeBplist(response.body).streams;
  assert.notEqual(ports[0].dataPort,ports[1].dataPort);
  function sender(index){
    const socket=net.connect(ports[index].dataPort,'127.0.0.1');
    t.after(()=>socket.destroy());
    const key=hkdfSha512(sharedSecret,'DataStream-Salt'+streams[index].streamConnectionID,'DataStream-Output-Encryption-Key',32);
    let counter=0n;
    return marker=>{
      const payload=Buffer.from([0,0,0,2,5,marker]);
      const header=Buffer.alloc(128);
      header.writeUInt32LE(payload.length+16);
      socket.write(Buffer.concat([header,chachaSeal(key,nonce64(counter++),payload,header)]));
    };
  }
  const main=sender(0),ic=sender(1);
  const both=Promise.all([once(stack,'video-frame'),once(stack,'cluster-video-frame')]);
  ic(22);main(11);
  assert.deepEqual((await both).map(([frame])=>frame.at(-1)),[11,22]);
  stack._handleTeardown({body:encodeBplist({streams:[streams[1]]})},session);
  const next=once(stack,'video-frame');
  main(33);
  assert.equal((await next)[0].at(-1),33);
});
