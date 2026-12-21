/**
 * The reply port (electron/oscReceive.cjs): it answers only once it listens or has failed,
 * and a port another program holds is reported, not silently shared.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { Server } from 'node-osc'
import { openReceive } from '../electron/oscReceive.cjs'

const createServer = (port) => new Server(port, '0.0.0.0')

function holdPort() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4')
    socket.bind(0, '0.0.0.0', () => resolve(socket))
  })
}

test('a reply port another program holds is reported as in use', async () => {
  const other = await holdPort()
  const port = other.address().port
  const result = await openReceive(port, { createServer })
  other.close()
  result.server?.close()
  assert.equal(result.success, false)
  assert.match(result.error, new RegExp(`port ${port} is in use`))
})

test('a free reply port resolves once it listens, and receives', async () => {
  const free = await holdPort()
  const port = free.address().port
  await new Promise((resolve) => free.close(resolve))
  const result = await openReceive(port, { createServer })
  assert.equal(result.success, true)
  const got = new Promise((resolve) => result.server.once('message', resolve))
  const sender = dgram.createSocket('udp4')
  // "/dp/ping" with no arguments, as OSC bytes
  const packet = Buffer.concat([Buffer.from('/dp/ping\0\0\0\0'), Buffer.from(',\0\0\0')])
  sender.send(packet, port, '127.0.0.1')
  assert.deepEqual(await got, ['/dp/ping'])
  sender.close()
  await new Promise((resolve) => result.server.close(resolve))
})

test('a second app on the same reply port is told the port is in use', async () => {
  const free = await holdPort()
  const port = free.address().port
  await new Promise((resolve) => free.close(resolve))
  // The first app opens the port the way the app does, through node-osc with reuseAddr.
  const first = await openReceive(port, { createServer })
  assert.equal(first.success, true)
  const second = await openReceive(port, { createServer })
  second.server?.close()
  await new Promise((resolve) => first.server.close(resolve))
  assert.equal(second.success, false)
  assert.match(second.error, /in use/)
})

test('unreadable packets on the reply port are counted and ignored, and real replies still arrive', async () => {
  const { Server } = await import('node-osc')
  const counts = [], got = []
  const { success, server } = await openReceive(47913, { createServer: (p) => new Server(p, '127.0.0.1'), onBad: (n) => counts.push(n) })
  assert.equal(success, true)
  server.on('message', (m) => got.push(m))
  const from = { address: '127.0.0.1', port: 1 }
  for (const junk of ['hello', '', '/dp', '\0\0\0\0', '#bundle']) server._sock.emit('message', Buffer.from(junk), from)
  const pad = (s) => s + '\0'.repeat(4 - s.length % 4)
  server._sock.emit('message', Buffer.from(pad('/dp/ping') + pad(',s') + pad('t1')), from)
  assert.ok(counts.length >= 1)
  assert.deepEqual(got.at(-1), ['/dp/ping', 't1'])
  await new Promise((resolve) => server.close(resolve))
})
