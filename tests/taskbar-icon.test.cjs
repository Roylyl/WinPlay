const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
for(const selfTest of [false,true])test('main window sets its Windows taskbar icon before showing; selfTest='+selfTest,()=>{
 const events=[],resources=path.resolve('resources');let options,details;
 class Window{
  constructor(value){options=value;events.push('create');this.webContents={setWindowOpenHandler(){},on(){}}}
  setAppDetails(value){details=value;events.push('taskbar')}
  show(){events.push('show')}
  loadFile(){events.push('load')}
  on(){}
 }
 const script=source.slice(source.indexOf('function createMain(){'),source.indexOf('\nfunction selectedDisplay'));
 vm.runInNewContext(script+'\ncreateMain();',{BrowserWindow:Window,appId:'io.github.roylyl.winplay',selfTest,nativeTheme:{shouldUseDarkColors:false},resources,uiRoot:path.resolve('src/ui'),__dirname:path.resolve('src'),path,bindPeripheralWindow(){}});
 assert.equal(options.show,false);assert.equal(options.icon,path.join(resources,'icons','winplay.ico'));assert.equal(details.appIconPath,options.icon);assert.equal(details.appId,'io.github.roylyl.winplay');assert.equal(details.appIconIndex,0);
 assert.deepEqual(events,selfTest?['create','taskbar','load']:['create','taskbar','show','load']);
});
