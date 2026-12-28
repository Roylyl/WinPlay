'use strict';
const $=id=>document.getElementById(id);
let config,running=false,toastTimer,artUrl='',artBlob,playing={},locale='zh-CN',updateState={},displayItems=[],displayLoading=true,displayRequest=0,displaySaveRequest=0,resolutionChoice,networkRequest=0,networkReadRequest=0,networkReadBusy=false,mediaFormat,displayError='',displayDraft,lastReceiverStatus='';
const logs=[],pendingSaves=new Set(),networkEdits=new Map();
let networkInfo=null,networkBusy=false;
let resetPeripheralInput,peripheralSnapshot;
const t=source=>WinPlayI18n.translate(source,config?.language||'system',locale);
function formatText(source,values={}){return t(source).replace(/\{(\w+)\}/g,(_,key)=>String(values[key]??''))}
function resultDetail(source){return source.split('；').map(t).join(WinPlayI18n.resolveLanguage(config?.language||'system',locale)==='en'?'; ':'；')}
function text(id,source,values){const node=$(id);node.dataset.i18n=source;node._translationValues=values;node._resultDetail=undefined;node.textContent=formatText(source,values)}
function literal(id,value){const node=$(id);delete node.dataset.i18n;node._translationValues=undefined;node.textContent=value}
function applyLanguage(){
  document.documentElement.lang=WinPlayI18n.resolveLanguage(config?.language||'system',locale);
  document.querySelectorAll('[data-i18n]').forEach(node=>{node.textContent=formatText(node.dataset.i18n,node._translationValues)+(node._resultDetail?'\n'+resultDetail(node._resultDetail):'')});
  for(const [name,attribute] of [['title','title'],['aria','aria-label'],['placeholder','placeholder'],['alt','alt']])document.querySelectorAll('[data-i18n-'+name+']').forEach(node=>node.setAttribute(attribute,t(node.dataset['i18n'+name[0].toUpperCase()+name.slice(1)])));
  document.querySelectorAll('option[data-device-label]').forEach(option=>{option.textContent=option.dataset.deviceLabel+(option.dataset.annotation?' · '+t(option.dataset.annotation):'')});
  updateDisplaySummary();renderUpdates();renderLogs();renderMediaFormat();renderNetwork();
}
function toast(source){text('toast',source);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4500)}
async function call(op,arg){const result=await winplay.call(op,arg);if(!result.ok&&result.code!=='display-save-superseded')toast(result.error);return result}
function theme(dark){document.body.classList.toggle('dark',dark)}
function fieldKey(key){return config.wirelessMode==='lan'?({ssid:'lanSsid',password:'lanPassword',channel:'lanChannel',networkInterface:'lanNetworkInterface'}[key]||key):key}
function invalidateNetworkRead(key){++networkReadRequest;const field=fieldKey(key);networkEdits.set(field,(networkEdits.get(field)||0)+1);if(key==='networkInterface')++networkRequest}
function bindNetworkEditing(){for(const key of ['ssid','password','channel','networkInterface','lanAccessPointMac'])for(const type of ['input','change'])$(key).addEventListener(type,()=>invalidateNetworkRead(key))}
function renderWired(info={}){
  const labels={idle:'等待检测USB设备',detecting:'正在检测iPhone…',ready:'已检测到iPhone','not-found':'未检测到iPhone',multiple:'检测到多台iPhone','driver-required':'USB网卡未就绪','mux-pending':'等待Apple设备服务',error:'USB连接不可用'};
  text('wired-status',labels[info.status]||labels.idle);
  selected($('targetUsb'),(info.devices||[]).map(d=>({value:d.key,label:d.name+'（'+d.suffix+'）',annotation:d.ready?'':'等待Apple设备服务'})),config.targetUsb||'','自动（上次连接的iPhone）');
  const needsCable=info.status==='not-found'||!info.status||info.status==='idle';
  result('wired-detail',info.detail||(needsCable?'用数据线连接并解锁iPhone，首次连接时在手机上确认信任。':''));
  $('refresh-wired').disabled=info.status==='detecting';
}
function connectionFields(){
  const isWired=config.connectionType==='wired';
  $('wired-mode').setAttribute('aria-pressed',String(isWired));
  $('wireless-mode').setAttribute('aria-pressed',String(!isWired));
  $('wired-phone').hidden=!isWired;
  $('wireless-phone').hidden=isWired;
  $('wireless-fields').hidden=isWired;
  text('connection-help',isWired?'':'通过蓝牙配对后使用Wi-Fi连接。');
  if(!running&&!lastReceiverStatus)text('status-detail',isWired?'':'配置无线网络后启动接收。');
}
async function refreshConnection(){
  if(config.connectionType==='wired'){const reply=await call('wired-devices');if(reply.ok)renderWired(reply.wired);}
  else await Promise.all([networks(),bluetooth()]);
}
function wirelessFields(){
  const lan=config.wirelessMode==='lan';$('wirelessMode').value=config.wirelessMode||'hotspot';
  text('wireless-help',lan?'Windows与iPhone连接同一路由器，电脑可使用Wi-Fi或网线，并完成蓝牙配对。访客网络、客户端隔离和企业认证可能阻止连接。':'在Windows设置中开启移动热点，点击“读取当前网络和密码”，并完成iPhone蓝牙配对。信道0表示自动。');
  text('hotspot-settings',lan?'打开定位设置':'打开移动热点');$('lan-bssid').hidden=!lan;
  text('ssid-label',lan?'局域网Wi-Fi名称（SSID）':'本机热点名称');text('password-label',lan?'局域网Wi-Fi共享密码':'本机热点密码');
  $('ssid').dataset.i18nPlaceholder=lan?'两端共用的Wi-Fi名称':'Windows移动热点名称';$('ssid').placeholder=t($('ssid').dataset.i18nPlaceholder);
  $('read-network').disabled=networkReadBusy;
  $('channel').min=lan?'1':'0';
  for(const key of ['ssid','password','channel'])$(key).value=config[fieldKey(key)];$('lanAccessPointMac').value=config.lanAccessPointMac||'';
}
function renderNetwork(){
  if(!config)return;const mode=config.wirelessMode,manual=!!config[fieldKey('networkInterface')],info=networkInfo?.mode===mode?networkInfo.selection:null;
  $('network-auto').hidden=!manual;$('refresh-network').disabled=networkBusy;
  const action=$('network-action');action.hidden=true;$('hotspot-settings').hidden=false;
  if(networkBusy||!info){text('network-status','正在检测网络…');text('network-help','WinPlay会自动选择当前模式可用的连接，无需了解网卡名称。');return}
  if(info.ok){
    const label=info.kind==='hotspot'?'移动热点已就绪':info.kind==='wifi'?'Wi-Fi已就绪':'网线连接已就绪';
    text('network-status',manual&&!info.selectionReplaced?'手动选择 · {type}':'自动选择 · {type}',{type:t(label)});
    text('network-help',info.kind==='ethernet'?'已选择“{name}”。请填写iPhone要连接的Wi-Fi名称和密码，启动后在手机上加入同一路由器的Wi-Fi。':info.kind==='hotspot'?'已选择“{name}”。点击“读取当前网络和密码”即可使用Windows热点配置。':'已选择“{name}”。点击“读取当前网络和密码”，并让iPhone连接同一Wi-Fi。',{name:info.name});
    return;
  }
  const code=info.code;
  text('network-status',code==='HOTSPOT_OFF'?'请先开启移动热点':code==='HOTSPOT_TRANSITION'?'移动热点正在启动':'网络尚未就绪');
  text('network-help',code==='LAN_NOT_READY'?(manual?'所选网卡当前不可用，可点击“恢复自动选择”，或先连接Wi-Fi/插入网线再重新检测。':'请先让电脑连接Wi-Fi或插入网线，再点击“重新检测”。'):code==='HOTSPOT_OFF'?'请在Windows设置中开启移动热点，回到WinPlay后会重新检测，无需手动选择共享网卡。':info.error||'暂时无法读取网络状态，请点击“重新检测”。');
  action.hidden=false;action.dataset.operation=mode==='hotspot'?'settings-hotspot':'settings-network';text('network-action',mode==='hotspot'?'打开移动热点':'打开网络设置');
  $('hotspot-settings').hidden=mode==='hotspot';
}
function showReceiverConnected(){
  $('lan-guide').hidden=true;
  lastReceiverStatus='CarPlay已连接';
  text('status',lastReceiverStatus);
  text('status-detail','');
  text('side-status',lastReceiverStatus);
  $('side-dot').classList.toggle('connected',true);
}
function showReceiverRecovering(detail=''){
  lastReceiverStatus='视频通道正在重新连接';
  text('status',lastReceiverStatus);
  text('status-detail',detail);
  text('side-status','正在恢复画面');
  $('side-dot').classList.toggle('connected',false);
}
function state(active){running=active;$('running-actions').hidden=!active;$('show-video').disabled=true;text('start',active?'应用并重新连接':'启动接收');if(!active){$('fps-fallback').hidden=true;resetPeripheralInput?.()}text('side-status',active?'接收中':'未连接');$('side-dot').classList.toggle('connected',false)}
function selected(select,items,value,empty){
  select.replaceChildren();if(empty){const option=document.createElement('option');option.value='';option.dataset.i18n=empty;option.textContent=t(empty);select.append(option)}
  for(const item of items){const option=document.createElement('option');option.value=String(item.value);if(item.translate){option.dataset.i18n=item.label;option.textContent=t(item.label)}else{option.dataset.deviceLabel=item.label;option.dataset.annotation=item.annotation||'';option.textContent=item.label+(item.annotation?' · '+t(item.annotation):'')}select.append(option)}
  if(!items.some(i=>String(i.value)===String(value))&&value!==''&&value!==0){const option=document.createElement('option');option.value=String(value);option.dataset.i18n='已保存设备（暂未检测到）';option.textContent=t(option.dataset.i18n);select.append(option)}select.value=String(value);
}
async function networks(){
  const request=++networkRequest,mode=config.wirelessMode,key=fieldKey('networkInterface');networkBusy=true;renderNetwork();
  try{
    const r=await winplay.call('networks',{mode});if(request!==networkRequest||mode!==config.wirelessMode)return;
    networkInfo={mode,selection:r.selection||{ok:false,code:'NETWORK_QUERY_FAILED',error:r.error}};
    // Never clear an explicit choice because a device or query is temporarily unavailable.
    selected($('networkInterface'),(r.choices||[]).map(n=>({value:n.name,label:n.name,annotation:n.kind==='hotspot'?(n.ready?'移动热点 · 已就绪':'移动热点 · 未就绪'):n.kind==='wifi'?(n.ready?'Wi-Fi · 已就绪':'Wi-Fi · 未就绪'):(n.ready?'网线连接 · 已就绪':'网线连接 · 未就绪')})),config[key],'自动选择（推荐）');
  }catch{if(request===networkRequest)networkInfo={mode,selection:{ok:false,code:'NETWORK_QUERY_FAILED'}}}
  finally{if(request===networkRequest){networkBusy=false;renderNetwork()}}
}
async function bluetooth(){const r=await call('bluetooth');if(r.ok)selected($('targetBluetooth'),r.devices.map(d=>({value:d.address,label:d.name+'（'+d.address.replace(/:/g,'').slice(-5)+'）'})),config.targetBluetooth,'自动（上次连接的iPhone）')}
function currentDisplay(){const id=displayError?Number($('displayId').value):config?.displayId;return displayItems.find(d=>d.id===id)||displayItems.find(d=>d.primary)}
function updateDisplaySummary(){const item=currentDisplay();if(!item){literal('display-limit','');return}literal('display-limit',t(item.internal?'内建显示器':'外接显示器')+' · '+(item.physicalPixelsAvailable===true&&!displayLoading?item.width+'×'+item.height+t('物理像素'):t('物理像素尚未确认'))+(item.refreshRate?' · '+item.refreshRate+'Hz':'')+(item.widthMm&&item.heightMm?' · '+item.widthMm+'×'+item.heightMm+'mm':''))}
function displayLimits(){
  const item=currentDisplay(),available=!displayLoading&&item?.physicalPixelsAvailable===true,fullScreen=available&&!!config.fullScreen;
  $('width').max=available?item.width:16384;$('height').max=available?item.height:16384;updateDisplaySummary();
  $('strictPixels').checked=available&&!!config.strictPixels;$('strictPixels').disabled=!available||fullScreen;$('fullScreen').checked=fullScreen;$('fullScreen').disabled=!available;
  result('physical-pixels-status',displayLoading?'正在检测屏幕物理像素，确认后可开启严格显示。':available?'':'无法确认屏幕物理像素，严格显示与原生全屏暂不可用；普通窗口可继续使用，点击显示器旁的“刷新”重试。');
  for(const option of $('resolutionPreset').options){if(option.value==='native')option.disabled=!available;else if(/^\d+x\d+$/.test(option.value)){const [w,h]=option.value.split('x').map(Number);option.disabled=available&&(w>item.width||h>item.height)}}
  $('width').disabled=fullScreen;$('height').disabled=fullScreen;if(displayError)return;if(item)$('displayId').value=String(item.id);
  $('width').value=fullScreen?item.width:config.width;$('height').value=fullScreen?item.height:config.height;
  const size=config.width+'x'+config.height,preset=[...$('resolutionPreset').options].some(o=>o.value===size&&!o.disabled);$('resolutionPreset').value=fullScreen?'native':resolutionChoice==='custom'?'custom':preset?size:'custom';$('custom-size').hidden=$('resolutionPreset').value!=='custom';$('request-pixels').textContent=$('width').value+'×'+$('height').value;
}
function syncDisplaySettings(settings){for(const key of ['strictPixels','fullScreen'])if(typeof settings?.[key]==='boolean'){config[key]=settings[key];if(displayDraft&&Object.hasOwn(displayDraft,key))displayDraft[key]=settings[key]}}
async function saveDisplay(values){
  const revision=++displaySaveRequest;values={...displayDraft,...values,resolutionMode:resolutionChoice||'preset'};displayDraft=values;
  const request=call('save',values).then(r=>revision===displaySaveRequest?r:{ok:false,code:'display-save-superseded'});pendingSaves.add(request);
  let r;try{r=await request}finally{pendingSaves.delete(request)}if(r.code==='display-save-superseded')return r;
  if(r.ok){Object.assign(config,values);syncDisplaySettings(r.settings);displayDraft=undefined;displayError='';result('display-error','');displayLimits()}else if(r.code==='physical-pixels-unavailable'){if(displayDraft){delete displayDraft.strictPixels;delete displayDraft.fullScreen}if(resolutionChoice==='native')resolutionChoice=config.resolutionMode;displayLimits()}else{displayError=r.error||'请填写不超过所选屏幕物理分辨率的偶数像素尺寸';result('display-error',displayError)}return r;
}
function applyDisplayCapabilities(r){const draftId=displayError?Number($('displayId').value):null;displayItems=r.items;displayLoading=false;syncDisplaySettings(r.settings);if(!displayError&&!r.items.some(d=>d.id===config.displayId))config.displayId=r.items.find(d=>d.internal)?.id||r.items.find(d=>d.primary)?.id||r.items[0]?.id;selected($('displayId'),r.items.map(d=>({value:d.id,label:d.label+(d.physicalPixelsAvailable===true?' · '+d.width+'×'+d.height:''),annotation:d.primary?'主显示器':''})),draftId??config.displayId);displayLimits()}
async function displays(){const request=++displayRequest;displayLoading=true;displayLimits();try{const r=await call('displays');if(request!==displayRequest)return;applyDisplayCapabilities(r.ok?r:{items:displayItems.map(item=>({...item,physicalPixelsAvailable:false}))})}catch{if(request===displayRequest)applyDisplayCapabilities({items:displayItems.map(item=>({...item,physicalPixelsAvailable:false}))})}}
async function audioDevices(request=false){
  try{if(request){const stream=await navigator.mediaDevices.getUserMedia({audio:true});stream.getTracks().forEach(track=>track.stop())}const list=await navigator.mediaDevices.enumerateDevices();
    selected($('outputDevice'),list.filter(d=>d.kind==='audiooutput'&&d.deviceId!=='default'&&d.deviceId!=='communications').map((d,i)=>({value:d.deviceId,label:d.label||'输出设备'+(i+1),translate:!d.label})),config.outputDevice,'系统默认设备');
    selected($('inputDevice'),list.filter(d=>d.kind==='audioinput'&&d.deviceId!=='default'&&d.deviceId!=='communications').map((d,i)=>({value:d.deviceId,label:d.label||'输入设备'+(i+1),translate:!d.label})),config.inputDevice,'系统默认设备');
  }catch{toast('Windows未允许麦克风访问，请检查系统隐私设置')}
}
async function save(key,value){const request=call('save',{[key]:value});pendingSaves.add(request);let r;try{r=await request}finally{pendingSaves.delete(request)}if(!r.ok)return r;config[key]=value;if(key==='theme')theme(value==='dark'||value==='system'&&(await winplay.call('state')).dark);if(key==='language')applyLanguage();return r}
function showPage(page){if(page!=='peripheral')resetPeripheralInput?.();document.querySelectorAll('.nav').forEach(button=>button.classList.toggle('active',button.dataset.page===page));document.querySelectorAll('.page').forEach(node=>node.hidden=node.id!==page);$('receiver-footer').hidden=page==='about'||page==='donation'}
document.querySelectorAll('.nav').forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.page)));
function bindPeripherals(initial){
  const knob=$('knob'),face=$('knob-face'),pressButton=$('knob-press'),voice=$('voice-button'),turnStep=15;
  let angle=0,glowTimer,pressed=null,drag=null,siriPending=false,siriUntil=0,siriTimer,suppressClick=false;
  const client=new WinPlayPeripheralClient({send:winplay.input,focused:()=>window.winplayDesktop?.focused??(document.hasFocus()&&!document.hidden),
    invalidate(){reset(false);siriPending=false;clearTimeout(siriTimer)},
    change(state){
      if(pressed){const owner=state.selectOwner;if(owner?.source==='main'&&owner.pressId===pressed.pressId)pressed.observed=true;else if(pressed.observed)endPress(false)}
      updateControls();
    },
    result(result,request){
      if(request.command==='siri'){siriPending=false;updateControls()}
      if(request.action==='press'&&request.down&&result.status!=='written'&&pressed?.pressId===request.pressId)endPress(false);
    }
  });
  function updateControls(){const enabled=client.available();for(const id of ['knob-left','knob-right','knob-press','knob-back'])$(id).disabled=!enabled;voice.disabled=!enabled||siriPending||Date.now()<siriUntil;knob.setAttribute('aria-disabled',String(!enabled))}
  function glow(){knob.setAttribute('data-turning','');clearTimeout(glowTimer);glowTimer=setTimeout(()=>knob.removeAttribute('data-turning'),220)}
  function showTurn(degrees){angle=(angle+degrees)%360;face.style.transform='rotate('+angle+'deg)'}
  function endPress(send=true){
    const old=pressed;if(!old)return;pressed=null;knob.removeAttribute('data-pressed');pressButton.setAttribute('aria-pressed','false');
    if(old.id!==undefined&&old.control.hasPointerCapture(old.id))old.control.releasePointerCapture(old.id);
    if(send)client.send({command:'knob',action:'press',down:false,pressId:old.pressId},{release:true,epoch:old.epoch});
  }
  function beginPress(source){
    if(pressed||!client.available())return;
    const token={...source,pressId:client.nextPress(),epoch:client.state.epoch,observed:false};pressed=token;
    knob.setAttribute('data-pressed','');pressButton.setAttribute('aria-pressed','true');
    if(!client.send({command:'knob',action:'press',down:true,pressId:token.pressId}))endPress(false);
  }
  function sendTurn(steps){if(!client.available()||!Number.isSafeInteger(steps)||!steps)return;endPress();winplayKnobWheel.sendKnobRotation(steps,action=>client.send(action))}
  function rotate(steps){if(!client.available())return;glow();showTurn(steps*turnStep);sendTurn(steps)}
  function endDrag(pointerId=drag?.id){if(!drag||drag.id!==pointerId)return;drag=null;knob.removeAttribute('data-dragging');if(knob.hasPointerCapture(pointerId))knob.releasePointerCapture(pointerId)}
  function reset(send=true){endPress(send);endDrag();clearTimeout(glowTimer);knob.removeAttribute('data-turning')}
  resetPeripheralInput=()=>reset();
  window.addEventListener('winplay-knob',({detail})=>{
    if(detail.type==='rotate')rotate(detail.steps);
    else if(detail.down)beginPress({control:pressButton});
    else endPress();
  });
  window.addEventListener('winplay-initial-focus',updateControls);
  window.addEventListener('blur',()=>{reset();updateControls()});window.addEventListener('focus',updateControls);
  window.addEventListener('pagehide',()=>reset());document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();updateControls()});
  voice.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.repeat)event.preventDefault()});
  voice.addEventListener('click',event=>{if(event.detail>1||!client.available()||siriPending||Date.now()<siriUntil)return;siriPending=true;siriUntil=Date.now()+250;updateControls();siriTimer=setTimeout(updateControls,260);if(!client.send({command:'siri'})){siriPending=false;updateControls()}});
  $('knob-left').onclick=()=>rotate(-1);$('knob-right').onclick=()=>rotate(1);
  $('knob-back').onclick=()=>{
    if(!client.available())return;
    endPress();
    client.send({command:'knob',action:'back'});
  };
  $('knob-wheel-directions').hidden=!config.wheelAsKnob;
  for(const key of ['wheelAsKnob','wheelReverseVertical','wheelReverseHorizontal','simulationBackEnabled']){
    const control=$(key);control.checked=config[key];control.onchange=async()=>{control.disabled=true;try{await save(key,control.checked)}finally{control.checked=config[key];control.disabled=false;$('knob-wheel-directions').hidden=!config.wheelAsKnob}};
  }
  winplay.on(message=>{
    client.receive(message);
    if(message.type==='knob-wheel-motion'&&message.epoch===client.state.epoch&&client.state.ready&&message.steps){
      glow();showTurn(message.steps*turnStep);
    }
  });
  function pointerAngle(event,rect){const x=event.clientX-rect.left-rect.width/2,y=event.clientY-rect.top-rect.height/2;return Math.hypot(x,y)<10?null:Math.atan2(y,x)*180/Math.PI}
  function moveDrag(event){
    if(!drag||drag.id!==event.pointerId)return;
    if(!client.available()||(event.pointerType==='mouse'&&!(event.buttons&1))){endDrag();return}
    const rect=knob.getBoundingClientRect(),samples=event.getCoalescedEvents?.();
    for(const sample of samples?.length?samples:[event]){
      const previous=drag.angle;drag.angle=pointerAngle(sample,rect);
      if(previous===null||drag.angle===null){drag.pending=0;continue}
      const turn=(drag.angle-previous+540)%360-180;if(!turn)continue;
      glow();showTurn(turn);if(drag.pending&&Math.sign(drag.pending)!==Math.sign(turn))drag.pending=0;
      drag.pending+=turn;const steps=Math.trunc(drag.pending/turnStep);drag.pending-=steps*turnStep;sendTurn(steps);
    }
  }
  knob.addEventListener('pointerdown',event=>{if(event.button!==0||drag||!client.available())return;knob.focus({preventScroll:true});knob.setPointerCapture(event.pointerId);drag={id:event.pointerId,angle:pointerAngle(event,knob.getBoundingClientRect()),pending:0};knob.setAttribute('data-dragging','')});
  knob.addEventListener('pointermove',moveDrag);
  knob.addEventListener('pointerup',event=>{if(event.button!==0)return;if(drag?.id===event.pointerId)moveDrag({...event,pointerId:event.pointerId,pointerType:event.pointerType,buttons:1,clientX:event.clientX,clientY:event.clientY});endDrag(event.pointerId)});
  for(const name of ['pointercancel','lostpointercapture'])knob.addEventListener(name,event=>endDrag(event.pointerId));
  knob.addEventListener('keydown',event=>{if(event.key==='ArrowRight'||event.key==='ArrowUp'){event.preventDefault();rotate(1)}else if(event.key==='ArrowLeft'||event.key==='ArrowDown'){event.preventDefault();rotate(-1)}});
  for(const control of [knob,pressButton]){
    control.addEventListener('keydown',event=>{if(event.key!==' '&&event.key!=='Enter')return;event.preventDefault();suppressClick=true;if(!event.repeat)beginPress({control,key:event.key})});
    control.addEventListener('keyup',event=>{if(event.key!==' '&&event.key!=='Enter')return;event.preventDefault();if(pressed?.control===control&&pressed.key===event.key)endPress();setTimeout(()=>suppressClick=false,0)});
    control.addEventListener('blur',()=>{if(pressed?.control===control)endPress()});
  }
  pressButton.setAttribute('aria-pressed','false');
  pressButton.addEventListener('pointerdown',event=>{if(event.button!==0||pressed||!client.available())return;pressButton.setPointerCapture(event.pointerId);beginPress({control:pressButton,id:event.pointerId})});
  pressButton.addEventListener('pointermove',event=>{if(event.pointerType==='mouse'&&!(event.buttons&1)&&pressed?.id===event.pointerId)endPress()});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])pressButton.addEventListener(name,event=>{if(pressed?.id===event.pointerId&&(name!=='pointerup'||event.button===0))endPress()});
  window.addEventListener('mouseup',event=>{if(event.button===0){if(pressed?.id!==undefined)endPress();endDrag()}});
  pressButton.addEventListener('click',event=>{if(event.detail!==0||pressed||suppressClick)return;beginPress({control:pressButton});endPress()});
  updateControls();client.update(initial);
}
const donationMethods={wechat:'微信支付',alipay:'支付宝',alipayhk:'AlipayHK'};
document.querySelectorAll('.donation-code').forEach(button=>button.addEventListener('click',()=>{
  const method=button.dataset.method;if(!Object.hasOwn(donationMethods,method))return;
  text('donation-title',donationMethods[method]);const img=$('donation-image');img.src='donation/'+method+'.jpg';img.dataset.i18nAlt=donationMethods[method]+'收款码';img.alt=t(img.dataset.i18nAlt);$('donation-dialog').showModal();
}));
$('donation-close').onclick=()=>$('donation-dialog').close();
$('donation-paypal').onclick=()=>call('open-donation-paypal');
function format(ms){const seconds=Math.max(0,Math.floor((ms||0)/1000));return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')}
function metadata(s,artChanged){
  playing=s;if(artChanged){if(artUrl)URL.revokeObjectURL(artUrl);artBlob=s.artwork?.length?new Blob([new Uint8Array(s.artwork)],{type:s.artwork[0]===137?'image/png':'image/jpeg'}):null;artUrl=artBlob?URL.createObjectURL(artBlob):'';$('artwork').hidden=!artUrl;if(artUrl)$('artwork').src=artUrl;else $('artwork').removeAttribute('src')}
  if(s.title)literal('track-title',s.title);else text('track-title','未上报歌名');literal('track-artist',[s.artist,s.album].filter(Boolean).join(' · '));$('seek').max=s.durationMs||1;$('seek').disabled=!s.canSeek||!s.durationMs;position(s.positionMs);
  if('mediaSession' in navigator){if(!navigator.mediaSession.metadata)navigator.mediaSession.metadata=new MediaMetadata();const meta=navigator.mediaSession.metadata;meta.title=s.title;meta.artist=s.artist;meta.album=s.album;if(artChanged)meta.artwork=artUrl?[{src:artUrl,type:s.artwork?.[0]===137?'image/png':'image/jpeg'}]:[];navigator.mediaSession.playbackState=s.playing?'playing':'paused';for(const [name,index] of [['play',1],['pause',2],['previoustrack',5],['nexttrack',4]])navigator.mediaSession.setActionHandler(name,()=>winplay.input({command:'media',index}));try{navigator.mediaSession.setActionHandler('seekto',s.canSeek&&s.durationMs?event=>winplay.input({command:'seek',ms:Math.round(event.seekTime*1000)}):null)}catch{}}
}
function position(ms){$('seek').value=Math.min(playing.durationMs||1,ms||0);$('progress').textContent=format(ms)+' / '+format(playing.durationMs);if(navigator.mediaSession&&playing.durationMs>0){try{navigator.mediaSession.setPositionState({duration:playing.durationMs/1000,position:Math.min(playing.durationMs/1000,Math.max(0,(ms||0)/1000)),playbackRate:1})}catch{}}}
function renderLogs(){if(logs.length>1000)logs.splice(0,logs.length-1000);if(logs.length)literal('logs',logs.slice(-100).join('\n'));else text('logs','暂无日志');$('open-log').disabled=!logs.length}
function diagnosticLine(item){const elapsed=Number.isFinite(item.elapsedMs)?'  [+'+(item.elapsedMs/1000).toFixed(3)+'s]':'';return new Date(item.time||Date.now()).toLocaleTimeString()+elapsed+'  '+item.status+(item.detail?'\n'+item.detail:'')}
function renderUpdates(){
  const value=updateState||{};$('automatic-updates').checked=value.automatic!==false;$('check-updates').disabled=!!value.checking;text('check-updates',value.checking?'正在检查更新…':'检查更新');
  text('update-status',value.status||'尚未检查更新');
  const detail=value.detail||'',missing=value.release&&!value.release.installer;
  $('update-detail').hidden=!detail&&!missing;if(detail||missing)literal('update-detail',t(detail)+(detail&&missing?' · ':'')+(missing?t('没有适合当前架构的安装包'):''));
  $('download-update').hidden=!(value.release?.installer);$('download-update').disabled=!!value.checking;
}
function renderMediaFormat(){if(!mediaFormat)return;const o=mediaFormat;literal('actual-media-format',(o.codec==='pcm'?'PCM/16-bit':o.codec==='aac-lc'?'AAC-LC':o.codec.toUpperCase())+' · '+o.clockRate/1000+'kHz · '+formatText('{channels}声道',{channels:o.channels}))}
function result(id,source,detail=''){text(id,source);const node=$(id);node._resultDetail=detail;if(detail)node.textContent+='\n'+resultDetail(detail);node.hidden=!source&&!detail}
winplay.on(message=>{
  if(message.type==='desktopAction'){window.winplayDesktop?.receive(message.action);return}
  if(message.type==='peripheral-state'&&(!peripheralSnapshot||message.sequence>peripheralSnapshot.sequence))peripheralSnapshot=message;
  const failure=/失败|拒绝|未建立|超时|无法|没有检测|请选择|异常|错误|已断开/;
  if(message.type==='wired')renderWired(message.wired);
  if(message.type==='display-capabilities'&&config){++displayRequest;applyDisplayCapabilities(message)}
  if(message.type==='language'){locale=message.locale||locale;if(config){config.language=message.language||'system';$('language').value=config.language;applyLanguage()}}
  if(message.type==='updates'){updateState=message.updates||{};renderUpdates()}
  if(message.type==='close-behavior'){if(config)config.closeBehavior=message.value;$('closeBehavior').value=message.value;window.winplayDesktop?.refresh()}
  if(message.type==='appearance')theme(message.dark);
  if(message.type==='reconnect-wait'){state(true);text('side-status','等待自动重连')}
  if(message.type==='starting')$('lan-guide').hidden=true;
  if(message.type==='lan-guide'){text('lan-guide','电脑正在使用以太网。请在iPhone上打开“设置→Wi-Fi”，手动加入“{ssid}”，输入该Wi-Fi的密码。若已连接，请保持连接并等待CarPlay画面，无需反复点击启动接收。',{ssid:message.ssid});$('lan-guide').hidden=false}
  if(message.type==='starting'||message.type==='started'){lastReceiverStatus='';state(true);if(config)window.winplayAudio?.prepare(config).catch(()=>{})}
  if(message.type==='requested-fps'){$('fps-fallback').hidden=message.attempt>=message.requested;text('fps-fallback','当前已从{requested}fps回退至{attempt}fps',{requested:message.requested,attempt:message.attempt})}
  if(message.type==='status'||message.type==='diagnostic'){
    if(message.type==='status'){
      const detail=message.detail||'';
      const summary=(message.status+' '+detail).trim();
      if(message.status==='正在接收CarPlay视频'){
        if(running)showReceiverConnected();
      }else if(message.status==='视频通道正在重新连接'&&running){
        showReceiverRecovering(detail);
      }else if(failure.test(summary)||!['CarPlay已连接','视频通道正在重新连接'].includes(lastReceiverStatus)){
        lastReceiverStatus=summary;text('status',message.status);text('status-detail',detail);
      }
    }
    logs.push(diagnosticLine(message));renderLogs();
  }
  if(message.type==='connected'&&running)showReceiverConnected();
  if(message.type==='stopped'){
    $('lan-guide').hidden=true;
    const failed=failure.test(lastReceiverStatus);state(false);metadata({title:'',artist:'',album:'',playing:false,canSeek:false,durationMs:0,positionMs:0},true);
    if(navigator.mediaSession){navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState='none';for(const action of ['play','pause','previoustrack','nexttrack','seekto']){try{navigator.mediaSession.setActionHandler(action,null)}catch{}}}
    if(!failed){lastReceiverStatus='';text('status','接收已停止');text('status-detail','可以重新启动接收。')}mediaFormat=undefined;text('actual-media-format','等待iPhone协商');
  }
  if(message.type==='metrics'){$('show-video').disabled=!(running&&message.decodedWidth);$('metric-request').textContent=message.requested+'fps';$('metric-attempt').textContent=running?message.attempt+'fps':'—';$('metric-received').textContent=running?message.receivedFps.toFixed(1)+'fps':'—';$('metric-decoded').textContent=running?(message.decodedFps||0).toFixed(1)+'fps':'—';if(message.decodedWidth)text('video-size','实际解码尺寸：{width}×{height}',{width:message.decodedWidth,height:message.decodedHeight})}
  if(message.type==='audio-config'&&message.opts.media){mediaFormat=message.opts;renderMediaFormat()}
  if(message.type==='now-playing')metadata(message.state,message.artChanged);if(message.type==='position')position(message.positionMs);window.winplayAudio?.handle(message);
});
(async()=>{
  const r=await call('state');if(!r.ok)return;config=r.settings;config.language=config.language||'system';locale=r.locale||navigator.language;resolutionChoice=config.resolutionMode;updateState=r.updates||{};theme(r.dark);state(r.running);$('show-video').disabled=!(r.running&&r.stats?.decodedWidth);$('about-version').textContent=r.version;literal('architecture',r.architecture||'x64');
  if(r.recoveringVideo&&running)showReceiverRecovering();
  else if(r.connected&&running)showReceiverConnected();
  connectionFields();renderWired(r.wired);
  const changeConnectionType=async mode=>{
    if(mode===config.connectionType)return;
    const saved=await save('connectionType',mode);
    connectionFields();
    if(saved.ok)await refreshConnection();
  };
  $('wired-mode').onclick=()=>changeConnectionType('wired');
  $('wireless-mode').onclick=()=>changeConnectionType('wireless');
  $('autoStartUsb').checked=config.autoStartUsb;
  $('autoStartUsb').onchange=async()=>{
    await save('autoStartUsb',$('autoStartUsb').checked);
    $('autoStartUsb').checked=config.autoStartUsb;
  };
  $('refresh-wired').onclick=refreshConnection;
  for(const item of r.diagnostics||[])logs.push(diagnosticLine(item));renderLogs();text('auth-status',r.auth?'文件已就绪，等待iPhone验证':'缺少文件');
  bindNetworkEditing();
  for(const key of ['ssid','password','channel','fps','theme','closeBehavior','language']){$(key).value=config[fieldKey(key)];$(key).addEventListener('change',()=>save(fieldKey(key),['channel','fps'].includes(key)?Number($(key).value):$(key).value))}
  for(const key of ['targetBluetooth','targetUsb','inputDevice','outputDevice'])$(key).addEventListener('change',()=>save(fieldKey(key),$(key).value));
  $('networkInterface').addEventListener('change',async()=>{await save(fieldKey('networkInterface'),$('networkInterface').value);await networks()});
  $('network-auto').onclick=async()=>{invalidateNetworkRead('networkInterface');await save(fieldKey('networkInterface'),'');await networks()};
  $('network-action').onclick=()=>call($('network-action').dataset.operation);
  for(const key of ['mediaVolume','callVolume']){$(key).value=Math.round(config[key]*100);$(key==='mediaVolume'?'media-label':'call-label').textContent=$(key).value+'%';$(key).addEventListener('input',()=>{$(key==='mediaVolume'?'media-label':'call-label').textContent=$(key).value+'%';save(key,Number($(key).value)/100)})}
  $('lanAccessPointMac').addEventListener('change',()=>save('lanAccessPointMac',$('lanAccessPointMac').value.trim()));$('wirelessMode').addEventListener('change',async()=>{const mode=$('wirelessMode').value;++networkReadRequest;const saved=await save('wirelessMode',mode);if(!saved.ok){if($('wirelessMode').value===mode)$('wirelessMode').value=config.wirelessMode;return}if($('wirelessMode').value!==mode)return;result('network-result','');wirelessFields();await networks()});wirelessFields();
  $('strictPixels').onchange=()=>saveDisplay({strictPixels:$('strictPixels').checked});
  $('resolutionPreset').onchange=async()=>{const value=$('resolutionPreset').value;resolutionChoice=value;$('custom-size').hidden=value!=='custom';if(value==='native')await saveDisplay({fullScreen:true});else if(value==='custom')await saveDisplay({fullScreen:false,width:Number($('width').value),height:Number($('height').value)});else{const [width,height]=value.split('x').map(Number);await saveDisplay({fullScreen:false,width,height})}};
  $('width').oninput=$('height').oninput=()=>{$('request-pixels').textContent=($('width').value||'—')+'×'+($('height').value||'—')};
  $('width').onchange=$('height').onchange=()=>saveDisplay({width:Number($('width').value),height:Number($('height').value)});$('fullScreen').onchange=()=>saveDisplay({fullScreen:$('fullScreen').checked});$('displayId').onchange=()=>{const item=displayItems.find(d=>d.id===Number($('displayId').value));if(item){$('strictPixels').disabled=true;$('strictPixels').checked=false;for(const option of $('resolutionPreset').options)if(option.value==='native')option.disabled=true;saveDisplay({displayId:item.id})}};
  $('start').onclick=async()=>{const active=running;$('start').disabled=true;try{const saved=await Promise.all([...pendingSaves]);if(displayError){showPage('display');result('display-error',displayError);return}if(saved.some(value=>!value.ok&&value.code!=='display-save-superseded'))return;await window.winplayAudio.prepare(config);await call(active?'restart':'start')}finally{$('start').disabled=false}};$('stop').onclick=()=>call('stop');$('show-video').onclick=()=>call('show-video');
  $('audioEnabled').checked=config.audioEnabled!==false;$('audioEnabled').onchange=()=>save('audioEnabled',$('audioEnabled').checked);$('open-auth').onclick=()=>call('open-auth');$('open-log').onclick=()=>call('open-log');bindPeripherals(peripheralSnapshot&&peripheralSnapshot.sequence>(r.peripheral?.sequence??-1)?peripheralSnapshot:r.peripheral);
  $('autoReconnect').checked=config.autoReconnect===true;$('autoReconnect').onchange=()=>save('autoReconnect',$('autoReconnect').checked);
  $('refresh-status').onclick=async()=>{const value=await call('state');if(value.ok){text('auth-status',value.auth?'文件已就绪，等待iPhone验证':'缺少文件');logs.length=0;for(const item of value.diagnostics||[])logs.push(diagnosticLine(item));renderLogs();updateState=value.updates||updateState;renderUpdates()}};
  $('hotspot-settings').onclick=()=>call(config.wirelessMode==='lan'?'settings-location':'settings-hotspot');$('bluetooth-settings').onclick=()=>call('settings-bluetooth');$('refresh-bt').onclick=bluetooth;$('refresh-network').onclick=networks;$('refresh-displays').onclick=displays;$('refresh-audio').onclick=()=>audioDevices(true);
  $('import-auth').onclick=async()=>{const value=await winplay.call('import-auth');if(value.ok){text('auth-status','认证文件已更新');result('auth-result','认证材料已用Windows DPAPI保护保存')}else result('auth-result',value.error)};
  $('export-diagnostics').onclick=async()=>{const value=await winplay.call('export-diagnostics');result('log-result',value.ok?'日志已导出':value.error)};
  $('project-home').onclick=()=>call('open-project');$('release-notes').onclick=()=>call('open-release');$('download-update').onclick=()=>call('download-update');
  $('check-updates').onclick=async()=>{$('check-updates').disabled=true;text('check-updates','正在检查更新…');try{const value=await winplay.call('check-updates');if(value.updates)updateState=value.updates;else if(!value.ok)updateState={...updateState,checking:false,status:'检查更新失败',detail:value.error}}finally{renderUpdates()}};
  $('automatic-updates').onchange=async()=>{const button=$('automatic-updates');button.disabled=true;try{const value=await call('set-automatic-updates',{enabled:button.checked});if(value.updates)updateState=value.updates;else if(value.ok)updateState.automatic=button.checked;renderUpdates()}finally{button.disabled=false}};
  $('previous').onclick=()=>winplay.input({command:'media',index:5});$('playpause').onclick=()=>winplay.input({command:'media',index:3});$('next').onclick=()=>winplay.input({command:'media',index:4});$('seek').addEventListener('change',()=>winplay.input({command:'seek',ms:Math.round(Number($('seek').value))}));
  $('read-network').onclick=async()=>{
    if(networkReadBusy)return;const button=$('read-network'),mode=$('wirelessMode').value||config.wirelessMode,request=++networkReadRequest,before=[...pendingSaves],edits=new Map(networkEdits);
    const current=()=>request===networkReadRequest&&mode===config.wirelessMode&&mode===($('wirelessMode').value||config.wirelessMode);
    networkReadBusy=true;button.disabled=true;text('read-network','正在读取网络和密码…');result('network-result','');
    const operation=(async()=>{
      const previous=await Promise.all(before);if(!current())return {ok:true,ignored:true};if(previous.some(value=>!value.ok))return {ok:false};
      const value=await winplay.call('read-current-network',{mode});if(!current())return {ok:true,ignored:true};
      if(!value.ok){result('network-result',value.error||'未能读取当前网络，请检查网络设置后重试。');return value}
      if(value.mode&&value.mode!==mode)return {ok:true,ignored:true};
      if(typeof value.ssid!=='string'||!value.ssid){result('network-result','未能读取当前网络，请检查网络设置后重试。');return {ok:false}}
      const lan=mode==='lan',keys=lan?{ssid:'lanSsid',password:'lanPassword',channel:'lanChannel'}:{ssid:'ssid',password:'password',channel:'channel'},values={[keys.ssid]:value.ssid};
      if(lan)values.lanAccessPointMac=value.bssid||'';
      if(Number.isInteger(value.channel)&&value.channel>=(lan?1:0)&&value.channel<=196)values[keys.channel]=value.channel;
      const passwordRead=value.passwordRead!==false&&typeof value.password==='string'&&value.password.length>0,networkChanged=value.ssid!==config[keys.ssid];if(passwordRead)values[keys.password]=value.password;else if(networkChanged)values[keys.password]='';
      const saved=await call('save',values);if(!saved.ok){if(current())result('network-result',saved.error||'网络设置保存失败，请重试。');return saved}
      for(const [key,value] of Object.entries(values))if((networkEdits.get(key)||0)===(edits.get(key)||0))config[key]=value;
      if(!current())return {ok:true,ignored:true};
      wirelessFields();await networks();if(current())result('network-result',passwordRead?'已读取当前网络和密码。':networkChanged?'已读取新网络，未能读取密码；请手动填写。':'已读取当前网络，未能读取密码；已保留原密码。',value.warning||'');
      return saved;
    })().catch(error=>{if(current())result('network-result',error.message||'未能读取当前网络，请检查网络设置后重试。');return {ok:false}});pendingSaves.add(operation);
    try{return await operation}finally{pendingSaves.delete(operation);networkReadBusy=false;text('read-network','读取当前网络和密码');button.disabled=false}
  };
  $('collapse-sidebar').onclick=()=>document.body.classList.toggle('sidebar-collapsed');const resizer=$('sidebar-resizer');resizer.onpointerdown=e=>{resizer.setPointerCapture(e.pointerId);resizer.onpointermove=event=>{document.querySelector('aside').style.width=Math.max(150,Math.min(200,event.clientX))+'px'};resizer.onpointerup=()=>{resizer.onpointermove=null}};
  document.addEventListener('keydown',event=>{if(event.key!=='Enter'||event.defaultPrevented||event.ctrlKey||event.altKey||event.metaKey||$('receiver-footer').hidden||$('start').disabled)return;if(event.target.closest('button,select,summary')||event.target.matches('input[type=range],input[type=checkbox]'))return;event.preventDefault();event.target.blur?.();$('start').click()});
  let refreshing=false;window.addEventListener('focus',async()=>{if(refreshing)return;refreshing=true;try{await Promise.all([refreshConnection(),displays(),audioDevices()])}finally{refreshing=false}});applyLanguage();await Promise.all([refreshConnection(),displays(),audioDevices()]);navigator.mediaDevices.addEventListener('devicechange',()=>audioDevices());
})().catch(()=>toast('界面初始化失败，请重新打开WinPlay'));
