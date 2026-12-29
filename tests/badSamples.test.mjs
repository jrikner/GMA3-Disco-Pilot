import test from 'node:test'
import assert from 'node:assert/strict'
import { feedBPMDetector, startOfflineBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'

for (const rate of [48000, 96000]) test(`one invalid sample at ${rate} Hz does not end tempo detection`, () => {
  const run = bad => {
    let last
    startOfflineBPMDetector(rate, frame => { last = frame })
    for (let at = 0; at < 14 * rate; at += 4096) {
      const chunk = Float32Array.from({ length: 4096 }, (_, i) => {
        const beat = (at + i) % (rate / 2)
        return Math.sin(2 * Math.PI * 60 * beat / rate) * Math.exp(-beat / (rate * 0.05)) * 0.8
      })
      if (bad && at === 4096 * 20) { chunk[7] = NaN; chunk[8] = Infinity }
      feedBPMDetector(chunk)
    }
    stopBPMDetector()
    return last
  }
  const clean = run(false), dirty = run(true)
  assert.ok(Number.isFinite(dirty.rms) && Number.isFinite(dirty.energy))
  assert.equal(Math.round(dirty.bpm), 120)
  assert.equal(Math.round(clean.bpm), 120)
})
