import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeFrame } from '../src/djlink/mergeFrame.js'
import { frameStep } from '../src/dashboard/frameStep.js'

test('absent and stale link preserve the complete audio frame by identity', () => {
  const audio = Object.freeze({ bpm: 115, beatInBar: 4, tempoConfidence: 0.3 })
  const live = { bpm: 120, at: 0, number: 1, multiplier: 1, nextBeatMs: 500, beatInBar: 2 }
  assert.equal(mergeFrame(audio), audio)
  assert.equal(mergeFrame(audio, { live }, 1000), audio)
  const merged = mergeFrame(audio, { live }, 25)
  assert.equal(merged.source, 'link')
  assert.equal(merged.bpm, 120)
  assert.equal(merged.tempoConfidence, 1)
  assert.equal(merged.beatInBar, 2)
  const pitched = mergeFrame(audio, { live: { ...live, multiplier: 2 } }, 25)
  assert.equal(pitched.bpm, 240)
  assert.equal(pitched.nextBeatMs, 250)
  frameStep(pitched, {
    pipeline: { onFrame: bpm => assert.equal(bpm, 115) },
    engine: { onFrame: frame => assert.equal(frame.audioFrame, audio) },
  })
})
