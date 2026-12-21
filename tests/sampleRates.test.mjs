import test from 'node:test'
import assert from 'node:assert/strict'
import { createDecimator, startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'

// 128 BPM kick, hats and bass, then silence.
function listen(rate, seconds = 16, silence = 5) {
  const frames = []
  let fed = 0, seed = 7
  startOfflineBPMDetector(rate, f => frames.push({ t: fed / rate, ...f }))
  const x = new Float32Array(rate * (seconds + silence))
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate, b = (t * 128 / 60 % 1) * 60 / 128, h = ((t * 256 / 60 + 1) % 2 / 2) * 60 / 128
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    x[i] = 0.5 * Math.exp(-b * 18) * Math.sin(2 * Math.PI * 50 * b) + 0.12 * (seed / 2 ** 31 - 1) * Math.exp(-h * 60) + 0.08 * Math.sin(2 * Math.PI * 110 * t)
  }
  for (let i = 0; i < x.length; i += 1024) { fed = Math.min(x.length, i + 1024); feedBPMDetector(x.subarray(i, fed)) }
  stopBPMDetector()
  const heard = frames.filter(f => f.t > 10 && f.t < seconds)
  return { bpm: heard.at(-1).bpm, drums: heard.filter(f => f.drums).length / heard.length, perSecond: frames.length / (seconds + silence),
    silentAfter: frames.find(f => f.t > seconds && f.isSilent).t - seconds }
}

for (const rate of [44100, 48000, 88200, 96000, 176400, 192000]) {
  test(`tempo, drums and silence timing at ${rate / 1000} kHz`, () => {
    const r = listen(rate)
    assert.equal(r.bpm, 128)
    assert.ok(r.drums > 0.95, `drums in ${r.drums}`)
    assert.ok(r.silentAfter > 2.4 && r.silentAfter < 3.2, `silent after ${r.silentAfter}`)
    assert.ok(r.perSecond > 10 && r.perSecond < 12.5)
  })
}

test('the reduction keeps music level and removes what would fold back, over any chunk size', () => {
  const rate = 192000
  const level = hz => {
    const run = createDecimator(4), out = []
    const x = Float32Array.from({ length: 19200 }, (_, i) => Math.sin(2 * Math.PI * hz * i / rate))
    for (let i = 0; i < x.length; i += 333) out.push(...run(x.subarray(i, i + 333)))
    assert.equal(out.length, 4800)
    return Math.sqrt(out.slice(400).reduce((s, v) => s + v * v, 0) / 4400) * Math.SQRT2
  }
  assert.ok(Math.abs(level(100) - 1) < 0.02)
  assert.ok(Math.abs(level(10000) - 1) < 0.02)
  assert.ok(level(40000) < 0.02)
})
