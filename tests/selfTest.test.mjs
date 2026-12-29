import test from 'node:test'
import assert from 'node:assert/strict'
import { measureLink, noGoReasons } from '../src/ma3/selfTest.js'

const good = ['Show', 'Console connection', 'Preview and targets', 'Audio', 'Effects'].map(name => [name, 'pass', 'fine'])
test('the self-test keeps its pace, counts losses and reports the slowest reply', async () => {
  let t = 0, n = 0
  const link = await measureLink({ seconds: 5, now: () => t, pause: async ms => { t += ms },
    ping: async () => ({ success: ++n !== 3, preview: false }) })
  assert.deepEqual([link.sent, link.answered, link.lost, t], [10, 9, 1, 5000])
  assert.deepEqual(noGoReasons(link, good), ['1 of 10 pings were lost'])
})
test('go needs every ping, a quick desk outside Preview, and the checks that matter', () => {
  const link = { sent: 120, answered: 120, lost: 0, worstMs: 40, preview: false }
  assert.deepEqual(noGoReasons(link, [...good, ['DJ timing', 'unknown', 'Audio'], ['Rig', 'warning', 'x']]), [])
  assert.deepEqual(noGoReasons({ ...link, worstMs: 1400, preview: true }, [['Audio', 'warning', 'Silent'], ['Recovery storage', 'blocked', 'Full']]),
    ['The slowest reply took 1.4 s', 'The desk was in Preview', 'Audio: Silent', 'Recovery storage: Full'])
  assert.deepEqual(noGoReasons({ ...link, answered: 0, lost: 120 }, good), ['The desk answered none of the pings'])
})
test('stopping ends the pings early', async () => {
  let n = 0
  const link = await measureLink({ pause: async () => {}, ping: async () => ({ success: true }), stopped: () => ++n > 4 })
  assert.equal(link.sent, 4)
  assert.equal(link.stopped, true)
})
