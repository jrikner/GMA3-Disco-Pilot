import test from 'node:test'
import assert from 'node:assert/strict'
import { liveChanges } from '../src/dashboard/liveChanges.js'
import { DEFAULT_PERFORMANCE, mergePerformance } from '../src/engine/performance.js'

const none = { disabledPhasers: {} }
test('live changes list only what differs from the saved setup, and each reset puts it back', () => {
  const saved = { trims: { energy: 60 }, locks: { colour: true }, type: 'dj' }
  const was = mergePerformance(DEFAULT_PERFORMANCE, saved)
  assert.deepEqual(liveChanges({ performance: was, phase: null }, saved, none, true, []), [])
  const now = mergePerformance(was, { type: 'band', trims: { energy: 85, density: 20 }, locks: { colour: false, beam: true },
    noStrobe: true, strobeHz: 4, restraint: 'high', energy: 'aggressive', fades: { drop: 9 }, phrase: 8 })
  const list = liveChanges({ performance: now, phase: 3, colourChoice: 'x' }, saved,
    { lockedGenre: 'rock', manualBpm: 128, disabledPhasers: { strobe: true, beam: false } }, false, [{ key: 'strobe', label: 'Strobe' }])
  assert.deepEqual(list.map(c => c.label), ['Phase Peak', 'Genre locked to Rock', 'Manual tempo 128', 'Type Band', 'Energy 85%', 'Density 20%',
    'Response aggressive', 'Restraint high', 'Automatic strobe off', 'Strobe limit 4 per second', 'Colour unlocked', 'Beam locked',
    'Phrase length changed', 'Fade times changed', 'Colour chosen by hand', 'Strobe muted', 'Automatic drops off'])
  let back = now
  for (const { reset } of list) if (typeof reset === 'object' && !reset.mute) back = mergePerformance(back, reset)
  assert.deepEqual(back, was)
})
test('a setup without saved performance compares with the defaults', () => {
  assert.deepEqual(liveChanges({ performance: DEFAULT_PERFORMANCE, phase: null }, undefined, none, true, []), [])
})
