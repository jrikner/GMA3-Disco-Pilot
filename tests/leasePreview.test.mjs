import test from 'node:test'
import assert from 'node:assert/strict'
import { runLease } from './deskHarness.mjs'
import { createLiveOutput, connectionIdentity } from '../src/engine/liveOutput.js'
import { consoleKey, numbersKey } from '../src/ma3/sendGate.js'

test('Preview during a strobe: dark on time through the object, Off once Preview ends, look and timer kept', () => {
  runLease(`
    play(1) play(3,0.5) advance(0.1) mode='Preview'
    advance(1) assert(near(at('SetFader 3 FaderMaster 0'),0.5),dump())
    assert(count('^SetFader')==1,dump()) assert(not at('Off Sequence 3'),'command line used in Preview')
    play(7) assert(not at('On Sequence 7'))
    for i=1,5 do DPLease.renew('abc') advance(now+3) end
    assert(not at('SetFader 1 FaderMaster 0'),'the running look must hold')
    DPLease.run('abc',1,'Off Sequence 1',0) assert(at('SetFader 1 FaderMaster 0'),dump())
    mode='Normal' advance(now+1) assert(at('Off Sequence 3') and at('Off Sequence 1'),dump())
    for _,e in ipairs(events) do assert(e.mode=='Normal' or e.c:match('^SetFader'),e.c) end`)
})

test('the final release goes dark in Preview and finishes afterwards', () => {
  runLease(`play(1) mode='Preview' DPLease.stop('abc') assert(at('SetFader 1 FaderMaster 0'))
    advance(5) assert(not DPLease.ready()) assert(count('^Off')==0)
    mode='Normal' advance(8) assert(at('Off Sequence 1')) DPLease.check('abc')`)
})

test('the app holds new looks during desk Preview, still sends releases, and asks for a resend after', () => {
  const plan = { sequences: { base: 902, strobe: 907, hit: 908 } }
  const device = { host: 'desk', prefix: '', port: 1, connectionId: 1, ready: true }
  const targets = { sequences: [902, 907, 908].map(no => ({ no })), speedMasters: [] }
  const host = consoleKey(device), sent = []
  let marker = null
  const output = createLiveOutput({ status: () => device, getGate: () => ({ host, targets, verified: { host, key: numbersKey(targets) } }),
    note() {}, onCommand() {}, now: () => 0, setTimer() {}, send(c) { sent.push(c); return { success: true } },
    storage: { getItem: () => marker, setItem(_, v) { marker = v }, removeItem() { marker = null } } })
  output.configure(plan)
  output.disarm()
  output.verify(connectionIdentity(device), 'show')
  assert.equal(output.arm(), true)
  assert.equal(output.setDeskPreview(true), false)
  output.enqueue('On Sequence 908', 'on:hit')
  assert.deepEqual(sent, [])
  output.enqueue('Off Sequence 907', 'off:strobe')
  assert.deepEqual(sent, ['Off Sequence 907'])
  assert.equal(output.setDeskPreview(false), true)
  assert.equal(output.getState().deskPreview, false)
})
