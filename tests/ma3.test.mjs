import test from 'node:test'
import assert from 'node:assert/strict'
import { gotoCue, groupRef, sequenceLevel, speedMasterBpm, fillTemplate, quote } from '../src/ma3/commands.js'
import {
  buildShowPlan, lookCue, parseScriptText, scriptToText, hslToRgbPercent, nearestNamedColor, removalCommands,
} from '../src/ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../src/ma3/luaExport.js'
import { COLOUR_POOL, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, effectCue } from '../src/engine/looks.js'
import { PLUGIN_NAME, pluginXml } from '../src/ma3/liveLayout.js'

const rig = {
  fixtureGroups: [
    { maGroupName: 'Movers', attributes: { pt: true, colorWheel: true, dimmer: true } },
    { maGroupName: '4', attributes: { rgb: true, dimmer: true } },
    { maGroupName: '  ', attributes: { rgb: true } },
  ],
}

test('command builders use documented MA3 syntax', () => {
  assert.equal(gotoCue(901, 21, 1.5), 'Goto Sequence 901 Cue 21 Fade 1.5')
  assert.equal(gotoCue(901, 21), 'Goto Sequence 901 Cue 21')
  assert.equal(speedMasterBpm(1, 128), 'Master 3.1 At BPM 128')
  assert.equal(speedMasterBpm(2, 999), 'Master 3.2 At BPM 225')
  assert.equal(groupRef('Group 3'), 'Group 3')
  assert.equal(groupRef('7'), 'Group 7')
  assert.equal(groupRef('LED "Pars"'), 'Group "LED Pars"')
  assert.equal(quote('a"b'), '"ab"')
  assert.equal(fillTemplate('Master 3.4 At BPM {bpm} {x}', { bpm: 120 }), 'Master 3.4 At BPM 120 {x}')
})

test('look cues are genre*10 + variant', () => {
  assert.equal(lookCue('techno', 0), 11)
  assert.equal(lookCue('edm', 2), 23)
  assert.equal(lookCue('corporate', 4), 82)
  assert.equal(lookCue('nope', 0), null)
})

test('colour helpers', () => {
  assert.deepEqual(hslToRgbPercent({ h: 0, s: 100, l: 50 }), [100, 0, 0])
  assert.deepEqual(hslToRgbPercent({ h: 0, s: 0, l: 100 }), [100, 100, 100])
  assert.equal(nearestNamedColor({ h: 200, s: 80, l: 50 }).key, 'cyan')
  assert.equal(nearestNamedColor({ h: 40, s: 10, l: 90 }).key, 'white')
})

const cues = (session) => ({ ...session, show: { looks: 'cues', ...session.show } })

test('rgb plan: 24 look cues, RGB only on RGB groups, no blank groups', () => {
  const plan = buildShowPlan(cues(rig))
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const stores = cmds.filter((c) => c.startsWith('Store Sequence 901 Cue'))
  assert.equal(stores.length, 24)
  assert.ok(stores.every((c) => c.endsWith('/Overwrite')))
  assert.ok(cmds.includes('Group "Movers"'))
  assert.ok(cmds.includes('Group 4'))
  assert.ok(!cmds.some((c) => c.includes('Group ""') || c.includes('Group "  "')))
  assert.equal(plan.sequences.circle, 903)
  // sequences must not switch each other off, and the flash outranks the pulse
  for (let n = 901; n <= 907; n++) assert.ok(cmds.includes(`Set Sequence ${n} Property "OffWhenOverridden" "No"`), String(n))
  assert.ok(cmds.includes('Set Sequence 907 Property "Priority" "High"'))
  // one pulse per beat: measure set after both steps exist, before the speed master link
  assert.ok(cmds.indexOf('Attribute "Dimmer" At Measure 1') > cmds.indexOf('Step 2'))
  assert.equal(cmds.indexOf('Attribute "Dimmer" At SpeedMaster 1'), cmds.indexOf('Attribute "Dimmer" At Measure 1') + 1)
  assert.ok(plan.warnings.some((w) => w.includes('writes over sequences 901–907')))
  assert.ok(plan.warnings.some((w) => w.includes('Colour-wheel')))
  // every line is a single-line command with balanced quotes
  for (const c of cmds) {
    assert.ok(!c.includes('\n'))
    assert.equal((c.match(/"/g) || []).length % 2, 0, c)
  }
})

test('preset plan covers colour-wheel groups and survives a text round trip', () => {
  const plan = buildShowPlan({
    ...rig,
    show: { looks: 'cues', colorMode: 'presets', colorPresets: { red: '4.1', blue: '4.2', white: '4.9' }, seqStart: 500, positionPreset: '2.3' },
  })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.ok(cmds.includes('At Preset 2.3'))
  // one position: looks keep colour only
  assert.equal(cmds.filter((c) => c === 'At Preset 2.3').length, 1)

  const moving = buildShowPlan({ ...rig, show: { looks: 'cues', positionPreset: '2.3, 2.4 2.5' } })
    .script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const looks = moving.filter((c) => /^At Preset 2\./.test(c)).slice(1) // first is Base
  assert.equal(looks.length, 24)
  assert.deepEqual(looks.slice(0, 4), ['At Preset 2.3', 'At Preset 2.4', 'At Preset 2.5', 'At Preset 2.3'])
  assert.ok(cmds.some((c) => /^At Preset 4\.(1|2|9)$/.test(c)))
  assert.ok(!cmds.some((c) => c.includes('ColorRGB')))
  assert.equal(plan.sequences.looks, 500)
  assert.deepEqual(parseScriptText(scriptToText(plan.script)), cmds)
  assert.deepEqual(removalCommands(plan, null), []) // nothing the console names as ours
})

test('no movers / no phasers leaves those sequences out', () => {
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true } }],
    show: { looks: 'cues', buildPhasers: false },
  })
  assert.equal(plan.sequences.circle, null)
  assert.equal(plan.sequences.pulse, null)
  assert.ok(!plan.script.some((l) => l.text.includes('Step 2')))
  const layered = buildShowPlan({ fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true } }], show: { buildPhasers: false } })
  for (const key of ['movement', 'dimmer', 'strobe', 'position', 'beam']) assert.equal(layered.sequences[key], null, key)
  assert.deepEqual(layered.matricks, {})
  assert.ok(!layered.script.some((l) => /Step 2|MAtricks \d/.test(l.text)))
})

test('layered plan: one sequence per layer, effect cues per MAtricks variant, MAtricks pool objects', () => {
  const session = {
    fixtureGroups: [
      { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true } },
      { maGroupName: 'Pars', attributes: { rgb: true } },
    ],
    show: { positionPreset: '2.1, 2.4' },
  }
  const plan = buildShowPlan(session)
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.equal(plan.mode, 'layers')
  assert.deepEqual(plan.sequences, { colour: 901, base: 902, position: 903, movement: 904, dimmer: 905, beam: 906, strobe: 907, hit: 908 })
  assert.equal(plan.positions, 2)
  const stores = (seq) => cmds.filter((c) => c.startsWith(`Store Sequence ${seq} Cue`)).map((c) => Number(c.split(' ')[4]))
  assert.equal(stores(901).length, COLOUR_POOL.length)
  assert.deepEqual(stores(903), [1, 2])
  assert.equal(stores(904).length, MOVEMENT_POOL.length * MATRICKS_POOL.length)
  assert.equal(stores(905).length, DIMMER_POOL.length * MATRICKS_POOL.length)
  assert.equal(stores(904)[0], effectCue(MOVEMENT_POOL, MOVEMENT_POOL[0].id, MATRICKS_POOL[0].id))
  // each MAtricks variant is a pool object, stored and labelled once, called before each effect store
  MATRICKS_POOL.forEach((variant, i) => {
    assert.equal(plan.matricks[variant.id], 901 + i)
    assert.equal(cmds.filter((c) => c === `Store MAtricks ${901 + i} /Overwrite`).length, 1)
    assert.ok(cmds.includes(`Label MAtricks ${901 + i} "DP MAtricks ${variant.label}"`))
  })
  assert.ok(cmds.includes('Set Selection MAtricks "XWings" 2'))
  // the variant's phase spread is in its MAtricks object now
  assert.ok(cmds.includes('Set Selection MAtricks "PhaseFromX" 0') && cmds.includes('Set Selection MAtricks "PhaseToX" 360'))
  // an effect cue is recipe lines: the mover group, the form's own preset, the variant's MAtricks
  const wings = cmds.indexOf(`Store Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'pan', 'wings2')} /Overwrite`)
  const pan = plan.presets.find((p) => p.label === 'DP Pan sweep').ref
  assert.deepEqual(cmds.slice(cmds.lastIndexOf('ClearSelection', wings) + 1, wings).filter((c) => c !== 'Reset Selection MAtricks'), ['Group "Movers"', `At Preset ${pan}`])
  assert.equal(cmds[wings + 1], `Assign MAtricks ${plan.matricks.wings2} At Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'pan', 'wings2')} Part 0.1`)
  assert.ok(!cmds.some((c) => c.startsWith('Call ')))
  assert.ok(cmds.indexOf(`Store Preset ${pan} /Universal /Overwrite /NoConfirmation`) < wings, 'the preset is stored before the cue that uses it')
  // movement on the move master, dimmer and strobe on the beat master; strobe and hit outrank the effects
  assert.ok(cmds.includes('Attribute "Pan" At SpeedMaster 2'))
  assert.ok(cmds.includes('Attribute "Dimmer" At SpeedMaster 1'))
  assert.ok(cmds.includes('Set Sequence 907 Property "Priority" "High"'))
  // the engine raises the movement's temp fader after Goto and Off: it must replay that cue, not cue 1
  assert.ok(cmds.includes('Set Sequence 904 Property "RestartMode" "Current Cue"'))
  assert.ok(cmds.includes('Set Sequence 908 Property "Priority" "High"'))
  for (let n = 901; n <= 908; n++) assert.ok(cmds.includes(`Set Sequence ${n} Property "OffWhenOverridden" "No"`), String(n))
  // the beam layer only selects groups that have zoom
  const beam = cmds.slice(cmds.lastIndexOf('ClearSelection', cmds.indexOf('Store Sequence 906 Cue 1 /Overwrite')), cmds.indexOf('Store Sequence 906 Cue 1 /Overwrite'))
  assert.ok(beam.includes('Group "Movers"') && !beam.includes('Group "Pars"'))
  assert.equal(cmds.at(-1), 'Preview Off')
  assert.ok(!cmds.some((c) => /ClearAll/.test(c)))
  for (const c of cmds) assert.equal((c.match(/"/g) || []).length % 2, 0, c)
})

test('lua export is valid-looking MA3 Lua and XML', () => {
  for (const session of [rig, cues(rig)]) {
    const lua = generateLuaPlugin(parseScriptText(scriptToText(buildShowPlan(session).script)))
    assert.ok(lua.includes('Cmd(\'Group "Movers"\')'))
    assert.equal(lua.includes('DataPool().MAtricks'), session === rig, 'MAtricks checked when the build writes them')
  }
  const plan = buildShowPlan(rig)
  const lua = generateLuaPlugin(parseScriptText(scriptToText(plan.script)))
  assert.ok(lua.trim().endsWith('return main'))
  assert.ok(!lua.includes('gma.cmd'))
  const xml = generatePluginXml()
  assert.ok(xml.includes(`<ComponentLua FileName="${BUILD_PLUGIN_FILE}.lua"`))
  // The build export never shares file names with the live layout plugin.
  assert.equal(BUILD_PLUGIN_FILE, 'DiscoPilotBuild')
  assert.notEqual(BUILD_PLUGIN_FILE, PLUGIN_NAME)
  assert.ok(!pluginXml().includes(`${BUILD_PLUGIN_FILE}.lua`))
  assert.ok(xml.startsWith('<?xml'))
})

test('positions per group: each mover group cycles through its own presets; none means no position layer', () => {
  const groups = [
    { maGroupName: 'Spots', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Washes', attributes: { pt: true, rgb: true } },
    { maGroupName: 'Pars', attributes: { rgb: true } },
  ]
  const plan = buildShowPlan({ fixtureGroups: groups, show: { groupPositions: { Spots: '2.1, 2.2, 2.3', Washes: '2.11' } } })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.equal(plan.positions, 3)
  const cue = (n) => {
    const at = cmds.indexOf(`Store Sequence 903 Cue ${n} /Overwrite`)
    return cmds.slice(cmds.lastIndexOf('ClearSelection', at) + 1, at).filter((c) => c !== 'Reset Selection MAtricks')
  }
  // recipe lines: each group with its own position preset
  assert.deepEqual(cue(2), ['Group "Spots"', 'At Preset 2.2', 'Group "Washes"', 'At Preset 2.11'])
  assert.deepEqual(cue(3), ['Group "Spots"', 'At Preset 2.3', 'Group "Washes"', 'At Preset 2.11'], 'a shorter list repeats; pars never take a position')
  const none = buildShowPlan({ fixtureGroups: groups })
  assert.equal(none.sequences.position, null)
  assert.ok(none.sequences.movement != null, 'movement still works without positions')
})

test('no pool object name ends in a digit (grandMA3 counts a taken one up instead of adding #2)', () => {
  const movers = { fixtureGroups: [{ maGroupName: 'Movers', attributes: { pt: true, rgb: true, dimmer: true, zoom: true } }] }
  for (const looks of ['layers', 'cues']) {
    const cmds = parseScriptText(scriptToText(buildShowPlan({ ...movers, show: { looks } }).script))
    const names = cmds.map((c) => c.match(/^Label (?:Sequence \d+|MAtricks \d+|Master 3\.\d+|Preset \d+\.\d+) "([^"]*)"$/)?.[1]).filter(Boolean)
    assert.ok(names.length > 5)
    for (const name of names) assert.doesNotMatch(name, /\d$/, name)
  }
})

test('a sequence master moves with an optional fade', () => {
  assert.equal(sequenceLevel(905, 70), 'FaderMaster Sequence 905 At 70')
  assert.equal(sequenceLevel(905, 0, 2.25), 'FaderMaster Sequence 905 At 0 Fade 2.25')
  assert.equal(sequenceLevel(905, 140, -1), 'FaderMaster Sequence 905 At 100 Fade 0')
})

test('only generated movement presets displace positions in the build range', () => {
  const build = (options) => buildShowPlan({ ...rig, show: { positionPreset: '2.901', ...options } })
  for (const options of [{ looks: 'cues' }, { looks: 'layers', buildPhasers: false }]) {
    const plan = build(options)
    assert.ok(plan.script.some(({ text }) => text === 'At Preset 2.901'))
  }
  assert.equal(build({ looks: 'layers', buildPhasers: true }).positions, 0)
})
