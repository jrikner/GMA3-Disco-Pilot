import test from 'node:test'
import assert from 'node:assert/strict'
import { createConsoleWatch, PING_INTERVAL_MS, PING_TIMEOUT_MS, LOST_AFTER_MISSES } from '../src/osc/heartbeat.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const plan = buildShowPlan({ show:{positionPreset:'2.1'}, fixtureGroups: [{ maGroupName: 'Movers', attributes: { pt: true, rgb: true } }] })

/** Fake clock, fake console that answers while `up`, and a real engine. */
function rig() {
  let t = 0
  let timers = []
  const desk = { up: true, pings: 0 }
  const sent = []
  const statuses = []
  const engine = createLightingEngine({ send: (command) => sent.push({ command, t }), now: () => t, setTimer: () => null, clearTimer: () => {} })
  engine.configure({ plan, fallbackGenre: 'techno' })
  engine.start()
  sent.length = 0
  const watch = createConsoleWatch({
    // The real ping waits up to PING_TIMEOUT_MS for an answer.
    ping: () => new Promise((resolve) => {
      desk.pings += 1
      const answer = desk.up
      timers.push({ at: t + (answer ? 20 : PING_TIMEOUT_MS), fn: () => resolve(answer) })
    }),
    onLost: () => statuses.push({ status: 'lost', t }),
    onFound: () => { statuses.push({ status: 'found', t }); engine.resync() },
    setTimer: (fn, ms) => { const timer = { at: t + ms, fn }; timers.push(timer); return timer },
    clearTimer: (timer) => { timers = timers.filter((x) => x !== timer) },
  })
  const advance = async (ms) => {
    const end = t + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const next = timers[0]
      if (!next || next.at > end) break
      timers.shift()
      t = next.at
      next.fn()
      await new Promise((resolve) => setImmediate(resolve))
    }
    t = end
  }
  return { watch, desk, sent, statuses, advance, now: () => t }
}

test('heartbeat constants are named and notice a lost console within 10 s', () => {
  assert.ok(PING_INTERVAL_MS > 0 && PING_TIMEOUT_MS > 0 && PING_TIMEOUT_MS < PING_INTERVAL_MS)
  // Worst case: the console goes away right after an answer.
  assert.ok(PING_INTERVAL_MS * LOST_AFTER_MISSES + PING_TIMEOUT_MS <= 10000)
})

test('lost → found → the full state is re-sent once', async () => {
  const { watch, desk, sent, statuses, advance, now } = rig()
  watch.start()
  await advance(10000)
  assert.deepEqual(statuses, [], 'a console that answers is never reported')
  assert.equal(sent.length, 0, 'nothing re-sent while all is well')

  desk.up = false
  const goneAt = now()
  await advance(12000)
  assert.equal(statuses.length, 1)
  assert.equal(statuses[0].status, 'lost')
  assert.ok(statuses[0].t - goneAt <= 10000, `lost after ${statuses[0].t - goneAt} ms`)

  desk.up = true
  await advance(PING_INTERVAL_MS + 100)
  assert.deepEqual(statuses.map((s) => s.status), ['lost', 'found'])
  const resent = sent.map((s) => s.command)
  assert.equal(resent.filter((c) => c.startsWith('Goto Sequence 901 Cue')).length, 1, 'look')
  assert.ok(resent.some((c) => c.startsWith('Master 3.1 At BPM')), 'tempo')
  assert.ok(resent.includes('On Sequence 902') && resent.some(c => c.startsWith('Goto Sequence 904 Cue')), 'base and effects')

  sent.length = 0
  await advance(30000)
  assert.deepEqual(statuses.map((s) => s.status), ['lost', 'found'], 'found only once')
  assert.equal(sent.length, 0, 're-sent only once')
  watch.stop()
  const pings = desk.pings
  await advance(30000)
  assert.equal(desk.pings, pings, 'stop ends the pings')
})

test('one missed answer is not a lost console; the second in a row is', async () => {
  const { watch, desk, statuses, advance } = rig()
  watch.start()
  await advance(PING_INTERVAL_MS + 100) // first ping answered
  desk.up = false
  await advance(PING_INTERVAL_MS + PING_TIMEOUT_MS) // one ping missed
  desk.up = true
  await advance(PING_INTERVAL_MS) // answered again: the miss count starts over
  desk.up = false
  await advance(PING_INTERVAL_MS + PING_TIMEOUT_MS) // one miss again
  assert.deepEqual(statuses, [], 'a single miss is never reported')
  await advance(PING_INTERVAL_MS) // the next ping times out too
  assert.deepEqual(statuses.map((s) => s.status), ['lost'], 'two misses in a row are')
  watch.stop()
})
