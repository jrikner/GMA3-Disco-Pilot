// Deep Symmetry startup, beats and mixer_integration diagrams. Offsets in hex.
const header = Buffer.from('5173707431576d4a4f4c', 'hex')
const four = [0x24, 0x25, 0x26, 0x27]
const six = [...four, 0x2d, 0x2e]
const timing = ['nextBeatMs', 'secondBeatMs', 'nextBarMs', 'fourthBeatMs', 'secondBarMs', 'eighthBeatMs']

function hasHeader(b) {
  return Buffer.isBuffer(b) && b.length >= header.length && b.subarray(0, header.length).equals(header)
}

function packet(type, length, { number, name = '' }) {
  const b = Buffer.alloc(length)
  header.copy(b)
  b[10] = type
  const start = type === 6 ? 12 : 11
  b.write(name, start, 20, 'ascii')
  b[start + 20] = 1
  b.writeUInt16BE(type === 6 ? length : length - 0x24, 0x22)
  b[type === 6 ? 0x24 : 0x21] = number
  return b
}

function buildKeepAlive(device) {
  const b = packet(6, 0x36, device)
  b[0x21] = 2
  b[0x25] = device.flag ?? 1
  if (device.mac) Buffer.from(device.mac, 'hex').copy(b, 0x26, 0, 6)
  if (device.ip) Buffer.from(device.ip.split('.').map(Number)).copy(b, 0x2c, 0, 4)
  b[0x34] = device.kind ?? 1
  b[0x35] = device.tail ?? 0
  return b
}

function buildBeat(beat) {
  const b = packet(0x28, 0x60, beat)
  timing.forEach((key, i) => b.writeUInt32BE(beat[key] ?? 0xffffffff, 0x24 + 4 * i))
  b.fill(255, 0x3c, 0x54)
  b.writeUInt32BE(Math.round((beat.multiplier ?? 1) * 0x100000), 0x54)
  b.writeUInt16BE(Math.round(beat.bpm * 100), 0x5a)
  b[0x5c] = beat.beatInBar
  b[0x5f] = beat.number
  return b
}

function buildOnAir({ channels, number = 0x21, name }) {
  const long = channels.length === 6
  const b = packet(3, long ? 0x35 : 0x2d, { number, name })
  b[0x20] = long ? 3 : 0
  const offsets = long ? six : four
  offsets.forEach((offset, i) => { b[offset] = channels[i] ? 1 : 0 })
  return b
}

function readName(b, offset) {
  return b.toString('ascii', offset, offset + 20).split('\0')[0].trim()
}

function parseKeepAlive(b) {
  if (!hasHeader(b) || b.length !== 0x36 || b[10] !== 6 || b.readUInt16BE(0x22) !== b.length) return null
  return { number: b[0x24], name: readName(b, 12), flag: b[0x25], mac: b.toString('hex', 0x26, 0x2c),
    ip: b.subarray(0x2c, 0x30).join('.'), kind: b[0x34], tail: b[0x35] }
}

function parseBeat(b) {
  if (!hasHeader(b) || b.length !== 0x60 || b[10] !== 0x28 || b.readUInt16BE(0x22) !== 0x3c) return null
  const beatInBar = b[0x5c]
  const multiplier = b.readUInt32BE(0x54) / 0x100000
  const bpm = b.readUInt16BE(0x5a) / 100
  if (beatInBar < 1 || beatInBar > 4 || multiplier > 2 || b[0x21] !== b[0x5f]) return null
  const beat = { name: readName(b, 11), number: b[0x21], bpm, multiplier, beatInBar }
  timing.forEach((key, i) => {
    const ms = b.readUInt32BE(0x24 + i * 4)
    beat[key] = ms === 0xffffffff ? null : ms
  })
  return beat
}

function parseOnAir(b) {
  if (!hasHeader(b) || ![0x2d, 0x35].includes(b.length) || b[10] !== 3 ||
      b.readUInt16BE(0x22) !== b.length - 0x24 || b[0x20] !== (b.length === 0x35 ? 3 : 0)) return null
  const flags = (b.length === 0x35 ? six : four).map(offset => b[offset])
  if (flags.some(v => v > 1)) return null
  return { number: b[0x21], name: readName(b, 11), channels: flags.map(Boolean) }
}

module.exports = { hasHeader, buildKeepAlive, buildBeat, buildOnAir, parseKeepAlive, parseBeat, parseOnAir }
