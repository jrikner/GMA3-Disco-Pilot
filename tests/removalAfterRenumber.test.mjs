import { supplyEvidence } from './fixtures/recipeConsole.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { freshProblems, readRange, scriptTargets } from '../src/ma3/clobber.js'
import { captureInventory, inventoryRange, inventoryRemoval, removalComplete } from '../src/ma3/buildInventory.js'

function addresses(seqStart) {
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: 'Pars', attributes: { dimmer: true } }],
    show: { seqStart, beatSpeedMaster: 3 },
  })
  return scriptTargets(parseScriptText(scriptToText(plan.script)))
}

test('renumbering 905 to 901 removes only the verified build, including presets beyond the new plan', () => {
  const endpoint = 'desk:8000'
  const original = addresses(905)
  const edited = addresses(901)
  const outside = { pool: 1, no: 901, d: 1, name: 'DP Full#2' }
  const last = original.presets.at(-1).no
  assert.ok(!edited.presets.some(row => row.no === last))
  const dump = {
    show: 'rehearsal', preview: false, seqRange: [901, 1200], presetPools: [1], matSize: 1000,
    seqUsed: original.sequences.map(row => row.no),
    seq: original.sequences.map(({ no, label }) => ({ no, name: label, cues: 1, lines: 1, mats: 0 })),
    mat: original.matricks.map(({ no, label }) => ({ no, name: label })),
    speed: original.speedMasters.map(({ no, label }) => ({ no, name: label, refs: 0, fader: 50 })),
    presets: [outside, ...original.presets.map(({ no, label }) => ({ pool: 1, no: Number(no.split('.')[1]), name: label, d: 1 }))],
  }
  dump.groups=[{no:2,name:"Pars"}]
  supplyEvidence(dump,original)
  const saved = captureInventory('original', endpoint, dump, original)
  const range = readRange(inventoryRange(edited, saved))
  assert.equal(range.seqFrom, 901)
  assert.ok(range.seqTo >= Number(last.split('.')[1]))
  const allowed = read => inventoryRemoval(saved, endpoint, read)
  const list = allowed(dump)
  assert.deepEqual(list.filter(c => c.startsWith('Delete Preset ')), original.presets.map(({ no }) => 'Delete Preset ' + no + ' /NoConfirmation'))
  assert.deepEqual(freshProblems(list, dump, allowed), [])
  const changed = structuredClone(dump)
  changed.presets.at(-1).name = 'Operator'
  assert.ok(freshProblems(list, changed, allowed).length)
  const after = {
    ...dump, seqUsed: [], seq: [], mat: [], presets: [outside],
    speed: dump.speed.map(item => ({ ...item, name: 'Speed' + item.no })),
  }
  assert.ok(removalComplete(saved, endpoint, after))
  assert.deepEqual(allowed(after), [])
})
