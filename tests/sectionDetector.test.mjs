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
 * An 8 s intro without bass, 22 s verse, then a 16 s breakdown whose level and flux rise over the last 12 s (a build), then
 * the drop at 46 s and 30 s of drop. withDrop false: the bass never comes back and the level falls away.
 */
function planted({ withDrop = true, riser = true } = {}) {
  const r = rng(7), frames = []
  for (let t = 0; t < 76; t += FRAME_MS / 1000) {
    let low = 1, rms = 0.3
    if (t < 8) { low = 0.08; rms = 0.12 }
    if (t >= 30 && (t < 46 || !withDrop)) { low = 0.08; rms = t < 34 || !riser ? 0.12 : Math.min(0.3, 0.12 * 1.08 ** (t - 34)) }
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
  assert.ok(firstLater('build') && firstLater('build').t > 34 && firstLater('build').t < 46, JSON.stringify(changes))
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
  assert.ok(progress[0] < 0.3 && // it enters at RISE_BARS of BUILD_BARS (0.25)
     progress.at(-1) > progress[0] && progress.every((p) => p >= 0 && p <= 1))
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

test('armed by the build, the drop fires within 2 frames of the bass returning', () => {
  const d = createSectionDetector()
  let back = null, drop = null
  for (const f of planted()) {
    const r = d.update(f)
    if (back == null && f.nowMs >= 46000) back = f.nowMs
    if (r.changed && r.section === 'drop') drop = f.nowMs
  }
  assert.ok(drop != null && drop >= back && drop - back <= 2 * FRAME_MS + 1, `bass back ${back}, drop ${drop}`)
})

/** The drop's frames: whether each was confirmed and how strong. */
function dropFrames(frames) {
  const d = createSectionDetector(), out = []
  for (const f of frames) { const r = d.update(f); if (r.section === 'drop') out.push(r); else assert.ok(!r.dropConfirmed && r.dropStrength === 0) }
  return out
}

test('a drop out of a held build is confirmed on every frame', () => {
  const drop = dropFrames(planted())
  assert.ok(drop.length > 10)
  assert.ok(drop.every((r) => r.dropConfirmed === true && r.dropStrength === 1))
})

test('a drop out of a flat 16 s breakdown with no build is unconfirmed, strong from the long quiet', () => {
  const drop = dropFrames(planted({ riser: false }))
  assert.ok(drop.length > 10, 'the drop still fires')
  assert.ok(drop.every((r) => r.dropConfirmed === false && r.dropStrength === 1), JSON.stringify(drop[0]))
})

test('a step drop from a thin verse is unconfirmed, with no strength', () => {
  const drop = dropFrames(verseBump(32, 6))
  assert.ok(drop.length > 0, 'the step fires a drop')
  assert.ok(drop.every((r) => r.dropConfirmed === false && r.dropStrength === 0))
})

/** 20 s of full verse, then a verse with lighter bass and, from bumpAt for bumpS, a full-bass bump. */
function verseBump(bumpAt, bumpS, s = 40) {
  const r = rng(11), frames = []
  for (let t = 0; t < s; t += FRAME_MS / 1000) {
    const low = t < 20 || (t >= bumpAt && t < bumpAt + bumpS) ? 1 : 0.45
    frames.push({ nowMs: t * 1000, bpm: BPM, lowBandEnergy: low * (0.9 + 0.2 * r()), midBandEnergy: 0.2, rms: 0.3, spectralFlux: 3 * (0.9 + 0.2 * r()), tempoConfidence: 0.4 })
  }
  return frames
}

test('un-armed, a short bass bump inside a verse does not fire a drop', () => {
  const { changes } = run(verseBump(32, 1))
  assert.ok(!changes.some((c) => c.section === 'drop'), JSON.stringify(changes))
})

/** Intro, verse, then a 32 s breakdown whose flux swings up and down every 5.3 s (build, not build, ...), drop at 62 s. */
function flicker() {
  const r = rng(13), frames = []
  for (let t = 0; t < 80; t += FRAME_MS / 1000) {
    const quiet = t < 8 || (t >= 30 && t < 62)
    const flux = t >= 30 && t < 62 ? 1.2 * (1 + 0.6 * Math.sin((2 * Math.PI * t) / 5.33)) : quiet ? 1.2 : 3
    frames.push({ nowMs: t * 1000, bpm: BPM, lowBandEnergy: (quiet ? 0.08 : 1) * (0.9 + 0.2 * r()), midBandEnergy: 0.2, rms: 0.3, spectralFlux: flux * (0.95 + 0.1 * r()) })
  }
  return frames
}

test('a section holds at least 2 bars unless a drop fires', () => {
  for (const frames of [planted(), flicker()]) {
    const { changes } = run(frames)
    changes.forEach((c, k) => {
      if (k && c.section !== 'drop') assert.ok(c.t - changes[k - 1].t >= 2 * BAR_S - 0.01, JSON.stringify(changes))
    })
  }
})

test('buildProgress never decreases inside one build, even when the reading flickers', () => {
  const d = createSectionDetector()
  let last = 0
  // the flicker is real: without the dwell the reading would swap build and breakdown in this stretch
  for (const f of flicker()) {
    const r = d.update(f)
    if (f.nowMs >= 62000) break
    if (r.section === 'build') { assert.ok(r.buildProgress >= last, `${r.buildProgress} after ${last} at ${f.nowMs}`); last = r.buildProgress }
  }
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

// The owner's rule (QUIET_TO_BREAKDOWN_MS, not fitted): everything 20 dB down for 3 s is a breakdown, even inside the 2-bar dwell.
test('a level far below the reference for 3 s is a breakdown, regardless of the dwell', () => {
  const quietAt = 8.6 // the verse began about 8.3 s in, so the dwell and the bass rule hold it until about 12 s
  const frames = planted().filter((f) => f.nowMs < 16000).map((f) => (f.nowMs >= quietAt * 1000
    ? { ...f, lowBandEnergy: f.lowBandEnergy * 0.01, midBandEnergy: f.midBandEnergy * 0.01, rms: f.rms * 0.01, spectralFlux: f.spectralFlux * 0.01 }
    : f))
  const { changes } = run(frames)
  const verse = changes.find((c) => c.section === 'verse')
  assert.ok(verse && verse.t < quietAt, JSON.stringify(changes))
  const breakdown = changes.find((c) => c.section === 'breakdown' && c.t > quietAt)
  assert.ok(breakdown && breakdown.t >= quietAt + 3 && breakdown.t <= quietAt + 3 + 2 * FRAME_MS / 1000, JSON.stringify(changes))
  assert.ok(breakdown.t - verse.t < 2 * BAR_S, 'inside the dwell')
})

test('a drop out of a build does not depend on where the ~90 ms frames fall between the kicks', () => {
  for (let phase = 0; phase < 5; phase++) {
    // in a groove only every fifth frame holds a whole kick; the others fall in the gaps
    const frames = planted().map((f, i) => {
      const groove = f.nowMs >= 46000 || (f.nowMs >= 8000 && f.nowMs < 30000), kick = i % 5 === phase
      return groove ? { ...f, rms: kick ? 0.6 : 0.12, lowBandEnergy: kick ? 1.2 : 0.74 } : f
    })
    const drops = run(frames).changes.filter((c) => c.section === 'drop')
    assert.equal(drops.length, 1, `phase ${phase}`)
    assert.ok(drops[0].t >= 46 && drops[0].t < 47, `phase ${phase} at ${drops[0].t}`)
  }
})

test('an expected drop fires on the first loud bass after a bar without it, and is confirmed; a steady groove never does', () => {
  const at = (expectDrop, { riser = false } = {}) => {
    const d = createSectionDetector()
    for (const f of planted({ riser })) {
      const s = d.update({ ...f, expectDrop: expectDrop && f.nowMs > 26000 })
      if (s.changed && s.section === 'drop') return [f.nowMs / 1000, s.dropConfirmed]
    }
  }
  const [t, confirmed] = at(true)
  assert.ok(t >= 46 && t < 46.15, 'fired at ' + t)
  assert.equal(confirmed, true)
  assert.equal(at(false)?.[1] ?? false, false, 'the same music unarmed is not confirmed')
})
