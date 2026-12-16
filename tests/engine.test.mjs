import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine, listActions, lookHoldBeats, movementBpm } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { getProfile } from '../src/profiles/genreProfiles.js'
import { TILES, layoutView, statusCommand, tileStates } from '../src/ma3/liveLayout.js'

const plan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
})

function rig(config = {}) {
  let t = 1_000_000
  const sent = []
  const timers = []
  const engine = createLightingEngine({
    send: (command, action) => sent.push({ command, action, t }),
    now: () => t,
    setTimer: (fn, ms) => { const timer = { fn, at: t + ms }; timers.push(timer); return timer },
    clearTimer: (timer) => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1) },
    random: () => 0,
  })
  engine.configure({ plan, fallbackGenre: 'pop', ...config })
  const advance = (ms) => {
    t += ms
    for (const timer of timers.filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(timer), 1)
      timer.fn()
    }
  }
  const take = () => sent.splice(0).map((s) => s.command)
  return { engine, sent, advance, take, now: () => t }
}

const frame = (extra = {}) => ({ bpm: 128, energy: 0.1, lowBandEnergy: 0.05, isSilent: false, ...extra })

test('start puts the fallback look, base and tempo on stage', () => {
  const { engine, take } = rig()
  engine.start()
  const cmds = take()
  assert.equal(cmds[0], 'Goto Sequence 901 Cue 41 Fade 1.5') // pop, variant 1
  assert.ok(cmds.includes('On Sequence 902'))
  assert.ok(cmds.includes('Master 3.1 At BPM 120'))
  assert.ok(cmds.includes('Off Sequence 907'))
})

test('nothing is sent before start', () => {
  const { engine, sent } = rig()
  engine.onGenre('techno')
  engine.onFrame(frame())
  engine.triggerDrop()
  assert.equal(sent.length, 0)
})

test('genre change sends the look once and only toggles what changed', () => {
  const { engine, take } = rig()
  engine.start()
  take()
  assert.equal(engine.onGenre('techno'), true)
  const cmds = take()
  assert.equal(cmds[0], 'Goto Sequence 901 Cue 11 Fade 1')
  assert.ok(cmds.includes('On Sequence 906')) // techno has dimmer pulse, pop does not
  assert.ok(cmds.includes('On Sequence 903')) // movers circle
  assert.ok(!cmds.includes('On Sequence 902')) // base was already on
  assert.equal(engine.onGenre('techno'), false)
  assert.equal(engine.onGenre('unknown'), false)
  assert.deepEqual(take(), [])
})

test('tempo: sent on change, rate limited, movement on its own master', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.onGenre('techno')
  take()
  advance(600)
  engine.onFrame(frame({ bpm: 128 }))
  assert.deepEqual(take(), ['Master 3.1 At BPM 128', 'Master 3.2 At BPM 32'])
  advance(100)
  engine.onFrame(frame({ bpm: 140 }))
  assert.deepEqual(take(), []) // inside the 500 ms window
  advance(600)
  engine.onFrame(frame({ bpm: 128.4 }))
  assert.deepEqual(take(), []) // under 1 BPM of change
  advance(16000)
  engine.onFrame(frame({ bpm: 128.4 }))
  assert.ok(take().includes('Master 3.1 At BPM 128')) // periodic resync
})

test('tempo: a wobbling detector does not flood the console; real changes still land; silence sends nothing', () => {
  const { engine, sent, advance, now } = rig()
  engine.start()
  engine.lockGenre('techno')
  const wobble = [3, -3, 1, -2, 2, -1, 0, 3, -3, 2, -2, 1]
  const tempoSends = () => sent.filter((s) => s.action === 'bpm')
  sent.length = 0
  for (let i = 0; i < 300; i++) { // 30 s at 10 frames/s
    advance(100)
    engine.onFrame(frame({ bpm: i === 150 ? 174 : 128 + wobble[i % wobble.length] }))
  }
  for (let i = 0; i < 300; i++) { // and 30 s of slow drift, ±3 BPM over 6 s
    advance(100)
    engine.onFrame(frame({ bpm: 128 + 3 * Math.sin((2 * Math.PI * i) / 60) }))
  }
  const times = tempoSends().map((s) => s.t)
  assert.ok(times.length >= 1, 'tempo sent at least once')
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i] - times[i - 1] >= 5000, `tempo sends ${times[i] - times[i - 1]} ms apart`)
  }

  sent.length = 0
  const changedAt = now()
  for (let i = 0; i < 50; i++) {
    advance(100)
    engine.onFrame(frame({ bpm: 96 + wobble[i % wobble.length] / 3 }))
  }
  const reached = tempoSends().find((s) => /At BPM 9[5-7]$/.test(s.command))
  assert.ok(reached, 'the new tempo reached the console')
  assert.ok(reached.t - changedAt <= 3000, `new tempo after ${reached.t - changedAt} ms`)

  sent.length = 0
  for (let i = 0; i < 300; i++) {
    advance(100)
    engine.onFrame(frame({ isSilent: true, bpm: 60 + (i % 7) * 10 }))
  }
  assert.deepEqual(sent, [], 'nothing sent while silent')
})

test('look advances on phrase boundaries and wraps', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.lockGenre('techno')
  take()
  const phraseMs = lookHoldBeats(getProfile('techno')) * (60000 / 128)
  const looks = []
  for (let i = 0; i < 3; i++) {
    advance(phraseMs + 50)
    engine.onFrame(frame())
    looks.push(...take().filter((c) => c.startsWith('Goto Sequence')))
  }
  assert.deepEqual(looks.map((c) => c.split(' ')[4]), ['12', '13', '11'])
})

test('silence holds everything', () => {
  const { engine, take, advance } = rig()
  engine.start()
  take()
  advance(600000)
  engine.onFrame(frame({ isSilent: true, bpm: 60 }))
  assert.deepEqual(take(), [])
})

test('lock ignores the detector; unlock lets it back in', () => {
  const { engine, take } = rig()
  engine.start()
  engine.lockGenre('rock')
  take()
  assert.equal(engine.onGenre('techno'), false)
  assert.deepEqual(take(), [])
  engine.unlockGenre()
  assert.equal(engine.onGenre('techno'), true)
})

test('drop: flash on then off after a beat, snap to next look, pulse for 16 beats', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.lockGenre('pop') // pop has no pulse by default
  engine.setManualBpm(120)
  take()
  engine.triggerDrop()
  let cmds = take()
  assert.equal(cmds[0], 'On Sequence 907')
  assert.ok(cmds.includes('Goto Sequence 901 Cue 42 Fade 0'))
  assert.ok(cmds.includes('On Sequence 906'))
  advance(500)
  assert.deepEqual(take(), ['Off Sequence 907'])
  advance(16 * 500)
  engine.onFrame(frame({ bpm: 120 }))
  assert.ok(take().includes('Off Sequence 906'))
})

test('blackout turns everything off and nothing leaks until restore', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.onGenre('techno')
  take()
  engine.setBlackout(true)
  const off = take()
  for (const n of [901, 902, 903, 906, 907]) assert.ok(off.includes(`Off Sequence ${n}`), `Off ${n}`)
  assert.ok(!off.some((c) => c.startsWith('On ') || c.startsWith('Goto')))
  advance(60000)
  engine.onFrame(frame())
  engine.onGenre('edm')
  engine.triggerDrop()
  engine.nextLook()
  assert.deepEqual(take().filter((c) => !c.startsWith('Off')), [])
  // A console that returns during blackout is told again to stay dark, and nothing else.
  engine.resync()
  const again = take()
  for (const n of [901, 902, 903, 906, 907]) assert.ok(again.includes(`Off Sequence ${n}`), `resync: Off ${n}`)
  assert.deepEqual(again.filter((c) => !c.startsWith('Off')), [])
  engine.setBlackout(false)
  const on = take()
  assert.ok(on.some((c) => c.startsWith('Goto Sequence 901 Cue 2'))) // edm was remembered
  assert.ok(on.includes('On Sequence 902'))
})

test('freeze stops automation; disabled effects stay off', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.onGenre('techno')
  take()
  engine.setDisabled('pulse', true)
  assert.deepEqual(take(), ['Off Sequence 906'])
  engine.setFrozen(true)
  advance(600000)
  engine.onFrame(frame({ bpm: 90 }))
  assert.equal(engine.onGenre('rock'), false)
  assert.deepEqual(take(), [])
})

test('operator overrides replace commands; "-" silences one', () => {
  const { engine, take } = rig({
    actions: { 'look:pop:1': 'Go+ Sequence 12', bpm: 'Master 3.5 At BPM {bpm}', 'on:base': '-', drop: 'Go+ Sequence 77' },
  })
  engine.start()
  const cmds = take()
  assert.equal(cmds[0], 'Go+ Sequence 12')
  assert.ok(cmds.includes('Master 3.5 At BPM 120'))
  assert.ok(!cmds.includes('On Sequence 902'))
  engine.triggerDrop()
  assert.ok(take().includes('Go+ Sequence 77'))
})

test('works with overrides only (no generated show)', () => {
  const { engine, take } = rig({ plan: null, actions: { 'look:pop:1': 'Go+ Sequence 3' } })
  engine.start()
  assert.deepEqual(take(), ['Go+ Sequence 3'])
})

test('action list covers every command the engine sent in a busy run', () => {
  const { engine, sent, advance } = rig()
  engine.start()
  for (const g of ['techno', 'edm', 'hiphop', 'pop', 'eighties', 'latin', 'rock', 'corporate']) {
    engine.onGenre(g)
    advance(200000)
    engine.onFrame(frame())
    engine.triggerDrop()
    advance(1000)
  }
  engine.setBlackout(true)
  const known = new Set(listActions(plan).map((a) => a.id))
  for (const s of sent) assert.ok(known.has(s.action), `unlisted action ${s.action}`)
  assert.equal(movementBpm(128, getProfile('hiphop')), 8)
})

test('the layout BPM tile follows the tempo sent, so a wobbling detector does not flood the console', () => {
  const { engine, sent, advance } = rig()
  engine.start()
  const bpmTile = TILES.findIndex((t) => t.id === 'bpm')
  let shown = tileStates(layoutView(engine.getState()))
  let tileUpdates = 0
  // 60 s of detector output wobbling between 127 and 129.9, ten frames a second; the layout ticks once a second.
  for (let i = 1; i <= 600; i += 1) {
    advance(100)
    engine.onFrame(frame({ bpm: 127 + ((i * 7919) % 30) / 10 }))
    if (i % 10 === 0) {
      const states = tileStates(layoutView(engine.getState()))
      if (statusCommand(states, shown) && states[bpmTile] !== shown[bpmTile]) tileUpdates += 1
      shown = states
    }
  }
  const tempoCommands = sent.filter((s) => s.action === 'bpm').length - 1 // after the one at start
  assert.ok(tempoCommands <= 5, `${tempoCommands} tempo commands`)
  assert.ok(tileUpdates <= tempoCommands, `${tileUpdates} tile updates for ${tempoCommands} tempo commands`)
  assert.match(shown[bpmTile], new RegExp(`${engine.getState().bpmSent} BPM`))
})

test('tempo: a detector flipping between a tempo and its half sends no command per flip', () => {
  const { engine, sent, advance } = rig()
  engine.start()
  engine.onFrame(frame({ bpm: 128 }))
  advance(6000)
  engine.onFrame(frame({ bpm: 128 }))
  sent.splice(0)
  // 128 and 64 swap every 1.5 s for a minute.
  for (let i = 1; i <= 600; i += 1) {
    advance(100)
    engine.onFrame(frame({ bpm: Math.floor(i / 15) % 2 ? 64 : 128 }))
  }
  const beats = sent.filter((s) => s.action === 'bpm').map((s) => s.command)
  assert.ok(beats.length <= 5, `${beats.length} beat commands`)
  assert.ok(beats.every((c) => c.endsWith('BPM 128')), beats.join(', '))
  // Half time that holds is a real change: sent once it has lasted 8 s, not before.
  sent.splice(0)
  const start = sent.length
  let firstAt = null
  for (let i = 1; i <= 120; i += 1) {
    advance(100)
    engine.onFrame(frame({ bpm: 64 }))
    if (firstAt == null && sent.some((s) => s.command.endsWith('BPM 64'))) firstAt = i * 100
  }
  assert.ok(sent.length > start)
  assert.ok(firstAt >= 8000 && firstAt <= 10500, `half time sent after ${firstAt} ms`)
})

test('resync restores latched white, respects blackout and drops transient flashes', () => {
  const { engine, take, advance } = rig()
  const on = `On Sequence ${plan.sequences.hit}`
  const off = `Off Sequence ${plan.sequences.hit}`
  engine.start()
  engine.setHit(true)
  take()
  engine.resync()
  assert.ok(take().includes(on))
  engine.triggerDrop()
  advance(2000)
  assert.ok(!take().includes(off))
  engine.setBlackout(true)
  engine.resync()
  assert.ok(!take().includes(on))
  engine.setBlackout(false)
  assert.ok(take().includes(on))
  engine.setHit(false)
  engine.triggerDrop()
  take()
  engine.resync()
  assert.ok(take().includes(off))
})
