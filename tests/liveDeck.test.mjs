import test from 'node:test'
import assert from 'node:assert/strict'
import { liveDeck } from '../src/djlink/liveDeck.js'
import { createReader, interfaces } from '../electron/djLink.cjs'
import { buildBeat, buildKeepAlive, buildOnAir } from '../electron/djLinkPackets.cjs'
const one = { number: 1, bpm: 120, multiplier: 1, count: 1, at: 0 }
const two = { ...one, number: 2, at: 20 }
test('most recent audible deck, excluding mixer and silent decks', () => {
  const decks = [one, two, { ...two, number: 33, at: 30 }]
  assert.equal(liveDeck([], null, null, 50), null)
  assert.equal(liveDeck(decks, null, null, 50).number, 2)
  assert.equal(liveDeck(decks, [true], null, 50).number, 1)
  assert.equal(liveDeck(decks, [false, false], null, 50), null)
  assert.equal(liveDeck(decks, null, null, 1020), null)
  assert.equal(liveDeck([one, { ...two, multiplier: 0 }], null, null, 50).number, 1)
})
test('hold for eight beats unless off air or stale', () => {
  const selected = liveDeck([one], null, null, 0)
  const decks = [{ ...one, count: 8, at: 3500 }, { ...two, at: 3510 }]
  assert.equal(liveDeck(decks, null, selected, 3520).number, 1)
  assert.equal(liveDeck(decks, [false, true], selected, 3520).number, 2)
  assert.equal(liveDeck(decks, null, selected, 4500).number, 2)
  assert.equal(liveDeck([{ ...decks[0], count: 9 }, decks[1]], null, selected, 3520).number, 2)
})
test('subnet filtering, beat exceptions to throttling, expiry and device removal', () => {
  const nic = interfaces().find(i => i.internal)
  const states = []
  const reader = createReader(nic, s => states.push(s))
  const keep = buildKeepAlive(one)
  const other = nic.address.split('.').map(n => 255 - n).join('.')
  reader.receive(50000, keep, other, 0)
  assert.equal(states.length, 0)
  for (let i = 0; i < 40; i++) reader.receive(50000, keep, nic.address, i)
  assert.equal(states.length, 1)
  reader.receive(50001, buildBeat({ ...one, beatInBar: 1 }), nic.address, 50)
  assert.equal(states.at(-1).live.number, 1)
  reader.receive(50001, buildOnAir({ channels: [false, false, false, false] }), nic.address, 80)
  reader.tick(150)
  assert.equal(states.at(-1).live, null)
  reader.tick(10081)
  assert.equal(states.at(-1).devices.length, 0)
})
