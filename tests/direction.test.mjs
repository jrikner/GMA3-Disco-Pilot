import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PERFORMANCE as defaults, mergePerformance, shapeLayers } from '../src/engine/performance.js'
import { compareSetups } from '../src/store/compareSetups.js'

test('legacy settings keep original effects and invalid limits are ignored', () => {
  assert.deepEqual(mergePerformance(defaults, { restraint:'invalid', noFlash:1 }), defaults)
  const performance = mergePerformance(defaults, { restraint:'high', noFlash:true })
  assert(compareSetups({}, { performance }).some(([key,,value]) => key === 'Restraint' && value === 'high'))
  assert.deepEqual(mergePerformance(performance, defaults), defaults)
})

import { directions, normalizeDirection } from '../src/engine/direction.js'
test('direction survives recall across genres with compact fallback and immutable copies', () => {
  for (const d of directions) {
    const performance = mergePerformance(defaults, JSON.parse(JSON.stringify({direction:d})))
    assert.deepEqual(performance.direction,d)
    assert.notEqual(performance.direction,d)
    for (const colour of ['edm-1','pop-2']) {
      const layers = { colour, movement:{ form:'pan', size:100 } }
      const variants = shapeLayers(layers,'verse',{performance,matricks:'reverse'},0,['reverse'])
      assert.equal(variants.movement,'reverse')
      assert.equal(layers.colour,d.colour)
      assert.equal(layers.movement.form,d.movement)
      assert.equal(layers.movement.size,d.level)
    }
  }
  assert.equal(normalizeDirection({...directions[0],movement:'missing'}),null)
})

test('trim sweep is bounded and structural requests wait for a boundary', () => {
  const state = {performance:defaults, matricks:'spread', held:{}}
  function step(time,section='verse') {
    const layers = {movement:{size:80},dimmer:{intensity:70},beam:'tight'}
    shapeLayers(layers, section, state, time)
    return layers
  }
  step(0)
  state.performance = mergePerformance(defaults,{trims:{movement:-5,density:0}})
  assert.equal(step(100).movement.size,80)
  assert.equal(step(200).movement.size,56)
  assert.equal(step(800).movement.size,0)
  assert(step(810).beam)
  assert.equal(step(900,'build').beam,null)
  state.performance = mergePerformance(defaults,{locks:{ movement:true }})
  assert.equal(step(2000).movement.size,80)
  state.performance = mergePerformance(state.performance,{trims:{movement:0}})
  assert.equal(step(3000).movement.size,80)
})

import { phraseEvidence } from '../src/engine/night.js'
test('night caps and phrase evidence are explicit, bounded and source-independent', () => {
  const frame = {barInPhrase:{8:5,16:13,32:29}, downbeatConfidence:0.8}
  assert.equal(phraseEvidence(frame)[4],1)
  assert.equal(phraseEvidence({...frame,isSilent:true}),null)
  assert.equal(phraseEvidence({...frame,downbeatConfidence:0.3}),null)
  const performance = mergePerformance(defaults,{night:[{level:25,density:-5}]})
  const layers = {movement:{size:95},dimmer:{intensity:70}}
  shapeLayers(layers,'verse',{performance,phase:0},0)
  assert.equal(layers.movement.size,25)
  assert.equal(layers.dimmer,null)
  assert.equal(performance.night[0].effects,false)
  assert.equal(performance.night[3].effects,true)
})

import { addChange, cues, ratings, suggestion, signatureEligible, withoutCue } from '../src/engine/director.js'
test('suggestions require positive explicit scores and can only adjust trims', () => {
  assert.equal(suggestion(ratings()),undefined)
  assert.equal(suggestion(ratings({Bigger:2,Darker:-1,unknown:50})),'Bigger')
  for (const patch of Object.values(cues)) assert(Object.keys(patch).every(k => k in defaults.trims))
  const stage = {phase:3,running:true}
  assert(!signatureEligible(stage,99,100))
  assert(signatureEligible(stage,100,100))
  for (const key of ['blackout','hold','frozen']) assert(!signatureEligible({...stage,[key]:true},100,100))
})

test('named motifs are copied, validated and reset independently', () => {
  const saved = mergePerformance(defaults,{motifs:[directions[0],null,{version:5}]})
  const copy = mergePerformance(defaults,JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(copy.motifs,[directions[0]])
  assert.notEqual(copy.motifs[0],saved.motifs[0])
  assert.equal(mergePerformance(copy,defaults).motifs.length,0)
  assert.equal(saved.motifs.length,1)
})

test('Tools applies only what was touched, and saving during a cue leaves the cue out', async () => {
  const { mergePerformance, DEFAULT_PERFORMANCE } = await import('../src/engine/performance.js')
  const before = mergePerformance(DEFAULT_PERFORMANCE, { type: 'dj', trims: { energy: 60 } })
  const applied = mergePerformance(before, { trims: cues.Bigger, energy: 'balanced' })
  const cue = { before, applied }
  let changes = addChange({}, { trims: { variation: 80 } })
  changes = addChange(changes, { trims: { movement: 40 }, noFlash: true })
  assert.deepEqual(changes, { trims: { variation: 80, movement: 40 }, noFlash: true })
  // Opened during the cue, applied after it.
  const after = mergePerformance(before, changes)
  assert.deepEqual([after.trims.energy, after.trims.density, after.trims.variation], [60, 50, 80])
  const saved = mergePerformance(withoutCue(mergePerformance(applied, changes), cue), changes)
  assert.deepEqual([saved.trims.energy, saved.trims.density, saved.trims.variation, saved.type], [60, 50, 80, 'dj'])
  // A value the operator set on purpose during the cue stays.
  const own = addChange({}, { trims: { energy: 85 } })
  assert.equal(mergePerformance(withoutCue(applied, cue), own).trims.energy, 85)
  assert.equal(withoutCue(applied, null), applied)
})
