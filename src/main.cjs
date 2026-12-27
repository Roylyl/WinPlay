const {app,BrowserWindow,ipcMain,screen,nativeTheme,dialog,shell,safeStorage,session,Tray,Menu}=require('electron');
const {fork,execFile}=require('node:child_process');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {SystemMedia}=require('./system-media.cjs');
const I18n=require('./ui/i18n.js');
const {Updates,AUTO_CHECK_INTERVAL_MS}=require('./updates.cjs');
const {PassiveReconnect}=require('./passive-reconnect.cjs');
const {retireReceiver}=require('./receiver-process.cjs');
const {createPeripheralInput}=require('./peripheral-input.cjs');
const {redactText,redactDiagnostics}=require('./diagnostic-redactor.cjs');
const {createCurrentNetworkReader}=require('./wlan-reader.cjs');
const {listUsbIphones,chooseUsbIphone}=require('./wired/iphone-target.cjs');
const {prepareWiredConnection,hasPendingNcmRecovery}=require('./wired/prepare.cjs');
app.commandLine.appendSwitch('disable-features','HardwareMediaKeyHandling,MediaSessionService');
const {resolveConnectionSettings,refreshLanParameters}=require('./connection-settings.cjs');
const {chooseCloseBehavior,validateCloseBehavior}=require('./close-behavior.cjs');
const {physicalDisplay,videoSize,dipVideoBounds,presentationSize}=require('./display-settings.cjs');
const windowSelfTest=process.argv.includes('--window-self-test'),selfTest=windowSelfTest||process.argv.includes('--self-test');
if(!selfTest&&!app.requestSingleInstanceLock()){app.quit();process.exit(0)}
app.on('second-instance',()=>restoreMain());
const appId='io.github.roylyl.winplay';
app.setName('WinPlay');app.setAppUserModelId(appId);app.setPath('userData',selfTest?fs.mkdtempSync(path.join(os.tmpdir(),'winplay-test-')):path.join(app.getPath('appData'),'WinPlay'));
const root=path.resolve(__dirname,'..'),uiRoot=path.join(__dirname,'ui');
const resources=app.isPackaged?process.resourcesPath:path.join(root,'resources');
const engineRoot=app.isPackaged?path.join(resources,'app.asar.unpacked'):root;
const validationDir=process.env.WINPLAY_TEST_OUTPUT||path.join(root,'docs/validation');
const native=app.isPackaged?path.join(resources,'native','WinPlay.Platform.exe'):path.join(root,'build/native/WinPlay.Platform.exe');
const readCurrentNetwork=createCurrentNetworkReader({nativePath:native});
const runtime=path.join(resources,'node/node.exe'),dataDir=path.join(app.getPath('userData'),'data');
const defaults={language:'system',resolutionMode:'preset',strictPixels:false,fullScreen:false,closeBehavior:'ask',autoReconnect:false,autoStartUsb:true,wheelAsKnob:true,wheelReverseVertical:false,wheelReverseHorizontal:false,simulationBackEnabled:true,connectionType:'wireless',wirelessMode:'hotspot',lanSsid:'',lanPassword:'',lanChannel:36,lanNetworkInterface:'',lanAccessPointMac:'',width:1280,height:720,fps:60,theme:'system',displayId:0,audioEnabled:true,mediaVolume:1,callVolume:1,inputDevice:'',outputDevice:'',ssid:'',password:'',channel:0,targetBluetooth:'',lastBluetooth:'',targetUsb:'',lastUsb:'',networkInterface:''};
let systemMedia,tray,updates,startController,nativeMonitorRead,nativeMonitorEpoch=0,nativeMonitors=[],updatePromptOpen=false,videoHidden=false;
let displaySaveRevision=0;
let wired={status:'idle',count:0},wiredScan,wiredPreparation,usbMonitor,autoUsbParent,wiredPhones=[];
const wiredPreparingMessage='正在准备有线CarPlay，请等本次准备完成后重试。';
const wiredRecoveryMessage='上次USB网卡准备未完成恢复，已暂停新的模式切换。重复确认信任无法恢复USB网卡。';
const wiredMuxMessage='Windows已识别iPhone，正在等待Apple设备服务重新列出手机。';
let videoClosePromptOpen=false,closePromptOpen=false,connectionEpoch=0,reconnecting=false;
let settings={...defaults},main,video,engine,lastConfig,pendingFrames=[],videoReady=false,videoSized=false,videoDecoded=false,pendingVideoSettings,videoPixelSize,videoDisplayId,videoSizingTimer,running=false,closing=false;let diagnostics=[],stats={requested:60,attempt:60,receivedFps:0,decodedFps:0};
function t(text){return I18n.translate(text,settings.language,app.getLocale())}
function dialogText(options){const o={...options};for(const key of ['title','message','detail','checkboxLabel'])if(typeof o[key]==='string')o[key]=t(o[key]);if(o.buttons)o.buttons=o.buttons.map(t);return o}
async function promptUpdate(){if(selfTest||closing||!main||main.isDestroyed()||updatePromptOpen||!updates?.shouldNotify())return;updatePromptOpen=true;updates.markNotified();try{const r=updates.state().release,download=r.installer||r.page,choice=await dialog.showMessageBox(main,dialogText({type:'info',title:'发现新版本',message:t('发现新版：'+r.version),buttons:[r.installer?'下载更新':'查看发行说明','稍后'],defaultId:1,cancelId:1,noLink:true}));if(choice.response===0&&!closing)await shell.openExternal(download)}finally{updatePromptOpen=false}}
function save(value=settings){fs.mkdirSync(dataDir,{recursive:true});const file=path.join(dataDir,'settings.dpapi');fs.writeFileSync(file+'.new',safeStorage.encryptString(JSON.stringify(value)));fs.renameSync(file+'.new',file)}
function load(){try{diagnostics=redactDiagnostics(JSON.parse(fs.readFileSync(path.join(dataDir,'diagnostics.json'),'utf8'))).slice(-1000)}catch{}try{const saved=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(dataDir,'settings.dpapi'))));settings={...defaults};for(const key of Object.keys(defaults))if(typeof saved[key]===typeof defaults[key])settings[key]=saved[key];save()}catch{}}
function send(type,payload={}){if(type==='now-playing')systemMedia?.update(payload.state,payload.artChanged);else if(type==='position')systemMedia?.position(payload.positionMs);else if(type==='stopped')systemMedia?.clear();if(main&&!main.isDestroyed())main.webContents.send('event',{type,...payload})}
let diagnosticWriteTimer,diagnosticAttempt='',diagnosticStarted=0;
function flushDiagnostics(){clearTimeout(diagnosticWriteTimer);diagnosticWriteTimer=undefined;try{fs.mkdirSync(dataDir,{recursive:true});fs.writeFileSync(path.join(dataDir,'diagnostics.json'),JSON.stringify(diagnostics))}catch{}}
let updateStartupTimer,updateIntervalTimer;
function checkAutomaticUpdate(notify=false){if(closing)return;updates.check({automatic:true,force:true}).then(value=>{if(notify&&value.automatic&&value.status==='发现新版本')promptUpdate().catch(()=>{})}).catch(()=>{})}
function startUpdateChecks(){updateStartupTimer=setTimeout(()=>{if(closing)return;checkAutomaticUpdate(true);updateIntervalTimer=setInterval(()=>checkAutomaticUpdate(false),AUTO_CHECK_INTERVAL_MS);updateIntervalTimer.unref?.()},5000);updateStartupTimer.unref?.()}
function log(status,detail='',diagnosticOnly=false){const entry={time:new Date().toISOString(),attempt:diagnosticAttempt||undefined,elapsedMs:diagnosticStarted?Date.now()-diagnosticStarted:undefined,status:redactText(status)||'应用状态',detail:redactText(detail)||''};diagnostics.push(entry);diagnostics=diagnostics.slice(-1000);if(!diagnosticWriteTimer)diagnosticWriteTimer=setTimeout(flushDiagnostics,250);send(diagnosticOnly||status.startsWith('连接诊断：')||status.startsWith('网络发现：')||['控制请求','流协商','控制命令','事件通道已连接','建立iAP网络链路','iAP网络数据通道已连接','视频接收端口已就绪','视频TCP通道已连接','音频运行统计','视频运行统计','网络接收端已就绪','网络控制连接已到达'].includes(status)?'diagnostic':'status',entry)}
function restoreMain(){if(!main||main.isDestroyed())return;main.setSkipTaskbar(false);main.restore();main.show();main.focus()}
function hideMain(){if(!main||main.isDestroyed())return;main.setSkipTaskbar(true);main.hide()}
function hideVideo(){if(!video||video.isDestroyed())return;videoHidden=true;video.setSkipTaskbar(true);video.hide()}
function minimizeVideo(){if(!video||video.isDestroyed())return;videoHidden=true;video.setSkipTaskbar(false);video.minimize()}
function restoreVideo(){if(!video||video.isDestroyed()||!videoSized||!videoDecoded)return;videoHidden=false;video.setSkipTaskbar(false);video.restore();video.show();video.focus()}
function updateTray(){tray?.setContextMenu(Menu.buildFromTemplate([{label:t('显示WinPlay'),click:restoreMain},{label:t('显示CarPlay'),enabled:!!video&&!video.isDestroyed(),click:restoreVideo},{type:'separator'},{label:t(running||passiveReconnect.active?'停止接收':'启动接收'),click:()=>{if(running||passiveReconnect.active){stop();log('接收已停止')}else if(!authExists())log('缺少认证文件','请先在关于页导入认证文件');else start().catch(e=>log('启动接收失败',e.message))}},{type:'separator'},{label:t('退出WinPlay'),click:()=>app.quit()}]))}
function createTray(){tray=new Tray(path.join(resources,'icons','winplay.ico'));tray.setToolTip('WinPlay');tray.on('click',restoreMain);tray.on('double-click',restoreMain);updateTray()}
// Give the Windows taskbar an explicit icon before the window becomes visible.
function createMain(){const icon=path.join(resources,'icons','winplay.ico');main=new BrowserWindow({width:900,height:650,minWidth:900,minHeight:560,show:false,backgroundColor:nativeTheme.shouldUseDarkColors?'#171717':'#ffffff',title:'WinPlay',autoHideMenuBar:true,icon,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});main.setAppDetails({appId,appIconPath:icon,appIconIndex:0});if(!selfTest)main.show();bindPeripheralWindow(main);main.loadFile(path.join(uiRoot,'index.html'));main.on('close',async event=>{if(closing)return;event.preventDefault();if(closePromptOpen)return;closePromptOpen=true;try{const choice=await chooseCloseBehavior(settings.closeBehavior,()=>dialog.showMessageBox(main,dialogText({type:'question',title:'关闭WinPlay',message:'关闭主窗口时要执行什么操作？',detail:'最小化到托盘会保持CarPlay连接；退出会停止接收。',buttons:['退出WinPlay','最小化到托盘','取消'],defaultId:1,cancelId:2,checkboxLabel:'不再提示',checkboxChecked:false,noLink:true})));if(choice.remember){settings.closeBehavior=choice.remember;save();send('close-behavior',{value:choice.remember})}if(choice.action==='minimize')hideMain();else if(choice.action==='exit')app.quit()}finally{closePromptOpen=false}});main.webContents.setWindowOpenHandler(()=>({action:'deny'}));main.webContents.on('will-navigate',e=>e.preventDefault())}
function selectedDisplay(config=settings){return screen.getAllDisplays().find(d=>d.id===config.displayId)||screen.getPrimaryDisplay()}
function nativeMonitorFailure(error,stderr,elapsedMs,reason='process-failed'){
 const detail={stage:'monitors',reason,elapsedMs:Math.max(0,Math.round(elapsedMs))};
 // Child-process messages include the executable path and command. Retain
 // only bounded diagnostic codes, never raw stderr or the user's paths.
 if(error){
  if(Number.isInteger(error.code))detail.exitCode=error.code;
  else if(typeof error.code==='string'&&/^(?:E[A-Z0-9_]{1,63})$/.test(error.code))detail.errorCode=error.code;
  if(typeof error.signal==='string'&&/^SIG[A-Z0-9]{1,16}$/.test(error.signal))detail.signal=error.signal;
  detail.killed=error.killed===true;
  detail.timedOut=detail.killed&&detail.signal==='SIGTERM'&&elapsedMs>=5000&&error.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
  const win32=/Windows错误码\s*=\s*(-?\d{1,10})(?!\d)/.exec(String(stderr||''));
  if(win32)detail.win32Error=Number(win32[1]);
 }
 return Error('Windows显示器枚举失败：'+JSON.stringify(detail));
}
function refreshNativeMonitors(){
 if(nativeMonitorRead)return nativeMonitorRead;
 const started=Date.now(),epoch=nativeMonitorEpoch;
 nativeMonitorRead=new Promise((resolve,reject)=>execFile(native,['monitors'],{windowsHide:true,timeout:5000},(error,out,err)=>{
  const fail=reason=>{nativeMonitors=[];reject(nativeMonitorFailure(error,err,Date.now()-started,reason))};
  if(error){fail('process-failed');return}
  if(epoch!==nativeMonitorEpoch){fail('display-changed');return}
  let result;try{result=JSON.parse(out)}catch{fail('invalid-json');return}
  if(!Array.isArray(result?.items)||!result.items.length||result.items.some(item=>!item||!['x','y','width','height'].every(key=>Number.isInteger(item[key]))||item.width<=0||item.height<=0)){fail('invalid-metrics');return}
  nativeMonitors=result.items;resolve();
 })).finally(()=>{nativeMonitorRead=undefined});
 return nativeMonitorRead;
}
function displayPixels(display){return physicalDisplay(display,rect=>screen.dipToScreenRect(null,rect),nativeMonitors)}
function displayCapabilities(){
 const items=screen.getAllDisplays().map(d=>{const p=displayPixels(d);return {id:d.id,label:d.label||`显示器${d.id}`,width:p.width,height:p.height,physicalPixelsAvailable:p.verified,scaleFactor:d.scaleFactor,internal:d.internal,refreshRate:d.displayFrequency,primary:d.id===screen.getPrimaryDisplay().id}});
 const selected=items.find(d=>d.id===selectedDisplay().id);
 if(!selected?.physicalPixelsAvailable&&(settings.strictPixels||settings.fullScreen)){
  const next={...settings,strictPixels:false,fullScreen:false};save(next);settings=next;
  log('已切换为普通适配显示','未能确认所选显示器的物理像素，已关闭严格显示和屏幕原生像素；读取恢复后可手动开启',true);
 }
 return {ok:true,items,settings:{strictPixels:settings.strictPixels,fullScreen:settings.fullScreen}};
}
async function refreshDisplayCapabilities(isCurrent=()=>true){
 await refreshNativeMonitors().catch(error=>log('显示器物理尺寸查询失败',error.message,true));
 if(!isCurrent())return;
 const result=displayCapabilities();send('display-capabilities',result);return result;
}
function applyVideoFrame(current,requested,callback){
 const handle=current.getNativeWindowHandle().readBigUInt64LE().toString();
 execFile(native,['window-frame',handle,String(requested.width),String(requested.height),requested.strictPixels?'strict':'fit'],{windowsHide:true,timeout:5000},callback);
}
function setVideoPixels(){
 if(!video||video.isDestroyed()||!videoPixelSize)return;
 const current=video,requested={...videoPixelSize};videoSized=false;
 current.setResizable(true);

 const handle=current.getNativeWindowHandle().readBigUInt64LE().toString();
 const fail=error=>{
  if(video!==current||current.isDestroyed())return;
  if(requested.strictPixels){log('画面窗口尺寸设置失败',error.message);stop();return}
  // Fitting needs Electron's logical client area only. A native helper failure
  // must not prevent the ordinary window from displaying a decoded frame.
  log('画面窗口使用普通适配尺寸','原生窗口尺寸处理不可用，已使用系统逻辑尺寸保持画面比例',true);
  current.setResizable(true);
  const scale=screen.getDisplayMatching(current.getBounds()).scaleFactor;
  current.setContentSize(Math.max(1,Math.round(requested.width/scale)),Math.max(1,Math.round(requested.height/scale)));
  current.setBounds(current.getBounds());
  const [width,height]=current.getContentSize();videoPixelSize={...requested,width:Math.round(width*scale),height:Math.round(height*scale)};
  current.webContents.send('event',{type:'video-viewport',...videoPixelSize});
  videoSized=true;alignVideoContent(current);
  if((!selfTest||windowSelfTest)&&videoDecoded&&!videoHidden){current.show();current.focus()}
 };
 execFile(native,['window-pixels',handle,String(requested.width),String(requested.height),requested.strictPixels?'strict':'fit'],{windowsHide:true,timeout:5000},error=>{
  if(video!==current||current.isDestroyed())return;
  if(error){fail(error);return}

  current.setResizable(!requested.strictPixels);
  // Win32 sizing updates the HWND, but Electron must also update its own frame
  // layout. Reapplying the bounds here avoids the first-show white non-client
  // margins that otherwise disappear only after the user moves the window.
  current.setBounds(current.getBounds());
  // Finalize the non-client frame after Electron restores the fixed style.
  // Keep this asynchronous: Win32 sends messages back to Electron's UI thread.
  applyVideoFrame(current,requested,(error,out)=>{
   if(video!==current||current.isDestroyed())return;
   if(error){fail(error);return}
   try{
    const actual=JSON.parse(out);current.videoBorderResult=actual.borderResult;if(!requested.strictPixels)videoPixelSize={...requested,width:actual.clientWidth,height:actual.clientHeight};
    if(requested.strictPixels&&(actual.clientWidth!==requested.width||actual.clientHeight!==requested.height))throw Error('窗口物理像素尺寸不一致，请关闭严格物理像素显示后重新连接；请求'+requested.width+'×'+requested.height+'，实际'+actual.clientWidth+'×'+actual.clientHeight);
    current.webContents.send('event',{type:'video-viewport',width:requested.strictPixels?requested.width:actual.clientWidth,height:requested.strictPixels?requested.height:actual.clientHeight,strictPixels:requested.strictPixels});

    videoSized=true;alignVideoContent(current);
    if((!selfTest||windowSelfTest)&&videoDecoded&&!videoHidden){current.show();current.focus()}
   }catch(error){fail(error)}
  });
 });
}
function alignVideoContent(current){
 if(video!==current||current.isDestroyed()||!videoSized||videoPixelSize?.strictPixels||current.isMinimized())return;
 const ratio=current.videoAspectRatio;if(!Number.isFinite(ratio)||ratio<=0)return;
 if(current.videoSizingNative===undefined){
  try{current.videoSizingNative=require(path.join(path.dirname(native),'WinPlay.WindowSizing.node'))}
  catch{current.videoSizingNative=null}
 }
 current.nativeClientSizing=!!current.videoSizingNative?.(current.getNativeWindowHandle(),ratio);
 if(!current.nativeClientSizing)current.setAspectRatio(ratio);
 const [width,height]=current.getContentSize(),work=screen.getDisplayMatching(current.getBounds()).workArea;
 const outer=current.getBounds(),caption=outer.height-height;
 const fittedWidth=Math.max(1,Math.min(width,Math.floor(height*ratio),work.width-(outer.width-width),Math.floor((work.height-caption)*ratio)));
 const fittedHeight=Math.max(1,Math.round(fittedWidth/ratio));
 if(Math.abs(width-fittedWidth)>1||Math.abs(height-fittedHeight)>1)current.setBounds({...outer,width:outer.width+fittedWidth-width,height:outer.height+fittedHeight-height});
}
function createVideo(config=pendingVideoSettings||settings){if(video&&!video.isDestroyed())return;const target=selectedDisplay(config),size=presentationSize(config,target,displayPixels(target)),bounds=dipVideoBounds(target,size);videoPixelSize=size;videoDisplayId=target.id;videoReady=false;videoSized=false;videoDecoded=false;videoHidden=false;
 video=new BrowserWindow({...bounds,resizable:false,maximizable:false,fullscreenable:false,frame:!size.fullScreen,thickFrame:true,roundedCorners:false,title:'WinPlay · CarPlay',icon:path.join(resources,'icons','winplay.ico'),show:false,backgroundColor:'#000000',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 bindPeripheralWindow(video);
 videoInputReady=false;
 video.videoAspectRatio=config.width/config.height;
 const current=video;
 let correctingFrame=false;
 function correctFixedFrame(){
  if(video!==current||current.isDestroyed()||!videoSized||!videoPixelSize?.strictPixels||current.isMinimized()||correctingFrame)return;
  correctingFrame=true;
  applyVideoFrame(current,videoPixelSize,error=>{
   correctingFrame=false;
   if(error&&video===current&&!current.isDestroyed())log('画面窗口边框刷新失败',error.message,true);
  });
 }
 video.on('restore',correctFixedFrame);video.on('moved',correctFixedFrame);
 video.on('resized',()=>{if(!current.nativeClientSizing)alignVideoContent(current)});

 updateTray();video.on('minimize',()=>{videoHidden=true});video.on('restore',()=>{videoHidden=false});video.setMenu(null);video.webContents.setVisualZoomLevelLimits(1,1);video.webContents.on('before-input-event',(event,input)=>{if(input.type==='keyDown'&&input.key==='Escape'){event.preventDefault();minimizeVideo()}if((input.control||input.meta)&&['+','-','=','0'].includes(input.key))event.preventDefault()});setVideoPixels();
 video.on('close',async event=>{if(closing||!(running||reconnecting))return;event.preventDefault();if(videoClosePromptOpen)return;videoClosePromptOpen=true;const current=video,epoch=connectionEpoch;try{const choice=await dialog.showMessageBox(current,dialogText({type:'question',title:'断开CarPlay',message:'您确定要断开与iPhone的连接吗？',detail:'断开后将关闭CarPlay画面，并停止接收。',buttons:['断开连接','取消'],defaultId:1,cancelId:1,noLink:true}));if(choice.response===0&&video===current&&!current.isDestroyed()&&connectionEpoch===epoch)stop()}catch(e){if(video===current&&!current.isDestroyed())log('断开确认无法显示',e.message)}finally{videoClosePromptOpen=false}});
 video.loadFile(path.join(uiRoot,'video.html'));video.on('closed',()=>{video=undefined;videoReady=false;videoSized=false;videoDecoded=false;updateTray();if((running||reconnecting)&&!closing)stop()});video.webContents.setWindowOpenHandler(()=>({action:'deny'}));video.webContents.on('will-navigate',e=>e.preventDefault());
 video.webContents.on('did-finish-load',()=>{videoReady=true;video.webContents.setZoomFactor(1);video.webContents.send('event',{type:'video-viewport',width:videoPixelSize.width,height:videoPixelSize.height,fullScreen:videoPixelSize.fullScreen,strictPixels:videoPixelSize.strictPixels});sendSimulationMouseSettings();video.webContents.send('event',{type:'peripheral-state',...peripheralInput.snapshot()});if(lastConfig)video.webContents.send('event',lastConfig);for(const frame of pendingFrames)video.webContents.send('event',frame);pendingFrames=[]})
}
function closeVideo(){resetVideoInput();videoReady=false;videoDecoded=false;pendingFrames=[];lastConfig=undefined;if(video&&!video.isDestroyed()){const win=video;video=undefined;win.destroy()}updateTray()}
function worker(connectionType){const entry=connectionType==='wired'?'src/wired/receiver.cjs':'build/engine/run.js';return fork(path.join(engineRoot,entry),[],{execPath:runtime,execArgv:[],windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced',env:{...process.env,WINPLAY_DATA:dataDir,WINPLAY_NATIVE:native,WINPLAY_RESOURCES:resources}})}
function updateWired(status,count=0,detail=''){
 const devices=wiredPhones.map(({key,name,suffix,DeviceID})=>({key,name,suffix,ready:Number.isSafeInteger(DeviceID)}));
 const next={status,count,detail,devices};
 if(JSON.stringify(next)===JSON.stringify(wired))return wired;
 wired=next;
 send('wired',{wired});
 return wired;
}
function wiredError(error){
 const message=String(error?.message||'');
 if(error?.code==='USB_MULTIPLE_IPHONES'||message.startsWith('Multiple USB iPhones'))return ['multiple','检测到多台iPhone，请选择要连接的USB设备。'];
 if(error?.code==='USB_IPHONE_NOT_FOUND')return ['not-found','所选iPhone未连接，请重新插线或选择其他USB设备。'];
 if(message.startsWith('No USB iPhone'))return ['not-found','Windows未检测到USB连接的iPhone，请检查数据线。'];
 if(error?.code==='USB_MUX_NOT_READY')return ['mux-pending',wiredMuxMessage];
 if(error?.code==='USB_NCM_RECOVERY_REQUIRED')return ['driver-required',wiredRecoveryMessage];
 if(error?.code==='USB_TRUST_REQUIRED'||error?.code==='USB_TRUST_SESSION_UNAVAILABLE')return ['error',message];
 if(error?.code==='USB_NCM_NOT_READY')return ['driver-required','iPhone已进入CarPlay模式，Windows未启动USB NCM网卡。请检查Apple设备驱动和Windows更新。'];
 if(error?.code==='USB_NCM_DEDICATED_UNAVAILABLE')return ['driver-required','iPhone未提供独立的CarPlay USB网卡，接收已停止。'];
 if(error?.code==='USB_NCM_APPROVAL_REQUIRED')return ['driver-required','Windows需要管理员批准，才能为这台iPhone准备USB网卡。请启动接收并确认Windows提示。'];
 if(error?.code==='USB_MODE_FAILED')return ['error','Apple驱动未能切换到CarPlay的USB配置。'];
 if(error?.code==='USB_APPLE_SERVICE_FAILED')return ['error',message];
 return ['error','无法匹配Windows的USB设备和Apple设备服务记录。'];
}
function refreshWired(){
 if(wiredScan)return wiredScan;
 wiredScan=listUsbIphones({waitForDevices:false,includePending:true}).then(phones=>{
  wiredPhones=phones;
  if(hasPendingNcmRecovery())return updateWired('driver-required',phones.length,wiredRecoveryMessage);
  if(!phones.some(phone=>Number.isSafeInteger(phone.DeviceID)))return updateWired('mux-pending',phones.length,wiredMuxMessage);
  return updateWired(phones.length===1?'ready':'multiple',phones.length);
 },error=>{
  wiredPhones=[];
  const [status,detail]=wiredError(error);
  return updateWired(status,0,detail);
 }).finally(()=>{wiredScan=undefined});
 return wiredScan;
}
async function checkAutomaticUsb(){
 if(closing||selfTest||running||wiredPreparation||settings.connectionType!=='wired'||wiredScan)return;
 await refreshWired();
 if(closing||running||settings.connectionType!=='wired'||!settings.autoStartUsb||wired.status==='driver-required')return;
 if(wired.status==='not-found'||wiredPhones.length&&!wiredPhones.some(phone=>phone.parentInstance===autoUsbParent))autoUsbParent=undefined;
 if(!wiredPhones.length)return;
 let target;
 try{target=chooseUsbIphone(wiredPhones,settings.targetUsb,settings.lastUsb)}
 catch{return}
 if(!Number.isSafeInteger(target.DeviceID)||autoUsbParent===target.parentInstance||!authExists())return;
 autoUsbParent=target.parentInstance;
 start({...settings},false,target).catch(()=>{});
}
function command(message){if(engine?.connected)engine.send(message)}
let videoInputReady=false,videoInputGeneration;
let microphoneStream;
const peripheralInput=createPeripheralInput({
 sendState:state=>{
  send('peripheral-state',state);
  if(videoReady&&video&&!video.isDestroyed())video.webContents.send('event',{type:'peripheral-state',...state});
 },
 sendResult:(source,result)=>{
  const contents=(source.kind==='video'?video:main)?.webContents;
  if(contents&&contents.id===source.id&&!contents.isDestroyed())contents.send('event',{type:'peripheral-result',...result});
 },
 reportRotation:(steps,epoch)=>send('knob-wheel-motion',{steps,epoch})
});
function bindPeripheralWindow(win){
 const contents=win.webContents;
 const id=contents.id;
 const release=()=>peripheralInput.releaseSource(id);
 for(const name of ['blur','hide','minimize','close','closed'])win.on(name,release);
 for(const name of ['did-start-loading','render-process-gone','destroyed'])contents.on(name,()=>{
  if(win===video)videoInputReady=false;
  release();
 });
}
function resetVideoInput(generation){
 videoInputReady=false;
 videoInputGeneration=generation;
 if(video&&!video.isDestroyed())peripheralInput.releaseSource(video.webContents.id);
}
function sendSimulationMouseSettings(){
 if(videoReady&&video&&!video.isDestroyed())video.webContents.send('event',{type:'simulation-mouse-settings',enabled:settings.wheelAsKnob,reverseVertical:settings.wheelReverseVertical,reverseHorizontal:settings.wheelReverseHorizontal,backEnabled:settings.simulationBackEnabled});
}
function handlePeripheralInput(sender,message){
 const fromVideo=sender===video?.webContents;
 const window=fromVideo?video:main;
 const disabledMapping=fromVideo&&(message.action==='rotate'&&!settings.wheelAsKnob||message.action==='back'&&!settings.simulationBackEnabled);
 peripheralInput.handle({
  id:sender.id,kind:fromVideo?'video':'main',
  focused:!!window?.isFocused()&&!disabledMapping,frameReady:!fromVideo||videoInputReady
 },message);
}
let sessionEstablished=false,videoRecovering=false,reconnectConfig,retiringReceiver;
function retire(proc){const retirement={proc,promise:retireReceiver(proc).then(()=>true,error=>{log('接收进程退出失败',error.message);return false})};retiringReceiver=retirement;return retirement.promise}
const passiveReconnect=new PassiveReconnect({attempt:async()=>{if(!settings.autoReconnect||closing||!reconnectConfig){passiveReconnect.cancel();return}log('连接诊断：自动重连开始');await start({...reconnectConfig,mediaVolume:settings.mediaVolume,callVolume:settings.callVolume,audioEnabled:settings.audioEnabled},true)},onWait:(seconds,attempt)=>{send('reconnect-wait',{seconds,attempt});log('无线连接已断开，等待自动重连','第'+attempt+'次尝试，将在'+seconds+'秒后检查网络和蓝牙。');updateTray()}});
function passiveDisconnect(){const retry=settings.autoReconnect&&!closing&&reconnectConfig&&reconnectConfig.connectionType!=='wired'&&(sessionEstablished||passiveReconnect.active);sessionEstablished=false;if(engine){const previous=engine;engine=undefined;retire(previous)}stopped();if(retry)passiveReconnect.retry()}
function stopped(){sendCluster({type:'cluster-ended'});running=false;videoRecovering=false;microphoneStream=undefined;peripheralInput.setWorker(undefined);pendingVideoSettings=undefined;updateTray();closeVideo();stats={...stats,receivedFps:0,decodedFps:0,decodedWidth:0,decodedHeight:0};send('stopped');send('metrics',stats)}
function stop(){passiveReconnect.cancel();sessionEstablished=false;reconnectConfig=undefined;connectionEpoch++;startController?.abort();startController=undefined;reconnecting=false;if(engine){const previous=engine;engine=undefined;retire(previous)}stopped()}
let instrument, clusterActive=false;
function sendCluster(message){
 if(instrument && !instrument.isDestroyed())instrument.webContents.send('cluster',message);
}
function openCluster(){
 if(instrument){instrument.restore();instrument.show();instrument.focus();return}
 const area=screen.getDisplayMatching(main.getBounds()).workArea;
 const width=Math.min(1000,area.width),height=Math.min(575,area.height);
 const win=instrument=new BrowserWindow({
  title:'WinPlay · iD8.5 仪表地图',width,height,minWidth:730,minHeight:415,
  backgroundColor:'#080e17',autoHideMenuBar:true,icon:path.join(resources,'icons','winplay.ico'),
  webPreferences:{preload:path.join(uiRoot,'cluster-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}
 });
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.webContents.on('render-process-gone',()=>win.destroy());
 win.on('closed',()=>{
  instrument=undefined;
  clusterActive=false;
  send('cluster-enabled',{enabled:false});
  if(engine?.clusterEnabled)command({command:'cluster-active',active:false});
 });
 win.loadFile(path.join(uiRoot,'cluster.html'),{query:{language:I18n.resolveLanguage(settings.language,app.getLocale())}});
}
ipcMain.on('cluster-input',(event,msg)=>{
 if(!instrument || event.sender!==instrument.webContents)return;
 if(msg.command==='cluster-active'){
  clusterActive=!!msg.active;
  if(engine&&!engine.clusterEnabled){
   if(clusterActive)sendCluster({type:'cluster-reconnect'});
   return;
  }
  command({command:'cluster-active',active:clusterActive});
 }else if(msg.command==='cluster-key'||msg.command==='cluster-ack')command(msg);
});
function handleEngineMessage(msg){
 if(['cluster-frame','cluster-config','cluster-ended','cluster-requested'].includes(msg.type)){
  if(clusterActive)sendCluster(msg);
  return;
 }
 if(msg.type==='status'){
  if(msg.status==='视频通道正在重新连接'){videoRecovering=true;resetVideoInput()}
  else if(msg.status==='正在接收CarPlay视频')videoRecovering=false;
  log(msg.status,msg.detail)
 }
 else if(msg.type==='diagnostic')log(msg.status,msg.detail,true)
 else if(msg.type==='audio-config'){const o=msg.opts||{};log('连接诊断：音频格式已协商',JSON.stringify({stream:msg.id,codec:o.codec,clockRate:o.clockRate,channels:o.channels,media:!!o.media}),true);send(msg.type,msg)}
 else if(msg.type==='peripheral-state')peripheralInput.updateWorkerState(engine,msg)
 else if(msg.type==='peripheral-result')peripheralInput.handleWorkerResult(engine,msg)
 else if(msg.type==='mic-open'){microphoneStream=msg.id;peripheralInput.updateMicState(engine,'waiting');send(msg.type,msg)}
 else if(msg.type==='mic-close'){
  if(msg.id===microphoneStream){
   microphoneStream=undefined;
   if(peripheralInput.snapshot().micState!=='error')peripheralInput.updateMicState(engine,'closed');
  }
  send(msg.type,msg);
 }
 else if(msg.type==='mic-state'){
  if(msg.state==='binding')microphoneStream=msg.id;
  if(msg.id===microphoneStream||microphoneStream===undefined&&msg.state==='error')
   peripheralInput.updateMicState(engine,msg.state==='ready'?'waiting':msg.state);
 }
 else if(msg.type==='video-config'){if(lastConfig?.generation!==msg.generation){pendingFrames=[];resetVideoInput(msg.generation)}lastConfig=msg;if(videoReady)video.webContents.send('event',msg)}
 else if(msg.type==='video-frame'){if(!running){command({command:'video-ack',frameId:msg.frameId,generation:msg.generation});return}try{createVideo()}catch(e){log('画面窗口尺寸设置失败',e.message);stop();return}if(msg.reset){pendingFrames=[];resetVideoInput(msg.generation)}if(videoReady)video.webContents.send('event',msg);else if(pendingFrames.length<16)pendingFrames.push(msg);else{pendingFrames=[];command({command:'video-recover',reason:'ipc-overflow'})}}
 else if(msg.type==='video-diagnostic'){const values={};for(const key of ['receivedFrames','receivedBytes','sentFrames','droppedFrames','backpressurePauses','recoveries','maxInFlight','maxInFlightBytes','inFlight','inFlightBytes','decoderQueueSize'])if(Number.isFinite(msg[key]))values[key]=msg[key];for(const key of ['waitingKeyframe','paused'])if(typeof msg[key]==='boolean')values[key]=msg[key];log('视频运行统计',JSON.stringify(values))}
 else if(msg.type==='connected'){sessionEstablished=true;reconnectConfig=engine?.connectionConfig;passiveReconnect.cancel();if(reconnectConfig?.connectionType!=='wired'){settings.lastBluetooth=engine?.selectedPhone||settings.targetBluetooth||settings.lastBluetooth;try{save()}catch(error){log('连接诊断：偏好保存失败',error.message,true)}}send(msg.type,msg)}
 else if(msg.type==='metrics'){stats={...stats,...msg};send('metrics',stats)}
 else if(msg.type==='stopped'){passiveDisconnect()}
 else if(msg.type==='show-settings')restoreMain()
 else send(msg.type,msg)
}
async function start(config={...settings},automatic=false,scannedTarget){
 if(running)return;if(!automatic){passiveReconnect.cancel();sessionEstablished=false;reconnectConfig=undefined}
 const target=selectedDisplay(config),size=videoSize(config,displayPixels(target));
 let resolved={...resolveConnectionSettings(config),width:size.width,height:size.height};
 const isWired=resolved.connectionType==='wired';
 if(isWired&&wiredPreparation)throw Error(wiredPreparingMessage);
 if(!isWired&&!resolved.targetBluetooth)resolved.targetBluetooth=settings.lastBluetooth;
 validateSettings(resolved,{network:resolved.wirelessMode!=='hotspot'});
 const ticket=++connectionEpoch;diagnosticStarted=Date.now();diagnosticAttempt=diagnosticStarted.toString(36)+'-'+ticket;running=true;send('starting');updateTray();log('连接诊断：启动请求',JSON.stringify({version:app.getVersion(),windows:os.release(),arch:process.arch,mode:isWired?'wired':resolved.wirelessMode,width:size.width,height:size.height,requestedFps:resolved.fps,automaticPhone:!(isWired?config.targetUsb:config.targetBluetooth),automaticReconnect:automatic,defaultOutput:!config.outputDevice,defaultInput:!config.inputDevice}),true);
 try{
  pendingVideoSettings={...config};const controller=new AbortController();startController=controller;
  if(retiringReceiver){const previous=retiringReceiver;if(!await previous.promise&&previous.proc.exitCode==null&&previous.proc.signalCode==null)throw Error('旧接收进程尚未退出，请稍后重新启动接收');if(retiringReceiver===previous)retiringReceiver=undefined;if(connectionEpoch!==ticket||!running)return}
  if(isWired){
   updateWired('detecting');
   log('正在准备有线CarPlay');
   try{
    const preparation=prepareWiredConnection({
     signal:controller.signal,target:scannedTarget,targetKey:config.targetUsb,lastKey:config.lastUsb,
     log:(stage,timing)=>{if(connectionEpoch===ticket)log('连接诊断：'+stage,JSON.stringify(timing),true)}
    });
    wiredPreparation=preparation;
    try{resolved.wiredUsb=await preparation}
    finally{if(wiredPreparation===preparation)wiredPreparation=undefined}
   }catch(error){
    if(connectionEpoch!==ticket||controller.signal.aborted)return;
    const [status,detail]=wiredError(error);
    updateWired(status,wiredPhones.length,detail);
    const code=typeof error.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(error.code)?error.code:undefined;
    log('连接诊断：有线准备失败',JSON.stringify({status,code,...error.diagnostic}),true);
    throw Error(detail);
   }
   if(connectionEpoch!==ticket||!running)return;
   autoUsbParent=resolved.wiredUsb.parentInstance;
   updateWired('ready',1);
  }else{
  let lastNetworkWait='';
  const networkDetail=result=>result.diagnostic?(typeof result.diagnostic==='string'?result.diagnostic:JSON.stringify(result.diagnostic)):result.code||'NETWORK_NOT_READY';
  const network=await require('./network-selection.cjs').waitForNetwork(resolved.wirelessMode,resolved.networkInterface,{signal:controller.signal,onWait:result=>{
   const detail=networkDetail(result);
   if(!lastNetworkWait)log('正在等待网络接口就绪');
   if(detail!==lastNetworkWait){lastNetworkWait=detail;log('网络发现：热点接口检查',detail)}
  }});
  if(connectionEpoch!==ticket||!running)return;
  if(network.diagnostic&&networkDetail(network)!==lastNetworkWait)log(resolved.wirelessMode==='hotspot'?'网络发现：热点接口检查':'网络发现：局域网接口检查',networkDetail(network));
  if(!network.ok)throw Error(network.error);
  resolved.networkInterface=network.name;
  if(resolved.wirelessMode==='lan'&&network.item?.wireless===false)send('lan-guide',{ssid:resolved.ssid});
  log('连接诊断：接口检查完成',JSON.stringify({mode:resolved.wirelessMode,ready:!!network.item?.ready,wireless:!!network.item?.wireless,physicalLan:!!network.item?.lan,activeHotspot:!!network.item?.activeHotspot,ipv4Available:!!network.item?.ipv4,ipv6Available:!!network.item?.ipv6}),true);
  if(resolved.wirelessMode==='hotspot'){
   const current=await readCurrentNetwork('hotspot',{snapshot:network,includePassword:true});
   if(connectionEpoch!==ticket||!running)return;
   if(current.hotspotState==='Off')throw Error('Windows移动热点未开启，请开启热点后重试');
   if(current.hotspotState==='InTransition')throw Error('Windows移动热点正在启动，请等待共享接口就绪');
   if(current.ok){
    const sameNetwork=current.ssid===resolved.ssid;
    resolved={...resolved,ssid:current.ssid,password:current.passwordRead&&typeof current.password==='string'?current.password:sameNetwork?resolved.password:'',...(Number.isInteger(current.channel)?{channel:current.channel}:{})};
   }
   log('网络发现：热点参数检查',current.ok?'已读取Windows移动热点配置':'未能读取Windows移动热点配置，使用手动配置');
   validateSettings(resolved);
  }else if(resolved.wirelessMode==='lan'&&network.item?.wireless){
   const current=await readCurrentNetwork('lan',{interfaceName:network.name,includePassword:true});
   if(connectionEpoch!==ticket||!running)return;
   if(current.ok&&current.interfaceName?.toLowerCase()===network.name.toLowerCase()&&current.ssid!==resolved.ssid)throw Error('当前Wi-Fi与配置不一致，请读取当前网络并重新确认共享密码');
   resolved=refreshLanParameters(resolved,current);
   if(current.ok&&current.ssid===resolved.ssid&&current.interfaceName?.toLowerCase()===network.name.toLowerCase()&&current.passwordRead&&typeof current.password==='string')resolved.password=current.password;
   log('网络发现：局域网参数检查',current.ok?'已读取所选Wi-Fi接口':'未能读取当前Wi-Fi，使用手动配置');
  }
  }
  startController=undefined;const proc=worker(resolved.connectionType);engine=proc;peripheralInput.setWorker(proc);proc.selectedUsb=resolved.wiredUsb?.key;proc.selectedPhone=resolved.targetBluetooth;proc.connectionConfig={...config,connectionType:resolved.connectionType,targetBluetooth:resolved.targetBluetooth};
  proc.on('message',msg=>{if(engine===proc)handleEngineMessage(msg)});
  proc.on('exit',(code,signal)=>{if(engine!==proc)return;engine=undefined;log('连接诊断：接收进程退出',JSON.stringify({code,signal,sessionEstablished,videoDecoded}),true);if(running)log(code||signal?'接收进程异常退出':'接收已结束');passiveDisconnect()});
  proc.on('error',error=>{if(engine!==proc)return;log('连接诊断：接收进程启动失败',JSON.stringify({code:error.code,errno:error.errno}),true);log('接收进程无法启动');passiveDisconnect()});
  proc.clusterEnabled=!!instrument;
  proc.send({command:'start',settings:{...resolved,clusterEnabled:proc.clusterEnabled}});
  if(clusterActive)proc.send({command:'cluster-active',active:true});
 }catch(e){if(connectionEpoch!==ticket)return;startController=undefined;log('启动接收失败',e.message);stopped();throw e}
}
function validateSettings(s,{network=true}={}){if(![30,60,90,120].includes(s.fps))throw new Error('帧率必须为30、60、90或120');if(!Number.isInteger(s.width)||!Number.isInteger(s.height)||s.width<320||s.height<200||s.width%2||s.height%2)throw new Error('请填写不超过所选屏幕物理分辨率的偶数像素尺寸');if(s.connectionType==='wired')return;if(s.wirelessMode==='lan'&&s.accessPointMac&&!/^[\da-f]{2}(:[\da-f]{2}){5}$/i.test(s.accessPointMac.trim()))throw new Error('接入点BSSID格式无效');if(network&&(!s.ssid.trim()||Buffer.byteLength(s.ssid)>32||s.ssid.includes('\0')))throw new Error('请填写当前无线模式的实际Wi-Fi名称，最多32字节');if(network&&(s.password.length<8||s.password.length>63||s.password.includes('\0')))throw new Error('Wi-Fi共享密码必须为8—63位；本版不支持企业或网页登录凭据');if(!/^[\da-f]{2}(:[\da-f]{2}){5}$/i.test(s.targetBluetooth))throw new Error('请选择已配对的iPhone');if(network&&(!Number.isInteger(s.channel)||s.channel<(s.wirelessMode==='hotspot'?0:1)||s.channel>196))throw new Error(s.wirelessMode==='hotspot'?'热点信道必须为0—196，0表示自动':'Wi-Fi信道必须为1—196')}
function checkSender(event){const windows=[main,video].filter(Boolean);if(!windows.some(w=>!w.isDestroyed()&&w.webContents.id===event.sender.id))throw new Error('IPC来源无效')}
function authExists(){return ['identity.pk8.dpapi','certificate.p7b.dpapi'].every(n=>fs.existsSync(path.join(dataDir,'authentication',n)))||['identity.pk8','certificate.p7b'].every(n=>fs.existsSync(path.join(resources,'authentication',n)))}
ipcMain.handle('call',async(event,op,arg)=>{checkSender(event);try{switch(op){
 case 'state':return {ok:true,clusterEnabled:!!instrument,settings,wired,version:app.getVersion(),locale:app.getLocale(),architecture:process.arch,updates:updates?.state(),running:running||passiveReconnect.active,connected:running&&sessionEstablished&&!videoRecovering,recoveringVideo:running&&videoRecovering,peripheral:peripheralInput.snapshot(),dark:nativeTheme.shouldUseDarkColors,auth:authExists(),stats,diagnostics};
 case 'wired-devices':return {ok:true,wired:await refreshWired()};
 case 'save':{const displayChange=['width','height','fullScreen','strictPixels','resolutionMode','displayId'].some(key=>Object.hasOwn(arg,key));const revision=displayChange?++displaySaveRevision:displaySaveRevision;if(arg.strictPixels===true||arg.fullScreen===true){await refreshDisplayCapabilities(()=>revision===displaySaveRevision);if(revision!==displaySaveRevision)return {ok:false,code:'display-save-superseded'};}if(Object.hasOwn(arg,'closeBehavior'))validateCloseBehavior(arg.closeBehavior);const allowed=Object.keys(defaults);const next={...settings};for(const key of allowed)if(Object.hasOwn(arg,key)&&typeof arg[key]===typeof defaults[key])next[key]=arg[key];if(!['system','zh-Hans','zh-Hant','en'].includes(next.language))throw Error('语言无效');if(!['system','light','dark'].includes(next.theme))throw new Error('主题无效');next.mediaVolume=Math.max(0,Math.min(1,next.mediaVolume));next.callVolume=Math.max(0,Math.min(1,next.callVolume));if(next.targetUsb&&!/^[a-f0-9]{64}$/.test(next.targetUsb))throw Error('USB设备选择无效');if(!['wireless','wired'].includes(next.connectionType))throw new Error('连接方式无效');if(!['hotspot','lan'].includes(next.wirelessMode))throw new Error('无线模式无效');if(displayChange){const physical=displayPixels(selectedDisplay(next));if(!physical.verified&&arg.strictPixels!==true&&arg.fullScreen!==true){next.strictPixels=false;next.fullScreen=false}videoSize(next,physical);}const languageChanged=next.language!==settings.language,mouseSettingsChanged=['wheelAsKnob','wheelReverseVertical','wheelReverseHorizontal','simulationBackEnabled'].some(key=>next[key]!==settings[key]);save(next);settings=next;if(mouseSettingsChanged)sendSimulationMouseSettings();if(!settings.autoReconnect&&passiveReconnect.active){passiveReconnect.cancel();if(!running)stopped()}if(languageChanged){updateTray();sendCluster({type:'language',language:I18n.resolveLanguage(settings.language,app.getLocale())});send('language',{language:settings.language,locale:app.getLocale()})}nativeTheme.themeSource=settings.theme;send('appearance',{dark:nativeTheme.shouldUseDarkColors});command({command:'audio',mediaVolume:settings.mediaVolume,callVolume:settings.callVolume});send('audio-enabled',{enabled:settings.audioEnabled});if(!running)send('audio-devices',{inputDevice:settings.inputDevice,outputDevice:settings.outputDevice});return {ok:true,settings:{strictPixels:settings.strictPixels,fullScreen:settings.fullScreen}};}
 case 'start':if(!authExists())throw new Error('请先在关于页导入有使用权限的配套认证材料');await start();return {ok:true};
 case 'restart':{if(wiredPreparation||(startController&&pendingVideoSettings?.connectionType==='wired'))throw Error(wiredPreparingMessage);if(!authExists())throw Error('请先导入认证文件');const target=selectedDisplay(),size=videoSize(settings,displayPixels(target));validateSettings({...resolveConnectionSettings(settings),width:size.width,height:size.height,targetBluetooth:settings.targetBluetooth||settings.lastBluetooth},{network:settings.wirelessMode!=='hotspot'});const snapshot={...settings};stop();const ticket=connectionEpoch+1;await start(snapshot);if(connectionEpoch!==ticket)return {ok:false,error:'重新连接已取消'};return {ok:true};}
 case 'set-cluster':
  if(arg===true)openCluster();
  else instrument?.destroy();
  return {ok:true,enabled:!!instrument};
 case 'show-video':if(!video||video.isDestroyed())throw Error('画面窗口尚未创建');if(!videoSized||!videoDecoded)throw Error('正在准备画面窗口');restoreVideo();return {ok:true};
 case 'open-auth':{const dir=path.join(dataDir,'authentication');fs.mkdirSync(dir,{recursive:true});const error=await shell.openPath(dir);if(error)throw Error(error);return {ok:true};}
 case 'open-log':{const file=path.join(dataDir,'diagnostics.json');fs.writeFileSync(file,JSON.stringify(redactDiagnostics(diagnostics)));const error=await shell.openPath(file);if(error)throw Error(error);return {ok:true};}
 case 'settings-location':await shell.openExternal('ms-settings:privacy-location');return {ok:true};
 case 'read-current-network':{
  let interfaceName;
  if(arg?.mode==='lan'){
   const {listNetworks,resolveNetworkSelection}=require('./network-selection.cjs'),snapshot=await listNetworks({mode:'lan'}),selection=resolveNetworkSelection('lan',settings.lanNetworkInterface,snapshot);
   if(!selection.ok)return {ok:false,code:selection.code,error:selection.error};
   const item=snapshot.items.find(item=>item.name===selection.name);
   if(!item?.wireless)return {ok:false,code:'LAN_ETHERNET_CREDENTIALS',error:'电脑通过网线连接，无法读取路由器的Wi-Fi名称和密码。请填写iPhone要连接的Wi-Fi名称和密码，启动后在手机上加入该Wi-Fi。'};
   interfaceName=selection.name;
  }
  return await readCurrentNetwork(arg?.mode,{interfaceName,includePassword:true});
 }
 case 'check-updates':await updates.check();if(updates.state().status==='发现新版本')promptUpdate().catch(()=>{});return {ok:true,updates:updates.state()};
 case 'set-automatic-updates':if(typeof arg?.enabled!=='boolean')throw Error('更新选项无效');updates.setAutomatic(arg.enabled).then(value=>{if(arg.enabled&&value.automatic&&value.status==='发现新版本')promptUpdate().catch(()=>{})}).catch(()=>{});return {ok:true,updates:updates.state()};
 case 'open-release':await shell.openExternal(updates.releaseUrl());return {ok:true};
 case 'download-update':{const url=updates.state().release?.installer;if(!url)throw Error('暂无适合当前架构的安装包，请查看发行说明');await shell.openExternal(url);return {ok:true};}
 case 'open-project':await shell.openExternal('https://github.com/Roylyl/WinPlay');return {ok:true};
 case 'open-donation-paypal':await shell.openExternal('https://paypal.me/RoyRoylyl');return {ok:true};
 case 'stop':stop();log('接收已停止');return {ok:true};
 case 'displays':return await refreshDisplayCapabilities();
 case 'networks':{const mode=arg?.mode==='lan'?'lan':'hotspot',name=mode==='lan'?settings.lanNetworkInterface:settings.networkInterface,{listNetworks,networkGuidance}=require('./network-selection.cjs'),snapshot=await listNetworks({mode});return {...snapshot,mode,...networkGuidance(mode,name,snapshot)};}
 case 'settings-network':await shell.openExternal('ms-settings:network-status');return {ok:true};
 case 'bluetooth':return await new Promise(resolve=>execFile(native,['list'],{windowsHide:true,timeout:15000},(error,out,err)=>{if(error)return resolve({ok:false,error:err||'蓝牙设备枚举失败'});try{resolve({ok:true,...JSON.parse(out)})}catch{resolve({ok:false,error:'蓝牙枚举响应无效'})}}));
 case 'settings-hotspot':await shell.openExternal('ms-settings:network-mobilehotspot');return {ok:true};
 case 'settings-bluetooth':await shell.openExternal('ms-settings:bluetooth');return {ok:true};
 case 'import-auth':{if(running)throw new Error('请先停止接收再导入认证材料');const selection=await dialog.showOpenDialog(main,{title:t('选择identity.pk8与certificate.p7b'),filters:[{name:t('认证文件'),extensions:['pk8','p7b']}],properties:['openFile','multiSelections']});if(selection.canceled)return {ok:false,error:'已取消导入'};const keys=selection.filePaths.filter(file=>path.extname(file).toLowerCase()==='.pk8'),certs=selection.filePaths.filter(file=>path.extname(file).toLowerCase()==='.p7b');if(keys.length!==1||certs.length!==1)throw Error('请选择一个identity.pk8和一个certificate.p7b');const key={filePaths:keys},cert={filePaths:certs};const keyBytes=fs.readFileSync(key.filePaths[0]),certBytes=fs.readFileSync(cert.filePaths[0]);if(keyBytes.length>16384||certBytes.length>1024*1024)throw new Error('认证文件大小不合理');return await new Promise(resolve=>{const p=worker();const timer=setTimeout(()=>{p.kill();resolve({ok:false,error:'认证导入超时'})},15000);p.on('message',m=>{if(m.type==='auth-imported'){clearTimeout(timer);resolve({ok:true})}if(m.type==='status'){clearTimeout(timer);resolve({ok:false,error:m.status})}});p.on('error',()=>{clearTimeout(timer);resolve({ok:false,error:'认证导入进程无法启动'})});p.send({command:'import-auth',key:keyBytes,cert:certBytes})});}
 case 'export-diagnostics':{const destination=await dialog.showSaveDialog(main,{title:t('导出日志'),defaultPath:'WinPlay-'+app.getVersion()+'-diagnostics.json',filters:[{name:'JSON',extensions:['json']}]});if(destination.canceled)return {ok:false,error:'已取消导出'};fs.writeFileSync(destination.filePath,JSON.stringify({version:app.getVersion(),platform:process.platform,metrics:stats,authenticationImported:authExists(),messages:redactDiagnostics(diagnostics)},null,2));return {ok:true};}
 default:throw new Error('未知操作');}}catch(e){return {ok:false,error:e.message,...(e.code==='physical-pixels-unavailable'?{code:e.code}:{})}}});
const testInputs=[];
ipcMain.on('input',(event,msg)=>{checkSender(event);if(selfTest&&msg.command==='touch')testInputs.push(msg);const allowed=['touch','media','seek','mic','video-ack','video-recover','request-keyframe'];if(allowed.includes(msg.command))command(msg);if(msg.command==='siri'||msg.command==='knob')handlePeripheralInput(event.sender,msg);
 if(msg.command==='video-input-ready'&&event.sender===video?.webContents&&Number.isSafeInteger(msg.generation)&&msg.generation===videoInputGeneration)videoInputReady=true;
 if(msg.command==='mic-state'&&event.sender===main?.webContents&&microphoneStream!==undefined&&msg.id===microphoneStream&&['capturing','error'].includes(msg.status))peripheralInput.updateMicState(engine,msg.status);
 if(msg.command==='decoded'){stats.decodedFps=msg.fps;stats.decodedWidth=msg.width;stats.decodedHeight=msg.height;send('metrics',stats)}if(msg.command==='video-size'&&video&&!video.isDestroyed()&&Number.isInteger(msg.width)&&Number.isInteger(msg.height)&&msg.width>=1&&msg.height>=1&&msg.width<=16384&&msg.height<=16384){video.videoAspectRatio=msg.width/msg.height;if(!videoPixelSize?.strictPixels){alignVideoContent(video)}}if(msg.command==='video-visible'&&video&&!video.isDestroyed()&&event.sender===video.webContents){
 if(!videoDecoded){
  const {width,height}=msg;
  const dimensions=Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width<=16384&&height<=16384?{width,height}:{};
  log('连接诊断：画面首帧已绘制',JSON.stringify(dimensions),true);
  if(engine?.selectedUsb&&settings.lastUsb!==engine.selectedUsb){settings.lastUsb=engine.selectedUsb;try{save()}catch(error){log('连接诊断：偏好保存失败',error.message,true)}}
 }
 videoDecoded=true;
 if((!selfTest||windowSelfTest)&&videoSized&&!videoHidden){video.show();video.focus()}
}if(msg.command==='video-minimize'&&video&&!video.isDestroyed())minimizeVideo();if(msg.command==='video-close'&&video&&!video.isDestroyed())video.close();if(msg.command==='video-recovery'&&event.sender===video?.webContents){resetVideoInput(videoInputGeneration);log('视频解码恢复',String(msg.reason).slice(0,200))}if(msg.command==='decode-error'){log('视频解码失败',msg.reason);stop()}if(msg.command==='audio-diagnostic')log('音频运行统计',String(msg.reason).slice(0,800));if(msg.command==='audio-error')log('音频处理需要检查',String(msg.reason).slice(0,200),msg.source==='microphone')});
app.on('before-quit',()=>{closing=true;clearTimeout(updateStartupTimer);clearInterval(updateIntervalTimer);clearInterval(usbMonitor);stop();systemMedia?.close();tray?.destroy();tray=undefined;flushDiagnostics()});
app.whenReady().then(async()=>{fs.mkdirSync(dataDir,{recursive:true});load();await refreshDisplayCapabilities();if(windowSelfTest){runWindowSelfTest().catch(error=>{fs.mkdirSync(validationDir,{recursive:true});fs.writeFileSync(path.join(validationDir,'window-failure.txt'),error.stack);closing=true;app.exit(1)});return}if(selfTest)settings.language='zh-Hans';updates=new Updates({version:app.getVersion(),dataDir,onChange:value=>send('updates',{updates:value})});nativeTheme.themeSource=settings.theme;session.defaultSession.setPermissionRequestHandler((wc,permission,cb)=>cb(wc.id===main?.webContents.id&&permission==='media'));session.defaultSession.setPermissionCheckHandler((wc,permission)=>wc?.id===main?.webContents.id&&permission==='media');nativeTheme.on('updated',()=>send('appearance',{dark:nativeTheme.shouldUseDarkColors}));const displayChanged=()=>{++nativeMonitorEpoch;nativeMonitors=[];clearTimeout(videoSizingTimer);videoSizingTimer=setTimeout(async()=>{try{await refreshDisplayCapabilities();if(!video||video.isDestroyed())return;const target=screen.getAllDisplays().find(d=>d.id===videoDisplayId);if(!target)throw Error('显示器已断开');videoPixelSize=presentationSize(pendingVideoSettings||settings,target,displayPixels(target));video.setBounds(dipVideoBounds(target,videoPixelSize));setVideoPixels()}catch(e){log('显示器配置已变化',e.message);stop()}},200)};screen.on('display-metrics-changed',displayChanged);screen.on('display-added',displayChanged);screen.on('display-removed',()=>{if(video&&!video.isDestroyed()&&!screen.getAllDisplays().some(d=>d.id===videoDisplayId)){log('显示器已断开，请重新选择显示位置');stop()}displayChanged()});createMain();createTray();if(!selfTest){usbMonitor=setInterval(checkAutomaticUsb,1500);usbMonitor.unref()}if(!selfTest)main.webContents.once('did-finish-load',startUpdateChecks);systemMedia=new SystemMedia(path.join(app.isPackaged?path.join(resources,'native'):path.join(root,'build/native'),'WinPlay.Media.exe'),m=>{if(['media','seek'].includes(m.command))command(m)},reason=>log('系统媒体同步失败',reason,true));if(selfTest)main.webContents.once('did-finish-load',()=>runSelfTest().catch(e=>{fs.mkdirSync(validationDir,{recursive:true});fs.writeFileSync(path.join(validationDir,'electron-failure.txt'),e.stack);app.exit(1)}))});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function runWindowSelfTest(){
 const result={kind:'targeted Windows taskbar minimize check',electron:process.versions.electron,checks:[]};
 const metrics=current=>new Promise((resolve,reject)=>execFile(native,['window-metrics',current.getNativeWindowHandle().readBigUInt64LE().toString()],{windowsHide:true,timeout:5000},(error,out)=>{if(error)return reject(error);try{resolve(JSON.parse(out))}catch(error){reject(error)}}));
 const check=(name,passed,detail='')=>{result.checks.push({name,passed,detail});fs.mkdirSync(validationDir,{recursive:true});fs.writeFileSync(path.join(validationDir,'window-smoke.json'),JSON.stringify(result,null,2));if(!passed)throw Error(name+': '+detail)};
 try{
  for(const displayMode of (process.argv.includes('--fixed-window-only')?['fit']:['native','strict','fit'])){
   const fullScreen=displayMode==='native',strictPixels=displayMode==='strict';
   const mode=displayMode+' window';running=true;
   createVideo({...settings,fullScreen,strictPixels,width:1280,height:720});
   const current=video;for(let attempt=0;attempt<50&&(!videoReady||!videoSized);attempt++)await delay(100);
   check(mode+' becomes ready',video===current&&videoReady&&videoSized&&videoPixelSize.fullScreen===fullScreen);
   check(mode+' stays hidden before a decoded frame',!current.isVisible()&&!videoDecoded);
   restoreVideo();check(mode+' cannot restore before a decoded frame',!current.isVisible());
   await current.webContents.executeJavaScript("winplay.input({command:'video-visible'})");for(let attempt=0;attempt<20&&!current.isVisible();attempt++)await delay(100);
   check(mode+' displays after the first decoded frame',current.isVisible()&&videoDecoded,JSON.stringify({visible:current.isVisible(),videoDecoded,videoSized,videoHidden,minimized:current.isMinimized()}));
   const initialFrame=await metrics(current);
   const physicalViewport=await current.webContents.executeJavaScript(`({width:document.getElementById('screen').getBoundingClientRect().width*devicePixelRatio,height:document.getElementById('screen').getBoundingClientRect().height*devicePixelRatio})`);
   check(mode+' video viewport matches physical client area',Math.abs(physicalViewport.width-initialFrame.clientWidth)<(videoPixelSize.strictPixels?.1:2)&&Math.abs(physicalViewport.height-initialFrame.clientHeight)<(videoPixelSize.strictPixels?.1:2),JSON.stringify({initialFrame,physicalViewport}));
   check(mode+' initial DWM outline is suppressed where supported',current.videoBorderResult===0||Number(os.release().split('.')[2])<22000,String(current.videoBorderResult));
   check(mode+' resize policy matches pixel mode',current.isResizable()===!videoPixelSize.strictPixels);
   if(!videoPixelSize.strictPixels){const before=current.getContentSize();current.setContentSize(Math.round(before[0]*.8),Math.round(before[1]*.65));const untouched=current.getContentSize();await delay(150);check(mode+' resize does not trigger asynchronous size feedback',JSON.stringify(current.getContentSize())===JSON.stringify(untouched));alignVideoContent(current);await delay(100);const fitted=await current.webContents.executeJavaScript(`(()=>{canvas.width=1280;canvas.height=720;updateFit();const {width,height}=canvas.getBoundingClientRect();return {width,height,innerWidth,innerHeight,fit:canvas.style.objectFit}})()`);check(mode+' resized canvas follows client area',Math.abs(fitted.width-fitted.innerWidth)<1&&Math.abs(fitted.height-fitted.innerHeight)<1&&fitted.width<before[0],JSON.stringify(fitted));check(mode+' client ratio follows video without side bars',fitted.fit==='cover',JSON.stringify(fitted));current.setContentSize(...before);await delay(100)}
   if(!videoPixelSize.strictPixels){
    check(mode+' uses native client sizing',current.nativeClientSizing);
    const before=await metrics(current),original=current.getPosition();
    // Move the HWND without resizing. Electron setPosition goes through
    // setBounds and independently rounds the size on fractional DPI.
    const moveOnly=`$ErrorActionPreference='Stop'
    Add-Type 'using System; using System.Runtime.InteropServices;
      public static class WindowMoveTest {
       [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
       [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
       [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
       [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
       [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
       [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
       [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
       [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
       [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr window,uint message,IntPtr wparam,IntPtr lparam);
       [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
       [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
      }'
    $window=[IntPtr][long]$env:WINPLAY_TEST_WINDOW
    $null=[WindowMoveTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
    $rect=New-Object WindowMoveTest+Rect
    if(![WindowMoveTest]::GetWindowRect($window,[ref]$rect)){exit 1}
    $client=New-Object WindowMoveTest+Rect
    if(![WindowMoveTest]::GetClientRect($window,[ref]$client)){exit 2}
    $point=New-Object WindowMoveTest+Point
    $cursor=New-Object WindowMoveTest+Point
    $null=[WindowMoveTest]::GetCursorPos([ref]$cursor)
    $found=$false
    foreach($inset in 1..20){
     $point.x=$rect.right-$inset
     $point.y=$rect.top+120
     if([WindowMoveTest]::WindowFromPoint($point) -ne $window){continue}
     $packed=[IntPtr](($point.x -band 65535) -bor (($point.y -band 65535) -shl 16))
     if([WindowMoveTest]::SendMessageW($window,0x84,[IntPtr]::Zero,$packed) -eq [IntPtr]11){$found=$true;break}
    }
    if(!$found){throw 'Test window right resize edge was not accessible'}
    try {
     $null=[WindowMoveTest]::SetCursorPos($point.x,$point.y)
     Start-Sleep -Milliseconds 80
     [WindowMoveTest]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
     $samples=0
     foreach($step in 1..8){
      $null=[WindowMoveTest]::SetCursorPos(($point.x-$step*12),$point.y)
      Start-Sleep -Milliseconds 65
      $sample=New-Object WindowMoveTest+Rect
      if(![WindowMoveTest]::GetClientRect($window,[ref]$sample)){throw 'Resize client measurement failed'}
      if($sample.right -eq $client.right -and $sample.bottom -eq $client.bottom){continue}
      $samples++
      if([Math]::Abs($sample.right-$sample.bottom*16/9) -gt 2){throw ('Client ratio changed during drag: '+$sample.right+'x'+$sample.bottom)}
     }
     if($samples -lt 4 -or $sample.right -ge $client.right-20){throw 'Test drag did not produce enough resized samples'}
    } finally {
     [WindowMoveTest]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
     $null=[WindowMoveTest]::SetCursorPos($cursor.x,$cursor.y)
    }
    Start-Sleep -Milliseconds 120
    $null=[WindowMoveTest]::SetWindowPos($window,[IntPtr]::Zero,$rect.left,$rect.top,($rect.right-$rect.left),($rect.bottom-$rect.top),0x414)
    for($i=1;$i -le 10;$i++){
     if(![WindowMoveTest]::SetWindowPos($window,[IntPtr]::Zero,($rect.left+3*$i),($rect.top+2*$i),0,0,0x15)){exit 1}
     Start-Sleep -Milliseconds 35
    }`;
    await new Promise((resolve,reject)=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',moveOnly],{windowsHide:true,timeout:5000,env:{...process.env,WINPLAY_TEST_WINDOW:current.getNativeWindowHandle().readBigUInt64LE().toString()}},error=>error?reject(error):resolve()));
    const moved=await metrics(current);
    check(mode+' moving preserves dimensions',JSON.stringify(current.getPosition())!==JSON.stringify(original)&&before.clientWidth===moved.clientWidth&&before.clientHeight===moved.clientHeight,JSON.stringify({before,moved}));
   }
   const skipRequests=[],setSkipTaskbar=current.setSkipTaskbar.bind(current);
   current.setSkipTaskbar=value=>{skipRequests.push(value);setSkipTaskbar(value)};
   const hiddenBeforeMinimize=[],minimize=current.minimize.bind(current);current.minimize=()=>{hiddenBeforeMinimize.push(videoHidden);minimize()};
   current.show();current.focus();await delay(100);
   current.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});await delay(150);
   check(mode+' Escape minimizes and retains the session',current.isMinimized()&&!current.isDestroyed()&&video===current&&running&&videoHidden&&!videoClosePromptOpen,JSON.stringify({minimized:current.isMinimized(),visible:current.isVisible(),running,videoHidden,skipRequests}));
   await current.webContents.executeJavaScript("winplay.input({command:'video-visible'})");await delay(100);
   check(mode+' later video visibility does not restore the window',current.isMinimized()&&videoHidden&&running);
   restoreVideo();await delay(300);
   check(mode+' restores from taskbar',!current.isMinimized()&&current.isVisible()&&!videoHidden&&running);
   const restoredFrame=await metrics(current);
   check(mode+' restored frame retains pixel size',Math.abs(restoredFrame.clientWidth-initialFrame.clientWidth)<(videoPixelSize.strictPixels?1:4)&&Math.abs(restoredFrame.clientHeight-initialFrame.clientHeight)<(videoPixelSize.strictPixels?1:4),JSON.stringify(restoredFrame));
   await current.webContents.executeJavaScript("winplay.input({command:'video-minimize'})");await delay(150);
   check(mode+' renderer minimize IPC retains the window',current.isMinimized()&&!current.isDestroyed()&&videoHidden&&running&&!videoClosePromptOpen);
   check(mode+' keeps taskbar visibility and marks hidden before native minimize',skipRequests.length>=3&&skipRequests.every(value=>value===false)&&hiddenBeforeMinimize.length===2&&hiddenBeforeMinimize.every(value=>value===true));
   current.restore();await delay(300);running=false;closeVideo();await delay(50);
  }
  result.completed=true;fs.mkdirSync(validationDir,{recursive:true});fs.writeFileSync(path.join(validationDir,'window-smoke.json'),JSON.stringify(result,null,2));
  const failure=path.join(validationDir,'window-failure.txt');if(fs.existsSync(failure))fs.unlinkSync(failure);
 }finally{running=false;closing=true;closeVideo()}
 app.exit(0);
}
async function runSelfTest(){main.showInactive();await delay(700);const dir=validationDir;fs.mkdirSync(dir,{recursive:true});const result={date:'2026-10-02',kind:'synthetic Windows Electron test',electron:process.versions.electron,packaged:app.isPackaged,parentExecArgv:process.execArgv,checks:[]};const check=(name,passed,detail='')=>{result.checks.push({name,passed,detail});fs.writeFileSync(path.join(dir,'electron-smoke.json'),JSON.stringify(result,null,2));if(!passed)throw new Error(name+' failed: '+detail)};
 check('first launch defaults to 60fps; experimental PCM control removed',settings.fps===60&&await main.webContents.executeJavaScript(`document.getElementById('fps').value==='60'&&!document.getElementById('mediaCodec')`));
 check('first launch fits the screen with exact pixel alignment off',settings.strictPixels===false&&await main.webContents.executeJavaScript(`!document.getElementById('strictPixels').checked`));
 const physical=displayPixels(selectedDisplay());check('display request uses current Win32 physical monitor dimensions',nativeMonitors.some(item=>item.width===physical.width&&item.height===physical.height));
 main.show();main.minimize();await delay(150);check('main minimize button keeps normal taskbar window',main.isMinimized());hideMain();check('main minimizes to tray',!!tray&&!main.isVisible());restoreMain();check('tray restores main',main.isVisible());
 await main.webContents.executeJavaScript(`document.getElementById('wirelessMode').value='lan';document.getElementById('wirelessMode').dispatchEvent(new Event('change'))`);await delay(120);check('wireless-only connection UI and settings',await main.webContents.executeJavaScript(`document.getElementById('wirelessMode').options.length===2&&!document.getElementById('wireless-fields').hidden&&document.querySelectorAll('.nav').length===6`));check('LAN mode selects router settings and location action',await main.webContents.executeJavaScript(`!document.getElementById('lan-bssid').hidden&&document.getElementById('hotspot-settings').textContent==='打开定位设置'&&document.getElementById('ssid-label').textContent.includes('局域网')`));await main.webContents.executeJavaScript(`document.getElementById('wirelessMode').value='hotspot';document.getElementById('wirelessMode').dispatchEvent(new Event('change'))`);await delay(120);check('hotspot mode selects local AP settings',await main.webContents.executeJavaScript(`document.getElementById('lan-bssid').hidden&&document.getElementById('hotspot-settings').textContent==='打开移动热点'&&document.getElementById('ssid-label').textContent.includes('热点')`));
 check('six settings pages',await main.webContents.executeJavaScript(`document.querySelectorAll('.page').length===6 && document.querySelectorAll('.nav').length===6`));
 await main.webContents.executeJavaScript(`document.querySelector('[data-page="about"]').click()`);await delay(80);check('About groups version updates and folded private tools without receiver footer',await main.webContents.executeJavaScript(`!document.getElementById('about').hidden&&document.getElementById('receiver-footer').hidden&&!document.getElementById('recent-logs').open&&!document.getElementById('authentication').open&&!!document.getElementById('check-updates')&&document.getElementById('automatic-updates').checked`));
 for(const [language,title] of [['en','About'],['zh-Hant','關於'],['zh-Hans','关于']]){await main.webContents.executeJavaScript(`document.getElementById('language').value=${JSON.stringify(language)};document.getElementById('language').dispatchEvent(new Event('change'))`);await delay(150);check('live application language '+language,await main.webContents.executeJavaScript(`document.querySelector('#about h1').textContent===${JSON.stringify(title)}`))}
 fs.writeFileSync(path.join(dir,'settings-about.png'),(await main.webContents.capturePage()).toPNG());await main.webContents.executeJavaScript(`(async()=>{document.querySelector('[data-page="display"]').click();document.getElementById('resolutionPreset').value='custom';await document.getElementById('resolutionPreset').onchange();document.getElementById('width').value='960';document.getElementById('width').dispatchEvent(new Event('input'));document.getElementById('height').value='540';document.getElementById('height').dispatchEvent(new Event('input'))})()`);check('custom resolution preview changes without applying reception',await main.webContents.executeJavaScript(`!document.getElementById('custom-size').hidden&&document.getElementById('request-pixels').textContent==='960×540'`));fs.writeFileSync(path.join(dir,'settings-display.png'),(await main.webContents.capturePage()).toPNG());await main.webContents.executeJavaScript(`(async()=>{document.getElementById('resolutionPreset').value='1280x720';await document.getElementById('resolutionPreset').onchange();document.querySelector('[data-page="connection"]').click()})()`);
 const themeColors=[];for(const dark of [false,true]){await main.webContents.executeJavaScript(`document.body.classList.toggle('dark',${dark})`);await delay(200);themeColors.push(await main.webContents.executeJavaScript(`getComputedStyle(document.body).backgroundColor`));fs.writeFileSync(path.join(dir,`settings-${dark?'dark':'light'}.png`),(await main.webContents.capturePage()).toPNG())}check('light and dark settings appearances differ',themeColors[0]!==themeColors[1],JSON.stringify(themeColors));
 await main.webContents.executeJavaScript(`(async()=>{document.querySelector('[data-page="display"]').click();document.getElementById('resolutionPreset').value='custom';await document.getElementById('resolutionPreset').onchange();document.getElementById('width').value=String(Number(document.getElementById('width').max)+2);await document.getElementById('width').onchange();await document.getElementById('start').onclick()})()`);check('invalid custom resolution keeps draft and blocks reception',!running&&!video&&await main.webContents.executeJavaScript(`Number(document.getElementById('width').value)>Number(document.getElementById('width').max)&&!document.getElementById('display-error').hidden`));await main.webContents.executeJavaScript(`(async()=>{document.getElementById('resolutionPreset').value='1280x720';await document.getElementById('resolutionPreset').onchange();document.getElementById('toast').hidden=true;document.querySelector('[data-page="connection"]').click()})()`);check('valid resolution clears the draft error',await main.webContents.executeJavaScript(`document.getElementById('display-error').hidden`));
 main.setSize(820,700);await delay(150);check('narrow layout does not horizontally overflow',await main.webContents.executeJavaScript(`document.documentElement.scrollWidth<=window.innerWidth`));fs.writeFileSync(path.join(dir,'settings-narrow.png'),(await main.webContents.capturePage()).toPNG());main.setSize(1050,780);
 const makeFixture=(width,height)=>main.webContents.executeJavaScript(`(async()=>{const canvas=document.createElement('canvas');canvas.width=${width};canvas.height=${height};const c=canvas.getContext('2d');const colors=['#fafafa','#c8ed71','#56d5b4','#4099dc','#925dd5','#e26782'];colors.forEach((color,i)=>{c.fillStyle=color;c.fillRect(i*canvas.width/6,0,canvas.width/6,canvas.height)});c.fillStyle='#171717';c.fillRect(80,230,790,220);c.fillStyle='#fff';c.font='bold 58px Segoe UI';c.fillText(${JSON.stringify('WinPlay'+app.getVersion())},120,320);c.font='26px Segoe UI';c.fillText('Synthetic video · ${width} × ${height}',120,375);const frames=[];let config;const encoder=new VideoEncoder({output(chunk,meta){const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);frames.push(b);if(meta.decoderConfig?.description)config=new Uint8Array(meta.decoderConfig.description)},error(e){throw e}});encoder.configure({codec:'${width>1280?'avc1.420028':'avc1.42001f'}',width:canvas.width,height:canvas.height,bitrate:2000000,framerate:30,avc:{format:'avc'},hardwareAcceleration:'prefer-software'});for(let i=0;i<5;i++){const frame=new VideoFrame(canvas,{timestamp:i*33333});encoder.encode(frame,{keyFrame:true});frame.close()}await encoder.flush();encoder.close();return {config,frames}})()`);
 const fixture=await makeFixture(1280,720),icFixture=await makeFixture(1920,900);
 check('H264 encoder fixture generated',fixture.config?.length>0&&fixture.frames.length===5);
 check('instrument defaults off',!instrument&&!clusterActive&&await main.webContents.executeJavaScript("!document.getElementById('show-cluster').checked"));
 await main.webContents.executeJavaScript("document.getElementById('show-cluster').click()");
 for(let i=0;i<50&&!clusterActive;i++)await delay(100);
 check('instrument window requests the map',clusterActive);
 handleEngineMessage({type:'cluster-config',data:icFixture.config,generation:1});
 icFixture.frames.forEach((data,i)=>handleEngineMessage({type:'cluster-frame',data,generation:1,frameId:i+1,timestamp:i*33333}));
 const inspectCluster=script=>instrument.webContents.executeJavaScript(script);
 let decoded=false;
 for(let i=0;i<50&&!decoded;i++){
  await delay(100);
  decoded=await inspectCluster("document.querySelector('canvas').width===1920 && document.querySelector('canvas').height===900 && document.getElementById('status').textContent===''");
 }
 check('instrument independently decodes H264',decoded);
 await inspectCluster("document.getElementById('guide').click()");
 check('instrument dials straddle the original BMW safe area',await inspectCluster(`(()=>{
  const canvas=document.querySelector('canvas').getBoundingClientRect();
  const safe=document.getElementById('safe').getBoundingClientRect();
  const face=document.querySelector('section').getBoundingClientRect();
  const [left,right]=Array.from(document.querySelectorAll('#gauges svg > use'),node=>node.getBoundingClientRect());
  const x=px=>Math.round((px-canvas.left)*1920/canvas.width);
  const y=px=>Math.round((px-canvas.top)*900/canvas.height);
  return x(safe.left)===514&&x(safe.right)===1126&&y(safe.top)===192&&y(safe.bottom)===718&&
   Math.abs(safe.left+safe.right-face.left-face.right)<1&&Math.abs(canvas.width/canvas.height-1920/900)<0.002&&
   left.right<=safe.left&&right.left>=safe.right&&x((left.right+right.left)/2)===820;
 })()`));
 await delay(150);
 fs.writeFileSync(path.join(dir,'cluster.png'),(await instrument.webContents.capturePage()).toPNG());
 check('raw instrument view restores the complete video and original safe area',await inspectCluster(`(()=>{
  document.getElementById('overlay').click();
  const canvas=document.querySelector('canvas').getBoundingClientRect();
  const safe=document.getElementById('safe').getBoundingClientRect();
  const face=document.querySelector('section').getBoundingClientRect();
  return Math.abs(canvas.left-face.left)<1&&Math.abs(canvas.right-face.right)<1&&
   Math.round((safe.left-canvas.left)*1920/canvas.width)===514;
 })()`));
 await inspectCluster("document.getElementById('toggle').click()");
 await delay(100);
 check('instrument stop clears the map',!clusterActive && await inspectCluster("document.querySelector('canvas').getContext('2d').getImageData(1,1,1,1).data[3]===0"));
 instrument.close();
 await delay(150);
 check('closing instrument resets the switch',!instrument&&!main.isDestroyed()&&await main.webContents.executeJavaScript("!document.getElementById('show-cluster').checked"));
 await main.webContents.executeJavaScript("document.getElementById('show-cluster').click()");
 for(let i=0;i<50&&!clusterActive;i++)await delay(100);
 check('instrument switch reopens the window',clusterActive);
 await main.webContents.executeJavaScript("document.getElementById('show-cluster').click()");
 await delay(150);
 check('instrument switch closes just the instrument',!instrument&&!clusterActive&&!main.isDestroyed());
 running=true;send('starting');engine=fork(path.join(engineRoot,'build/engine/selfTest.js'),[],{execPath:runtime,execArgv:[],windowsHide:true,stdio:['ignore','ignore','pipe','ipc'],serialization:'advanced'});engine.stderr.on('data',b=>{result.workerError=String(b).slice(-2000)});engine.on('message',handleEngineMessage);engine.send({command:'fixture',...fixture});for(let i=0;i<40&&(!video||!stats.decodedFps);i++)await delay(200);
 check('encrypted TCP video decoded into dedicated window',!!video&&stats.decodedWidth===1280&&stats.decodedHeight===720&&stats.decodedFps>0,JSON.stringify(stats));video.show();video.minimize();await delay(150);check('CarPlay minimize button keeps taskbar window and connection',video.isMinimized()&&running);restoreVideo();hideVideo();check('CarPlay hides to tray',!video.isVisible()&&running);restoreVideo();check('tray restores CarPlay',video.isVisible());video.showInactive();await delay(150);fs.writeFileSync(path.join(dir,'synthetic-video.png'),(await video.webContents.capturePage()).toPNG());
 const resizedFixture=await main.webContents.executeJavaScript(`(async()=>{const canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;const c=canvas.getContext('2d');const colors=['#fafafa','#c8ed71','#56d5b4','#4099dc','#925dd5','#e26782'];colors.forEach((color,i)=>{c.fillStyle=color;c.fillRect(i*canvas.width/6,0,canvas.width/6,canvas.height)});c.fillStyle='#171717';c.fillRect(80,230,790,220);c.fillStyle='#fff';c.font='bold 58px Segoe UI';c.fillText(${JSON.stringify('WinPlay'+app.getVersion())},120,320);c.font='26px Segoe UI';c.fillText('Synthetic encrypted video · 960 × 540',120,375);const frames=[];let config;const encoder=new VideoEncoder({output(chunk,meta){const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);frames.push(b);if(meta.decoderConfig?.description)config=new Uint8Array(meta.decoderConfig.description)},error(e){throw e}});encoder.configure({codec:'avc1.42001f',width:960,height:540,bitrate:2000000,framerate:30,avc:{format:'avc'},hardwareAcceleration:'prefer-software'});for(let i=0;i<5;i++){const frame=new VideoFrame(canvas,{timestamp:i*33333});encoder.encode(frame,{keyFrame:true});frame.close()}await encoder.flush();encoder.close();return {config,frames}})()`);
 engine.send({command:'reconfigure',...resizedFixture});for(let i=0;i<30&&stats.decodedWidth!==960;i++)await delay(200);check('smart scaling resolution change resumes decoded video',stats.decodedWidth===960&&stats.decodedHeight===540,JSON.stringify(stats));engine.send({command:'reconfigure',...fixture});for(let i=0;i<30&&stats.decodedWidth!==1280;i++)await delay(200);check('resolution switches back without reconnecting',stats.decodedWidth===1280&&stats.decodedHeight===720);
 const originalDialog=dialog.showMessageBox;let promptCount=0;try{dialog.showMessageBox=async(_parent,options)=>{promptCount++;check('CarPlay close asks to disconnect',options.message==='您确定要断开与iPhone的连接吗？'&&options.cancelId===1);return {response:1}};video.close();await delay(100);check('cancel close keeps video and reception',!!video&&running);dialog.showMessageBox=originalDialog}finally{dialog.showMessageBox=originalDialog}
 await main.webContents.executeJavaScript(`winplay.call('save',{wheelAsKnob:false})`);
 video.webContents.sendInputEvent({type:'mouseDown',x:350,y:300,button:'left',clickCount:1});video.webContents.sendInputEvent({type:'mouseMove',x:420,y:330,button:'left'});video.webContents.sendInputEvent({type:'mouseUp',x:420,y:330,button:'left',clickCount:1});video.webContents.sendInputEvent({type:'mouseWheel',x:500,y:350,deltaY:90,deltaX:0,canScroll:true});await delay(300);
 check('mouse drag and wheel produce bounded HID touch coordinates',testInputs.length>=4&&testInputs.some(t=>t.down)&&testInputs.some(t=>!t.down)&&testInputs.every(t=>t.x>=0&&t.x<=1&&t.y>=0&&t.y<=1),`${testInputs.length} touch events`);
 const mediaApi=await main.webContents.executeJavaScript(`(async()=>{try{return {mediaSession:'mediaSession' in navigator,audioDecoder:typeof AudioDecoder,opusEncoder:(await AudioEncoder.isConfigSupported({codec:'opus',sampleRate:48000,numberOfChannels:1,bitrate:48000})).supported}}catch(e){return {error:e.message}}})()`);check('Windows Chromium media interfaces available',mediaApi.mediaSession&&mediaApi.audioDecoder==='function'&&mediaApi.opusEncoder,JSON.stringify(mediaApi));
 const codecRates=await main.webContents.executeJavaScript(`(async()=>{const result={};for(const sampleRate of [16000,24000,48000]){try{result[sampleRate]=(await AudioEncoder.isConfigSupported({codec:'opus',sampleRate,numberOfChannels:1,bitrate:48000,opus:{frameDuration:20000}})).supported}catch(e){result[sampleRate]=e.message}}return result})()`);check('Opus uplink negotiated sample rates',Object.values(codecRates).every(v=>v===true),JSON.stringify(codecRates));
 send('now-playing',{state:{title:'合成测试曲目',artist:'WinPlay test',album:'Public fixture',trackId:'1',durationMs:120000,positionMs:1000,playing:true,canSeek:true,generation:0,artwork:new Uint8Array([137,80,78,71,13,10,26,10,0])},artChanged:true});await delay(80);
 const coverBefore=await main.webContents.executeJavaScript(`navigator.mediaSession.metadata.artwork[0]?.src`);send('now-playing',{state:{title:'歌名字段中的歌词',artist:'WinPlay test',album:'Public fixture',trackId:'1',durationMs:120000,positionMs:2000,playing:true,canSeek:true,generation:0},artChanged:false});await delay(80);
 check('MediaSession lyrics keep artwork URL and seek state',await main.webContents.executeJavaScript(`navigator.mediaSession.metadata.title==='歌名字段中的歌词'&&navigator.mediaSession.metadata.artwork[0]?.src===${JSON.stringify(coverBefore)}&&!document.getElementById('seek').disabled`));
 await main.webContents.executeJavaScript(`winplayAudio.prepare({inputDevice:'',outputDevice:''})`);send('audio-config',{id:999,opts:{codec:'pcm',clockRate:48000,channels:2,latencyMs:60,realtime:true}});await delay(50);send('audio-active',{id:999,active:true});send('audio-volume',{id:999,level:.5});send('audio',{id:999,sample:0,sequence:1,data:new Uint8Array(3840)});await delay(100);check('Windows audio endpoint stream created',await main.webContents.executeJavaScript(`winplayAudio.outputState().direct&&winplayAudio.outputState().state==='running'&&winplayAudio.outputState().sampleRate===48000`));send('audio-close',{id:999});
 engine.send({command:'stop'});await delay(500);check('passive disconnect closes video and restores start button',!video&&!running&&await main.webContents.executeJavaScript(`document.getElementById('start').textContent==='启动接收'`));
 check('disconnect clears system media metadata',await main.webContents.executeJavaScript(`navigator.mediaSession.metadata===null&&navigator.mediaSession.playbackState==='none'`));
 running=true;send('starting');createVideo();try{dialog.showMessageBox=async()=>({response:0});video.close();await delay(150);check('confirm close stops reception and closes video',!video&&!running&&await main.webContents.executeJavaScript(`document.getElementById('start').textContent==='启动接收'`))}finally{dialog.showMessageBox=originalDialog}
 fs.writeFileSync(path.join(dir,'electron-smoke.json'),JSON.stringify(result,null,2));if(fs.existsSync(path.join(dir,'electron-failure.txt')))fs.unlinkSync(path.join(dir,'electron-failure.txt'));stop();app.exit(0);
}
app.on('window-all-closed',()=>{if(!windowSelfTest)app.quit()});
