(function(root){
 class PeripheralClient{
  constructor(api){this.api=api;this.state={ready:false,epoch:null,sequence:-1};this.pending=new Map();this.requestId=0;this.pressId=0;this.latest=0}
  available(){return this.state.ready&&this.api.focused()}
  update(value){
   if(!value||!Number.isSafeInteger(value.sequence)||value.sequence<=this.state.sequence)return false;
   const invalidated=value.epoch!==this.state.epoch||!value.ready;
   this.state={...value};
   if(invalidated){for(const entry of this.pending.values())clearTimeout(entry.timer);this.pending.clear();this.api.invalidate?.()}
   this.api.change?.(this.state);return true;
  }
  send(action,{release=false,epoch=this.state.epoch}={}){
   if(!this.state.ready||epoch!==this.state.epoch||(!release&&!this.api.focused()))return null;
   if(this.pending.size>=32&&!release){this.api.result?.({status:'busy',reason:'busy'},action);return null}
   const request={...action,controlEpoch:epoch,requestId:++this.requestId},entry={request};
   this.latest=request.requestId;this.pending.set(request.requestId,entry);
   entry.timer=setTimeout(()=>this.result({epoch,requestId:request.requestId,status:'unknown',reason:'timed-out'}),1800);
   this.api.pending?.(request);this.api.send(request);return request;
  }
  result(result){
   const entry=this.pending.get(result.requestId);
   if(!entry||result.epoch!==this.state.epoch||result.epoch!==entry.request.controlEpoch)return false;
   clearTimeout(entry.timer);this.pending.delete(result.requestId);
   this.api.result?.(result,entry.request,result.requestId===this.latest);return true;
  }
  nextPress(){return ++this.pressId}
  receive(message){if(message.type==='peripheral-state')return this.update(message);if(message.type==='peripheral-result')return this.result(message);return false}
 }
 if(typeof module==='object')module.exports=PeripheralClient;else root.WinPlayPeripheralClient=PeripheralClient;
})(globalThis);
