const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
for(const selfTest of [false,true])test('hidden controller and WinUI host share the Windows taskbar icon; selfTest='+selfTest,()=>{
 const events=[],resources=path.resolve('resources');let options,details,host;
 class Window{
  constructor(value){options=value;events.push('create');this.webContents={setWindowOpenHandler(){},on(){}}}
  setAppDetails(value){details=value;events.push('taskbar')}
  show(){events.push('show')}
  async loadFile(){events.push('load')}
  on(){}
 }
 const script=source.slice(source.indexOf('function createMain(){'),source.indexOf('\nfunction selectedDisplay'));
 vm.runInNewContext(script+'\ncreateMain();',{
  BrowserWindow:Window,appId:'io.github.roylyl.winplay',selfTest,nativeTheme:{shouldUseDarkColors:false},resources,
  uiRoot:path.resolve('src/ui'),__dirname:path.resolve('src'),path,bindPeripheralWindow(){},setTimeout(){},
  desktopDirectory:'desktop',desktopUi:'video',settings:{language:'system'},app:{getLocale:()=> 'zh-CN'},
  I18n:require('../src/ui/i18n.js'),handleDesktopMessage(){},desktopFailure(){},
  launchDesktop(value){host=value;events.push('winui')}
 });
 assert.equal(options.show,false);assert.equal(options.skipTaskbar,!selfTest);
 assert.equal(options.icon,path.join(resources,'icons','winplay.ico'));assert.equal(details.appIconPath,options.icon);
 assert.equal(details.appId,'io.github.roylyl.winplay');assert.equal(details.appIconIndex,0);
 if(!selfTest){assert.equal(host.icon,options.icon);assert.equal(host.language,'zh-Hans');assert.equal(host.uiDir,'video')}
 assert.deepEqual(events,selfTest?['create','taskbar','load']:['create','taskbar','winui','load']);
});
