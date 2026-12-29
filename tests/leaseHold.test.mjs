import test from 'node:test'
import assert from 'node:assert/strict'
import { runLease } from './deskHarness.mjs'
import { leaseSource } from '../src/ma3/deskExpiry.js'

const options = { keep: [1, 5] }
const numbers = [1, 3, 5, 7]
const next = `;(function() ${leaseSource('next', numbers, 'show', '', {})} end)()`

test('a lost app leaves the kept layers on and stops everything else', () => {
  runLease(`
    play(1) play(5) play(7) advance(6.4) play(3,2) advance(12)
    assert(at('Off Sequence 3') and at('Off Sequence 7'),dump())
    assert(count('Sequence 1')==1 and count('Sequence 5')==1,dump())
    play(7) assert(count('^On Sequence 7')==1,'the old session cannot play any more')`, { numbers, options })
})

test('the next ARM takes a held look over, also from a restarted app, and can release it', () => {
  runLease(`
    play(1) play(7) advance(12) ${next}
    assert(count('Off Sequence 1')==0) advance(12.2) DPLease.stop('next') advance(14)
    assert(at('Off Sequence 1'),dump()) assert(DPLease.ready())`, { numbers, options })
})

test('DISARM releases the kept layers too, and the default keeps nothing', () => {
  runLease(`play(1) play(5) advance(1) DPLease.stop('abc') advance(3) assert(at('Off Sequence 1') and at('Off Sequence 5'))`, { numbers, options })
  runLease(`play(1) play(5) advance(9) assert(at('Off Sequence 1') and at('Off Sequence 5')) assert(not DPLease.held)`, { numbers })
  assert.throws(() => leaseSource('abc', [1], 'show', '', { keep: [2] }))
})
