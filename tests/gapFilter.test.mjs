import test from 'node:test'
import assert from 'node:assert/strict'
import { createGapFilter } from '../src/audio/gapFilter.js'
import { createSectionDetector } from '../src/audio/sectionDetector.js'

test('a short gap is left out, input that stays broken is not hidden', () => {
  let t = 0
  const gaps = createGapFilter({ now: () => t })
  assert.equal(gaps.skip(), false)
  t = 10000; assert.equal(gaps.gap(), true)
  t += 200; assert.equal(gaps.skip(), true)
  t += 100; assert.equal(gaps.skip(), false)
  let skipped = 0
  for (t = 20000; t < 25000; t += 93) { gaps.gap(); if (gaps.skip()) skipped += 93 }
  assert.ok(skipped >= 900 && skipped <= 1100, String(skipped))
})

test('a 200 ms hole in a loud groove no longer pulls the levels down', () => {
  const run = filtered => {
    let t = 0
    const gaps = createGapFilter({ now: () => t }), d = createSectionDetector()
    let low = 1
    for (; t < 60000; t += 93) {
      const hole = t > 30000 && t % 3000 < 186
      if (hole) gaps.gap()
      if (filtered && gaps.skip()) continue
      const s = d.update({ nowMs: t, bpm: 128, lowBandEnergy: hole ? 0 : 1, midBandEnergy: 0.2, rms: hole ? 0 : 0.3, spectralFlux: 1, tempoConfidence: 0.5 })
      if (t > 20000) low = Math.min(low, s.confidence)
    }
    return low
  }
  assert.ok(run(true) > run(false))
  assert.equal(run(true), 1)
})
