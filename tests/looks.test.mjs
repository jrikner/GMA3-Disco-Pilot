import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, SECTION_TABLE,
  chooseSongIdentity, effectCue, nextMatricks, sectionState,
} from '../src/engine/looks.js'
import { createSongChangeDetector, SILENCE_MS, TEMPO_HOLD_MS } from '../src/engine/songChange.js'
import { GENRES } from '../src/ma3/commands.js'

const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

test('pools are plain data with unique ids', () => {
  for (const pool of [COLOUR_POOL, MOVEMENT_POOL, DIMMER_POOL, BEAM_POOL, MATRICKS_POOL]) {
    const ids = pool.map((e) => e.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const e of pool) assert.ok(e.label, e.id)
  }
  assert.ok(MATRICKS_POOL.length <= 99, 'cue = entry*100 + variant leaves room for 99 variants')
  assert.equal(effectCue(MOVEMENT_POOL, 'pan', 'unison'), 202)
})

test('200 song changes never repeat the palette or the form back to back', () => {
  const rng = seeded(11)
  let previous = null
  const seen = new Set()
  for (let i = 0; i < 200; i++) {
    const genre = GENRES[Math.floor(rng() * GENRES.length)]
    const next = chooseSongIdentity(genre, rng(), previous, rng, { positions: 3 })
    if (previous) {
      assert.notEqual(next.colour, previous.colour, `song ${i}`)
      assert.notEqual(next.movement, previous.movement, `song ${i}`)
      assert.notEqual(next.position, previous.position, `song ${i}`)
    }
    seen.add(`${next.colour}/${next.movement}/${next.position}`)
    previous = next
  }
  assert.ok(seen.size > 50, `${seen.size} distinct identities`)
})

test('identity follows genre: a genre gets its own palettes', () => {
  const rng = seeded(5)
  for (let i = 0; i < 20; i++) {
    const id = chooseSongIdentity('techno', 0.8, null, rng)
    assert.ok(COLOUR_POOL.find((c) => c.id === id.colour).genres.includes('techno'))
    assert.equal(id.position, null, 'no position layer without positions')
  }
})

test('section table: every genre has the four sections', () => {
  for (const genre of GENRES) {
    for (const section of ['verse', 'build', 'drop', 'breakdown']) assert.ok(SECTION_TABLE[genre][section], `${genre} ${section}`)
    assert.ok(Array.isArray(SECTION_TABLE[genre].verse), `${genre} verse steps up with the drops`)
  }
})

test('breakdown: no movement, no strobe, at most a slow dimmer effect', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(1))
  for (const genre of [...GENRES, 'unknown']) {
    const s = sectionState(identity, genre, 'breakdown', 0, 0)
    assert.equal(s.movement, null, genre)
    assert.equal(s.strobe, false, genre)
    if (s.dimmer) assert.equal(s.dimmer.effect, 'breathe', genre)
  }
})

test('build: rate and intensity rise monotonically with buildProgress, peak at the end', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(1))
  let last = { move: 0, dim: 0, level: 0 }
  for (let p = 0; p <= 1.0001; p += 0.05) {
    const s = sectionState(identity, 'edm', 'build', p, 0)
    assert.ok(s.movement.rate >= last.move && s.dimmer.rate >= last.dim && s.dimmer.intensity >= last.level, `p=${p}`)
    last = { move: s.movement.rate, dim: s.dimmer.rate, level: s.dimmer.intensity }
  }
  assert.deepEqual(last, { move: 2, dim: 2, level: 100 })
  assert.equal(sectionState(identity, 'edm', 'build', 0, 0).movement.rate, 1)
  assert.ok(sectionState(identity, 'edm', 'build', 0.85, 0).movement.rate < 2, 'the peak waits for the end of the build')
})

test('drop: EDM strobes for the first 4 bars and keeps moving; pop never strobes', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(1))
  for (const bar of [0, 1, 2, 3.9]) assert.equal(sectionState(identity, 'edm', 'drop', 0, bar).strobe, true, `bar ${bar}`)
  for (const bar of [4, 5, 16]) {
    const s = sectionState(identity, 'edm', 'drop', 0, bar)
    assert.equal(s.strobe, false, `bar ${bar}`)
    assert.ok(s.movement, `moving at bar ${bar}`)
  }
  for (const genre of ['pop', 'hiphop', 'latin', 'unknown']) {
    assert.equal(sectionState(identity, genre, 'drop', 0, 0).strobe, false, genre)
  }
  // palette and form never come from the section
  const states = ['verse', 'build', 'drop', 'breakdown', null].map((sec) => sectionState(identity, 'edm', sec, 0.5, 0))
  assert.ok(states.every((s) => s.colour === identity.colour && s.position === identity.position))
  assert.ok(states.every((s) => !s.movement || s.movement.form === identity.movement))
})

test('verses step up through the song: still before the first drop, never as hard as a drop', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(1))
  const rate = (s) => s.movement?.rate ?? 0
  const level = (s) => s.dimmer?.intensity ?? 0
  for (const genre of GENRES) {
    const first = sectionState(identity, genre, 'verse', 0, 0, 0)
    const later = sectionState(identity, genre, 'verse', 0, 0, 1)
    const drop = sectionState(identity, genre, 'drop', 0, 8, 1)
    assert.ok(rate(first) <= rate(later), `${genre}: no faster movement before the first drop`)
    assert.ok(level(first) <= level(later) && rate(first) + level(first) < rate(later) + level(later), `${genre}: the later verse is busier`)
    assert.ok(level(first) <= 40 && !first.strobe, `${genre}: the first verse is nearly still`)
    for (const verse of [first, later]) {
      assert.ok(rate(drop) >= rate(verse) && level(drop) >= level(verse), `${genre}: the drop is at least the verse`)
      assert.ok(rate(drop) + level(drop) > rate(verse) + level(verse), `${genre}: the drop is above the verse`)
    }
    assert.deepEqual(sectionState(identity, genre, 'verse', 0, 0, 5), later, `${genre}: every verse after the first drop`)
  }
  assert.deepEqual(sectionState(identity, 'edm', 'verse'), sectionState(identity, 'edm', 'verse', 0, 0, 1), 'left out: the verse after a drop')
})

test('movement is musical: no verse faster than a cycle per 2 bars, every form at least 2 master beats a cycle', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(1))
  for (const genre of GENRES) {
    for (const drops of [0, 1]) {
      const verse = sectionState(identity, genre, 'verse', 0, 0, drops)
      assert.ok((verse.movement?.rate ?? 0) <= 1, `${genre} verse ${drops}`)
    }
    const drop = sectionState(identity, genre, 'drop', 0, 8, 1)
    assert.ok((drop.movement?.rate ?? 0) <= 2, `${genre} drop: at most a cycle per bar`)
  }
  for (const e of MOVEMENT_POOL) assert.ok((e.measure ?? e.steps.length) >= 2, `${e.id}: ${e.measure ?? e.steps.length} master beats`)
})

test('MAtricks: never the same variant twice in a row', () => {
  const rng = seeded(2)
  let current = null
  for (let i = 0; i < 100; i++) {
    const next = nextMatricks(current, rng)
    assert.notEqual(next, current)
    current = next
  }
})

test('song change: a tempo jump that holds, a long silence, a genre change; not wobble or octave errors', () => {
  const d = createSongChangeDetector()
  let t = 0
  const run = (ms, frame) => {
    const out = []
    for (const end = t + ms; t < end; t += 100) {
      const r = d.update({ nowMs: t, genre: 'edm', ...frame(t) })
      if (r.changed) out.push(r.reason)
    }
    return out
  }
  assert.deepEqual(run(30000, (ms) => ({ bpm: 128 + 3 * Math.sin(ms / 700) })), [], 'wobble')
  assert.deepEqual(run(10000, () => ({ bpm: 64 })), [], 'half tempo is the same song')
  assert.deepEqual(run(TEMPO_HOLD_MS - 500, () => ({ bpm: 140 })), [], 'a short jump is not a song')
  assert.deepEqual(run(10000, () => ({ bpm: 128 })), [])
  assert.deepEqual(run(10000, () => ({ bpm: 140 })), ['tempo'])
  assert.deepEqual(run(SILENCE_MS - 500, () => ({ bpm: 140, isSilent: true })), [])
  assert.deepEqual(run(1000, () => ({ bpm: 140 })), [], 'a short gap is not a song')
  assert.deepEqual(run(SILENCE_MS + 500, () => ({ bpm: 140, isSilent: true })), [], 'silence itself changes nothing')
  assert.deepEqual(run(1000, () => ({ bpm: 140 })), ['silence'], 'the next sound is a new song')
  assert.deepEqual(d.update({ nowMs: t, bpm: 140, genre: 'pop' }).reason, 'genre')
})
