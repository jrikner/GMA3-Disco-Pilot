import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine, listActions } from '../src/engine/lightingEngine.js'
import { QUIET_TO_BREAKDOWN_MS } from '../src/audio/sectionDetector.js'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { TEST_VALUES, testCommand } from '../src/ma3/commands.js'
import { COMPACT_MATRICKS, sectionRow } from '../src/engine/looks.js'
import { frameStep } from '../src/dashboard/frameStep.js'
import { createGenrePipeline } from '../src/audio/genreHeuristics.js'
import { TILES, applyPress, layoutView, statusCommand, tileStates } from '../src/ma3/liveLayout.js'

const plan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
  show: { library: 'compact', positionPreset:'2.1' },
})

function rig({ random = () => 0, createSections, ...config } = {}) {
  let t = 1_000_000
  const sent = [], events = []
  const timers = []
  const engine = createLightingEngine({
    send: (command, action) => sent.push({ command, action, t }),
    onEvent: event => events.push({ ...event, t }),
    now: () => t,
    setTimer: (fn, ms) => { const timer = { fn, at: t + ms }; timers.push(timer); return timer },
    clearTimer: (timer) => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1) },
    random,
    ...(createSections && { createSections }),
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
  return { engine, sent, events, advance, take, now: () => t }
}

const frame = (extra = {}) => ({ bpm: 128, energy: 0.1, lowBandEnergy: 0.05, isSilent: false, ...extra })

test('start puts the fallback look, base and tempo on stage', () => {
  const { engine, take } = rig()
  engine.start()
  const cmds = take()
  assert.ok(cmds.some(c => c.startsWith('Goto Sequence 901 Cue ')))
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
  assert.equal(cmds.filter(c => c.startsWith('Goto Sequence 901 Cue ')).length, 1)
  assert.ok(!cmds.includes('On Sequence 902')) // base was already on
  assert.equal(engine.onGenre('techno'), false)
  assert.equal(engine.onGenre('unknown'), false)
  assert.deepEqual(take(), [])
})

test('tempo: sent on change, rate limited, movement on its own master', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.onGenre('rock')
  take()
  advance(600)
  engine.onFrame(frame({ bpm: 128 }))
  assert.deepEqual(take().filter(c => c.startsWith('Master ')), ['Master 3.1 At BPM 128', 'Master 3.2 At BPM 32'])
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
  engine.lockGenre('rock') // Full beat rate through a breakdown.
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

test('freeze stops automation; disabled effects stay off', () => {
  const { engine, take, advance } = rig()
  engine.start()
  engine.onGenre('techno')
  take()
  engine.setDisabled('dimmer', true)
  assert.ok(take().includes('Off Sequence 905'))
  engine.setFrozen(true)
  advance(600000)
  engine.onFrame(frame({ bpm: 90 }))
  assert.equal(engine.onGenre('rock'), false)
  assert.deepEqual(take(), [])
})

test('saved custom commands cannot replace a recipe or suppress its release', () => {
  const { engine, take, advance } = rig({ actions: { 'on:base': '-', 'on:hit': 'Custom Start', 'off:hit': '-' } })
  engine.start()
  assert.ok(take().includes('On Sequence ' + plan.sequences.base))
  engine.triggerDrop()
  advance(1000)
  const commands = take()
  assert.ok(!commands.includes('Custom Start'))
  assert.ok(commands.includes('On Sequence ' + plan.sequences.hit))
  assert.ok(commands.includes('Off Sequence ' + plan.sequences.hit))
})

test('no commands without a recipe plan', () => {
  const { engine, take } = rig({ plan: null })
  engine.start()
  engine.triggerDrop()
  engine.onFrame(frame())
  assert.deepEqual(take(), [])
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
})

// ── Sections ──────────────────────────────────────────────────────────────────

const FRAME_MS = 4096 / 44.1 // the tempo detector's frame rate
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

/** 8 s without bass, a verse to 26 s, a breakdown that turns into a 12 s build, the drop at 46 s, then 34 s of drop and verse. */
function plantedSong() {
  const r = seeded(7), frames = []
  for (let t = 0; t < 80; t += FRAME_MS / 1000) {
    let low = 1, rms = 0.3
    if (t < 8) { low = 0.08; rms = 0.12 }
    if (t >= 26 && t < 46) { low = 0.08; rms = t < 34 ? 0.12 : Math.min(0.3, 0.12 * 1.08 ** (t - 34)) }
    frames.push(frame({
      t, energy: rms, rms, lowBandEnergy: low * (0.9 + 0.2 * r()), midBandEnergy: 0.2, spectralFlux: rms * 10 * (0.9 + 0.2 * r()),
    }))
  }
  return frames
}

function playSong(engine, advance, frames, onEach = () => {}) {
  let last = frames[0].t
  for (const f of frames) {
    advance((f.t - last) * 1000)
    last = f.t
    engine.onFrame(f)
    onEach(f)
  }
}

test('sections: breakdown, build and drop emit events and hold the drop through its section', () => {
  const { engine, sent, events, advance, now } = rig()
  engine.start()
  engine.lockGenre('hiphop')
  const start = now()
  sent.length = 0
  const seen = {}
  playSong(engine, advance, plantedSong(), (f) => {
    const s = engine.getState()
    if (Math.abs(f.t - 44) < 0.05) seen.build = s
    if (Math.abs(f.t - 50) < 0.05) seen.drop = s
    if (Math.abs(f.t - 79) < 0.05) seen.after = s
  })
  const at = (s) => (s.t - start) / 1000
  const sections = events.filter(s => s.type === 'sectionChanged')
  const order = sections.map(s => s.section)
  // (the detector may call the bass coming in a build for a frame before the first verse)
  assert.deepEqual(order.slice(order.indexOf('verse')), ['verse', 'breakdown', 'build', 'drop', 'verse'], order.join(', '))

  assert.equal(seen.build.section, 'build')
  assert.ok(seen.build.buildProgress > 0 && seen.build.buildProgress <= 1)
  assert.equal(typeof seen.build.confidence, 'number')
  assert.equal(seen.drop.section, 'drop')
  assert.equal(seen.drop.inDrop, true)
  assert.ok(seen.drop.layers.dimmer)
  assert.equal(seen.after.section, 'verse')
  assert.equal(seen.after.inDrop, false)
  assert.notDeepEqual(seen.after.layers, seen.drop.layers)

  // one hit for the one drop, at the drop
  const hits = sent.filter((s) => s.action === 'on:hit').map(at)
  assert.equal(hits.length, 1, `hits at ${hits}`)
  assert.ok(hits[0] >= 46 && hits[0] < 47, `hit at ${hits[0]}`)

  // build progress goes out during the build, at most 4 times a second
  const progress = events.filter(s => s.type === 'buildProgress')
  assert.ok(progress.filter((s) => at(s) > 34 && at(s) < 47).length >= 4, `${progress.length} build updates`)
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].t - progress[i - 1].t >= 250)
  assert.ok(progress.every((s) => at(s) < 47), 'none after the drop')
})

test('sections: a genre that does not act on drops tracks the section but fires no hit', () => {
  const { engine, sent, advance } = rig()
  engine.start()
  engine.lockGenre('latin')
  sent.length = 0
  let inDrop = false
  playSong(engine, advance, plantedSong(), () => { inDrop ||= engine.getState().inDrop })
  assert.ok(!sent.some((s) => s.action === 'on:hit'))
  assert.equal(inDrop, false)
})

test('sections: silence sends nothing until the owner\'s limit, then only the breakdown', () => {
  const { engine, sent, events, advance, now } = rig()
  engine.start()
  engine.lockGenre('hiphop')
  playSong(engine, advance, plantedSong().filter((f) => f.t < 20))
  assert.equal(engine.getState().section, 'verse')
  sent.length = 0
  events.length = 0
  const quietFrom = now() + FRAME_MS
  const r = seeded(3)
  for (let i = 0; i < 300; i++) {
    advance(FRAME_MS)
    engine.onFrame(frame({ isSilent: true, lowBandEnergy: r(), midBandEnergy: r(), spectralFlux: r() * 5 }))
  }
  // quiet for more than a few seconds goes to breakdown (QUIET_TO_BREAKDOWN_MS), once
  assert.deepEqual(events.filter(s => s.type === 'sectionChanged').map(s => s.section), ['breakdown'])
  assert.ok(sent[0].t - quietFrom >= 3000 && sent[0].t - quietFrom < 3000 + FRAME_MS, `after ${sent[0].t - quietFrom} ms`)
  assert.equal(engine.getState().section, 'breakdown')
})

// ── Look changes on musical boundaries ───────────────────────────────────────

/** A fake beat clock at 128 BPM: every frame carries where the bar tracker says the beat is. */
function beatClockFrames({ seconds, downbeatConfidence, startMs = 0 }) {
  const beat = 60000 / 128, out = []
  let phraseStartMs = null
  for (let ms = startMs; ms < startMs + seconds * 1000; ms += 100) {
    const beats = Math.floor(ms / beat)
    if (beats % 32 === 0) phraseStartMs = beats * beat // 8-bar phrases
    out.push(frame({ ms, beatInBar: (beats % 4) + 1, barStartMs: Math.floor(beats / 4) * 4 * beat, phraseStartMs, downbeatConfidence }))
  }
  return out
}

const layeredPlan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
  show: { positionPreset: '2.1, 2.2, 2.3' },
})

function layeredRig(seed = 3, config = {}) {
  return rig({ plan: layeredPlan, random: seeded(seed), ...config })
}

/**
 * A section detector that plays a script: [{ until (ms since the first frame), section, confirmed?, strength? }].
 * A drop is confirmed with strength 1 unless the step says otherwise; outside drops both are false/0, as the detector's.
 */
function scriptedSections(script) {
  return () => {
    let first = null, last = null
    return {
      update({ nowMs }) {
        first ??= nowMs
        const ms = nowMs - first
        const i = script.findIndex((s) => ms < s.until)
        const step = script[i < 0 ? script.length - 1 : i]
        const from = i > 0 ? script[i - 1].until : 0
        const buildProgress = step.section === 'build' ? Math.min(1, (ms - from) / (step.until - from)) : 0
        const changed = step.section !== last
        last = step.section
        const drop = step.section === 'drop'
        const dropConfirmed = drop && (step.confirmed ?? true)
        const dropStrength = drop ? (step.strength ?? (dropConfirmed ? 1 : 0)) : 0
        return { section: step.section, buildProgress, confidence: 0.9, changed, dropConfirmed, dropStrength }
      },
    }
  }
}

/** Plays the planted song through a layered engine; returns what was sent with the state at each frame. */
function playLayered(genre, { seed = 3 } = {}) {
  const r = layeredRig(seed)
  r.engine.start()
  r.engine.lockGenre(genre)
  const start = r.now()
  r.sent.length = 0
  const frames = []
  playSong(r.engine, r.advance, plantedSong(), (f) => {
    const s = r.engine.getState()
    frames.push({ t: f.t, section: s.section, identity: s.identity, matricks: s.matricks, layers: s.layers, active: { ...s.active }, bpmSent: r.sent.length })
  })
  const at = (x) => (x.t - start) / 1000
  return { ...r, frames, at }
}

const ids = (sent, prefix) => sent.filter((s) => s.action.startsWith(prefix))

test('layered: start sends the whole layer state once; resync sends it all again', () => {
  const { engine, take } = layeredRig()
  engine.start()
  const cmds = take()
  assert.ok(cmds.includes('On Sequence 902'), 'base')
  assert.ok(cmds.some((c) => /^Goto Sequence 901 Cue \d+ Fade/.test(c)), 'colour')
  assert.ok(cmds.some((c) => /^Goto Sequence 903 Cue [1-3] Fade [\d.]+$/.test(c)), 'position')
  assert.ok(cmds.includes('Off Sequence 908'), 'hit off')
  assert.ok(cmds.some((c) => c.startsWith('Master 3.1 At BPM')))
  assert.equal(new Set(cmds).size, cmds.length, 'nothing twice')
  engine.onFrame(frame())
  engine.onFrame(frame())
  assert.ok(!take().some((c) => c.startsWith('Goto Sequence 901')), 'colour is not re-sent while it holds')
  engine.resync()
  const again = take()
  assert.ok(again.includes('On Sequence 902') && again.some((c) => c.startsWith('Goto Sequence 901')) && again.some((c) => c.startsWith('Goto Sequence 903')))
  const state = engine.getState()
  assert.ok(state.identity.colour && state.identity.movement && state.layers)
})

test('layered: a labelled song keeps its palette and form from start to end', () => {
  const { sent, frames } = playLayered('edm')
  assert.equal(frames[0].identity.genre, 'edm', 'the palette is chosen for the locked genre')
  assert.equal(new Set(frames.map((f) => f.identity.colour)).size, 1, 'one palette')
  assert.equal(new Set(frames.map((f) => `${f.identity.movement}/${f.identity.position}`)).size, 1, 'one form')
  assert.deepEqual(ids(sent, 'colour:'), [], 'no colour change inside the song')
  assert.deepEqual(ids(sent, 'position:'), [], 'no position change inside the song')
  const forms = new Set(ids(sent, 'movement:').map((s) => s.action.split(':')[1]))
  assert.equal(forms.size, 1, [...forms].join(', '))
  assert.equal([...forms][0], frames[0].identity.movement)
})

test('layered: a breakdown emits no movement and no strobe', () => {
  const { sent, frames, at } = playLayered('edm')
  const breakdown = frames.filter((f) => f.section === 'breakdown' && f.t > 20)
  assert.ok(breakdown.length > 20, `${breakdown.length} breakdown frames`)
  for (const f of breakdown) {
    assert.equal(f.active.movement, false, `movement at ${f.t}`)
    assert.ok(!f.active.strobe, `strobe at ${f.t}`)
    if (f.layers.dimmer) assert.equal(f.layers.dimmer.effect, 'breathe')
  }
  const [from, to] = [breakdown[0].t, breakdown.at(-1).t]
  const during = sent.filter((s) => at(s) > from + 0.01 && at(s) <= to)
  assert.ok(!during.some((s) => s.action.startsWith('movement:') || s.action === 'on:strobe'), during.map((s) => s.command).join(' · '))
  // movement goes off as the breakdown starts: its temp fader to 0 (which stops it on the console)
  assert.ok(sent.some((s) => (s.action === 'off:movement' || (s.action === 'size:movement' && / At 0( |$)/.test(s.command))) && Math.abs(at(s) - from) < 0.2), 'movement goes off as the breakdown starts')
})

test('layered: the build ramps rate and level monotonically toward the drop', () => {
  const r = layeredRig()
  r.engine.start()
  r.engine.lockGenre('edm')
  // a scripted build: drive the section state through the detector's outputs by a long riser
  const seen = []
  playSong(r.engine, r.advance, plantedSong(), () => {
    const s = r.engine.getState()
    if (s.section === 'build') seen.push(s.layers)
  })
  assert.ok(seen.length > 10, `${seen.length} build frames`)
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].movement.rate >= seen[i - 1].movement.rate, 'movement rate')
    assert.ok(seen[i].dimmer.rate >= seen[i - 1].dimmer.rate, 'dimmer rate')
    assert.ok(seen[i].dimmer.intensity >= seen[i - 1].dimmer.intensity, 'level')
  }
  assert.ok(seen.at(-1).dimmer.intensity > seen[0].dimmer.intensity, 'the level rose')
})

test('layered: the speed masters follow the section rate', () => {
  const r = layeredRig()
  r.engine.start()
  r.engine.lockGenre('edm')
  r.engine.setManualBpm(120)
  r.take()
  r.engine.triggerDrop() // a manual drop holds the drop row for its 16 beats
  const drop = r.take()
  assert.ok(drop.includes('Master 3.2 At BPM 60'), drop.join(' · ')) // edm drop: movement at twice its rate (120/4 × 2)
  r.advance(16 * 500 + 100)
  r.engine.onFrame(frame({ bpm: 120, lowBandEnergy: 1, energy: 0.3 }))
  assert.ok(r.take().includes('Master 3.2 At BPM 30'), 'back to the verse rate')
})

test('layered: drops count per song; the verse steps up after one, a new song starts slow again', () => {
  const r = layeredRig(3, { createSections: scriptedSections([{ until: Infinity, section: 'verse' }]) })
  r.engine.start()
  r.engine.lockGenre('edm')
  r.engine.setManualBpm(120)
  const verse = () => { r.advance(100); r.engine.onFrame(frame({ bpm: 120 })); return r.take() }
  verse()
  assert.equal(r.engine.getState().layers.movement.rate, 0.5, 'first verse: half rate')
  r.engine.triggerDrop()
  r.advance(16 * 500 + 100)
  assert.ok(verse().includes('Master 3.2 At BPM 30'), 'the verse after a drop')
  r.engine.nextLook()
  assert.ok([...r.take(), ...verse()].includes('Master 3.2 At BPM 15'), 'a new song has had no drop')
})

test('layered: looks fade into each other, a breakdown fades down, a drop snaps', () => {
  const BAR = 4 * 60000 / 120
  const r = layeredRig(3, { createSections: scriptedSections([
    { until: 8 * BAR, section: 'verse' }, { until: 16 * BAR, section: 'breakdown' }, { until: 24 * BAR, section: 'build' }, { until: Infinity, section: 'drop' },
  ]) })
  r.engine.start()
  r.engine.lockGenre('edm')
  r.engine.setManualBpm(120)
  const sent = []
  for (let ms = 0; ms < 26 * BAR; ms += 100) {
    r.advance(100)
    r.engine.onFrame(frame({ bpm: 120 }))
    sent.push(...r.take().map((c) => ({ c, t: ms })))
  }
  // the dimmer and beam by their Goto fade, the movement by its temp fader (its Goto and the temp 0 before it have no fade)
  const effects = (from, to) => sent.filter((s) => s.t >= from && s.t < to && /^(Goto Sequence 90[56] |FaderTemp Sequence 904 .* Fade )/.test(s.c)).map((s) => s.c)
  const breakdown = effects(8 * BAR, 8 * BAR + 500)
  assert.ok(breakdown.length && breakdown.every((c) => c.endsWith(' Fade 2')), `into the breakdown over a bar: ${breakdown}`)
  const build = effects(16 * BAR, 16 * BAR + 500)
  assert.ok(build.length && build.every((c) => c.endsWith(' Fade 0.8')), `a short crossfade: ${build}`)
  const drop = effects(24 * BAR, 24 * BAR + 500)
  assert.ok(drop.length && drop.every((c) => c.endsWith(' Fade 0')), `onto the drop: a snap: ${drop}`)
  assert.ok(sent.some((s) => /^Goto Sequence 901 Cue \d+ Fade 4$/.test(s.c)), 'colour over 2 bars')
})

test('layered: an EDM drop strobes for exactly 4 bars, then keeps moving without strobe', () => {
  const { sent, frames, at } = playLayered('edm')
  const on = sent.filter((s) => s.action === 'on:strobe')
  const off = sent.filter((s) => s.action === 'off:strobe')
  assert.equal(on.length, 1, `strobe on at ${on.map(at)}`)
  const dropAt = frames.find((f) => f.section === 'drop').t
  assert.ok(Math.abs(at(on[0]) - dropAt) < 0.1, `strobe on at ${at(on[0])}, drop at ${dropAt}`)
  const bars = (at(off.at(-1)) - at(on[0])) / (4 * 60 / 128)
  assert.ok(bars >= 4 && bars < 4 + 0.1 / 1.875 + 0.06, `strobe lasted ${bars.toFixed(3)} bars`)
  const after = frames.filter((f) => f.section === 'drop' && f.t > at(off.at(-1)))
  assert.ok(after.length > 10, 'the drop goes on after the strobe')
  assert.ok(after.every((f) => f.active.movement && !f.active.strobe))
})

test('layered: a pop or hip-hop drop does not strobe; the genre row decides', () => {
  for (const genre of ['pop', 'hiphop']) {
    const { sent, frames } = playLayered(genre)
    assert.ok(frames.some((f) => f.section === 'drop'), `${genre} has a drop`)
    assert.ok(!sent.some((s) => s.action === 'on:strobe'), `${genre} strobed`)
  }
  // before its first drop pop's verse stands still, edm's moves slowly
  const firstVerse = (frames) => {
    const drop = frames.find((f) => f.section === 'drop').t
    return frames.filter((f) => f.section === 'verse' && f.t > 10 && f.t < drop)
  }
  const pop = firstVerse(playLayered('pop').frames)
  const edm = firstVerse(playLayered('edm').frames)
  assert.ok(pop.length && edm.length)
  assert.ok(pop.every((f) => !f.active.movement) && edm.every((f) => f.active.movement))
})

test('layered: the MAtricks variant changes on section changes, never repeats, palette and form stay', () => {
  const { sent, frames } = playLayered('edm')
  const changes = []
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].section !== frames[i - 1].section) changes.push({ from: frames[i - 1].matricks, to: frames[i].matricks, t: frames[i].t })
  }
  const real = changes.filter((c) => c.t > 20)
  assert.ok(real.length >= 3, `${real.length} section changes`)
  for (const c of real) assert.notEqual(c.to, c.from, `variant held at ${c.t}`)
  for (const layer of ['movement:', 'dimmer:']) {
    const variants = ids(sent, layer).map((s) => s.action.split(':')[2])
    assert.ok(new Set(variants).size >= 3, `${layer} re-spread`)
    for (let i = 1; i < variants.length; i++) assert.notEqual(variants[i], variants[i - 1], `${layer} no immediate repeat`)
  }
  assert.equal(new Set(frames.map((f) => f.identity.colour)).size, 1)
})

test('layered: a trusted phrase start switches the variant; an untrusted one does not', () => {
  for (const [confidence, expectChanges] of [[0.9, true], [0.3, false]]) {
    const { engine, sent, advance } = layeredRig(3, { createSections: scriptedSections([{ until: Infinity, section: 'verse' }]) })
    engine.start()
    engine.lockGenre('techno')
    sent.length = 0
    for (const f of beatClockFrames({ seconds: 120, downbeatConfidence: confidence })) {
      advance(100)
      engine.onFrame(f)
    }
    const switches = ids(sent, 'movement:').length
    assert.equal(switches > 1, expectChanges, `confidence ${confidence}: ${switches} switches`)
    assert.deepEqual(ids(sent, 'colour:'), [])
  }
})

test('layered: a tempo jump that holds is a new song with a new palette and form', () => {
  const { engine, sent, advance } = layeredRig()
  engine.start()
  engine.lockGenre('edm')
  advance(25000) // past the settle time of the song the engine started with
  for (let i = 0; i < 100; i++) { advance(100); engine.onFrame(frame({ bpm: 128 })) }
  const before = engine.getState().identity
  sent.length = 0
  for (let i = 0; i < 100; i++) { advance(100); engine.onFrame(frame({ bpm: 140 })) }
  const after = engine.getState().identity
  assert.notEqual(after.colour, before.colour)
  assert.notEqual(after.movement, before.movement)
  assert.equal(ids(sent, 'colour:').length, 1, 'the new palette goes out once')
  // silence alone sends nothing; the next sound is a new song
  advance(25000)
  sent.length = 0
  for (let i = 0; i < 50; i++) { advance(100); engine.onFrame(frame({ isSilent: true })) }
  assert.deepEqual(sent, [])
  advance(100)
  engine.onFrame(frame({ bpm: 140 }))
  assert.notEqual(engine.getState().identity.colour, after.colour)
})

test('layered: manual controls — next look, drop, blackout and restore', () => {
  const { engine, take, advance } = layeredRig()
  engine.start()
  engine.lockGenre('edm')
  take()
  const first = engine.getState().identity
  engine.nextLook()
  assert.notEqual(engine.getState().identity.colour, first.colour)
  assert.ok(take().some((c) => c.startsWith('Goto Sequence 901')))
  engine.setManualBpm(120)
  take()
  engine.triggerDrop()
  const drop = take()
  assert.equal(drop[0], 'On Sequence 908')
  assert.ok(drop.includes('On Sequence 907'), 'edm drop strobes')
  advance(500)
  assert.ok(take().includes('Off Sequence 908'))
  engine.setBlackout(true)
  const off = take()
  for (let n = 901; n <= 908; n++) assert.ok(off.includes(`Off Sequence ${n}`), `Off ${n}`)
  engine.onFrame(frame())
  engine.nextLook()
  assert.ok(!take().some((c) => !c.startsWith('Off')))
  engine.setBlackout(false)
  const on = take()
  assert.ok(on.includes('On Sequence 902') && on.some((c) => c.startsWith('Goto Sequence 901')))
  engine.setDisabled('movement', true)
  assert.ok(!engine.getState().active.movement)
})

test('layered: a console that returns during blackout is told only to stay dark', () => {
  const { engine, take } = layeredRig()
  engine.start()
  engine.lockGenre('edm')
  engine.setBlackout(true)
  take()
  engine.resync()
  const again = take()
  for (let n = 901; n <= 908; n++) assert.ok(again.includes(`Off Sequence ${n}`), `resync: Off ${n}`)
  // and the effect masters at 0, so a master still fading up cannot start one again
  assert.deepEqual(again.filter((c) => !c.startsWith('Off') && !/^Fader(Master|Temp) Sequence \d+ At 0$/.test(c)), [])
})

test('layered: a rate change during a half-time flip keeps the full tempo', () => {
  const { engine, sent, advance } = layeredRig(3, { createSections: scriptedSections([{ until: 11500, section: 'verse' }, { until: 1e9, section: 'drop' }]) })
  engine.start()
  engine.lockGenre('edm')
  for (let i = 0; i < 99; i++) { advance(100); engine.onFrame(frame({ bpm: 128 })) }
  sent.splice(0)
  // The detector reads half time just as the drop changes the layer rates, which forces a tempo send.
  for (let i = 0; i < 30; i++) { advance(100); engine.onFrame(frame({ bpm: 64 })) }
  const beats = sent.filter((s) => s.action === 'bpm').map((s) => s.command)
  assert.ok(beats.length > 0, 'the rate change sent the tempo')
  assert.ok(beats.every((c) => !/BPM (32|64)$/.test(c)), beats.join(', '))
})

test('layered: the action list covers every command a busy run sent', () => {
  const { engine, sent, advance } = layeredRig()
  engine.start()
  for (const g of ['techno', 'edm', 'hiphop', 'pop', 'eighties', 'latin', 'rock', 'corporate']) {
    engine.lockGenre(g)
    playSong(engine, advance, plantedSong().filter((f) => f.t < 60))
    engine.triggerDrop()
    engine.nextLook()
    advance(1000)
  }
  engine.setBlackout(true)
  const known = new Set(listActions(layeredPlan).map((a) => a.id))
  for (const s of sent) assert.ok(known.has(s.action), `unlisted action ${s.action}`)
})

test('layered: a build ramps the speed masters in whole doublings up to the drop, and fits under 225 BPM', () => {
  const BAR = 4 * 60000 / 128
  for (const bpm of [128, 96]) {
    const r = layeredRig(3, { createSections: scriptedSections([
      { until: 8 * BAR, section: 'verse' }, { until: 24 * BAR, section: 'build' }, { until: Infinity, section: 'drop' },
    ]) })
    r.engine.start()
    r.engine.lockGenre('edm')
    r.sent.length = 0
    const masters = { 'Master 3.1': [], 'Master 3.2': [] }
    for (let ms = 0; ms < 26 * BAR; ms += 100) {
      r.advance(100)
      r.engine.onFrame(frame({ bpm }))
      if (ms >= 8 * BAR && ms < 24 * BAR) {
        for (const s of r.sent.splice(0)) {
          const m = s.command.match(/^(Master 3\.[12]) At BPM ([\d.]+)$/)
          if (m) masters[m[1]].push(Number(m[2]))
        }
      } else r.sent.length = 0
    }
    const move = masters['Master 3.2'], beat = masters['Master 3.1']
    const base = bpm / 4 // layered movement runs at a quarter of the beat in every genre
    // the verse before the first drop ran at half the base: the build starts at the base and doubles for its last bar
    assert.deepEqual([...new Set(move)], [base, base * 2], `movement at ${bpm}: ${move}`)
    assert.ok(r.sent.length === 0 && move.at(-1) === base * 2)
    for (let i = 1; i < move.length; i++) assert.ok(move[i] >= move[i - 1])
    for (let i = 1; i < beat.length; i++) assert.ok(beat[i] >= beat[i - 1], `beat at ${bpm}: ${beat}`)
    for (const b of beat) assert.ok(b <= 225 && [0.5, 1, 2].some((k) => b === Math.round(bpm * k)), `beat ${b} is a doubling of ${bpm}`)
    assert.equal(Math.max(...beat), bpm >= 113 ? bpm : bpm * 2, `peak at ${bpm}`)
  }
})

test('layered: one track does not change identity twice when the genre detector catches up', () => {
  const { engine, advance } = layeredRig()
  engine.start()
  engine.onGenre('edm')
  advance(25000)
  for (let i = 0; i < 100; i++) { advance(100); engine.onFrame(frame({ bpm: 128 })) }
  for (let i = 0; i < 60; i++) { advance(100); engine.onFrame(frame({ bpm: 100 })) } // the next track
  const jumped = engine.getState().identity
  advance(3000)
  engine.onGenre('hiphop') // the genre detector catches up seconds later: one correction, to this song's genre
  const song = engine.getState().identity
  assert.equal(song.genre, 'hiphop')
  assert.notEqual(song.colour, jumped.colour)
  for (const g of ['edm', 'hiphop', 'latin']) { advance(2000); engine.onGenre(g) } // then the detector flaps
  assert.deepEqual(engine.getState().identity, song, 'same song, same identity')
  advance(30000)
  engine.onGenre('pop')
  assert.notDeepEqual(engine.getState().identity, song, 'a later genre change is a new song')
})

test('layered: with the drop switch off, a detected drop plays as a verse', () => {
  const { engine, sent, advance } = layeredRig(3, { createSections: scriptedSections([{ until: 5000, section: 'verse' }, { until: Infinity, section: 'drop' }]) })
  engine.start()
  engine.lockGenre('edm')
  engine.setDropDetection(false)
  for (let i = 0; i < 100; i++) { advance(100); engine.onFrame(frame()) }
  assert.ok(!sent.some((s) => s.action === 'on:strobe' || s.action === 'on:hit'))
})

test('sections: a genre change mid-song keeps the section detector; stop and silence start it afresh', () => {
  let made = 0
  const script = scriptedSections([{ until: 2000, section: 'verse' }, { until: Infinity, section: 'breakdown' }])
  const { engine, advance } = layeredRig(3, { createSections: (...args) => { made++; assert.equal(args.length, 0, 'no genre'); return script() } })
  engine.start()
  engine.onGenre('edm')
  for (let i = 0; i < 30; i++) { advance(100); engine.onFrame(frame()) }
  assert.equal(engine.getState().section, 'breakdown')
  engine.onGenre('techno')
  advance(100)
  engine.onFrame(frame())
  assert.equal(engine.getState().section, 'breakdown', 'the genre change did not restart the sections')
  assert.equal(made, 1)
  engine.onFrame(frame({ isSilent: true }))
  advance(100)
  engine.onFrame(frame())
  assert.equal(made, 1, 'a short silence keeps the sections')
  for (let i = 0; i < 31; i++) { advance(100); engine.onFrame(frame({ isSilent: true })) }
  advance(100)
  engine.onFrame(frame())
  assert.equal(made, 2, 'after a silence past QUIET_TO_BREAKDOWN_MS')
  engine.stop()
  engine.start()
  engine.onFrame(frame())
  assert.equal(made, 3, 'after stop')
})

/** At 120 BPM (a bar is 2 s): verse, an unconfirmed drop of `strength`, verse, a confirmed drop, verse. */
function unsureThenSureDrop(strength) {
  const r = layeredRig(3, { createSections: scriptedSections([
    { until: 4000, section: 'verse' }, { until: 12000, section: 'drop', confirmed: false, strength },
    { until: 16000, section: 'verse' }, { until: 30000, section: 'drop' }, { until: Infinity, section: 'verse' },
  ]) })
  r.engine.start()
  r.engine.lockGenre('edm')
  r.engine.setManualBpm(120)
  r.sent.length = 0
  const seen = []
  for (let ms = 0; ms < 34000; ms += 100) {
    r.advance(100)
    r.engine.onFrame(frame({ bpm: 120 }))
    seen.push({ ms, state: r.engine.getState() })
  }
  const at = (s) => s.t - (r.now() - 34000) - 100 // the loop's ms of the frame that sent it
  return { ...r, seen, at }
}

test('drops: a confirmed drop strobes for the genre\'s strobe bars and fires the hit; it counts for the verses', () => {
  const { sent, seen, at } = unsureThenSureDrop(0)
  const on = sent.filter((s) => s.action === 'on:strobe').map(at)
  const off = sent.filter((s) => s.action === 'off:strobe').map(at)
  assert.deepEqual(on, [16000], `strobe on at ${on}`)
  assert.equal(off.at(-1) - on[0], sectionRow('edm', 'drop').strobeBars * 2000, `strobe off at ${off}`)
  const hits = sent.filter((s) => s.action === 'on:hit').map(at)
  assert.deepEqual(hits, [16000], `hits at ${hits}`)
  assert.ok(seen.filter((f) => f.ms >= 16000 && f.ms < 30000).every((f) => f.state.dropConfirmed), 'the state says the drop is confirmed')
  assert.equal(seen.find((f) => f.ms === 32000).state.dropConfirmed, false, 'and not after it')
  const verseAfter = seen.find((f) => f.ms === 32000).state.layers
  assert.equal(verseAfter.movement.rate, sectionRow('edm', 'verse', 1).movement.rate, 'the verse steps up after the confirmed drop')
})

test('drops: an unconfirmed drop with low strength plays the strong verse, with no strobe and no hit', () => {
  const { sent, seen, at } = unsureThenSureDrop(0.5)
  const during = seen.filter((f) => f.ms >= 4100 && f.ms < 12000)
  const strong = sectionRow('edm', 'verse') // the last verse row: the one after the first drop
  for (const f of during) {
    assert.equal(f.state.section, 'drop')
    assert.equal(f.state.dropConfirmed, false)
    assert.equal(f.state.layers.strobe, false)
    assert.equal(f.state.layers.movement.rate, strong.movement.rate)
    assert.equal(f.state.layers.dimmer.intensity, strong.dimmer.intensity)
    assert.equal(f.state.inDrop, false)
  }
  assert.ok(!sent.some((s) => (s.action === 'on:strobe' || s.action === 'on:hit') && at(s) < 16000), sent.filter((s) => at(s) < 16000).map((s) => s.action).join(' '))
  const verseBetween = seen.find((f) => f.ms === 14000).state.layers
  assert.equal(verseBetween.movement.rate, sectionRow('edm', 'verse', 0).movement.rate, 'an unconfirmed drop does not step the verses up')
})

test('drops: an unconfirmed drop with strength 1 fires the hit but no strobe', () => {
  const { sent, at } = unsureThenSureDrop(1)
  const early = sent.filter((s) => at(s) < 16000)
  assert.deepEqual(early.filter((s) => s.action === 'on:hit').map(at), [4000])
  assert.ok(!early.some((s) => s.action === 'on:strobe' || s.action === 'drop'))
})

test('drops: the manual Drop button is a full, confirmed drop', () => {
  const { engine, take } = layeredRig(3, { createSections: scriptedSections([{ until: Infinity, section: 'verse' }]) })
  engine.start()
  engine.lockGenre('edm')
  engine.setManualBpm(120)
  engine.onFrame(frame({ bpm: 120 }))
  take()
  engine.triggerDrop()
  const cmds = take()
  assert.equal(cmds[0], 'On Sequence 908', 'hit')
  assert.ok(cmds.includes('On Sequence 907'), 'strobe')
  assert.equal(engine.getState().dropConfirmed, true)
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
  // Half time that holds is a real change: sent once it has lasted 8 s, not before. (2 s of the
  // full tempo first, so the minute's last stretch of half time is out of the median window.)
  for (let i = 1; i <= 20; i += 1) { advance(100); engine.onFrame(frame({ bpm: 128 })) }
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

/** A pop song through the layered engine at 120 BPM: what went out, by bar. */
function popSong(script, { until, at = {} } = {}) {
  const BAR = 4 * 60000 / 120
  const r = layeredRig(3, { createSections: scriptedSections(script.map(([bars, section]) => ({ until: bars * BAR, section }))) })
  r.engine.start()
  r.engine.lockGenre('pop')
  r.engine.setManualBpm(120)
  r.take()
  const sent = []
  for (let ms = 0; ms < until * BAR; ms += 100) {
    r.advance(100)
    r.engine.onFrame(frame({ bpm: 120 }))
    at[ms]?.(r.engine)
    sent.push(...r.take().map((c) => ({ c, bar: ms / BAR })))
  }
  const window = (bar) => sent.filter((s) => s.bar >= bar && s.bar < bar + 0.25).map((s) => s.c)
  return { r, sent, window, BAR }
}
const SONG = [[8, 'verse'], [12, 'build'], [20, 'drop'], [28, 'verse'], [36, 'breakdown'], [Infinity, 'verse']]

test('layered fades: into a breakdown the movement fades out on its temp fader and the dimmer by its master', () => {
  const { window } = popSong(SONG, { until: 30 })
  const cmds = window(28)
  assert.ok(cmds.includes('FaderTemp Sequence 904 At 0 Fade 2'), cmds.join(' · '))
  assert.ok(cmds.includes('FaderMaster Sequence 905 At 0 Fade 2'), cmds.join(' · '))
  assert.ok(!cmds.some((c) => /^Off Sequence 90[45]$/.test(c)), 'no hard Off')
})

test('layered fades: out of a breakdown each layer gets its Goto first, then its master rises', () => {
  const { window } = popSong(SONG, { until: 38 })
  const cmds = window(36)
  const goto = cmds.findIndex((c) => c.startsWith('Goto Sequence 905 '))
  assert.ok(goto >= 0 && cmds.indexOf('FaderMaster Sequence 905 At 50 Fade 0.8') > goto, cmds.join(' · '))
  // movement: its cue, Off, then the temp fader up to the verse's size (raising the temp plays the cue it was on)
  const move = cmds.findIndex((c) => /^Goto Sequence 904 Cue \d+$/.test(c))
  assert.deepEqual(cmds.slice(move + 1).filter((c) => / Sequence 904\b/.test(c)).slice(-2), ['Off Sequence 904', 'FaderTemp Sequence 904 At 60 Fade 0.8'])
})

test('layered fades: onto a confirmed drop the layers snap', () => {
  const { window } = popSong(SONG, { until: 14 })
  const cmds = window(12).filter((c) => /^(Goto Sequence 905 |FaderMaster Sequence 90[45] |FaderTemp Sequence 904 .* Fade )/.test(c))
  assert.ok(cmds.length, 'something changed on the drop')
  assert.ok(cmds.every((c) => c.endsWith(' Fade 0')), cmds.join(' · '))
})

test('layered fades: blackout during a fade is immediate, and restore brings the levels back', () => {
  const BAR = 2000
  const { r, sent } = popSong(SONG, { until: 29, at: { [28 * BAR + 500]: (e) => e.setBlackout(true) } })
  const dark = sent.filter((s) => s.bar >= 28.25 && s.bar < 28.3).map((s) => s.c)
  assert.ok(dark.includes('Off Sequence 904') && dark.includes('Off Sequence 905'), dark.join(' · '))
  assert.ok(dark.includes('FaderTemp Sequence 904 At 0') && dark.includes('FaderMaster Sequence 905 At 0'), 'a rising temp or master stops too')
  assert.ok(!dark.some((c) => / Fade /.test(c)), `nothing fades in a blackout: ${dark.join(' · ')}`)
  r.engine.setBlackout(false)
  assert.ok(!r.take().some((c) => /^(FaderMaster Sequence 905|FaderTemp Sequence 904) At [1-9]/.test(c)), 'a breakdown stays without effects after restore')
})

test('layered fades: resync sends the master levels after the cues', () => {
  const { r } = popSong(SONG, { until: 26 })
  r.engine.resync()
  const cmds = r.take()
  const goto = cmds.findIndex((c) => c.startsWith('Goto Sequence 905 '))
  assert.ok(goto >= 0 && cmds.findIndex((c) => c.startsWith('FaderMaster Sequence 905 At 50')) > goto, cmds.join(' · '))
  // the movement's whole restart again: cue, Off, size
  const move = cmds.findIndex((c) => c.startsWith('Goto Sequence 904 '))
  const off = cmds.indexOf('Off Sequence 904', move)
  assert.ok(move >= 0 && off > move && cmds.findIndex((c, i) => i > off && /^FaderTemp Sequence 904 At 60 /.test(c)) > off, cmds.join(' · '))
})

test('movement size: the temp level per section and genre comes from the section table', async () => {
  const { SECTION_TABLE, sectionState, MOVEMENT_POOL } = await import('../src/engine/looks.js')
  const id = { colour: 'x', position: null, movement: MOVEMENT_POOL[0].id, dimmer: 'pulse', beam: 'gobo' }
  for (const genre of Object.keys(SECTION_TABLE)) {
    const t = SECTION_TABLE[genre]
    const size = (...a) => sectionState(id, genre, ...a).movement?.size ?? 0
    if (t.verse[0].movement) assert.equal(size('verse', 0, 0, 0), t.verse[0].movement.size, `${genre} first verse`)
    if (t.verse[1].movement) assert.equal(size('verse', 0, 0, 1), t.verse[1].movement.size, `${genre} later verse`)
    if (t.drop.movement) {
      assert.equal(size('drop'), t.drop.movement.size, `${genre} drop`)
      assert.equal(size('verse', 0, 0, Infinity, { unsure: true }), t.verse[1].movement ? t.drop.movement.unsureSize : 0, `${genre} unsure drop`)
    }
    assert.equal(size('breakdown'), 0, `${genre}: a breakdown takes the movement out`)
    if (t.build.movement) {
      assert.equal(size('build', 0), t.build.movement.size[0])
      assert.equal(size('build', 1), t.build.movement.size[1])
      for (const p of [0.13, 0.37, 0.61, 0.88]) assert.equal(size('build', p) % 10, 0, 'steps of 10')
    }
  }
  assert.deepEqual([SECTION_TABLE.edm.verse[0].movement.size, SECTION_TABLE.edm.verse[1].movement.size, SECTION_TABLE.edm.build.movement.size, SECTION_TABLE.edm.drop.movement.size, SECTION_TABLE.edm.drop.movement.unsureSize], [40, 60, [60, 100], 100, 70])
})

test('movement size: verse to drop raises it with a snap, drop to breakdown fades it to 0, sent only on a change', () => {
  const { sent, window } = popSong(SONG, { until: 30 })
  const temps = sent.filter((s) => s.c.startsWith('FaderTemp Sequence 904 '))
  assert.ok(window(12).includes('FaderTemp Sequence 904 At 100 Fade 0'), window(12).join(' · '))
  assert.ok(window(28).includes('FaderTemp Sequence 904 At 0 Fade 2'), window(28).join(' · '))
  temps.forEach((s, i) => assert.ok(i === 0 || s.c !== temps[i - 1].c || sent.some((x) => x.bar > temps[i - 1].bar && x.bar <= s.bar && x.c === 'Off Sequence 904'), `repeated ${s.c}`))
  assert.ok(temps.every((s) => Number(s.c.split(' ')[4]) % 10 === 0), temps.map((s) => s.c).join(' · '))
})

// The owner's rule: quiet for more than a few seconds goes to breakdown (QUIET_TO_BREAKDOWN_MS, 3 s).
function quietRig(script = [{ until: Infinity, section: 'verse' }]) {
  let made = 0
  const r = layeredRig(3, { createSections: () => { made++; return scriptedSections(script)() } })
  r.engine.start()
  r.engine.lockGenre('edm')
  r.engine.setManualBpm(120)
  for (let i = 0; i < 50; i++) { r.advance(100); r.engine.onFrame(frame({ bpm: 120, rms: 0.2 })) }
  r.sent.length = 0
  const run = (ms, extra) => { for (let i = 0; i < ms / 100; i++) { r.advance(100); r.engine.onFrame(frame({ bpm: 120, rms: 0.2, ...extra })) } }
  return { ...r, run, made: () => made }
}

test('quiet: 2 s of silence mid-verse keeps the verse and the detector', () => {
  const { engine, sent, run, made } = quietRig()
  assert.equal(engine.getState().section, 'verse')
  run(2000, { isSilent: true })
  run(2000)
  assert.equal(engine.getState().section, 'verse')
  assert.ok(!sent.some((s) => s.action === 'off:movement' || /At 0 Fade/.test(s.command)), sent.map((s) => s.command).join(' · '))
  assert.equal(made(), 1)
})

test('quiet: 4 s of silence goes to breakdown with its fade, and emits no movement and no strobe', () => {
  const { engine, sent, run, now } = quietRig()
  const from = now()
  run(4000, { isSilent: true })
  assert.equal(engine.getState().section, 'breakdown')
  // the movement's temp fader fades to 0 over the breakdown fade (4 beats at 120 BPM), which stops it
  const at = sent.find((s) => s.action === 'size:movement' && /^FaderTemp Sequence \d+ At 0 Fade 2$/.test(s.command))?.t
  assert.ok(at - from >= 3000 && at - from <= 3200, `breakdown after ${at - from} ms: ${sent.map((s) => s.command).join(' · ')}`)
  assert.ok(!sent.some((s) => s.action.startsWith('movement:') || s.action === 'on:strobe'), sent.map((s) => s.command).join(' · '))
  assert.equal(engine.getState().active.movement, false)
  assert.ok(!engine.getState().active.strobe)
})

test('quiet: a level far below the running level for 4 s is a breakdown too; 2 s is not', () => {
  const { engine, run } = quietRig()
  run(2000, { rms: 0.005 })
  run(1000)
  assert.equal(engine.getState().section, 'verse')
  run(4000, { rms: 0.005 })
  assert.equal(engine.getState().section, 'breakdown')
  run(500) // the level is back: the detector (verse here) decides again
  assert.equal(engine.getState().section, 'verse')
})

test('quiet: signal returning leaves breakdown through the detector, which starts from breakdown', () => {
  // the fresh detector after the silence plays 4 s of breakdown, then verse
  const { engine, run, made } = quietRig([{ until: 4000, section: 'breakdown' }, { until: Infinity, section: 'verse' }])
  run(4000) // the first detector reaches its verse
  assert.equal(engine.getState().section, 'verse')
  run(4000, { isSilent: true })
  assert.equal(engine.getState().section, 'breakdown')
  run(2000)
  assert.equal(made(), 2)
  assert.equal(engine.getState().section, 'breakdown', 'not a cold verse')
  run(3000)
  assert.equal(engine.getState().section, 'verse', 'the detector moved on')
})

// Unsure tempo readings (tempoConfidence under 0.15) are held back, except a big jump that holds 6 s with onsets.
function unsureRig() {
  const r = rig()
  r.engine.start()
  r.engine.lockGenre('rock')
  for (let i = 0; i < 30; i++) { r.advance(100); r.engine.onFrame(frame({ bpm: 128 })) }
  r.advance(6000)
  r.engine.onFrame(frame({ bpm: 128 }))
  r.sent.length = 0
  const play = (ms, bpmAt, extra = {}) => {
    let firstAt = null
    for (let i = 1; i <= ms / 100; i++) {
      r.advance(100)
      r.engine.onFrame(frame({ bpm: bpmAt(i * 100), tempoConfidence: 0.1, isOnset: i % 5 === 0, ...extra })) // 2 onsets a second
      if (firstAt == null && r.sent.some((s) => s.action === 'bpm' && !s.command.endsWith('BPM 128'))) firstAt = i * 100 // the 15 s resync re-sends 128
    }
    return firstAt
  }
  return { ...r, play, beats: () => r.sent.filter((s) => s.action === 'bpm').map((s) => s.command) }
}

test('tempo: an unsure new tempo that holds 6 s is sent; before that, nothing', () => {
  const { play, beats } = unsureRig()
  const firstAt = play(8000, (ms) => 140 + (ms % 300 === 0 ? 1 : 0))
  assert.ok(firstAt >= 6000 && firstAt <= 6500, `sent after ${firstAt} ms`)
  assert.match(beats()[0], /BPM 14[01]$/)
})

test('tempo: an unsure tempo that flickers, or has too few onsets (noise), is not sent', () => {
  const flicker = unsureRig()
  assert.equal(flicker.play(20000, (ms) => (Math.floor(ms / 1500) % 2 ? 140 : 150)), null, flicker.beats().join(', '))
  const sparse = unsureRig() // pink noise: at most 5 onsets in any 6 s
  let n = 0
  assert.equal(sparse.play(20000, () => 140, { get isOnset() { return n++ % 13 === 0 } }), null, sparse.beats().join(', '))
})

test('tempo: an unsure half or double of the tempo sent is the same tempo, not a jump', () => {
  const half = unsureRig()
  assert.equal(half.play(20000, () => 64), null, half.beats().join(', '))
  const double = unsureRig()
  assert.equal(double.play(20000, () => 257), null, double.beats().join(', '))
})

test('quiet: going to breakdown in silence sends no tempo; the breakdown rate goes out when sound returns', () => {
  const { engine, sent, run } = quietRig([{ until: 4000, section: 'breakdown' }, { until: Infinity, section: 'verse' }])
  assert.equal(engine.getState().section, 'verse')
  run(4000, { isSilent: true })
  const tempo = (s) => s.action === 'bpm' || s.action === 'bpm:move' || /BPM/.test(s.command)
  assert.deepEqual(sent.filter(tempo).map((s) => s.command), [], 'no tempo command while silent')
  sent.length = 0
  run(300)
  assert.ok(sent.some(tempo), 'the speed masters follow the breakdown rate once there is sound')
})

test('quiet: a drop with the strobe running, then silence: strobe off and the dashboard state says breakdown', () => {
  const { engine, sent, run } = quietRig([{ until: 5000, section: 'verse' }, { until: Infinity, section: 'drop' }])
  run(1000)
  assert.ok(sent.some((s) => s.action === 'on:strobe'), 'the confirmed drop strobes')
  assert.equal(engine.getState().active.strobe, true)
  sent.length = 0
  run(QUIET_TO_BREAKDOWN_MS + 2000, { isSilent: true }) // + one breakdown fade (4 beats at 120 BPM)
  const s = engine.getState()
  assert.ok(sent.some((x) => x.action === 'off:strobe'), sent.map((x) => x.command).join(' · '))
  assert.ok(!s.active.strobe)
  assert.equal(s.section, 'breakdown')
  assert.equal(s.inDrop, false)
  assert.equal(s.dropConfirmed, false)
  assert.equal(s.layers?.strobe ?? false, false)
})

test('stop during a strobe switches it off once; stop with no strobe sends nothing', () => {
  const { engine, sent, run, advance } = quietRig([{ until: 5000, section: 'verse' }, { until: Infinity, section: 'drop' }])
  run(1000)
  assert.equal(engine.getState().active.strobe, true)
  sent.length = 0
  engine.stop()
  advance(60_000)
  assert.equal(sent.filter((s) => s.action === 'off:strobe').length, 1, sent.map((s) => s.command).join(' · '))
  assert.equal(engine.getState().active.strobe, false)
  sent.length = 0
  engine.stop()
  advance(60_000)
  assert.deepEqual(sent, [])
})

test('stop from a verse sends nothing; a resync after the strobe bars re-sends the strobe Off', () => {
  const verse = quietRig()
  verse.engine.stop()
  verse.advance(60_000)
  assert.deepEqual(verse.sent, [])
  const { engine, sent, run } = quietRig([{ until: 5000, section: 'verse' }, { until: Infinity, section: 'drop' }])
  run(1000)
  run(20_000) // the strobe bars run out (its Off may have been dropped by a shut gate or a lost console)
  assert.equal(engine.getState().active.strobe, false)
  sent.length = 0
  engine.resync() // the dashboard does this when the gate reopens or the console answers again
  assert.ok(sent.some((s) => s.action === 'off:strobe'), sent.map((s) => s.command).join(' · '))
})

test('a new plan while a strobe runs switches it off through the old plan', () => {
  const { engine, sent, run } = quietRig([{ until: 5000, section: 'verse' }, { until: Infinity, section: 'drop' }])
  run(1000)
  assert.equal(engine.getState().active.strobe, true)
  const on = sent.find((s) => s.action === 'on:strobe').command
  sent.length = 0
  engine.configure({ plan: { sequences: {} } })
  assert.deepEqual(sent.filter((s) => s.action === 'off:strobe').map((s) => s.command), [on.replace(/^On/, 'Off')])
})

test('quiet: a manual drop pressed in a quiet breakdown releases its strobe while the silence lasts', () => {
  const { engine, sent, run } = quietRig()
  run(4000, { isSilent: true })
  engine.triggerDrop()
  assert.equal(engine.getState().active.strobe, true, 'the operator\'s drop strobes')
  sent.length = 0
  run(15000, { isSilent: true })
  const s = engine.getState()
  assert.ok(sent.some((x) => x.action === 'off:strobe'), sent.map((x) => x.command).join(' · '))
  assert.ok(!s.active.strobe)
  assert.equal(s.inDrop, false)
})

test('freeze: a drop then Freeze still ends the strobe at its deadline and releases the hit; nothing else moves', () => {
  for (const extra of [{}, { isSilent: true }]) {
    const { engine, sent, run } = quietRig()
    engine.triggerDrop()
    run(500)
    engine.setFrozen(true)
    assert.equal(engine.getState().active.strobe, true, 'strobe running when Freeze is pressed')
    sent.length = 0
    run(120000, extra)
    assert.deepEqual(sent.map((x) => x.action), ['off:strobe'], sent.map((x) => x.command).join(' · '))
    assert.ok(sent[0].t - 1_005_000 <= 8100, `strobe off at ${sent[0].t}`)
    assert.equal(engine.getState().active.hit, false)
  }
})

test('a new plan (compact library, another block) after a full one: every cue the engine asks for was built', () => {
  const groups = [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ]
  const full = buildShowPlan({ fixtureGroups: groups, show: { positionPreset: '2.1, 2.2, 2.3' } })
  const compact = buildShowPlan({ fixtureGroups: groups, show: { library: 'compact', seqStart: 951 } })
  const stored = new Set(parseScriptText(scriptToText(compact.script)).map((c) => c.match(/^Store Sequence (\d+) Cue (\d+)/)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`))
  let checked = 0
  for (let seed = 1; seed < 40; seed++) {
    const { engine, sent, advance } = layeredRig(seed, { plan: full })
    engine.start()
    engine.lockGenre('edm')
    engine.triggerDrop()
    if (COMPACT_MATRICKS.includes(engine.getState().matricks) && engine.getState().identity.position === 0) continue
    checked++
    engine.stop()
    engine.configure({ plan: compact })
    sent.length = 0
    engine.start()
    engine.triggerDrop()
    for (let i = 0; i < 100; i++) { advance(100); engine.onFrame(frame({ bpm: 120, rms: 0.2 })) }
    for (const { command } of sent) {
      const m = command.match(/^Goto Sequence (\d+) Cue (\d+)/)
      if (m) assert.ok(stored.has(`${m[1]}/${m[2]}`), `seed ${seed}: ${command} was not built`)
    }
  }
  assert.ok(checked > 5, `${checked} seeds kept a choice the compact plan lacks`)
})

test('frame step: a tempo genre found under a lock reaches the display and the engine once unlocked', () => {
  const { engine } = layeredRig()
  engine.start()
  const pipeline = createGenrePipeline()
  let live = 'unknown', locked = 'rock'
  const memo = {}
  const applyGenre = (genre) => { live = genre; engine.onGenre(genre) }
  engine.lockGenre('rock')
  const step = () => frameStep(frame({ bpm: 90 }), { frozen: false, locked, memo, pipeline, applyGenre, engine })
  for (let i = 0; i < 60; i++) step()
  assert.equal(pipeline.genre, 'hiphop', 'the fallback picked a genre under the lock')
  assert.equal(engine.getState().genre, 'rock')
  locked = null
  engine.unlockGenre()
  step()
  assert.equal(live, 'hiphop')
  assert.equal(engine.getState().genre, 'hiphop')
  // already published, then locked and unlocked again: the engine follows the pipeline once more
  locked = 'rock'
  engine.lockGenre('rock')
  step()
  assert.equal(engine.getState().genre, 'rock')
  locked = null
  engine.unlockGenre()
  step()
  assert.equal(engine.getState().genre, 'hiphop')
})

test('freeze through the dashboard\'s frame step: frames stop at the guard and the strobe still ends at its bars', () => {
  const { engine, sent, advance } = quietRig()
  const pipeline = createGenrePipeline()
  const step = (frozen) => frameStep(frame({ bpm: 120, rms: 0.2 }), { frozen, locked: 'edm', pipeline, applyGenre: () => {}, engine })
  engine.triggerDrop()
  for (let i = 0; i < 5; i++) { advance(100); step(false) }
  engine.setFrozen(true)
  assert.equal(engine.getState().active.strobe, true, 'strobe running when Freeze is pressed')
  sent.length = 0
  let reached = 0
  const onFrame = engine.onFrame
  engine.onFrame = (f) => { reached++; onFrame(f) }
  for (let i = 0; i < 1200; i++) { advance(100); step(true) }
  assert.equal(reached, 0, 'the frozen guard passes no frame to the engine')
  assert.deepEqual(sent.map((x) => x.action), ['off:strobe'], sent.map((x) => x.command).join(' · '))
  assert.ok(sent[0].t - 1_005_000 <= 8100, `strobe off at ${sent[0].t}`)
})

test('a drop and then no frames at all (the input vanished): the strobe still ends at its bars', () => {
  const { engine, sent, advance } = quietRig()
  engine.triggerDrop()
  assert.equal(engine.getState().active.strobe, true)
  sent.length = 0
  for (let i = 0; i < 1200; i++) advance(100)
  assert.ok(sent.some((x) => x.action === 'off:strobe'), sent.map((x) => x.command).join(' · '))
  assert.ok(!engine.getState().active.strobe)
  assert.ok(sent.find((x) => x.action === 'off:strobe').t - 1_005_000 <= 8100)
})

test('the strobe timer sends nothing after stop or blackout', () => {
  for (const end of ['stop', 'blackout']) {
    const { engine, sent, advance } = quietRig()
    engine.triggerDrop()
    if (end === 'stop') engine.stop()
    else engine.setBlackout(true)
    sent.length = 0
    for (let i = 0; i < 1200; i++) advance(100)
    assert.deepEqual(sent, [], `${end}: ${sent.map((x) => x.command).join(' · ')}`)
  }
})

test('freeze: with no strobe running, Freeze sends nothing', () => {
  const { engine, sent, run } = quietRig()
  engine.setFrozen(true)
  run(30000)
  assert.equal(sent.length, 0, sent.map((x) => x.command).join(' · '))
})

test('layered: an effect switched off and on again sends its master again (an Off drops a queued raise)', () => {
  const { engine, take } = layeredRig()
  engine.start()
  engine.lockGenre('edm')
  engine.triggerDrop()
  const dimmer = layeredPlan.sequences.dimmer
  assert.ok(take().some((c) => c.startsWith(`FaderMaster Sequence ${dimmer} At `)), 'the drop runs the dimmer effect')
  engine.setDisabled('dimmer', true)
  assert.ok(take().includes(`Off Sequence ${dimmer}`))
  engine.setDisabled('dimmer', false)
  const on = take()
  const goto = on.findIndex((c) => c.startsWith(`Goto Sequence ${dimmer} `))
  const level = on.findIndex((c) => c.startsWith(`FaderMaster Sequence ${dimmer} At `))
  assert.ok(goto >= 0 && level > goto, on.join(' | '))
})

test('a Test press fills every placeholder an action can hold, and refuses one it has no value for', () => {
  for (const p of [plan, layeredPlan]) {
    for (const action of listActions(p)) {
      for (const [, key] of `${action.label} ${action.command}`.matchAll(/\{(\w+)\}/g)) assert.ok(key in TEST_VALUES, `${action.id}: {${key}}`)
      assert.deepEqual(testCommand(action.command).missing, [], action.id)
    }
  }
  const colour = listActions(layeredPlan).find((a) => a.id.startsWith('colour:'))
  assert.match(testCommand(colour.command).command, /^Goto Sequence \d+ Cue 1 Fade 1$/)
  assert.deepEqual(testCommand('Go+ Sequence 12 {speed}'), { command: 'Go+ Sequence 12 {speed}', missing: ['speed'] })
})

test('layered: the console effect tiles switch the layers they stand for and show what the engine does', () => {
  const { engine, take } = layeredRig()
  engine.start()
  engine.lockGenre('edm')
  engine.triggerDrop()
  take()
  const disabled = {}
  const controls = { toggleEffect: (key) => { disabled[key] = !disabled[key]; engine.setDisabled(key, disabled[key]) } }
  const tile = (id) => tileStates(layoutView(engine.getState(), { disabled }))[TILES.findIndex((t) => t.id === id)]
  assert.ok(engine.getState().active.dimmer && engine.getState().active.movement)
  assert.match(tile('layer:dimmer'), /^2\.Dimmer$/, 'a running dimmer effect shows on')
  assert.ok(applyPress('layer:dimmer', controls))
  assert.ok(take().includes(`Off Sequence ${layeredPlan.sequences.dimmer}`))
  assert.equal(engine.getState().active.dimmer, false)
  assert.match(tile('layer:dimmer'), /^4\.Dimmer OFF$/)
  applyPress('layer:movement', controls)
  assert.equal(engine.getState().active.movement, false)
  assert.match(tile('layer:movement'), / OFF$/)
  assert.ok(applyPress('layer:strobe', controls))
  assert.equal(engine.getState().active.strobe, false)
  assert.match(tile('layer:strobe'), / OFF$/)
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
  assert.equal(engine.triggerAccent(), false)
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

test('rebuilding an equivalent dashboard plan keeps white latched', () => {
  const { engine, take } = rig()
  engine.start()
  engine.setHit(true)
  take()
  engine.configure({ plan: { ...plan, sequences: { ...plan.sequences } } })
  assert.ok(!take().includes(`Off Sequence ${plan.sequences.hit}`))
  assert.equal(engine.getState().active.hit, true)
  engine.configure({ plan: { ...plan, sequences: { ...plan.sequences, hit: 50 } } })
  assert.ok(take().includes(`Off Sequence ${plan.sequences.hit}`))
})

test('releasing, disabling or handing over White in blackout prevents relighting it', () => {
  for (const release of [e => e.setHit(false), e => e.setDisabled('hit', true), e => e.setListening(true)]) {
    const { engine, take, advance } = rig()
    engine.start()
    engine.setHit(true)
    advance(200)
    engine.setBlackout(true)
    take()
    advance(500)
    release(engine)
    engine.setBlackout(false)
    assert.equal(engine.getState().white, false)
    assert.equal(engine.getState().restraintStats.exposureMs.white, 200)
    assert.ok(!take().includes('On Sequence ' + plan.sequences.hit))
  }
})

test('deck tempo drives the speed masters when audio has stopped, and nothing else', () => {
  const { engine, advance, take } = rig()
  engine.start()
  for (let i = 0; i < 30; i++) { engine.onFrame(frame({ bpm: 120 })); advance(93) }
  take()
  const section = engine.getState().section
  for (let i = 0; i < 100; i++) { engine.onLinkTempo({ bpm: 131, beatInBar: 1 + i % 4, linkBeatId: String(i) }); advance(100) }
  const sent = take()
  assert.ok(sent.includes('Master 3.1 At BPM 131'), sent.join())
  assert.ok(sent.every(c => /^Master 3/.test(c)))
  assert.ok(sent.length <= 4, 'no flood: ' + sent.length)
  assert.equal(engine.getState().section, section)
  engine.setManualBpm(100)
  take()
  engine.onLinkTempo({ bpm: 140 })
  assert.deepEqual(take().filter(c => c.includes('140')), [])
})

test('a drop after a drumless build fires once its drums appear within a bar, and never without them', () => {
  const run = drumsAt => {
    let section = 'verse', changed = false
    const r = rig({ fallbackGenre: 'techno', createSections: () => ({ update: () => ({ section, changed, confidence: 1, buildProgress: 1, dropConfirmed: section === 'drop', dropStrength: 1 }) }) })
    r.engine.start()
    const step = (n, drums) => { for (let i = 0; i < n; i++) { r.engine.onFrame(frame({ drums, rms: 0.1, tempoConfidence: 1 })); r.advance(93) } }
    step(200, true)
    section = 'build'; step(80, false)
    r.take()
    section = 'drop'; step(drumsAt, false); const early = r.take(); step(60, drumsAt < 60)
    return { early, late: r.take(), events: r.events.filter(e => e.type === 'drop').length }
  }
  const good = run(12)
  assert.ok(!good.early.includes('On Sequence 908'), 'not before the drums')
  assert.ok(good.late.includes('On Sequence 908'))
  assert.ok(good.late.some(c => c === 'On Sequence 907'), 'strobe too')
  assert.equal(good.events, 1, 'once')
  const never = run(60)
  assert.ok(![...never.early, ...never.late].includes('On Sequence 908'), 'tonal glide stays dark')
  const late = run(30)
  assert.equal(late.events, 0, 'more than a bar late is not this drop')
})

test('Downbeat restarts the running effects just before the next 1, and nothing else', () => {
  const { engine, take, advance } = rig()
  engine.start(); engine.onGenre('edm'); engine.setManualBpm(120)
  for (let i = 0; i < 40; i++) { advance(93); engine.onFrame(frame({ bpm: 120, lowBandEnergy: 0.5, rms: 0.3, tempoConfidence: 0.9 })) }
  engine.triggerDrop(); advance(9000)
  engine.onFrame(frame({ bpm: 120, lowBandEnergy: 0.5, rms: 0.3, tempoConfidence: 0.9 }))
  const running = Object.entries(engine.getState().active).filter(([k, on]) => on && ['dimmer', 'movement'].includes(k)).map(([k]) => k)
  assert.ok(running.length, 'something to restart')
  take()
  engine.downbeat()
  advance(1939); assert.deepEqual(take(), [])
  assert.equal(engine.getState().downbeatPending, true)
  advance(1)
  const sent = take()
  for (const key of running) assert.equal(sent.filter(c => c.startsWith(`Goto Sequence ${plan.sequences[key]} Cue`)).length, 1, key + ': ' + sent)
  assert.ok(sent.every(c => running.some(key => c.includes(`Sequence ${plan.sequences[key]}`))), String(sent))
  assert.ok(!sent.some(c => / Fade (?!0$)/.test(c)), String(sent))
  assert.equal(engine.getState().downbeatPending, false)

  engine.downbeat(); engine.setBlackout(true); take(); advance(3000)
  assert.deepEqual(take(), [], 'blackout cancels it')
  engine.setBlackout(false); engine.downbeat(); engine.setListening(true); take(); advance(3000)
  assert.deepEqual(take(), [], 'Take Over cancels it')
})

test('an armed drop fires once like a manual Drop, survives doubt, and runs out after 16 bars', () => {
  let next = { section: 'verse', changed: false, confidence: 0.1 }
  const seen = []
  const { engine, take, advance, events } = rig({ createSections: () => ({ update: f => { seen.push(f.expectDrop); return next } }) })
  const step = (patch) => { next = { confidence: 0.1, buildProgress: 0, ...patch }; advance(93); engine.onFrame(frame({ bpm: 120, drums: false })); return take() }
  const hit = `On Sequence ${plan.sequences.hit}`
  engine.start(); engine.setManualBpm(120); engine.setDropDetection(false); step({ section: 'verse' })
  assert.equal(engine.armDrop(), true)
  assert.equal(engine.getState().dropArmed, true)
  step({ section: 'breakdown' }); assert.equal(seen.at(-1), true)
  assert.ok(step({ section: 'drop' }).includes(hit), 'no drums, no confirmation, automatic drops off: still fires')
  assert.equal(engine.getState().dropArmed, false)
  step({ section: 'verse' })
  assert.ok(!step({ section: 'drop' }).includes(hit), 'once only')

  engine.armDrop(); advance(33000); step({ section: 'verse' })
  assert.equal(engine.getState().dropArmed, false)
  assert.ok(events.some(e => /within 16 bars/.test(e.reason)))
  engine.armDrop(); assert.equal(engine.armDrop(), false, 'a second press cancels')
  for (const stop of [() => engine.setBlackout(true), () => { engine.setBlackout(false); engine.armDrop(); engine.triggerDrop() }]) {
    engine.armDrop(); stop(); assert.equal(engine.getState().dropArmed, false)
  }
})

test('changes made during Freeze go out at once, and Resume brings the look up to date without audio', () => {
  const { engine, take } = rig()
  engine.start(); engine.onGenre('edm'); engine.triggerDrop(); take()
  engine.setFrozen(true)
  assert.deepEqual(take(), [])
  engine.setPerformance({ night: [{ name: 'Doors', level: 20, density: 60, effects: false }] })
  engine.setPhase(0)
  const night = take()
  assert.ok(night.some(c => /^Fader(Master|Temp) Sequence/.test(c)), String(night))
  engine.setPhase(null)
  assert.ok(take().length)
  engine.setFrozen(false)
  assert.deepEqual(take(), [], 'nothing changed, nothing sent')
})

test('a strobe limit holds at every tempo: the master is slow before the strobe starts and fast again after it', () => {
  for (const bpm of [70, 128, 180, 225]) for (const strobeHz of [0, 3, 4, 8]) {
    const { engine, sent, advance } = rig()
    engine.start(); engine.onGenre('edm'); engine.setPerformance({ strobeHz }); engine.setManualBpm(bpm)
    engine.triggerDrop(); engine.setManualBpm(bpm - 1)
    engine.setPerformance({ strobeHz: strobeHz ? strobeHz + 1 : 0 })
    advance(20000); engine.setManualBpm(bpm)
    let beat = 0, on = false, worst = 0, ran = false
    for (const { command } of sent) {
      if (command.startsWith('Master 3.1 ')) beat = Number(command.split(' ').at(-1))
      if (command === `On Sequence ${plan.sequences.strobe}`) on = ran = true
      if (command === `Off Sequence ${plan.sequences.strobe}`) on = false
      if (on) worst = Math.max(worst, beat * 4 / 60)
    }
    assert.ok(ran && !on, 'the strobe ran and ended')
    if (strobeHz) assert.ok(worst <= strobeHz + 1, `${bpm} BPM, limit ${strobeHz}: ${worst}`)
    else assert.ok(worst > 4)
    assert.equal(beat, bpm, 'tempo restored')
  }
})

test('a drop that passes without flash or strobe says why, and one that fires clears it', () => {
  const run = (setup, drop = {}) => {
    let next = { section: 'verse', changed: false }
    const r = rig({ createSections: () => ({ update: () => next }) })
    const step = (patch, extra = {}) => { next = { confidence: 1, buildProgress: 0, ...patch }; r.advance(93); r.engine.onFrame(frame({ bpm: 120, drums: true, ...extra })) }
    r.engine.start(); r.engine.onGenre('edm'); r.engine.setManualBpm(120); step({ section: 'breakdown' })
    setup(r.engine)
    step({ section: 'drop', dropConfirmed: true, dropStrength: 1, ...drop }, drop.frame)
    if (drop.frame) for (let i = 0; i < 40; i++) step({ section: 'drop', dropConfirmed: true, dropStrength: 1 }, drop.frame)
    return { reason: r.engine.getState().skippedDrop?.reason, step, engine: r.engine }
  }
  assert.equal(run(() => {}).reason, undefined)
  assert.match(run(e => e.setDropDetection(false)).reason, /switched off/)
  assert.match(run(e => e.onGenre('corporate')).reason, /genre/)
  assert.match(run(e => e.setHold(true)).reason, /held/)
  assert.match(run(e => e.setPerformance({ type: 'band' })).reason, /Band/)
  assert.match(run(e => e.setPerformance({ noFlash: true, noStrobe: true })).reason, /flash and strobe are off/)
  assert.match(run(() => {}, { dropConfirmed: false, dropStrength: 0.2 }).reason, /no build/)
  assert.match(run(() => {}, { frame: { drums: false } }).reason, /No drums/)
  const again = run(e => { e.setHit(true) })
  assert.match(again.reason, /All White/)
  again.engine.setHit(false); again.engine.triggerDrop()
  assert.equal(again.engine.getState().skippedDrop, null)
  const quiet = run(() => {})
  quiet.step({ section: 'breakdown' }); quiet.step({ section: 'verse', missed: 'The bass came back, but not loud enough' })
  assert.match(quiet.engine.getState().skippedDrop.reason, /not loud enough/)
})
