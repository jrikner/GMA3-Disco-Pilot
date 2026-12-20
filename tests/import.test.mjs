import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildPingCommand, buildReaderCommands, readerSource } from '../src/ma3/reader.js'
import { createAssembler, pickReplyAddress } from '../src/ma3/importShow.js'
import { recommend, buildPatch, classifyType, presetRgb, uncoveredGroups } from '../src/ma3/recommend.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

// A real answer from onPC 2.5.1.1 (scripts/capture-show-dump.mjs).
const captured = JSON.parse(fs.readFileSync(new URL('./fixtures/show-dump.json', import.meta.url)))
// The capture predates the level read: these are the speed master levels the same show read back later.
const LEVELS = { 4: 55.8, 5: 13, 16: 100 }
const dump = { ...captured, speed: captured.speed.map((m) => ({ ...m, fader: LEVELS[m.no] ?? 50 })) }

test('reader survives the MA3 command line', () => {
  assert.doesNotMatch(readerSource(), /["\\\n]|--|\]==\]/)
  const commands = buildReaderCommands({ host: '192.168.1.20', token: 'abc' })
  for (const command of commands) {
    assert.ok(command.length <= 1500, 'onPC drops long commands')
    assert.match(command, /^Lua "[^"]*"$/)
  }
  assert.match(commands.at(-1), /f\('192\.168\.1\.20',9124,'abc',901,1200\)/)
  assert.throws(() => buildReaderCommands({ host: `x') os.exit() ('`, token: 'abc' }))
  // Read-only: no command keyword that changes the show.
  assert.doesNotMatch(readerSource(), /\bCmd|Store|Delete|Assign|SelFix|\.Set\b|:Set\(/)
})

test('ping is one short command that survives the command line', () => {
  const command = buildPingCommand({ host: '127.0.0.1', token: 'abc' })
  assert.match(command, /^Lua "[^"\\]*"$/)
  assert.ok(command.length < 400)
  assert.match(command, /'abc'.*Version\(\).*'127\.0\.0\.1',9124/)
  assert.throws(() => buildPingCommand({ host: '1.2.3.4', token: `a') x('` }))
})

test('answer pieces are assembled in order and gaps are not accepted', () => {
  const text = JSON.stringify({ show: 'x', list: [1, 2, 3] })
  const a = createAssembler('tok')
  assert.equal(a.add(['other', 1, 1, '{}']).done, false)
  assert.equal(a.add(['tok', 2, 2, text.slice(10)]).done, false)
  assert.deepEqual(a.add(['tok', 1, 2, text.slice(0, 10)]).dump, { show: 'x', list: [1, 2, 3] })
  assert.match(createAssembler('tok').add(['tok', 0, 0, 'boom']).error, /boom/)
  const gap = createAssembler('tok')
  gap.add(['tok', 1, 3, 'a'])
  assert.equal(gap.progress(), '1 of 3 pieces arrived')
})

test('reply address follows the console', () => {
  assert.equal(pickReplyAddress('127.0.0.1', ['192.168.1.5']), '127.0.0.1')
  assert.equal(pickReplyAddress('192.168.1.80', ['10.0.0.4', '192.168.1.5']), '192.168.1.5')
  assert.equal(pickReplyAddress('192.168.1.80', []), null)
})

test('fixture types are classified from real attributes', () => {
  const byName = (name) => classifyType(dump.types.find((t) => t.name === name))
  assert.equal(byName('Rivale Profile').fixtureType, 'Moving Head (Spot)')
  assert.equal(byName('MAC Aura XIP').fixtureType, 'Moving Head (Wash)')
  assert.equal(byName('Laser Beam 300IP').fixtureType, 'Moving Head (Beam)')
  assert.equal(byName('SixBar 1000').fixtureType, 'LED Bar / Batten')
  assert.equal(byName('SixBar 1000').attributes.pt, false)
})

test('recommended groups: one per fixture type, never effects devices', () => {
  const rec = recommend(dump)
  const ticked = rec.groups.filter((g) => g.recommended)
  const names = ticked.map((g) => g.name)
  for (const expected of ['SPOT -klar', 'WASH -klar', 'BEAM -klar']) assert.ok(names.includes(expected), expected)
  assert.equal(new Set(ticked.map((g) => g.typeIndex)).size, ticked.length)
  for (const g of rec.groups.filter((x) => /fire|co2/i.test(x.name))) {
    assert.equal(g.hazard, true, g.name)
    assert.equal(g.recommended, false, g.name)
  }
  assert.ok(ticked.every((g) => g.fixtureType !== 'Other' && g.pure))
})

test('colour presets are matched by stored values', () => {
  assert.deepEqual(presetRgb({ c: [['ColorRGB_R', 100], ['ColorRGB_G', 0], ['ColorRGB_B', 0]] }), [100, 0, 0])
  assert.deepEqual(presetRgb({ c: [['ColorRGB_C', 100], ['ColorRGB_M', 0], ['ColorRGB_Y', 0]] }), [0, 100, 100])
  assert.equal(presetRgb({ c: [['Color1', 8]] }), null)
  const { colors, usePresets } = recommend(dump)
  assert.equal(colors.red.name, 'RED')
  assert.equal(colors.green.name, 'GREEN')
  assert.equal(colors.blue.name, 'BLUE')
  assert.equal(colors.white.name, 'WHITE')
  assert.equal(colors.magenta.name, 'PINK') // exact name beats the closer LIGHT PINK
  assert.equal(Object.keys(colors).length, 9)
  // This show's presets hold nothing for the MAC Aura washes, so presets are not switched on unasked.
  const rec = recommend(dump)
  assert.ok(uncoveredGroups(rec, [2]).some((g) => g.name === 'WASH -klar'))
  assert.deepEqual(uncoveredGroups(rec, [1]), [])
  assert.equal(usePresets, false)
  const universal = { ...dump, color: dump.color.map((p) => ({ ...p, m: 'Universal' })) }
  assert.equal(recommend(universal).usePresets, true)
})

test('numbers move off sequences and speed masters the show already uses', () => {
  const { numbers } = recommend(dump)
  assert.equal(numbers.seqConflict, true) // 901 and 902 hold the operator's sequences
  for (let n = numbers.seqStart; n < numbers.seqStart + 7; n += 1) assert.ok(!dump.seqUsed.includes(n))
  assert.match(numbers.beatConflict, /SongSpd/)
  // 4 and 5 have default names and no references, but their levels were moved: phasers may use them.
  assert.deepEqual([numbers.beatSpeedMaster, numbers.moveSpeedMaster], [6, 7])
  const free = recommend({ ...dump, seqUsed: [], speed: dump.speed.map((m) => ({ ...m, refs: 0, name: `Speed${m.no}` })) }).numbers
  assert.deepEqual([free.seqStart, free.beatSpeedMaster, free.moveSpeedMaster, free.seqConflict], [901, 1, 2, false])
})

test('a position preset named by the word alone ticks no other presets', () => {
  const pos = ['Home', 'Crowd', 'Singer', 'Ceiling', 'Mirror ball', 'FOH'].map((name, i) => ({ no: i + 1, name }))
  const { position } = recommend({ ...dump, pos })
  assert.equal(position.name, 'Home')
  assert.deepEqual(position.more, [])
})

test('apply builds session rows only for what was ticked', () => {
  const rec = recommend(dump)
  const patch = buildPatch(rec, { groupNos: [1, 2], useColors: true, usePosition: false, useNumbers: true })
  assert.deepEqual(patch.fixtureGroups.map((g) => g.maGroupName), ['SPOT -klar', 'WASH -klar'])
  assert.equal(patch.fixtureGroups[0].attributes.pt, true)
  assert.equal(patch.show.colorMode, 'presets')
  assert.equal(patch.show.colorPresets.red, '4.3')
  assert.equal(patch.show.positionPreset, '')
  assert.equal(patch.show.beatSpeedMaster, 6)
  const moving = buildPatch(rec, { groupNos: [1], useColors: false, usePosition: true, useNumbers: false })
  assert.equal(moving.show.positionPreset, '2.1001, 2.1003, 2.1005, 2.1006, 2.1009, 2.1010') // straight down, fans, ambient, creatives
  const untouched = buildPatch(rec, { groupNos: [], useColors: false, usePosition: false, useNumbers: false })
  assert.equal(untouched.show.colorMode, 'rgb')
  assert.equal(untouched.show.seqStart, 901)
})

test('a sequence start outside the checked block is "not checked", never free', () => {
  const far = recommend(dump, { seqStart: 1301 }).numbers
  assert.equal(far.seqConflict, 'not-checked')
  assert.ok(far.seqStart >= 901 && far.seqStart + 7 <= 1200, 'suggests a block that was checked')
  // The reader can be told to look at the exact block as well.
  const reader = buildReaderCommands({ host: '192.168.1.20', token: 'abc', seqFrom: 1301, seqTo: 1308 })
  assert.match(reader.at(-1), /f\('192\.168\.1\.20',9124,'abc',1301,1308\)/)
  assert.throws(() => buildReaderCommands({ host: '1.2.3.4', token: 'abc', seqFrom: '1); os.exit(' }))
  const checked = { ...dump, seqRange: [901, 1500] } // covers every preset from 1301, isolating the MAtricks limit
  assert.equal(recommend({ ...checked, seqRange: [800, 1200] }, { seqStart: 801 }).numbers.seqConflict, false)
  assert.equal(recommend({ ...checked, seqRange: [800, 1200], seqUsed: [...dump.seqUsed, 803] }, { seqStart: 801 }).numbers.seqConflict, true)
  // The MAtricks pool ends at 1000 (onPC 2.5.1.1): a checked, empty block past it is still not free.
  const past = recommend(checked, { seqStart: 1301 }).numbers
  assert.equal(past.seqConflict, true)
  assert.ok(past.seqStart + 7 <= 1000, `suggests ${past.seqStart}`)
})

test('a block whose MAtricks numbers are taken is not recommended', () => {
  const taken = recommend({ ...dump, mat: [{ no: 905, name: 'Operator wings' }] }, { seqStart: 903 }).numbers
  assert.equal(taken.seqConflict, true)
  assert.ok(taken.seqStart > 905, `suggests ${taken.seqStart}`)
})

test('positions: per group, only presets that reach the group, never aimed at the crowd or the ceiling', () => {
  // Group A presets were stored for the spots (type 1), Group B for the washes (type 2).
  const typed = { ...dump, pos: dump.pos.map((p) => ({ ...p, ty: /^Group A/.test(p.name) ? [1] : /^Group B/.test(p.name) ? [2] : [] })) }
  const rec = recommend(typed)
  const names = (no) => rec.groupPositions[no].map((p) => p.name)
  assert.ok(names(1).length >= 2 && names(1).every((n) => n.startsWith('Group A')), names(1).join(', '))
  assert.ok(names(2).every((n) => n.startsWith('Group B')), names(2).join(', '))
  assert.equal(names(1)[0], 'Group A Straight Down', 'position words first')
  for (const no of Object.keys(rec.groupPositions)) {
    for (const n of names(no)) assert.ok(!/blind|audience|\bup\b|release|remove/i.test(n), n)
  }
  assert.ok(!rec.groupPositions[3], 'a group without pan and tilt gets no positions')
  assert.ok(!rec.groupPositions[8], 'no preset holds values for the beams: nothing is offered')
  const patch = buildPatch(rec, { groupNos: [1, 2, 8], useColors: false, usePosition: true, useNumbers: false })
  assert.deepEqual(Object.keys(patch.show.groupPositions), ['SPOT -klar', 'WASH -klar', 'BEAM -klar'])
  assert.ok(patch.show.groupPositions['SPOT -klar'].startsWith('2.1001'))
  assert.equal(patch.show.groupPositions['BEAM -klar'], '', 'a mover group nothing reaches gets no positions, not the shared list')
  // The reader says which groups a preset reaches: a preset of the right type stored for other fixtures does not count.
  const reached = recommend({ ...typed, pos: typed.pos.map((p) => ({ ...p, gr: /Fan/.test(p.name) ? [1] : [] })) })
  assert.ok(reached.groupPositions[1].length >= 1 && reached.groupPositions[1].every((p) => /Fan/.test(p.name)), reached.groupPositions[1].map((p) => p.name).join(', '))
  assert.ok(!reached.groupPositions[2], 'the type matches, but no preset holds the group\'s fixtures')
  // the unsafe-name rule on its own, including a word at the start of a name
  const named = recommend({ ...dump, pos: ['Down', 'Up', 'Audience Down', 'Blind', 'Release', 'Remove pos', 'Front'].map((name, i) => ({ no: i + 1, name, ty: [1] })) })
  assert.deepEqual(named.groupPositions[1].map((p) => p.name), ['Down', 'Front'])
  assert.deepEqual([named.position.name, ...named.position.more.map((p) => p.name)], ['Down', 'Front'])
  assert.deepEqual(recommend(dump).groupPositions, {}, 'an older reader: no per-group lists')
})

test('positions: a global preset reaches every group of its fixture type; a selective one only the fixtures stored', () => {
  // Groups 1 and 17 are both spots (type 1); both presets were stored with group 1's fixtures.
  const pos = [{ no: 5, name: 'Home', m: 'Global', ty: [1], gr: [1] }, { no: 6, name: 'Down', m: 'Selective', ty: [1], gr: [1] }]
  const rec = recommend({ ...dump, pos })
  assert.deepEqual(rec.groupPositions[1].map((p) => p.name).sort(), ['Down', 'Home'])
  assert.deepEqual(rec.groupPositions[17].map((p) => p.name), ['Home'])
  assert.ok(!rec.groupPositions[2], 'a global preset holds nothing for another type')
})

test('the recommended block leaves room for every MAtricks variant', () => {
  // MAtricks 909 taken: a block starting at 901 would overwrite it with the ninth variant
  const rec = recommend({ ...dump, seqUsed: [], mat: [{ no: 909, name: 'Operator' }], matSize: 1000 }).numbers
  assert.ok(rec.seqStart > 909, `start ${rec.seqStart}`)
})

test('positions: a global preset still reaches a mixed group it holds, even when that group\'s main type is another', () => {
  // Group 16 made a mix of washes (type 18, its main type) and spots (type 1); the preset holds only spot data.
  const groups = dump.groups.map((g) => (g.no === 16 ? { ...g, t: [[18, 20], [1, 8]], n: 28 } : g))
  const rec = recommend({ ...dump, groups, pos: [{ no: 5, name: 'Home', m: 'Global', ty: [1], gr: [16] }] })
  assert.deepEqual((rec.groupPositions[16] || []).map((p) => p.name), ['Home'])
})

test('positions: never the app\'s own movement presets, from an import or from saved settings', () => {
  const pos = [{ no: 1, name: 'Home', m: 'Universal', ty: [1] }, { no: 901, name: 'DP Circle', m: 'Universal', ty: [1] }, { no: 902, name: 'DP Pan sweep', m: 'Universal', ty: [1] }]
  const rec = recommend({ ...dump, pos })
  for (const list of Object.values(rec.groupPositions)) assert.deepEqual(list.map((p) => p.preset), ['2.1'])
  assert.deepEqual([rec.position, ...rec.position.more].map((p) => p.preset), ['2.1'])
  // A list saved by an earlier import still names them: the plan leaves them out.
  const show = { groupPositions: { Movers: '2.1, 2.901, 2.902' }, positionPreset: '2.901, 2.1' }
  const plan = buildShowPlan({ fixtureGroups: [{ maGroupName: 'Movers', attributes: { pt: true, rgb: true } }], show })
  assert.equal(plan.positions, 1)
})

test('number suggestions cover each preset pool through its last generated slot', () => {
  const empty = { ...dump, seqUsed: [], mat: [], presets: [] }
  const occupied = { ...empty, presets: [{ pool: 4, no: 920, name: 'Operator' }] }
  const rec = recommend(occupied)
  assert.equal(rec.numbers.seqConflict, true)
  assert.equal(rec.numbers.seqStart, 921)
  assert.equal(recommend({ ...occupied, seqRange: [901, 920] }).numbers.seqStart, null)
  assert.equal(recommend({ ...empty, presets: [{ pool: 2, no: 920 }] }).numbers.seqStart, 901)
  assert.equal(recommend(occupied, { looks: 'cues' }).numbers.seqStart, 921, 'legacy settings still build recipes')
})
