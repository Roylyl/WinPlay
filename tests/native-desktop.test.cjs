const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createVideoSurface } = require('../src/desktop.cjs');
const source = fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const excerpt = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

function fixture() {
  const pipe = [], events = [], actions = [], released = [];
  const context = {
    selfTest:false, closing:false, desktopStarted:false, desktopReady:false, desktopTimeout:0,
    modelReady:false, settings:{language:'zh-Hans',closeBehavior:'ask'}, nextVideoId:0,
    I18n:require('../src/ui/i18n.js'), app:{getLocale:()=> 'zh-CN',quit:()=>events.push('quit')},
    main:{desktopFocused:false,isDestroyed:()=>false,webContents:{id:9}},
    desktop:{send:value=>pipe.push(value)}, desktopUi:'video', resources:'resources', path, createVideoSurface,
    ipcMain:{on:(_,handler)=>context.onSettings=handler},
    setInterval:()=>({unref(){}}), clearTimeout(){}, startUpdateChecks:()=>events.push('updates'),
    checkAutomaticUsb:async()=>events.push('usb'), updateTray(){},save:next=>events.push(next.closeBehavior),
    peripheralInput:{snapshot:()=>({ready:true,epoch:2}),releaseSource:id=>released.push(id)},
    send:(type,body)=>actions.push([type,body]),sendSimulationMouseSettings:()=>events.push('simulation'),
    selectedDisplay:()=>({id:11}), displayPixels:()=>({x:-1920,y:0,width:1920,height:1080}),
    presentationSize:()=>({width:1280,height:720,strictPixels:false,fullScreen:false}),
    pendingVideoSettings:undefined,video:undefined, pendingFrames:[],lastConfig:undefined,
    stats:{},engine:undefined,log(){},command:msg=>events.push(msg.command),stop:()=>events.push('stop')
  };
  vm.createContext(context);
  vm.runInContext([
    excerpt('function restoreMain()', 'function updateTray()'),
    excerpt('function setMainFocus(', 'function createMain()'),
    excerpt('function nativeVideoLayout(', 'function applyVideoFrame('),
    excerpt('function handleInput(', "app.on('before-quit'")
  ].join('\n'),context);
  return {c:context,pipe,events,actions,released};
}

test('native settings wait for both processes and start automatic USB after the first accepted model',()=>{
  const {c,pipe,events,actions}=fixture();
  c.handleDesktopMessage({type:'ready'});
  assert.equal(actions.length,0);
  c.modelReady=true;c.initDesktop();
  assert.equal(actions[0][1].action.type,'init');
  const input={type:'settings',fields:{}};
  c.onSettings({sender:{id:9}},input);
  c.onSettings({sender:c.main.webContents},{type:'videoStop'});
  assert.equal(pipe.length,0);assert.equal(events.length,0);
  c.onSettings({sender:c.main.webContents},input);
  c.onSettings({sender:c.main.webContents},input);
  assert.equal(pipe.length,2);
  assert.deepEqual(events,['updates','usb']);
});

test('native tray close releases held input, persists only requested actions and can restore or quit',()=>{
  const {c,events,pipe,released}=fixture();
  c.handleDesktopMessage({type:'focus',focused:true});
  c.handleDesktopMessage({type:'closeMain',action:'cancel',remember:true});
  assert.equal(c.settings.closeBehavior,'ask');
  c.handleDesktopMessage({type:'closeMain',action:'minimize',remember:true});
  assert.equal(c.settings.closeBehavior,'minimize');
  assert.deepEqual(released,[9]);assert.equal(c.main.desktopFocused,false);
  c.restoreMain();
  assert.deepEqual(pipe.map(x=>x.type),['hide','restore']);
  c.handleDesktopMessage({type:'closeMain',action:'exit',remember:false});
  assert.deepEqual(events,['minimize','quit']);
});

test('a new WinUI surface receives graphics in order, shows once on first paint and ignores stale events',()=>{
  const {c,pipe,events,released}=fixture();
  c.createVideo();
  const id=c.video.id;
  const video=(type,fields={})=>c.handleDesktopMessage({type,id,...fields});
  const input=command=>video('videoInput',{message:{command}});
  assert.deepEqual([pipe[0].x,pipe[0].y,pipe[0].width,pipe[0].height],[-1600,180,1280,720]);
  c.lastConfig={type:'video-config',data:Buffer.from([1])};
  c.pendingFrames=[{type:'video-frame',data:Buffer.from([2,3])}];
  input('video-visible');
  video('videoReady');video('videoReady');
  assert.deepEqual(pipe.map(x=>x.event?.type||x.type),['videoOpen','peripheral-state','video-config','video-frame']);
  assert.equal(pipe[3].event.data,'AgM=');assert.equal(c.pendingFrames.length,0);
  input('video-visible');input('video-minimize');input('video-visible');input('video-ack');
  assert.deepEqual(pipe.slice(4).map(x=>x.type),['videoShow','videoMinimize']);
  assert.deepEqual(events,['simulation','video-ack']);
  video('videoFocus',{focused:true});assert.equal(c.video.isFocused(),true);
  video('videoFocus',{focused:false});assert.deepEqual(released,[-id]);
  c.video.destroy();c.createVideo();
  video('videoStop');video('videoReady');input('video-visible');
  assert.equal(c.videoReady,false);assert.equal(c.videoDecoded,false);assert.equal(events.includes('stop'),false);
  video('videoStop',{id:c.video.id});assert.equal(events.at(-1),'stop');
});
