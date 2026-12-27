'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {Duplex} = require('node:stream');
const {checkUsb, installScope} = require('./usb-sockets.cjs');
const {openAppleService} = require('./apple-service.cjs');
const {wiredIdentity, wiredStartSession} = require('./session-messages.cjs');
const engine = path.resolve(__dirname, '../../build/engine');
const {CpStack} = require(path.join(engine, 'protocol/cpStack'));
const {loadOrCreateIdentity, accessoryDeviceId} = require(path.join(engine, 'protocol/identity'));
const {LocalSigner} = require(path.join(engine, 'auth'));
const {Accessory,IapLink,fields,csm,param,u16}=require(path.join(engine,'iap'));
const {VideoFrameGate}=require(path.join(engine,'videoFrameGate'));
const {FrameRateFallback}=require(path.join(engine,'frameRateFallback'));
const {NowPlaying}=require(path.join(engine,'nowPlaying'));
const {setIapRelayFactory}=require(path.join(engine,'relay'));
const {audioStreamVolume,closeMedia,micPacket,reportAudioTransport}=require(path.join(engine,'media'));
const {createWorkerPeripheral}=require(path.join(engine,'workerPeripheral'));

const send = process.send?.bind(process);
const {ClusterReceiver,instrumentDisplay}=require(path.join(engine,'cluster'));
const cluster=new ClusterReceiver(message=>{if(process.connected)send(message)});
const peripheral=createWorkerPeripheral(message=>{if(process.connected)send?.(message)});
const status = (text, detail='') => send?.({type:'status',status:text,detail});
const diagnostic = (stage, detail='') => send?.({type:'diagnostic',status:`连接诊断：${stage}`,detail});
const lifetime = new AbortController();
const links = new Set(), sessions = new Set();
let settings, active, bridge, listener, discovery, gate, playing, accessory, activeLink;
let deadline, metrics, fallback, videoRecovery, discoveryStartup, stopping=false, receivedFrames=0, receivedVideo=false;
let startedAt, firstVideoAt, stage='usb-adapter';

function stop(reason) {
  if(stopping)return;
  stopping=true;
  if(startedAt!==undefined&&process.connected){
    const now=Date.now();
    const video=gate?.diagnostics();
    diagnostic('有线CarPlay接收结束',JSON.stringify({stage,reason,elapsedMs:now-startedAt,
      videoDurationMs:firstVideoAt===undefined?undefined:now-firstVideoAt,
      receivedFrames:video?.receivedFrames??0,receivedBytes:video?.receivedBytes??0}));
  }
  clearTimeout(deadline);
  clearTimeout(videoRecovery);
  clearTimeout(discoveryStartup);
  fallback?.cancel();
  clearInterval(metrics);
  lifetime.abort();
  discovery?.stop();
  gate?.close();
  listener?.close();
  playing?.close();
  setIapRelayFactory(undefined);
  void peripheral.release().then(()=>{
    for(const stack of sessions)stack.stop();
    for(const link of links)link.close();
    bridge?.child.kill();
    closeMedia();
    if(process.connected)send({type:'stopped'});
    setTimeout(()=>process.exit(0),100).unref();
  });
}

async function begin(configured) {
  if(settings || stopping)return;
  settings=configured;
  const usb=settings.wiredUsb;
  startedAt=Date.now();
  const scope=await checkUsb(usb,lifetime.signal);
  lifetime.signal.throwIfAborted();
  diagnostic('已复核USB接收网卡',JSON.stringify({elapsedMs:Date.now()-startedAt}));
  console.log=console.warn=console.error=()=>{};
  stage='apple-control-service';
  const serviceStarted=Date.now();
  bridge=await openAppleService(usb.deviceId,lifetime.signal);
  if(stopping){bridge.child.kill();return;}
  send?.({type:'diagnostic',status:'连接诊断：Apple有线控制服务已就绪',detail:JSON.stringify({elapsedMs:Date.now()-serviceStarted})});
  const {acceptVerifiedPeer,acceptAuthenticatedPeer,createControlServer}=installScope(scope,reason=>{
    send({type:'diagnostic',status:'连接诊断：USB网络发现',detail:JSON.stringify({name:reason})});
  });
  const identity=loadOrCreateIdentity();
  const signer=new LocalSigner(path.join(process.env.WINPLAY_DATA,'authentication'));
  const identityConfig={serial:'WINPLAY-'+identity.pairingId,btMac:'',ssid:'',password:''};
  const config={
    cluster:settings.clusterEnabled===true?instrumentDisplay:undefined,
    networkScope:scope.index,deviceName:'WinPlay',deviceId:accessoryDeviceId(identity.pubRaw),btMac:usb.mac,
    sourceVersion:'950.7.1',hevc:false,h264:true,port:17000,entertainmentSampleRate:48000,mfi:signer,
    audioVolume:type=>audioStreamVolume(type,settings),oemLabel:'WinPlay',rightHandDrive:false,
    icons:[256,512].map(size=>({widthPixels:size,heightPixels:size,data:fs.readFileSync(path.join(process.env.WINPLAY_RESOURCES,'icons','winplay-'+size+'.png'))})),
    main:{widthPixels:settings.width,heightPixels:settings.height,fps:settings.fps,primaryInputDevice:1,
      viewArea:{top:0,bottom:0,left:0,right:0},safeArea:{top:0,bottom:0,left:0,right:0},safeAreaDrawOutside:true}
  };
  let recoveryStartedAt, sessionStartedAt, metricsTicks=0;
  gate=new VideoFrameGate({send:frame=>{
    if(videoRecovery){
      clearTimeout(videoRecovery);
      videoRecovery=undefined;
      stage='receiving-video';
      diagnostic('有线视频通道已恢复',JSON.stringify({elapsedMs:Date.now()-recoveryStartedAt}));
      status('正在接收CarPlay视频');
    }
    send({type:'video-frame',...frame});
  },
    pause:on=>active?.setMainVideoBackpressure(on),requestKey:()=>active?.forceMainKeyframe()});
  playing=new NowPlaying((state,artChanged)=>send({type:'now-playing',state,artChanged}),bytes=>activeLink?.send(bytes,12));
  let listening=false, available=false, discoveryReady=false, controlReady=false, handoffSent=false, primaryLink;
  let handoffWritten=false, controlReached=false, sessionEstablished=false;
  function armDeadline(){
    clearTimeout(deadline);
    deadline=setTimeout(()=>{
      if(sessionEstablished)status('有线CarPlay等待视频超时');
      else if(controlReached)status('iPhone已回连，但有线CarPlay会话未建立');
      else if(handoffWritten)status('等待iPhone通过USB回连超时');
      else status('有线CarPlay交接超时');
      stop('timeout');
    },45000);
  }
  const startSession=()=>{
    if(!listening||!discoveryReady||!available||!controlReady||handoffSent||stopping)return;
    const message=wiredStartSession({address:scope.local,port:config.port,mac:usb.mac,publicKey:identity.pkHex});
    handoffSent=true;
    stage='handoff-write';
    const fps=config.main.fps;
    primaryLink.send(message,10,()=>{
      if(stopping||receivedVideo||config.main.fps!==fps)return;
      handoffWritten=true;
      diagnostic('CarPlay参数已写入USB控制服务');
      if(!controlReached){stage='awaiting-usb-callback';status('已发送CarPlay参数，等待iPhone网络连接');}
    });
  };
  function setAttempt(fps){
    config.main.fps=fps;
    fallback=new FrameRateFallback(fps,next=>{
      if(stopping||receivedVideo)return;
      if(!links.has(primaryLink)||!accessory?.authenticated){
        status('帧率回退失败，请重新启动接收','有线交接通道已关闭，请选择60fps后重新启动接收。');
        stop('frame-rate-fallback-no-control-link');
        return;
      }
      const previous=[...sessions];
      sessions.clear();
      peripheral.select();
      active=undefined;
      for(const stack of previous)stack.stop();
      handoffSent=handoffWritten=controlReached=sessionEstablished=false;
      stage='frame-rate-fallback';
      setAttempt(next);
      send({type:'requested-fps',requested:settings.fps,attempt:next});
      armDeadline();
      startSession();
    });
  }
  setAttempt(settings.fps);
  function wireIap(stream, primary) {
    const link=new IapLink(stream,{initiate:true,zeroAck:true});
    if(primary)primaryLink=link;
    links.add(link);
    const facade=new EventEmitter();
    facade.send=bytes=>link.send(bytes);
    facade.close=()=>link.close();
    const handler=new Accessory(facade,signer,identityConfig,{bootstrap:false});
    handler.on('status',()=>{
      if(!handler.authenticated)return;
      activeLink=link;
      if(primary)link.send(csm(0xae03,[param(0,u16(500)),param(1,Buffer.from([1]))]));
    });
    if(primary)handler.on('subscribed',()=>{controlReady=true;startSession();});
    handler.on('now-playing',value=>playing?.apply(value));
    link.on('file',value=>playing?.file(value));
    const closeLink=(failed)=>{
      links.delete(link);
      if(activeLink===link)activeLink=undefined;
      handler.close();
      if(!primary||stopping)return;
      controlReady=false;
      diagnostic(failed?'iPhone有线控制服务异常':'iPhone有线控制服务已关闭',JSON.stringify({handoffWritten,controlReached}));
      if(handoffWritten||controlReached)return;
      status(failed&&!handler.authenticated?'iPhone有线CarPlay认证失败':'iPhone有线控制服务提前断开');
      stop(failed?'usb-control-failed':'usb-control-closed');
    };
    handler.once('failed',()=>closeLink(true));
    link.once('transport-closed',()=>closeLink(false));
    link.on('csm',(id,parameters)=>{
      if(id===0x1d00){link.send(wiredIdentity(identityConfig,usb.controlInterface));return;}
      if(id===0x4300){
        if(primary){const value=fields(parameters.get(0)||Buffer.alloc(0)).get(0);available=value?.length===1&&value[0]===1;startSession();}
        return;
      }
      if(![0x5702,0x4e0d,0x4e0e].includes(id))facade.emit('csm',id,parameters);
    });
    return handler;
  }
  stage='iap2-handshake';
  accessory=wireIap(bridge.stream,true);
  setIapRelayFactory(()=>{
    let protocol;
    const relay=new Duplex({read(){},write(bytes,_encoding,cb){protocol.push(Buffer.from(bytes));cb();}});
    protocol=new Duplex({read(){},write(bytes,_encoding,cb){relay.push(Buffer.from(bytes));cb();}});
    relay.once('close',()=>protocol.destroy());
    wireIap(protocol,false);
    return relay;
  });

  listener=createControlServer(socket=>{
    if (active || sessions.size>=4) {socket.destroy();return;}
    if(!controlReached)status('iPhone已通过USB回连，正在建立CarPlay会话');
    controlReached=true;
    stage='session-setup';
    send({type:'diagnostic',status:'连接诊断：USB网络发现',detail:JSON.stringify({name:'usb-control-tcp-accepted'})});
    const stack=new CpStack({...config,main:{...config.main}});
    sessions.add(stack);
    const handle=stack._handle.bind(stack);
    let teardown;
    stack.on('protocol-state',(name,detail)=>{
      if(!teardown||name!=='iPhone结束会话')return;
      const field=/^(reason|reasonCode|errorCode|status)=(-?\d{1,20})$/.exec(detail);
      if(field)teardown.codes[field[1]]=field[2];
    });
    stack.on('audio-active',(profile,enabled)=>{
      if(teardown&&!enabled&&Number.isInteger(profile?.audioType))teardown.audioTypes.add(profile.audioType);
    });
    stack._handle=async(request,session)=>{
      if ((!handoffSent || !session.pairVerify.verified) &&
        (['SETUP','RECORD','SET_PARAMETER'].includes(request.method)||request.path.endsWith('/command')))return {status:403};
      if(request.method!=='TEARDOWN'||!session.pairVerify.verified)return handle(request,session);
      // CpStack handles TEARDOWN synchronously before returning its response promise.
      const event={codes:{},audioTypes:new Set()};
      teardown=event;
      try{
        const response=handle(request,session);
        if(event.audioTypes.size||Object.keys(event.codes).length){
          diagnostic('iPhone请求关闭有线CarPlay通道',JSON.stringify({audioTypes:[...event.audioTypes],...event.codes}));
        }
        return response;
      }finally{teardown=undefined;}
    };
    stack.deviceFilter=id=>{
      const normalized=value=>String(value).replace(/[:-]/g,'').toUpperCase();
      return typeof id==='string'&&/^(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}$/i.test(id)&&
        normalized(id)===normalized(bridge.phoneDeviceId)&&acceptAuthenticatedPeer(socket.remoteAddress);
    };
    let videoConfig;
    const configure = data=>send({type:'video-config',generation:gate.configure(data),data,width:settings.width,height:settings.height});
    stack.setAudioActive(false);
    stack.on('session-active',()=>{
      if(!stack.hasVerifiedSession||(active&&active!==stack)){socket.destroy();return;}
      active=stack;
      if(config.cluster)cluster.select(stack);
      peripheral.select(stack);
      if(!sessionEstablished){
        sessionEstablished=true;
        sessionStartedAt=Date.now();
        stage='awaiting-video';
        armDeadline();
        fallback.negotiationStarted();
        status('CarPlay会话已建立，等待视频');
      }
      for(const other of sessions)if(other!==stack)other.stop();
      if(videoConfig)configure(videoConfig);
      stack.setAudioActive(true);
    });
    stack.on('video-config',data=>{videoConfig=data;if(active===stack)configure(data);});
    stack.on('video-frame',data=>{
      if(active!==stack||!stack.hasVerifiedSession)return;
      receivedFrames++;
      if(!receivedVideo){
        receivedVideo=true;
        firstVideoAt=Date.now();
        stage='receiving-video';
        clearTimeout(deadline);
        fallback.videoStarted();
        diagnostic('有线视频首帧到达',JSON.stringify({elapsedMs:firstVideoAt-startedAt,
          sessionElapsedMs:firstVideoAt-sessionStartedAt,frameBytes:data.length,fps:config.main.fps}));
        status('正在接收CarPlay视频');send({type:'connected'});
      }
      gate.push(data,Number(process.hrtime.bigint()/1000n));
    });
    stack.on('error',()=>{if(active===stack){status('有线CarPlay会话异常');stop('session-error');}else socket.destroy();});
    stack.on('video-ended',()=>{
      if(stopping||!receivedVideo||active!==stack||videoRecovery)return;
      recoveryStartedAt=Date.now();
      stage='video-recovery';
      gate.recover('reconnect');
      status('视频通道正在重新连接');
      videoRecovery=setTimeout(()=>{status('视频通道恢复超时');stop('video-recovery-timeout');},8000);
    });
    const ended=reason=>{
      sessions.delete(stack);
      if(stopping||active!==stack)return;
      peripheral.select();
      active=undefined;
      if(!receivedVideo&&config.main.fps>60){fallback.failed();return;}
      status(receivedVideo?'有线CarPlay已断开':'iPhone结束连接，未收到视频，请重新启动接收');
      stop(reason);
    };
    stack.on('session-ended',()=>ended('iphone-session-ended'));
    stack.on('connection-closed',()=>ended('control-tcp-closed'));
    stack.on('host-ui-requested',()=>{if(active===stack)send({type:'show-settings'});});
    stack.attachSocket(socket);
  });
  listener.on('error',()=>{status('无法在iPhone USB网卡上启动接收');stop('tcp-listener-error');});
  listener.listen({host:scope.address,port:config.port},()=>{
    listening=true;
    send({type:'started',requested:settings.fps});
    const discoveryUsable=()=>{
      clearTimeout(discoveryStartup);
      discoveryReady=true;
      startSession();
    };
    // Publish on the dedicated USB interface before asking the phone to dial
    // back. Keep direct handoff usable if multicast is unavailable.
    discoveryStartup=setTimeout(discoveryUsable,1500);
    try{
      discovery=require('./usb-discovery.cjs').startDiscovery(scope,
        {deviceId:config.deviceId,pi:identity.pairingId,pk:identity.pkHex,btMac:usb.mac},
        bridge.phoneDeviceId,()=>!stopping&&!active,(name,metrics)=>{
          send({type:'diagnostic',status:'连接诊断：USB网络发现',detail:JSON.stringify({name,...metrics})});
        },acceptVerifiedPeer,discoveryUsable);
    }catch {send({type:'diagnostic',status:'连接诊断：USB网络发现未启动'});discoveryUsable();}
  });
  armDeadline();
  metrics=setInterval(()=>{
    gate.tick();
    cluster.tick();
    send({type:'metrics',requested:settings.fps,attempt:config.main.fps,receivedFps:receivedFrames});
    receivedFrames=0;
    if(++metricsTicks%10===0&&receivedVideo)send({type:'video-diagnostic',...gate.diagnostics()});
    if(metricsTicks%30===0&&sessionEstablished)reportAudioTransport();
    send({type:'position',positionMs:playing.position()});
  },1000);
}

process.on('message',msg=>{
  if(peripheral.handle(msg))return;
  if(msg?.command==='start')begin(msg.settings).catch(error=>{
    if(!stopping)status('有线CarPlay启动失败',/[\u4e00-\u9fff]/.test(error.message)?error.message:'');
    stop('startup-error');
  });
  if(msg?.command==='stop')stop('requested');
  cluster.command(msg);
  if(msg?.command==='video-ack')gate?.ack(msg);
  if(msg?.command==='video-recover')gate?.recover(msg.reason==='ipc-overflow'?'ipc-overflow':'transport-overflow');
  if(msg?.command==='request-keyframe')active?.forceMainKeyframe();
  if(msg?.command==='touch'&&active&&Number.isFinite(msg.x)&&Number.isFinite(msg.y)){
    const clamp=value=>Math.min(1,Math.max(0,value));
    active.sendTouches([{x:clamp(msg.x),y:clamp(msg.y),down:!!msg.down,id:0}]);
  }
  if(msg?.command==='media'&&Number.isInteger(msg.index)&&msg.index>=1&&msg.index<=5)active?.sendMedia(msg.index);
  if(msg?.command==='seek'&&playing&&Number.isFinite(msg.ms)&&playing.seek(msg.ms))accessory?.seek(Math.round(playing.state.positionMs));
  if(msg?.command==='mic'&&!stopping&&active?.hasVerifiedSession)micPacket(msg.id,msg.data,msg.samples);
  if(msg?.command==='audio'&&settings){
    settings.mediaVolume=msg.mediaVolume;
    settings.callVolume=msg.callVolume;
    for(const stack of sessions){
      stack.setStreamVolume(3,settings.mediaVolume,0);
      stack.setStreamVolume(4,settings.mediaVolume,0);
      stack.setStreamVolume(2,settings.callVolume,0);
    }
  }
});
process.on('disconnect',()=>stop('ipc-disconnected'));
process.on('uncaughtException',()=>{
  if(!stopping)status('有线CarPlay接收进程异常');
  stop('receiver-error');
});
