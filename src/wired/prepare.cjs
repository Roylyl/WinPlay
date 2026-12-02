'use strict';

const { nativePath } = require('./native-path.cjs');
const { spawnSync, execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const { inspectParent } = require('./inspect.cjs');
const { selectUsbIphone, parentPattern } = require('./iphone-target.cjs');
const { checkAppleTrust } = require('./apple-service.cjs');

function hasPendingNcmRecovery(){
  return !!process.env.LOCALAPPDATA&&existsSync(path.join(process.env.LOCALAPPDATA,'WinPlay','WiredUsb','prepare-journal.dpapi'));
}
function assertCanChangeUsb() {
  if(hasPendingNcmRecovery())throw Object.assign(Error('A previous USB preparation needs recovery.'),{code:'USB_NCM_RECOVERY_REQUIRED'});
}

function invokeModeReader(parent, mux, configurationCount, requestMode) {
  const exe = nativePath('AppleUsbMode.exe');
  const args = ['--parent-instance', parent, String(mux), String(configurationCount),
    requestMode ? '--request-mode4' : '--descriptor'];
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 13000, maxBuffer: 4096 });
  if (result.error?.code === 'ENOENT') throw new Error('WinPlay Apple USB mode helper is missing.');
  if (result.error || result.status !== 0) {
    throw new Error(result.stderr?.trim() || 'Apple USB command did not complete; inspect current configuration before retrying.');
  }
  return JSON.parse(result.stdout);
}

function prepareUsbParent(parent, requestMode = false, inspect = inspectParent, invoke = invokeModeReader) {
  if (typeof parent !== 'string' || !parentPattern.test(parent)) {
    throw new Error('Specify one complete Apple USB parent instance.');
  }
  if (typeof requestMode !== 'boolean') throw new TypeError('Expected a boolean requestMode.');
  const snapshot = inspect(parent);
  const count = snapshot.configurations.length;
  if (requestMode && snapshot.configurations.some(entry => entry.mediaEndpoints)) {
    return { action: 'media-configuration-already-exposed', activeValue: snapshot.activeValue, configurationCount: count };
  }
  if (!Number.isInteger(snapshot.activeUsbMuxInterface)) throw new Error('The active configuration has no unique USBMUX interface.');
  return invoke(parent, snapshot.activeUsbMuxInterface, count, requestMode);
}

async function prepareWiredIphone(parent, requestMode = false, select = selectUsbIphone, prepare = prepareUsbParent) {
  const target = parent === undefined ? (await select()).parentInstance : parent;
  return prepare(target, requestMode);
}

async function findAdapter(parentInstance, controlInterface, signal) {
  if(!parentPattern.test(parentInstance)||!Number.isInteger(controlInterface)||controlInterface<0||controlInterface>255)return null;
  const run = promisify(execFile);
  const {stdout} = await run(nativePath('WinPlay.UsbTopology.exe'), [
    '--ncm',parentInstance,String(controlInterface)
  ], {windowsHide:true, timeout:2500, signal});
  return JSON.parse(stdout);
}

function planWindowsNcm(report) {
  const ordinary = report.configurations.find(config =>
    config.usbMuxInterface !== undefined && !config.ncmControl && !config.appleEthernet);
  let preferred = report.selected;
  // On Apple's known four-configuration layout, the mode switch exposes
  // configuration 5 for dedicated NCM.
  const legacy=report.configurations[3];
  const earlySetup=!preferred&&report.configurations.length===4&&
    report.configurations.every((config,index)=>config.value===index+1&&!config.mediaEndpoints)&&
    ordinary?.configurationIndex===2&&legacy.appleEthernet&&Number.isInteger(legacy.usbMuxInterface)&&
    [ordinary.value,legacy.value].includes(report.activeValue)&&Number.isInteger(report.activeUsbMuxInterface);
  if(earlySetup)preferred={configurationIndex:4,value:5};
  if(!ordinary || !preferred || preferred.appleEthernet)throw Object.assign(Error('No verified CarPlay configuration'),{code:'USB_NCM_NOT_READY'});
  return {
    ordinaryIndex:ordinary.configurationIndex,ordinaryValue:ordinary.value,ordinaryMux:ordinary.usbMuxInterface,
    preferredIndex:preferred.configurationIndex,preferredValue:preferred.value,
    earlySetup,activeValue:report.activeValue,activeMux:report.activeUsbMuxInterface
  };
}

async function prepareWindowsNcm(parent, report) {
  const request=Buffer.from(JSON.stringify({parent,...planWindowsNcm(report)})).toString('base64');
  const unpacked=__dirname.replace(/([\\/])app\.asar(?=[\\/])/i,'$1app.asar.unpacked');
  const script=path.join(unpacked,'prepare-ncm.ps1').replaceAll("'","''");
  const command=`$argsList=@('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',([char]34+'${script}'+[char]34),'-Request','${request}'); try{$p=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe') -ArgumentList $argsList -Verb RunAs -WindowStyle Hidden -Wait -PassThru;exit $p.ExitCode}catch{exit 2}`;
  try{
    await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{
      windowsHide:true,timeout:65000
    });
  }catch(error){
    const exitCode=typeof error.code==='number'?error.code:undefined;
    const phases={1:'preparation',2:'elevation',10:'descriptors',11:'return-to-ordinary',12:'carplay-enumeration',13:'read-descriptors',14:'driver-ownership',15:'restore'};
    throw Object.assign(Error('Windows NCM preparation did not complete'),{
      code:hasPendingNcmRecovery()?'USB_NCM_RECOVERY_REQUIRED':exitCode===2?'USB_NCM_APPROVAL_REQUIRED':'USB_NCM_NOT_READY',
      diagnostic:{phase:error.killed?'preparation-timeout':phases[exitCode]||'launch',exitCode}
    });
  }
}

async function prepareWiredConnection({signal,target:confirmedTarget,targetKey,lastKey,log=()=>{}} = {}) {
  const started=Date.now();
  const stage=(name,detail={})=>log(name,{elapsedMs:Date.now()-started,...detail});
  const recoveryPending=hasPendingNcmRecovery();
  let target=confirmedTarget;
  if(!target){
    try{target=await selectUsbIphone({targetKey,lastKey,waitForDevices:!recoveryPending})}
    catch(error){
      if(recoveryPending&&error?.code==='USB_MUX_NOT_READY')assertCanChangeUsb();
      throw error;
    }
  }
  stage('已确认USB设备',{selection:targetKey?'manual':confirmedTarget?'automatic':'discovered'});
  signal?.throwIfAborted();
  const parent = target.parentInstance;
  const run = promisify(execFile);
  const read = async () => {
    const {stdout} = await run(nativePath('UsbReadConfigurations.exe'), ['--parent-instance',parent], {
      windowsHide:true, timeout:4000, maxBuffer:32*1024*1024, signal
    });
    return require('./inspect.cjs').analyzeSnapshot(JSON.parse(stdout), {transitionAttempted:true});
  };
  let report = await read();
  stage('已读取USB配置',{active:report.activeValue,selected:report.selected?.value,
    configurations:report.configurations.map(({value,ncmControl,appleEthernet})=>({value,ncmControl,appleEthernet}))});
  let trustChecked=false;
  async function confirmTrust(){
    if(trustChecked)return;
    assertCanChangeUsb();
    const fresh=await selectUsbIphone({targetKey:target.key,waitForDevices:false});
    if(fresh.parentInstance.toUpperCase()!==parent.toUpperCase())throw Error('USB target changed');
    target=fresh;
    await checkAppleTrust(target.DeviceID,signal);
    trustChecked=true;
    stage('USB信任会话已确认');
  }
  const needsMode = !report.configurations.some(config=>config.mediaEndpoints);
  if(!needsMode&&!report.selected){
    throw Object.assign(Error('No CarPlay NCM configuration without Apple Ethernet'),{code:'USB_NCM_DEDICATED_UNAVAILABLE'});
  }
  let repaired=false;
  if(needsMode){
    planWindowsNcm(report);
    await confirmTrust();
    stage('Windows正在准备USB网卡',{reason:'mode-not-exposed',active:report.activeValue});
    await prepareWindowsNcm(parent,report);
    signal?.throwIfAborted();
    repaired=true;
    report=undefined;
  }
  const waitStarted=Date.now();
  let deadline = waitStarted + (repaired?10000:5000);
  let sameNonDedicated=0, nonDedicatedValue;
  let repairReport=report?.selected ? report : undefined;
  let lastProbe;
  let probe;
  while(true){
    signal?.throwIfAborted();
    let adapter;
    try {
      report ||= await read();
      if(report.selected)repairReport=report;
      // Windows may select the ordinary or shared-Ethernet configuration.
      // Allow an active dedicated configuration time to acquire its address.
      const configuration=report.configurations.find(config=>config.value===report.activeValue);
      if(!repaired&&report.selected&&!report.activeCandidate&&configuration?.usbMuxInterface!==undefined){
        sameNonDedicated=configuration.value===nonDedicatedValue?sameNonDedicated+1:1;
        nonDedicatedValue=configuration.value;
      }else{
        sameNonDedicated=0;
      }
      if (report.activeCandidate) {
        adapter=await findAdapter(parent,report.activeCandidate.controlInterface,signal);
      }
      probe=adapter?'ready':report.activeCandidate?'adapter-not-ready':'waiting-for-configuration';
    }catch(error){if(signal?.aborted)throw error;sameNonDedicated=0;probe='query-failed'}
    if(probe!==lastProbe){
      lastProbe=probe;
      stage('USB网卡枚举状态',{phase:probe,active:report?.activeValue,selected:report?.selected?.value,controlInterface:report?.activeCandidate?.controlInterface});
    }
    if(adapter){
      const {controlInterface,usbMuxInterface}=report.activeCandidate;
      target=await selectUsbIphone({targetKey:target.key,waitForDevices:repaired});
      signal?.throwIfAborted();
      if(target.parentInstance.toUpperCase()!==parent.toUpperCase())throw Error('USB target changed');
      stage('USB网卡已就绪',{configuration:report.activeValue,controlInterface,usbMuxInterface});
      return {...adapter,parentInstance:parent,controlInterface,usbMuxInterface,deviceId:target.DeviceID,key:target.key};
    }
    const now=Date.now();
    if(now>=deadline||(sameNonDedicated>=2&&now-waitStarted>=1500)){
      if(recoveryPending)assertCanChangeUsb();
      if(repaired||!repairReport)break;
      await confirmTrust();
      stage('Windows正在准备USB网卡',{reason:probe,active:repairReport.activeValue,selected:repairReport.selected?.value});
      await prepareWindowsNcm(parent,repairReport);
      signal?.throwIfAborted();
      repaired=true;
      deadline=Date.now()+10000;
    }
    report=undefined;
    await wait(250,undefined,{signal});
  }
  throw Object.assign(Error('Windows did not bind the CarPlay NCM adapter'),{
    code:'USB_NCM_NOT_READY',diagnostic:{phase:probe,configuration:repairReport?.selected?.value,repairAttempted:repaired}
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const usage = 'Usage: node prepare.cjs [--parent-instance <Apple USB parent instance>] [--request-mode4]';
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
  } else {
    const requestMode = args[args.length - 1] === '--request-mode4';
    if (requestMode) args.pop();
    if (args.length && (args.length !== 2 || args[0] !== '--parent-instance' || !parentPattern.test(args[1]))) {
      console.error(usage); process.exitCode = 2;
    } else {
      prepareWiredIphone(args[1], requestMode).then(
        result => console.log(JSON.stringify(result)), error => { console.error(error.message); process.exitCode = 1; });
    }
  }
}

module.exports = { prepareUsbParent, prepareWiredIphone, selectUsbIphone, prepareWiredConnection, prepareWindowsNcm, findAdapter, hasPendingNcmRecovery,planWindowsNcm };
