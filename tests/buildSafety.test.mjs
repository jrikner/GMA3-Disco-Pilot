import { supplyEvidence } from './fixtures/recipeConsole.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { readProblems, runBuild, scriptProblems } from '../src/ma3/clobber.js'
import {
  captureInventory, inventoryProblems, inventoryRemoval, locallyOwned,
  removalComplete, reserveSlots, targetSnapshot, unowned,
} from '../src/ma3/buildInventory.js'
import { applyPress, pluginSource, removeCommand, tileStates } from '../src/ma3/liveLayout.js'

const endpoint = 'desk:8000/gma3'
const targets = {
  sequences: [{ no: 901, label: 'DP Colour' }],
  speedMasters: [{ no: 4, label: 'DP Beat' }],
  presets: [{ no: '1.901', label: 'DP Full' }],
  matricks: [{ no: 902, label: 'DP MAtricks Unison' }],
}
const dump = {
  show: 'Friday', preview: false, seqRange: [901, 1200], seqUsed: [901],
  seq: [{ no: 901, name: 'DP Colour#2', cues: 10, mats: 0, lines: 20 }],
  matSize: 1000, mat: [{ no: 902, name: 'DP MAtricks Unison' }],
  presets: [{ pool: 1, no: 901, name: 'DP Full', d: 3 }, { pool: 1, no: 999, name: 'DP Full#2', d: 2 }],
  presetPools: [1], speed: [{ no: 4, name: 'DP Beat', refs: 0, fader: 50 }],
}
supplyEvidence(dump,targets)
const inventory = captureInventory('setup-1', endpoint, dump, targets)

test('removal needs a matching show, endpoint, exact names and counts, and a complete read', () => {
  assert.deepEqual(inventoryProblems(inventory, endpoint, dump, targets), [])
  assert.deepEqual(unowned(inventory, endpoint, dump, targets), [])
  assert.equal(unowned(null, endpoint, dump, targets).length, 4)
  assert.deepEqual(inventoryRemoval(null, endpoint, dump), [])
  assert.deepEqual(inventoryRemoval(inventory, 'other', dump), [])
  for (const change of [{ preview: true }, { show: 'Saturday' }, { seqRange: [999, 1200] }, { presetPools: [] },
    { seq: [{ ...dump.seq[0], name: 'DP Colour' }] }, { seq: [{ ...dump.seq[0], cues: 3 }] }]) {
    assert.deepEqual(inventoryRemoval(inventory, endpoint, { ...dump, ...change }), [])
  }
  assert.deepEqual(inventoryRemoval(inventory, endpoint, { ...dump, speed: [{ ...dump.speed[0], refs: 1 }] }), [])
  const list = inventoryRemoval(inventory, endpoint, dump)
  assert.equal(list.length, 6)
  assert.ok(list.includes('Delete Preset 1.901 /NoConfirmation'))
  assert.ok(!list.join(' ').includes('999'))
  assert.ok(list.includes('Master 3.4 At BPM 60'))
  assert.equal(removalComplete(inventory, endpoint, dump), false)
  const removed = { ...dump, seq: [], seqUsed: [], presets: [dump.presets[1]], mat: [], speed: [{ no: 4, name: 'Speed4', refs: 0, fader: 50 }] }
  assert.equal(removalComplete(inventory, endpoint, removed), true)
})

test('protected verification rejects missing or changed external recipe presets', () => {
  const protectedTargets = { ...targets, presetRefs: ['2.1', '4.2'] }
  const protectedDump = {
    ...dump,
    pos: [{ no: 1, name: 'Home', m: 'Selective', ty: [4, 1], gr: [2, 1] }],
    color: [{ no: 2, name: 'Amber', m: 'Global', ty: [1], c: [['ColorRGB_R', 100], ['ColorRGB_G', 50]] }],
  }
  const saved = captureInventory('protected', endpoint, protectedDump, protectedTargets)
  assert.deepEqual(inventoryProblems(saved, endpoint, protectedDump, protectedTargets), [])
  const reordered = {
    ...protectedDump,
    pos: [{ ...protectedDump.pos[0], ty: [1, 4], gr: [1, 2] }],
    color: [{ ...protectedDump.color[0], c: [...protectedDump.color[0].c].reverse() }],
  }
  assert.deepEqual(inventoryProblems(saved, endpoint, reordered, protectedTargets), [])
  assert.equal(targetSnapshot(protectedDump, protectedTargets), targetSnapshot(reordered, protectedTargets))

  const noPosition = { ...protectedDump, pos: [], posCut: true }
  const replacedPosition = { ...protectedDump, pos: [{ ...protectedDump.pos[0], name: 'Audience' }] }
  const editedColor = { ...protectedDump, color: [{ ...protectedDump.color[0], c: [['ColorRGB_R', 20]] }] }
  for (const [changed, ref] of [[noPosition, '2.1'], [replacedPosition, '2.1'], [editedColor, '4.2']]) {
    assert.ok(inventoryProblems(saved, endpoint, changed, protectedTargets).some(problem => problem.includes(ref)))
    assert.notEqual(targetSnapshot(protectedDump, protectedTargets), targetSnapshot(changed, protectedTargets))
  }
  assert.throws(() => captureInventory('protected', endpoint, noPosition, protectedTargets), /2\.1/)
  assert.ok(inventoryProblems(inventory, endpoint, protectedDump, protectedTargets).some(problem => problem.includes('2.1')))
  assert.deepEqual(inventoryRemoval(saved, endpoint, noPosition), inventoryRemoval(inventory, endpoint, dump))
})

test('an overlapping reservation invalidates ownership of an older saved profile', () => {
  const values = new Map()
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) }
  assert.equal(locallyOwned(storage, inventory), false)
  reserveSlots(storage, inventory.id, endpoint, dump.show, targets)
  assert.equal(locallyOwned(storage, inventory), true)
  reserveSlots(storage, 'setup-2', endpoint, 'another show', targets)
  assert.equal(locallyOwned(storage, inventory), true)
  reserveSlots(storage, 'setup-2', endpoint, dump.show, { presets: targets.presets })
  assert.equal(locallyOwned(storage, inventory), false)
})

test('a malformed or partial read is never treated as proof the slot is free', () => {
  for (const change of [{ seq: [] }, { seqUsed: [] }, { seqRange: null }, { speed: [{}] }, { matSize: 0 }, { preview: null }, { presets: [null] }]) {
    assert.ok(readProblems({ ...dump, ...change }, targets).length > 0)
  }
  assert.notEqual(targetSnapshot(dump, targets), targetSnapshot({ ...dump, seq: [] }, targets))
  assert.equal(targetSnapshot(dump, targets), targetSnapshot({ ...dump, presets: dump.presets.slice(0, 1) }, targets))
})

test('an unpaired EditRecipe or duplicate speed master blocks a build', () => {
  assert.match(scriptProblems(['Preview On', 'EditRecipe', 'Preview Off']).join(' '), /EditRecipe/)
  const plan = buildShowPlan({ fixtureGroups: [{ maGroupName: '1' }], show: { moveSpeedMaster: 4, beatSpeedMaster: 4 } })
  assert.deepEqual(plan.script, [])
  assert.match(plan.warnings.join(' '), /different speed masters/)
})

test('an exception after entering Preview still requests cleanup', async () => {
  let rescue = 0
  let started = false
  const result = await runBuild(['Preview On', 'EditRecipe', 'EditRecipe', 'Preview Off'], {
    run: async () => { started = true; return { success: true, sent: 1 } },
    inPreview: async () => { if (started) throw Error('lost'); return false },
    sendOff: async () => { rescue++ },
  })
  assert.equal(result.success, false)
  assert.equal(rescue, 1)
})

test('new layered layouts include beam and strobe and remove only by saved identity', () => {
  const lua = pluginSource({ config: { layered: true, token: 'newlayout' } })
  assert.ok(lua.includes('layer:beam') && lua.includes('layer:strobe'))
  assert.ok(lua.includes('Expired removal'))
  assert.throws(() => removeCommand({}))
  assert.throws(()=>removeCommand({token:'newlayout',layout:6,macros:[9],appearances:[30]}))
  assert.ok(tileStates({ layered: true, modernLayout: true }).some((tile) => tile.endsWith('.Beam')))
  let toggled
  assert.ok(applyPress('layer:beam', { toggleEffect: (key) => { toggled = key } }, { layered: true }))
  assert.equal(toggled, 'beam')
})

test('unavailable effects have no macro and available layer mutes remain visible', () => {
  const available = ['dimmer', 'movement']
  const lua = pluginSource({ config: { layered: true, available } })
  assert.ok(!lua.includes('layer:beam') && !lua.includes('layer:strobe'))
  const states = tileStates({ modernLayout: true, layered: true, available, disabled: { movement: true } })
  assert.equal(states.filter((text) => text.endsWith('.Unused')).length, 2)
  assert.ok(states.some((text) => text.endsWith('.Movement OFF')))
})

test('legacy replacement confirmation never grants deletion of shared objects', async () => {
  const { retainedSlots } = await import('../src/ma3/buildInventory.js')
  const retained = retainedSlots(null, endpoint, dump, targets)
  assert.equal(retained.length, 4)
  assert.deepEqual(inventoryRemoval({ ...inventory, retained }, endpoint, dump), [])
  assert.deepEqual(retainedSlots(inventory, endpoint, dump, targets), [])
  const shared = { ...inventory, retained: ['speedMasters:4'] }
  assert.equal(inventoryRemoval(shared, endpoint, dump).length, 4)
  assert.equal(inventoryRemoval(shared, endpoint, dump).some((c) => c.includes('Master')), false)
})

test('legacy full and compact setups cannot send competing BPM commands', async () => {
  const { createLightingEngine } = await import('../src/engine/lightingEngine.js')
  for (const library of ['compact', 'full']) {
    const plan = buildShowPlan({ fixtureGroups: [{ maGroupName: '1' }], show: { moveSpeedMaster: 3, beatSpeedMaster: 3, library } })
    const sent = []
    const engine = createLightingEngine({ send: (cmd) => sent.push(cmd) })
    engine.configure({ plan })
    engine.start()
    try {
      engine.setManualBpm(128)
      engine.resync()
      assert.equal(sent.some((cmd) => /Master 3\.3 At BPM/i.test(cmd)), false)
    } finally { engine.stop() }
  }
})

test('edited object labels cannot prevent verification even on initially empty slots', () => {
  for (const target of ['Sequence 905','MAtricks 905','Preset 1.905','Master 3.2']) {
    assert.match(scriptProblems(['Preview On', 'Label '+target+' "Operator 905"', 'Preview Off']).join(' '), /DP prefix/)
  }
  assert.deepEqual(scriptProblems([
    'Preview On', 'Label Sequence 905 "DP Colour"',
    'Label Sequence 905 Cue 1 "Blue Sequence 2 MAtricks 3 Master 3.4"', 'Preview Off',
  ]), [])
})
