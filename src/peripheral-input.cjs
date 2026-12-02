// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const maxPending=32;
const maxAgeMs=200;
const resultTimeoutMs=450;

function createPeripheralInput({sendState,sendResult,reportRotation}) {
  let worker, workerEpoch, blockedToken, owner, siriToken;
  let serial=0;
  let state={ready:false,epoch:0,sequence:0};
  const pending=new Map();

  const snapshot=()=>({...state,selectOwner:owner&&{source:owner.source.kind,pressId:owner.pressId}});
  function publish(changes={}) {
    state={...state,...changes,sequence:state.sequence+1};
    sendState(snapshot());
  }

  function resolve(token,status,reason) {
    const request=pending.get(token);
    if(!request)return;
    pending.delete(token);
    clearTimeout(request.timer);
    if(siriToken===token)siriToken=undefined;
    if(request.owner&&owner===request.owner&&status!=='written'){
      if(status==='unknown')releaseSource(request.source.id);
      else{owner=undefined;publish()}
    }
    if(request.requestId!==undefined)sendResult(request.source,{epoch:request.epoch,requestId:request.requestId,status,reason});
    if(status==='written'&&request.source.kind==='video'&&request.message.action==='rotate')reportRotation(request.message.steps,request.epoch);
  }

  function reset(next) {
    owner=undefined;
    blockedToken=undefined;
    for(const token of pending.keys())resolve(token,'unknown','channel-changed');
    publish({ready:false,epoch:state.epoch+1,speechActive:undefined,micState:undefined,...next});
  }

  function setWorker(next) {
    if(worker===next)return;
    worker=next;
    workerEpoch=undefined;
    reset();
  }

  function updateWorkerState(source,{workerEpoch:next,ready,speechActive}) {
    if(source!==worker||!Number.isSafeInteger(next)||(workerEpoch!==undefined&&next<workerEpoch))return;
    if(next!==workerEpoch||state.ready!==ready){
      workerEpoch=next;
      reset({ready:!!ready,speechActive,micState:state.micState});
    }else if(state.speechActive!==speechActive)publish({speechActive});
  }

  function updateMicState(source,micState) {
    if(source===worker&&state.micState!==micState)publish({micState});
  }

  function submit(source,message,{requestId,pressOwner,cleanup=false}={}) {
    const current=worker;
    const token=++serial;
    const timer=setTimeout(()=>resolve(token,'unknown','timed-out'),resultTimeoutMs);
    timer.unref?.();
    pending.set(token,{source,message,requestId,epoch:state.epoch,owner:pressOwner,timer});
    if(message.command==='siri')siriToken=token;
    let callbackFinished=false;
    try {
      const writable=current.send({
        ...message,type:'peripheral-action',workerEpoch,token,cleanup,expiresAt:Date.now()+(cleanup?resultTimeoutMs:maxAgeMs)
      },error=>{
        callbackFinished=true;
        if(blockedToken===token)blockedToken=undefined;
        if(error)resolve(token,'unknown','ipc-closed');
      });
      if(!writable&&!callbackFinished&&!blockedToken)blockedToken=token;
    } catch {
      resolve(token,'rejected','ipc-closed');
    }
  }

  function releaseSource(id,requestId) {
    if(owner?.source.id!==id)return false;
    const previous=owner;
    owner=undefined;
    publish();
    if(state.ready&&worker?.connected)submit(previous.source,{command:'knob',action:'press',down:false},{requestId,cleanup:true});
    return true;
  }

  function handle(source,input) {
    const {command,action,steps,down,pressId,requestId,controlEpoch}=input;
    if(!Number.isSafeInteger(requestId)||requestId<=0)return;
    const reject=(reason,status='rejected')=>sendResult(source,{epoch:controlEpoch,requestId,status,reason});
    const siri=command==='siri';
    const press=command==='knob'&&action==='press'&&typeof down==='boolean'&&Number.isSafeInteger(pressId)&&pressId>0;
    const rotate=command==='knob'&&action==='rotate'&&Number.isInteger(steps)&&steps!==0&&Math.abs(steps)<=12;
    const back=command==='knob'&&action==='back';
    if(!siri&&!press&&!rotate&&!back)return reject('invalid');
    if(controlEpoch!==state.epoch)return reject('stale');
    if(!state.ready||!worker?.connected)return reject('not-ready');
    if(press&&!down){
      if(owner?.source.id!==source.id||owner.pressId!==pressId)return reject('stale-press');
      releaseSource(source.id,requestId);
      return;
    }
    if(!source.focused||(source.kind==='video'&&!source.frameReady))return reject('focus');
    if(blockedToken||pending.size>=maxPending||(siri&&siriToken))return reject('busy','busy');
    if(press&&owner?.source.id===source.id&&owner.pressId===pressId)return reject('duplicate');
    if(owner&&!siri)releaseSource(owner.source.id);
    if(press){
      owner={source,pressId};
      publish();
      submit(source,{command,action,down},{requestId,pressOwner:owner});
    }else submit(source,siri?{command}:{command,action,...(rotate?{steps}:{})},{requestId});
  }

  function handleWorkerResult(source,{workerEpoch:epoch,token,status,reason}) {
    if(source!==worker||epoch!==workerEpoch||!['written','rejected','unknown','busy'].includes(status))return;
    resolve(token,status,reason);
  }

  return {snapshot,setWorker,updateWorkerState,updateMicState,handle,releaseSource,handleWorkerResult};
}

module.exports={createPeripheralInput};
