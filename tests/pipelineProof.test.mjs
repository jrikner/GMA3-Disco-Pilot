/**
 * End to end from audio samples: a synthesized track through the offline bpmDetector into the engine
 * (which runs the section detector). sectionDetector.test.mjs covers the detector on scripted frames and
 * silence/pink at the detector; this covers what the engine reports and sends for the same kinds of audio.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const SR = 44100, BPM = 128, BEAT = 60 / BPM, BAR = 4 * BEAT
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
// planted section starts, in seconds: 16 bars verse, 8 breakdown, 8 build, then 16 of drop
const AT = { breakdown: 16 * BAR, build: 24 * BAR, drop: 32 * BAR }

/**
 * EDM-style: verse (kick + bass + hat), breakdown (pad only), build (riser noise + snare roll
 * doubling to 16ths), drop (kick + bass back, louder, with a lead). withDrop false: the build ends into the pad again.
 */
function track({ withDrop = true } = {}) {
  const out = new Float32Array(Math.floor(48 * BAR * SR)), r = rng(9)
  for (let i = 0; i < out.length; i++) {
    const t = i / SR, b = t / BEAT, ph = (b % 1) * BEAT
    let s = 0.05 * Math.sin(2 * Math.PI * 440 * t) + 0.04 * Math.sin(2 * Math.PI * 660 * t) // pad
    if (t < AT.breakdown || (withDrop && t >= AT.drop)) {
      const g = t < AT.breakdown ? 0.6 : 1 // the drop is the loudest part
      if (t >= AT.drop) s += 0.06 * Math.sign(Math.sin(2 * Math.PI * 330 * t)) // lead
      s += g * 0.8 * Math.exp(-ph * 18) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-ph * 30)) * ph) // kick
      s += g * 0.25 * Math.sin(2 * Math.PI * 55 * t) * (1 - Math.exp(-ph * 20)) // sidechained bass
      if (b % 1 >= 0.5 && b % 1 < 0.55) s += 0.1 * (r() * 2 - 1) // offbeat hat
    } else if (t >= AT.build && t < AT.drop) {
      const p = (t - AT.build) / (AT.drop - AT.build), div = p < 0.5 ? 1 : p < 0.75 ? 2 : 4
      s += 0.08 * p * (r() * 2 - 1) // riser
      s += 0.12 * Math.exp(-(((b * div) % 1) * BEAT / div) * 40) * (r() * 2 - 1) // snare roll
    }
    out[i] = s
  }
  return out
}

/** The samples through the offline detector into an engine: what it reported and sent after start. */
function play(samples) {
  const frames = []
  let fed = 0
  startOfflineBPMDetector(SR, (frame) => frames.push({ t: fed / SR, frame }))
  for (let i = 0; i + 128 <= samples.length; i += 128) { fed = i + 128; feedBPMDetector(samples.subarray(i, i + 128)) }
  stopBPMDetector()

  let now = 0, confirmedAt = null
  const sent = [], events = []
  const engine = createLightingEngine({
    send: (command, action) => sent.push({ command, action, t: now / 1000 }),
    now: () => now, setTimer: () => null, clearTimer: () => {},
    onEvent: (e) => events.push({ ...e, t: now / 1000 }),
  })
  engine.configure({ plan: buildShowPlan({ fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true } }] }), fallbackGenre: 'edm' })
  engine.start()
  sent.length = 0 // start puts the fallback tempo on stage; only what the audio causes counts
  for (const { t, frame } of frames) {
    now = t * 1000
    engine.onFrame(frame)
    if (confirmedAt == null && engine.getState().dropConfirmed) confirmedAt = t
  }
  const sections = events.filter((e) => e.type === 'sectionChanged')
  const silentFrom = frames.find((f) => f.frame.isSilent)?.t ?? Infinity
  return { sent, sections, drops: events.filter((e) => e.type === 'drop'), confirmedAt, silentFrom }
}

const near = (t, at, slackS) => t != null && t >= at && t <= at + slackS

test('a planted breakdown, build and drop come out of the engine, the drop confirmed within 2 bars', () => {
  const { sections, drops, confirmedAt } = play(track())
  const log = sections.map((e) => `${e.t.toFixed(2)} ${e.section}`).join(', ')
  const first = (s) => sections.find((e) => e.section === s)?.t
  assert.deepEqual(sections.map((e) => e.section), ['verse', 'breakdown', 'build', 'drop'], log)
  assert.ok(near(first('breakdown'), AT.breakdown, 2 * BAR), log) // AWAY_S of no bass first
  assert.ok(near(first('build'), AT.build, AT.drop - AT.build), log) // the riser needs its trend window
  assert.ok(near(first('drop'), AT.drop, 2 * BAR), log)
  assert.equal(drops.length, 1, log)
  assert.ok(near(drops[0].t, AT.drop, 2 * BAR) && near(confirmedAt, AT.drop, 2 * BAR), `drop event ${drops[0]?.t}, confirmed ${confirmedAt}`)
})

test('the same track with the drop taken out yields no drop', () => {
  const { sections, drops, confirmedAt } = play(track({ withDrop: false }))
  const log = sections.map((e) => `${e.t.toFixed(2)} ${e.section}`).join(', ')
  assert.ok(sections.some((e) => e.section === 'build'), log) // the build was still heard
  assert.ok(!sections.some((e) => e.section === 'drop'), log)
  assert.deepEqual(drops, [])
  assert.equal(confirmedAt, null)
})

function pink(seconds) {
  // Paul Kellet's pink filter over seeded white noise
  const r = rng(3), out = new Float32Array(SR * seconds)
  let b0 = 0, b1 = 0, b2 = 0
  for (let i = 0; i < out.length; i++) {
    const w = r() * 2 - 1
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913
    out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.05
  }
  return out
}

const tempoSent = (sent, from = 0) => sent.filter((s) => s.t >= from && (s.action?.startsWith('bpm') || /BPM/.test(s.command)))
const show = (sent) => sent.map((s) => `${s.t.toFixed(1)} ${s.command}`).join(', ')

test('silence through the engine: no section change, no drop, no tempo command once it reads as silent', () => {
  const { sent, sections, drops, confirmedAt, silentFrom } = play(new Float32Array(SR * 30))
  assert.deepEqual(sections, [])
  assert.deepEqual(drops, [])
  assert.equal(confirmedAt, null)
  assert.ok(silentFrom < 4, `silent from ${silentFrom}`)
  // ponytail: the detector calls it silent only after ~3 s, so the first frame's breakdown row re-sends the
  // fallback 120 at the breakdown rate (Master 3.1 At BPM 60). From the first silent frame on, nothing.
  assert.deepEqual(tempoSent(sent, silentFrom), [], show(tempoSent(sent, silentFrom)))
})

const pinkRun = play(pink(60))

test('steady pink noise through the engine: no section change, no drop', () => {
  assert.deepEqual(pinkRun.sections, [])
  assert.deepEqual(pinkRun.drops, [])
  assert.equal(pinkRun.confirmedAt, null)
})

// Over 60 s the tempo tracker reads 73, 144 (held 17 s), 116, 188 (held 9 s), 94, 128, 123 and 70 BPM out of pink
// noise, at tempoConfidence 0.095 at most (the planted verse and drop run 0.55 to 0.63); the engine keeps the
// last tempo below BPM_MIN_CONFIDENCE. The held readings are big jumps that agree for 6 s, but the noise has at
// most 5 onsets in any 6 s, under the 6 the unsure-jump rule asks for, so it does not take them.
test('steady pink noise sends no detected tempo to the console', () => {
  const detected = tempoSent(pinkRun.sent).filter((s) => !/BPM (60|30)$/.test(s.command)) // the fallback 120 at the breakdown rate
  assert.deepEqual(detected, [], show(detected))
})

// The owner's rule end to end: the verse, then the audio stops; breakdown within QUIET_TO_BREAKDOWN_MS (3 s), with no movement or strobe after.
test('verse then silence: breakdown within 3 s of the audio stopping', () => {
  const stop = 12 * BAR
  const samples = new Float32Array(Math.floor((stop + 8) * SR))
  samples.set(track().subarray(0, Math.floor(stop * SR)))
  const { sent, sections } = play(samples)
  const log = sections.map((e) => `${e.t.toFixed(2)} ${e.section}`).join(', ')
  const breakdown = sections.find((e) => e.section === 'breakdown' && e.t > stop - 0.5)
  assert.ok(breakdown && breakdown.t <= stop + 3.2, log)
  assert.ok(!sent.some((s) => s.t > breakdown.t && (s.action.startsWith('movement:') || s.action === 'on:strobe')), log)
})
