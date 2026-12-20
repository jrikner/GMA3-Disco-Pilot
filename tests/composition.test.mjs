import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeStage, resolveComposition, resolvePalette, rehearsalScene, sampleBeam } from '../src/engine/composition.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const rig = count => ({ fixtureGroups: Array.from({ length: count }, (_, i) =>
  ({ maGroupName: 'G' + i, attributes: { rgb: true, pt: i > 0 } })) })
const roles = (...lists) => Object.fromEntries(lists.map((roles, i) => ['G' + i, { roles }]))
const parts = decision => decision.groups.map(g => g.part)

test('unknown position stays unknown, tags are bounded and map data belongs to each setup', () => {
  const input = { groups: { G0: { roles: ['floor', 'floor', 'none'], position: { x: 5 } }, G1: { position: { x: -1, y: 120 } } } }
  const stage = normalizeStage(input)
  assert.deepEqual(stage.groups.G0.roles, ['floor'])
  assert.equal(stage.groups.G0.position, null)
  assert.deepEqual(stage.groups.G1.position, { x: 0, y: 100 })
  assert.deepEqual(normalizeStage(stage), stage)
  assert.equal(input.groups.G1.position.x, -1)
})
test('key overrides silhouette, restricted groups stay held, blackout wins', () => {
  const stage = { picture: 'Silhouette', hero: 'G1', groups: roles(['artist key'], ['backlight'], ['audience'], ['special effects']) }
  const first = resolveComposition(rig(4), stage)
  assert.equal(first.picture, 'Portrait')
  assert.deepEqual(parts(first), ['Key', 'Hero', 'Held', 'Held'])
  assert.deepEqual(parts(resolveComposition(rig(4), stage, { blackout: true })), Array(4).fill('Off'))
  assert.equal(resolveComposition(rig(1), { groups: roles(['audience', 'artist key']) }).picture, 'Hold')
})
test('limited rig gets a named fallback, mixed rig supports tunnel, large rig preserves space', () => {
  const stage = { picture: 'Tunnel' }
  assert.match(resolveComposition(rig(1), stage).notes[0], /two movers/)
  assert.deepEqual(parts(resolveComposition(rig(3), stage)), ['Space', 'Hero', 'Support'])
  assert.equal(parts(resolveComposition(rig(123), {})).filter(p => p === 'Space').length, 120)
})
test('map and role transitions never grant audience use and leave current recipe programming unchanged', () => {
  const stage = { picture: 'Horizontal reveal', groups: roles(['left'], ['right'], ['audience', 'right']) }
  const session = rig(3)
  assert.deepEqual(parts(resolveComposition(session, stage)), ['Hero', 'Space', 'Held'])
  assert.deepEqual(parts(resolveComposition(session, stage, { second: true })), ['Space', 'Hero', 'Held'])
  assert.deepEqual(buildShowPlan(session).script, buildShowPlan({ ...session, performance: { stage } }).script)
})

function study(session, stage = {}, options) {
  return resolvePalette(session, stage, resolveComposition(session, stage, options), options)
}
test('weighted contribution and small rigs adapt the 60/30/10 proposal', () => {
  const stage = { picture: 'Silhouette', groups: roles(...Array(10).fill(['backlight'])) }
  const plan = study(rig(10), stage)
  const count = key => plan.groups.filter(g => g.colour.key === key).length
  assert.deepEqual(['blue', 'orange', 'cyan'].map(count), [6, 3, 1])
  stage.groups.G2.weight = 6
  assert.equal(study(rig(3), stage).groups[2].colour.key, 'blue')
  assert.deepEqual(study(rig(2), stage).groups.map(g => g.colour.key), ['blue', 'orange'])
  assert.equal(study(rig(1), stage).groups[0].colour.key, 'blue')
})
test('mixed wheels use explicit mapped colours, exclusions and saturation apply before substitution', () => {
  const session = rig(3)
  session.fixtureGroups[0].attributes = { colorWheel: true }
  assert.match(study(session).groups[0].reason, /no legal/)
  session.show = { colorPresets: { cyan: '4.1', white: '4.2', red: '4.3' } }
  assert.match(study(session).groups[0].reason, /blue → cyan/)
  assert.equal(study(session, { excluded: ['cyan'] }).groups[0].colour, undefined)
  const capped = study(session, { saturation: 45 })
  assert.equal(capped.groups[0].colour, undefined)
  assert.equal(capped.groups[1].colour.s, 45)
  assert.equal(study(session, { excluded: ['cyan'] }).accent, undefined)
  assert.equal(study(session, { excluded: ['cyan', 'orange', 'blue'] }).groups.some(g => g.colour), false)
})
test('palette continuity protects keys, separate audience and common colour through a transition', () => {
  const stage = { palette: 'Warm to cool', audience: 'Ember', groups: roles(['artist key'], [], ['audience']) }
  const previous = study(rig(3), stage)
  const next = study(rig(3), stage, { second: true, previous })
  assert.equal(previous.dominant, 'orange')
  assert.equal(next.dominant, 'blue')
  assert.equal(next.audienceDominant, 'orange')
  assert.equal(next.accent, 'magenta')
  assert.deepEqual(next.groups.map(g => g.colour?.key), [undefined, 'blue', undefined])
})

test('rehearsal samples layer decisions on mapped groups without mutating recorded inputs', () => {
  const stage = { groups: { G1: { roles: ['high'], position: { x: 20, y: 80 } } } }
  const session = rig(3)
  session.show={positionPreset:'2.1'}
  session.fixtureGroups[1].attributes.zoom = true
  const layers = Object.freeze({ colour: 'cold-split', movement: Object.freeze({ form: 'pan', size: 50 }),
    dimmer: { effect: 'pulse', intensity: 80 }, beam: 'tight' })
  const scene = rehearsalScene(session, stage, layers)
  assert.equal(scene.unknown, 2)
  assert.equal(scene.points[0].colour.h, 185)
  assert.equal(scene.points[0].z, 85)
  const start = sampleBeam(scene, scene.points[0], 0)
  const end = sampleBeam(scene, scene.points[0], 0.5)
  assert.equal(end.x - start.x, 30)
  assert.ok(start.level > end.level)
  assert.deepEqual(start, sampleBeam(scene, scene.points[0], 1))
  assert.equal(rehearsalScene(session, stage, null).points[0].active, false)
  assert.equal(rehearsalScene(session, stage, layers, { blackout: true }).points[0].active, false)
})
