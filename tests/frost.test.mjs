/**
 * Frost: sent only where the reader knows which value is "open" for the fixture type.
 * One type (seen on the console) has frost inserted at DMX 0 and "open" higher up, so
 * a plain `Frost1 At 0` is not open everywhere.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyType } from '../src/ma3/recommend.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const attrs = ['Pan', 'Tilt', 'Dimmer', 'Zoom', 'Frost1']
const openLow = classifyType({ name: 'Type A', mode: 'Std', attrs, fr: [['Open', 0], ['Frost', 128]] })
const openHigh = classifyType({ name: 'Type B', mode: 'Std', attrs, fr: [['Frost full', 0], ['Frost ramp', 10], ['Open', 200]] })
const unknown = classifyType({ name: 'Type C', mode: 'Std', attrs })

test('the reader\'s channel sets say where frost is open', () => {
  assert.deepEqual(openLow.attributes.frostOpen, { set: 1, low: true })
  assert.deepEqual(openHigh.attributes.frostOpen, { set: 3, low: false })
  assert.equal(unknown.attributes.frostOpen, null)
})

test('beam presets: frost open by its channel set, frosted only where open is at 0, none where unknown', () => {
  const groups = [
    { maGroupName: 'A', attributes: openLow.attributes },
    { maGroupName: 'B', attributes: openHigh.attributes },
    { maGroupName: 'C', attributes: unknown.attributes },
  ]
  const plan = buildShowPlan({ fixtureGroups: groups })
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const preset = (label) => {
    const ref = plan.presets.find((p) => p.label === `DP ${label}`).ref
    const at = cmds.indexOf(`Store Preset ${ref} /Global /Overwrite /NoConfirmation`)
    const chunk = cmds.slice(cmds.lastIndexOf('ClearActive', at), at)
    const by = {}
    let g = null
    for (const c of chunk) {
      const m = c.match(/^Group "(.*)"$/)
      if (m) g = m[1]
      else if (g && c.startsWith('Attribute "Frost1"')) by[g] = c
    }
    return by
  }
  assert.deepEqual(preset('Mid beam'), { A: 'Attribute "Frost1" At ChannelSet 1', B: 'Attribute "Frost1" At ChannelSet 3' })
  assert.deepEqual(preset('Frosted wash'), { A: 'Attribute "Frost1" At 100', B: 'Attribute "Frost1" At ChannelSet 3' })
  assert.ok(plan.warnings.some((w) => /C/.test(w) && /frost/i.test(w)), 'the plan says which group gets no frost')
  assert.ok(plan.warnings.some((w) => /B/.test(w) && /open/i.test(w)), 'and which keeps frost open')
})
