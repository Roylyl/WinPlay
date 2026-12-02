// Windows audio transport; decoding/capture runs in the Chromium WebCodecs
// renderer and uses Windows' default or selected endpoint. Wire format follows
// MacPlay's livi-gst-video/rust/audio and rust/mic implementations.
import dgram from 'node:dgram'
import { types } from 'node:util'
import { chachaOpen, chachaSeal, nonce64 } from './protocol/crypto'
export type CpAudioCodec='aac-lc'|'opus'|'pcm'
const send=(data:any)=>{if(process.connected)process.send?.(data)}
let nextId=1
const receivers=new Map<number,{data:dgram.Socket;control:dgram.Socket;active:boolean;started:boolean;volume:number;lastAuthenticatedNs:bigint}>()
export function audioReceiverLastActivityNs(id:number):bigint{return receivers.get(id)?.lastAuthenticatedNs||0n}
const transportStats=new Map<number,{packets:number;bytes:number;decryptErrors:number;forwarded:number;lastPacketAt:number}>()
export function reportAudioTransport(){for(const [id,stats] of transportStats)send({type:'diagnostic',status:'音频网络接收统计',detail:JSON.stringify({stream:id,...stats,lastPacketAt:undefined,silenceMs:stats.lastPacketAt?Date.now()-stats.lastPacketAt:undefined,active:receivers.get(id)?.active})})}
type MicOptions={phone:string;port:number;payloadType:number;codec:CpAudioCodec;sampleRate:number;channels:number;bitrate?:number;frameMs:number;device?:string}
type MicUplink={socket:dgram.Socket;key:Buffer;opts:MicOptions;ready:boolean;seq:number;timestamp:number;nonce:bigint;packets:number;rejected:number}
type MicFailure='bind'|'network'|'send'
const microphones=new Map<number,MicUplink>()
const maxMicBytes=65507-12-16-8 // IPv4 UDP payload, minus RTP, AEAD tag and transmitted nonce.
let staleMicPackets=0
export function audioStreamVolume(type:number,settings:{mediaVolume:number;callVolume:number}):number {
 return type===2?settings.callVolume:type===1?1:settings.mediaVolume
}
async function bind(s:dgram.Socket):Promise<number>{return new Promise((resolve,reject)=>{s.once('error',reject);s.bind({port:0,address:'::'},()=>{s.off('error',reject);s.on('error',()=>send({type:'status',status:'音频网络端口错误'}));resolve(s.address().port)})})}
export function decryptAudio(key:Buffer,b:Buffer){if(b.length<36)throw new Error('音频包太短');const nonce=Buffer.alloc(12);b.subarray(-8).copy(nonce,4);return chachaOpen(key,nonce,b.subarray(12,-8),b.subarray(4,12))}
export async function openAudioReceiver(key:Buffer,o:any,started?:(id:number,sample:number)=>void){const id=nextId++,data=dgram.createSocket('udp6'),control=dgram.createSocket('udp6');let dataPort:number,controlPort:number;try{[dataPort,controlPort]=await Promise.all([bind(data),bind(control)])}catch(e){try{data.close()}catch{}try{control.close()}catch{}throw e}
 const r={data,control,active:false,started:false,volume:1,lastAuthenticatedNs:0n};receivers.set(id,r);const stats={packets:0,bytes:0,decryptErrors:0,forwarded:0,lastPacketAt:0};transportStats.set(id,stats);send({type:'audio-config',id,opts:o});send({type:'diagnostic',status:'连接诊断：音频UDP端口就绪',detail:JSON.stringify({stream:id,dataPort,controlPort})});
 // Keep the callback with its receiver. An unrelated TCP connection must not
 // replace the established session's media-clock and microphone owner.
 data.on('message',b=>{if(receivers.get(id)!==r)return;stats.packets++;stats.bytes+=b.length;stats.lastPacketAt=Date.now();let raw:Buffer;try{raw=decryptAudio(key,b)}catch{stats.decryptErrors++;return}r.lastAuthenticatedNs=process.hrtime.bigint();if(!r.started){r.started=true;send({type:'diagnostic',status:'连接诊断：音频首包解密成功',detail:JSON.stringify({stream:id,packetBytes:b.length})});started?.(id,b.readUInt32BE(4))}if(r.active){stats.forwarded++;send({type:'audio',id,sample:b.readUInt32BE(4),sequence:b.readUInt16BE(2),data:raw})}})
 return {streamId:id,dataPort,controlPort}
}
export function setAudioReceiverActive(id:number,active:boolean){const r=receivers.get(id);if(r)r.active=active;send({type:'audio-active',id,active})}
export function setAudioReceiverVolume(id:number,level:number,_ms:number){const r=receivers.get(id);if(r)r.volume=level;send({type:'audio-volume',id,level})}
export function closeAudioReceiver(id:number){const r=receivers.get(id);if(r){const stats=transportStats.get(id);send({type:'diagnostic',status:'连接诊断：音频通道关闭',detail:JSON.stringify({stream:id,...stats,lastPacketAt:undefined})});transportStats.delete(id);r.data.close();r.control.close();receivers.delete(id)}send({type:'audio-close',id})}
function closeMicSocket(socket:dgram.Socket){
 // A close can race an asynchronous bind or a socket error.
 try{socket.close()}catch{}
}
function finishMic(id:number,reason?:MicFailure){
 const mic=microphones.get(id)
 if(!mic)return
 microphones.delete(id)
 closeMicSocket(mic.socket)
 send({type:'diagnostic',status:'连接诊断：麦克风上行已结束',detail:JSON.stringify({stream:id,packets:mic.packets,rejected:mic.rejected,reason})})
 send({type:'mic-state',id,state:reason?'error':'closed',reason})
 send({type:'mic-close',id})
}
export function openMicUplink(key:Buffer,opts:MicOptions){
 const id=nextId++
 const isIPv6=opts.phone.includes(':')
 let socket:dgram.Socket
 try{socket=dgram.createSocket(isIPv6?'udp6':'udp4')}catch{
  send({type:'mic-state',id,state:'error',reason:'bind'})
  return id
 }
 const mic:MicUplink={socket,key,opts,ready:false,seq:0,timestamp:0,nonce:0n,packets:0,rejected:0}
 microphones.set(id,mic)
 socket.on('error',()=>finishMic(id,mic.ready?'network':'bind'))
 send({type:'mic-state',id,state:'binding'})
 try{
  socket.bind({port:0,address:isIPv6?'::':'0.0.0.0'},()=>{
   if(microphones.get(id)!==mic){closeMicSocket(socket);return}
   mic.ready=true
   const {codec,sampleRate,channels,bitrate,frameMs,device}=opts
   send({type:'mic-open',id,opts:{codec,sampleRate,channels,bitrate,frameMs,device}})
   send({type:'mic-state',id,state:'ready'})
  })
 }catch{finishMic(id,'bind')}
 return id
}
export function micPacket(id:unknown,data:unknown,samples:unknown){
 const mic=typeof id==='number'&&Number.isSafeInteger(id)&&id>0?microphones.get(id):undefined
 if(!mic){staleMicPackets++;return}
 if(!mic.ready||!types.isUint8Array(data)||data.byteLength<1||data.byteLength>maxMicBytes||
    typeof samples!=='number'||!Number.isInteger(samples)||samples<=0||samples>9600){mic.rejected++;return}
 const header=Buffer.alloc(12)
 header[0]=0x80
 header[1]=mic.opts.payloadType&0x7f
 header.writeUInt16BE(mic.seq,2)
 header.writeUInt32BE(mic.timestamp,4)
 try{
  const nonce=nonce64(mic.nonce++)
  const sealed=chachaSeal(mic.key,nonce,Buffer.isBuffer(data)?data:Buffer.from(data),header.subarray(4))
  mic.socket.send(Buffer.concat([header,sealed,nonce.subarray(4)]),mic.opts.port,mic.opts.phone)
 }catch{finishMic(id as number,'send');return}
 if(microphones.get(id as number)!==mic)return
 mic.seq=(mic.seq+1)&65535
 mic.timestamp=(mic.timestamp+samples)>>>0
 if(++mic.packets===1)send({type:'mic-state',id,state:'sending'})
}
export function closeMicUplink(id:number){finishMic(id)}
export function closeMedia(){
 for(const id of [...receivers.keys()])closeAudioReceiver(id)
 for(const id of [...microphones.keys()])closeMicUplink(id)
 if(staleMicPackets)send({type:'diagnostic',status:'连接诊断：已忽略无对应麦克风流的输入',detail:JSON.stringify({packets:staleMicPackets})})
 staleMicPackets=0
}
