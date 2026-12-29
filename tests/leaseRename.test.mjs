import test from 'node:test'
import { runLease } from './deskHarness.mjs'

test('Save As during a strobe: strobe, looks and commands still go off, nothing new starts', () => {
  runLease(`
    play(1) play(3,0.5) advance(0.1) showfile='renamed'
    play(7) assert(not at('On Sequence 7'),'started under another show name')
    advance(1) assert(near(at('Off Sequence 3'),0.5),dump())
    DPLease.run('abc',1,'Off Sequence 1',0) assert(at('Off Sequence 1'))
    advance(9) assert(DPLease.ready())`)
  runLease(`
    play(1) advance(0.1) showfile='renamed' advance(9)
    assert(near(at('FaderMaster Sequence 1 At 0 Fade 1'),6.5),dump())
    assert(near(at('Off Sequence 1'),7.5),dump())`)
})

test('another show loaded, or a replaced sequence, is never touched', () => {
  runLease(`
    play(1) play(3,0.5) advance(0.1) showfile='other' current={Sequences={[1]=sequence(1),[3]=sequence(3)}}
    advance(20) assert(#events==2,dump())`)
  runLease(`play(1) pool.Sequences[1]=sequence(1) advance(20) assert(#events==1,dump())`)
})
