import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBeat, parseKeepAlive, parseOnAir, buildBeat, buildKeepAlive, buildOnAir } from '../electron/djLinkPackets.cjs'
const header = '5173707431576d4a4f4c'
const blank = '00'.repeat(20)
const fixture = hex => Buffer.from(header + hex.replaceAll(' ', ''), 'hex')
const alive = fixture('0600' + blank + '0102 0036 0101' + '00'.repeat(14) + '0100')
const beat = fixture('28' + blank + '010001003c 000001f4' + 'ff'.repeat(44) + '00100000 0000 2ee0 01000001')
const mixer = fixture('03' + blank + '0100210009 01000100 0000000000')
const six = fixture('03' + blank + '0103210011 01000100 0000000000 0001 000000000000')

test('independent startup and mixer fixtures round trip, including noncontiguous flags', () => {
  assert.equal(parseKeepAlive(alive).number, 1)
  assert.deepEqual(buildKeepAlive(parseKeepAlive(alive)), alive)
  assert.deepEqual(parseOnAir(mixer).channels, [true, false, true, false])
  assert.deepEqual(parseOnAir(six).channels, [true, false, true, false, false, true])
  for (const packet of [mixer, six]) assert.deepEqual(buildOnAir(parseOnAir(packet)), packet)
  const device = { number: 2, name: 'X'.repeat(20), mac: '00'.repeat(6), flag: 2 }
  assert.equal(parseKeepAlive(buildKeepAlive(device)).name, device.name)
  assert.equal(parseKeepAlive(buildKeepAlive(device)).flag, 2)
  const flags = [false, true, false, false]
  assert.deepEqual(parseOnAir(buildOnAir({ channels: flags })).channels, flags)
})

test('normal and double pitch, big endian hundredths, and end of track', () => {
  assert.equal(beat.readUInt16BE(0x5a), 0x2ee0)
  assert.equal(parseBeat(beat).bpm, 120)
  assert.equal(parseBeat(beat).multiplier, 1)
  assert.equal(parseBeat(beat).nextBeatMs, 500)
  assert.equal(parseBeat(beat).secondBeatMs, null)
  assert.deepEqual(buildBeat(parseBeat(beat)), beat)
  const fast = buildBeat({ number: 1, beatInBar: 2, bpm: 120, multiplier: 2 })
  assert.equal(fast.readUInt32BE(0x54), 0x200000)
  assert.equal(parseBeat(fast).multiplier, 2)
})

for (const [parse, bytes] of [[parseBeat, beat], [parseKeepAlive, alive], [parseOnAir, mixer], [parseOnAir, six]]) {
  test(parse.name + ' rejects malformed packets of length ' + bytes.length, () => {
    for (let i = 0; i < bytes.length; i++) assert.equal(parse(bytes.subarray(0, i)), null)
    for (const index of [0, 9, 10, 0x23]) {
      const bad = Buffer.from(bytes)
      bad[index] ^= 0xff
      assert.equal(parse(bad), null)
    }
    for (const bad of [null, {}, 1, 'x', Buffer.alloc(bytes.length)]) assert.equal(parse(bad), null)
  })
}
