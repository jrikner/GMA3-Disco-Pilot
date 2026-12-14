import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { buildPatch, recommend } from '../src/ma3/recommend.js'
import { rehearsalScene } from '../src/engine/composition.js'
import { COLOUR_POOL, poolCue } from '../src/engine/looks.js'

const fixture = (maGroupName, attributes = { pt: true, zoom: true, rgb: true, dimmer: true }) => ({ maGroupName, attributes })
const stage = (roles, options = {}) => ({
  picture: 'DJ frame',
  groups: Object.fromEntries(Object.entries(roles).map(([name, role], i) =>
    [name, { roles: [role], position: { x: 50, y: i } }])),
  ...options,
})
const rig = (roles, options, show) => ({
  fixtureGroups: Object.keys(roles).map(name => fixture(name)),
  show: { positionPreset: '2.1', stageProgram: stage(roles, options), ...show },
})
const commands = plan => parseScriptText(scriptToText(plan.script))
function cue(plan, layer, n) {
  const script = commands(plan)
  const at = script.indexOf('Store Sequence ' + plan.sequences[layer] + ' Cue ' + n + ' /Overwrite')
  assert.ok(at > 0, layer + ' cue ' + n)
  return script.slice(script.lastIndexOf('ClearSelection', at) + 1, at)
}
const colour = (plan, id) => cue(plan, 'colour', poolCue(COLOUR_POOL, id))
const preset = (plan, name) => 'At Preset ' + plan.presets.find(p => p.label === 'DP RGB ' + name + ' mix').ref

test('DJ frame excludes artist, audience, effects, unplaced and non-frame fixtures from every store and Preview cleanup', () => {
  const session = rig({ DJ: 'artist key', Wall: 'backlight', Floor: 'audience', Jets: 'special effects', L: 'left', R: 'right' })
  session.fixtureGroups.push(fixture('Unknown'))
  const plan = buildShowPlan(session)
  assert.equal(plan.restricted, true)
  assert.deepEqual(plan.groups, ['L', 'R'])
  const refs = commands(plan).filter(c => /^(Off )?Group /.test(c))
  assert.ok(refs.length > 100)
  assert.ok(refs.every(c => /^(Off )?Group "[LR]"$/.test(c)))
  for (const [layer, n] of [['hit', 1], ['strobe', 1], ['movement', 102], ['dimmer', 102], ['base', 1], ['beam', 1], ['position', 1]]) {
    const lines = cue(plan, layer, n)
    assert.ok(lines.includes('Group "L"') && lines.includes('Group "R"'), layer)
    if (layer === 'hit') assert.ok(!lines.some(c => c.startsWith('At Preset 4.')))
  }
  const changedDraft = { ...session, performance: { stage: stage({ L: 'audience' }) } }
  assert.deepEqual(buildShowPlan(changedDraft).script, plan.script)
})

test('band backlight picture allocates 60/30/10, changes dominant with cue and keeps artist key independent', () => {
  const roles = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['Wash' + i, 'backlight']))
  const session = rig({ Singer: 'artist key', ...roles }, { picture: 'Silhouette' })
  const plan = buildShowPlan(session)
  assert.deepEqual(plan.groups, Object.keys(roles))
  const ratios = id => ['0/17/100', '100/50/0', '0/92/100'].map(name =>
    colour(plan, id).filter(c => c === preset(plan, name)).length)
  assert.deepEqual(ratios('deep-blue'), [6, 3, 1])
  assert.deepEqual(ratios('amber'), [3, 6, 1])
  assert.notEqual(plan.colourSignatures['deep-blue'], plan.colourSignatures.amber)
  session.show.stageProgram.groups.Wash9.weight = 10
  const weighted = buildShowPlan(session)
  assert.equal(colour(weighted, 'deep-blue').at(-1), preset(weighted, '0/17/100'))
  const scene = rehearsalScene(session, session.show.stageProgram, { colour: 'deep-blue' })
  assert.equal(scene.points.find(g => g.name === 'Singer').active, false)
  assert.equal(scene.points.find(g => g.name === 'Wash9').colour.key, 'blue')
})

test('mixed wheels use legal mapped presets only and RGB respects the saturation cap', () => {
  const session = rig({ LED: 'left', Wheel: 'right' }, { excluded: ['blue', 'cyan'] },
    { colorPresets: { blue: '4.1', orange: '4.2', red: '4.3' } })
  session.fixtureGroups[1].attributes = { colorWheel: true, dimmer: true }
  const plan = buildShowPlan(session)
  assert.deepEqual(plan.groups, ['LED', 'Wheel'])
  for (const entry of COLOUR_POOL) {
    const lines = colour(plan, entry.id)
    assert.equal(lines.at(-1), 'At Preset 4.2')
    assert.ok(lines.includes(preset(plan, '100/50/0')))
  }
  session.show.stageProgram.saturation = 50
  const capped = buildShowPlan(session)
  assert.deepEqual(capped.groups, ['LED'])
  assert.ok(colour(capped, 'deep-blue').includes(preset(capped, '100/67/33')))
  session.show.stageProgram.excluded.push('orange')
  assert.equal(buildShowPlan(session).script.length, 0)
})

test('empty or invalid assignments never revert to an unrestricted build', () => {
  for (const stageProgram of [false, {}, stage({ Key: 'artist key' }), stage({ Key: 'audience' })]) {
    const plan = buildShowPlan({ fixtureGroups: [fixture('Key')], show: { stageProgram } })
    assert.deepEqual(plan.script, [])
    assert.equal(plan.restricted, true)
  }
  assert.deepEqual(buildShowPlan(rig({ L: 'left', R: 'right' }, {}, { looks: 'cues' })).script, buildShowPlan(rig({ L: 'left', R: 'right' })).script)
  const session = rig({ Key: 'artist key', '03': 'left', 'Group 3': 'right', '*': 'front' })
  session.fixtureGroups[0].id = 'ma-3'
  assert.deepEqual(buildShowPlan(session).script, [])
})

test('import preserves a minority effects device exclusion even on manually selected mixed groups', () => {
  const dump = JSON.parse(fs.readFileSync(new URL('./fixtures/show-dump.json', import.meta.url)))
  const rgb = dump.types.push({ name: 'RGB', attrs: ['Dimmer', 'ColorRGB_R', 'ColorRGB_G', 'ColorRGB_B'] })
  const fx = dump.types.push({ name: 'Other', attrs: ['SafetyChannel'] })
  dump.groups = [{ no: 1, name: 'Mixed', n: 20, t: [[rgb, 19], [fx, 1]] }, { no: 2, name: 'Wash', n: 10, t: [[rgb, 10]] }]
  const patch = buildPatch(recommend(dump), { groupNos: [1, 2] })
  assert.ok(patch.fixtureGroups[0].hazard)
  for (const looks of ['layers', 'cues']) {
    const plan = buildShowPlan({ ...patch, show: { ...patch.show, looks } })
    assert.deepEqual(plan.groups, ['Wash'])
    assert.equal(plan.restricted, true)
    assert.ok(!commands(plan).some(c => c.includes('Mixed')))
  }
})

test('protected programming rejects ambiguous preset references before any commands', () => {
  const session = rig({ LED: 'left', Wheel: 'right' }, {}, { colorPresets: { blue: '4.901' } })
  session.fixtureGroups[1].attributes = { colorWheel: true }
  const overlap = buildShowPlan(session)
  assert.deepEqual(overlap.script, [])
  assert.match(overlap.warnings.join(' '), /overlaps/)
  session.show.colorPresets.blue = '4.1'
  session.show.positionPreset = '2.1, 4.2'
  assert.deepEqual(buildShowPlan(session).script, [])
  session.show.positionPreset = '2.1'
  session.show.colorMode = 'presets'
  session.show.colorPresets.orange = '4.2; Group 3'
  assert.deepEqual(buildShowPlan(session).script, [])
})
