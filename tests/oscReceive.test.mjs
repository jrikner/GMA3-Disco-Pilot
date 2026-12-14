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
