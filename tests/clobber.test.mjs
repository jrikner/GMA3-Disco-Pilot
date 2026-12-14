/**
 * Build safety: Build only runs after a passed clobber check for exactly the
 * numbers it writes, never clears the operator's programmer, and removal only
 * deletes what the app can show it created.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildShowPlan, CUE_SLOTS, parseScriptText, REMOVAL_INTERVAL_MS, removalCommands, scriptToText, SEQUENCE_SLOTS } from '../src/ma3/showPlan.js'
import { readerSource } from '../src/ma3/reader.js'
import { buildGate, checkTargets, isOwnName, runBuild, scriptProblems, scriptTargets, targetsKey } from '../src/ma3/clobber.js'
import { generateLuaPlugin } from '../src/ma3/luaExport.js'
import { MATRICKS_POOL } from '../src/engine/looks.js'

const shown = JSON.parse(fs.readFileSync(new URL('./fixtures/show-dump.json', import.meta.url)))
// The fixture predates the MAtricks read: this show has none in the block, in a pool of 1000 (onPC 2.5.1.1).
const dump = { ...shown, mat: [], matSize: 1000, speed: shown.speed.map((m) => ({ ...m, fader: 50 })) }
const movers = { maGroupName: 'Movers', attributes: { pt: true, rgb: true } }
const pars = { maGroupName: 'Pars', attributes: { rgb: true } }
const commandsOf = (session) => parseScriptText(scriptToText(buildShowPlan(session).script))
const HOST = '192.168.1.50'

/** Build passes its own check: a dump where the targets are free. */
function passedCheck(commands, host = HOST, show = dump) {
  const targets = scriptTargets(commands)
  return { host, key: targetsKey(targets), result: checkTargets(show, targets) }
}

const sessions = [
  { fixtureGroups: [movers, pars] },
  { fixtureGroups: [pars], show: { buildPhasers: false } },
  { fixtureGroups: [movers], show: { colorMode: 'presets', colorPresets: { red: '4.1' }, positionPreset: '2.1, 2.2' } },
  { fixtureGroups: [{ ...movers, attributes: { ...movers.attributes, zoom: true } }, pars], show: { positionPreset: '2.1' } },
  ...[{ fixtureGroups: [movers, pars] }, { fixtureGroups: [pars], show: { buildPhasers: false } }].map((s) => ({ ...s, show: { ...s.show, looks: 'cues' } })),
]

test('no generated command list contains ClearAll; stores happen in Preview only', () => {
  for (const session of sessions) {
    const commands = commandsOf(session)
    assert.deepEqual(scriptProblems(commands), [])
    assert.ok(!commands.some((c) => /ClearAll/i.test(c)), 'console build has no ClearAll')
    assert.ok(!generateLuaPlugin(commands).includes('ClearAll'), 'Lua plugin has no ClearAll')
    // The operator's live programmer is never touched: everything that selects,
    // sets or clears happens between Preview On and Preview Off.
    const on = commands.indexOf('Preview On')
    const off = commands.lastIndexOf('Preview Off')
    assert.equal(on, 0, 'Preview On comes first')
    assert.equal(off, commands.length - 1, 'Preview Off comes last')
    assert.equal(commands.filter((c) => /^Preview/.test(c)).length, 2)
  }
})

test('every store starts from a programmer with our groups knocked out', () => {
  // ClearActive alone left the circle's Tilt in DP Move Pan on onPC 2.5.1.1:
  // setting Pan re-activates a deactivated Tilt (same activation group).
  for (const session of sessions) {
    const commands = commandsOf(session)
    const groups = session.fixtureGroups.map((g) => `Off Group "${g.maGroupName}"`)
    let chunk = []
    for (const command of commands) {
      if (command.startsWith('Store Sequence')) {
        const firstValue = chunk.findIndex((c) => /^(Attribute|At |Step)/.test(c))
        for (const off of groups) {
          const at = chunk.lastIndexOf(off)
          assert.ok(at >= 0 && at < firstValue, `${off} before ${command}`)
        }
        chunk = []
      } else chunk.push(command)
    }
  }
})

test('targets are read from the commands themselves', () => {
  const layered = scriptTargets(commandsOf({ fixtureGroups: [{ ...movers, attributes: { ...movers.attributes, zoom: true } }, pars], show: { positionPreset: '2.1' } }))
  assert.deepEqual(layered.sequences.map((s) => s.no), [901, 902, 903, 904, 905, 906, 907, 908])
  assert.deepEqual(layered.sequences.map((s) => s.label), SEQUENCE_SLOTS.map((s) => s.label))
  assert.deepEqual(layered.matricks.map((m) => m.no), MATRICKS_POOL.map((_, i) => 901 + i))
  assert.ok(layered.matricks.every((m) => m.label.startsWith('DP MAtricks ')))
  const targets = scriptTargets(commandsOf({ fixtureGroups: [movers, pars], show: { looks: 'cues' } }))
  assert.deepEqual(targets.sequences.map((s) => s.no), [901, 902, 903, 904, 905, 906, 907])
  assert.deepEqual(targets.sequences.map((s) => s.label), CUE_SLOTS.map((s) => s.label))
  assert.deepEqual(targets.matricks, [])
  assert.deepEqual(targets.speedMasters.map((m) => m.no), [1, 2])
  assert.deepEqual(targets.speedMasters.map((m) => m.label), ['DP Beat', 'DP Move'])
  assert.deepEqual(scriptProblems(commandsOf({ fixtureGroups: [movers, pars] })), [])
})

test('clobber check against a real show dump', () => {
  const blind = checkTargets(dump, scriptTargets(commandsOf({ fixtureGroups: [movers, pars] })))
  assert.equal(blind.status, 'failed')
  assert.ok(blind.problems.some((p) => /901/.test(p)))
  assert.ok(blind.problems.some((p) => /Speed master 1/.test(p)))
  const free = { fixtureGroups: [movers, pars], show: { seqStart: 903, beatSpeedMaster: 4, moveSpeedMaster: 5 } }
  assert.equal(checkTargets(dump, scriptTargets(commandsOf(free))).status, 'passed')
  // Outside the block the reader looked at nothing is known (the old layout: no MAtricks past the pool's end).
  const far = { fixtureGroups: [movers, pars], show: { seqStart: 1301, beatSpeedMaster: 4, moveSpeedMaster: 5, looks: 'cues' } }
  assert.equal(checkTargets(dump, scriptTargets(commandsOf(far))).status, 'not-checked')
  // A rebuild: the slots hold the app's own sequences and labelled speed masters.
  const built = {
    ...dump,
    seqUsed: [...dump.seqUsed, 903, 904, 905, 906, 907, 908, 909, 910],
    seq: SEQUENCE_SLOTS.map((s) => ({ no: 903 + s.offset, name: s.label })),
    mat: [{ no: 903, name: 'DP MAtricks Phase spread' }, { no: 904, name: 'DP MAtricks Unison#2' }],
    speed: dump.speed.map((m) => (m.no === 4 ? { ...m, name: 'DP Beat', refs: 3 } : m.no === 5 ? { ...m, name: 'DP Move', refs: 6 } : m)),
  }
  assert.equal(checkTargets(built, scriptTargets(commandsOf(free))).status, 'passed')
  // grandMA3 names a copy "DP Looks#2" when "DP Looks" is taken elsewhere (seen on onPC).
  const suffixed = { ...built, seq: built.seq.map((s) => ({ ...s, name: `${s.name}#2` })) }
  assert.equal(checkTargets(suffixed, scriptTargets(commandsOf(free))).status, 'passed')
  assert.ok(isOwnName('DP Hit#12', 'DP Hit'))
  for (const name of ['DP Hit #2', 'DP Hit#', 'DP Hit#2x', 'DP Hitter', 'X DP Hit', undefined]) assert.ok(!isOwnName(name, 'DP Hit'), name)
  // A console in Preview fails the check: Build would use the operator's preview programmer.
  // MAtricks: an operator's object in the block fails; a dump without the MAtricks read knows nothing.
  const theirs = checkTargets({ ...dump, mat: [{ no: 905, name: 'Operator wings' }] }, scriptTargets(commandsOf(free)))
  assert.equal(theirs.status, 'failed')
  assert.match(theirs.problems.join(' '), /MAtricks 905/)
  assert.equal(checkTargets(shown, scriptTargets(commandsOf(free))).status, 'not-checked')
  assert.equal(checkTargets({ ...dump, mat: undefined }, scriptTargets(commandsOf({ ...free, show: { ...free.show, looks: 'cues' } }))).status, 'passed', 'the old layout writes no MAtricks')
  // The MAtricks pool ends at 1000 while sequences go on: past it a MAtricks cannot be stored, so the check fails.
  const high = { fixtureGroups: [movers, pars], show: { seqStart: 995, beatSpeedMaster: 4, moveSpeedMaster: 5 } }
  const past = checkTargets(dump, scriptTargets(commandsOf(high)))
  assert.equal(past.status, 'failed')
  assert.match(past.problems.join(' '), /MAtricks 1001 cannot exist/)
  assert.ok(!/MAtricks 1000 /.test(past.problems.join(' ')))
  assert.match(buildShowPlan(high).warnings.join(' '), /pool ends at 1000/)
  assert.equal(checkTargets({ ...dump, matSize: undefined }, scriptTargets(commandsOf(free))).status, 'not-checked', 'pool size unread: nothing known')
  // Phasers that use a speed master do not count as its references (onPC 2.5.1.1): a moved level fails, an unread one is unknown.
  const moved = checkTargets({ ...dump, speed: dump.speed.map((m) => (m.no === 5 ? { ...m, fader: 13 } : m)) }, scriptTargets(commandsOf(free)))
  assert.equal(moved.status, 'failed')
  assert.match(moved.problems.join(' '), /Speed master 5 has been moved/)
  assert.equal(checkTargets({ ...dump, speed: dump.speed.map(({ fader, ...m }) => m) }, scriptTargets(commandsOf(free))).status, 'not-checked')
  const preview = checkTargets({ ...dump, preview: true }, scriptTargets(commandsOf(free)))
  assert.equal(preview.status, 'failed')
  assert.match(preview.problems.join(' '), /Preview/)
})

test('the build stops after Preview On unless the console confirms Preview', async () => {
  const commands = commandsOf({ fixtureGroups: [movers, pars] })
  const send = async (answers, list = commands) => {
    const sent = []
    const run = async (part) => { sent.push(...part); return { success: true, sent: part.length } }
    const result = await runBuild(list, { run, inPreview: async () => answers.shift() })
    assert.equal(result.sent, sent.length)
    return { sent, result }
  }
  // Before Preview On: not in Preview. After it: in Preview.
  for (const [after, expected] of [[false, 1], [null, 1], [true, commands.length]]) {
    const { sent, result } = await send([false, after, false])
    assert.equal(sent.length, expected, String(after))
    assert.equal(result.success, after === true)
    assert.equal(sent[0], 'Preview On')
  }
  // After Preview Off the console must answer, out of Preview: silence means it is gone.
  for (const end of [null, true]) {
    const { sent, result } = await send([false, true, end])
    assert.equal(sent.length, commands.length)
    assert.equal(result.success, false, String(end))
    assert.match(result.error, /did not answer/)
  }
  // Already in Preview (or no answer) when sending: nothing goes out.
  for (const before of [true, null]) assert.equal((await send([before, true])).sent.length, 0)
  // Removal lists have no Preview framing and go out as they are.
  const removal = ['Off Sequence 903', 'Delete Sequence 903 /NoConfirmation']
  assert.deepEqual((await send([], removal)).sent, removal)
})

test('build gate: only a passed check for exactly these numbers and this console', () => {
  const free = { fixtureGroups: [movers, pars], show: { seqStart: 903, beatSpeedMaster: 4, moveSpeedMaster: 5 } }
  const commands = commandsOf(free)
  assert.equal(buildGate({ commands, check: null, host: HOST }).ok, false)
  assert.match(buildGate({ commands, check: null, host: HOST }).reason, /not run/i)
  const check = passedCheck(commands)
  assert.deepEqual(buildGate({ commands, check, host: HOST }), { ok: true, reason: '' })
  // Changing the sequence start or a speed master resets the check to "not run".
  const moved = commandsOf({ ...free, show: { ...free.show, seqStart: 910 } })
  assert.match(buildGate({ commands: moved, check, host: HOST }).reason, /not run/i)
  const otherMaster = commandsOf({ ...free, show: { ...free.show, moveSpeedMaster: 6 } })
  assert.match(buildGate({ commands: otherMaster, check, host: HOST }).reason, /not run/i)
  assert.match(buildGate({ commands, check, host: '10.0.0.9' }).reason, /not run/i)
  // A failed check says what is wrong.
  const blind = commandsOf({ fixtureGroups: [movers, pars] })
  const failed = buildGate({ commands: blind, check: passedCheck(blind), host: HOST })
  assert.equal(failed.ok, false)
  assert.match(failed.reason, /901/)
  // Edited scripts: ClearAll or writes the check does not cover are refused.
  assert.match(buildGate({ commands: [...commands, 'ClearAll'], check, host: HOST }).reason, /ClearAll/)
  // Only the shapes Build itself writes are allowed, inside one Preview block.
  const body = commands.slice(1, -1)
  for (const line of [
    'Store Preset 4.7', 'Delete Sequence 903 Thru /NoConfirmation', 'Copy Sequence 903 At 5',
    'Assign Sequence 903 At Page 1.201', 'Del Seq 5', 'Macro 3', 'Clear', 'Preview Off', 'ClearAll',
    'Delete MAtricks 903 /NoConfirmation', 'Assign MAtricks 4 At Cue 1 Part 0.1', 'Store MAtricks 903', 'Copy MAtricks 1 At 903',
  ]) {
    const edited = ['Preview On', ...body.slice(0, 5), line, ...body.slice(5), 'Preview Off']
    const gate = buildGate({ commands: edited, check: passedCheck(edited), host: HOST })
    assert.equal(gate.ok, false, line)
    assert.throws(() => generateLuaPlugin(edited), undefined, line)
  }
  assert.equal(buildGate({ commands: body, check: passedCheck(body), host: HOST }).ok, false, 'no Preview framing')
})

test('removal deletes only sequences the console names as the app\'s own', () => {
  const plan = buildShowPlan({ fixtureGroups: [movers, pars] })
  // In this show 901 and 902 are the operator's: nothing may be deleted.
  assert.deepEqual(removalCommands(plan, dump).filter((c) => c.startsWith('Delete')), [])
  assert.deepEqual(removalCommands(plan, null), [])
  const ours = { ...dump, seq: [{ no: 901, name: 'Song A' }, { no: 903, name: 'DP Move Circle' }, { no: 907, name: 'DP Hit#2' }, { no: 905, name: 'DP Hit' }] }
  const commands = removalCommands(plan, ours)
  assert.deepEqual(commands.filter((c) => c.startsWith('Delete')), [
    'Delete Sequence 903 /NoConfirmation', 'Delete Sequence 907 /NoConfirmation',
  ])
  assert.ok(!commands.some((c) => /Thru/.test(c)))
  // the layered layout's labels and its MAtricks count too
  const layered = { ...dump, seq: [{ no: 901, name: 'DP Colour' }, { no: 905, name: 'DP Dimmer FX#3' }], mat: [{ no: 901, name: 'DP MAtricks Phase spread' }, { no: 902, name: 'Operator' }, { no: 908, name: 'DP MAtricks Shuffle' }] }
  assert.deepEqual(removalCommands(plan, layered).filter((c) => c.startsWith('Delete')), [
    'Delete Sequence 901 /NoConfirmation', 'Delete Sequence 905 /NoConfirmation',
    'Delete MAtricks 901 /NoConfirmation', 'Delete MAtricks 908 /NoConfirmation',
  ])
})

test('removal switches every sequence off before the first delete, MAtricks last, a second apart', () => {
  const plan = buildShowPlan({ fixtureGroups: [movers, pars] })
  const layered = { ...dump, seq: [{ no: 901, name: 'DP Colour' }, { no: 905, name: 'DP Dimmer FX' }], mat: [{ no: 901, name: 'DP MAtricks Phase spread' }] }
  assert.deepEqual(removalCommands(plan, layered), [
    'Off Sequence 901', 'Off Sequence 905',
    'Delete Sequence 901 /NoConfirmation', 'Delete Sequence 905 /NoConfirmation',
    'Delete MAtricks 901 /NoConfirmation',
  ])
  assert.ok(REMOVAL_INTERVAL_MS >= 1000)
})

test('removal finds every variant in the block whatever its slot, and gives the speed masters back', () => {
  const plan = buildShowPlan({ fixtureGroups: [movers, pars], show: { beatSpeedMaster: 12, moveSpeedMaster: 13 } })
  const built = {
    ...dump,
    seq: [{ no: 904, name: 'DP Movement' }],
    // a pool reordered since the build: Shuffle and Four wings sit in other slots now
    mat: [{ no: 902, name: 'DP MAtricks Four wings' }, { no: 903, name: 'DP MAtricks Shuffle#2' }, { no: 904, name: 'Operator' }],
    speed: [{ no: 12, name: 'DP Beat', refs: 0, fader: 64 }, { no: 13, name: 'DP Move#2', refs: 0, fader: 36 }, { no: 1, name: 'SongSpd', refs: 220, fader: 50 }],
  }
  assert.deepEqual(removalCommands(plan, built), [
    'Off Sequence 904', 'Delete Sequence 904 /NoConfirmation',
    'Delete MAtricks 902 /NoConfirmation', 'Delete MAtricks 903 /NoConfirmation',
    'Label Master 3.12 "Speed12"', 'Master 3.12 At BPM 60', 'Label Master 3.13 "Speed13"', 'Master 3.13 At BPM 60',
  ])
  const operators = { ...built, speed: [{ no: 12, name: 'Speed12', refs: 0, fader: 50 }, { no: 13, name: 'Chase speed', refs: 3, fader: 50 }] }
  assert.ok(!removalCommands(plan, operators).some((c) => c.includes('Master')), 'a master the app did not label is left alone')
})

test('the reader reports the MAtricks pool, and leaves it out when it cannot read it', () => {
  const lua = readerSource()
  assert.match(lua, /DataPool\(\)\.MAtricks/)
  assert.match(lua, /mat = mat/)
  assert.ok(!/["\\]/.test(lua), 'no double quotes or backslashes on the command line')
})

const hasLua = (() => { try { execFileSync('lua', ['-v'], { stdio: 'ignore' }); return true } catch { return false } })()

test('the Lua plugin runs the same check and refuses on a clash', { skip: !hasLua && 'lua not installed' }, () => {
  const free = { fixtureGroups: [movers, pars], show: { seqStart: 903, beatSpeedMaster: 4, moveSpeedMaster: 5 } }
  const lua = generateLuaPlugin(commandsOf(free))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-lua-'))
  const run = (sequences, speed, { startInPreview = false, previewWorks = true, mats = '{}', plugin = lua } = {}) => {
    const fake = `
      local env = '${startInPreview ? 'Preview' : 'Normal'}'
      function Programmer() return { Parent = function() return { Name = env } end } end
      local seqs = {${sequences.map(([no, name]) => `[${no}] = { Name = '${name}' }`).join(', ')}}
      local speed = {${speed.map(([no, name, refs, level = 50]) => `[${no}] = { Name = '${name}', GetReferences = function() return {${Array(refs).fill('1').join(',')}} end, GetFader = function() return ${level} end }`).join(', ')}}
      function DataPool() return { Sequences = seqs, MAtricks = ${mats} } end
      function ShowData() return { Masters = { Speed = speed } } end
      sent = 0
      function Cmd(c)
        sent = sent + 1
        if c == 'Preview On' and ${previewWorks} then env = 'Preview' elseif c == 'Preview Off' then env = 'Normal' end
      end
      function Printf(s) print(s) end
      local main = dofile('${path.join(dir, 'plugin.lua')}')
      main()
      print('SENT ' .. sent)`
    fs.writeFileSync(path.join(dir, 'plugin.lua'), plugin)
    fs.writeFileSync(path.join(dir, 'run.lua'), fake)
    return execFileSync('lua', [path.join(dir, 'run.lua')], { encoding: 'utf8' })
  }
  const defaults = [[4, 'Speed4', 0], [5, 'Speed5', 0]]
  assert.match(run([[901, 'Song A']], defaults), /SENT [1-9]\d*/)
  const clash = run([[906, 'Operator FX']], defaults)
  assert.match(clash, /SENT 0/)
  assert.match(clash, /906/)
  assert.match(run([], [[4, 'Speed4', 2], [5, 'Speed5', 0]]), /SENT 0/)
  assert.match(run([], [[4, 'Speed4', 0], [5, 'Speed5', 0, 13]]), /SENT 0/)
  assert.match(run([[903, 'DP Colour#2'], [904, 'DP Base']], [[4, 'DP Beat', 9], [5, 'DP Move', 4]]), /SENT [1-9]\d*/)
  const matClash = run([], defaults, { mats: "{ [906] = { Name = 'Operator wings' } }" })
  assert.match(matClash, /MAtricks 906/)
  assert.match(matClash, /SENT 0/)
  assert.match(run([], defaults, { mats: "{ [904] = { Name = 'DP MAtricks Unison' } }" }), /SENT [1-9]\d*/)
  assert.match(run([], defaults, { mats: 'nil' }), /SENT 0/)
  const pastEnd = run([], defaults, { plugin: generateLuaPlugin(commandsOf({ ...free, show: { ...free.show, seqStart: 995 } })) })
  assert.match(pastEnd, /MAtricks 1001 is past the end/)
  assert.match(pastEnd, /SENT 0/)
  const inPreview = run([], defaults, { startInPreview: true })
  assert.match(inPreview, /SENT 0/)
  assert.match(inPreview, /Preview/)
  // Preview On did not take: only Preview On and Preview Off went out.
  assert.match(run([], defaults, { previewWorks: false }), /Preview did not start[\s\S]*SENT 2\b/)
})
