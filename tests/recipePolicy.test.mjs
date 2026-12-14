import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { splitParts } from '../src/ma3/buildParts.js'
import { recipeLines, recipeProblem } from '../src/ma3/recipePolicy.js'

const mover = { maGroupName: 'Mover / L', attributes: { pt: true, zoom: true, rgb: true, gobo: true } }
const par = { maGroupName: 'Group 17', attributes: { rgb: true } }
const rig = (show = {}, fixtureGroups = [mover, par]) => ({ fixtureGroups, show: { positionPreset: '2.1, 2.2', ...show } })
const commands = plan => parseScriptText(scriptToText(plan.script))

test('full, compact, mapped, protected and static builds have complete layered recipes', () => {
  for (const session of [
    rig(), rig({ library: 'compact' }), rig({ buildPhasers: false }, [{ maGroupName: '3' }]),
    rig({ colorMode: 'presets', colorPresets: { red: '4.1', white: '4.3' } }),
    rig({ stageProgram: { groups: { 'Mover / L': { roles: ['left'] }, 'Group 17': { roles: ['artist key'] } } } }),
  ]) {
    const plan = buildRecipePlan(session)
    assert.equal(recipeProblem(plan), '')
    assert.equal(recipeProblem(plan, commands(plan)), '')
    assert.equal(recipeProblem(plan, '# preview\r\n' + scriptToText(plan.script)), '')
  }
})

test('single mover repeats its group for each preset and keeps references separate', () => {
  const plan = buildRecipePlan(rig({ looks: 'cues' }, [mover]))
  assert.equal(recipeProblem(plan), '')
  const lines = recipeLines(plan.script)
  assert.deepEqual(lines[plan.sequences.base][1], [
    { group: 'Mover / L', preset: '1.901', matricks: null },
    { group: 'Mover / L', preset: '2.1', matricks: null },
  ])
  assert.equal(lines[plan.sequences.hit][1].length, 2)
  assert.deepEqual(recipeLines(scriptToText(plan.script)), lines)
})

test('split parts preserve each group, preset and MAtricks reference in order', () => {
  const plan = buildRecipePlan(rig())
  const expected = recipeLines(plan.script)
  const { parts } = splitParts(commands(plan), { max: 400 })
  assert.ok(parts.length > 1)
  assert.deepEqual(Object.assign({}, ...parts.map(p => recipeLines(p.commands))), expected)
  assert.deepEqual(expected[plan.sequences.dimmer][102], ['Mover / L', 17].map(group =>
    ({ group, preset: '1.902', matricks: plan.matricks.unison })))
})

test('rejects legacy, empty, malformed and edited builds before checking the console', () => {
  const plan = buildRecipePlan(rig())
  for (const p of [undefined, {}, buildRecipePlan({}), { ...plan, mode: 'cues' }]) assert.ok(recipeProblem(p))
  for (const script of [null, [], [null], [{ type: 'comment', text: 'one\nAt 100' }, ...plan.script],
    scriptToText(plan.script).replace('At Preset 2.1', 'At Preset 2.7'), [...commands(plan), 'Preview Off']]) {
    assert.ok(recipeProblem(plan, script))
  }
})

// Mutate the generated program itself. Comparing an editor buffer to the
// generator cannot catch these failures.
const plan = buildRecipePlan(rig({ library: 'compact' }))
const source = commands(plan)
const first = source.indexOf('EditRecipe')
const base = source.indexOf('Store Sequence ' + plan.sequences.base + ' Cue 1 /Overwrite')
const assign = source.findIndex(c => c.startsWith('Assign MAtricks '))
function reject(at, count, ...replacement) {
  assert.ok(at >= 0)
  const script = source.toSpliced(at, count, ...replacement)
  assert.ok(recipeProblem({ ...plan, script }), 'refuse change at ' + at + ' → ' + replacement.join(', '))
}

test('every line starts with a known group and names one numbered preset', () => {
  reject(base - 2, 1)
  reject(base - 2, 1, 'Group "Other"')
  reject(base - 1, 1)
  for (const bad of ['At Preset', 'At Preset 2.0', 'At Preset 2.1 /Merge', 'At Preset 2.1; At 100',
    'At Preset  2.1', 'At Preset 1.999', 'At Preset 21.777', 'At Preset 3.1', 'Preset 2.1', 'At 100']) {
    reject(base - 1, 1, bad)
  }
  reject(first + 3, base - first - 3)
  reject(first + 3, 2, 'Group "Mover / L"', 'At Preset 4.1')
})

test('values, missing stores, misplaced stores and toggle changes cannot bypass recipes', () => {
  reject(source.findIndex(c => c.startsWith('Store Preset ')), 1)
  reject(source.indexOf('Attribute "Dimmer" At 100'), 1)
  reject(first - 1, 1)
  reject(first + 1, 1)
  reject(first + 2, 1)
  reject(first, 0, 'Attribute "Dimmer" At 100')
  reject(base, 0, 'Attribute "Dimmer" At 100')
  reject(base, 0, 'Step 2')
  reject(base, 0, 'EditRecipe')
  reject(base, 0, 'EditRecipe', 'EditRecipe')
  reject(base, 0, source[base])
  reject(first, 0, source[base])
  reject(first, 0, 'Store Sequence 999 Cue 1 /Overwrite', 'Label Sequence 999 "DP Extra"')
  reject(base, 1, source[base].replace('Cue 1', 'Cue 2'))
})

test('effects require the correct MAtricks on every line of the right cue', () => {
  reject(assign, 1)
  reject(assign, 0, source[assign])
  reject(assign, 1, source[assign].replace('Part 0.1', 'Part 0.3'))
  reject(assign, 1, source[assign].replace(/Cue \d+/, 'Cue 999'))
  reject(assign, 1, source[assign].replace(/Sequence \d+/, 'Sequence ' + plan.sequences.hit))
  reject(assign, 1, source[assign].replace(/MAtricks \d+/, 'MAtricks 999'))
  const other = Object.values(plan.matricks).find(n => !source[assign].startsWith('Assign MAtricks ' + n + ' '))
  reject(assign, 1, source[assign].replace(/MAtricks \d+/, 'MAtricks ' + other))
})

test('ambiguous group identities and malformed preset mappings are rejected', () => {
  for (const name of ['0', 'Group 3.1', '*', 'Fo"o', 'A;B', 'Bad\nname', '17', 'group 17']) {
    assert.ok(recipeProblem(buildRecipePlan(rig({}, [{ ...mover, maGroupName: name }, par]))), name)
  }
  for (const positionPreset of ['2.0', '4.9', '2.1 /Merge']) assert.ok(recipeProblem(buildRecipePlan(rig({ positionPreset }))))
  reject(base - 2, 2)
  reject(first - 2, 1)
  reject(source.findIndex(c => c.startsWith('Store Preset ')), 0, 'ClearActive')
})

test('a complete cue list still needs its hit and every declared sequence', () => {
  for (const layer of ['hit', 'beam']) {
    assert.ok(recipeProblem({ ...plan, sequences: { ...plan.sequences, [layer]: null } }))
  }
})

test('the same colour presets cannot silently swap fixture groups in cue two', () => {
  const cue = source.indexOf('Store Sequence ' + plan.sequences.colour + ' Cue 2 /Overwrite')
  assert.ok(cue >= 4)
  const script = [...source]
  ;[script[cue - 4], script[cue - 2]] = [script[cue - 2], script[cue - 4]]
  assert.match(recipeProblem({ ...plan, script }), /Inconsistent fixture groups for colour/)
})

test('reject fractional position counts even if rounding would match the cue list', () => {
  assert.match(recipeProblem({ ...plan, positions: plan.positions + 0.5 }), /Invalid position cue count/)
})
