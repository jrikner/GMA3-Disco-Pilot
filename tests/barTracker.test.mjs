// Synthetic click pattern: a click on every beat, the level stepping every 8 bars,
// and the stream starting on beat 3 so the first beat heard is NOT the one.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createBarTracker } from '../src/audio/barTracker.js'

test('finds the beat, the downbeat and the 8-bar phrase from clicks and level steps', () => {
  const hopSeconds = 512 / 44100, bpm = 126
  const beat = 60 / bpm / hopSeconds // hops
  const lead = 2 // beats heard before the first downbeat
  const tracker = createBarTracker({ hopSeconds })
  const beats = []
  for (let hop = 0; hop * hopSeconds < 150; hop++) {
    const pos = hop / beat + 0.37 // beats since an arbitrary start, off the hop grid
    const sinceOne = pos - lead // beats since the first downbeat
    const onset = pos - Math.floor(pos) < 1 / beat ? 1 : 0
    const level = Math.floor(sinceOne / 32) % 2 === 0 ? 1 : 3 // section change every 8 bars
    const event = tracker.push(onset, level, bpm)
    if (event) beats.push({ ...event, truth: sinceOne, t: hop * hopSeconds })
  }
  const settled = beats.filter((b) => b.t > 60)
  // on the beat: the true position is within a tenth of a beat of a whole number
  const offBeat = settled.filter((b) => Math.abs(b.truth - Math.round(b.truth)) > 0.1)
  assert.ok(offBeat.length <= settled.length * 0.05, `${offBeat.length}/${settled.length} beats off the grid`)
  const ones = settled.filter((b) => b.beatInBar === 1)
  const rightOnes = ones.filter((b) => ((Math.round(b.truth) % 4) + 4) % 4 === 0)
  assert.ok(rightOnes.length >= ones.length * 0.95, `downbeat right on ${rightOnes.length}/${ones.length} bars`)
  const phrases = settled.filter((b) => b.phrase >= 8)
  assert.ok(phrases.length >= 4)
  const rightPhrases = phrases.filter((b) => ((Math.round(b.truth) % 32) + 32) % 32 === 0)
  assert.ok(rightPhrases.length >= phrases.length * 0.95, `phrase right on ${rightPhrases.length}/${phrases.length}`)
  assert.ok(tracker.confidence > 0.3)
})

test('says nothing without a tempo', () => {
  const tracker = createBarTracker({ hopSeconds: 0.0116 })
  for (let i = 0; i < 500; i++) assert.equal(tracker.push(1, 1, null), null)
  assert.equal(tracker.position, null)
})
