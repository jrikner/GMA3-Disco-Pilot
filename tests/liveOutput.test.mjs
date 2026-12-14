import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptsShortcut, connectionIdentity, createLiveOutput } from '../src/engine/liveOutput.js'
import { consoleKey, numbersKey } from '../src/ma3/sendGate.js'
import { createConsoleWatch } from '../src/osc/heartbeat.js'

const plan = { sequences: { hit: 908, strobe: 907 } }
const settle = () => new Promise(resolve => setImmediate(resolve))

function rig({ storageError = false, actions = {}, deliver = () => ({ success: true }), marker = null, setDeliveryTimer } = {}) {
  const device = { host: 'desk', prefix: '/show', port: 1, connectionId: 1, ready: true }
  const targets = { sequences: [{ no: 907 }, { no: 908 }], speedMasters: [] }
  const host = consoleKey(device)
  const gate = { host, targets, verified: { host, key: numbersKey(targets) } }
  const sent = [], events = [], timers = []
  let t = 0
  const output = createLiveOutput({
    status: () => device, getGate: () => ({ ...gate }), note() {},
    send(command, action) { sent.push(command); return deliver(command, action) },
    onCommand(event) { events.push(event) },
    now: () => t, setDeliveryTimer,
    setTimer(fn, ms) { timers.push(() => { t += ms; fn() }) },
    storage: { getItem: () => marker, setItem(_, value) { if (storageError) throw Error(); marker = value }, removeItem() { marker = null } },
  })
  output.configure(plan, actions)
  const verify = () => {
    output.disarm()
    return output.verify(connectionIdentity(device), 'test show')
  }
  return {
    advance(ms) { t += ms }, output, device, sent, events, gate, verify, marker: () => marker,
    arm() { assert.equal(verify(), true); assert.equal(output.arm(), true) },
    drain() { while (timers.length) timers.shift()() },
  }
}

test('rehearsal keeps only 100 simulated commands and never sends queued actions on ARM', () => {
  const { output, sent, events, arm, drain } = rig()
  for (let n = 0; n < 125; n++) output.enqueue('flash ' + n, 'on:hit')
  output.enqueue('stale preview')
  assert.equal(output.getState().commands.length, 100)
  assert.equal(output.getState().commands[0].command, 'flash 25')
  assert.equal(output.arm(), false)
  arm()
  drain()
  assert.deepEqual(sent, [])
  output.enqueue('On Sequence 908', 'on:hit')
  assert.equal(events.at(-1).mode, 'armed')
  assert.equal(events[0].mode, 'rehearsal')
  assert.equal(events.at(-1).type, 'command')
})

test('verified targets still need ARM, and an exception still needs a matching socket', () => {
  const { output, verify, gate, device, sent } = rig()
  verify()
  output.enqueue('On Sequence 908', 'on:hit')
  assert.deepEqual(sent, [])
  gate.verified = null
  assert.equal(output.arm(), false)
  gate.override = true
  device.prefix = '/other'
  assert.equal(output.arm(), false)
})

test('replacement sockets invalidate permission even at the same endpoint', () => {
  const { output, device, sent, arm, drain, verify } = rig()
  arm()
  output.enqueue('On Sequence 908', 'on:hit')
  output.enqueue('stale')
  device.connectionId++
  drain()
  assert.deepEqual(sent, ['On Sequence 908'])
  assert.deepEqual(output.getState().pending, ['hit'])
  assert.equal(verify(), false)
  output.acknowledge()
  assert.equal(output.arm(), false)
  assert.equal(verify(), true)
})

test('disarm or plan change releases dispatched effects on the original plan and discards queued changes', async () => {
  const { output, sent, arm, drain, marker } = rig({ actions: { 'on:hit': 'Go+ Sequence 12', 'off:hit': 'Off Sequence 12' } })
  arm()
  assert.ok(marker())
  output.enqueue('Go+ Sequence 12', 'on:hit')
  output.enqueue('On Sequence 907', 'on:strobe')
  drain()
  output.enqueue('stale')
  output.configure({ sequences: { strobe: 55, hit: 56 } })
  output.disarm()
  assert.equal(output.getState().draining, true)
  assert.equal(output.rehearse(), false)
  drain()
  await settle()
  assert.deepEqual(sent, ['Go+ Sequence 12', 'On Sequence 907', 'Off Sequence 12', 'Off Sequence 907'])
  assert.deepEqual(output.getState().pending, [])
  assert.equal(marker(), null)
  assert.equal(output.arm(), false)
})

test('failed Off and unfinished session require manual recovery, never network replay', async () => {
  const { output, arm, marker, sent } = rig({ deliver: async (_, action) => {
    if (action === 'off:hit') throw new Error('test failure')
    return { success: true }
  } })
  arm()
  output.enqueue('On Sequence 908', 'on:hit')
  output.disarm()
  await settle()
  assert.deepEqual(output.getState().pending, ['hit'])
  assert.equal(output.getState().draining, false)
  assert.ok(marker())
  const recovered = rig({ marker: marker() })
  assert.equal(recovered.verify(), false)
  assert.deepEqual(recovered.sent, [])
  recovered.output.acknowledge()
  assert.equal(recovered.marker(), null)
  assert.deepEqual(sent, ['On Sequence 908', 'Off Sequence 908'])
})

test('a stalled transport leaves recovery available after the Off deadline', async () => {
  let expire
  const { output, arm } = rig({
    deliver: () => new Promise(() => {}),
    setDeliveryTimer(fn) { expire = fn },
  })
  arm()
  output.enqueue('On Sequence 908', 'on:hit')
  output.disarm()
  assert.equal(output.getState().draining, true)
  expire()
  await settle()
  assert.equal(output.getState().draining, false)
  assert.deepEqual(output.getState().pending, ['hit'])
  output.acknowledge()
  assert.deepEqual(output.getState().pending, [])
})

test('blackout drops backlog before shutdown, preserving urgent Off', () => {
  const { output, arm, sent, drain } = rig()
  arm()
  for (let i = 0; i < 100; i++) output.enqueue('backlog ' + i)
  output.clearQueue()
  output.enqueue('Off Sequence 908', 'off:hit')
  output.enqueue('Off Sequence 907', 'off:strobe')
  output.enqueue('Off Sequence 902', 'off:base')
  drain()
  assert.deepEqual(sent, ['Off Sequence 908', 'Off Sequence 907', 'Off Sequence 902'])
})

test('DISARM during a blackout completes the queued shutdown and cancels all other work', async () => {
  const { output, arm, sent, drain } = rig()
  arm()
  output.clearQueue()
  output.enqueue('Off Sequence 908', 'off:hit')
  output.enqueue('Off Sequence 907', 'off:strobe')
  output.enqueue('Off Sequence 902', 'off:base')
  output.enqueue('FaderTemp Sequence 904 At 0', 'size:movement')
  output.enqueue('unrelated')
  output.disarm()
  drain()
  await settle()
  assert.deepEqual(sent, ['Off Sequence 908', 'Off Sequence 907', 'Off Sequence 902', 'FaderTemp Sequence 904 At 0'])
  assert.deepEqual(output.getState().pending, [])
})

test('the legacy read exception does not allow colliding masters', () => {
  const { output, gate, verify } = rig()
  output.configure({ ...plan, speedMasters: { beat: 1, move: 1 } })
  gate.verified = null
  gate.override = true
  verify()
  assert.equal(output.arm(), false)
  assert.match(output.getState().problem, /separate speed masters/)
})

test('unsafe custom flash or strobe overrides prevent arming', () => {
  for (const actions of [{ 'on:hit': 'Go+ Sequence 12' }, { 'off:strobe': '-' }]) {
    const { output, verify } = rig({ actions })
    verify()
    assert.equal(output.arm(), false)
    assert.match(output.getState().problem, /Off command/)
  }
})

test('hotkeys ignore held keys, IME, modifiers, editing and focused button activation', () => {
  for (const patch of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { target: { isContentEditable: true } }, { target: { tagName: 'INPUT' } }, { key: ' ', target: { tagName: 'BUTTON' } }]) {
    assert.equal(acceptsShortcut({ key: 'b', ...patch }), false)
  }
  assert.equal(acceptsShortcut({ key: 'b' }), true)
})

test('a late reply cannot revive a restarted watch', async () => {
  let beat, reply, received = 0
  const watch = createConsoleWatch({
    setTimer(fn) { beat = fn; return 1 }, clearTimer() {},
    ping: () => new Promise(resolve => { reply = resolve }),
    onReply() { received++ }, onLost() {}, onFound() {},
  })
  watch.start()
  const pending = beat()
  watch.stop()
  watch.start()
  reply(true)
  await pending
  assert.equal(received, 0)
})

test('after sleep the queue cannot outrun a delayed heartbeat or revive on a late reply', () => {
  const r = rig()
  r.arm()
  r.output.enqueue('On Sequence 907', 'on:strobe')
  r.advance(12000)
  r.drain()
  assert.deepEqual(r.sent, [])
  assert.equal(r.output.getState().interrupted, true)
  assert.equal(r.output.confirmReply(connectionIdentity(r.device), 'test show'), false)
  assert.equal(r.output.getState().mode, 'disarmed')
})

test('fresh matching replies extend verification and a clock reversal invalidates it', () => {
  const r = rig()
  r.arm()
  const key = connectionIdentity(r.device)
  for (let i = 0; i < 10; i++) {
    r.advance(3000)
    assert(r.output.confirmReply(key, 'test show'))
  }
  r.advance(-1000)
  assert(!r.output.confirmReply(key, 'test show'))
  assert(r.output.getState().interrupted)
})

test('recovery identifies original show without saving commands, and old markers still block ARM', () => {
  const r = rig()
  r.arm()
  const restarted = rig({ marker: r.marker() })
  assert.deepEqual(restarted.output.getState().recovery, {
    destination: consoleKey(r.device), show: 'test show', armedAt: 0,
  })
  for (const marker of ['1', '{broken']) {
    const old = rig({ marker })
    assert(!old.verify())
    old.output.acknowledge()
    assert(old.verify())
  }
})

test('late matching heartbeat cannot extend expired permission or redirect cleanup', () => {
  const r = rig()
  r.arm()
  r.output.enqueue('On Sequence 908', 'on:hit')
  r.advance(12000)
  assert(!r.output.confirmReply(connectionIdentity(r.device), 'test show'))
  assert.deepEqual(r.output.getState().pending, ['hit'])
  assert.deepEqual(r.sent, ['On Sequence 908'])
  assert(!r.output.arm())
})

test('an unwritable recovery record blocks ARM but leaves rehearsal usable', () => {
  const r = rig({ storageError: true })
  assert(r.verify())
  assert(!r.output.arm())
  assert.match(r.output.getState().problem, /recovery details/)
  assert(r.output.rehearse())
  assert.deepEqual(r.sent, [])
})

test('takeover cancels queued playback, drains temporary effects and leaves ordinary looks alone', async () => {
  const { output, sent, arm, drain, marker, verify, events } = rig()
  arm()
  output.enqueue('On Sequence 902', 'on:base')
  output.enqueue('On Sequence 907', 'on:strobe')
  drain()
  output.enqueue('On Sequence 908', 'on:hit')
  output.enqueue('new look')
  output.takeOver()
  output.takeOver()
  assert.equal(output.getState().mode, 'disarmed')
  assert.equal(output.getState().listening, true)
  assert.equal(output.getState().verified, false)
  assert.equal(output.resumePreview(), false)
  assert.ok(marker())
  output.enqueue('On Sequence 908', 'on:hit')
  drain()
  await settle()
  assert.deepEqual(sent, ['On Sequence 902', 'On Sequence 907', 'On Sequence 908', 'Off Sequence 907', 'Off Sequence 908'])
  assert.equal(marker(), null)
  assert.equal(verify(), false)
  assert.equal(output.arm(), false)
  assert.equal(output.rehearse(), false)
  assert.equal(output.resumePreview(), true)
  assert.equal(output.getState().mode, 'rehearsal')
  assert.equal(output.getState().listening, false)
  assert.equal(output.getState().connection, '')
  assert.equal(output.arm(), false)
  output.enqueue('next look')
  drain()
  assert.equal(events.at(-1).mode, 'rehearsal')
  assert.equal(sent.length, 5)
  arm()
  assert.equal(output.resumePreview(), false)
  assert.equal(output.getState().mode, 'armed')
})

test('takeover blocks stale permission even after plan replacement, disarm or manual acknowledgement', () => {
  const { output, verify, device, sent, gate } = rig()
  assert.equal(verify(), true)
  const key = connectionIdentity(device)
  output.takeOver()
  assert.equal(output.confirmReply(key, 'test show'), false)
  assert.equal(output.verify(key, 'test show'), false)
  output.configure({ sequences: { hit: 55, strobe: 56 } })
  output.disarm()
  output.acknowledge()
  gate.override = true
  assert.equal(output.getState().listening, true)
  assert.equal(verify(), false)
  assert.equal(output.arm(), false)
  assert.equal(output.rehearse(), false)
  assert.equal(output.resumePreview(), true)
  assert.equal(output.resumePreview(), false)
  assert.deepEqual(sent, [])
})

test('failed takeover cleanup remains latched through recovery with no automatic retry', async () => {
  const { output, sent, arm, marker } = rig({ deliver: (_, action) => ({ success: action !== 'off:hit' }) })
  arm()
  output.enqueue('On Sequence 908', 'on:hit')
  output.takeOver()
  await settle()
  assert.ok(marker())
  assert.equal(output.getState().listening, true)
  assert.deepEqual(output.getState().pending, ['hit'])
  assert.equal(output.resumePreview(), false)
  output.acknowledge()
  assert.equal(marker(), null)
  assert.equal(output.rehearse(), false)
  assert.equal(output.resumePreview(), true)
  assert.deepEqual(sent, ['On Sequence 908', 'Off Sequence 908'])
})

test('Listen Only entered from rehearsal drops the old preview and never transmits', () => {
  const { output, sent, events, drain } = rig()
  output.enqueue('old preview')
  output.takeOver()
  output.clearQueue()
  output.enqueue('Off Sequence 908', 'off:hit')
  output.enqueue('automatic look')
  drain()
  assert.equal(output.getState().listening, true)
  assert.deepEqual(events, [])
  assert.deepEqual(sent, [])
})
