import { recipeConsole } from './fixtures/recipeConsole.mjs'
/**
 * Build in parts: each part is a Preview block the clobber check passes on the
 * console as the earlier parts left it, nothing of the plan is lost, and a build
 * cut short resumes from the first incomplete sequence.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { checkTargets, scriptProblems, scriptTargets } from '../src/ma3/clobber.js'
import { remainingTargets, BUILD_PART_MAX, resumablePassed, resumeParts, scriptSegments, sendInParts, splitParts } from '../src/ma3/buildParts.js'

const shown = JSON.parse(fs.readFileSync(new URL('./fixtures/show-dump.json', import.meta.url)))
const empty = { ...shown, preview: false, seqRange: [901, 1200], seq: shown.seqUsed.map((no) => ({ no, name: String(no) })), mat: [], matSize: 1000, speed: shown.speed.map((m) => ({ ...m, fader: 50 })), presets: [], presetPools: [1, 2, 4, 21], groups: [...shown.groups, ...['Movers', 'Pars', 'Wash', 'Spots'].map((name, i) => ({ no: 9001 + i, name }))] }
const movers = { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } }
const pars = { maGroupName: 'Pars', attributes: { rgb: true } }
const wash = { maGroupName: 'Wash', attributes: { pt: true, rgb: true } }
const session = { fixtureGroups: [movers, pars, wash], show: { positionPreset: '2.1, 2.2, 2.1001', seqStart: 903, beatSpeedMaster: 4, moveSpeedMaster: 5 } }
const commandsOf = (s) => parseScriptText(scriptToText(buildShowPlan(s).script))

/** The console after `commands` ran: what they store and label, on top of `dump`. */
function after(dump, commands) {
  const seq = new Map((dump.seq || []).map((s) => [s.no, { ...s, cueSet: new Set(s.cueSet) }]))
  const mat = new Map((dump.mat || []).map((m) => [m.no, { ...m }]))
  const speed = (dump.speed || []).map((m) => ({ ...m }))
  const presets = (dump.presets || []).map((p) => ({ ...p }))
  let recipe = false
  let pending = 0
  for (const c of commands) {
    if (c === 'EditRecipe') recipe = !recipe
    if (recipe && /^At Preset /.test(c)) pending += 1
    let m = c.match(/^Store Sequence (\d+) Cue (\d+)/)
    if (m) {
      const no = Number(m[1])
      if (!seq.has(no)) seq.set(no, { no, name: `Sequence ${no}`, cueSet: new Set(), mats: 0, lines: 0 })
      seq.get(no).cueSet.add(m[2])
      seq.get(no).cues = seq.get(no).cueSet.size
      seq.get(no).lines = (seq.get(no).lines ?? 0) + pending
      pending = 0
    }
    if ((m = c.match(/^Label Sequence (\d+) "([^"]*)"$/))) seq.get(Number(m[1])).name = m[2]
    if ((m = c.match(/^Assign MAtricks \d+ At Sequence (\d+) /))) seq.get(Number(m[1])).mats = (seq.get(Number(m[1])).mats ?? 0) + 1
    if ((m = c.match(/^Store MAtricks (\d+)/))) mat.set(Number(m[1]), mat.get(Number(m[1])) ?? { no: Number(m[1]), name: `MAtricks ${m[1]}` })
    if ((m = c.match(/^Label MAtricks (\d+) "([^"]*)"$/))) mat.get(Number(m[1])).name = m[2]
    if ((m = c.match(/^Label Master 3\.(\d+) "([^"]*)"$/))) speed.find((s) => s.no === Number(m[1])).name = m[2]
    if ((m = c.match(/^Store Preset (\d+)\.(\d+) /))) {
      const [pool, no] = [Number(m[1]), Number(m[2])]
      if (!presets.some((p) => p.pool === pool && p.no === no)) presets.push({ pool, no, name: `Preset ${pool}.${no}`, d: 1, users: [] })
    }
    if ((m = c.match(/^Label Preset (\d+)\.(\d+) "([^"]*)"$/))) presets.find((p) => p.pool === Number(m[1]) && p.no === Number(m[2])).name = m[3]
  }
  for (const target of scriptTargets(commands).sequences) {
    if (!target.recipe || !seq.has(target.no)) continue
    const {recipe,priority,tracking,content,restart,overridden}=recipeConsole(target,dump.groups)
    Object.assign(seq.get(target.no),{recipe,priority,tracking,content,restart,overridden})
  }
  const list = [...seq.values()].sort((a, b) => a.no - b.no)
  return { ...dump, seq: list, seqUsed: list.map((s) => s.no), mat: [...mat.values()], speed, presets }
}

test('a big build is split into parts the clobber check passes one after the other', () => {
  const commands = commandsOf(session)
  const { parts, warnings } = splitParts(commands)
  assert.ok(parts.length > 1, `${parts.length} parts`)
  const done = new Set()
  let dump = empty
  for (const [i, part] of parts.entries()) {
    assert.equal(checkTargets(dump, remainingTargets(scriptTargets(commands), done)).status, 'passed', `part ${i + 1}`)
    for (const s of part.segments) done.add(s.key)
    // No part over the limit unless it is one sequence, and then the plan says so.
    if (part.commands.length > BUILD_PART_MAX) {
      assert.equal(part.segments.filter((s) => s.key.startsWith('seq:')).length, 1, `part ${i + 1}`)
      assert.ok(warnings.some((w) => w.includes(part.segments.find((s) => s.key.startsWith('seq:')).key.slice(4))))
    }
    dump = after(dump, part.commands)
  }
})

test('the parts cover every command of the unsplit plan, each segment once', () => {
  const commands = commandsOf(session)
  const { prelude, tail, segments } = scriptSegments(commands)
  assert.deepEqual(['Preview On', ...prelude, ...segments.flatMap((s) => s.lines), ...tail, 'Preview Off'].sort(), [...commands].sort())
  const { parts } = splitParts(commands)
  const sent = parts.flatMap((p) => p.segments)
  assert.deepEqual(sent.map((s) => s.key), segments.map((s) => s.key))
  const all = new Set(parts.flatMap((p) => p.commands))
  for (const c of commands) assert.ok(all.has(c), c)
})

test('a part never splits a sequence, and every MAtricks is created exactly once before use', () => {
  const { parts } = splitParts(commandsOf(session))
  const seen = new Set()
  for (const part of parts) {
    const stores = new Set(part.commands.map((c) => c.match(/^Store Sequence (\d+)/)?.[1]).filter(Boolean))
    for (const no of stores) { assert.ok(!seen.has(no), `sequence ${no} in two parts`); seen.add(no) }
  }
  const created = new Set()
  for (const cmd of parts.flatMap(p => p.commands)) {
    if (/^Store |^Label Master /.test(cmd)) {
      assert(!created.has(cmd), cmd)
      created.add(cmd)
    }
    const match = cmd.match(/^Assign MAtricks (\d+)/)
    if (match) assert(created.has('Store MAtricks ' + match[1]))
  }
})

test('old layout flags cannot bypass recipe splitting', () => {
  const commands = commandsOf({ ...session, show: { ...session.show, looks: 'cues' } })
  assert.deepEqual(commands,commandsOf(session))
  assert.ok(splitParts(commands).parts.length > 1)
})

test('resume skips complete sequences and rebuilds an incomplete one from its start', () => {
  const commands = commandsOf(session)
  const { parts } = splitParts(commands)
  // The console quit after the first part and a few cues of the second.
  const half = parts[1].commands.slice(0, parts[1].commands.findIndex((c, i) => i > 0 && /^Store Sequence/.test(c) && parts[1].commands.slice(0, i).filter((x) => /^Store Sequence/.test(x)).length >= 3))
  const dump = after(after(empty, parts[0].commands), half)
  // The first part passed its read-back; the second was cut short.
  const passed = parts[0].segments.map((s) => s.key)
  const resumed = resumeParts(commands, dump, { passed }).parts
  const keys = resumed.flatMap((p) => p.segments.map((s) => s.key))
  for (const s of parts[0].segments.filter((x) => x.key.startsWith('seq:'))) assert.ok(!keys.includes(s.key), `${s.key} skipped`)
  const firstOfSecond = parts[1].segments.find((s) => s.key.startsWith('seq:'))
  assert.equal(keys.find((k) => k.startsWith('seq:')), firstOfSecond.key, 'the half-built sequence comes first')
  assert.ok(resumed[0].commands.join('\n').includes(firstOfSecond.lines.join('\n')), 'rebuilt from its first command')
  // A partial sequence must stay untouched even when its label matches.
  assert.equal(checkTargets(dump, remainingTargets(scriptTargets(commands), new Set(passed))).status, 'failed')
  // All built: nothing left to send.
  const done = parts.reduce((d, p) => after(d, p.commands), empty)
  const all = parts.flatMap((p) => p.segments.map((s) => s.key))
  assert.equal(resumeParts(commands, done, { passed: all }).parts.length, 0)
  // A console that only looks complete is not skipped: nothing passed in this attempt, everything goes.
  assert.equal(resumeParts(commands, done).parts.length, parts.length)
})

/** A console that runs what it is sent (`after`), can quit, and can be in Preview. */
function fakeConsole({ preview = false, quitAfterPart = null } = {}) {
  const state = { dump: { ...empty, preview }, parts: 0, alive: true, sent: [] }
  return {
    state,
    io: {
      readConsole: async () => (state.alive ? { success: true, dump: state.dump } : { success: false, error: 'no answer' }),
      inPreview: async () => (state.alive ? state.dump.preview : null),
      run: async (list) => {
        if (list[0] === 'Preview On') state.dump = { ...state.dump, preview: true }
        state.sent.push(...list)
        if (list[list.length - 1] === 'Preview Off') {
          state.dump = { ...after(state.dump, state.sent), preview: false }
          state.sent = []
          state.parts += 1
          if (state.parts === quitAfterPart) state.alive = false
        }
        return { success: true, sent: list.length }
      },
      send: async (command) => { state.sent.push(command); return { success: true } },
      sendOff: async () => {},
    },
  }
}

test('each written object needs its own label before the first command is sent', async () => {
  const commands = commandsOf(session)
  for (const kind of ['Sequence', 'Master', 'MAtricks', 'Preset']) {
    const index = commands.findIndex(command => new RegExp(`^Label ${kind} [0-9.]+ "`).test(command))
    assert.ok(index > 0, `the generated script labels ${kind}`)
    const edited = commands.filter((_, n) => n !== index)
    const console_ = fakeConsole()
    const result = await sendInParts(edited, console_.io)
    assert.equal(result.success, false, kind)
    assert.equal(result.sent, 0, kind)
    assert.match(result.error, /missing .*DP label/i)
    assert.deepEqual(console_.state.sent, [])
    assert.equal(console_.state.parts, 0)
    assert.equal(console_.state.dump.preview, false)
  }
})

test('a console in Preview at start blocks the build until the operator leaves it', async () => {
  const console_ = fakeConsole({ preview: true })
  const blocked = await sendInParts(commandsOf(session), console_.io)
  assert.equal(blocked.preview, true)
  assert.equal(blocked.sent, 0)
  assert.equal(console_.state.parts, 0)
  console_.state.dump = { ...console_.state.dump, preview: false } // the operator left Preview
  const built = await sendInParts(commandsOf(session), console_.io)
  assert.equal(built.success, true, built.error)
  assert.ok(built.parts > 1)
})

test('a console that stops answering stops the build with the part named, and Send again resumes', async () => {
  const commands = commandsOf(session)
  // Part 1 passes its read-back; the console quits after part 2 ran, before its read-back.
  const console_ = fakeConsole({ quitAfterPart: 2 })
  const stopped = await sendInParts(commands, console_.io)
  assert.equal(stopped.success, false)
  assert.match(stopped.error, /^Part 2 of \d+ failed/)
  console_.state.alive = true
  const total = splitParts(commands).parts.length
  const first = splitParts(commands).parts[0].segments.map((s) => s.key)
  assert.deepEqual(stopped.passed, first)
  const resumed = await sendInParts(commands, { ...console_.io, passed: stopped.passed })
  assert.equal(resumed.success, false)
  assert.equal(resumed.sent, 0)
  assert.match(resumed.error, /already holds/)
  // A clean interruption between parts can still resume verified dependencies.
  const clean = fakeConsole()
  clean.state.dump = after(empty, splitParts(commands).parts[0].commands)
  const continued = await sendInParts(commands, { ...clean.io, passed: first })
  assert.equal(continued.success, true, continued.error)
  assert.equal(continued.parts, total - 1)
})

test('a part whose read-back is incomplete stops the build', async () => {
  const console_ = fakeConsole()
  const run = console_.io.run
  console_.io.run = async (list) => run(list.filter((c) => c !== 'Store Sequence 907 Cue 102'))
  const result = await sendInParts(commandsOf(session), console_.io)
  assert.equal(result.success, false)
  assert.match(result.error, /Sequence 907 has \d+ of \d+ cues/)
})

test('a part cut short inside edit recipe mode leaves the mode before Preview Off, and says so', async () => {
  const commands = commandsOf(session)
  const console_ = fakeConsole()
  const log = []
  const run = console_.io.run
  let cut = false
  console_.io.run = async (list, offset) => {
    log.push(...list)
    // the first batch with a movement cue fails right after that store
    const store = list.findIndex((c) => /^Store Sequence 906 /.test(c))
    const at = store // inside the movement sequence's EditRecipe pair
    if (!cut && at >= 0) {
      cut = true
      await run(list.slice(0, at + 1), offset)
      return { success: false, sent: at + 1, error: 'stopped' }
    }
    return run(list, offset)
  }
  console_.io.send = async (command) => { log.push(command); return { success: true } }
  console_.io.sendOff = async () => { log.push('Preview Off (rescue)') }
  const result = await sendInParts(commands, console_.io)
  assert.equal(result.success, false)
  assert.match(result.error, /edit recipe mode/)
  const rescue = log.indexOf('Preview Off (rescue)')
  assert.equal(log[rescue - 1], 'EditRecipe', 'the toggle goes out just before Preview Off')
})

test('Stop inside an edit recipe pair still sends the toggle, past the stopped runner, and claims it only when sent', async () => {
  const commands = commandsOf(session)
  for (const delivered of [true, false]) {
    const console_ = fakeConsole()
    const wire = []
    let stopped = false
    const run = console_.io.run
    // A runner like runScript with shouldStop: once Stop is pressed it sends nothing more.
    console_.io.run = async (list, offset) => {
      if (stopped) return { success: false, sent: 0, error: 'Stopped.' }
      const store = list.findIndex((c) => /^Store Sequence 906 /.test(c))
      if (store < 0) { wire.push(...list); return run(list, offset) }
      wire.push(...list.slice(0, store + 1))
      stopped = true // the operator presses Stop between the sequence's two EditRecipe commands
      return { success: false, sent: store + 1, error: 'Stopped.' }
    }
    console_.io.send = async (command) => { if (delivered) wire.push(command); return { success: delivered } }
    console_.io.sendOff = async () => { wire.push('Preview Off') }
    const result = await sendInParts(commands, console_.io)
    assert.equal(result.success, false)
    assert.equal(wire.filter((c) => c === 'EditRecipe').length % 2, delivered ? 0 : 1, 'edit recipe mode balanced when the toggle went out')
    assert.match(result.error, delivered ? /EditRecipe was sent once more/ : /could not be sent/)
  }
})

test('Stop after Preview On reports a rejected Preview Off without suggesting a retry', async () => {
  for (const reject of [() => false, () => ({ success: false }), () => { throw Error('offline') }]) {
    const { io } = fakeConsole()
    let attempts = 0
    io.run = async () => ({ success: false, sent: 1 })
    io.sendOff = async () => { attempts++; return reject() }
    const result = await sendInParts(commandsOf(session), io)
    assert.equal(attempts, 1)
    assert.equal(result.success, false)
    assert.match(result.error, /Preview Off could not be sent/)
    assert.doesNotMatch(result.error, /undefined|Send again|Parts before/)
  }
})

test('a sequence bigger than the part limit is one part, and the plan warns', () => {
  const big = splitParts(commandsOf(session), { max: 500 })
  assert.ok(big.warnings.some((w) => /^Sequence \d+ alone is \d+ commands, more than the 500/.test(w)), big.warnings.join(' '))
})

test('edit recipe mode opens and closes inside each sequence\'s own segment', () => {
  for (const segment of scriptSegments(commandsOf(session)).segments) {
    assert.equal(segment.lines.filter((c) => c === 'EditRecipe').length % 2, 0, segment.key)
  }
})

test('a sequence whose recipe lines are short of their MAtricks, or an empty preset, is not complete', async () => {
  const { segmentComplete, verifyPart } = await import('../src/ma3/buildParts.js')
  const commands = commandsOf(session)
  const { parts } = splitParts(commands, { max: 100000 })
  const done = after(empty, commands)
  const effect = parts[0].segments.find((s) => s.lines.some((c) => c.startsWith('Assign MAtricks ')))
  const no = Number(effect.key.slice(4))
  assert.ok(segmentComplete(effect, done))
  // Cut after the last cue's store, before its Assign lines (seen order on onPC 2.5.1.1: store, then Assign).
  const short = { ...done, seq: done.seq.map((s) => (s.no === no ? { ...s, mats: s.mats - 1 } : s)) }
  assert.equal(segmentComplete(effect, short), false)
  // Cues stored with edit recipe mode off hold no recipe lines.
  const bare = { ...done, seq: done.seq.map((s) => (s.no === no ? { ...s, lines: 0 } : s)) }
  assert.equal(segmentComplete(effect, bare), false)
  assert.match(verifyPart(parts[0], empty, bare).join(' '), new RegExp(`Sequence ${no} has 0 of \\d+ recipe lines`))
  assert.match(verifyPart(parts[0], empty, short).join(' '), new RegExp(`Sequence ${no} has a MAtricks on \\d+ of \\d+ recipe lines`))
  // A preset that a blocked store left empty still has its label.
  const preset = parts[0].segments.find((s) => s.key.startsWith('def:Preset'))
  const [pool, pno] = preset.key.slice(11).split('.').map(Number)
  const hollow = { ...done, presets: done.presets.map((p) => (p.pool === pool && p.no === pno ? { ...p, d: 0 } : p)) }
  assert.equal(segmentComplete(preset, hollow), false)
  assert.match(verifyPart(parts[0], empty, hollow).join(' '), /is empty/)
})

test('the clobber check refuses the recipe shapes the console ignored', () => {
  for (const line of ['Preset 2.1', 'MAtricks 901', 'Cook Sequence 903 /Overwrite', 'Store Preset 1.903 /Universal /Overwrite']) {
    assert.ok(scriptProblems(['Preview On', line, 'Preview Off']).length, line)
  }
  assert.deepEqual(scriptProblems([
    'Preview On', 'At Preset 2.1', 'Assign MAtricks 901 At Sequence 903 Cue 1 Part 0.2',
    'Label MAtricks 901 "DP Spread"', 'Label Sequence 903 "DP Colour"',
    'Store Preset 1.903 /Universal /NoConfirmation', 'Label Preset 1.903 "DP Full"', 'Preview Off',
  ]), [])
})

test('a retry after a cut skips nothing this attempt did not see pass, however complete the console looks', async () => {
  // An older build, complete on the console; then the same show with one position preset changed:
  // same labels and counts, but different recipe references.
  const before = commandsOf(session)
  const commands = commandsOf({ ...session, show: { ...session.show, positionPreset: '2.2, 2.1, 2.1001' } })
  const console_ = fakeConsole()
  assert.equal((await sendInParts(before, console_.io)).success, true)
  const old = new Set(scriptSegments(before).segments.map((s) => s.lines.join('\n')))
  const changed = scriptSegments(commands).segments.filter((s) => !old.has(s.lines.join('\n')))
  assert.ok(changed.length && changed.every((s) => s.key.startsWith('seq:')))
  const { segmentComplete } = await import('../src/ma3/buildParts.js')
  assert.ok(changed.every((s) => !segmentComplete(s, console_.state.dump)), 'the old build has different references')
  // The new build is cut before its first sequence is stored.
  const run = console_.io.run
  let cut = false
  console_.io.run = async (list, offset) => {
    const at = list.findIndex((c) => /^Store Sequence /.test(c))
    if (!cut && at >= 0) {
      cut = true
      await run(list.slice(0, at), offset)
      return { success: false, sent: at, error: 'stopped' }
    }
    return run(list, offset)
  }
  console_.io.sendOff = async () => { await run(['Preview Off']) }
  const stopped = await sendInParts(commands, console_.io)
  assert.equal(stopped.success, false)
  assert.deepEqual(stopped.passed, [])
  const todo = resumeParts(commands, console_.state.dump, { passed: stopped.passed }).parts.flatMap((p) => p.segments.map((s) => s.key))
  for (const s of changed) assert.ok(todo.includes(s.key), `${s.key} is to be sent again`)
  const sent = []
  console_.io.run = async (list, offset) => { sent.push(...list); return run(list, offset) }
  const retry = await sendInParts(commands, { ...console_.io, passed: stopped.passed })
  assert.equal(retry.success, false)
  assert.deepEqual(sent, [])
  assert.equal(cut, false, 'no commands reached an occupied build')
})

test('a cut-short build resumes its passed parts only on the same connection', () => {
  const record = { script: 'Preview On\nPreview Off', host: 'a:8000#1', passed: ['seq:901'] }
  assert.deepEqual(resumablePassed(record, record.script, 'a:8000#1'), ['seq:901'])
  assert.deepEqual(resumablePassed(record, record.script, 'b:8000#2'), [])
  assert.deepEqual(resumablePassed(record, 'Preview On\nX\nPreview Off', 'a:8000#1'), [])
  assert.deepEqual(resumablePassed(null, record.script, 'a:8000#1'), [])
})

test('multi-part builds refuse old slots regardless of preset ownership', async () => {
  const commands = commandsOf(session)
  const { state, io } = fakeConsole()
  const first = await sendInParts(commands, io)
  assert.ok(first.success, first.error)
  assert.ok(first.parts > 1)
  const targets = scriptTargets(commands)
  const owner = targets.sequences.find(s => s.label === 'DP Colour').no
  const colours = state.dump.presets.filter(p => p.pool === 4)
  assert.ok(colours.length)
  for (const p of colours) p.users = [owner]
  const second = await sendInParts(commands, io)
  assert.equal(second.success, false)
  assert.equal(second.sent, 0)
  const total = state.parts
  const colour = state.dump.presets.find(p => p.pool === 4)
  colour.users = [owner, 999]
  const blocked = await sendInParts(commands, io)
  assert.equal(blocked.success, false)
  assert.match(blocked.error, /Preset 4\.\d+ already holds/)
  assert.equal(state.parts, total)
  assert.deepEqual(state.sent, [])
})
