'use strict';
const byId=id=>document.getElementById(id);
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
const statusText=byId('status'),stats=byId('stats');
let receiver,active=false,frames=0,total=0,lastFrame=0,measured=performance.now();

let language=new URLSearchParams(location.search).get('language')||'zh-Hans';
const t=text=>WinPlayI18n.translate(text,language);
let statusSource='';
function showStatus(text){
  statusSource=text;
  statusText.textContent=t(text);
}
function translateControls(){
  document.documentElement.lang=language;
  document.title='WinPlay · iD8.5 '+t('仪表地图');
  byId('overlay').textContent=t('模拟仪表');
  byId('guide').textContent=t('安全区');
  byId('key').textContent=t('请求关键帧');
  byId('toggle').textContent=t(active?'停止地图':'请求地图');
  showStatus(statusSource);
}
function clear(){
  receiver?.close();
  receiver=undefined;
  frames=total=lastFrame=0;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  stats.textContent='1920 × 900';
  showStatus(active?'等待主屏连接和仪表地图流':'地图已停止');
}
function requestKey(){instrument.send({command:'cluster-key'})}
function toggle(){
  active=!active;
  clear();
  translateControls();
  byId('key').disabled=!active;
  instrument.send({command:'cluster-active',active});
}
function configure(message){
  clear();
  showStatus('已收到配置，等待关键帧');
  receiver=new WinPlayVideoReceiver({
    Decoder:VideoDecoder,Chunk:EncodedVideoChunk,requestKey,
    ack:({frameId,generation},state)=>instrument.send({command:'cluster-ack',frameId,generation,...state}),
    fail:showStatus,
    recover:reason=>showStatus(t('正在恢复')+' · '+reason),
    output(frame){
      if(canvas.width!==frame.displayWidth||canvas.height!==frame.displayHeight){
        canvas.width=frame.displayWidth;
        canvas.height=frame.displayHeight;
      }
      ctx.drawImage(frame,0,0);
      if(statusSource)showStatus('');
      if(!lastFrame)stats.textContent=canvas.width+' × '+canvas.height;
      lastFrame=performance.now();
      frames++;
      total++;
    }
  });
  receiver.configure(message);
}
instrument.listen(message=>{
  if(message.type==='language'){language=message.language;translateControls();return}
  if(!active)return;
  if(message.type==='cluster-ended')clear();
  if(message.type==='cluster-reconnect')showStatus('请在主窗口点击“应用并重新连接”以启用仪表地图');
  if(message.type==='cluster-requested')showStatus('已请求仪表地图，等待 Type 111 视频配置');
  if(message.type==='cluster-config')configure(message);
  if(message.type==='cluster-frame')receiver?.decode(message);
});
for(const [button,layer] of [['overlay','gauges'],['guide','safe']]){
  byId(button).onclick=()=>{
    const target=byId(layer);
    target.hidden=!target.hidden;
    byId(button).setAttribute('aria-pressed',String(!target.hidden));
  };
}
setInterval(()=>{
  const now=performance.now();
  if(lastFrame){
    stats.textContent=canvas.width+' × '+canvas.height+' · '+Math.round(frames*1000/(now-measured))+' FPS · '+total;
    if(now-lastFrame>3000&&!statusText.textContent)showStatus('超过 3 秒未收到新画面');
  }
  frames=0;
  measured=now;
},1000);
byId('toggle').onclick=toggle;
byId('key').onclick=requestKey;
window.addEventListener('unload',()=>receiver?.close());
toggle();
