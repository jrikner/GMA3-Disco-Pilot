import test from 'node:test'
import assert from 'node:assert/strict'
import { linkLabel, readLink, writeLink } from '../src/djlink/lastLink.js'

const store = value => ({ value, getItem() { return this.value ?? null }, setItem(_, v) { this.value = v } })
const player = { number: 2, address: '10.0.0.2', mac: 'aa', name: 'CDJ', role: 'player' }
test('the last DJ network and pair survive a restart, and damaged ones are ignored', () => {
  const s = store()
  assert.equal(readLink(s), null)
  assert.equal(readLink(undefined), null)
  const link = { address: '10.0.0.5', choice: player, mixer: { ...player, number: 33, role: 'mixer' } }
  writeLink(s, link)
  assert.deepEqual(readLink(s), link)
  assert.equal(linkLabel(link), 'Player 2 + mixer')
  for (const bad of ['{', '{}', JSON.stringify({ address: '', choice: 'auto' }), JSON.stringify({ address: 'x', choice: { number: '2' } }),
    JSON.stringify({ address: 'x', choice: 'auto', mixer: { number: 1 } })]) assert.equal(readLink(store(bad)), null, bad)
})
