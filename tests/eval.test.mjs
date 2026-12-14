// The scorer itself, on generated analysis and labels in a temp folder (no audio, nothing local).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-eval-'))
process.env.DP_EVAL_DIR = dir
process.env.DP_EVAL_HOLDOUT = '02'
const { scoreTrack, main } = await import('../scripts/eval/score.mjs')

const dt = 0.1
const analysis = (bpm) => ({
  dt, duration: 60, live: { bpm: Array(600).fill(bpm), drops: [30.4], sections: [{ t: 0, section: 'verse' }, { t: 30.4, section: 'drop' }], bars: [30.1], phrases: [29] },
})
const label = (bpm, genre) => ({ reviewed: true, bpm, genre, markers: [{ t: 0, section: 'verse' }, { t: 20, section: 'build' }, { t: 30, section: 'drop' }] })

test('scoreTrack: exact tempo, a drop inside the window, section seconds', () => {
  const r = scoreTrack(label(128, 'edm'), analysis(128))
  assert.equal(r.tempo.onTarget, 1)
  assert.equal(r.tempo.rightOctave, true)
  assert.deepEqual([r.drops.wanted, r.drops.hit, r.drops.extra], [1, 1, 0])
  // the labels are rough: a drop a bar off (1.875 s at 128) still counts loosely, and the bar
  // either side of the boundaries at 20 s and 30 s is left out of the loose section table
  const late = scoreTrack(label(128, 'edm'), { ...analysis(128), live: { ...analysis(128).live, drops: [31.8] } })
  assert.deepEqual([late.drops.hit, late.drops.loose.hit, late.drops.loose.extra], [0, 1, 0])
  assert.ok(Math.abs(r.confusionLoose.build.verse - (10 - 2 * 1.875)) < 0.3)
  assert.ok(r.confusionLoose.drop.verse < 0.01 && r.confusion.drop.verse > 0.3)
  assert.ok(Math.abs(r.confusion.build.verse - 10) < 0.2) // the build is never called
  assert.ok(Math.abs(r.confusion.drop.drop - 29.6) < 0.2)
  // of the two section starts after 15 s, the drop at 30 s is within a beat of the bar start at 30.1
  // and within a bar of the phrase boundary at 29; the build at 20 s is near neither
  assert.deepEqual(r.bars, { starts: 2, onBar: 1, onPhrase: 1 })
})

test('scoreTrack: half tempo is wrong exactly, right octave-tolerantly', () => {
  const r = scoreTrack(label(128, 'edm'), analysis(64))
  assert.equal(r.tempo.onTarget, 0)
  assert.equal(r.tempo.octave, true)
  assert.equal(r.tempo.onTargetOctave, 1)
})

test('--tune leaves the hold-out out; --holdout prints the summary only', () => {
  fs.mkdirSync(path.join(dir, 'analysis'))
  fs.writeFileSync(path.join(dir, 'labels.json'), JSON.stringify({ tracks: { '01': label(128, 'edm'), '02': label(90, 'hiphop') } }))
  fs.writeFileSync(path.join(dir, 'analysis', '01.json'), JSON.stringify(analysis(128)))
  fs.writeFileSync(path.join(dir, 'analysis', '02.json'), JSON.stringify(analysis(120)))
  const run = (flag) => { const lines = []; const log = console.log; console.log = (...a) => lines.push(a.join(' ')); try { main([flag]) } finally { console.log = log } return lines.join('\n') }
  const tune = run('--tune')
  assert.match(tune, /^1 tracks \(tune\)/)
  assert.match(tune, /right on 1\/1 tracks/)
  assert.match(tune, /edm \(1\)/)
  assert.doesNotMatch(tune, /hiphop/)
  const held = run('--holdout')
  assert.match(held, /right on 0\/1 tracks/)
  assert.doesNotMatch(held, /hiphop|vs 90/)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'results', 'holdout.json'), 'utf8'))), ['summary'])
  fs.rmSync(dir, { recursive: true })
})
