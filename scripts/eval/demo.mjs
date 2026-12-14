/**
 * Demo data:  node scripts/eval/demo.mjs  → <eval dir>/demo.json, shown by demo.html (serve.mjs, /demo).
 * Runs the app's real look chooser and section table over each track's live-detected sections,
 * with the engine's drop rule: a confirmed drop (out of a build) is the drop row; an unconfirmed one
 * plays the genre's strongest verse row, no strobe, and does not count as a drop for the verses.
 * ponytail: build progress is the fraction of the detected build segment (known only in hindsight);
 * the app uses the detector's causal buildProgress. Good enough to watch, not a measurement.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DIR } from './analyze.mjs'
import { COLOUR_POOL, MOVEMENT_POOL, DIMMER_POOL, MATRICKS_POOL, STROBE, FADE_BEATS, chooseSongIdentity, nextMatricks, sectionState } from '../../src/engine/looks.js'
import { colourEntryColors } from '../../src/ma3/showPlan.js'

const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f)))
const rngFrom = (seed) => () => { // mulberry32: the same show every run
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const byId = (pool, id) => pool.find((e) => e.id === id) ?? null
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

const labels = read('labels.json').tracks
const rng = rngFrom(7)
let previous = null
const tracks = read('index.json').map(({ id, name }) => {
  const a = read(`analysis/${id}.json`)
  const label = labels[id] ?? {}
  const genre = label.genre ?? 'pop'
  const identity = chooseSongIdentity(genre, 0.7, previous, rng, { positions: 0 })
  previous = identity
  let drops = 0
  let matricks = 'spread'
  const confirmedAt = new Set((a.live.dropInfo ?? []).filter((d) => d.dropConfirmed === true).map((d) => d.t))
  const sections = a.live.sections.map((s, i, all) => {
    if (i) matricks = nextMatricks(matricks, rng, [matricks])
    const unsure = s.section === 'drop' && !confirmedAt.has(s.t)
    const dropsSoFar = unsure ? Infinity : drops
    if (s.section === 'drop' && !unsure) drops++
    const state = (p, bars) => sectionState(identity, genre, unsure ? 'verse' : s.section, p, bars, dropsSoFar)
    let strobeBars = 0
    while (strobeBars < 16 && state(0, strobeBars).strobe) strobeBars++
    return {
      t: s.t,
      end: all[i + 1]?.t ?? a.duration,
      section: s.section,
      unsure,
      matricks,
      strobeBars,
      ramp: Array.from({ length: 11 }, (_, k) => state(k / 10, 99)), // build: by progress; others: all equal
      strobe: strobeBars > 0,
    }
  })
  return {
    id, name, genre, duration: a.duration, dt: a.dt, rms: a.rms, low: a.low,
    bpm: label.bpm || median(a.live.bpm.filter(Boolean)) || 120,
    identity: {
      colour: byId(COLOUR_POOL, identity.colour)?.label, colors: colourEntryColors(byId(COLOUR_POOL, identity.colour)),
      movement: byId(MOVEMENT_POOL, identity.movement), dimmer: byId(DIMMER_POOL, identity.dimmer),
    },
    sections,
    drops: a.live.drops.map((t) => ({ t, confirmed: confirmedAt.has(t) })),
    marks: label.reviewed ? label.markers : null,
  }
})
fs.writeFileSync(path.join(DIR, 'demo.json'), JSON.stringify({ tracks, matricks: MATRICKS_POOL, dimmers: DIMMER_POOL, strobe: STROBE, fadeBeats: FADE_BEATS }))
console.log(`demo.json: ${tracks.length} tracks`)
