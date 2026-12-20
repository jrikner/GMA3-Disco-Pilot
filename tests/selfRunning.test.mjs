import test from 'node:test'
import assert from 'node:assert/strict'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { connectionIdentity, createLiveOutput } from '../src/engine/liveOutput.js'
import { consoleKey, numbersKey, planTargets } from '../src/ma3/sendGate.js'
import { buildRecipePlan } from '../src/ma3/showPlan.js'
import { recipeLines, recipeProblem } from '../src/ma3/recipePolicy.js'
import { recipePlayback } from '../src/ma3/recipePlayback.js'
import { rng, SR, track } from './fixtures/proofTrack.mjs'

const plan = buildRecipePlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { rgb: true, pt: true, zoom: true, gobo: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
  show: { library: 'compact', positionPreset: '2.1, 2.2' },
})

// Analyse the synthesized 90 s track once. Replay the measured frames through
// the real section detector, engine, output gate and queue, with 10 s gaps.
function proofFrames() {
  const samples = track(), frames = []
  let fed = 0
  startOfflineBPMDetector(SR, frame => frames.push({ at: Math.round(fed * 1000 / SR), frame }))
  try {
    while (fed + 128 <= samples.length) {
      fed += 128
      feedBPMDetector(samples.subarray(fed - 128, fed))
    }
  } finally { stopBPMDetector() }
  for (let at = 90000; at < 100000; at += 100) frames.push({ at, frame: { isSilent: true, rms: 0 } })
  return frames
}
const frames = proofFrames()

function rig(type) {
  let time = 0, marker = null
  const timers = new Set(), sent = [], events = []
  const clock = {
    now: () => time,
    setTimer(fn, ms) {
      const timer = { at: time + ms, fn }
      timers.add(timer)
      return timer
    },
    clearTimer: timer => timers.delete(timer),
  }
  const device = { host: 'simulated', port: 1, connectionId: 1, ready: true }
  const host = consoleKey(device), targets = planTargets(plan)
  const gate = { host, targets, verified: { host, key: numbersKey(targets) } }
  const connection = connectionIdentity(device), allowed = recipePlayback(plan)
  const output = createLiveOutput({
    ...clock, setDeliveryTimer: clock.setTimer, clearDeliveryTimer: clock.clearTimer,
    status: () => device, getGate: () => gate, note() {}, onCommand() {},
    storage: { getItem: () => marker, setItem(_, value) { marker = value }, removeItem() { marker = null } },
    send(command, action) {
      if (!allowed(command, action)) return { success: false, error: 'Rejected ' + command }
      sent.push({ at: time, command, action })
      return { success: true }
    },
  })
  const engine = createLightingEngine({
    ...clock, random: rng(9), send: output.enqueue, onShutdown: output.clearQueue,
    onEvent: event => events.push({ ...event, at: time }),
  })
  output.configure(plan)
  engine.configure({ plan, fallbackGenre: type === 'band' ? 'rock' : 'edm' })
  engine.setPerformance({ type, noFlash: true, noStrobe: true })
  engine.start()
  output.disarm()
  assert.equal(output.verify(connection, 'Dinner'), true)
  assert.equal(sent.length, 0)
  assert.equal(output.arm(), true, output.getState().problem)
  engine.resync()

  // Simulate healthy heartbeat replies and settle in-memory deliveries each second.
  let nextReply = 1000
  async function play(offset, begin = 0, end = 100000) {
    for (const { at, frame } of frames) {
      if (at < begin) continue
      if (at >= end) break
      const target = offset + at
      while (timers.size) {
        const first = [...timers].sort((a, b) => a.at - b.at)[0]
        if (first.at > target) break
        timers.delete(first)
        time = first.at
        first.fn()
      }
      time = target
      if (time >= nextReply) {
        await new Promise(resolve => setImmediate(resolve))
        if (!output.getState().listening) assert.equal(output.confirmReply(connection, 'Dinner'), true, output.getState().problem)
        nextReply += 1000
      }
      engine.onFrame(frame)
    }
  }
  return { engine, output, sent, events, play }
}

function checkPlayback(sent, testContext) {
  const cues = recipeLines(plan.script), looks = new Map()
  assert.deepEqual(new Set(sent.map(c => c.command.split(' ')[0])),
    new Set(['On', 'Off', 'Goto', 'Master', 'FaderMaster', 'FaderTemp']))
  for (const { command, action } of sent) {
    assert(!['on:hit', 'on:strobe'].includes(action))
    if (command.startsWith('Master ')) continue
    const target = +command.match(/Sequence (\d+)/)[1]
    if ([plan.sequences.hit, plan.sequences.strobe].includes(target)) {
      assert.equal(command, 'Off Sequence ' + target)
    }
    const cue = command.match(/^Goto Sequence (\d+) Cue (\d+)(?: Fade [\d.]+)?$/)
    if (cue) {
      const [, sequence, number] = cue
      const [layer, , variant] = action.split(':')
      assert.equal(+sequence, plan.sequences[layer], command)
      const lines = cues[sequence]?.[number]
      assert(lines?.length, command)
      if (variant) assert(lines.every(line => line.matricks === plan.matricks[variant]), command)
      if (!looks.has(layer)) looks.set(layer, new Set())
      looks.get(layer).add(number)
    }
  }
  for (const layer of ['colour', 'position', 'movement', 'dimmer', 'beam']) {
    assert(looks.get(layer)?.size > 1, 'Expected varied ' + layer + ' recipes')
  }
  testContext.diagnostic(sent.length + ' simulated commands, distinct cues by layer ' +
    [...looks].map(([key, set]) => key + ' ' + set.size).join(', '))
}

for (const type of ['band', 'dj']) {
  test(type + ' runs 30 simulated minutes on recipes, then stays silent after Take Over', async t => {
    assert.equal(recipeProblem(plan), '')
    const { engine, output, sent, events, play } = rig(type)
    for (let start = 0; start < 1800000; start += 100000) {
      const before = sent.length, eventStart = events.length
      await play(start)
      const commands = sent.slice(before), changes = events.slice(eventStart)
      assert.equal(output.getState().mode, 'armed')
      assert.deepEqual(changes.filter(e => e.type === 'sectionChanged').map(e => e.section),
        ['verse', 'breakdown', 'build', 'drop', 'breakdown'])
      assert(changes.some(e => e.type === 'drop' && e.auto))
      if (start) assert(changes.some(e => e.type === 'song' && e.reason === 'silence'))
      assert(!changes.some(e => e.type === 'song' && e.reason === 'tempo'), 'false song during the riser')
      const colours = commands.filter(c => c.action.startsWith('colour:'))
      assert.equal(colours.length, 1, 'one palette per track')
      assert(colours[0].at < start + 1000)
      assert(commands.some(c => c.action.startsWith('movement:') && c.at > start + 5000))
      assert(commands.some(c => c.action === 'bpm' && c.command.endsWith('BPM 128')))
      const peak = commands.filter(c => c.at >= start + 60000 && c.at < start + 65000)
      assert(peak.some(c => c.command.startsWith('FaderTemp Sequence ' + plan.sequences.movement +
        ' At ' + (type === 'band' ? 65 : 100) + ' ')))
      assert(peak.some(c => c.command.startsWith('FaderMaster Sequence ' + plan.sequences.dimmer +
        ' At ' + (type === 'band' ? 80 : 100) + ' ')))
      assert.equal(engine.getState().active.movement, false)
      assert(commands.some(c => c.at >= start + 93000 &&
        c.command.startsWith('FaderTemp Sequence ' + plan.sequences.movement + ' At 0 ')))
      assert(!commands.some(c => c.at >= start + 90000 && c.command.startsWith('Master ')))
      assert(!commands.some(c => c.at >= start + 95000), 'silence should settle')
    }
    checkPlayback(sent, t)
    // Take over just as sound returns, while a new look is still queued.
    await play(1800000, 0, 100)
    assert(output.diagnostics().depth > 0)
    const count = sent.length, index = events.length
    output.takeOver()
    engine.setListening(true)
    await play(1800000, 100)
    assert(events.slice(index).some(e => e.type === 'sectionChanged' && e.section === 'drop'))
    assert.equal(output.getState().mode, 'disarmed')
    assert.equal(output.getState().listening, true)
    assert.equal(sent.length, count)
    engine.stop()
  })
}

test('only weak audio in a build or breakdown needs extra time to confirm a new song', () => {
  function changeAt(section, beatLockStrength, source = 'audio') {
    let t = 0
    const changes = []
    const engine = createLightingEngine({
      now: () => t, random: rng(9),
      createSections: () => ({ update: () => ({ section, confidence: 1, buildProgress: 0.3 }) }),
      onEvent(e) { if (e.type === 'song' && e.reason === 'tempo') changes.push(t) },
    })
    engine.configure({ plan })
    engine.start()
    if (source === 'manual') engine.setManualBpm(125)
    for (t = 0; t < 36000; t += 100) {
      const bpm = t < 25000 ? 128 : 141
      const frame = { bpm, beatLockStrength, tempoConfidence: 0.4 }
      engine.onFrame(source === 'link' ? { source, bpm, audioFrame: frame } : frame)
    }
    assert.equal(changes.length, 1)
    assert.equal(engine.getState().bpm, source === 'manual' ? 125 : 141)
    engine.stop()
    return changes[0] - 25000
  }
  const normal = changeAt('verse', 0.4)
  assert(normal >= 4000 && normal < 6000)
  assert.equal(changeAt('build', 0.8), normal)
  assert.equal(changeAt('build', 0.4, 'manual'), normal)
  assert.equal(changeAt('build', 0.4, 'link'), normal)
  for (const section of ['build', 'breakdown']) {
    const delayed = changeAt(section, 0.4)
    assert(delayed >= 8000 && delayed < 10000)
  }
})
