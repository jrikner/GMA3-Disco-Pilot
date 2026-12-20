/**
 * Real audio through the engine: the 125 BPM reference recording is fed through the
 * live tempo detector into the engine, which hears drops from the section detector only.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {detectorFrames,expectedDropTimesSec} from './dropReference.mjs'
import { inferFallbackGenreFromBpm } from '../src/audio/genreHeuristics.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { logShowEvent } from '../src/engine/show.js'
import { getLog } from '../src/osc/client.js'

const frames = detectorFrames()
const plan = buildShowPlan({ fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true } }] })

/** Run the recording through an engine; `genreAt(t, bpm)` plays the genre detector. */
function play({ fallbackGenre, genreAt = () => null }) {
  let now = 0
  const hits = [], strobes = []
  const events = []
  const engine = createLightingEngine({
    send: (command, action) => {
      if (action === 'on:hit') hits.push(now / 1000)
      if (action === 'on:strobe') strobes.push(now / 1000)
    },
    now: () => now,
    setTimer: () => null,
    clearTimer: () => {},
    onEvent: (event) => events.push({ ...event, t: now / 1000 }),
  })
  engine.configure({ plan, fallbackGenre })
  engine.start()
  for (const { t, frame } of frames) {
    now = t * 1000
    const genre = genreAt(t, frame.bpm)
    if (genre) engine.onGenre(genre)
    engine.onFrame(frame)
  }
  return { hits, strobes, drops: events.filter((e) => e.type === 'drop'), genre: engine.getState().genre }
}

test('drops the section detector does not confirm neither hit nor strobe (edm, reference recording)', () => {
  assert.ok(expectedDropTimesSec.length >= 3)
  const { hits, strobes, drops } = play({ fallbackGenre: 'edm' })
  assert.deepEqual(hits, [], `hits at ${hits.map((t) => t.toFixed(1))}`)
  assert.deepEqual(strobes, [])
  assert.deepEqual(drops, [])
})

test('genre "unknown" keeps the look and genre on stage', () => {
  // The detector saying "unknown" never changes the stage genre.
  assert.equal(play({ fallbackGenre: 'edm', genreAt: () => 'unknown' }).genre, 'edm')
  assert.equal(play({ fallbackGenre: 'latin', genreAt: () => 'unknown' }).genre, 'latin')
})

test('tempo-only genre fallback: 125 BPM maps to edm, which allows drops', () => {
  // Without the genre model, genre follows tempo: >=126 techno, 108-125 edm,
  // 72-102 hiphop, anything else unknown.
  assert.equal(inferFallbackGenreFromBpm(125), 'edm')
  assert.equal(inferFallbackGenreFromBpm(130), 'techno')
  assert.equal(inferFallbackGenreFromBpm(95), 'hiphop')
  const { genre } = play({ fallbackGenre: 'latin', genreAt: (t, bpm) => (t > 3 ? inferFallbackGenreFromBpm(bpm) : null) })
  assert.equal(genre, 'edm')
})

test('each automatic drop gets its own line in the app log', () => {
  logShowEvent({ type: 'drop', auto: true, bpm: 125 })
  logShowEvent({ type: 'drop', auto: false, bpm: 125 })
  logShowEvent({ type: 'look', genre: 'edm', variant: 0 })
  const lines = getLog().filter((entry) => /drop/i.test(entry.command))
  assert.equal(lines.length, 1)
  assert.match(lines[0].command, /^Automatic drop at 125 BPM$/)
})
