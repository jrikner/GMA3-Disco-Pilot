/**
 * Live sends share one paced queue: a burst on one beat cannot flood the console's
 * command line, a newer command replaces an older queued one for the same thing,
 * and the hit never waits.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { LIVE_MAX_PER_SECOND, createSendQueue } from '../src/osc/sendQueue.js'

function clock() {
  let t = 0
  const timers = []
  return {
    now: () => t,
    setTimer: (fn, ms) => { timers.push({ fn, at: t + ms }) },
    run(ms) {
      const end = t + ms
      for (;;) {
        timers.sort((a, b) => a.at - b.at)
        const next = timers[0]
        if (!next || next.at > end) break
        timers.shift()
        t = next.at
        next.fn()
      }
      t = end
    },
  }
}

test('50 commands in one tick go out paced, superseded ones dropped, the hit first', () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command, action) => sent.push({ command, action, t: c.now() }), now: c.now, setTimer: c.setTimer })
  for (let i = 0; i < 50; i++) {
    if (i === 25) send('On Sequence 908', 'on:hit')
    else if (i % 5 === 0) send(`Master 3.1 At BPM ${120 + i}`, 'bpm') // ten tempo commands: only the last counts
    else send(`Goto Sequence ${900 + (i % 5)} Cue ${i}`, 'look') // four sequences: only each one's last Goto counts
  }
  assert.equal(sent[0].command, 'On Sequence 908', 'the hit goes out at once, before the queue')
  c.run(10_000)
  const commands = sent.map((s) => s.command)
  assert.deepEqual(commands.filter((x) => x.startsWith('Master')), ['Master 3.1 At BPM 165'])
  assert.deepEqual(commands.filter((x) => x.startsWith('Goto')), [46, 47, 48, 49].map((i) => `Goto Sequence ${900 + (i % 5)} Cue ${i}`))
  assert.equal(sent.length, 6)
  const gap = 1000 / LIVE_MAX_PER_SECOND
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i].t - sent[i - 1].t >= gap - 1e-9, `gap before ${sent[i].command}`)
})

test('a hit clears a queued command for its own sequence, and a quiet queue sends on the next tick', () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command) => sent.push(command), now: c.now, setTimer: c.setTimer })
  send('Off Sequence 901', 'off:colour')
  send('Off Sequence 908', 'off:hit-late') // queued behind the first
  send('On Sequence 908', 'on:hit')
  c.run(1000)
  assert.deepEqual(sent, ['On Sequence 908', 'Off Sequence 901'])
  c.run(5000)
  send('On Sequence 902', 'on:base')
  c.run(0)
  assert.equal(sent.at(-1), 'On Sequence 902')
})

test("a layer's Goto stays ahead of its master raise when either is replaced in the queue", () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command) => sent.push(command), now: c.now, setTimer: c.setTimer })
  send('FaderMaster Sequence 904 At 0 Fade 2', 'off:movement') // a fade out still queued
  send('Goto Sequence 904 Cue 101 Fade 0.8', 'movement:circle:spread')
  send('FaderMaster Sequence 904 At 100 Fade 0.8', 'level:movement') // replaces the fade out
  send('Goto Sequence 904 Cue 102 Fade 0.8', 'movement:circle:unison') // replaces the Goto, in its place
  c.run(1000)
  assert.deepEqual(sent, ['Goto Sequence 904 Cue 102 Fade 0.8', 'FaderMaster Sequence 904 At 100 Fade 0.8'])
})

test('an Off drops a queued master or temp raise of its sequence and keeps a queued level 0', () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command) => sent.push(command), now: c.now, setTimer: c.setTimer })
  // The dimmer effect switched on, then off before any of it went out.
  send('Goto Sequence 905 Cue 101', 'dimmer:pulse:spread')
  send('FaderMaster Sequence 905 At 100 Fade 0.8', 'level:dimmer')
  send('FaderTemp Sequence 904 At 60 Fade 0.8', 'size:movement')
  send('FaderMaster Sequence 906 At 0 Fade 2', 'off:beam') // a fade out stays
  send('Off Sequence 905', 'off:dimmer')
  send('Off Sequence 904', 'off:movement')
  send('Off Sequence 906', 'off:beam')
  c.run(5000)
  assert.deepEqual(sent, ['Off Sequence 905', 'FaderMaster Sequence 906 At 0 Fade 2', 'Off Sequence 904', 'Off Sequence 906'])
})

test("the movement restart's own Off cancels neither the master raise before it nor the temp raise after it", () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command) => sent.push(command), now: c.now, setTimer: c.setTimer })
  const restart = [
    ['FaderTemp Sequence 904 At 0', 'stop:movement'],
    ['Goto Sequence 904 Cue 101', 'movement:circle:spread'],
    ['FaderMaster Sequence 904 At 100 Fade 0', 'level:movement'],
    ['Off Sequence 904', 'restart:movement'],
    ['FaderTemp Sequence 904 At 60 Fade 0.8', 'size:movement'],
  ]
  for (const [command, action] of restart) send(command, action)
  c.run(5000)
  assert.deepEqual(sent, restart.map(([command]) => command))
})

test('a movement restart (temp 0, Goto, Off, temp level) keeps its order; a newer temp level replaces the older', () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: (command) => sent.push(command), now: c.now, setTimer: c.setTimer })
  send('FaderTemp Sequence 904 At 0', 'stop:movement')
  send('Goto Sequence 904 Cue 101', 'movement:circle:spread')
  send('Off Sequence 904', 'restart:movement')
  send('FaderTemp Sequence 904 At 40 Fade 0.8', 'size:movement')
  send('FaderTemp Sequence 904 At 60 Fade 0.8', 'size:movement')
  c.run(5000)
  assert.deepEqual(sent, ['FaderTemp Sequence 904 At 0', 'Goto Sequence 904 Cue 101', 'Off Sequence 904', 'FaderTemp Sequence 904 At 60 Fade 0.8'])
})

test('a second movement restart before dispatch retains one ordered transition with its master', () => {
  const c = clock()
  const sent = []
  const send = createSendQueue({ send: cmd => sent.push(cmd), now: c.now, setTimer: c.setTimer })
  send('Goto Sequence 904 Cue 101', 'movement:circle:spread')
  send('FaderMaster Sequence 904 At 100', 'level:movement')
  send('Off Sequence 904', 'restart:movement')
  send('FaderTemp Sequence 904 At 30', 'size:movement')
  send('FaderTemp Sequence 904 At 0', 'stop:movement')
  send('Goto Sequence 904 Cue 102', 'movement:circle:unison')
  send('Off Sequence 904', 'restart:movement')
  send('FaderTemp Sequence 904 At 60', 'size:movement')
  c.run(1000)
  assert.deepEqual(sent, ['FaderTemp Sequence 904 At 0', 'Goto Sequence 904 Cue 102', 'FaderMaster Sequence 904 At 100', 'Off Sequence 904', 'FaderTemp Sequence 904 At 60'])
})
