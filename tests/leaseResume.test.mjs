import test from 'node:test'
import { runLease } from './deskHarness.mjs'
import { leaseSource } from '../src/ma3/deskExpiry.js'

const again = (previous, id = 'next') => `;(function() ${leaseSource(id, [1, 3, 7], 'show', '', { previous })} end)`

test('our own next lease takes the running layers over without a gap and ends timed effects', () => {
  runLease(`
    play(1) play(7) play(3,0.5) advance(0.1)
    ${again('abc')}()
    assert(at('Off Sequence 3'),'strobe') assert(not at('Off Sequence 1') and not at('Off Sequence 7'),dump())
    local before=#events advance(6) assert(#events==before,dump())
    pcall(DPLease.run,'abc',7,'On Sequence 7',0) assert(#events==before,'the old key still works')
    advance(9) assert(at('Off Sequence 1') and at('Off Sequence 7'),'the new lease owns what it took over')`)
})

test('a replaced sequence is not taken over, and nobody else gets a running lease', () => {
  runLease(`
    play(1) play(7) pool.Sequences[7]=sequence(7)
    assert(not pcall(${again('').slice(1)})) assert(not pcall(${again('other').slice(1)}))
    ${again('abc')}() advance(9)
    assert(at('Off Sequence 1') and not at('Off Sequence 7'),dump())`)
})

test('a lease that has run out is refused until its release is over', () => {
  runLease(`
    play(1) advance(6.6) local ok,e=pcall(${again('abc').slice(1)}) assert(not ok and e:match('still releasing'),e)
    advance(8) ${again('abc')}() play(1)`)
})
