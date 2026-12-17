// Receive an existing native Dante multicast flow for analysis only. No
// transmitter control, route changes, clock announcements or audio output.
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
  if (!unicast(address) || typeof group !== 'string' || !isIPv4(group) || !group.startsWith('239.255.') ||
      !sampleRates.includes(sampleRate) || ![16, 24, 32].includes(bits) || !positive(channels, 64) ||
      !positive(channel, channels) || (input.port != null && input.port !== PORT)) return null
  const route = { address, group, sampleRate, bits, channels, channel }
  if (framesPerPacket != null) {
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

function createStream(route, audio) {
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
    let gap = 0
    if (elapsed >= STALE_MS) {
      // A restarted transmitter may have a new clock. Discard partial audio.
      if (seconds === lastSecond && offset + frames === nextOffset) return false
      filled = 0
    } else {
      // Signed subtraction on seconds handles rollover, including packets
      // whose final samples lie in the following second.
      gap = ((seconds - lastSecond) | 0) * sampleRate + offset - nextOffset
      if (gap < 0) return false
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
    for (let i = 0; i < length; i += stride) {
      const a = packet.readIntBE(i + left, width)
      const mono = right ? (a + packet.readIntBE(i + right, width)) / 2 : a
      append(mono * scale)
    }
    return true
  }
}

function createDanteReceiver({
  onAudio, onStatus = () => {}, createSocket = dgram.createSocket,
  listInterfaces = interfaces, now = () => performance.now(),
  every = setInterval, cancel = clearInterval,
}) {
  let active
  function close(reason) {
    const current = active
    if (!current) return
    active = null
    if (current.timer != null) cancel(current.timer)
    try { current.socket.close() } catch { /* socket never bound */ }
    if (!current.ready) current.reject(Error(reason))
  }
  function stop() {
    close('Dante input cancelled.')
  }

  async function start(config) {
    stop()
    const route = validateRoute(config)
    if (!route) throw Error('Check the Dante multicast address, channels and audio format.')
    const available = () => listInterfaces().some(row => row.address === route.address)
    if (!available()) throw Error('Dante network unavailable. Check your Ethernet connection.')
    return new Promise((resolve, reject) => {
      const socket = createSocket({ type: 'udp4', reuseAddr: true })
      const session = { socket, reject, ready: false }
      active = session
      let last = -Infinity
      let receiving = false
      const receive = createStream(route, samples => {
        if (active === session) onAudio(samples)
      })
      const waiting = () => onStatus({ state: 'waiting', message: 'Waiting for Dante audio on ' + route.group })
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
        const time = now()
        if (!receive(packet, remote.address, time) || active !== session) return
        last = time
        if (!receiving) {
          receiving = true
          onStatus({ state: 'receiving', message: 'Receiving Dante from ' + remote.address })
        }
      })
      try {
        // Several flows share this port. Binding the group itself excludes
        // unrelated multicast groups and ordinary unicast traffic on macOS.
        socket.bind(PORT, route.group, () => {
          if (active !== session) return
          try {
            socket.addMembership(route.group, route.address)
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
              if (receiving && time - last >= STALE_MS) {
                receiving = false
                waiting()
              }
            }, 100)
            session.ready = true
            resolve()
            waiting()
          } catch (error) { fail(error) }
        })
      } catch (error) { fail(error) }
    })
  }
  return { start, stop }
}

module.exports = { createDanteReceiver, validateRoute, interfaces }
