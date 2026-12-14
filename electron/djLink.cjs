const os = require('node:os')
const dgram = require('node:dgram')
const { parseBeat, parseOnAir, parseKeepAlive } = require('./djLinkPackets.cjs')
const { liveDeck } = require('../src/djlink/liveDeck.js')

function interfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list
    .filter(x => x.family === 'IPv4')
    .map(({ address, netmask, internal }) => ({ name, address, netmask, internal })))
}

const ipv4 = value => value.split('.').reduce((n, octet) => (n << 8) | Number(octet), 0)

function createReader(selected, emit) {
  const mask = ipv4(selected.netmask)
  const network = ipv4(selected.address) & mask
  const devices = new Map()
  let mixer, live, serial = 0, last = -Infinity, dirty = true

  function tick(now, beatNumber) {
    for (const [number, d] of devices) {
      if (now - d.seen >= 7000) {
        devices.delete(number)
        dirty = true
      }
    }
    if (mixer && now - mixer.at >= 7000) { mixer = null; dirty = true }
    const next = liveDeck([...devices.values()], mixer?.channels, live, now)
    if (next?.serial !== live?.serial) dirty = true
    live = next
    if (!dirty || (now - last < 100 && !(live && beatNumber === live.number))) return
    last = now
    dirty = false
    emit({ listening: true, devices: [...devices.values()], channels: mixer?.channels ?? null, live })
  }

  function receive(port, bytes, address, now) {
    if ((ipv4(address) & mask) !== network) return
    const device = port === 50000 && parseKeepAlive(bytes)
    const flags = port === 50001 && parseOnAir(bytes)
    const beat = port === 50001 && parseBeat(bytes)
    if (device) {
      const old = devices.get(device.number)
      const prior = old?.address === address ? old : { count: 0 }
      devices.set(device.number, { ...prior, address, name: device.name, number: device.number, seen: now })
    } else if (flags) {
      mixer = { channels: flags.channels, at: now }
    } else if (beat && beat.number >= 1 && beat.number <= 6) {
      const old = devices.get(beat.number)
      if (old && old.address !== address) return
      devices.set(beat.number, { ...old, seen: now, address, ...beat, at: now, serial: ++serial,
        count: (old?.count ?? 0) + 1, effectiveBpm: beat.bpm * beat.multiplier })
    } else return
    dirty = true
    tick(now, beat?.number)
  }
  return { receive, tick }
}

function listen(address, emit) {
  const selected = interfaces().find(i => i.address === address)
  if (!selected) throw Error('Select an available network interface.')
  const reader = createReader(selected, emit)
  const sockets = []
  let closed = false, bound = 0, timer
  function stop() {
    if (closed) return
    closed = true
    clearInterval(timer)
    for (const socket of sockets) {
      try { socket.close() } catch { /* bind failed */ }
    }
  }
  for (const port of [50000, 50001]) {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sockets.push(socket)
    socket.on('error', error => {
      if (closed) return
      stop()
      emit({ listening: false, devices: [], error: 'Cannot listen on UDP ' + port + ' (' + error.code + ')' })
    })
    socket.on('message', (bytes, remote) => {
      if (!closed && bound === 2) reader.receive(port, bytes, remote.address, Date.now())
    })
    socket.bind(port, () => {
      if (++bound !== 2 || closed) return
      reader.tick(Date.now())
      timer = setInterval(() => reader.tick(Date.now()), 100)
    })
  }
  return stop
}

module.exports = { interfaces, createReader, listen }
