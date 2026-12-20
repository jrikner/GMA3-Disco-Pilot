import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan, scriptToText } from '../src/ma3/showPlan.js'
import { programProblem } from '../src/ma3/programGuard.js'

const setup = {
  name: 'Club',
  fixtureGroups: [{ id: 'one', maGroupName: 'Wash', attributes: { rgb: true, dimmer: true } }],
  show: { seqStart: 930, library: 'compact' },
  tonightContexts: ['rock'],
  builtAt: 123,
  builtLibrary: 'compact',
}
setup.buildInventory = { id: 'local', protectedScript: scriptToText(buildRecipePlan(setup).script) }

function checkRebuild(session) {
  assert.equal(session.builtAt, null)
  assert.equal(session.builtLibrary, null)
  assert.deepEqual(session.buildInventory, { id: 'local' })
  assert.ok(!('actions' in session) && !('looks' in session.show))
  assert.equal(session.show.seqStart, 930)
  assert.equal(session.show.library, 'compact')
  assert.deepEqual(session.fixtureGroups, setup.fixtureGroups)
  assert.deepEqual(session.tonightContexts, setup.tonightContexts)
  assert.ok(programProblem(buildRecipePlan(session), session))
}

test('older setups lose playback authority, while fixture settings and cleanup records survive', async t => {
  let saved = JSON.stringify({ version: 3, state: {
    session: { ...setup, actions: { 'on:hit': 'Go+ Sequence 12' } },
    osc: { host: 'example.invalid', port: 9000 }, inputGain: 2,
  } })
  let writes = 0
  globalThis.window = { localStorage: {
    getItem: () => saved,
    setItem: (key, value) => { saved = value; writes++ },
  } }
  t.after(() => { delete globalThis.window })
  const { default: store } = await import('../src/store/appState.js')
  const s = store.getState()
  assert.equal(s.osc.host, 'example.invalid')
  assert.equal(s.inputGain, 2)
  checkRebuild(s.session)
  checkRebuild(JSON.parse(saved).state.session)
  assert.ok(!saved.includes('Go+ Sequence'))
  assert.equal(writes, 1)
  await store.persist.rehydrate()
  s.updateLive({ bpm: 120 })
  assert.equal(writes, 1, 'clean snapshots and meter updates require no writes')
  checkRebuild(store.getState().session)

  for (const profile of [
    { ...setup, show: { ...setup.show, looks: 'cues' } },
    { ...setup, actions: { 'on:hit': '-' } },
    { ...setup, buildInventory: { id: 'local' } },
  ]) {
    const original = structuredClone(profile)
    s.replaceSession(profile)
    checkRebuild(store.getState().session)
    checkRebuild(JSON.parse(saved).state.session)
    assert.deepEqual(profile, original, 'loading a profile leaves its source untouched')
  }

  s.replaceSession({ ...setup, show: { ...setup.show, looks: 'layers' }, actions: {} })
  const valid = store.getState().session
  assert.ok(!('actions' in valid) && !('looks' in valid.show))
  assert.equal(programProblem(buildRecipePlan(valid), valid), '')
  s.updateShow({ looks: 'cues' })
  checkRebuild(store.getState().session)
  s.replaceSession(setup)
  s.updateSession({ actions: { drop: 'Go+ Sequence 12' } })
  checkRebuild(store.getState().session)
  assert.ok(!saved.includes('Go+ Sequence'))
})
