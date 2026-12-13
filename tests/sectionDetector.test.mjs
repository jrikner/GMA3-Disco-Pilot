// The section detector on generated signals: planted sections are found, nothing is invented.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSectionDetector } from '../src/audio/sectionDetector.js'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'

const FRAME_MS = 4096 / 44.1 // bpmDetector's frame rate
const BPM = 128
const BAR_S = 240 / BPM

// a seeded random, so the tests are the same every run
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

/**
 * An 8 s intro without bass, 22 s verse, then a 16 s breakdown whose level and flux rise over the last 8 s (a build), then
 * the drop at 46 s and 30 s of drop. withDrop false: the bass never comes back and the level falls away.
 */
function planted({ withDrop = true } = {}) {
  const r = rng(7), frames = []
  for (let t = 0; t < 76; t += FRAME_MS / 1000) {
    let low = 1, rms = 0.3
    if (t < 8) { low = 0.08; rms = 0.12 }
    if (t >= 30 && (t < 46 || !withDrop)) { low = 0.08; rms = t < 38 ? 0.12 : Math.min(0.3, 0.12 * 1.12 ** (t - 38)) }
    if (!withDrop && t >= 46) rms = 0.1
    frames.push({ nowMs: t * 1000, bpm: BPM, lowBandEnergy: low * (0.9 + 0.2 * r()), midBandEnergy: 0.2, rms, spectralFlux: rms * 10 * (0.9 + 0.2 * r()) })
  }
  return frames
}

function run(frames) {
  const d = createSectionDetector()
  const changes = []
  let last
  for (const f of frames) {
    last = d.update(f)
    if (last.changed) changes.push({ t: f.nowMs / 1000, section: last.section, buildProgress: last.buildProgress })
  }
  return { changes, last }
}

test('a planted breakdown, build and drop are found at the right times', () => {
  const { changes } = run(planted())
  const first = (s) => changes.find((c) => c.section === s)
  // the first bass of the track is verse: there is nothing yet to drop from
  assert.ok(first('verse') && first('verse').t > 8 && first('verse').t < 9, JSON.stringify(changes))
  const later = changes.filter((c) => c.t > 9)
  const firstLater = (s) => later.find((c) => c.section === s)
  assert.ok(firstLater('breakdown') && firstLater('breakdown').t > 30 && firstLater('breakdown').t < 30 + 2 * BAR_S + 1, JSON.stringify(changes))
  assert.ok(firstLater('build') && firstLater('build').t > 38 && firstLater('build').t < 46, JSON.stringify(changes))
  const drops = changes.filter((c) => c.section === 'drop')
  assert.equal(drops.length, 1, JSON.stringify(changes))
  // the bass returns at 46 s: two frames to clear the bar plus BACK_S to confirm it
  assert.ok(drops[0].t >= 46 && drops[0].t < 46.8, `drop at ${drops[0].t}`)
  // nothing changes inside the verse
  assert.ok(later.every((c) => c.t > 30))
})

test('buildProgress ramps from 0 towards 1 through the build', () => {
  const d = createSectionDetector()
  const progress = []
  for (const f of planted()) { const r = d.update(f); if (r.section === 'build') progress.push(r.buildProgress) }
  assert.ok(progress.length > 10)
  assert.ok(progress[0] < 0.2 && progress.at(-1) > progress[0] && progress.every((p) => p >= 0 && p <= 1))
})

test('the same signal with the drop taken out yields no drop', () => {
  const { changes } = run(planted({ withDrop: false }))
  assert.ok(changes.some((c) => c.section === 'breakdown' && c.t > 30))
  assert.ok(!changes.some((c) => c.section === 'drop'), JSON.stringify(changes))
})

test('started mid-groove, it reaches verse within a few bars, without a bass jump', () => {
  const r = rng(5), d = createSectionDetector()
  let at = null
  for (let t = 0; t < 20 && at == null; t += FRAME_MS / 1000) {
    const res = d.update({ nowMs: t * 1000, bpm: BPM, lowBandEnergy: 0.9 + 0.2 * r(), midBandEnergy: 0.2, rms: 0.3, spectralFlux: 3, tempoConfidence: 0.4 })
    if (res.changed) { assert.equal(res.section, 'verse'); at = t }
  }
  assert.ok(at != null && at < 4 * BAR_S, `verse at ${at}`)
})

/** Audio through the real bpmDetector into the section detector. */
function runAudio(samples) {
  const d = createSectionDetector()
  const sections = new Set()
  let changes = 0, t = 0
  startOfflineBPMDetector(44100, (f) => { const r = d.update({ ...f, nowMs: t }); sections.add(r.section); if (r.changed) changes++ })
  for (let i = 0; i + 4096 <= samples.length; i += 4096) { t = ((i + 4096) / 44100) * 1000; feedBPMDetector(samples.subarray(i, i + 4096)) }
  stopBPMDetector()
  return { changes, sections: [...sections] }
}

// No groove yet is a breakdown ("energy and kick fall away"), and it stays one.
test('silence yields no section change and no drop', () => {
  assert.deepEqual(runAudio(new Float32Array(44100 * 30)), { changes: 0, sections: ['breakdown'] })
})

test('steady pink noise yields no section change and no drop', () => {
  // Paul Kellet's pink filter over seeded white noise
  const r = rng(3), out = new Float32Array(44100 * 30)
  let b0 = 0, b1 = 0, b2 = 0
  for (let i = 0; i < out.length; i++) {
    const w = r() * 2 - 1
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913
    out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.05
  }
  assert.deepEqual(runAudio(out), { changes: 0, sections: ['breakdown'] })
})
