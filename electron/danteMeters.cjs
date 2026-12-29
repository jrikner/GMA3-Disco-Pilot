// Device meter telemetry only. Wire reference: netaudio-core (b80f276).
const dgram = require('node:dgram')
const {randomBytes} = require('node:crypto')
const {isIPv4} = require('node:net')

function frame(packet,id) {
  if(packet.length<27 || packet.length>4096 || packet.readUInt16BE()!==65535 ||
    packet.readUInt16BE(2)!==packet.length || packet.toString('hex',8,16)!==id ||
    packet.toString('latin1',16,24)!=='Audinate')return
  const version=packet[24]
  const wide=version===3
  const start=wide?30:27
  if(version<1 || version>3 || packet.length<start)return
  const cut=start+(wide?packet.readUInt16BE(26):packet[25])
  const end=cut+(wide?packet.readUInt16BE(28):packet[26])
  if(end>packet.length)return
  // 255 means unknown. 254 is the device's silence/mute indication.
  const values=(from,to)=>Array.from(packet.subarray(from,to),n=>n===255?null:n===254?-Infinity:-Math.max(0,n-1)/2)
  return {tx:values(start,cut),rx:values(cut,end)}
}

function subscription({device,address},port) {
  const name=Buffer.from(device)
  const size=(name.length+2)&~1
  const message=Buffer.alloc(60+size)
  function put(offset,...fields){
    fields.forEach((v,i)=>message.writeUInt16BE(v,offset+2*i))
  }
  put(0,0x1200,message.length,1,0x3010)
  message[12]=2
  randomBytes(5).copy(message,13)
  put(18,0,4,size+10,2,size+12,10)
  name.copy(message,30)
  put(30+size,1,1,size+16,1,port,1,0)
  Buffer.from(address.split('.').map(Number)).copy(message,44+size)
  put(48+size,port,0,0,0,port)
  const release=Buffer.from(message)
  release.writeUInt16BE(0,4)
  release.fill(0,message.length-16)
  return {message,release}
}

function watch(target,report) {
  const {address,source,device,id,port}=target
  if(![address,source].every(ip=>isIPv4(ip) && !/^(0|127)\./.test(ip) && +ip.split('.')[0]<224) ||
    source===address || !/^[a-f0-9]{16}$/.test(id) || !device || Buffer.byteLength(device)>63 ||
    /[\0-\x1f]/.test(device) || !Number.isInteger(port) || port<1 || port>65535)return ()=>{}
  const socket=dgram.createSocket('udp4')
  let timer, packets, closed=false
  function stop(){
    if(closed)return
    closed=true
    clearInterval(timer)
    try{
      if(packets)socket.send(packets.release,port,source,()=>socket.close())
      else socket.close()
    } catch {try{socket.close()}catch{}}
  }
  socket.on('error',stop)
  socket.on('message',(data,peer)=>{
    if(closed || peer.address!==source)return
    const meters=frame(data,id)
    if(meters)report({device,source,...meters})
  })
  socket.bind(0,address,()=>{
    if(closed)return
    packets=subscription(target,socket.address().port)
    const renew=()=>socket.send(packets.message,port,source,err=>{if(err)stop()})
    renew()
    timer=setInterval(renew,3000)
  })
  return stop
}

// Refresh from the renderer only while the picker is visible. A stalled or
// closed window loses its lease even if renderer cleanup never executes: the
// levels are cleared, never left standing, and the next renewal starts again.
function meterBank(targets,send,open=watch) {
  let last, clock, stops=[], ended=false
  const latest=new Map()
  function start(){
    last=Date.now()
    stops=targets.slice(0,16).map(t=>open(t,data=>latest.set(t,{data,at:Date.now()})))
    clock=setInterval(()=>{
      if(Date.now()-last>4500){ pause(); send([]); return }
      send([...latest.values()].filter(item=>Date.now()-item.at<1000).map(item=>item.data))
    },125)
  }
  function pause(){
    clearInterval(clock)
    clock=null
    stops.forEach(close=>close())
    latest.clear()
  }
  start()
  return {stop(){ ended=true; if(clock)pause() },renew(){ if(ended)return; if(clock)last=Date.now(); else start() }}
}
module.exports={frame,subscription,meterBank}
