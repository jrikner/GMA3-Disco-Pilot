import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createDanteReceiver, validateRoute } from '../electron/danteAudio.cjs'

const route = {
  kind:'unicast', address:'192.0.2.8', source:'192.0.2.17', port:4455, channels:64,
  device:'TX', name:'Mix', channel:31, sampleRate:48000, bits:24,
  dbcp:0x1004, dbcp1:0x1200, fpp:[8,2],
}
const id = Buffer.from('010203040506','hex')
const mediaFrom = { address:route.source, port:14337 }
const controlFrom = { address:route.source, port:4455 }

function rig() {
  const sockets = [], events = [], audio = []
  const timers = new Map()
  let ms = 0
  const receiver = createDanteReceiver({
    now:()=>ms,
    every(fn,delay) { timers.set(fn, delay); return fn },
    cancel:fn=>timers.delete(fn),
    listInterfaces:()=>[{ address:route.address, name:'en7' }],
    onStatus:status=>events.push(status), onAudio:block=>audio.push(block),
    createSocket(options) {
      assert.deepEqual(options, { type:'udp4' })
      const socket = new EventEmitter()
      const port = 51000 + sockets.length
      socket.sent = []
      socket.bind = (requested, address, cb) => {
        assert.equal(requested, 0)
        assert.equal(address, route.address)
        cb()
      }
      socket.address = () => ({ port, address:route.address })
      socket.send = (bytes, remotePort, address, cb) => {
        assert(!socket.closed)
        socket.sent.push({bytes, remotePort, address})
        cb()
        if (bytes.readUInt16BE(6)===0x101) {
          const ack=Buffer.from(bytes)
          ack.writeUInt16BE(1,8)
          socket.emit('message',ack,{address,port:remotePort})
        }
      }
      socket.close = () => { socket.closed = true; socket.emit('close') }
      sockets.push(socket)
      return socket
    },
  })
  function ack(code = 1, version = route.dbcp1) {
    const b = Buffer.alloc(code === 1 ? 16 : 10)
    b.writeUInt16BE(version)
    b.writeUInt16BE(b.length, 2)
    sockets.at(-1).sent[0].bytes.copy(b, 4, 4, 8)
    b.writeUInt16BE(code, 8)
    id.copy(b, 10)
    return b
  }
  function tick(delta) {
    ms += delta
    for (const [fn] of timers) fn()
  }
  return { ...receiver, audio, events, timers, tick, sockets, ack }
}

function pcm(offset, stereo = false) {
  const b = Buffer.alloc(9 + 8 * (stereo ? 6 : 3))
  b[0] = 2
  b.writeUInt32BE(321, 1)
  b.writeUInt32BE(offset, 5)
  for (let i=9; i<b.length; i+=3) {
    b.writeIntBE(stereo && (i - 9) % 6 === 3 ? -2097152 : 4194304, i, 3)
  }
  return b
}

test('Dante validates advertised unicast attributes and channel selection before opening a socket', async () => {
  const r = rig()
  assert.deepEqual(validateRoute(route), route)
  for (const patch of [
    {source:'224.0.0.1'}, {source:'127.0.0.1'}, {source:route.address}, {source:null},
    {kind:'multicast'}, {group:'239.255.0.1'}, {port:4440}, {dbcp:0}, {dbcp1:'0x1200'},
    {channel:65}, {secondChannel:65}, {secondChannel:31}, {bits:20}, {fpp:[1,8]}, {fpp:[0,0]},
    {fpp:[8]}, {fpp:[512,2]}, {framesPerPacket:16},
  ]) await assert.rejects(r.start({...route,...patch}), /Dante/)
  assert.equal(r.sockets.length, 0)
})

for (const stereo of [false,true]) test('Dante requests, monitors and releases a temporary ' + (stereo ? 'stereo' : 'mono') + ' flow', async () => {
  const r = rig()
  const pending = r.start({...route, secondChannel:stereo ? 7 : null})
  const [media,control] = r.sockets
  assert.equal(control.sent.length, 1)
  const { bytes:b, remotePort, address } = control.sent[0]
  assert.equal(address, route.source)
  assert.equal(remotePort, 4455)
  assert.equal(b.readUInt16BE(0),0x1102)
  assert.equal(b.readUInt16BE(2),b.length)
  assert.equal(b.readUInt32BE(6),0x01000000)
  assert.equal(b.readUInt32BE(12),48000)
  assert.equal(b.readUInt32BE(16),24)
  assert.equal(b.readUInt16BE(20),1)
  assert.equal(b.readUInt16BE(22),stereo ? 2 : 1)
  assert.equal(b.readUInt16BE(26),31)
  if (stereo) assert.equal(b.readUInt16BE(28),7)
  const headerEnd = stereo ? 30 : 28
  assert.equal(b.readUInt16BE(headerEnd), headerEnd + 2)
  assert.equal(b.readUInt16BE(headerEnd+6),8)
  const hostAt = b.readUInt16BE(10)
  const nameAt = b.readUInt16BE(headerEnd+8)
  assert.equal(hostAt,headerEnd+22)
  assert.match(b.toString('ascii', hostAt, nameAt),/^DiscoPilot-[a-f0-9]{12}\x00$/)
  assert.match(b.toString('ascii', nameAt, nameAt+16),/^DP-[a-f0-9]{12}\x00$/)
  const endpoint = b.readUInt16BE(24)
  assert.equal(endpoint % 8, 0)
  assert.equal(b.readUInt16BE(endpoint), 0x0802)
  assert.equal(b.readUInt16BE(endpoint+2), media.address().port)
  assert.deepEqual(Array.from(b.subarray(endpoint+4)), [192,0,2,8])
  media.emit('message',pcm(0,stereo),mediaFrom)
  control.emit('message',r.ack(),{...controlFrom,port:4440})
  control.emit('message',r.ack(),{...controlFrom,address:'192.0.2.99'})
  for (const offset of [0,2,4,6]) {
    const bad = r.ack()
    bad[offset] ^= 0x80
    control.emit('message',bad,controlFrom)
  }
  assert.deepEqual(r.events,[])
  control.emit('message',r.ack(1,stereo ? route.dbcp1 : 0x1102),controlFrom)
  await pending
  assert.equal(r.events[0].state,'waiting')
  media.emit('message',pcm(0,stereo),{...mediaFrom,address:'192.0.2.18'})
  media.emit('message',pcm(0,!stereo),{...mediaFrom,port:14338})
  assert.equal(r.events.length,1)
  for (let i=0; i<480; i+=8) {
    media.emit('message',pcm(i,stereo),mediaFrom)
    media.emit('message',pcm(i+8,stereo),{...mediaFrom,port:14338})
  }
  assert.equal(r.audio.length,1)
  assert(r.audio[0].every(v => v === (stereo ? 0.125 : 0.5)))
  assert.equal(r.events[1].state,'receiving')
  assert.deepEqual([...r.timers.values()].sort(),[100,250])
  r.tick(250)
  assert.deepEqual(media.sent,[{bytes:Buffer.from([0x13,0x37]),remotePort:14337,address:route.source}])
  r.stop()
  r.stop()
  assert.equal(r.timers.size,0)
  assert.equal(control.sent.length,2)
  const release = control.sent[1]
  assert.equal(release.bytes.readUInt16BE(6),0x0101)
  assert.deepEqual(release.bytes.subarray(10),id)
  assert.equal(release.address,route.source)
  assert.equal(release.remotePort,4455)
  assert(media.closed && control.closed)
})

test('Dante rejects denied or missing acknowledgements without a retry or releasing other flows', async () => {
  for (const [code,error] of [[0x0301,/rate mismatch/],[0x0315,/free transmit/],[0x0302,/format/],[0,/No response/]]) {
    const r = rig()
    const pending = r.start(route)
    const [media,control] = r.sockets
    if (code) control.emit('message',r.ack(code),controlFrom)
    else r.tick(3000)
    await assert.rejects(pending,error)
    r.tick(6000)
    r.stop()
    assert.equal(r.timers.size,0)
    assert.equal(media.sent.length,0)
    assert.equal(control.sent.length,1)
    assert(media.closed && control.closed)
  }
})

test('Dante releases a silent confirmed subscription, and suppresses callbacks after cancellation', async () => {
  const r = rig()
  const pending = r.start(route)
  const [media,control] = r.sockets
  const ack = r.ack()
  control.emit('message',ack,controlFrom)
  await pending
  r.tick(3250)
  assert.equal(control.sent.length,2)
  assert.equal(media.sent.length,0)
  assert.equal(r.events.at(-1).state,'error')
  assert.equal(r.timers.size,0)
  const retry = r.start(route)
  const next = r.sockets[3]
  r.stop()
  await assert.rejects(retry,/cancelled/)
  next.emit('message',r.ack(),controlFrom)
  control.emit('message',ack,controlFrom)
  assert.equal(next.sent.length,1)
  assert.equal(r.timers.size,0)
  assert(r.sockets.every(s=>s.closed))
})

test('Dante switching transmitters isolates old sockets and releases each confirmed handle once', async () => {
  const r = rig()
  const original = r.start(route)
  const [media,control] = r.sockets
  const ack = r.ack()
  control.emit('message',ack,controlFrom)
  await original
  media.emit('message',pcm(0),mediaFrom)
  const source = '192.0.2.18'
  const replacement = r.start({...route,source})
  const [, ,nextMedia,nextControl] = r.sockets
  assert(media.closed && control.closed)
  assert.equal(control.sent.length, 2)
  assert.deepEqual(control.sent[1].bytes.subarray(10),id)
  const secondAck = r.ack()
  secondAck.fill(0x24,10)
  nextControl.emit('message',secondAck,controlFrom)
  nextControl.emit('message',secondAck,{...controlFrom,address:source})
  await replacement
  control.emit('error',Error('late control error'))
  media.emit('error',Error('late audio error'))
  for (let i=0; i<480; i+=8) {
    media.emit('message',pcm(i),mediaFrom)
    nextMedia.emit('message',pcm(i),mediaFrom)
  }
  assert.equal(r.audio.length,0)
  nextMedia.emit('message',pcm(0),{...mediaFrom,address:source})
  nextMedia.emit('error',Error('disconnected'))
  r.stop()
  assert.equal(r.events.at(-1).state,'error')
  assert.equal(nextControl.sent.length,2)
  assert.equal(nextControl.sent[1].address,source)
  assert.deepEqual(nextControl.sent[1].bytes.subarray(10),secondAck.subarray(10))
  assert.equal(r.timers.size,0)
  assert(r.sockets.every(s=>s.closed))
})

test('R10-07 failed and unacknowledged release retain the exact outstanding handle',async()=>{
  for (const fail of [true,false]){
    const r=rig()
    const started=r.start(route)
    const control=r.sockets[1]
    control.emit('message',r.ack(),controlFrom)
    await started
    let calls=0
    control.send=(packet,port,host,cb)=>{calls++;assert.deepEqual(packet.subarray(10),id);cb(fail?Error('send failed'):null)}
    const result=await r.stop()
    assert.equal(result.confirmed,false)
    assert.match(result.reason,fail?/failed/:/unconfirmed/)
    assert.equal(result.handle,id.toString('hex'))
    await r.stop()
    assert.equal(calls,1)
  }
})
test('BUG-046: a lost request is sent once more, and a flow opened twice is given back', async () => {
  const r = rig()
  const pending = r.start(route)
  const control = r.sockets[1]
  r.tick(250)
  assert.equal(control.sent.length, 1)
  r.tick(250)
  r.tick(250)
  assert.equal(control.sent.length, 2)
  assert.deepEqual(control.sent[1].bytes, control.sent[0].bytes)
  const first = r.ack(), second = r.ack()
  second[15] ^= 1
  control.emit('message', first, controlFrom)
  control.emit('message', first, controlFrom)
  assert.equal(control.sent.length, 2, 'the same flow answered twice stays')
  control.emit('message', second, controlFrom)
  assert.equal(control.sent.length, 3)
  assert.equal(control.sent[2].bytes.readUInt16BE(6), 0x101)
  assert.deepEqual(control.sent[2].bytes.subarray(10, 16), second.subarray(10, 16))
  await r.stop()
  assert.deepEqual(control.sent.at(-1).bytes.subarray(10, 16), first.subarray(10, 16))
  await pending.catch(() => {})
})
