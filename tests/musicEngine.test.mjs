import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine, lookHoldBeats } from '../src/engine/lightingEngine.js'
import { COLOUR_POOL, chooseSongIdentity } from '../src/engine/looks.js'
import { DEFAULT_PERFORMANCE } from '../src/engine/performance.js'
import { createSongChangeDetector } from '../src/engine/songChange.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { createSendQueue, supersedeKey } from '../src/osc/sendQueue.js'
import { getProfile } from '../src/profiles/genreProfiles.js'

const plan = buildShowPlan({
  fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true, pt: true, zoom: true } }],
  show: { looks: 'layers', positionPreset: '2.1, 2.2' },
})

function fakeClock() {
  let t = 0
  let next = 0
  const timers = new Map()
  return {
    now: () => t,
    setTimer(fn, delay) {
      timers.set(next, { fn, at: t + delay })
      return next++
    },
    clearTimer: id => timers.delete(id),
    count: () => timers.size,
    advance(ms) {
      const end = t + ms
      while (timers.size) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (timer.at > end) break
        timers.delete(id)
        t = timer.at
        timer.fn()
      }
      t = end
    },
  }
}

function rig() {
  const clock = fakeClock()
  const events = []
  const sent = []
  const sections = []
  const engine = createLightingEngine({
    ...clock,
    random: () => 0,
    onEvent: event => events.push(event),
    send: (command, action) => sent.push({ command, action }),
    createSections: () => ({ update(frame) {
      sections.push(frame)
      return { section: frame.section ?? 'verse', buildProgress: 0, confidence: 1 }
    } }),
  })
  engine.configure({ plan })
  engine.start()
  return { clock, engine, events, sent, sections }
}

test('DJ tempo skips audio filters, preserves audio section evidence and follows unique downbeats', () => {
  const { engine, clock, sections, events } = rig()
  const audioFrame = { bpm: 120, rms: 0.1, beatInBar: 1, downbeatConfidence: 1 }
  const link = i => ({ source: 'link', audioFrame, bpm: 60, beatInBar: i % 4 + 1, linkBeatId: i })
  const hold = lookHoldBeats(getProfile('edm'))
  const advances = () => events.filter(e => e.reason?.startsWith('DJ downbeat')).length
  for (let i = 0; i <= hold; i++) {
    for (let reading = 0; reading < 10; reading++) {
      engine.onFrame(link(i))
      assert.equal(advances(), i === hold ? 1 : 0)
      clock.advance(100)
    }
  }
  assert.ok(sections.every(frame => frame.bpm === 120 && frame.rms === 0.1))
  assert.equal(engine.getState().bpmSent, 60)
  engine.setManualBpm(115)
  engine.onFrame(link(hold + 1))
  assert.equal(engine.getState().tempoSource, 'manual')
  engine.setManualBpm(null)
  assert.equal(engine.getState().bpm, 60)
  clock.advance(500)
  engine.onFrame(audioFrame)
  assert.equal(engine.getState().tempoSource, 'audio')
  assert.equal(engine.getState().bpmSent, 120)
})

test('layer locks hold actual forms, variants and levels across songs, yield to mute and quiet, and release', () => {
  const { engine, sent } = rig()
  engine.setPerformance({ locks: { movement: true, dimmer: true, beam: true, colour: true, position: true } })
  const before = engine.getState().layers
  sent.length = 0
  engine.nextLook()
  engine.onFrame({ section: 'build' })
  assert.deepEqual(engine.getState().layers, before)
  assert.ok(!sent.some(s => /^(movement|dimmer|colour|position|beam):/.test(s.action)))
  engine.setDisabled('movement', true)
  assert.equal(engine.getState().active.movement, false)
  engine.setDisabled('movement', false)
  engine.onFrame({ section: 'breakdown' })
  assert.equal(engine.getState().layers.movement, null)
  engine.onFrame({ section: 'build' })
  assert.deepEqual(engine.getState().layers, before)
  engine.setPerformance({ locks: { movement: false } })
  assert.notDeepEqual(engine.getState().layers.movement, before.movement)
})

test('energy scales bounded layers, transitions use independent beat counts, invalid input retains defaults', () => {
  const { engine, sent } = rig()
  engine.setPerformance({ energy: 'restrained', fades: { movement: 6, dimmer: 2, colour: 10, drop: -1, breakdown: 50 } })
  assert.equal(engine.getState().layers.movement.size, 28)
  assert.match(sent.findLast(s => s.action === 'size:movement').command, /Fade 3/)
  assert.match(sent.findLast(s => s.action === 'level:dimmer').command, /Fade 1/)
  engine.nextLook()
  assert.match(sent.findLast(s => s.action.startsWith('colour:')).command, /Fade 5/)
  engine.setPerformance({ energy: 'aggressive' })
  assert.equal(engine.getState().layers.movement.size, 50)
  engine.triggerDrop()
  assert.equal(engine.getState().layers.movement.size, 100)
  assert.deepEqual(engine.setPerformance({ energy: null, fades: { colour: NaN } }).fades,
    { colour: 10, movement: 6, dimmer: 2, drop: 0, breakdown: 32 })
  engine.resetSession()
  assert.equal(engine.getState().performance, DEFAULT_PERFORMANCE)
})

test('distinct palette IDs with identical preset assignments count as visual repeats', () => {
  const colourSignatures = Object.fromEntries(COLOUR_POOL.map(entry => [entry.id, 'A']))
  colourSignatures.uv = 'B'
  const previous = { colour: 'cold-split' }
  assert.equal(chooseSongIdentity('edm', 0.8, previous, () => 0, { colourSignatures }).colour, 'uv')
  colourSignatures.uv = 'A'
  assert.notEqual(chooseSongIdentity('edm', 0.8, previous, () => 0, { colourSignatures }).colour, previous.colour)
})

test('white latch, timed flashes and manual drop lifetimes are independent across resets', () => {
  const { engine, clock } = rig()
  assert.equal(engine.setHit(true), true)
  engine.triggerDrop()
  assert.equal(engine.getState().white, false)
  engine.setHit(true)
  clock.advance(1000)
  assert.equal(engine.getState().white, true)
  engine.resync()
  assert.equal(engine.getState().white, false)
  engine.setBlackout(true)
  assert.equal(engine.setHit(true), false)
  engine.resetSession()
  assert.equal(clock.count(), 0)
  engine.start()
  assert.equal(engine.getState().inDrop, false)
  assert.equal(engine.getState().active.strobe, false)
  engine.setDisabled('hit', true)
  assert.equal(engine.setHit(true), false)
})

test('silence interrupts a tentative tempo change', () => {
  const detector = createSongChangeDetector()
  detector.update({ nowMs: 0, bpm: 120 })
  detector.update({ nowMs: 100, bpm: 150 })
  detector.update({ nowMs: 3500, isSilent: true })
  assert.equal(detector.update({ nowMs: 4200, bpm: 150 }).changed, false)
})

test('six simulated hours through the paced queue with input loss, blackout, stops, freezes and source changes', t => {
  const clock = fakeClock()
  let commands = 0, peakDepth = 0, peakTimers = 0, black = false, strobes = 0
  const samples = []
  function sampleMemory() {
    // Optional --expose-gc makes retained heap samples more comparable.
    global.gc?.()
    const { heapUsed, rss } = process.memoryUsage()
    samples.push({ heapUsed, rss })
  }
  sampleMemory()
  const latency = new Map()
  const pendingOff = new Set()
  const activeEffects = new Set()
  const recoveries = { inputLoss: 0, blackout: 0, audioFallback: 0, restart: 0 }
  let peakPendingOff = 0, longestOffMs = 0, restartMs = 0, restoreMs = 0
  let restarting = null, restoring = null
  const queue = createSendQueue({ ...clock, send(packet, action) {
    // The queue uses String(command) for matching. Keep timestamps on each
    // individual entry so replacements do not inherit superseded latency.
    const { command, queuedAt } = packet
    const delay = clock.now() - queuedAt
    latency.set(delay, (latency.get(delay) ?? 0) + 1)
    if (action.startsWith('off:')) {
      assert.ok(pendingOff.delete(supersedeKey(command)))
      longestOffMs = Math.max(longestOffMs, delay)
    }
    if (action === 'on:hit' || action === 'on:strobe') activeEffects.add(action.slice(3))
    if (action === 'off:hit' || action === 'off:strobe') activeEffects.delete(action.slice(4))
    if (action === 'bpm') {
      if (restarting != null) {
        restartMs = Math.max(restartMs, clock.now() - restarting)
        restarting = null
        recoveries.restart++
      }
      if (restoring != null) {
        restoreMs = Math.max(restoreMs, clock.now() - restoring)
        restoring = null
        recoveries.blackout++
      }
    }
    commands++
    if (action === 'on:strobe') strobes++
    assert.doesNotMatch(command, /NaN|Infinity|undefined/)
    if (black) assert.match(command, /^(Off |Fader(?:Master|Temp) Sequence \d+ At 0$)/)
  } })
  function send(command, action) {
    const key = supersedeKey(command)
    if (action.startsWith('off:')) pendingOff.add(key)
    else if (action !== 'restart:movement' && action !== 'stop:movement') pendingOff.delete(key)
    queue({ command, queuedAt: clock.now(), toString: () => command }, action)
    peakPendingOff = Math.max(peakPendingOff, pendingOff.size)
    peakDepth = Math.max(peakDepth, queue.depth())
  }
  function onShutdown() {
    queue.clear()
    pendingOff.clear()
  }
  const engine = createLightingEngine({ ...clock, send, onShutdown, random: () => 0.4 })
  engine.configure({ plan })
  engine.start()
  for (let i = 0; i < 216000; i++) {
    const n = i % 1200
    if (n === 100) engine.triggerDrop()
    if (n === 105) engine.setFrozen(true)
    if (n === 210) {
      assert.equal(engine.getState().active.strobe, false)
      assert.equal(engine.getState().active.hit, false)
      assert.equal(activeEffects.size, 0)
      assert.equal(pendingOff.size, 0)
      engine.setFrozen(false)
      recoveries.inputLoss++
    }
    if (n === 300) engine.setHit(true)
    if (n === 301 || n === 340) {
      black = n === 301
      if (!black) {
        assert.equal(activeEffects.size, 0)
        assert.equal(pendingOff.size, 0)
        restoring = clock.now()
      }
      engine.setBlackout(black)
    }
    if (n === 310) engine.resync()
    if (n === 800) engine.stop()
    if (n === 830) {
      restarting = clock.now()
      engine.start()
    }
    const audio = { isSilent: n >= 600 && n < 680, bpm: 120, rms: 0.2, isOnset: i % 5 === 0, lowBandEnergy: 1, midBandEnergy: 0.2, spectralFlux: 0.5 }
    const beat = Math.floor(i / 5)
    if (n < 106 || n >= 210) engine.onFrame(n < 500 ? { source: 'link', bpm: 120, beatInBar: beat % 4 + 1, linkBeatId: beat, audioFrame: audio } : audio)
    peakTimers = Math.max(peakTimers, clock.count())
    if (n === 499) assert.equal(engine.getState().tempoSource, 'link')
    if (n === 500) {
      assert.equal(engine.getState().tempoSource, 'audio')
      recoveries.audioFallback++
    }
    if (n === 679) assert.equal(engine.getState().section, 'breakdown')
    if (n === 1199) {
      assert.equal(queue.depth(), 0)
      assert.equal(pendingOff.size, 0)
      assert.equal(activeEffects.size, 0)
      assert.equal(engine.getState().running, true)
      sampleMemory()
    }
    clock.advance(100)
  }
  assert.equal(clock.now(), 21600000)
  engine.stop()
  clock.advance(5000)
  assert.equal(clock.count(), 0)
  assert.equal(queue.depth(), 0)
  assert.equal(pendingOff.size, 0)
  assert.equal(activeEffects.size, 0)
  assert.deepEqual(recoveries, { inputLoss: 180, blackout: 180, audioFallback: 180, restart: 180 })
  assert.ok(peakTimers <= 3 && peakDepth < 30 && strobes >= 180)
  function percentile(p) {
    let count = 0
    for (const [ms, total] of [...latency].sort(([a], [b]) => a - b)) {
      count += total
      if (count >= p * commands) return ms
    }
    assert.fail('Missing latency samples')
  }
  function memoryMiB(key) {
    const values = samples.map(sample => Number((sample[key] / 2 ** 20).toFixed(2)))
    return { start: values[0], peak: Math.max(...values), end: values.at(-1) }
  }
  t.diagnostic(JSON.stringify({
    commands, strobes, peakDepth, peakTimers,
    queueMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
    off: { peakPending: peakPendingOff, finalPending: pendingOff.size, longestMs: longestOffMs },
    recoveries, maxTimeToTempoMs: { restart: restartMs, restore: restoreMs },
    memory: { samples: samples.length, forcedGC: Boolean(global.gc), heapMiB: memoryMiB('heapUsed'), rssMiB: memoryMiB('rss') },
  }))
})

test('unpair clears cached timing through Freeze and manual tempo without sending commands', () => {
  const {engine,sent} = rig()
  engine.onFrame({source:'link', bpm:144, beatInBar:1, linkBeatId:'one', audioFrame:{bpm:115, rms:0.1}})
  assert.equal(engine.getState().tempoSource,'link')
  engine.setFrozen(true)
  engine.setManualBpm(112)
  const count=sent.length
  engine.clearLinkTiming()
  assert.equal(sent.length,count)
  assert.equal(engine.getState().bpm,112)
  engine.setManualBpm(null)
  assert.equal(engine.getState().tempoSource,'audio')
  assert.equal(engine.getState().frozen,true)
  assert.equal(engine.getState().beatInBar,null)
})
