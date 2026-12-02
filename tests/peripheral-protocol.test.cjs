const test=require('node:test'),assert=require('node:assert/strict'),net=require('node:net');
const {once}=require('node:events');
const {CpStack}=require('../build/engine/protocol/cpStack');
const {ControlCipher}=require('../build/engine/protocol/controlCipher');
const {hkdfSha512}=require('../build/engine/protocol/crypto');
const {parseMessages}=require('../build/engine/protocol/rtspMessage');
const {decodeBplist}=require('../build/engine/protocol/bplist');

async function fixture(t){
 const stack=new CpStack({mfi:{}}),shared=Buffer.alloc(32,17),clients=[];
 const session={pairVerify:{sharedSecret:shared,verified:true},deviceAccepted:true,setupComplete:true,audioMeta:[],pendingEvents:[],recordResponseSent:false,eventCseq:0};
 stack._openIapMessageRelay=()=>{};stack._liveSession=session;
 const port=await stack._openEventChannel(session);
 t.after(()=>{for(const client of clients)client.destroy();stack._teardown(session);stack.stop()});
 async function connect(){const accepted=once(stack,'protocol-state');const client=net.connect(port,'127.0.0.1');clients.push(client);await accepted;return client}
 await connect();
 const writes=[],callbacks=[];let pressure=false;
 function intercept(){const socket=session.eventSock;socket.write=(data,callback)=>{writes.push(Buffer.from(data));callbacks.push(callback);return !pressure};Object.defineProperty(socket,'writableNeedDrain',{configurable:true,get:()=>pressure});return socket}
 let socket=intercept();
 function complete(error){const callback=callbacks.shift();assert.equal(typeof callback,'function');callback(error)}
 function ready(){stack._recordResponseWritten(session);assert.equal(stack.peripheralState().ready,false);complete();assert.equal(stack.peripheralState().ready,true)}
 const key=hkdfSha512(shared,'Events-Salt','Events-Write-Encryption-Key',32),reader=new ControlCipher(key,key);
 function messages(){return writes.splice(0).flatMap(w=>parseMessages(reader.decrypt(w).data).messages.map(m=>decodeBplist(m.body)))}
 function dispatch(request,results=[]){stack.dispatchPeripheral({epoch:stack.peripheralState().epoch,...request},result=>results.push(result));return results}
 return {stack,session,writes,callbacks,connect,intercept,complete,ready,messages,dispatch,get socket(){return socket},pressure(value){pressure=value},setSocket(value){socket=value}};
}

test('user actions before RECORD never enter the protocol queue; readiness follows neutral write callback',async t=>{
 const h=await fixture(t);
 h.stack.invokeSiri();h.stack.sendKnob({wheel:1});h.stack.sendKnobSelect(true);
 assert.equal(h.session.pendingEvents.length,0);assert.equal(h.writes.length,0);
 h.ready();assert.deepEqual(h.messages().map(x=>[x.uuid,[...x.hidReport]]),[['2a2a2a2b',[0,0,0,0]]]);
});

test('Siri and knob reports retain their bytes and each logical action uses one callback-confirmed write',async t=>{
 const h=await fixture(t);h.ready();h.messages();
 const siri=h.dispatch({command:'siri'});assert.equal(h.writes.length,1);assert.deepEqual(siri,[]);
 assert.deepEqual(h.messages().map(x=>x.params.siriAction),[2,3]);h.complete();assert.equal(siri[0].status,'written');
 for(const [request,expected] of [[{command:'knob',action:'rotate',steps:-12},[[0,0,0,244],[0,0,0,0]]],[{command:'knob',action:'back'},[[4,0,0,0],[0,0,0,0]]]]){
  h.dispatch(request);assert.deepEqual(h.messages().map(x=>[...x.hidReport]),expected);h.complete();
 }
});

test('backpressure never repeats a group or inserts another peripheral action before drain',async t=>{
 const h=await fixture(t);h.ready();h.messages();h.pressure(true);
 const first=h.dispatch({command:'knob',action:'rotate',steps:12});assert.equal(h.writes.length,0,'already pressured socket refuses new action');assert.equal(first[0].status,'rejected');
 h.pressure(false);const original=h.socket.write;h.socket.write=(...args)=>{h.pressure(true);return original(...args)};
 const siri=h.dispatch({command:'siri'}),second=h.dispatch({command:'knob',action:'back'});
 assert.equal(h.writes.length,1);assert.equal(second[0].status,'rejected');h.complete();assert.equal(siri[0].status,'written');
 h.pressure(false);h.socket.emit('drain');assert.equal(h.writes.length,1);
});

test('authority cleanup cancels queued presses and writes neutral after the in-flight group',async t=>{
 const h=await fixture(t);h.ready();h.messages();
 const first=h.dispatch({command:'siri'}),press=h.dispatch({command:'knob',action:'select',down:true});
 const cleanup=h.stack.releasePeripheral();assert.equal(press[0].status,'rejected');assert.equal(h.writes.length,1);
 h.complete();assert.equal(first[0].status,'written');assert.equal(h.writes.length,2);
 h.complete();assert.equal((await cleanup).status,'written');assert.equal(h.stack.peripheralState().selectDown,false);
 assert.deepEqual(h.messages().at(-1).hidReport,Buffer.alloc(4));
});

test('ordinary rapid select down/up preserves accepted FIFO input and one reserved release',async t=>{
 const h=await fixture(t);h.ready();h.messages();
 h.dispatch({command:'siri'});
 const down=h.dispatch({command:'knob',action:'select',down:true});
 const up=h.dispatch({command:'knob',action:'select',down:false,cleanup:true});
 const duplicate=h.dispatch({command:'knob',action:'select',down:false,cleanup:true});
 assert.equal(duplicate[0].reason,'busy');assert.deepEqual(down,[]);assert.deepEqual(up,[]);
 h.complete();h.complete();h.complete();
 assert.equal(down[0].status,'written');assert.equal(up[0].status,'written');
 assert.deepEqual(h.messages().filter(x=>x.hidReport).map(x=>[...x.hidReport]),[[1,0,0,0],[0,0,0,0]]);
});

test('reserved select release waits for drain without replaying or losing the preceding press',async t=>{
 const h=await fixture(t);h.ready();h.messages();
 const original=h.socket.write;h.socket.write=(...args)=>{h.pressure(true);return original(...args)};
 h.dispatch({command:'knob',action:'select',down:true});h.complete();
 const up=h.dispatch({command:'knob',action:'select',down:false,cleanup:true});assert.deepEqual(up,[]);assert.equal(h.writes.length,1);
 h.socket.write=original;h.pressure(false);h.socket.emit('drain');assert.equal(h.writes.length,2);h.complete();
 assert.equal(up[0].status,'written');assert.deepEqual(h.messages().map(x=>[...x.hidReport]),[[1,0,0,0],[0,0,0,0]]);
});

test('replacement event socket changes epoch, rejects stale input and does not replay old actions',async t=>{
 const h=await fixture(t);h.ready();h.messages();const epoch=h.stack.peripheralState().epoch;
 const result=h.dispatch({command:'siri'}),oldSocket=h.socket,oldCallback=h.callbacks.shift();
 await h.connect();assert.ok(h.stack.peripheralState().epoch>epoch);assert.equal(result[0].status,'unknown');
 oldCallback();assert.equal(result.length,1);oldSocket.emit('close');assert.notEqual(h.session.eventSock,oldSocket);
 const stale=[];h.stack.dispatchPeripheral({epoch,command:'siri'},r=>stale.push(r));assert.equal(stale[0].status,'rejected');
 assert.equal(h.session.pendingEvents.length,0);
});

test('an incomplete local write times out as unknown and invalidates the event channel',async t=>{
 const h=await fixture(t);h.ready();h.messages();
 const result=h.dispatch({command:'siri',expiresAt:Date.now()+25});
 await new Promise(resolve=>setTimeout(resolve,45));assert.equal(result[0].status,'unknown');assert.equal(h.stack.peripheralState().ready,false);assert.equal(h.socket.destroyed,true);
});

test('bounded pending actions and expired requests never consume cipher sequence numbers',async t=>{
 const h=await fixture(t);h.ready();h.messages();h.dispatch({command:'knob',action:'rotate',steps:1});
 const results=[];for(let i=0;i<20;i++)h.dispatch({command:'knob',action:'rotate',steps:1},results);
 assert.ok(results.some(r=>r.reason==='busy'));assert.equal(h.writes.length,1);
 const expired=h.dispatch({command:'knob',action:'rotate',steps:1,expiresAt:Date.now()-1});assert.equal(expired[0].status,'rejected');
 assert.equal(h.session.eventCseq,3,'only neutral and first two-report action are encoded');
});
