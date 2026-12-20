// Record with no arguments. Replay only to loopback with --replay [file].
import dgram from 'node:dgram'
import fs from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { interfaces } from '../electron/djLink.cjs'

const ports = [50000, 50001, 50002]
const file = 'djlink-capture.jsonl'
if (process.argv[2] === '--replay') {
  const socket = dgram.createSocket('udp4')
  const loopback = interfaces().find(n => n.internal).address
  const lines = createInterface({ input: fs.createReadStream(process.argv[3] || file) })
  let offset
  try {
    for await (const line of lines) {
      const { at, port, data } = JSON.parse(line)
      if (!Number.isFinite(at) || !ports.includes(port)) throw Error('Invalid capture')
      offset ??= Date.now() - at
      await wait(Math.max(0, at + offset - Date.now()))
      await new Promise((resolve, reject) => socket.send(Buffer.from(data, 'base64'), port, loopback,
        error => error ? reject(error) : resolve()))
    }
  } finally { socket.close() }
} else {
  const local = process.argv[2] === '--loopback'
  if (process.argv.length > 2 && !local) throw Error('Expected no arguments, --loopback or --replay [file]')
  const host = local ? interfaces().find(n => n.internal).address : undefined
  const fd = fs.openSync(file, 'wx', 0o600)
  const sockets = ports.map(port => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    socket.on('message', (buffer, remote) => {
      const row = { at: Date.now(), port, address: remote.address, sourcePort: remote.port, data: buffer.toString('base64') }
      fs.writeSync(fd, JSON.stringify(row) + '\n')
    })
    socket.bind(port, host, () => console.log('Recording UDP', port))
    return socket
  })
  process.once('SIGINT', () => {
    sockets.forEach(s => s.close())
    fs.closeSync(fd)
  })
}
