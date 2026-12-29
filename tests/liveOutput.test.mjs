import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { acceptsShortcut, connectionIdentity, createLiveOutput } from '../src/engine/liveOutput.js'
import { consoleKey, numbersKey } from '../src/ma3/sendGate.js'
import { createConsoleWatch } from '../src/osc/heartbeat.js'

const plan = { mode: 'layers', sequences: { base: 902, movement: 904, dimmer: 905, strobe: 907, hit: 908 } }
const settle = () => new Promise(resolve => setImmediate(resolve))

function rig({
  storage, storageError = false, actions = {}, deliver = () => ({ success: true }),
  marker = null, setDeliveryTimer, gateSnapshot = gate => ({ ...gate }), showPlan = plan,
} = {}) {
  const device = { host: 'desk', prefix: '/show', port: 1, connectionId: 1, ready: true }
  const targets = { sequences: Object.values(showPlan.sequences).filter(no => no != null).map(no => ({ no })), speedMasters: [] }
  const host = consoleKey(device)
  const gate = { host, targets, verified: { host, key: numbersKey(targets) } }
  const sent = [], events = [], timers = []
  let t = 0, steady = 0
  const output = createLiveOutput({
    ticks: () => steady,
    status: () => device, getGate: () => gateSnapshot(gate), note() {},
    send(command, action) { sent.push(command); return deliver(command, action) },
    onCommand(event) { events.push(event) },
    now: () => t, setDeliveryTimer,
    setTimer(fn, ms) { timers.push(() => { t += ms; steady += ms; fn() }) },
    storage: storage ?? { getItem: () => marker, setItem(_, value) { if (storageError) throw Error(); marker = value }, removeItem() { marker = null } },
  })
  output.configure(showPlan, actions)
  const verify = () => {
    output.disarm()
    return output.verify(connectionIdentity(device), 'test show')
  }
  return {
    advance(ms) { t += ms; steady += ms }, setClock(ms) { t += ms }, output, device, sent, events, gate, verify, marker: () => marker,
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
  const { output, sent, arm, drain, marker } = rig()
  arm()
  assert.ok(marker())
  output.enqueue('On Sequence 908', 'on:hit')
  output.enqueue('On Sequence 907', 'on:strobe')
  drain()
  output.enqueue('stale')
  output.configure({ sequences: { strobe: 55, hit: 56 } })
  output.disarm()
  assert.equal(output.getState().draining, true)
  assert.equal(output.rehearse(), false)
  drain()
  await settle()
  assert.deepEqual(sent, ['On Sequence 908', 'On Sequence 907', 'Off Sequence 908', 'Off Sequence 907'])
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
  assert.equal(output.getState().problem, 'test failure')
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
  output.enqueue('FaderMaster Sequence 905 At 0 Fade 0', 'level:dimmer')
  output.enqueue('unrelated')
  output.disarm()
  drain()
  await settle()
  assert.deepEqual(sent, [
    'Off Sequence 908', 'Off Sequence 907', 'Off Sequence 902',
    'FaderTemp Sequence 904 At 0', 'FaderMaster Sequence 905 At 0 Fade 0',
  ])
  assert.deepEqual(output.getState().pending, [])
})

test('a verified gate does not allow colliding masters', () => {
  const { output, verify } = rig()
  output.configure({ ...plan, speedMasters: { beat: 1, move: 1 } })
  verify()
  assert.equal(output.arm(), false)
  assert.match(output.getState().problem, /separate speed masters/)
})

test('unsafe custom flash or strobe overrides prevent arming', () => {
  for (const actions of [{ 'on:hit': 'Go+ Sequence 12' }, { 'off:strobe': '-' }]) {
    const { output, verify } = rig({ actions })
    verify()
    assert.equal(output.arm(), false)
    assert.match(output.getState().problem, /custom commands/)
  }
})

test('hotkeys ignore held keys, IME, modifiers, editing and focused button activation', () => {
  for (const patch of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { target: { isContentEditable: true } }, { target: { tagName: 'INPUT' } }, { target: { tagName: 'INPUT', type: 'number' } }, { target: { tagName: 'TEXTAREA' } },
    ...['BUTTON', 'SELECT'].map(tagName => ({ key: ' ', target: { tagName } })), { key: ' ', target: { tagName: 'INPUT', type: 'checkbox' } }]) {
    assert.equal(acceptsShortcut({ key: 'b', ...patch }), false)
  }
  assert.equal(acceptsShortcut({ key: 'b' }), true)
  for (const target of [{ tagName: 'INPUT', type: 'checkbox' }, { tagName: 'INPUT', type: 'range' }, { tagName: 'SELECT' }, { tagName: 'BUTTON' }]) {
    assert.equal(acceptsShortcut({ key: 'b', target }), true)
  }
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

test('fresh matching replies extend verification and a corrected clock does not end them', () => {
  const r = rig()
  r.arm()
  const key = connectionIdentity(r.device)
  for (let i = 0; i < 10; i++) {
    r.advance(3000)
    assert(r.output.confirmReply(key, 'test show'))
  }
  for (const step of [-1, -1000, -60000]) {
    r.setClock(step)
    assert(r.output.fresh(), 'clock moved ' + step)
    assert.equal(r.output.diagnostics().current, true)
    r.output.enqueue('On Sequence 908', 'on:hit'); r.drain()
    assert.equal(r.output.getState().mode, 'armed')
    r.advance(8000); assert(r.output.confirmReply(key, 'test show'))
  }
  // Behind the corrected clock the reply still ages.
  r.setClock(-60000); r.advance(9000)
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
  await settle()
  assert.equal(output.getState().mode, 'armed')
  assert.equal(output.getState().verified, true)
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
  assert.equal(output.getState().interrupted, true)
  assert.equal(output.getState().problem, 'Off failed. Check the console.')
  assert.deepEqual(output.getState().pending, ['hit'])
  assert.equal(output.resumePreview(), false)
  output.acknowledge()
  assert.equal(marker(), null)
  assert.equal(output.rehearse(), false)
  assert.equal(output.resumePreview(), true)
  assert.deepEqual(sent, ['On Sequence 908', 'Off Sequence 908'])
})

test('a late send failure from before takeover leaves the newly armed session verified', async () => {
  let finishOldSend
  const oldSend = new Promise(resolve => { finishOldSend = resolve })
  const r = rig({ deliver: command => command === 'On Sequence 902' ? oldSend : { success: true } })
  r.arm()
  r.output.enqueue('On Sequence 902', 'on:base')
  r.drain()
  assert.deepEqual(r.sent, ['On Sequence 902'])
  r.output.takeOver()
  assert.equal(r.output.resumePreview(), true)
  r.arm()
  const newMarker = r.marker()
  r.output.enqueue('On Sequence 903', 'on:base')

  finishOldSend({ success: false, error: 'previous session send failed' })
  await settle()
  r.drain()
  await settle()

  assert.deepEqual(r.sent, ['On Sequence 902', 'On Sequence 903'])
  assert.equal(r.output.getState().mode, 'armed')
  assert.equal(r.output.getState().verified, true)
  assert.equal(r.output.getState().problem, '')
  assert.equal(r.marker(), newMarker)
})

test('a target gate refusal preserves the active effect for manual recovery', async () => {
  let revokeAfterSnapshot = false
  const r = rig({
    gateSnapshot(gate) {
      const snapshot = { ...gate }
      if (revokeAfterSnapshot) {
        revokeAfterSnapshot = false
        gate.verified = null
      }
      return snapshot
    },
  })
  r.arm()
  r.output.enqueue('On Sequence 908', 'on:hit')
  await settle()
  const marker = r.marker()
  revokeAfterSnapshot = true
  r.output.enqueue('Off Sequence 908', 'off:hit')
  await settle()

  assert.deepEqual(r.sent, ['On Sequence 908'])
  assert.equal(r.output.getState().mode, 'disarmed')
  assert.equal(r.output.getState().interrupted, true)
  assert.equal(r.output.getState().problem, 'The gate refused an output command.')
  assert.deepEqual(r.output.getState().pending, ['hit'])
  assert.equal(r.marker(), marker)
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

test('urgent strobe release cancels even a queued recipe start', async () => {
  const actions = { 'on:strobe': 'On Sequence 907', 'off:strobe': 'Off Sequence 907' }
  const r = rig()
  r.arm()
  r.output.enqueue('On Sequence 902', 'on:base')
  r.output.enqueue(actions['on:strobe'], 'on:strobe')
  r.output.enqueue(actions['off:strobe'], 'off:strobe')
  r.drain()
  await settle()
  r.output.takeOver()
  assert.deepEqual(r.sent, ['Off Sequence 907', 'On Sequence 902'])
})

test('takeover on a changed socket preserves recovery even with no effects pending', () => {
  const r = rig()
  r.arm()
  r.device.connectionId++
  r.output.takeOver()
  assert.ok(r.marker())
  assert.equal(r.output.getState().interrupted, true)
  assert.equal(r.output.resumePreview(), false)
  assert.deepEqual(r.sent, [])
})

test('reject a recognisably wrong release for a flash or strobe before ARM', () => {
  for (const off of ['On Sequence 12', 'Off Sequence 13', ' GO+  sequence 12 ']) {
    const r = rig({ actions: { 'on:hit': 'Go+ Sequence 12', 'off:hit': off } })
    assert(r.verify())
    assert.equal(r.output.arm(), false, off)
    assert.match(r.output.getState().problem, /custom commands/)
  }
})

test('a same-turn restore cannot become an authorised positive fader send during takeover', () => {
  const r = rig()
  r.arm()
  r.output.clearQueue()
  r.output.enqueue('Off Sequence 904', 'off:movement')
  r.output.enqueue('FaderTemp Sequence 904 At 0', 'size:movement')
  r.output.enqueue('FaderTemp Sequence 904 At 85', 'size:movement')
  r.output.enqueue('FaderMaster Sequence 905 At 100', 'level:dimmer')
  r.output.takeOver()
  r.drain()
  assert.deepEqual(r.sent, ['Off Sequence 904'])
})

test('takeover cannot replay custom blackout commands that start playback or change the shutdown target', async () => {
  for (const [action, command] of [
    ['off:movement', 'On Sequence 101'],
    ['off:movement', 'Off Sequence 101'],
    ['off:movement', 'Off Sequence 904; On Sequence 101'],
    ['size:movement', 'FaderMaster Sequence 904 At 0'],
    ['size:movement', 'FaderTemp Sequence 101 At 0'],
    ['level:dimmer', 'FaderMaster Sequence 905 At 0 Fade 2'],
  ]) {
    const r = rig()
    r.arm()
    r.output.clearQueue()
    r.output.enqueue(command, action)
    r.output.enqueue('Off Sequence 902','off:base')
    r.output.takeOver()
    r.drain()
    await settle()

    assert.equal(r.sent.includes(command), false, command)
    assert.ok(r.sent.includes('Off Sequence 902'), command)
    assert.deepEqual(r.output.getState().pending, [])
    assert.equal(r.marker(), null)
  }
})

test('unsupported direct-cue plans cannot authorize recipe playback', async () => {
  const {recipePlayback}=await import('../src/ma3/recipePlayback.js')
  assert.equal(recipePlayback({mode:'cues',script:[]})('On Sequence 907','on:hit'),false)
})

test('a backwards clock neither postpones a queued command nor lets a late one out', () => {
  const r = rig()
  r.arm()
  r.output.enqueue('On Sequence 908', 'on:hit')
  r.output.enqueue('On Sequence 907', 'on:strobe')
  r.setClock(-10000)
  r.advance(9000)
  r.drain()
  assert.deepEqual(r.sent, ['On Sequence 908'])
  assert.equal(r.output.getState().interrupted, true)
})

test('muting activation does not authorise a start command on forced blackout release', () => {
  for (const off of ['On Sequence 908', 'FaderTemp Sequence 908 At 60']) {
    const r = rig({ actions: { 'on:hit': '-', 'off:hit': off } })
    assert(r.verify())
    assert.equal(r.output.arm(), false, off)
  }
  const muted = rig({ actions: { 'on:hit': '-', 'off:hit': '-' } })
  muted.verify()
  assert.equal(muted.output.arm(), false)
})

test('reject mismatched, chained and opaque effect overrides before opening a live session', () => {
  for (const [on, off] of [
    ['On Sequence 908', 'FaderMaster Sequence 907 At 0'],
    ['On Sequence 908', 'Off Sequence 908; On Sequence 907'],
    ['FaderMaster Sequence 908 At 80', 'Off Sequence 99'],
    ['FaderMaster Sequence 908 At 80', 'FaderTemp Sequence 908 At 0'],
    ['On Sequence 908', 'FaderTemp Sequence 908 At 0'],
    ['On Sequence 908', 'Off Sequence 908 Thru 910'],
    ['On Sequence 908', 'Off Sequence 908\nOn Sequence 907'],
    ['On Sequence 908; On Sequence 907', 'Off Sequence 908'],
    ['On Sequence 908', 'Off Sequence 908.1'],
    ['Go+ Macro 1', 'Go+ Macro 2'],
    ['-', 'Off Sequence 908; On Sequence 907'],
    ['FaderTemp Sequence 908 At 60', 'FaderTemp Sequence 908 At 0 Fade 9'],
  ]) {
    for (const effect of ['hit', 'strobe']) {
      const r = rig({ actions: { ['on:' + effect]: on, ['off:' + effect]: off } })
      assert(r.verify())
      assert.equal(r.output.arm(), false, on + ' / ' + off)
      assert.match(r.output.getState().problem, /custom commands/)
      r.output.enqueue(on, 'on:' + effect)
      r.output.takeOver()
      r.drain()
      assert.deepEqual(r.sent, [])
      assert.equal(r.marker(), null)
    }
  }
})

test('even matched custom pairs cannot substitute for recipe targets', () => {
  for (const target of [17,902,907,908]) {
    const r=rig({actions:{'on:hit':`On Sequence ${target}`,'off:hit':`Off Sequence ${target}`}})
    assert.ok(r.verify())
    assert.equal(r.output.arm(),false)
    assert.deepEqual(r.sent,[])
  }
})
test('effect routes cannot share a recipe sequence', () => {
  for (const target of [902,904,905,907]) {
    const r=rig({showPlan:{...plan,sequences:{...plan.sequences,hit:target}}})
    assert.ok(r.verify())
    assert.equal(r.output.arm(),false)
    assert.match(r.output.getState().problem,/separate sequence/)
  }
})

test('live effect commands must still match the approved pair at dispatch', async () => {
  const r = rig()
  r.arm()
  r.output.enqueue('On Sequence 908', 'on:hit')
  r.output.enqueue('Off Sequence 908; On Sequence 907', 'off:hit')
  r.drain()
  await settle()
  assert.deepEqual(r.sent, ['On Sequence 908', 'Off Sequence 908'])
  assert.equal(r.output.getState().mode, 'disarmed')
  assert.equal(r.marker(), null)
})

function profile(saved = null) {
  return {
    getItem: () => saved,
    setItem(_, value) { saved = value },
    removeItem() { saved = null },
  }
}

test('a second controller cannot acknowledge a live owner or its draining release', async () => {
  const storage = profile()
  const a = rig({ storage })
  a.arm()
  const original = storage.getItem()
  const b = rig({ storage })
  const reject = () => {
    b.output.acknowledge()
    assert.equal(b.output.getState().interrupted, true)
    assert.equal(storage.getItem(), original)
    assert.equal(b.verify(), false)
    assert.equal(b.output.arm(), false)
    b.output.enqueue('On Sequence 908', 'on:hit')
    assert.deepEqual(b.sent, [])
  }
  reject()
  a.output.enqueue('On Sequence 908', 'on:hit')
  a.output.takeOver()
  reject()
  await settle()
  assert.deepEqual(a.sent, ['On Sequence 908', 'Off Sequence 908'])
  assert.equal(storage.getItem(), null)
  b.output.acknowledge()
  b.arm()
  assert.notEqual(storage.getItem(), original, 'same endpoint, show and timestamp still get a fresh owner')
  b.output.disarm()
})

test('replaced ownership stops queued playback, urgent actions and takeover cleanup without touching replacement', () => {
  for (const route of ['queued', 'urgent', 'takeover', 'heartbeat']) {
    const storage = profile()
    const r = rig({ storage })
    r.arm()
    r.output.enqueue('On Sequence 908', 'on:hit')
    r.output.enqueue('On Sequence 902', 'on:base')
    const replacement = JSON.stringify({ ...JSON.parse(storage.getItem()), owner: 'other' })
    storage.setItem(null, replacement)
    if (route === 'urgent') r.output.enqueue('Off Sequence 908', 'off:hit')
    if (route === 'takeover') r.output.takeOver()
    if (route === 'heartbeat') assert.equal(r.output.confirmReply(connectionIdentity(r.device), 'test show'), false)
    r.drain()
    assert.deepEqual(r.sent, ['On Sequence 908'], route)
    assert.equal(r.output.getState().mode, 'disarmed', route)
    assert.equal(r.output.getState().interrupted, true, route)
    assert.deepEqual(r.output.getState().pending, ['hit'])
    r.output.acknowledge()
    assert.equal(storage.getItem(), replacement)
  }
})

test('ownership is checked again for each release, even during one takeover', async () => {
  const storage = profile()
  const r = rig({ storage, deliver: (_, action) => {
    if (action.startsWith('off:')) storage.removeItem()
    return { success: true }
  } })
  r.arm()
  r.output.enqueue('On Sequence 908', 'on:hit')
  r.output.enqueue('On Sequence 907', 'on:strobe')
  r.drain()
  r.output.takeOver()
  await settle()
  assert.deepEqual(r.sent, ['On Sequence 908', 'On Sequence 907', 'Off Sequence 908'])
  assert.equal(r.output.getState().interrupted, true)
  assert.deepEqual(r.output.getState().pending, ['strobe'])
  assert.equal(r.output.resumePreview(), false)
  r.output.acknowledge()
  assert.equal(r.output.resumePreview(), true)
})

test('a crashed owner leaves a record requiring explicit recovery in the restarted renderer', () => {
  const original = profile()
  rig({ storage: original }).arm()
  // The persisted bytes survive a crash, the renderer and its memory do not.
  const restarted = profile(original.getItem())
  const r = rig({ storage: restarted })
  assert.equal(r.output.getState().interrupted, true)
  assert.equal(r.verify(), false)
  assert.deepEqual(r.sent, [])
  r.output.acknowledge()
  assert.equal(restarted.getItem(), null)
  assert.equal(r.output.arm(), false)
  r.arm()
  assert.notEqual(restarted.getItem(), original.getItem())
  assert.deepEqual(r.sent, [])
  r.output.disarm()
})

test('a late successful release cannot clear a newer pending release for the same hit', async () => {
  const replies = []
  const { output, arm, drain } = rig({
    deliver: (_, action) => action === 'off:hit'
      ? new Promise(resolve => replies.push(resolve)) : { success: true },
  })
  arm()
  for (let i = 0; i < 2; i++) {
    output.enqueue('On Sequence 908', 'on:hit')
    drain()
    output.enqueue('Off Sequence 908', 'off:hit')
    drain()
  }
  assert.equal(replies.length, 2)
  replies[0]({ success: true })
  await settle()
  assert.deepEqual(output.getState().pending, ['hit'])
  replies[1]({ success: true })
  await settle()
  assert.deepEqual(output.getState().pending, [])
  output.disarm()
})

test('interrupted blackout lists the first dequeued release and the remaining shutdown without replay', async () => {
  for (const cause of ['socket', 'pause', 'owner']) {
    const storage = profile()
    const r = rig({ storage })
    r.arm()
    r.output.clearQueue()
    r.output.enqueue('Off Sequence 908', 'off:hit')
    r.output.enqueue('Off Sequence 907', 'off:strobe')
    r.output.enqueue('Off Sequence 905', 'off:dimmer')
    r.output.enqueue('Off Sequence 904', 'off:movement')
    r.output.enqueue('FaderMaster Sequence 905 At 0', 'level:dimmer')
    r.output.enqueue('FaderTemp Sequence 904 At 0', 'size:movement')
    await settle() // The two urgent releases left before the paced queue ran.
    if (cause === 'socket') r.device.connectionId++
    if (cause === 'pause') r.advance(30000)
    if (cause === 'owner') storage.setItem(null, 'replacement')
    const marker = storage.getItem()
    r.drain()
    await settle()
    const state = r.output.getState()
    assert.equal(state.interrupted, true, cause)
    assert.equal(state.draining, false, cause)
    assert.deepEqual(state.pending, ['dimmer', 'movement', 'level:dimmer', 'size:movement'], cause)
    r.output.disarm()
    r.drain()
    assert.equal(r.verify(), false, cause)
    assert.deepEqual(r.sent, ['Off Sequence 908', 'Off Sequence 907'], cause)
    assert.equal(storage.getItem(), marker, cause)
  }
})

test('lost commands are repeated only while armed and with nothing newer waiting', () => {
  const r = rig()
  const lost = [{ command: 'Goto Sequence 901 Cue 2', action: 'colour:red' }]
  r.output.resend(lost); r.drain()
  assert.deepEqual(r.sent, [])
  r.arm()
  r.output.enqueue('Goto Sequence 901 Cue 3', 'colour:blue')
  r.output.resend(lost); r.drain()
  assert.deepEqual(r.sent, ['Goto Sequence 901 Cue 3'])
  r.output.resend(lost); r.drain()
  assert.equal(r.sent.at(-1), lost[0].command)
  r.output.disarm(); r.output.resend(lost); r.drain()
  assert.equal(r.sent.filter(c => c === lost[0].command).length, 1)
})
