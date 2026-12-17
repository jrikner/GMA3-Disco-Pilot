import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { installCommands, layoutTestCommand, parseLayoutReply, syncCommand, tileStates, removeCommand, applyPress, TILES } from '../src/ma3/liveLayout.js'
import { recipePlayback } from '../src/ma3/recipePlayback.js'
import { buildRecipePlan } from '../src/ma3/showPlan.js'

const lua = process.env.LUA || 'lua'
const missing = spawnSync(lua, ['-v']).error?.code === 'ENOENT'
const desk = (...lines) => {
  const script = fileURLToPath(new URL('./fixtures/layoutDesk.lua', import.meta.url))
  const result = spawnSync(lua, [script], { input: lines.flat().join('\n') + '\n', encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return result.stdout.trim().split('\n').map(s => s.split('\t'))
}
const host = '127.0.0.1'
const session = '1'.repeat(32)
const token = 'abc123'
const install = installCommands({ host, config: { token }, show: 'practice' })
const relink = installCommands({ host, config: { token: 'retry' }, show: 'practice' })
const frame = (bpm, n = 1) => syncCommand(tileStates({ bpm, genre: 'rock' }), { token, host, session, frame: n })
const luaTest = (title, fn) => test(title, {skip: missing && 'Lua 5.4+ is required'}, fn)

luaTest('MA3 uploads, reconnects in place and removes only its own numbers', () => {
  const record = parseLayoutReply('built abc123 2 930 949 950 972')
  const rows = desk(install, '!counts', relink, '!counts', removeCommand(record), '!counts', relink)
  assert.deepEqual(rows[0], ['/dp/built', 'abc123 built abc123 2 930 949 950 972', host, '9124'])
  assert.deepEqual(rows[1].slice(2), ['2', '23', '27'])
  assert.equal(rows[2][1], 'retry linked abc123 2 930 949 950 972')
  assert.deepEqual(rows[1], rows[3])
  assert.equal(rows[4][1], 'abc123 removed 2 930 950')
  assert.deepEqual(rows[5].slice(2), ['1','3','4'])
  assert.equal(rows[6][1], 'retry built abc123 2 930 949 950 972')
})

luaTest('disarmed display test confirms the tiles without forwarding a macro press', () => {
  const record = parseLayoutReply('built abc123 2 930 949 950 972')
  const rows = desk(install, layoutTestCommand(record, host, session), '!tile 3', '!tile 4', '!press 6')
  assert.deepEqual(rows.slice(1), [
    ['/dp/synced', session+' 1 ok', host, '9124'],
    ['tile','3','DISARMED','215','135','0'],
    ['tile','4','SYNC TEST OK','24','150','70'],
  ])
})

luaTest('MA3 reads actual element links, acknowledges paint, forwards presses and marks link loss', () => {
  const rows = desk(install, '!reorder', frame(128), '!tile 1', '!tile 2', '!press 6',
    frame(132, 3), frame(111, 2), '!tile 1', '!timeout', '!tile 4', '!press 6')
  assert.deepEqual(rows.slice(1), [
    ['/dp/synced', session+' 1 ok', host, '9124'],
    ['tile','1','128 BPM','25','70','140'],
    ['tile','2','Rock','25','70','140'],
    ['/dp/press', session+' 1 lock:techno',host,'9124'],
    ['/dp/synced',session+' 3 ok',host,'9124'],
    ['tile','1','132 BPM','25','70','140'],
    ['tile','4','APP LOST','200','30','30'],
  ])
})

luaTest('selection, show changes, plugin conflicts and lost packets refuse before mutation', () => {
  for (const before of ['!selection','!wrongshow','!conflict',null]) {
    const rows = desk(before || [], before ? install : install.filter((_, i) => i !== 2), '!counts')
    assert.match(rows[0][1], /^abc123 error /)
    assert.equal(rows[1][1], '0')
  }
})

luaTest('a changed macro blocks sync and removal without modifying the show', () => {
  const record = parseLayoutReply('built abc123 2 930 949 950 972')
  for (const edit of ['!rename', '!change']) {
    const rows = desk(install, '!counts', edit, frame(120), removeCommand(record), '!counts')
    assert.match(rows[2][1], /error .*Macro changed/)
    assert.match(rows[3][1], /error .*Macro changed/)
    assert.deepEqual(rows[4], rows[1])
  }
})

test('the sync path only permits display frames and strict controls', () => {
  const allow = recipePlayback(buildRecipePlan({ fixtureGroups: [{ maGroupName: 'Wash', attributes:{ rgb:true } }] }))
  const cmd = frame(127)
  assert.ok(allow(cmd, 'layout'))
  assert.ok(!allow(cmd, 'custom'))
  for (const invalid of [cmd+'; Off Sequence 908',cmd.replace('sync','build'),cmd.replace('9124','9999'),cmd.replace('127 BPM','" On Sequence 908 "')]) {
    assert.ok(!allow(invalid, 'layout'))
  }
  for (const action of ['blackout:', 'layer:beam:more', 'lock:pop:rock']) assert.ok(!applyPress(action, {}))
  assert.throws(() => syncCommand(tileStates(),{token:'bad"',host,session,frame:1}))
  assert.equal(parseLayoutReply('built abc123 2 930 948 950 972'), null)
  assert.equal(parseLayoutReply('linked abc123 2 930 949 950 972', ['movement']), null)
  assert.equal(TILES.length,23)
})

luaTest('a changed button set gets separate free slots, reconnects and leaves the first layout usable', () => {
  const available = ['dimmer','strobe']
  const reduced = id => installCommands({host,config:{token:id,available},show:'practice'})
  const rows = desk(install,reduced('small'),'!counts',reduced('again'),'!counts',frame(124))
  assert.match(rows[1][1], /^small built small 3 /)
  assert.equal(rows[3][1],rows[1][1].replace('small built','again linked'))
  assert.deepEqual(rows[2],rows[4])
  assert.equal(rows[5][1],session+' 1 ok')
  const record = parseLayoutReply(rows[1][1].slice(6),available)
  assert.equal(record.plugin,'DiscoPilotDinner1001')
  const test = layoutTestCommand(record,host,session)
  const result = desk(install,reduced('small'),test,removeCommand(record),frame(119))
  assert.equal(result[2][1],session+' 1 ok')
  assert.match(result[3][1],/^small removed 3 /)
  assert.equal(result[4][1],session+' 1 ok')
  const allow = recipePlayback(buildRecipePlan({ fixtureGroups: [{ maGroupName: 'Wash', attributes:{ rgb:true } }] }))
  const cmd = test.replace('"test ', '"sync ')
  assert.ok(allow(cmd,'layout'))
  assert.ok(!allow(cmd.replace('1001','1002'),'layout'))
  assert.throws(()=>layoutTestCommand({...record,plugin:"bad' name"},host,session))
})
