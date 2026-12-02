// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const {EventEmitter}=require('node:events');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createWorkerPeripheral}=require('../build/engine/workerPeripheral');

function stack() {
  return Object.assign(new EventEmitter(),{
    current:{ready:false,epoch:1,speechActive:false},
    actions:[],
    peripheralState(){return this.current},
    change(fields){this.current={...this.current,...fields};this.emit('peripheral-state',this.current)},
    dispatchPeripheral(input,callback){this.actions.push(input);callback({status:'written'})},
    releasePeripheral(){this.released=true;return Promise.resolve({status:'written'})}
  });
}

test('worker bridge switches full-session and event-socket generations independently',()=>{
  const events=[];
  const worker=createWorkerPeripheral(event=>events.push(event));
  const first=stack(), second=stack();
  worker.select(first);
  const command={type:'peripheral-action',command:'knob',action:'press',down:true,token:1,expiresAt:Date.now()+200};
  const initialEpoch=events.at(-1).workerEpoch;
  worker.handle({...command,workerEpoch:initialEpoch});
  assert.equal(events.at(-1).status,'rejected');
  first.change({ready:true});
  worker.handle({...command,workerEpoch:initialEpoch});
  assert.equal(first.actions[0].action,'select');
  assert.equal(events.at(-1).status,'written');

  first.change({epoch:2,ready:false});
  worker.handle({...command,workerEpoch:initialEpoch});
  assert.equal(first.actions.length,1);
  const closedEpoch=events.at(-2).workerEpoch;
  worker.select(second);
  assert.ok(events.at(-1).workerEpoch>closedEpoch);
  const count=events.length;
  first.change({ready:true,speechActive:true});
  assert.equal(events.length,count);
});

test('release detaches the worker from the active stack before stopping it',async()=>{
  const events=[];
  const worker=createWorkerPeripheral(event=>events.push(event));
  const active=stack();active.change({ready:true});
  worker.select(active);
  await worker.release();
  assert.equal(active.released,true);
  assert.equal(events.at(-1).ready,false);
  assert.equal(active.listenerCount('peripheral-state'),0);
});
