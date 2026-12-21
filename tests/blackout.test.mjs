import test from 'node:test'
import assert from 'node:assert/strict'
import { runLease } from './deskHarness.mjs'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { createLiveOutput, connectionIdentity } from '../src/engine/liveOutput.js'
import { consoleKey, numbersKey } from '../src/ma3/sendGate.js'

const settle = () => new Promise(resolve => setImmediate(resolve))
const plan = { mode: 'layers', sequences: { base: 902, colour: 903, movement: 904, dimmer: 905, strobe: 907, hit: 908 }, speedMasters: { beat: 1, move: 2 }, matricks: {} }

function rig(black) {
  const device = { host: 'desk', prefix: '', port: 1, connectionId: 1, ready: true }
  const targets = { sequences: Object.values(plan.sequences).map(no => ({ no })), speedMasters: [] }
  const host = consoleKey(device), sent = [], timers = []
  let marker = null, t = 0
  const output = createLiveOutput({ status: () => device, getGate: () => ({ host, targets, verified: { host, key: numbersKey(targets) } }),
    note() {}, onCommand() {}, now: () => t, setTimer(fn, ms) { timers.push(() => { t += ms; fn() }) },
    expiry: { black, stop: async () => {} }, send(c) { sent.push(c); return { success: true } },
    storage: { getItem: () => marker, setItem(_, v) { marker = v }, removeItem() { marker = null } } })
  output.configure(plan)
  output.disarm()
  output.verify(connectionIdentity(device), 'show')
  assert.equal(output.arm(), true)
  const engine = createLightingEngine({ send: output.enqueue, onShutdown: output.clearQueue, now: () => t, setTimer: () => 1, clearTimer() {} })
  engine.configure({ plan })
  engine.start()
  const drain = () => { while (timers.length) timers.shift()() }
  drain()
  return { output, engine, sent, drain }
}

test('blackout is one confirmed desk request, repeated until answered, and ends when the look returns', async () => {
  const answers = [false, false, true]
  let calls = 0
  const r = rig(async () => { calls++; return answers.shift() })
  await settle()
  r.sent.length = 0
  r.engine.setBlackout(true)
  r.drain()
  assert.deepEqual(r.sent, [], 'no separate Off commands')
  assert.deepEqual(r.output.getState().pending, ['blackout'])
  for (let i = 0; i < 6; i++) await settle()
  assert.equal(calls, 3)
  assert.deepEqual(r.output.getState().pending, [])
  r.engine.setBlackout(false)
  r.drain()
  assert.ok(r.sent.includes('On Sequence 902'))
})

test('lifting blackout stops the repeats, and a refusal drops output visibly', async () => {
  let calls = 0
  const r = rig(async () => { calls++; await settle(); return false })
  r.engine.setBlackout(true)
  await settle()
  r.engine.setBlackout(false)
  const at = calls
  for (let i = 0; i < 6; i++) await settle()
  assert.ok(calls <= at + 1)
  assert.equal(r.output.getState().mode, 'armed')
  const bad = rig(async () => { throw Error('Playback expired') })
  bad.engine.setBlackout(true)
  await settle()
  assert.equal(bad.output.getState().mode, 'disarmed')
  assert.match(bad.output.getState().problem, /Blackout not confirmed/)
})

test('the desk drops the base first, everything in one moment', () => {
  runLease(`play(1) play(3) play(7) advance(1) DPLease.black('abc')
    assert(events[4].c=='Off Sequence 7',dump())
    for _,n in ipairs({1,3,7}) do assert(at('Off Sequence '..n)==1,dump()) end
    DPLease.black('abc') assert(DPLease and #events==9)`, { options: { first: 7 } })
})

test('IMP-001: a send that fails on this Mac still offers Resume show, an operator DISARM does not', async () => {
  for (const [cause, resumable] of [['send', true], ['disarm', false], ['takeover', false]]) {
    const device = { host: 'desk', prefix: '', port: 1, connectionId: 1, ready: true }
    const targets = { sequences: Object.values(plan.sequences).map(no => ({ no })), speedMasters: [] }
    const host = consoleKey(device)
    let marker = null, up = true
    const output = createLiveOutput({ status: () => device, getGate: () => ({ host, targets, verified: { host, key: numbersKey(targets) } }),
      note() {}, onCommand() {},
      expiry: { black: async () => true, stop: async () => { if (!up) throw Error('EHOSTUNREACH') } },
      send: async () => up ? { success: true } : { success: false, error: 'EHOSTUNREACH' },
      storage: { getItem: () => marker, setItem(_, v) { marker = v }, removeItem() { marker = null } } })
    output.configure(plan)
    output.disarm()
    output.verify(connectionIdentity(device), 'show')
    assert.equal(output.arm(), true)
    up = false
    if (cause === 'send') output.enqueue('Goto Sequence 902 Cue 1', 'goto:base')
    else if (cause === 'disarm') output.disarm()
    else output.takeOver()
    await new Promise(resolve => setTimeout(resolve, 30))
    const state = output.getState()
    assert.equal(state.mode, 'disarmed')
    assert.equal(state.interrupted, true)
    assert.equal(state.resumable, resumable, cause)
    output.acknowledge()
    assert.equal(output.getState().resumable, false)
  }
})
