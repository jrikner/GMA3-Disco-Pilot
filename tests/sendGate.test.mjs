/**
 * The dashboard drives the app's sequences and speed masters only after a
 * passed console check this session, a fresh read showing the app's own labels,
 * or the operator's Send anyway.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import {
  consoleKey, createGatedSend, forgetChecks, gateStatus, getTrust, numbersKey, ownProblems, planTargets, recordPassed,
} from '../src/ma3/sendGate.js'
import { scriptTargets } from '../src/ma3/clobber.js'
import { consoleHeader, dashboardDecision, recentLines } from '../src/ma3/sendGate.js'
import { statusCommand, tileStates } from '../src/ma3/liveLayout.js'
import { parseScriptText, scriptToText } from '../src/ma3/showPlan.js'

const plan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ],
  show: { positionPreset: '2.1' },
})
const targets = planTargets(plan)
const HOST = '192.168.1.50:8000#1'

/** A started engine whose commands go through the gate; returns what reached the console and the log. */
function showWith(trust, { p = plan, t = targets } = {}) {
  const sent = []
  const log = []
  const send = createGatedSend({
    send: (command) => sent.push(command),
    note: (text) => log.push(text),
    getGate: () => ({ targets: t, host: HOST, ...trust }),
  })
  const engine = createLightingEngine({ send, now: () => 1_000_000, setTimer: () => null, clearTimer: () => {} })
  engine.configure({ plan: p, fallbackGenre: 'pop' })
  engine.start()
  return { sent, log, send }
}

test('the dashboard drives the app\'s numbers only with a check or a verified read', () => {
  assert.deepEqual(targets.sequences.map((t) => t.no), [901, 902, 903, 904, 905, 907, 908])
  assert.deepEqual(targets.speedMasters.map((t) => t.no), [1, 2])

  // No check: nothing that names the app's sequences or speed masters goes out.
  const none = showWith({})
  assert.deepEqual(none.sent, [])
  assert.ok(none.send.blockedCount() > 0)
  assert.match(gateStatus({ targets, host: HOST }).reason, /sequences 901–908 or speed masters 1 and 2[\s\S]*Recipe playback requires a complete read/)

  // A passed check for exactly these numbers on this connection: it sends.
  const passed = showWith({ passed: { host: HOST, key: numbersKey(targets) } })
  assert.ok(passed.sent.includes('On Sequence 902'))
  assert.ok(passed.sent.includes('Master 3.1 At BPM 120'))
  assert.deepEqual(passed.log, [])
  // ... but not one for other numbers, or from another connection.
  assert.deepEqual(showWith({ passed: { host: HOST, key: 'seq:910|speed:1,2' } }).sent, [])
  assert.deepEqual(showWith({ passed: { host: '192.168.1.50:8000#2', key: numbersKey(targets) } }).sent, [])

  // The app's own labelled sequences verified by a fresh read: it sends.
  const verified = showWith({ verified: { host: HOST, key: numbersKey(targets) } })
  assert.ok(verified.sent.includes('On Sequence 902'))

  assert.deepEqual(showWith({override:true}).sent, [], 'old bypass flag cannot authorize playback')

  // Commands that name none of the app's numbers (the operator's own) always go.
  const free = createGatedSend({ send: () => {}, note: () => {}, getGate: () => ({ targets, host: HOST }) })
  assert.equal(free('Go+ Sequence 12', 'look:pop:1'), true)
  assert.equal(free('Master 3.5 At BPM 120', 'bpm'), true)
  assert.equal(free('Goto Sequence 901 Cue 41', 'look:pop:1'), false)
})

test('a fresh read verifies only the app\'s own labels at every number', () => {
  const seq = targets.sequences.map((t) => ({ no: t.no, name: t.label }))
  const speed = [{ no: 1, name: 'DP Beat' }, { no: 2, name: 'DP Move#2' }]
  assert.deepEqual(ownProblems({ seq, speed }, targets), [])
  assert.match(ownProblems({ seq: seq.map((s) => (s.no === 903 ? { ...s, name: 'Song A' } : s)), speed }, targets).join(' '), /Sequence 903/)
  assert.match(ownProblems({ seq, speed: [{ no: 1, name: 'Speed1' }, speed[1]] }, targets).join(' '), /Speed master 1/)
  assert.match(ownProblems({ seq: seq.slice(1), speed }, targets).join(' '), /Sequence 901/)
  assert.deepEqual(ownProblems(null, targets), ['The console has not been read.'])
})

test('a reconnect to the same console keeps the gate open; another console does not', () => {
  const link = { host: '192.168.1.50', port: 8000, connectionId: 1 }
  const passed = { host: consoleKey(link), key: numbersKey(targets) }
  assert.equal(gateStatus({ targets, host: consoleKey({ ...link, connectionId: 7 }), passed }).ok, true)
  assert.equal(gateStatus({ targets, host: consoleKey({ ...link, port: 8001 }), passed }).ok, false)
  assert.equal(gateStatus({ targets, host: consoleKey({ ...link, host: '192.168.1.51' }), passed }).ok, false)
})

test('a passed Build check opens the gate for the numbers the dashboard drives', () => {
  const movers = { maGroupName: 'Movers', attributes: { pt: true, rgb: true } }
  const pars = { maGroupName: 'Pars', attributes: { rgb: true } }
  for (const session of [
    { fixtureGroups: [movers, pars] },
    { fixtureGroups: [pars] },
    { fixtureGroups: [movers, pars], show: { buildPhasers: false } },
    { fixtureGroups: [pars], show: { buildPhasers: false, seqStart: 950, beatSpeedMaster: 6, moveSpeedMaster: 7 } },
  ].flatMap((s) => [s, { ...s, show: { ...s.show, looks: 'cues' } }])) {
    const p = buildShowPlan(session)
    const checked = scriptTargets(parseScriptText(scriptToText(p.script)))
    assert.equal(numbersKey(checked), numbersKey(planTargets(p)), JSON.stringify(session))
  }
})

test('layered layout: no layer Goto, level, On/Off or tempo reaches the console before a check', () => {
  const layered = buildShowPlan({
    fixtureGroups: [
      { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } },
      { maGroupName: 'Pars', attributes: { rgb: true } },
    ],
    show: { positionPreset: '2.1, 2.2' },
  })
  assert.equal(layered.mode, 'layers')
  const t = planTargets(layered)
  assert.deepEqual(t.sequences.map((x) => x.no), [901, 902, 903, 904, 905, 906, 907, 908])
  const none = showWith({}, { p: layered, t })
  assert.deepEqual(none.sent, [])
  const passed = showWith({ passed: { host: HOST, key: numbersKey(t) } }, { p: layered, t })
  for (const shape of [/^On Sequence 902$/, /^Goto Sequence 901 Cue \d+/, /^Master 3\.1 At BPM/, /^Master 3\.2 At BPM/]) {
    assert.ok(passed.sent.some((c) => shape.test(c)), `${shape} goes out with a check`)
  }
  const gate = createGatedSend({ send: () => {}, note: () => {}, getGate: () => ({ targets: t, host: HOST }) })
  for (const command of ['Goto Sequence 904 Cue 12 Fade 1', 'FaderMaster Sequence 905 At 80', 'On Sequence 907', 'Off Sequence 908', 'Master 3.1 At BPM 128', 'Master 3.2 At BPM 32', 'FaderTemp Sequence 904 At 60 Fade 0.8']) {
    assert.equal(gate(command, 'x'), false, command)
  }
})

test('a Build or removal sent shuts the gate until the console is read again', () => {
  const host = consoleKey({ host: '192.168.1.50', port: 8000 })
  recordPassed(host, targets)
  assert.equal(gateStatus({ targets, host, ...getTrust() }).ok, true)
  forgetChecks()
  assert.equal(gateStatus({ targets, host, ...getTrust() }).ok, false)
  assert.equal(gateStatus({ targets, host, override: true }).ok, false)
})

test('the console layout\'s status lines pass the gate before any check', () => {
  const states = tileStates({ genre: 'techno', bpm: 128, section: 'drop', running: true })
  const line = statusCommand(states, [], { full: true, host: '192.168.1.20' })
  assert.equal(dashboardDecision(line, { targets, host: HOST }).send, true)
})

test('header: "Sending to" and the green dot only with the link up, the console answering and the gate open', () => {
  const up = { ready: true, reachable: true, lastError: '', host: '10.0.0.50', port: 8000, sentCount: 23 }
  assert.deepEqual(consoleHeader({ ...up, gateOk: true }), { dot: 'connected', text: 'Sending to 10.0.0.50:8000 · 23 sent' })
  for (const s of [{ ...up, gateOk: false }, { ...up, gateOk: true, reachable: false, lastError: 'Console lost' }, { ...up, gateOk: true, ready: false }]) {
    const h = consoleHeader(s)
    assert.notEqual(h.dot, 'connected', JSON.stringify(s))
    assert.ok(!/Sending to/.test(h.text), h.text)
  }
})

test('header: a shut gate says the show\'s commands are held, never that nothing is sent, and keeps the count', () => {
  const up = { ready: true, reachable: true, lastError: '', host: '10.0.0.50', port: 8000, sentCount: 13 }
  // Green says what the desk confirmed, not what left this Mac.
  const desk = { ms: 6, ok: true, missed: 0, cue: 'Sequence 901 Cue 3' }
  assert.deepEqual(consoleHeader({ ...up, gateOk: true, desk }), { dot: 'connected', text: 'Desk confirmed Sequence 901 Cue 3 · 6 ms · 10.0.0.50:8000' })
  assert.match(consoleHeader({ ...up, gateOk: true, desk: { ...desk, missed: 2 } }).text, / · 2 missed · /)
  assert.deepEqual(consoleHeader({ ...up, gateOk: true, desk: { ...desk, ok: false, missed: 3 } }), { dot: 'ready', text: 'Desk not confirming · 3 missed · 10.0.0.50:8000' })
  assert.equal(consoleHeader({ ...up, gateOk: true, desk, preview: true }).dot, 'ready')
  assert.deepEqual(consoleHeader({ ...up, gateOk: false }), { dot: 'ready', text: 'Holding the show\'s commands · 10.0.0.50:8000 · 13 sent' })
  assert.deepEqual(consoleHeader({ ...up, gateOk: true, reachable: null }), { dot: 'ready', text: 'Sending to 10.0.0.50:8000, no answer yet · 13 sent' })
  assert.deepEqual(consoleHeader({ ...up, gateOk: true, lastError: 'send failed' }), { dot: 'ready', text: 'Console 10.0.0.50:8000: send failed · 13 sent' })
  for (const gateOk of [true, false]) for (const reachable of [true, false, null]) for (const lastError of ['', 'x']) {
    const h = consoleHeader({ ...up, gateOk, reachable, lastError })
    assert.ok(!/^Not sending|Nothing sent/.test(h.text), h.text)
    assert.match(h.text, /13 sent$/)
  }
})

test('last commands: a run of Lua lines is one short line, everything else as sent, newest first', () => {
  const e = (command, ok = true) => ({ ts: 1, command, ok })
  const log = [
    e('Lua "DP_SRC={}"'), e('Lua "DP_SRC[rawlen(DP_SRC)+1]=[==[x]==]"'), e('Lua "local t=DP_SRC or {} DP_SRC=nil local f=load(table.concat(t)) if f then f(\'h\',1,\'t\',1,2) end"'),
    e('Go+ Sequence 12'),
    e('Lua "DP_SRC={}"'), e('Lua "local x=1"', false), e('Plugin DiscoPilot "build 1 1 1"'),
    e('Lua "local u=require(\'socket\').udp()"'),
  ]
  const lines = recentLines(log)
  assert.deepEqual(lines.map((l) => l.command), [
    'Lua: console check', 'Plugin DiscoPilot "build 1 1 1"', 'Lua: plugin upload (2 lines)', 'Go+ Sequence 12', 'Lua: read show (3 lines)',
  ])
  assert.equal(lines[2].ok, false, 'a failed line marks its run')
  assert.equal(recentLines(log, 2).length, 2)
})

test('gate: an abbreviated or ranged sequence in the operator\'s own command is held too', () => {
  const gate = { targets: { sequences: [{ no: 901 }, { no: 907 }], speedMasters: [{ no: 1 }] }, host: HOST }
  for (const command of ['Go+ Seq 901', 'Off Sequ 907', 'Off Sequence 900 Thru 910', 'go+ seq 907'])
    assert.equal(dashboardDecision(command, gate).send, false, command)
  for (const command of ['Go+ Seq 12', 'Off Sequence 1 Thru 10', 'Blackout On', 'Master 3.5 At BPM 100'])
    assert.equal(dashboardDecision(command, gate).send, true, command)
})

test('gate catches descending sequence ranges and whitespace in speed master commands', () => {
  const gate = { targets, host: HOST }
  for (const command of ['Off Sequence 910 Thru 900', 'Master   3.2 At BPM 126']) {
    assert.equal(dashboardDecision(command, gate).send, false, command)
  }
})

test('shared speed master matches the build and carries only the beat label', () => {
  const shared = buildShowPlan({
    fixtureGroups: [{ maGroupName: 'Movers', attributes: { pt: true, rgb: true } }],
    show: { beatSpeedMaster: 3, moveSpeedMaster: 3 },
  })
  const dashboard = planTargets(shared)
  assert.deepEqual(dashboard.speedMasters, [{ no: 3, label: 'DP Beat' }])
  // The UI can inspect legacy targets, but new recipe builds require separate masters.
  assert.equal(shared.script.length, 0)
  assert.match(shared.warnings.join(' '), /different speed masters/)
})
