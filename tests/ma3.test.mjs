import test from 'node:test'
import assert from 'node:assert/strict'
import { gotoCue, groupRef, speedMasterBpm, fillTemplate, quote } from '../src/ma3/commands.js'
import {
  buildShowPlan, lookCue, parseScriptText, scriptToText, hslToRgbPercent, nearestNamedColor, removalCommands,
} from '../src/ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../src/ma3/luaExport.js'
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

test('rgb plan: 24 look cues, RGB only on RGB groups, no blank groups', () => {
  const plan = buildShowPlan(rig)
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
  assert.ok(plan.warnings.some((w) => w.includes('overwrites sequences 901–907')))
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
    show: { colorMode: 'presets', colorPresets: { red: '4.1', blue: '4.2', white: '4.9' }, seqStart: 500, positionPreset: '2.3' },
  })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.ok(cmds.includes('At Preset 2.3'))
  // one position: looks keep colour only
  assert.equal(cmds.filter((c) => c === 'At Preset 2.3').length, 1)

  const moving = buildShowPlan({ ...rig, show: { positionPreset: '2.3, 2.4 2.5' } })
    .script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const looks = moving.filter((c) => /^At Preset 2\./.test(c)).slice(1) // first is Base
  assert.equal(looks.length, 24)
  assert.deepEqual(looks.slice(0, 4), ['At Preset 2.3', 'At Preset 2.4', 'At Preset 2.5', 'At Preset 2.3'])
  assert.ok(cmds.some((c) => /^At Preset 4\.(1|2|9)$/.test(c)))
  assert.ok(!cmds.some((c) => c.includes('ColorRGB')))
  assert.equal(plan.sequences.looks, 500)
  assert.deepEqual(parseScriptText(scriptToText(plan.script)), cmds)
  assert.deepEqual(removalCommands(plan), ['Off Sequence 500 Thru 506', 'Delete Sequence 500 Thru 506 /NoConfirmation'])
})

test('no movers / no phasers leaves those sequences out', () => {
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true } }],
    show: { buildPhasers: false },
  })
  assert.equal(plan.sequences.circle, null)
  assert.equal(plan.sequences.pulse, null)
  assert.ok(!plan.script.some((l) => l.text.includes('Step 2')))
})

test('lua export is valid-looking MA3 Lua and XML', () => {
  const plan = buildShowPlan(rig)
  const lua = generateLuaPlugin(parseScriptText(scriptToText(plan.script)))
  assert.ok(lua.includes('Cmd(\'Group "Movers"\')'))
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
