// Exercise OS multicast delivery without sending any traffic to the LAN.
// The test adapter translates the loopback address, which normal routes reject.
import dgram from 'node:dgram'
import { once } from 'node:events'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { createDanteReceiver } from '../../electron/danteAudio.cjs'

const config = {address:'192.0.2.1', group:'239.255.229.76', channels:2, channel:2, sampleRate:48000, bits:24, framesPerPacket:48}
let blocks = 0
const sender = dgram.createSocket('udp4')
const states = []
const rx = createDanteReceiver({
  listInterfaces:()=>[{address:config.address}],
  onStatus:status=>states.push(status.state),
  onAudio:pcm=>{
    assert.equal(pcm.length,480)
    assert(pcm.every(s=>s===0.25))
    blocks++
  },
  createSocket(opts){
    const sock = dgram.createSocket(opts)
    const adapter = new EventEmitter()
    for(const event of ['close','error']) sock.on(event,(...args)=>adapter.emit(event,...args))
    sock.on('message',(data,from)=>{
      if(from.address==='127.0.0.1' && from.port===sender.address().port)
        adapter.emit('message',data,{address:config.address})
    })
    adapter.bind = (...args)=>sock.bind(...args)
    adapter.addMembership = (group,address)=>{
      assert.equal(address,config.address)
      sock.addMembership(group,'127.0.0.1')
    }
    adapter.close = ()=>sock.close()
    return adapter
  },
})
try {
  sender.bind(0,'127.0.0.1')
  await once(sender,'listening')
  sender.setMulticastInterface('127.0.0.1')
  sender.setMulticastTTL(0)
  sender.setMulticastLoopback(true)
  await rx.start(config)
  for(const [group,expected] of [['239.255.229.77',0],[config.group,1]]){
    for(let n=0;n<10;n++){
      const packet=Buffer.alloc(9+48*6)
      packet[0]=2
      packet.writeUInt32BE(n*48,5)
      for(let i=0;i<48;i++) packet.writeIntBE(2097152,9+i*6+3,3)
      await new Promise((resolve,reject)=>sender.send(packet,4321,group,e=>e?reject(e):resolve()))
    }
    await new Promise(r=>setTimeout(r,75))
    assert.equal(blocks,expected,group)
  }
  await new Promise(r=>setTimeout(r,400))
  assert.deepEqual(states,['waiting','receiving','waiting'])
  console.log('OS multicast loopback passed. Selected group only, 480 samples on channel 2, then loss detected.')
} finally {sender.close();rx.stop()}
