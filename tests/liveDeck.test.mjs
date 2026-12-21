import test from 'node:test'
import assert from 'node:assert/strict'
import { liveDeck, nextDeck } from '../src/djlink/liveDeck.js'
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
test('a braked platter neither sets a crawl nor stays valid', () => {
  assert.equal(liveDeck([{ ...one, multiplier: 0.05 }], null, null, 10), null)
  assert.equal(liveDeck([{ ...one, multiplier: 0.02 }, two], null, null, 30).number, 2)
  const slow = { ...one, bpm: 60, multiplier: 0.75 }
  assert.equal(liveDeck([slow], null, null, 1999).number, 1)
  assert.equal(liveDeck([slow], null, null, 2001), null)
})
test('keep the chosen deck until it is off air or stale', () => {
  const selected = liveDeck([one], null, null, 0)
  const decks = [{ ...one, count: 8, at: 3500 }, { ...two, at: 3510 }]
  assert.equal(liveDeck(decks, null, selected, 3520).number, 1)
  assert.equal(liveDeck(decks, [false, true], selected, 3520).number, 2)
  assert.equal(liveDeck(decks, null, selected, 4500).number, 2)
  assert.equal(liveDeck([{ ...decks[0], count: 900 }, decks[1]], null, selected, 3520).number, 1)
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
test('two decks playing for a minute, with or without mixer data, never swap the tempo', () => {
  for (const channels of [null, [true, true]]) {
    const beats = [[1, 128], [2, 140]].flatMap(([number, bpm]) => Array.from({ length: Math.floor(bpm) },
      (_, i) => ({ number, bpm, at: i * 60000 / bpm + number * 7, count: i + 1 }))).sort((a, b) => a.at - b.at)
    const decks = new Map()
    let live = null, swaps = 0
    beats.forEach((b, serial) => {
      decks.set(b.number, { ...b, multiplier: 1, serial })
      const next = liveDeck([...decks.values()], channels, live, b.at)
      if (live && next.number !== live.number) swaps++
      live = next
    })
    assert.equal(swaps, 0)
    assert.equal(liveDeck([...decks.values()], [false, true], live, 60000).number, 2)
  }
})
test('the next deck is another player on air, in number order, and never a duplicate number', () => {
  const deck = (number, at = 0, address = 'a') => ({ ...one, role: 'player', number, at, address })
  const all = [deck(3), deck(1), deck(2), { ...deck(4), role: 'mixer' }]
  assert.equal(nextDeck(all, null, deck(1), 10).number, 2)
  assert.equal(nextDeck(all, null, deck(3), 10).number, 1)
  assert.equal(nextDeck(all, null, null, 10).number, 1)
  assert.equal(nextDeck(all, [true, false, true], deck(1), 10).number, 3)
  assert.equal(nextDeck([deck(1), deck(2, -5000)], null, deck(1), 10), null)
  assert.equal(nextDeck([deck(1), deck(2), deck(2, 0, 'b')], null, deck(1), 10), null)
})
