import test from 'node:test'
import assert from 'node:assert/strict'
import { decideRestraint, initialRestraint, RESTRAINT } from '../src/engine/restraint.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const peak = { confirmed: true, confidence: 1, strength: 1, level: 'moderate', now: 0, eventId: 1 }

test('a musical event remains spent across elapsed time and level changes', () => {
  const previous = Object.freeze(initialRestraint())
  const first = decideRestraint(previous, peak)
  assert.equal(first.action, 'allow')
  assert.equal(first.dominant, 'strobe')
  const duplicate = decideRestraint(first.next, { ...peak, now: 30000, level: 'off' })
  assert.equal(duplicate.action, 'hold')
  assert.deepEqual(duplicate.next, first.next)
  const small = decideRestraint(previous, { ...peak, strength: 0.3 })
  assert.equal(small.action, 'soften')
  assert.equal(small.hit || small.strobe, false)
  const ordinary = decideRestraint(previous, { ...peak, confidence: 0.8 })
  assert.equal(ordinary.hit, true)
  assert.equal(ordinary.strobe, false)
  for (const level of ['moderate', 'high']) {
    const before = decideRestraint(first.next, { ...peak, level, now: RESTRAINT[level].recoveryMs - 1, eventId: 2 })
    assert.equal(before.action, 'hold')
    const after = decideRestraint(before.next, { ...peak, level, now: RESTRAINT[level].recoveryMs, eventId: 3 })
    assert.equal(after.action, 'allow')
    assert.equal(after.next.peaks, 2)
  }
})

function rig({ looks = 'layers', level = 'moderate', bpm = 120, actions, missing = [] } = {}) {
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true, pt: true, zoom: true } }],
    show: { looks, library: 'compact' },
  })
  for (const key of missing) delete plan.sequences[key]
  let time = 0, id = 0
  const timers = new Map(), sent = [], events = []
  function advance(ms) {
    const end = time + ms
    while (timers.size) {
      const [key, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (timer.at > end) break
      time = timer.at
      timers.delete(key)
      timer.fn()
    }
    time = end
  }
  const engine = createLightingEngine({
    now: () => time, random: () => 0,
    setTimer(fn, ms) { timers.set(++id, { fn, at: time + ms }); return id },
    clearTimer: key => timers.delete(key),
    createSections: () => ({ update: frame => frame }),
    send: (command, action) => sent.push({ command, action, time }),
    onEvent: e => events.push(e),
  })
  engine.configure({ plan, actions, fallbackGenre: looks === 'layers' ? 'edm' : 'hiphop' })
  engine.setPerformance({ restraint: level })
  engine.start()
  const frame = (section, extra = {}) => engine.onFrame({
    bpm, section, buildProgress: 0, dropConfirmed: section === 'drop', dropStrength: 1, confidence: 1, ...extra,
  })
  frame('verse')
  sent.length = 0
  return { engine, frame, events, advance, sent, timers, times: action => sent.filter(s => s.action === action).map(s => s.time) }
}

for (const looks of ['layers', 'cues']) {
  test(looks + ' holds uncertain onsets, suppresses repeats and recovers at the exact boundary', () => {
    const { frame, engine, advance, times, events } = rig({ looks })
    for (let i = 0; i < 10; i++) {
      frame('drop', { dropConfirmed: false })
      frame('verse')
    }
    assert.equal(events.filter(e => e.type === 'decision').length, 1)
    assert.deepEqual(times('on:hit'), [])
    frame('drop')
    advance(3000)
    frame('verse')
    engine.onGenre('techno')
    frame('drop', { source: 'link' })
    assert.equal(engine.getState().inDrop, false)
    assert.equal(engine.getState().dropConfirmed, false)
    assert.match(engine.getState().restraintReason, /recovering/)
    frame('verse')
    advance(9000)
    frame('drop')
    assert.deepEqual(times('on:hit'), [0, 12000])
    assert.equal(events.filter(e => e.type === 'drop').length, 2)
  })

  test(looks + ' Hold keeps composition, tracks music, permits Next and consumes missed peaks', () => {
    const { frame, engine, advance, times } = rig({ looks })
    engine.setHold(true)
    const picture = () => engine.getState().layers ?? engine.getState().variant
    const initial = picture()
    advance(50000)
    frame('drop', { source: 'link', bpm: 135 })
    assert.equal(engine.getState().bpm, 135)
    assert.equal(engine.getState().section, 'drop')
    assert.deepEqual(picture(), initial)
    engine.nextLook()
    assert.notDeepEqual(picture(), initial)
    engine.setHold(false)
    frame('drop')
    assert.deepEqual(times('on:hit'), [])
    assert.deepEqual(times('on:strobe'), [])
  })
}

test('elapsed strobe deadline survives tempo changes, Freeze, unlock, resync and level changes', () => {
  for (const bpm of [90, 150]) for (const step of [25, 100]) {
    const { frame, engine, advance, times, timers } = rig({ bpm })
    frame('drop')
    for (let t = 0; t < 1000; t += step) { advance(step); frame('drop') }
    engine.setManualBpm(60)
    engine.setPerformance({ restraint: 'off', locks: { movement: true } })
    engine.setPerformance({ locks: { movement: false } })
    engine.resync()
    engine.setFrozen(true)
    advance(1000)
    assert.equal(timers.size, 0)
    engine.setFrozen(false)
    frame('drop')
    assert.deepEqual(times('on:hit'), [0])
    assert.deepEqual(times('on:strobe'), [0])
    assert.deepEqual(times('off:strobe'), [2000])
    assert.equal(engine.getState().layers.strobe, false)
  }
})

test('White takes over timed hit, automatic drop respects White, explicit Drop replaces White', () => {
  const { engine, frame, advance, times } = rig()
  assert.equal(engine.triggerAccent(), true)
  assert.equal(engine.triggerAccent(), false)
  advance(100)
  engine.setHit(true)
  frame('drop')
  advance(1000)
  assert.equal(engine.getState().white, true)
  assert.equal(engine.getState().inDrop, false)
  engine.triggerDrop()
  assert.equal(engine.getState().white, false)
  advance(500)
  assert.equal(engine.getState().active.hit, false)
  assert.deepEqual(engine.getState().restraintStats.exposureMs, { hit: 600, white: 1000, strobe: 500 })
  engine.setDisabled('hit', true)
  assert.equal(engine.setHit(true), false)
  assert.equal(engine.triggerAccent(), false)
  engine.setDisabled('strobe', true)
  engine.setDisabled('strobe', false)
  engine.setBlackout(true)
  engine.setBlackout(false)
  frame('drop')
  assert.deepEqual(times('on:strobe'), [1100])
})

test('automatic exclusions do not suppress deliberate manual starts or releases', () => {
  const { frame, engine, times, timers } = rig()
  engine.setPerformance({ noFlash: true, noStrobe: true })
  frame('drop')
  engine.setPerformance({ noFlash: false, noStrobe: false })
  engine.resync()
  engine.setPerformance({ noFlash: true, noStrobe: true })
  engine.triggerDrop()
  engine.stop()
  assert.equal(engine.triggerAccent(), false)
  assert.deepEqual(times('on:hit'), [0])
  assert.deepEqual(times('on:strobe'), [0])
  assert.equal(timers.size, 0)
  assert.equal(engine.getState().active.hit || engine.getState().active.strobe, false)
})

test('cue pulse expires without detector frames and remains spent after resync', () => {
  const { engine, frame, advance, times } = rig({ looks: 'cues' })
  frame('drop')
  engine.resync()
  engine.setFrozen(true)
  advance(8000)
  engine.setFrozen(false)
  frame('drop')
  engine.resync()
  assert.deepEqual(times('on:pulse'), [0])
  assert.equal(times('off:pulse')[0], 8000)
})

test('missing sequences and suppressed custom starts produce no logical active effect', () => {
  for (const options of [{ actions: { 'on:hit': '-', 'on:strobe': '-' } }, { missing: ['hit', 'strobe'] }]) {
    const { engine, frame, timers, times } = rig(options)
    frame('drop')
    assert.deepEqual(times('on:hit'), [])
    assert.deepEqual(times('on:strobe'), [])
    assert.equal(engine.getState().layers.strobe, false)
    assert.equal(timers.size, 0)
  }
})

test('drop-only pulse stays muted through unmute and does not return after blackout', () => {
  const { engine, frame, advance, times } = rig({ looks: 'cues' })
  frame('drop')
  engine.setDisabled('pulse', true)
  engine.setDisabled('pulse', false)
  engine.resync()
  engine.setBlackout(true)
  engine.setBlackout(false)
  advance(12000)
  frame('drop')
  assert.deepEqual(times('on:pulse'), [0])
})

test('custom paired actions retain releases and suppressed drops never run the extra command', () => {
  const actions = { 'on:hit': 'Custom Start', 'off:hit': 'Custom End', drop: 'Extra command' }
  const { engine, frame, sent, advance } = rig({ actions })
  frame('drop')
  advance(100)
  engine.setBlackout(true)
  engine.setBlackout(false)
  frame('verse')
  frame('drop')
  assert.deepEqual(sent.filter(s => s.action === 'drop' || s.action === 'on:hit').map(s => s.command),
    ['Custom Start', 'Extra command'])
  assert.ok(sent.some(s => s.command === 'Custom End' && s.time === 100))
  const suppressed = rig({ actions: { 'off:hit': '-', 'off:strobe': '-' } })
  suppressed.frame('drop')
  assert.deepEqual(suppressed.times('on:hit'), [])
  assert.deepEqual(suppressed.times('on:strobe'), [])
})

test('uncertain confirmation cannot escalate on repeated frames or a settings change', () => {
  const { engine, frame, advance, times } = rig()
  frame('drop', { confidence: 0.39 })
  frame('drop', { confidence: 0.41 })
  engine.setPerformance({ restraint: 'off' })
  advance(30000)
  frame('drop')
  assert.equal(engine.getState().inDrop, false)
  assert.deepEqual(times('on:hit'), [])
  assert.deepEqual(times('on:strobe'), [])
})

test('temporary command replacements release the original pair before installing a new one', () => {
  const { engine, frame, sent, advance } = rig({ actions: { 'on:hit': 'Custom Start', 'off:hit': 'Custom End' } })
  frame('drop')
  engine.configure({ actions: { 'on:hit': 'Next Start', 'off:hit': 'Next End' } })
  advance(3000)
  assert.deepEqual(sent.filter(s => s.action.endsWith(':hit')).map(s => s.command), ['Custom Start', 'Custom End'])
})

test('night phase changes never spend a missed drop and Peak is manual only', () => {
  const {engine,frame,advance,times} = rig()
  engine.setPhase(0)
  frame('drop')
  assert.deepEqual(times('on:hit'),[])
  assert.deepEqual(times('on:strobe'),[])
  frame('drop',{source:'link',linkBeatId:'1/1/1',beatInBar:1,bpm:140})
  frame('drop',{bpm:70})
  assert.equal(engine.getState().phase,0)
  engine.setPhase(3)
  frame('drop')
  assert.deepEqual(times('on:hit'),[])
  assert.deepEqual(times('on:strobe'),[])
  advance(13000)
  frame('verse')
  frame('drop')
  assert.deepEqual(times('on:hit'),[13000])
  assert.deepEqual(times('on:strobe'),[13000])
  engine.stop()
  engine.resetSession()
  assert.equal(engine.getState().phase,null)
})

test('trusted phrase requires a new audio bar, not a deck switch or repeated frame', () => {
  const {engine,frame,advance,events} = rig({level:'off'})
  engine.setPerformance({phrase:4})
  advance(90000)
  const evidence = {barInPhrase:{8:5,16:5,32:5},barStartMs:90000,beatInBar:1,downbeatConfidence:0.93}
  const advances = () => events.filter(e => e.reason === 'Trusted audio phrase').length
  frame('verse',{...evidence,downbeatConfidence:0.2})
  assert.equal(advances(),0)
  frame('verse',{...evidence,barStartMs:98000})
  assert.equal(advances(),1)
  advance(90000)
  frame('verse',{...evidence,barStartMs:98000})
  frame('verse',{...evidence,barStartMs:188000,source:'link',linkBeatId:'2/1/1'})
  frame('verse',{...evidence,barStartMs:188000})
  assert.equal(advances(),1)
})

test('cinematic and architectural motifs diverge without hits and persist across genre changes', async () => {
  const {directions} = await import('../src/engine/direction.js')
  const results = directions.slice(0,2).map(direction => {
    const {engine,frame,times} = rig()
    engine.setPerformance({direction,noFlash:true,noStrobe:true})
    frame('build',{buildProgress:0.9})
    frame('drop')
    const first = engine.getState().layers
    assert.equal(first.colour,direction.colour)
    assert.equal(first.movement.form,direction.movement)
    engine.onGenre('techno')
    frame('verse')
    assert.equal(engine.getState().layers.colour,first.colour)
    assert.equal(times('on:hit').length + times('on:strobe').length,0)
    return first
  })
  assert.notEqual(results[0].movement.form,results[1].movement.form)
  assert.notEqual(results[0].movement.size,results[1].movement.size)
  assert.notEqual(results[0].colour,results[1].colour)
})
