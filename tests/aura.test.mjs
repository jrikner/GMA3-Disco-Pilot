import test from 'node:test'
import assert from 'node:assert/strict'
import { recommendGroups, buildPatch, refreshAuraGroups } from '../src/ma3/recommend.js'
import { buildRecipePlan, scriptToText } from '../src/ma3/showPlan.js'
import { groupProblem } from '../src/ma3/programGuard.js'

// Attribute list read from 16 MAC Aura XIPs on grandMA3.
const aura = { name: 'MAC Aura XIP', mode: 'Basic', attrs: [
  'Dimmer','Pan','Effects1Rate','Effects1','Color1','EffectsSync','Control1','Zoom','ColorRGB_B',
  'Tilt','Effects2Rate','Color2','Effects2','ColorRGB_R','P3','LEDFrequency','ColorRGB_G','CTC','Tint','Shutter1',
] }
const group = { no: 1, name: 'MAC Aura XIP Basic', n: 16, t: [[1,16]] }
const dump = { types: [aura], groups: [group] }
const fresh = () => buildPatch({ groups: recommendGroups(dump) }, { groupNos: [1] })

test('Aura Basic macros allow wash import, generated recipes and verification', () => {
  const [row] = recommendGroups(dump)
  assert.equal(row.hazard, false)
  assert.equal(row.recommended, true)
  assert.equal(row.fixtureType, 'Moving Head (Wash)')
  const session = fresh()
  const plan = buildRecipePlan(session)
  assert.deepEqual(plan.groups, [group.name])
  assert.match(scriptToText(plan.script), /Group "MAC Aura XIP Basic"/)
  assert.equal(groupProblem(plan, session, dump), '')
})

test('Aura label or internal FX never override a protected channel or mixed group', () => {
  const session = fresh()
  const plan = buildRecipePlan(session)
  const add = attr => ({ ...aura, attrs: [...aura.attrs, attr] })
  for (const data of [
    ...['SafetyChannel','Blower1','Fog1','Haze1','Effects3'].map(a => ({ ...dump, types:[add(a)] })),
    { ...dump, types: [{ ...aura, name: 'Other' }] },
    { ...dump, types: [{ ...aura, attrs: ['Effects1'] }] },
    { ...dump, types: [{ ...aura, mode: 'Unknown' }] },
    { types: [aura, {name:'Fire',attrs:['Dimmer']}], groups:[{...group,t:[[1,15],[2,1]]}] },
  ]) {
    const [row] = recommendGroups(data)
    assert.ok(row.hazard && row.hazardReason && !row.recommended)
    assert.match(groupProblem(plan, session, data), /contains effects devices/)
    const patch = buildPatch({groups:[row]}, {groupNos:[1]})
    const blocked = buildRecipePlan(patch)
    assert.deepEqual(blocked.groups, [])
    assert.ok(blocked.warnings.some(w=>w.includes(group.name) && w.includes(row.hazardReason)))
  }
  assert.ok(recommendGroups({ ...dump, groups:[{...group,name:'Pyro'}] })[0].hazard)
})

test('only a complete matching live read repairs old wash flags and invalidates the old build', () => {
  const session = fresh()
  const old = { ...session, builtAt: 123, fixtureGroups: [{...session.fixtureGroups[0], hazard:true}] }
  const fixed = refreshAuraGroups(old, dump)
  assert.equal(fixed.builtAt, null)
  assert.deepEqual(fixed.fixtureGroups, session.fixtureGroups)
  assert.equal(old.fixtureGroups[0].hazard, true)
  assert.equal(refreshAuraGroups(fixed, dump), fixed)
  for (const groups of [[], [group,group], [{...group,no:2}], [{...group,name:'New'}],
    [{...group,n:17}], [{...group,t:[[1,15],[2,1]]}]]) {
    assert.equal(refreshAuraGroups(old, {groups, types:[aura,{name:'Haze',attrs:['Fog1']}]}), old)
  }
  assert.equal(refreshAuraGroups(old, { ...dump, types:[{...aura,attrs:[...aura.attrs,'Safety']}] }), old)
})
