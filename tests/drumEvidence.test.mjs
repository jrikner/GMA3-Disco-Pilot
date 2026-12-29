import test from 'node:test'
import assert from 'node:assert/strict'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'
import { createGenrePipeline, initialGenre } from '../src/audio/genreHeuristics.js'
import { frameStep } from '../src/dashboard/frameStep.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

// Frames without drums: 270 are 25 s, more than 12 bars from 116 BPM up.
const bridge = (step, n = 270) => { let last; for (let i = 0; i < n; i++) last = step(); return last }
const rock = { genre: 'rock', scores: { rock: .96, corporate: .01 } }

// Drive the actual sample clock, filters, hop measurements and frame callback.
// The same steady chords and rhythmic swells run throughout, even under the kit.
function passage(rate, drums, volume = 1) {
  const frames = []
  startOfflineBPMDetector(rate, frame => frames.push(frame))
  const wave = new Float32Array(rate * 10)
  let seed = 41
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate, p = t % .5
    const sine = hz => Math.sin(2 * Math.PI * hz * t)
    const chord = (.04 + .025 * sine(2)) * (sine(110) + sine(220) + sine(330))
    seed = (1664525 * seed + 1013904223) >>> 0
    const hit = t % 1 < .5 ? sine(63) : seed / 2**31 - 1
    wave[i] = volume * (chord + (drums(t) ? .55 * hit * Math.exp(-p * 26) : 0))
  }
  feedBPMDetector(wave)
  stopBPMDetector()
  return frames
}

test('steady bass, rhythmic swells and one isolated accent do not qualify as drums', () => {
  const frames = passage(44100, t => t >= 3 && t < 3.5)
  assert(frames.length > 100)
  assert(frames.every(f => f.drums === false))
})

test('repeated kick and snare qualify at lower gain, then expire on sustained music', () => {
  const frames = passage(48000, t => t >= 1 && t < 6, .35)
  assert(frames.slice(35, 75).every(f => f.drums === true))
  assert(frames.slice(-10).every(f => !f.drums && !f.isSilent))
})

test('even a strong provisional Rock verdict needs recent audio drums and a fresh verdict after a gap', () => {
  const p = createGenrePipeline()
  assert.equal(p.onModel({ ...rock, provisional: true }), 'corporate')
  assert(p.rockBlocked)
  assert.equal(p.onFrame(150, { drums: true }), 'corporate')
  assert.equal(p.onModel(rock), 'rock')
  // A short bridge keeps it, also when a new verdict lands inside.
  assert.equal(bridge(() => p.onFrame(150, { drums: false }), 100), 'rock')
  assert.equal(p.onModel(rock), 'rock')
  p.onFrame(150, { drums: true })
  assert.equal(bridge(() => p.onFrame(150, { drums: false }), 200), 'rock', 'counted from the last drums')
  assert.equal(bridge(() => p.onFrame(150, { drums: false }), 20), 'corporate')
  p.onFrame(150, { drums: true })
  assert.equal(p.onModel(rock), 'rock')
  assert.equal(p.onFrame(150, { silent: true, drums: true }), 'corporate')
  assert.equal(p.onModel({genre:'pop'}), 'pop')
  assert(!p.rockBlocked)
})

for (const looks of ['layers']) test(looks + ' keeps manual Rock, but context and DJ beats alone cannot select it', () => {
  const engine = createLightingEngine({ send() {} })
  engine.configure({ plan: buildShowPlan({ show:{ looks }, fixtureGroups:[{maGroupName:'Test',attributes:{pt:true}}] }), fallbackGenre:initialGenre(['rock']) })
  engine.start()
  assert.equal(engine.getState().genre, 'corporate')
  const pipeline = createGenrePipeline()
  const memo = {}
  const applyGenre = g => engine.onGenre(g)
  const step = (drums, locked) => frameStep({ source:'link', bpm:140, drums:true, audioFrame:{bpm:80, rms:.04, drums} },
    { pipeline, memo, locked, applyGenre, engine })
  step(true)
  applyGenre(pipeline.onModel(rock))
  assert.equal(engine.getState().genre, 'rock')
  engine.setHold(true)
  bridge(() => step(false), 400)
  assert.equal(pipeline.genre,'corporate')
  assert.equal(engine.getState().genre,'rock')
  engine.setHold(false)
  step(false)
  assert.equal(engine.getState().genre,'corporate')
  if (looks === 'layers') assert.equal(engine.getState().identity.genre, 'corporate')
  engine.lockGenre('rock')
  step(false, 'rock')
  assert.equal(engine.getState().genre,'rock')
  engine.unlockGenre()
  step(false)
  assert.equal(engine.getState().genre,'corporate')
  engine.stop()
})

test('bright repeating pitched attacks do not supply drum evidence', () => {
  for (const rate of [44100,48000]) for (const notes of [[3200],[2200,4400,6600,8800]]) {
    const samples = Float32Array.from({ length: 8 * rate }, (_, i) => {
      const t = i / rate, phase = t % .5
      const envelope = Math.min(1,phase * 500) * Math.exp(-phase * 16)
      return .4 * notes.reduce((sum,hz) => sum + Math.sin(2 * Math.PI * hz * t),0) * envelope / notes.length
    })
    const frames = []
    startOfflineBPMDetector(rate, frame => frames.push(frame))
    feedBPMDetector(samples)
    stopBPMDetector()
    assert(frames.length > 70 && frames.every(f => !f.drums))
  }
})

test('old noisy strikes cannot qualify a later passage of bass notes', async () => {
  const {createDrumEvidence} = await import('../src/audio/drumEvidence.js')
  const detector = createDrumEvidence()
  const burst = new Float32Array(512)
  burst[250] = 1
  const at = ms => {
    const strike = ms % 500 === 0
    const noise = strike && ms < 3000
    detector.push(ms, strike ? .2 : .01, strike && !noise ? .18 : .002, noise ? .12 : .001, noise ? .12 : 0, burst)
  }
  for (let t = 0; t < 3000; t += 10) at(t)
  assert.equal(detector.present, true)
  for (let t = 3000; t < 4800; t += 10) at(t)
  assert.equal(detector.present, false)
  for (let t = 4800; t < 14000; t += 10) at(t)
  assert.equal(detector.present, false)
})

test('a 4 s bridge without drums in a rock song keeps the palette', () => {
  const sent = [], events = []
  const engine = createLightingEngine({ send: (c, a) => sent.push(a), onEvent: e => events.push(e.type) })
  engine.configure({ plan: buildShowPlan({ show: {}, fixtureGroups: [{ maGroupName: 'Test', attributes: { rgb: true } }] }) })
  engine.start()
  const pipeline = createGenrePipeline(), memo = {}, applyGenre = g => engine.onGenre(g)
  const step = drums => frameStep({ bpm: 120, rms: .2, drums, lowBandEnergy: .3 }, { pipeline, memo, applyGenre, engine })
  step(true); applyGenre(pipeline.onModel(rock))
  sent.length = events.length = 0
  for (const drums of [true, false, true]) bridge(() => step(drums), 43)
  assert.equal(engine.getState().genre, 'rock')
  assert.ok(!sent.some(a => a.startsWith('colour:')), String(sent))
  assert.ok(!events.includes('song'))
  engine.stop()
})
