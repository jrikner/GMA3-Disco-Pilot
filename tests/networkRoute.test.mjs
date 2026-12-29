import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { networkRoute } from '../electron/networkRoute.cjs'
import { networkInterfaces } from 'node:os'

const host = Object.values(networkInterfaces()).flat().find(i => i.internal && i.family === 'IPv4').address
const options = { host, port: 8000 }

test('route check works on loopback without a listener', async () => {
  assert.deepEqual(await networkRoute(options), { address: host })
})

test('route check closes on failure and never needs a send method', async () => {
  const socket = new EventEmitter()
  let closed = false
  socket.close = () => { closed = true }
  socket.connect = () => socket.emit('error', new Error('EHOSTUNREACH'))
  assert.deepEqual(await networkRoute(options, () => socket), { error: 'EHOSTUNREACH' })
  assert.equal(closed, true)
  // Node hands a failed connect to the callback, without an error event.
  closed = false
  socket.connect = (port, target, done) => done(new Error('ENETUNREACH'))
  assert.deepEqual(await networkRoute(options, () => socket), { error: 'ENETUNREACH' })
  assert.equal(closed, true)
  socket.connect = (port, target, done) => done()
  socket.address = () => ({ address: '0.0.0.0' })
  assert.match((await networkRoute(options, () => socket)).error, /No network route/)
})

test('invalid input never opens a socket or looks up a hostname', async () => {
  for (const invalid of [{ host: 'invalid' }, { port: 0 }, { port: 65536 }]) {
    assert.ok((await networkRoute({ ...options, ...invalid }, assert.fail)).error)
  }
})

import { uniqueUuid } from '../scripts/uniqueMacUuid.cjs'

test('Mac packaging changes only the launcher UUID and rejects unknown formats', () => {
  const binary = Buffer.alloc(80)
  for (const [at, value] of [[0, 0xfeedfacf], [4, 0x100000c], [16, 2], [20, 32], [36, 8], [40, 0x1b], [44, 24]]) {
    binary.writeUInt32LE(value, at)
  }
  const first = uniqueUuid(Buffer.from(binary))
  const second = uniqueUuid(Buffer.from(binary))
  assert.notDeepEqual(first.subarray(48, 64), second.subarray(48, 64))
  assert.deepEqual(first.fill(0, 48, 64), binary)
  assert.throws(() => uniqueUuid(Buffer.alloc(80)))
  assert.throws(() => uniqueUuid(binary.subarray(0, 56)))
})
