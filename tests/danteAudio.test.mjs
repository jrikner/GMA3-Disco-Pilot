import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createDanteReceiver, validateRoute } from '../electron/danteAudio.cjs'

const route = { address: '10.20.30.5', group: '239.255.42.7', sampleRate: 48000, channels: 2, bits: 24, channel: 2 }
const transmitter = '10.20.30.10'
function packet(start, frames = 48, values = [-0.5, 0.25], format = route) {
  const { sampleRate, bits, channels } = format
  const width = bits / 8
  const b = Buffer.alloc(9 + frames * channels * width)
  b[0] = 2
  b.writeUInt32BE(Math.floor(start / sampleRate) >>> 0, 1)
  b.writeUInt32BE(start % sampleRate, 5)
  for (let i = 0; i < frames * channels; i++) {
    b.writeIntBE(values[i % values.length] * 2 ** (bits - 1), 9 + i * width, width)
  }
  return b
}

function rig({ delayBind, failJoin, onLevel } = {}) {
  const sockets = [], blocks = [], statuses = [], timers = new Set()
  let time = 0, connected = true
  const receiver = createDanteReceiver({
    now: () => time,
    listInterfaces: () => connected ? [{ name: 'en1', address: route.address }] : [],
    every: f => { timers.add(f); return f },
    cancel: f => timers.delete(f),
    createSocket(options) {
      assert.deepEqual(options, { type: 'udp4', reuseAddr: true })
      const socket = new EventEmitter()
      socket.bind = (port, group, done) => {
        socket.bound = [port, group]
        socket.finish = done
        if (!delayBind) done()
      }
      socket.addMembership = (group, address) => {
        if (failJoin) throw Error('Join failed')
        socket.joined = [group, address]
      }
      socket.close = () => { socket.closed = true; socket.emit('close') }
      socket.feed = (b, address = transmitter) => socket.emit('message', b, { address })
      sockets.push(socket)
      return socket
    },
    onLevel,
    onAudio: samples => blocks.push(samples),
    onStatus: status => statuses.push(status.state),
  })
  return {
    ...receiver, blocks, statuses, sockets, timers,
    feed: (...args) => sockets.at(-1).feed(...args),
    disconnect: () => { connected = false },
    tick(ms) { time += ms; for (const f of timers) f() },
  }
}

test('Dante accepts only explicit local IPv4, native multicast and bounded PCM layouts', async () => {
  assert.deepEqual(validateRoute({ ...route, ignored: true, source: '' }), route)
  for (const patch of [
    { group: '239.255.0.256' }, { group: '239.69.42.7' }, { group: '239.255.3.04' },
    { address: '*' }, { address: '127.0.0.1' }, { address: '0.0.0.0' },
    { source: '239.255.0.1' }, { source: 'hostname' }, { port: 5004 },
    { bits: 20 }, { channels: 65 }, { channels: 0 }, { sampleRate: 48001 },
    { framesPerPacket: 249 }, { framesPerPacket: -1 }, { channel: '1' },
    { channel: 0 }, { channel: 1.5 }, { channel: 3 }, { secondChannel: 2 }, { secondChannel: 3 },
  ]) assert.equal(validateRoute({ ...route, ...patch }), null, JSON.stringify(patch))
  const r = rig()
  await assert.rejects(r.start(null), /multicast/)
  await assert.rejects(r.start({ ...route, address: '192.168.1.1' }), /network unavailable/)
  assert.equal(r.sockets.length, 0)
})

test('Dante reads signed big endian PCM at every supported depth and sample rate', async () => {
  for (const bits of [16, 24, 32]) for (const sampleRate of [44100, 48000, 88200, 96000, 176400, 192000]) {
    const format = { ...route, bits, sampleRate, channels: 3, channel: 3 }
    const r = rig()
    await r.start(format)
    assert.deepEqual(r.sockets[0].bound, [4321, route.group])
    assert.deepEqual(r.sockets[0].joined, [route.group, route.address])
    const frames = sampleRate / 100
    const base = (2 ** 32) * sampleRate - 15
    for (let i = 0; i < 2 * frames; i += 32) {
      r.feed(packet(base + i, 32, [0.25, 0.125, -1, 0, 0, 0.875], format))
    }
    assert.equal(r.blocks.length, 2)
    assert.notEqual(r.blocks[0], r.blocks[1])
    let index = 0
    for (const block of r.blocks) {
      assert(block instanceof Float32Array)
      assert.equal(block.length, frames)
      for (const value of block) assert.equal(value, index++ % 2 ? 0.875 : -1)
    }
    assert.deepEqual(r.statuses, ['waiting', 'receiving'])
    r.stop()
    assert.equal(r.timers.size, 0)
    assert(r.sockets[0].closed)
  }
})

test('Dante validates packet shape and addresses before pinning the first sender and mixing stereo', async () => {
  const r = rig()
  await r.start({ ...route, secondChannel: 1, framesPerPacket: 48 })
  const invalid = packet(0)
  invalid.writeUInt32BE(48000, 5)
  for (const bad of [Buffer.alloc(8), Buffer.alloc(9), invalid, packet(0, 47), packet(0, 250), packet(0).subarray(1)]) {
    r.feed(bad, '10.20.30.11')
  }
  r.feed(packet(0), '127.0.0.1')
  assert.deepEqual(r.statuses, ['waiting'])
  for (let i = 0; i < 480; i += 48) {
    r.feed(packet(i))
    r.feed(packet(i + 48, 48, [0, 0]), '10.20.30.11')
  }
  assert.equal(r.blocks.length, 1)
  assert(r.blocks[0].every(value => value === -0.125))
})

test('Dante drops duplicates and late packets, conceals short gaps and discards partial stale audio', async () => {
  const r = rig()
  await r.start({ ...route, source: transmitter })
  r.feed(packet(0), '10.20.30.11')
  assert.deepEqual(r.statuses, ['waiting'])
  r.feed(packet(0))
  r.feed(packet(0))
  r.feed(packet(96))
  r.feed(packet(48))
  for (let i = 144; i < 480; i += 48) r.feed(packet(i))
  assert.equal(r.blocks.length, 1)
  assert(r.blocks[0].every((v, i) => v === (i >= 48 && i < 96 ? 0 : 0.25)))
  r.feed(packet(480))
  r.feed(packet(96000, 48, [0, 0.75]))
  assert.equal(r.blocks.length, 1)
  r.tick(300)
  r.feed(packet(96000, 48, [0, 0.75]))
  assert.deepEqual(r.statuses, ['waiting', 'receiving', 'waiting'])
  for (let i = 0; i < 480; i += 48) r.feed(packet(i, 48, [0, -0.25]))
  assert.equal(r.statuses.at(-1), 'receiving')
  assert.equal(r.blocks.length, 2)
  assert(r.blocks[1].every(v => v === -0.25))
  r.disconnect()
  r.tick(2000)
  assert.equal(r.statuses.at(-1), 'error')
  assert(r.sockets[0].closed)
  assert.equal(r.timers.size, 0)
  r.feed(packet(480))
  assert.equal(r.statuses.at(-1), 'error')
})

test('Dante bounds burst delivery and rejects old callbacks after a route switch', async () => {
  const r = rig({ delayBind: true })
  const first = r.start(route)
  const second = r.start({ ...route, group: '239.255.0.1' })
  await assert.rejects(first, /cancelled/)
  r.sockets[0].finish()
  assert(!r.sockets[0].joined)
  r.sockets[1].finish()
  await second
  r.sockets[0].emit('error', Error('late error'))
  r.sockets[0].feed(packet(0))
  assert.deepEqual(r.statuses, ['waiting'])
  for (let i = 0; i < 48000; i += 48) r.feed(packet(i))
  assert.equal(r.blocks.length, 5)
  r.tick(0.5)
  for (let i = 0; i < 100; i++) r.feed(packet(48000))
  r.tick(9.5)
  for (let i = 48000; i < 48480; i += 48) r.feed(packet(i))
  assert.equal(r.blocks.length, 6)
  r.sockets[1].emit('error', Error('network down'))
  assert.deepEqual(r.statuses, ['waiting', 'receiving', 'error'])
  assert(r.sockets.every(s => s.closed))
  assert.equal(r.timers.size, 0)
  r.stop()
})

test('Dante releases resources on multicast membership and bind failures', async () => {
  const r = rig({ failJoin: true })
  await assert.rejects(r.start(route), /Join failed/)
  assert(r.sockets[0].closed)
  assert.equal(r.timers.size, 0)
  const pending = rig({ delayBind: true })
  const started = pending.start(route)
  pending.sockets[0].emit('error', Error('bind failed'))
  await assert.rejects(started, /bind failed/)
  assert(pending.sockets[0].closed)
  assert.equal(pending.timers.size, 0)
})

test('Dante meters count accepted packets only, retain independent peaks and clear stale energy',async()=>{
  const levels=[]
  const r=rig({onLevel:s=>levels.push(s)})
  await r.start({...route,secondChannel:1})
  r.feed(packet(0))
  r.feed(packet(0))
  r.tick(100)
  assert.deepEqual(levels[0],{health:'incomplete',blocks:0,packets:1,interval:1,a:0.25,b:0.5,peak:0.125,rms:0.125})
  r.tick(100)
  assert.deepEqual(levels[1],{health:'incomplete',blocks:0,packets:1,interval:0,a:0,b:0,peak:0,rms:0})
  r.feed(packet(48,48,[0,0]))
  r.tick(100)
  assert.deepEqual(levels[2],{health:'incomplete',blocks:0,packets:2,interval:1,a:0,b:0,peak:0,rms:0})
  r.stop()
  r.tick(200)
  assert.equal(levels.length,3)
})

test('R10-03 sparse packets, dropout, delivered digital silence and valid PCM remain distinct',async()=>{
  const levels=[]
  const r=rig({onLevel:s=>levels.push(s)})
  await r.start(route)
  for(let i=0;i<30;i++) {r.feed(packet(i*4800,8));r.tick(100)}
  assert.equal(levels.at(-1).health,'incomplete')
  assert.equal(r.blocks.length,0)
  r.tick(300)
  assert.equal(levels.at(-1).health,'dropout')
  let start=0
  for(const signal of [false,true]) {
    for(let i=0;i<10;i++){
      for(let n=0;n<10;n++){r.feed(packet(start,48,signal?[0,.25]:[0,0]));start+=48}
      r.tick(10)
    }
    assert.equal(levels.at(-1).health,signal?'delivered':'silence')
  }
  r.stop()
})
