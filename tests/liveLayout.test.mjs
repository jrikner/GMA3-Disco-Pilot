import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLORS, TILES, applyPress, buildCommand, installCommands, parsePreview, parseBuilt, pluginSource, pressFromAllowed, statusCommand, tileStates,
} from '../src/ma3/liveLayout.js'

const index = (id) => TILES.findIndex((t) => t.id === id)

test('tiles do not overlap and stay on positive coordinates', () => {
  assert.equal(new Set(TILES.map((t) => t.id)).size, TILES.length)
  for (const a of TILES) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.w > 0 && a.h > 0, a.id)
    for (const b of TILES) {
      if (a === b) continue
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
      assert.ok(apart, `${a.id} overlaps ${b.id}`)
    }
  }
})

test('tile states follow the show', () => {
  const states = tileStates({
    bpm: 127.6, genre: 'techno', lockedGenre: 'techno', layers: { colour: 'deep-blue' },
    active: { dimmer: true, movement: true }, disabled: { movement: true }, capturing: true,
  })
  assert.equal(states[index('bpm')], `${COLORS.info}.128 BPM`)
  assert.equal(states[index('genre')], `${COLORS.on}.Techno LOCKED`)
  assert.equal(states[index('look')], `${COLORS.info}.DEEP BLUE`)
  assert.equal(states[index('auto')], `${COLORS.idle}.`)
  assert.equal(states[index('lock:techno')], `${COLORS.on}.`)
  assert.equal(states[index('layer:dimmer')], `${COLORS.on}.Dimmer`)
  assert.equal(states[index('layer:movement')], `${COLORS.alert}.Movement OFF`)

  const auto = tileStates({ genre: 'edm', blackout: true })
  assert.equal(auto[index('auto')], `${COLORS.on}.`)
  assert.equal(auto[index('lock:edm')], `${COLORS.info}.`)
  assert.equal(auto[index('look')], `${COLORS.alert}.BLACKOUT`)
  assert.equal(auto[index('app')], `${COLORS.warn}.APP: NO AUDIO`)
})

test('status command sends only what changed, or everything with the reply address', () => {
  const before = tileStates({ bpm: 120, genre: 'pop' })
  const after = tileStates({ bpm: 121, genre: 'pop' })
  assert.equal(statusCommand(before, before), null)
  assert.equal(statusCommand(after, before), `Plugin DiscoPilotDinner "s ${index('bpm') + 1}.${COLORS.info}.121 BPM"`)
  const full = statusCommand(after, after, { full: true, host: '10.0.0.5', port: 9124 })
  assert.match(full, /^Plugin DiscoPilotDinner "f 10\.0\.0\.5 9124 1\./)
  assert.equal(full.split('|').length, TILES.length)
  assert.ok(full.length < 1500, 'fits one command-line command')
  assert.equal((full.match(/"/g) || []).length, 2)
})

test('a press on the console runs the matching dashboard action', () => {
  const calls = []
  const controls = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) })
  for (const tile of TILES.filter((t) => t.action)) assert.ok(applyPress(tile.action, controls), tile.action)
  assert.deepEqual(calls[0], ['unlockGenre'])
  assert.deepEqual(calls[1], ['lockGenre', 'techno'])
  assert.deepEqual(calls.slice(-4), ['dimmer', 'movement', 'beam', 'strobe'].map(key => ['toggleEffect', key]))
  assert.equal(applyPress('fx:pan', controls), false)
  assert.equal(applyPress('lock:polka', controls), false)
  assert.equal(applyPress('rm -rf', controls), false)
})

test('the plugin survives the MA3 command line', () => {
  const source = pluginSource({ host: '10.0.0.5' })
  assert.ok(!/["\\]/.test(source), 'no double quotes or backslashes')
  assert.ok(!/--/.test(source), 'no comments (newlines become spaces)')
  assert.ok(!/@\w+@/.test(source), 'every placeholder filled')
  assert.ok(source.includes("local HOST, PORT = '10.0.0.5', 9124"))
  assert.throws(() => pluginSource({ host: 'x" Delete' }))

  const token='a'.repeat(32)
  const commands = installCommands({ host: '10.0.0.5', id:token,record:parsePreview('plan 1 2 12 300 400',{token}),config:{token},show:'practice' })
  for (const command of commands) assert.ok(command.length <= 1500, `${command.length} characters`)
  // joined as the desk joins it: a phrase may fall across two packets
  const received = commands.map(c => c.match(/=\[===\[(.*)\]===\]"$/s)?.[1] ?? '').join('')
  assert.match(received, /9124 300 400 12/)
  assert.ok(!commands.join('').includes('Delete Plugin'))
  assert.ok(commands.join('').includes('File already exists'))
  assert.equal(buildCommand(), 'Plugin DiscoPilotDinner "build 901 901 0"')
})

test('the build answer is read back', () => {
  assert.deepEqual(parseBuilt('7 930 948 950 972'), { layout: 7, macros: [930, 948], appearances: [950, 972] })
  assert.equal(parseBuilt('nope'), null)
})

test('removal only touches objects with the exact names the plugin created', () => {
  const source = pluginSource()
  assert.ok(source.includes('if names[o.Name] then'), 'matches whole names')
  assert.ok(!/o\.Name:sub\(/.test(source), 'never matches by name prefix')
})

test('layout presses are taken only from the console and this machine', () => {
  const link = { consoleHost: '192.168.1.50', localAddresses: ['192.168.1.20'] }
  assert.equal(pressFromAllowed('192.168.1.50', link), true)
  assert.equal(pressFromAllowed('::ffff:192.168.1.50', link), true)
  assert.equal(pressFromAllowed('127.0.0.1', link), true)
  assert.equal(pressFromAllowed('::1', link), true)
  assert.equal(pressFromAllowed('192.168.1.20', link), true)
  // Anyone else on the network, or a sender the app cannot see, is dropped.
  assert.equal(pressFromAllowed('192.168.1.77', link), false)
  assert.equal(pressFromAllowed('10.0.0.5', link), false)
  assert.equal(pressFromAllowed('', link), false)
  assert.equal(pressFromAllowed(undefined, link), false)
  assert.equal(pressFromAllowed('192.168.1.77', {}), false)
})
