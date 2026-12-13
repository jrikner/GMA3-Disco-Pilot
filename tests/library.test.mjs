/**
 * The look library: every pool entry is tagged, suits enough genres and energies,
 * builds to commands Build may send, and old entries keep their cue numbers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'
import {
  BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, chooseSongIdentity, effectCue, moveSize, poolCue,
} from '../src/engine/looks.js'
import {
  buildShowPlan, colourEntryColors, colourIndex, hslToRgbPercent, nearestNamedColor, parseScriptText, scriptToText,
} from '../src/ma3/showPlan.js'
import { scriptProblems } from '../src/ma3/clobber.js'
import { GENRES } from '../src/ma3/commands.js'

const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/looks-baseline.json', import.meta.url)))
const BANDS = ['calm', 'medium', 'wild']
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const LAYERS = { colour: COLOUR_POOL, movement: MOVEMENT_POOL, dimmer: DIMMER_POOL, beam: BEAM_POOL }
// The layers grown so far (issues 112–116 one at a time).
const GROWN = ['colour', 'movement', 'dimmer']

const movers = { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } }
const pars = { maGroupName: 'Pars', attributes: { rgb: true } }
const wheel = { maGroupName: 'Spots', attributes: { pt: true, colorWheel: true } }
const commandsOf = (session) => parseScriptText(scriptToText(buildShowPlan(session).script))

/** The rig the build size is stated for: like the one the 1,845-command build ran on, plus a wash. */
export const REFERENCE_RIG = [movers, pars, { maGroupName: 'Wash', attributes: { pt: true, rgb: true } }]

test('old entries keep their ids and cue numbers', () => {
  for (const [id, cue] of Object.entries(baseline.colour)) assert.equal(poolCue(COLOUR_POOL, id), cue, id)
  for (const [id, cue] of Object.entries(baseline.beam)) assert.equal(poolCue(BEAM_POOL, id), cue, id)
  assert.deepEqual(MATRICKS_POOL.slice(0, baseline.matricks.length).map((m) => m.id), baseline.matricks)
  for (const [key, cue] of Object.entries(baseline.movement)) assert.equal(effectCue(MOVEMENT_POOL, ...key.split('/')), cue, key)
  for (const [key, cue] of Object.entries(baseline.dimmer)) assert.equal(effectCue(DIMMER_POOL, ...key.split('/')), cue, key)
})

test('the 24-cue layout still builds the same script, byte for byte', () => {
  const sessions = [
    { fixtureGroups: [movers, pars, wheel], show: { looks: 'cues' } },
    { fixtureGroups: [movers, pars, wheel], show: { looks: 'cues', colorMode: 'presets', colorPresets: { red: '4.1', blue: '4.2', white: '4.9', cyan: '4.3' }, positionPreset: '2.1, 2.2 2.3' } },
    { fixtureGroups: [pars], show: { looks: 'cues', buildPhasers: false } },
  ]
  const sha = sessions.map((s) => crypto.createHash('sha256').update(scriptToText(buildShowPlan(s).script)).digest('hex'))
  assert.deepEqual(sha, baseline.cuesScriptSha256)
})

test('every entry has a unique id, a label and valid genre and energy tags', () => {
  for (const [layer, pool] of [...Object.entries(LAYERS), ['matricks', MATRICKS_POOL]]) {
    const ids = pool.map((e) => e.id)
    assert.equal(new Set(ids).size, ids.length, layer)
    for (const e of pool) {
      assert.ok(e.label, `${layer} ${e.id}`)
      if (layer === 'matricks') continue
      assert.ok(e.genres.length && e.genres.every((g) => g === '*' || GENRES.includes(g)), `${layer} ${e.id} genres`)
      assert.ok(e.energy.length && e.energy.every((b) => BANDS.includes(b)), `${layer} ${e.id} energy`)
    }
  }
  assert.ok(MATRICKS_POOL.length <= 99, 'cue = entry*100 + variant leaves room for 99 variants')
})

test('every genre has at least four choices in every energy band of every layer', () => {
  for (const layer of GROWN) {
    const pool = LAYERS[layer]
    for (const genre of GENRES) {
      for (const band of BANDS) {
        const n = pool.filter((e) => (e.genres.includes('*') || e.genres.includes(genre)) && e.energy.includes(band)).length
        assert.ok(n >= 4, `${layer} ${genre} ${band}: ${n}`)
      }
    }
  }
})

test('colour: at least 8 entries per genre, no two alike per group in RGB or in presets mode', () => {
  const groups = 4
  for (const genre of GENRES) {
    const entries = COLOUR_POOL.filter((e) => e.genres.includes(genre))
    assert.ok(entries.length >= 8, `${genre}: ${entries.length}`)
    for (const [mode, look] of [['rgb', (c) => hslToRgbPercent(c).join('/')], ['presets', (c) => nearestNamedColor(c).key]]) { // presets: every named colour mapped
      const seen = new Map()
      for (const e of entries) {
        const colours = colourEntryColors(e)
        const sig = Array.from({ length: groups }, (_, i) => look(colours[colourIndex(e.layout, i, groups, colours.length)])).join(' ')
        assert.ok(!seen.has(sig), `${genre} ${mode}: ${e.id} looks like ${seen.get(sig)} (${sig})`)
        seen.set(sig, e.id)
      }
    }
  }
})

test('layered builds pass the clobber check and have no ClearAll', () => {
  const sessions = [
    { fixtureGroups: REFERENCE_RIG },
    { fixtureGroups: [movers, pars, wheel], show: { colorMode: 'presets', colorPresets: { red: '4.1', white: '4.9' }, positionPreset: '2.1, 2.2' } },
    { fixtureGroups: [pars] },
    { fixtureGroups: [pars], show: { buildPhasers: false } },
  ]
  for (const session of sessions) {
    const commands = commandsOf(session)
    assert.deepEqual(scriptProblems(commands), [])
    assert.ok(!commands.some((c) => /ClearAll/i.test(c)))
  }
})

test('the full build stays under about 6,000 commands on the reference rig', () => {
  const n = commandsOf({ fixtureGroups: REFERENCE_RIG, show: { positionPreset: '2.1, 2.2, 2.3' } }).length
  assert.ok(n <= 6000, `${n} commands`)
})

test('movement: at least 12 forms, each on every MAtricks arrangement, inside the safe range', () => {
  assert.ok(MOVEMENT_POOL.length >= 12)
  assert.ok(MOVEMENT_POOL.length * MATRICKS_POOL.length >= 70)
  for (const id of ['spread', 'wings2', 'wings4', 'blocks2', 'groups2', 'half']) assert.ok(MATRICKS_POOL.some((m) => m.id === id), id)
  for (const e of MOVEMENT_POOL) {
    assert.ok(moveSize(e) <= 1, `${e.id} stays inside SAFE_MOVE`)
    if (moveSize(e) > 0.75) assert.deepEqual(e.energy, ['wild'], `${e.id} is wide, so wild only`)
  }
  // new forms set both axes in every step, so nothing tracks in from the form before
  for (const e of MOVEMENT_POOL.slice(5)) for (const step of e.steps) assert.deepEqual(Object.keys(step).sort(), ['Pan', 'Tilt'], e.id)
})

test('movement: a genre with a small effect size gets small forms', () => {
  const rng = seeded(4)
  for (let i = 0; i < 30; i++) {
    const id = chooseSongIdentity('corporate', 0.05, null, rng, { size: 0.15 })
    assert.ok(moveSize(MOVEMENT_POOL.find((e) => e.id === id.movement)) <= 0.3, id.movement)
  }
})

test('movement: a 4-step form is stored with all four steps and its measure on both axes', () => {
  const cmds = commandsOf({ fixtureGroups: REFERENCE_RIG })
  const at = cmds.indexOf(`Store Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'figure8', 'wings4')} /Overwrite`)
  const chunk = cmds.slice(cmds.lastIndexOf('ClearActive', at), at)
  assert.ok(chunk.includes(`MAtricks ${901 + MATRICKS_POOL.findIndex((m) => m.id === 'wings4')}`))
  for (const line of ['Step 2', 'Step 3', 'Step 4', 'Attribute "Pan" At Measure 2', 'Attribute "Tilt" At Measure 2', 'Attribute "Tilt" At Relative 10']) assert.ok(chunk.includes(line), line)
  assert.equal(chunk.at(-1), 'Step 1')
})

test('dimmer: at least 10 effects on the beat master at musical rates; the hit outranks them all', () => {
  assert.ok(DIMMER_POOL.length >= 10)
  for (const e of DIMMER_POOL) {
    assert.ok([0.5, 1, 2, 4, 8, 16].includes(e.measure), `${e.id}: measure ${e.measure}`)
    assert.ok(e.steps.every((step) => Object.keys(step).join() === 'Dimmer' && step.Dimmer >= 0 && step.Dimmer <= 100), e.id)
  }
  const plan = buildShowPlan({ fixtureGroups: REFERENCE_RIG })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const priority = (seq) => cmds.filter((c) => c.startsWith(`Set Sequence ${seq} Property "Priority"`))
  assert.deepEqual(priority(plan.sequences.dimmer), [], 'effects keep the default priority')
  assert.deepEqual(priority(plan.sequences.hit), [`Set Sequence ${plan.sequences.hit} Property "Priority" "High"`])
  const dimmerStores = cmds.filter((c) => c.startsWith(`Store Sequence ${plan.sequences.dimmer} Cue`))
  assert.equal(dimmerStores.length, DIMMER_POOL.length * MATRICKS_POOL.length)
  assert.ok(!cmds.some((c) => /At SpeedMaster (?!1$)/.test(c) && c.startsWith('Attribute "Dimmer"')), 'every dimmer effect follows the beat master')
})
