import test from 'node:test'
import assert from 'node:assert/strict'
import { feedBPMDetector, startOfflineBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'

const RATE = 44100
function play(parts) {
  const frames = []
  let fed = 0, from = 0
  startOfflineBPMDetector(RATE, f => frames.push({ t: fed / RATE, bpm: f.bpm, confidence: f.tempoConfidence }))
  for (const [seconds, bpm] of parts) {
    const period = bpm && 60 * RATE / bpm
    for (; fed < from + seconds * RATE; fed += 1024) feedBPMDetector(Float32Array.from({ length: 1024 }, (_, i) => {
      if (!period) return 0
      const at = (fed - from + i) % period
      return Math.sin(2 * Math.PI * 60 * at / RATE) * Math.exp(-at / (RATE * 0.05)) * 0.8
    }))
    from = fed
  }
  stopBPMDetector()
  return t => frames.findLast(f => f.t <= t)
}
test('after a long silence the old tempo is unknown until the next song has been heard', () => {
  const at = play([[14, 128], [8, 0], [16, 100]])
  assert.equal(at(13).bpm, 128)
  assert.ok(at(13).confidence > 0)
  assert.equal(at(21).confidence, 0)
  assert.equal(at(25).confidence, 0, 'not the old song with confidence')
  assert.equal(at(37).bpm, 100)
  assert.ok(at(37).confidence > 0)
})
test('a short stop keeps the tempo', () => {
  const at = play([[14, 128], [3, 0], [2, 128]])
  assert.equal(at(16.9).bpm, 128)
  assert.ok(at(16.9).confidence > 0)
})
test('the engine keeps its speed while the next song has no tempo yet', async () => {
  const { createLightingEngine } = await import('../src/engine/lightingEngine.js')
  let ms = 0
  const sent = []
  const engine = createLightingEngine({ send: c => sent.push(c), now: () => ms, setTimer: () => 0, clearTimer() {} })
  engine.configure({ plan: { mode: 'layers', sequences: { base: 901 }, matricks: {}, speedMasters: { beat: 1 } }, fallbackGenre: 'edm' })
  engine.start()
  const feed = (bpm, tempoConfidence, seconds) => { for (let i = 0; i < seconds * 10; i++) { ms += 100
    engine.onFrame({ bpm, tempoConfidence, energy: 0.1, rms: 0.1, lowBandEnergy: 0.1, isOnset: i % 5 === 0, isSilent: false }) } }
  feed(140, 0.8, 5)
  assert.equal(engine.getState().bpm, 140)
  feed(120, 0, 9)
  assert.equal(engine.getState().bpm, 140)
})
