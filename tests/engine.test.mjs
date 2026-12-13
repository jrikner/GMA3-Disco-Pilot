import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine, listActions, lookHoldBeats, movementBpm } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { getProfile } from '../src/profiles/genreProfiles.js'

// The old 24-cue layout, kept as the fallback (`looks: 'cues'`); the layered engine is tested below.
const plan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
  show: { looks: 'cues' },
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

// ── Sections ──────────────────────────────────────────────────────────────────

const FRAME_MS = 4096 / 44.1 // the tempo detector's frame rate
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

/** 8 s without bass, a verse to 30 s, a breakdown that turns into a build, the drop at 46 s, then 34 s of drop and verse. */
function plantedSong() {
  const r = seeded(7), frames = []
  for (let t = 0; t < 80; t += FRAME_MS / 1000) {
    let low = 1, rms = 0.3
    if (t < 8) { low = 0.08; rms = 0.12 }
    if (t >= 30 && t < 46) { low = 0.08; rms = t < 38 ? 0.12 : Math.min(0.3, 0.12 * 1.12 ** (t - 38)) }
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

test('sections: breakdown, build and drop set state and fire their actions; the drop lasts while the section does', () => {
  const { engine, sent, advance, now } = rig({
    actions: { sectionChanged: 'Section {section}', buildProgress: 'Build {progress}' },
  })
  engine.start()
  engine.lockGenre('hiphop') // no dimmer pulse of its own; acts on drops now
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
  const sections = sent.filter((s) => s.action === 'sectionChanged').map((s) => `${s.command}@${at(s).toFixed(1)}`)
  const order = sections.map((s) => s.split('@')[0].split(' ')[1])
  // (the detector may call the bass coming in a build for a frame before the first verse)
  assert.deepEqual(order.slice(order.indexOf('verse')), ['verse', 'breakdown', 'build', 'drop', 'verse'], sections.join(', '))

  assert.equal(seen.build.section, 'build')
  assert.ok(seen.build.buildProgress > 0 && seen.build.buildProgress <= 1)
  assert.equal(typeof seen.build.confidence, 'number')
  assert.equal(seen.drop.section, 'drop')
  assert.equal(seen.drop.inDrop, true)
  assert.equal(seen.drop.active.pulse, true, 'pulse on in the drop')
  assert.equal(seen.after.section, 'verse')
  assert.equal(seen.after.inDrop, false)
  assert.equal(seen.after.active.pulse, false, 'pulse off once the drop is over')

  // one hit for the one drop, at the drop
  const hits = sent.filter((s) => s.action === 'on:hit').map(at)
  assert.equal(hits.length, 1, `hits at ${hits}`)
  assert.ok(hits[0] >= 46 && hits[0] < 47, `hit at ${hits[0]}`)

  // build progress goes out during the build, at most 4 times a second
  const progress = sent.filter((s) => s.action === 'buildProgress')
  assert.ok(progress.filter((s) => at(s) > 38 && at(s) < 47).length >= 4, `${progress.length} build updates`)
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

test('sections: silent frames send nothing and clear the section', () => {
  const { engine, sent, advance } = rig({ actions: { sectionChanged: 'Section {section}', buildProgress: 'Build {progress}' } })
  engine.start()
  engine.lockGenre('hiphop')
  playSong(engine, advance, plantedSong().filter((f) => f.t < 20))
  assert.equal(engine.getState().section, 'verse')
  sent.length = 0
  const r = seeded(3)
  for (let i = 0; i < 300; i++) {
    advance(FRAME_MS)
    engine.onFrame(frame({ isSilent: true, lowBandEnergy: r(), midBandEnergy: r(), spectralFlux: r() * 5 }))
  }
  assert.deepEqual(sent, [])
  assert.equal(engine.getState().section, null)
})

test('the action list names the section actions', () => {
  const ids = listActions(plan).map((a) => a.id)
  assert.ok(ids.includes('sectionChanged') && ids.includes('buildProgress'))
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

function looksDuring(frames, { genre = 'techno' } = {}) {
  const { engine, sent, advance } = rig()
  engine.start()
  engine.lockGenre(genre)
  sent.length = 0
  const changes = []
  for (const f of frames) {
    advance(100)
    const before = sent.length
    engine.onFrame(f)
    if (sent.slice(before).some((s) => s.action.startsWith('look:'))) changes.push(f)
  }
  return changes
}

test('looks: with a confident downbeat, every automatic change lands on the first beat of a phrase', () => {
  const changes = looksDuring(beatClockFrames({ seconds: 120, downbeatConfidence: 0.9 }))
  assert.ok(changes.length >= 3, `${changes.length} changes`)
  for (const f of changes) {
    assert.equal(f.beatInBar, 1, `change at ${f.ms} ms on beat ${f.beatInBar}`)
    assert.ok(f.ms - f.phraseStartMs < 200, `change at ${f.ms} ms, phrase began at ${f.phraseStartMs}`)
  }
})

test('looks: without a confident downbeat, they fall back to a bar count from the tempo', () => {
  const changes = looksDuring(beatClockFrames({ seconds: 120, downbeatConfidence: 0.3 }))
  const hold = lookHoldBeats(getProfile('techno')) * (60000 / 128)
  assert.ok(changes.length >= 3)
  for (let i = 1; i < changes.length; i++) {
    const gap = changes[i].ms - changes[i - 1].ms
    assert.ok(gap >= hold && gap < hold + 200, `gap ${gap} ms`)
  }
})

test('looks: a section change moves the look at once', () => {
  const { engine, sent, advance } = rig({ actions: { sectionChanged: 'Section {section}' } })
  engine.start()
  engine.lockGenre('latin') // does not act on drops, so the drop is a plain section change
  sent.length = 0
  const looks = [], sections = []
  playSong(engine, advance, plantedSong(), (f) => {
    if (sent.some((s) => s.action.startsWith('look:'))) looks.push(f.t)
    if (sent.some((s) => s.action === 'sectionChanged')) sections.push(f.t)
    sent.length = 0
  })
  const bar = 4 * 60 / 128
  const later = sections.filter((t) => t > 20) // breakdown, build, drop, verse
  assert.equal(later.length, 4, `sections at ${sections}`)
  for (const at of later) {
    assert.ok(looks.some((t) => t <= at && at - t < bar), `look change by ${at.toFixed(1)}s: ${looks.map((t) => t.toFixed(1))}`)
  }
})
