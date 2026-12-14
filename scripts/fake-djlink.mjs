// Loopback unless explicitly pointed at a private test interface. Never use on a show network.
import dgram from 'node:dgram'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { interfaces } from '../electron/djLink.cjs'
import { buildBeat, buildKeepAlive, buildOnAir } from '../electron/djLinkPackets.cjs'

const nic = interfaces().find(i => process.argv[2] ? i.address === process.argv[2] : i.internal)
if (!nic) throw Error('Unknown test interface')
const socket = dgram.createSocket('udp4')
socket.bind(0, nic.address)
await once(socket, 'listening')
const mask = nic.netmask.split('.')
const target = nic.internal ? nic.address : nic.address.split('.').map((n, i) => n | (255 - mask[i])).join('.')
if (!nic.internal) socket.setBroadcast(true)
const send = (packet, port = 50001) => socket.send(packet, port, target)
const start = Date.now()
let at = start
try {
  for (let i = 0; i < 16; i++) {
    await wait(Math.max(0, at - Date.now()))
    const multiplier = i < 10 ? 1 : 1.0625
    if (i % 3 === 0) {
      for (const number of [1, 2, 0x21]) send(buildKeepAlive({ number, kind: number === 0x21 ? 2 : 1 }), 50000)
    }
    send(buildOnAir({ channels: [i < 9, i >= 4, false, false] }))
    for (const number of [1, 2]) {
      if ((number === 1 && i >= 12) || (number === 2 && i < 4)) continue
      send(buildBeat({ number, bpm: 128, multiplier: number === 1 ? 1 : multiplier,
        beatInBar: i % 4 + 1, nextBeatMs: Math.round(60000 / 128) }))
    }
    if (i === 0 || i === 10) console.log(JSON.stringify({ at: Date.now(), bpm: 128 * multiplier }))
    at += 60000 / (128 * multiplier)
  }
} finally { socket.close() }
