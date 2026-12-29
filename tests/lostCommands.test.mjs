import test from 'node:test'
import assert from 'node:assert/strict'
import { runLease } from './deskHarness.mjs'
import { expiry, prepareLease } from '../src/ma3/deskExpiry.js'
import * as client from '../src/osc/client.js'

// The app's real request code. `drop` loses packets on the way; the desk answers a renewal with what it ran.
async function desk(t) {
  const listeners = new Set(), ran = new Map()
  globalThis.window = { electronAPI: {
    oscConnect: async ({ host }) => ({ success: true, peer: host, replyHost: '127.0.0.1', localAddresses: [] }),
    oscStartReceive: async () => ({ success: true }),
    onOscReceived(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async oscSend({ args: [cmd] }) {
      const token = cmd.match(/p\('(t\w+)'\)/)?.[1] || cmd.match(/^Lua "local t=DP_(t\w+)/)?.[1]
      const text = cmd.includes('DPLease.renew') ? ['seen', ...[...ran].map(e => e.join(':'))].join(' ') : 'OK'
      if (token) setTimeout(() => { for (const fn of listeners) fn({ address: '/dp/result', args: [token, 'true', text], from: '127.0.0.1' }) }, 1)
      return { success: true }
    },
  } }
  t.after(() => { delete globalThis.window })
  await client.connect({ host: '127.0.0.1', port: 8000 })
  await prepareLease([1, 5], 'show', () => true, '')
  const kinds = { Got: 'g', 'On ': 's', Off: 's' }
  const send = (command, action, { lost = false, until } = {}) => {
    const packet = expiry.wrap(command, until, action)
    const [, no, serial] = packet.match(/run\('\w+',(-?\d+),.*,(\d+)\)"$/)
    if (!lost) ran.set((no < 0 ? 'm' : kinds[command.slice(0, 3)] || (command.startsWith('FaderM') ? 'l' : 't')) + Math.abs(no), serial)
  }
  const check = async () => {
    let lost = []
    await new Promise(done => setTimeout(done, 320))
    await expiry.renew(l => { lost = l })
    return lost.map(l => l.action + ' ' + l.command)
  }
  return { send, check }
}

test('one lost Goto, Off or level is found at the next renewal and only that is sent again', async t => {
  const { send, check } = await desk(t)
  send('Goto Sequence 1 Cue 3 Fade 1', 'colour:red')
  assert.deepEqual(await check(), [])
  assert.equal(expiry.health().cue, 'Sequence 1 Cue 3')
  assert.ok(expiry.health().ok && expiry.health().ms >= 0)
  send('Goto Sequence 1 Cue 4 Fade 1', 'colour:blue', { lost: true })
  assert.deepEqual(await check(), ['colour:blue Goto Sequence 1 Cue 4 Fade 1'])
  send('Goto Sequence 1 Cue 4 Fade 1', 'colour:blue')
  send('Goto Sequence 5 Cue 2', 'dimmer:pulse'); send('FaderMaster Sequence 5 At 60 Fade 1', 'level:dimmer', { lost: true })
  assert.deepEqual(await check(), ['level:dimmer FaderMaster Sequence 5 At 60 Fade 1'])
  send('Off Sequence 5', 'off:dimmer', { lost: true })
  assert.deepEqual(await check(), ['off:dimmer Off Sequence 5'])
  send('Master 3.1 At BPM 128', 'bpm', { lost: true })
  assert.ok((await check()).includes('bpm Master 3.1 At BPM 128'))
})

test('a lost movement Goto repeats the whole restart in order; a layer that is off is never lit again', async t => {
  const { send, check } = await desk(t)
  send('FaderTemp Sequence 5 At 0', 'stop:movement')
  send('Goto Sequence 5 Cue 7', 'movement:circle', { lost: true }); send('Off Sequence 5', 'restart:movement'); send('FaderTemp Sequence 5 At 50 Fade 1', 'size:movement')
  assert.deepEqual(await check(), ['movement:circle Goto Sequence 5 Cue 7', 'restart:movement Off Sequence 5', 'size:movement FaderTemp Sequence 5 At 50 Fade 1'])
  send('Goto Sequence 1 Cue 2', 'colour:red', { lost: true }); send('Off Sequence 1', 'off:colour')
  assert.ok(!(await check()).some(l => /Sequence 1/.test(l)))
})

test('a timed flash is never repeated late, and a refused command is not repeated for ever', async t => {
  const { send, check } = await desk(t)
  send('On Sequence 5', 'on:hit', { lost: true, until: Date.now() + 500 })
  assert.deepEqual(await check(), [])
  send('Goto Sequence 1 Cue 9', 'colour:red', { lost: true })
  const tries = [await check(), await check(), await check()]
  assert.deepEqual(tries.map(l => l.length), [1, 1, 0])
})

test('the desk reports what it ran and ignores a packet that arrives after a newer one', () => {
  runLease(`
    DPLease.run('abc',1,'Goto Sequence 1 Cue 2',0,4) DPLease.run('abc',1,'Goto Sequence 1 Cue 1',0,3)
    DPLease.run('abc',1,'Off Sequence 1',0,2)
    assert(count('Cue 1$')==0 and count('^Off')==0,dump())
    DPLease.run('abc',7,'FaderMaster Sequence 7 At 50',0,5)
    local r=DPLease.renew('abc') assert(r:match('^seen') and r:find('g1:4',1,true) and r:find('l7:5',1,true) and not r:find('s1'),r)
    mode='Preview' DPLease.run('abc',1,'Goto Sequence 1 Cue 5',0,9) mode='Normal'
    assert(not DPLease.renew('abc'):find('g1:9',1,true),'not run in Preview')`)
})

test('a strobe without a time limit, the default, runs on the desk and stays until its Off', async t => {
  await desk(t)
  const packet = expiry.wrap('On Sequence 7', Infinity, 'on:strobe').match(/^Lua "(.*)"$/)[1].replace(/run\('\w+'/, "run('abc'")
  runLease(`${packet}
    assert(count('^On Sequence 7$')==1,dump())
    advance(1.5) assert(count('^Off')==0,dump())`)
})
