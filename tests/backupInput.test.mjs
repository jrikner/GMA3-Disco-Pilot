import test from 'node:test'
import assert from 'node:assert/strict'
import { createBackupPlan, findBackup } from '../src/audio/backupInput.js'
import { readProfile } from '../src/store/validateSetup.js'

test('the backup takes over only from an input that ran, after one failed reconnect', () => {
  const plan = createBackupPlan()
  plan.failed(false); plan.failed(false); plan.failed(false)
  assert.equal(plan.due(), false, 'never ran')
  plan.started(false)
  plan.failed(false)
  assert.equal(plan.due(), false, 'the loss itself gets one reconnect first')
  plan.failed(false)
  assert.equal(plan.due(), true)
  plan.started(true)
  assert.equal(plan.active(), true)
  plan.failed(true)
  assert.deepEqual([plan.active(), plan.due()], [false, false], 'a lost backup tries the main input again')
  plan.failed(false); plan.failed(false)
  assert.equal(plan.due(), true)
  plan.reset()
  assert.equal(plan.due(), false)
})
test('going back needs clean checks in a row, and more after each return', () => {
  const plan = createBackupPlan()
  plan.started(false); plan.started(true)
  assert.deepEqual([true, false, true, true].map(ok => plan.checked(ok)), [false, false, false, true])
  plan.started(false); plan.started(true)
  assert.deepEqual([true, true, true, true].map(ok => plan.checked(ok)), [false, false, false, true])
})
test('the backup is found by id, then by name, and never equals the main input', () => {
  const devices = [{ deviceId: 'a', label: 'USB' }, { deviceId: 'b', label: 'Built-in' }]
  assert.equal(findBackup({ id: 'b', label: 'Built-in' }, devices, 'a').deviceId, 'b')
  assert.equal(findBackup({ id: 'old', label: 'Built-in' }, devices, 'a').deviceId, 'b')
  assert.equal(findBackup({ id: 'a', label: 'USB' }, devices, 'a'), null)
  assert.equal(findBackup(null, devices, 'a'), null)
  assert.equal(findBackup({ id: 'x', label: '' }, [{ deviceId: 'y', label: '' }], 'a'), null)
})
test('a setup keeps its backup input and refuses a damaged one', () => {
  const setup = backupInput => ({ version: 3, session: { name: 'x', fixtureGroups: [], show: { backupInput } } })
  assert.deepEqual(readProfile(setup({ id: 'a', label: 'USB' })).show.backupInput, { id: 'a', label: 'USB' })
  assert.throws(() => readProfile(setup({ id: 3 })))
})
