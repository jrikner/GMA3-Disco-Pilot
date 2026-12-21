import test from 'node:test'
import assert from 'node:assert/strict'
import { expiry, prepareLease, LEASE_SECONDS } from '../src/ma3/deskExpiry.js'
import * as client from '../src/osc/client.js'

// The app's real request code against a desk double that can lose any packet.
function desk() {
  const listeners = new Set()
  const state = { sent: [], drop: () => false, dropReply: () => false, refuse: false }
  globalThis.window = { electronAPI: {
    oscConnect: async ({ host }) => ({ success: true, peer: host, replyHost: '127.0.0.1', localAddresses: [] }),
    oscStartReceive: async () => ({ success: true }),
    onOscReceived(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async oscSend({ args: [cmd] }) {
      state.sent.push(cmd)
      if (state.drop(state.sent.length)) return { success: true }
      const token = cmd.match(/p\('(t\w+)'\)/)?.[1] || cmd.match(/^Lua "local t=DP_(t\w+)/)?.[1]
      if (token && !state.dropReply()) setTimeout(() => {
        for (const fn of listeners) fn({ address: '/dp/result', args: [token, state.refuse ? 'false' : 'true', state.refuse ? 'Playback expired' : 'OK'], from: '127.0.0.1' })
      }, 1)
      return { success: true }
    },
  } }
  return state
}

test('a renewal is one packet and survives a lost packet or a lost reply', async t => {
  const state = desk()
  t.after(() => { delete globalThis.window })
  await client.connect({ host: '127.0.0.1', port: 8000 })
  await prepareLease([1], 'show', () => true, '')
  state.sent = []
  assert.equal(await expiry.renew(), true)
  assert.equal(state.sent.length, 1)
  assert.match(state.sent[0], /DPLease\.renew/)
  assert.ok(state.sent[0].length <= 1200)
  assert.equal(client.getLog().some(e => /DPLease\.renew/.test(e.command)), false, 'BUG-043: renewals stay out of the 200-line log')

  state.sent = []
  state.drop = n => n === 1
  assert.equal(await expiry.renew(), true, 'one lost request')
  assert.deepEqual([expiry.health().ok, expiry.health().missed], [true, 1])
  assert.equal(state.sent.length, 2)

  state.sent = []
  state.drop = () => false
  let replies = 0
  state.dropReply = () => ++replies === 1
  assert.equal(await expiry.renew(), true, 'one lost reply')
  assert.equal(state.sent.length, 2)

  // Every packet lost: unconfirmed at first, an error only once the desk timer must have run out.
  const at = performance.now()
  state.dropReply = () => true
  assert.equal(await expiry.renew(), false)
  assert.equal(expiry.health().ok, false)
  let error
  while (!error) { try { await expiry.renew() } catch (e) { error = e } }
  assert.ok(performance.now() - at >= LEASE_SECONDS * 1000 - 700)

  // A desk that answers "no" is believed at once.
  state.dropReply = () => false
  state.refuse = true
  state.sent = []
  await assert.rejects(expiry.renew(), /expired/)
  assert.equal(state.sent.length, 1)
})
