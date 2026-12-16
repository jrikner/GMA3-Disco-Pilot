/**
 * The look library: every pool entry is tagged, suits enough genres and energies,
 * builds to commands Build may send, and old entries keep their cue numbers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'
import {
  BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, chooseSongIdentity, effectCue, moveSize, poolCue, sectionState,
} from '../src/engine/looks.js'
import {
  buildShowPlan, colourEntryColors, colourIndex, hslToRgbPercent, nearestNamedColor, parseScriptText, scriptToText,
} from '../src/ma3/showPlan.js'
import { scriptProblems } from '../src/ma3/clobber.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { GENRES } from '../src/ma3/commands.js'

const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/looks-baseline.json', import.meta.url)))
const BANDS = ['calm', 'medium', 'wild']
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const LAYERS = { colour: COLOUR_POOL, movement: MOVEMENT_POOL, dimmer: DIMMER_POOL, beam: BEAM_POOL }
// The layers grown so far (issues 112–116 one at a time).
const GROWN = ['colour', 'movement', 'dimmer', 'beam']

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

test('the full build stays at about 6,000 commands on the reference rig (about 8 minutes)', () => {
  // ~6,050 now. Each MAtricks variant costs (movement + dimmer forms) × ~20 commands, each form 9 × ~20.
  const n = commandsOf({ fixtureGroups: REFERENCE_RIG, show: { positionPreset: '2.1, 2.2, 2.3' } }).length
  assert.ok(n <= 6100, `${n} commands`)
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
  const plan = buildShowPlan({ fixtureGroups: REFERENCE_RIG })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const cue = cmds.indexOf(`Store Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'figure8', 'wings4')} /Overwrite`)
  const figure8 = plan.presets.find((p) => p.label === 'DP Figure of eight').ref
  assert.ok(cmds.slice(cue + 1, cue + 3).includes(`Assign MAtricks ${901 + MATRICKS_POOL.findIndex((m) => m.id === 'wings4')} At Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'figure8', 'wings4')} Part 0.1`))
  assert.ok(cmds.slice(cmds.lastIndexOf('ClearSelection', cue), cue).includes(`At Preset ${figure8}`))
  // the form itself is the app's own phaser preset
  const at = cmds.indexOf(`Store Preset ${figure8} /Universal /Overwrite /NoConfirmation`)
  const chunk = cmds.slice(cmds.lastIndexOf('ClearActive', at), at)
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

test('beam: each attribute only on groups whose fixture type has it, every entry sets them all', () => {
  const spot = { maGroupName: 'Spots', attributes: { pt: true, zoom: true, gobo: true, prism: true, iris: true, frost: true, frostOpen: { set: 1, low: true } } }
  const wash = { maGroupName: 'Wash', attributes: { pt: true, rgb: true, zoom: true } }
  const gobos = { maGroupName: 'Gobos', attributes: { pt: true, gobo: true } }
  const plan = buildShowPlan({ fixtureGroups: [spot, wash, gobos, pars] })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.deepEqual(scriptProblems(['Preview On', ...cmds.slice(1, -1), 'Preview Off']), [])
  // each beam entry is the app's own preset (global: per fixture type), referred to by the beam cue
  const chunks = {}
  BEAM_POOL.forEach((entry) => {
    const ref = plan.presets.find((p) => p.label === `DP ${entry.label}`).ref
    const i = cmds.indexOf(`Store Preset ${ref} /Global /Overwrite /NoConfirmation`)
    chunks[entry.id] = cmds.slice(cmds.lastIndexOf('ClearActive', i), i)
    const cue = cmds.indexOf(`Store Sequence ${plan.sequences.beam} Cue ${BEAM_POOL.indexOf(entry) + 1} /Overwrite`)
    assert.ok(cmds.slice(cmds.lastIndexOf('ClearSelection', cue), cue).includes(`At Preset ${ref}`), entry.id)
  })
  assert.equal(Object.keys(chunks).length, BEAM_POOL.length)
  /** attribute lines set while a group is selected */
  const byGroup = (chunk) => {
    const out = {}
    let current = null
    for (const c of chunk) {
      const g = c.match(/^Group "(.*)"$/)
      if (g) current = g[1]
      else if (c === 'ClearSelection') current = null
      else if (current && c.startsWith('Attribute')) (out[current] ??= []).push(c.match(/^Attribute "([^"]+)"/)[1])
    }
    return out
  }
  for (const entry of BEAM_POOL.slice(2)) {
    const set = byGroup(chunks[entry.id])
    assert.ok(!set.Pars, `${entry.id}: the pars have no beam attributes`)
    assert.deepEqual([...new Set(set.Gobos)], ['Gobo1'], `${entry.id}: only the gobo on a gobo-only group`)
    assert.ok(!set.Wash.some((a) => a !== 'Zoom'), `${entry.id}: zoom only on the wash`)
    assert.deepEqual([...new Set(set.Spots)].sort(), ['Frost1', 'Gobo1', 'Iris', 'Prism1', 'Zoom'], `${entry.id}: every attribute on the spot`)
  }
  assert.ok(chunks.prism.includes('Attribute "Prism1" At ChannelSet 2'))
  // iris is a percent of the aperture: 100 open, 0 smallest (read back on onPC 2.5.1.1)
  assert.ok(chunks.mid.includes('Attribute "Iris" At 100'), 'the default iris is open (100 = largest aperture)')
  assert.ok(chunks.pin.includes('Attribute "Iris" At 10'), 'the pinspot closes the iris most of the way')
  assert.ok(chunks['zoom-pulse'].includes('Attribute "Zoom" At SpeedMaster 1') && chunks['zoom-pulse'].includes('Step 2'))
  assert.equal(buildShowPlan({ fixtureGroups: [pars, { maGroupName: 'Gobos', attributes: { gobo: true } }] }).sequences.beam, 906, 'a gobo group alone has a beam layer')
})

test('beam: a gobo-only rig stores no empty zoom preset, and the engine asks only for beam cues the plan built', () => {
  const gobos = { maGroupName: 'Gobos', attributes: { gobo: true } }
  const plan = buildShowPlan({ fixtureGroups: [pars, gobos] })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.ok(!plan.beams.includes('tight') && !plan.beams.includes('wide') && plan.beams.includes('gobo'), plan.beams.join(' '))
  // verifyPart rejects a stored preset with no values: every store follows a group selection that set an attribute
  for (const [i, c] of cmds.entries()) {
    if (!c.startsWith('Store Preset ')) continue
    const chunk = cmds.slice(cmds.lastIndexOf('ClearActive', i), i)
    let selected = false, set = false
    for (const x of chunk) {
      if (/^Group "/.test(x)) selected = true
      else if (x === 'ClearSelection') selected = false
      else if (selected && /^Attribute /.test(x)) set = true
    }
    assert.ok(set, `${c} stores nothing`)
  }
  const stored = new Set(cmds.map((c) => c.match(/^Store Sequence (\d+) Cue (\d+)/)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`))
  // a song through build (tight), drop and breakdown (wide), over many seeds
  for (let seed = 1; seed < 30; seed++) {
    let t = 0
    const sent = []
    const script = [['verse', 8000], ['build', 16000], ['drop', 24000], ['breakdown', 32000], ['verse', Infinity]]
    let last = null
    const engine = createLightingEngine({
      send: (command) => sent.push(command), now: () => t, setTimer: () => null, clearTimer: () => {}, random: seeded(seed),
      createSections: () => ({ update: ({ nowMs }) => {
        const section = script.find(([, until]) => nowMs < until)[0]
        const changed = section !== last
        last = section
        return { section, changed, confidence: 1, buildProgress: section === 'build' ? 0.5 : 0, dropConfirmed: section === 'drop', dropStrength: section === 'drop' ? 1 : 0 }
      } }),
    })
    engine.configure({ plan, fallbackGenre: 'edm' })
    engine.start()
    for (; t < 40000; t += 100) engine.onFrame({ bpm: 120, rms: 0.2, energy: 0.3, isSilent: false })
    for (const c of sent) {
      const m = c.match(/^Goto Sequence (\d+) Cue (\d+)/)
      if (m) assert.ok(stored.has(`${m[1]}/${m[2]}`), `seed ${seed}: ${c} was not built`)
    }
  }
})

test('beam: a frost-only rig whose open value is unknown builds no beam layer and no empty beam preset', () => {
  const frosted = { maGroupName: 'Frosted', attributes: { frost: true } }
  const plan = buildShowPlan({ fixtureGroups: [pars, frosted] })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.equal(plan.sequences.beam, null)
  assert.deepEqual(plan.beams, [])
  assert.ok(!plan.presets.some((p) => BEAM_POOL.some((e) => p.label === `DP ${e.label}`)), 'no beam presets')
  assert.ok(!cmds.some((c) => /\/Global/.test(c) && c.startsWith('Store Preset ')), 'no Global preset stores')
  assert.ok(plan.warnings.some((w) => w.startsWith('No frost for Frosted')))
  const sent = []
  const engine = createLightingEngine({ send: (c) => sent.push(c), now: () => 0, setTimer: () => null, clearTimer: () => {}, random: seeded(1) })
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.start()
  assert.ok(!sent.some((c) => c.includes('Sequence null')), sent.join(' | '))
})

test('beam: drops and later verses wear the song\'s beam; builds stay tight and breakdowns wide where the table says', () => {
  const identity = chooseSongIdentity('edm', 0.9, null, seeded(9))
  assert.ok(BEAM_POOL.some((e) => e.id === identity.beam))
  assert.equal(sectionState(identity, 'edm', 'drop', 0, 8, 1).beam, identity.beam)
  assert.equal(sectionState(identity, 'edm', 'build', 0.5, 0, 1).beam, 'tight')
  assert.equal(sectionState(identity, 'edm', 'breakdown', 0, 0, 1).beam, 'wide')
})
