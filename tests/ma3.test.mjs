import test from 'node:test'
import assert from 'node:assert/strict'
import { gotoCue, groupRef, sequenceLevel, speedMasterBpm, fillTemplate, quote } from '../src/ma3/commands.js'
import {
  buildShowPlan, parseScriptText, scriptToText, hslToRgbPercent, nearestNamedColor, removalCommands,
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

test('colour helpers', () => {
  assert.deepEqual(hslToRgbPercent({ h: 0, s: 100, l: 50 }), [100, 0, 0])
  assert.deepEqual(hslToRgbPercent({ h: 0, s: 0, l: 100 }), [100, 100, 100])
  assert.equal(nearestNamedColor({ h: 200, s: 80, l: 50 }).key, 'cyan')
  assert.equal(nearestNamedColor({ h: 40, s: 10, l: 90 }).key, 'white')
})

test('RGB, position and mapped colour cues use recipes with no direct-value fallback', () => {
  for (const show of [{}, {colorMode:'presets',colorPresets:{blue:'4.2',red:'4.1'},positionPreset:'2.3, 2.4'}, {buildPhasers:false}]) {
    const plan=buildShowPlan({...rig,show})
    const cmds=parseScriptText(scriptToText(plan.script))
    assert.ok(cmds.includes('EditRecipe'))
    assert.ok(cmds.includes('Group "Movers"'))
    assert.ok(!cmds.includes('Group ""'))
    if (show.positionPreset) assert.ok(cmds.includes('At Preset 2.3') && cmds.includes('At Preset 4.2'))
    if (show.buildPhasers===false) assert.equal(plan.sequences.movement,null)
    let editing=false
    for(const c of cmds) {
      if(c==='EditRecipe')editing=!editing
      if(c.startsWith('Store Sequence')) assert.ok(editing)
      if(editing) assert.doesNotMatch(c,/^Attribute |^At \d/)
    }
    assert.equal(editing,false)
  }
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
    assert.equal(cmds.filter((c) => c === `Store MAtricks ${901 + i}`).length, 1)
    assert.ok(cmds.includes(`Label MAtricks ${901 + i} "DP MAtricks ${variant.label}"`))
  })
  assert.ok(cmds.includes('Set Selection MAtricks "XWings" 2'))
  // the variant's phase spread is in its MAtricks object now
  assert.ok(cmds.includes('Set Selection MAtricks "PhaseFromX" 0') && cmds.includes('Set Selection MAtricks "PhaseToX" 360'))
  // an effect cue is recipe lines: the mover group, the form's own preset, the variant's MAtricks
  const wings = cmds.indexOf(`Store Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'pan', 'wings2')}`)
  const pan = plan.presets.find((p) => p.label === 'DP Pan sweep').ref
  assert.deepEqual(cmds.slice(cmds.lastIndexOf('ClearSelection', wings) + 1, wings).filter((c) => c !== 'Reset Selection MAtricks'), ['Group "Movers"', `At Preset ${pan}`])
  assert.equal(cmds[wings + 1], `Assign MAtricks ${plan.matricks.wings2} At Sequence 904 Cue ${effectCue(MOVEMENT_POOL, 'pan', 'wings2')} Part 0.1`)
  assert.ok(!cmds.some((c) => c.startsWith('Call ')))
  assert.ok(cmds.indexOf(`Store Preset ${pan} /Universal /NoConfirmation`) < wings, 'the preset is stored before the cue that uses it')
  // movement on the move master, dimmer and strobe on the beat master; strobe and hit outrank the effects
  assert.ok(cmds.includes('Attribute "Pan" At SpeedMaster 2'))
  assert.ok(cmds.includes('Attribute "Dimmer" At SpeedMaster 1'))
  assert.ok(cmds.includes('Set Sequence 907 Property "Priority" "High"'))
  // the engine raises the movement's temp fader after Goto and Off: it must replay that cue, not cue 1
  assert.ok(cmds.includes('Set Sequence 904 Property "RestartMode" "Current Cue"'))
  assert.ok(cmds.includes('Set Sequence 908 Property "Priority" "High"'))
  for (let n = 901; n <= 908; n++) assert.ok(cmds.includes(`Set Sequence ${n} Property "OffWhenOverridden" "No"`), String(n))
  // the beam layer only selects groups that have zoom
  const beam = cmds.slice(cmds.lastIndexOf('ClearSelection', cmds.indexOf('Store Sequence 906 Cue 1')), cmds.indexOf('Store Sequence 906 Cue 1'))
  assert.ok(beam.includes('Group "Movers"') && !beam.includes('Group "Pars"'))
  assert.equal(cmds.at(-1), 'Preview Off')
  assert.ok(!cmds.some((c) => /ClearAll/.test(c)))
  for (const c of cmds) assert.equal((c.match(/"/g) || []).length % 2, 0, c)
})

test('lua export is valid-looking MA3 Lua and XML', () => {
  for (const session of [rig, {...rig,show:{library:'compact'}}]) {
    const lua = generateLuaPlugin(parseScriptText(scriptToText(buildShowPlan(session).script)))
    assert.ok(lua.includes('Cmd(\'Group "Movers"\')'))
    assert.equal(lua.includes('DataPool().MAtricks'), true, 'MAtricks checked when the build writes them')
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
    const at = cmds.indexOf(`Store Sequence 903 Cue ${n}`)
    return cmds.slice(cmds.lastIndexOf('ClearSelection', at) + 1, at).filter((c) => c !== 'Reset Selection MAtricks')
  }
  // recipe lines: each group with its own position preset
  assert.deepEqual(cue(2), ['Group "Spots"', 'At Preset 2.2', 'Group "Washes"', 'At Preset 2.11'])
  assert.deepEqual(cue(3), ['Group "Spots"', 'At Preset 2.3', 'Group "Washes"', 'At Preset 2.11'], 'a shorter list repeats; pars never take a position')
  const none = buildShowPlan({ fixtureGroups: groups })
  assert.equal(none.sequences.position, null)
  assert.equal(none.sequences.movement, null, 'movement requires an approved base aim')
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
  assert.equal(build({ buildPhasers: false }).positions, 1)
  assert.equal(build({ presetStarts: { 2: 960 } }).positions, 1)
  assert.equal(build({ looks: 'layers', buildPhasers: true }).positions, 0)
})
