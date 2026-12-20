// Analysis only. Listen to existing multicast or request one temporary
// unicast flow for the selected transmitter. No clock or audio transmission.
const { createUnicastFlow } = require('./danteUnicast.cjs')
const dgram = require('node:dgram')
const { isIPv4 } = require('node:net')
const os = require('node:os')
const { performance } = require('node:perf_hooks')

const PORT = 4321
const HEADER = 9
const MAX_BYTES = 1500
const STALE_MS = 250
const sampleRates = [44100, 48000, 88200, 96000, 176400, 192000]

function unicast(address) {
  if (typeof address !== 'string' || !isIPv4(address)) return false
  const first = parseInt(address, 10)
  return first > 0 && first !== 127 && first < 224
}

function interfaces() {
  const result = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (!item.internal && item.family === 'IPv4' && unicast(item.address)) {
        result.push({ name, address: item.address })
      }
    }
  }
  return result
}

const positive = (n, max) => Number.isInteger(n) && n > 0 && n <= max

// Validate the full layout again at the IPC boundary, including manual and
// restored routes. The audio header itself doesn't identify the PCM format.
function validateRoute(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const { address, group, sampleRate, bits, channels, channel, secondChannel, framesPerPacket, source } = input
  const direct = input.kind === 'unicast'
  if (input.kind != null && !direct && input.kind !== 'multicast') return null
  if (!unicast(address) || !sampleRates.includes(sampleRate) || ![16, 24, 32].includes(bits) ||
      !positive(channels, 64) || !positive(channel, channels)) return null
  const route = { address, sampleRate, bits, channels, channel }
  if (direct) {
    const { port, fpp, dbcp, dbcp1, device, name } = input
    if (group != null || !unicast(source) || source === address || port !== 4455 ||
        !Array.isArray(fpp) || fpp.length !== 2 ||
        !positive(fpp[0], (MAX_BYTES - HEADER) / ((secondChannel == null ? 1 : 2) * bits / 8)) ||
        !positive(fpp[1], fpp[0]) || !positive(dbcp, 0xffff) ||
        (dbcp1 != null && !positive(dbcp1, 0xffff)) ||
        (framesPerPacket != null && framesPerPacket !== fpp[0])) return null
    Object.assign(route, { kind:'unicast', source, port, dbcp, fpp:[...fpp] })
    if (dbcp1 != null) route.dbcp1 = dbcp1
    if (typeof device === 'string') route.device = device.slice(0, 255)
    if (typeof name === 'string') route.name = name.slice(0, 255)
  } else {
    if (typeof group !== 'string' || !isIPv4(group) || !group.startsWith('239.255.') ||
        (input.port != null && input.port !== PORT)) return null
    route.group = group
  }
  if (!direct && framesPerPacket != null) {
    if (!positive(framesPerPacket, (MAX_BYTES - HEADER) / (channels * bits / 8))) return null
    route.framesPerPacket = framesPerPacket
  }
  if (secondChannel != null) {
    if (!positive(secondChannel, channels) || secondChannel === channel) return null
    route.secondChannel = secondChannel
  }
  if (source != null && source !== '') {
    if (!unicast(source)) return null
    route.source = source
  }
  return route
}

function createStream(route, audio, onPacket) {
  const { bits, sampleRate, channel, secondChannel, framesPerPacket } = route
  const width = bits / 8
  const stride = route.channels * width
  const scale = 2 ** (1 - bits)
  const left = HEADER + width * (channel - 1)
  const right = secondChannel ? HEADER + width * (secondChannel - 1) : 0
  const blockFrames = sampleRate / 100
  let block = new Float32Array(blockFrames)
  let filled = 0
  let sender = route.source
  let lastTime = -Infinity
  let lastSecond, nextOffset
  let credit = 0
  let creditTime = -Infinity

  function append(value) {
    block[filled++] = value
    if (filled === blockFrames) {
      const completed = block
      block = new Float32Array(blockFrames)
      filled = 0
      audio(completed)
    }
  }

  return function receive(packet, address, now) {
    if (sender ? sender !== address : !unicast(address)) return false
    const length = packet.length - HEADER
    if (length <= 0 || packet.length > MAX_BYTES || length % stride !== 0) return false
    const frames = length / stride
    if (framesPerPacket && frames !== framesPerPacket) return false

    // Byte 0 is opaque. Both media time fields and signed PCM are big endian.
    const seconds = packet.readUInt32BE(1)
    const offset = packet.readUInt32BE(5)
    if (offset >= sampleRate) return false
    const elapsed = now - lastTime
    let gap = 0, broken = false
    if (elapsed >= STALE_MS) {
      // A restarted transmitter may have a new clock. Discard partial audio.
      if (seconds === lastSecond && offset + frames === nextOffset) return false
      filled = 0
    } else {
      // Signed subtraction on seconds handles rollover, including packets
      // whose final samples lie in the following second.
      gap = ((seconds - lastSecond) | 0) * sampleRate + offset - nextOffset
      if (gap < 0) return false
      broken = gap > 0
      if (gap > blockFrames) {
        filled = 0
        gap = 0
      }
    }

    // Limit a backlogged socket to 50 ms of decoding and IPC, regardless
    // of packet timestamps. Never allocate in proportion to a timestamp jump.
    credit = Math.min(blockFrames * 5, credit + (now - creditTime) * sampleRate / 1000)
    creditTime = now
    if (credit < gap + frames) return false
    credit -= gap + frames
    sender = address
    lastTime = now
    lastSecond = seconds
    nextOffset = offset + frames
    for (let i = 0; i < gap; i++) append(0)
    let peakA=0, peakB=0, peak=0, energy=0
    for (let i = 0; i < length; i += stride) {
      const a = packet.readIntBE(i + left, width)
      const b = right ? packet.readIntBE(i + right, width) : 0
      const mono = right ? (a + b) / 2 : a
      peakA = Math.max(peakA, Math.abs(a))
      peakB = Math.max(peakB, Math.abs(b))
      peak = Math.max(peak, Math.abs(mono))
      energy+=mono*mono
      append(mono * scale)
    }
    onPacket(peakA * scale, peakB * scale, peak * scale,energy*scale*scale,frames,broken)
    return true
  }
}

function createDanteReceiver({
  onAudio, onLevel, onStatus = () => {}, createSocket = dgram.createSocket,
  listInterfaces = interfaces, now = () => performance.now(),
  every = setInterval, cancel = clearInterval,
}) {
  let active, cleanup
  function close(reason) {
    const current = active
    if (!current) return cleanup
    active = null
    if (current.timer != null) cancel(current.timer)
    cleanup=current.flow?.stop()
    try { current.socket.close() } catch { /* socket never bound */ }
    if (!current.ready) current.reject(Error(reason))
    return cleanup
  }
  function stop() {
    return close('Dante input cancelled.')
  }

  async function start(config) {
    stop()
    const route = validateRoute(config)
    if (!route) throw Error('Check the Dante multicast or unicast address, channels and audio format.')
    const available = () => listInterfaces().some(row => row.address === route.address)
    if (!available()) throw Error('Dante network unavailable. Check your Ethernet connection.')
    return new Promise((resolve, reject) => {
      const direct = route.kind === 'unicast'
      const socket = createSocket(direct ? { type: 'udp4' } : { type: 'udp4', reuseAddr: true })
      const session = { socket, reject, ready: false }
      active = session
      let last = -Infinity
      let receiving = false
      // A new flow carries only the chosen TX channels, in request order.
      const layout = direct ? {
        ...route, channels:route.secondChannel ? 2 : 1, channel:1,
        secondChannel:route.secondChannel ? 2 : null, framesPerPacket:route.fpp[0],
      } : route
      let blocks=0, discontinuity=false, since=now()
      let packets=0, interval=0, peak=0, a=0, b=0, power=0, count=0
      const receive = createStream(layout, samples => {
        blocks++
        if (active === session) onAudio?.(samples)
      }, (left,right,mix,energy,frames,broken) => {
        discontinuity ||= broken
        power+=energy
        count+=frames
        packets++
        interval++
        a=Math.max(a,left)
        b=Math.max(b,right)
        peak=Math.max(peak,mix)
      })
      const waiting = () => onStatus({ state: 'waiting', message: 'Waiting for Dante audio on ' + (route.group || route.device || route.source) })
      function fail(error) {
        if (active !== session) return
        const message = 'Dante input stopped. ' + (error.code || error.message)
        close(message)
        if (session.ready) onStatus({ state: 'error', message })
      }
      socket.on('error', fail)
      socket.on('close', () => fail(Error('The audio socket closed.')))
      socket.on('message', (packet, remote) => {
        if (active !== session || !session.ready) return
        if (direct && !session.flow.accepts(remote)) return
        const time = now()
        if (!receive(packet, remote.address, time) || active !== session) return
        if (direct) session.flow.received(remote.port, time)
        last = time
        if (!receiving) {
          receiving = true
          onStatus({ state: 'receiving', message: 'Receiving Dante from ' + remote.address })
        }
      })
      function ready() {
        if (active !== session) return
        let inspectAt = now() + 2000
        session.timer = every(() => {
          if (active !== session) return
          const time = now()
          if (time >= inspectAt) {
            inspectAt = time + 2000
            try {
              if (!available()) return fail(Error('Dante network disconnected.'))
            } catch (error) { return fail(error) }
          }
          if (onLevel) {
            const health = time-last >= STALE_MS ? 'dropout' :
              discontinuity || !blocks || count < (time-since)*route.sampleRate*0.0008 ? 'incomplete' :
              peak === 0 ? 'silence' : 'delivered'
            onLevel({packets,interval,peak,a,b,rms:count?Math.sqrt(power/count):0,health,blocks})
            since=time
            blocks=0
            discontinuity=false
            interval=peak=a=b=power=count=0
          }
          if (receiving && time - last >= STALE_MS) {
            receiving = false
            waiting()
          }
        }, 100)
        session.ready = true
        resolve()
        waiting()
      }
      try {
        // Multicast shares port 4321, so bind the group. Unicast uses a fresh
        // ephemeral endpoint on this interface and waits for acknowledgement.
        socket.bind(direct ? 0 : PORT, direct ? route.address : route.group, () => {
          if (active !== session) return
          try {
            if (direct) {
              session.flow = createUnicastFlow(route, socket, { createSocket, every, cancel, now }, fail)
              session.flow.start(ready)
            } else {
              socket.addMembership(route.group, route.address)
              ready()
            }
          } catch (error) { fail(error) }
        })
      } catch (error) { fail(error) }
    })
  }
  return { start, stop }
}

module.exports = { createDanteReceiver, validateRoute, interfaces }
