const os = require('node:os')
const dgram = require('node:dgram')
const { parseBeat, parseOnAir, parseKeepAlive, buildKeepAlive } = require('./djLinkPackets.cjs')
const { selectLink, endpoint, DEVICE_TIMEOUT, MIXER_TIMEOUT, fresh } = require('../src/djlink/liveDeck.js')

function interfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list
    .filter(x => x.family === 'IPv4')
    .map(({ address, netmask, internal }) => ({ name, address, netmask, internal })))
}

const ipv4 = value => value.split('.').reduce((n, octet) => (n << 8) | Number(octet), 0)

function createReader(selected, emit) {
  const subnetList = list => [list].flat().map(i => {
    const mask = ipv4(i.netmask)
    return { mask, network: ipv4(i.address) & mask }
  })
  let subnets = subnetList(selected)
  const devices = new Map()
  let live, serial = 0, last = -Infinity, dirty = true

  function tick(now, immediate) {
    for (const [key, d] of devices) {
      if (now < d.seen || now - d.seen >= DEVICE_TIMEOUT) {
        devices.delete(key)
        dirty = true
      } else if (d.channels && now - d.flagsAt >= MIXER_TIMEOUT) {
        devices.set(key, { ...d, channels: null })
        dirty = true
      } else if (d.at != null && !fresh(d, now)) {
        devices.set(key, { ...d, at: null, bpm: null, effectiveBpm: null, count: 0 })
        dirty = true
      }
    }
    const rows = [...devices.values()]
    const next = selectLink(rows, 'auto', null, live, now)
    if (next.live?.serial !== live?.serial) dirty = true
    live = next.live
    // Deliver every player's beats promptly, including a non-default paired player.
    if (!dirty || (!immediate && now - last < 100)) return
    last = now
    dirty = false
    emit({ listening: true, devices: rows, channels: next.channels, live })
  }

  function receive(port, bytes, address, now, delegated = false) {
    const sender = ipv4(address)
    const subnet = subnets.find(({ mask, network }) => (sender & mask) === network)
    if (!subnet) return
    const device = port === 50000 && parseKeepAlive(bytes)
    const flags = port === 50001 && parseOnAir(bytes)
    const beat = port === 50001 && parseBeat(bytes)
    const packet = device || flags || beat
    if (!packet) return
    const { number } = packet
    const key = endpoint({ address, number })
    const old = devices.get(key)
    if (!old && devices.size >= 128) return
    const role = flags || [2,3].includes(device?.kind) || number === 33 ? 'mixer'
      : device?.kind === 4 ? 'software'
      : device && device.kind !== 1 ? 'other'
      : number >= 1 && number <= 6 ? 'player' : 'other'
    if (beat && (role !== 'player' || (old && old.role !== 'player'))) return
    // A broadcast can reach two network adapters at almost the same time.
    if (beat && old?.at != null && now >= old.at && now - old.at < 20 &&
        beat.beatInBar === old.beatInBar && beat.bpm === old.bpm && beat.multiplier === old.multiplier) return
    const mac = device?.mac && !/^(?:0{12}|f{12})$/.test(device.mac) ? device.mac : null
    const same = old && old.role === role && now >= old.seen && now - old.seen < DEVICE_TIMEOUT &&
      !(mac && old.mac && mac !== old.mac)
    const prior = same ? old : { count: 0 }
    const row = { ...prior, address, number, role, seen: now, network: subnet.network, name: packet.name || prior.name || '',
      mac: mac || prior.mac || null }
    if (flags) Object.assign(row, { channels: flags.channels, flagsAt: now })
    if (beat) Object.assign(row, { ...beat, name: beat.name || row.name, at: now, serial: ++serial,
      count: prior.count + 1, effectiveBpm: beat.bpm * beat.multiplier })
    // The same player on a new address: its old entry would count as a second player with that number for 10 s.
    if (mac) for (const [other, d] of devices)
      if (other !== key && d.mac === mac && d.number === number && d.role === role) devices.delete(other)
    devices.set(key, row)
    dirty = true
    tick(now, (beat || delegated) && key)
  }
  function updateNetworks(next) {
    subnets = subnetList(next)
    for (const [key, d] of devices) {
      if (!subnets.some(s => s.network === d.network && (ipv4(d.address) & s.mask) === s.network)) {
        devices.delete(key)
        dirty = true
      }
    }
  }
  return { receive, tick, updateNetworks }
}

function listen(address, emit) {
  let adapter
  // A renewed DHCP lease changes the address, not the adapter the operator chose.
  const available = () => {
    const all = interfaces()
    if (address === '*') return all.filter(i => !i.internal)
    const exact = all.filter(i => i.address === address)
    return exact.length ? exact : all.filter(i => i.name === adapter && !i.internal)
  }
  const selected = available()
  adapter = selected[0]?.name
  if (!selected.length) throw Error('No matching network. Connect the DJ network and scan again.')
  const reader = createReader(selected, emit)
  const sockets = new Map()
  let closed = false, bound = 0, timer
  function release() {
    clearInterval(timer)
    timer = null
    bound = 0
    for (const socket of sockets.values()) {
      try { socket.close() } catch { /* bind failed */ }
    }
    sockets.clear()
  }
  function stop() {
    if (closed) return
    closed = true
    release()
  }
  // Cable, switch, sleep or DHCP: close, say so, and listen again when the network is back.
  function lost() {
    release()
    emit({ listening: false, devices: [], error: 'Network disconnected. Listening resumes when it returns.' })
    timer = setInterval(() => {
      let current
      try { current = available() } catch { return }
      if (!current.length) return
      clearInterval(timer)
      timer = null
      reader.updateNetworks(current)
      try { open() } catch { lost() }
    }, 2500)
  }
  function bind(port) {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sockets.set(port, socket)
    socket.on('error', error => {
      if (closed || sockets.get(port) !== socket) return
      release()
      closed = true
      emit({ listening: false, devices: [], error: 'Cannot listen on UDP ' + port + ' (' + error.code + ')' })
    })
    socket.on('message', (bytes, remote) => {
      if (!closed && bound === 2 && sockets.get(port) === socket) reader.receive(port, bytes, remote.address, Date.now())
    })
    socket.bind(port, () => {
      if (closed || timer || sockets.get(port) !== socket || ++bound !== 2) return
      reader.tick(Date.now())
      let refreshAt = Date.now() + 2500
      timer = setInterval(() => {
        const now = Date.now()
        if (now >= refreshAt) {
          refreshAt = now + 2500
          let current
          try { current = available() } catch { current = [] }
          if (!current.length) {
            lost()
            return
          }
          reader.updateNetworks(current)
        }
        reader.tick(now)
      }, 100)
    })
  }
  function open() {
    bind(50000)
    bind(50001)
  }
  try { open() } catch (error) { stop(); throw error }
  // Beat Link needs exclusive ownership of the announcement socket. Keep
  // receiving live beats and mixer flags on 50001 throughout the handoff.
  stop.delegateDiscovery = enabled => {
    if (closed || !timer || bound !== 2) throw Error('Wait for device discovery to start.')
    const socket = sockets.get(50000)
    if (enabled && socket) {
      sockets.delete(50000)
      socket.close()
    } else if (!enabled && !socket) bind(50000)
  }
  stop.announce = ({ number, name, address, mac, kind }) => {
    if (closed || sockets.has(50000) || number < 1 || number > 255) return
    reader.receive(50000, buildKeepAlive({ number, name, kind:kind??0, mac: mac?.replaceAll(':', '') }), address, Date.now(), true)
  }
  return stop
}

module.exports = { interfaces, createReader, listen }
