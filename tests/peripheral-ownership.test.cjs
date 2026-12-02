'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {createPeripheralInput}=require('../src/peripheral-input.cjs');

function fixture(t) {
  const sent=[], states=[], results=[], turns=[];
  const router=createPeripheralInput({
    sendState:state=>states.push(state),
    sendResult:(source,result)=>results.push({source,...result}),
    reportRotation:steps=>turns.push(steps)
  });
  const worker={connected:true,send(message,callback){
    sent.push(message);
    callback?.();
    return true;
  }};
  const main={id:1,kind:'main',focused:true,frameReady:true};
  const video={id:2,kind:'video',focused:true,frameReady:true};
  router.setWorker(worker);
  t.after(()=>router.setWorker(undefined));
  const state=(epoch,ready=true)=>router.updateWorkerState(worker,{workerEpoch:epoch,ready});
  let requestId=0;
  const input=(source,fields)=>router.handle(source,{controlEpoch:router.snapshot().epoch,requestId:++requestId,...fields});
  const press=(source,pressId,down,fields)=>input(source,{command:'knob',action:'press',pressId,down,...fields});
  const result=(message,status='written')=>router.handleWorkerResult(worker,{workerEpoch:message.workerEpoch,token:message.token,status});
  return {router,worker,main,video,state,press,input,result,sent,states,results,turns};
}

test('before event-channel readiness there is no input IPC and nothing is replayed',t=>{
  const f=fixture(t);
  f.input(f.main,{command:'siri'});
  assert.equal(f.results[0].reason,'not-ready');
  f.state(1);
  assert.deepEqual(f.sent,[]);
});

test('a late release from the old window cannot cancel the new window press',t=>{
  const f=fixture(t);
  f.state(1);
  f.press(f.main,1,true);
  f.press(f.video,1,true);
  f.press({...f.main,focused:false},1,false);
  assert.deepEqual(f.sent.map(m=>m.down),[true,false,true]);
  assert.deepEqual(f.router.snapshot().selectOwner,{source:'video',pressId:1});
  f.press({...f.video,focused:false},1,false);
  f.router.releaseSource(f.video.id);
  assert.deepEqual(f.sent.map(m=>m.down),[true,false,true,false]);
  assert.equal(f.router.snapshot().selectOwner,undefined);
});

test('changing channel generation clears owners and rejects late releases and results',t=>{
  const f=fixture(t);
  f.state(3);
  f.press(f.main,1,true);
  const oldEpoch=f.router.snapshot().epoch;
  f.state(4);
  f.press(f.video,2,true);
  f.press(f.main,1,false,{controlEpoch:oldEpoch});
  f.result(f.sent[0]);
  assert.deepEqual(f.sent.map(message=>[message.workerEpoch,message.down]),[[3,true],[4,true]]);
  assert.deepEqual(f.router.snapshot().selectOwner,{source:'video',pressId:2});
  assert.equal(f.results.at(-1).reason,'stale');
});

test('rotations require video focus and a current frame; animation follows a written result',t=>{
  const f=fixture(t);
  f.state(1);
  f.input({...f.video,frameReady:false},{command:'knob',action:'rotate',steps:1});
  f.input({...f.video,focused:false},{command:'knob',action:'rotate',steps:1});
  f.input(f.video,{command:'knob',action:'rotate',steps:-12});
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.turns,[]);
  f.result(f.sent[0]);
  assert.deepEqual(f.turns,[-12]);
});

test('new actions stop at the IPC limit but an accepted press can still be released',t=>{
  const f=fixture(t);
  f.state(1);
  f.press(f.video,7,true);
  f.result(f.sent[0]);
  for(let i=0;i<40;i++)f.input(f.main,{command:'siri'});
  assert.equal(f.sent.filter(message=>message.command==='siri').length,1);
  assert.equal(f.results.at(-1).reason,'busy');
  for(let i=0;i<40;i++)f.input(f.main,{command:'knob',action:'rotate',steps:1});
  assert.ok(f.sent.filter(message=>!message.cleanup).length<=33);
  assert.equal(f.sent[2].cleanup,true);
  f.router.releaseSource(f.video.id);
  assert.equal(f.sent.filter(message=>message.action==='press'&&!message.down).length,1);
});

test('IPC backpressure neither replays input nor reports it written',t=>{
  const f=fixture(t);
  f.state(1);
  let delivered;
  f.worker.send=(message,callback)=>{
    f.sent.push(message);
    delivered=callback;
    return false;
  };
  f.input(f.video,{command:'knob',action:'rotate',steps:2});
  f.input(f.video,{command:'knob',action:'rotate',steps:1});
  assert.equal(f.sent.length,1);
  assert.equal(f.results[0].status,'busy');
  delivered();
  assert.equal(f.results.length,1);
  assert.deepEqual(f.turns,[]);
  f.result(f.sent[0]);
  assert.deepEqual(f.turns,[2]);
  f.input(f.video,{command:'knob',action:'rotate',steps:-1});
  assert.deepEqual(f.sent.map(message=>message.steps),[2,-1]);
});

test('both production window routes use actual window focus and respect the wheel mapping',t=>{
  const f=fixture(t);
  f.state(1);
  const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
  const start=source.indexOf('function handlePeripheralInput(');
  const end=source.indexOf('let sessionEstablished',start);
  assert.ok(start>=0&&end>start);
  let mainFocused=true;
  const context={
    main:{webContents:{id:1},isFocused:()=>mainFocused},
    video:{webContents:{id:2},isFocused:()=>true},
    settings:{wheelAsKnob:false,simulationBackEnabled:true},videoInputReady:true,peripheralInput:f.router
  };
  vm.runInNewContext(source.slice(start,end),context);
  const controlEpoch=f.router.snapshot().epoch;
  context.handlePeripheralInput(context.main.webContents,{command:'siri',requestId:1,controlEpoch});
  context.handlePeripheralInput(context.video.webContents,{command:'knob',action:'rotate',steps:1,requestId:1,controlEpoch});
  context.handlePeripheralInput(context.video.webContents,{command:'knob',action:'back',requestId:2,controlEpoch});
  mainFocused=false;
  context.handlePeripheralInput(context.main.webContents,{command:'knob',action:'press',down:true,pressId:1,requestId:2,controlEpoch});
  assert.deepEqual(f.sent.map(message=>message.action??message.command),['siri','back']);
  assert.deepEqual(f.results.map(result=>result.reason),['focus','focus']);
});
