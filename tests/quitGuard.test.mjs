import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createQuitGuard } = require('../electron/quitGuard.cjs')

test('quit while live asks, releases first, then closes once, with a time limit', () => {
  let answer = false, timer
  const calls = []
  const guard = createQuitGuard({ armed: () => true, ask: live => { calls.push('ask ' + live); return answer },
    release: () => calls.push('release'), close: quit => calls.push('close ' + quit), setTimer: fn => { timer = fn } })
  assert.equal(guard.blocked(true), false)
  guard.released()
  assert.deepEqual(calls, ['ask true'], 'Cancel changes nothing')
  answer = true
  assert.equal(guard.blocked(true), false)
  assert.equal(guard.blocked(true), false, 'a second Cmd+Q waits, no second dialog')
  assert.deepEqual(calls, ['ask true', 'ask true', 'release'])
  guard.released(); timer()
  assert.equal(calls.filter(c => c === 'close true').length, 1)
  assert.equal(guard.blocked(true), true)
  guard.reset()
  assert.equal(guard.blocked(false), false)
  timer()
  assert.equal(calls.at(-1), 'close false', 'a desk that never answers cannot hold the window')
})
