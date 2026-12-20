/**
 * The layered build is recipes: cues hold recipe lines (a group, a preset, a MAtricks for
 * effects), never programmer values; every preset a line names is the operator's (in the
 * import) or the app's own, stored earlier in the same plan; the clobber check and removal
 * treat the app's presets exactly like its sequences.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildRecipePlan, buildShowPlan, parseScriptText, removalCommands, scriptToText } from '../src/ma3/showPlan.js'
import { recipeLines, recipeProblem } from '../src/ma3/recipePolicy.js'
import { checkTargets, scriptTargets } from '../src/ma3/clobber.js'

const shown = JSON.parse(fs.readFileSync(new URL('./fixtures/show-dump.json', import.meta.url)))
const groups = [
  { maGroupName: 'Movers', attributes: { pt: true, rgb: true, zoom: true, gobo: true } },
  { maGroupName: 'Pars', attributes: { rgb: true } },
]
const dump = {
  ...shown, preview: false, seqRange: [901, 1200], seq: shown.seqUsed.map((no) => ({ no, name: String(no) })), mat: [], matSize: 1000, speed: shown.speed.map((m) => ({ ...m, fader: 50 })),
  presets: [], presetPools: [1, 2, 4, 21], groups: [...shown.groups, { no: 9001, name: 'Movers' }, { no: 9002, name: 'Pars' }],
}
const show = { seqStart: 903, beatSpeedMaster: 4, moveSpeedMaster: 5, positionPreset: '2.1, 2.2' }
const sessions = [
  { fixtureGroups: groups, show },
  { fixtureGroups: groups, show: { ...show, colorMode: 'presets', colorPresets: { red: '4.1', blue: '4.2', white: '4.3' } } },
]
const commandsOf = (s) => parseScriptText(scriptToText(buildShowPlan(s).script))

test('a saved layout setting cannot change recipe generation, including a protected stage program', () => {
  const stageProgram = { groups: { Movers: { roles: ['left'] }, Pars: { roles: ['artist key'] } } }
  for (const session of [...sessions, { fixtureGroups: groups, show: { ...show, stageProgram } }]) {
    const saved = { ...session, show: { ...session.show, looks: 'cues' } }
    for (const build of [buildShowPlan, buildRecipePlan]) {
      const plan = build(saved)
      assert.equal(plan.mode, 'layers')
      assert.deepEqual(plan, build(session))
      assert.equal(recipeProblem(plan), '')
      assert.ok(!('looks' in plan.sequences))
      if (build === buildRecipePlan || session.show.stageProgram) assert.equal(plan.restricted, true)
      if (session.show.stageProgram) assert.deepEqual(plan.groups, ['Movers'])
      const lines = recipeLines(plan.script)
      assert.deepEqual(lines[plan.sequences.position][2], [{ group: 'Movers', preset: '2.2', matricks: null }])
    }
    assert.equal(saved.show.looks, 'cues')
  }
})

test('no layered cue holds a programmer value: values are set only to store the app\'s own presets', () => {
  for (const session of sessions) {
    const cmds = commandsOf(session)
    let values = false
    for (const c of cmds) {
      if (/^(Attribute|At (?!Preset \d)|Step )/.test(c)) values = true
      if (c.startsWith('Store Preset')) values = false
      if (c.startsWith('Store Sequence')) assert.equal(values, false, `values before ${c}`)
    }
    // Documented exception: relative pan/tilt offsets, inside the movement presets only.
    const relative = cmds.filter((c) => / At Relative /.test(c))
    assert.ok(relative.length > 0 && relative.every((c) => /^Attribute "(Pan|Tilt)" At Relative /.test(c)))
  }
})

test('every recipe line names a group and a preset that exist; effects name a MAtricks stored before', () => {
  for (const session of sessions) {
    const cmds = commandsOf(session)
    const stored = new Set()
    const known = new Set([...dump.color.map((p) => `4.${p.no}`), ...dump.pos.map((p) => `2.${p.no}`)])
    let recipe = false
    let line = null
    for (const c of cmds) {
      if (c === 'EditRecipe') { recipe = !recipe; continue }
      const s = c.match(/^Store (Preset \d+\.\d+|MAtricks \d+)/)
      if (s) stored.add(s[1])
      if (!recipe) continue
      const g = c.match(/^Group "(.*)"$/)
      if (g) { assert.ok(dump.groups.some((x) => x.name === g[1]), g[1]); line = { group: g[1] } }
      const p = c.match(/^At Preset (\d+\.\d+)$/)
      if (p) {
        assert.ok(line?.group, `${c} has a group`)
        assert.ok(stored.has(`Preset ${p[1]}`) || known.has(p[1]), `${c} is the operator's or stored before`)
        line.preset = p[1]
      }
      const m = c.match(/^Assign MAtricks (\d+) At Sequence \d+ Cue \d+ Part 0\.\d+$/)
      if (m) assert.ok(line?.preset && stored.has(`MAtricks ${m[1]}`), c)
    }
    assert.equal(recipe, false, 'edit recipe mode is left again')
  }
  // effect cues: one line per group, each with its variant's MAtricks
  const plan = buildShowPlan(sessions[0])
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  const at = cmds.indexOf(`Store Sequence ${plan.sequences.dimmer} Cue 102`)
  const lines = cmds.slice(cmds.lastIndexOf('ClearSelection', at) + 1, at)
  assert.deepEqual(lines.filter((c) => c.startsWith('Group')), ['Group "Movers"', 'Group "Pars"'])
  // the variant's MAtricks on each line, by line number, right after the store (keyword_matricks: Assign … At Cue 1 Part 0.1)
  assert.deepEqual(cmds.slice(at + 1, at + 3), [1, 2].map((k) => `Assign MAtricks ${plan.matricks.unison} At Sequence ${plan.sequences.dimmer} Cue 102 Part 0.${k}`))
})

test('presets mode refers to the operator\'s colour presets and stores no colour of its own', () => {
  const plan = buildShowPlan(sessions[1])
  const cmds = plan.script.filter((l) => l.type === 'cmd').map((l) => l.text)
  assert.ok(!plan.presets.some((p) => p.ref.startsWith('4.')))
  assert.ok(cmds.includes('At Preset 4.1') && cmds.includes('At Preset 4.3'))
})

test('the clobber check refuses a preset slot that holds a foreign preset, or presets it could not read', () => {
  const commands = commandsOf(sessions[0])
  const targets = scriptTargets(commands)
  assert.equal(checkTargets(dump, targets).status, 'passed')
  const ref = targets.presets[0].no
  const [pool, no] = ref.split('.').map(Number)
  const theirs = checkTargets({ ...dump, presets: [{ pool, no, name: 'Operator preset' }] }, targets)
  assert.equal(theirs.status, 'failed')
  assert.match(theirs.problems.join(' '), new RegExp(`Preset ${ref.replace('.', '\\.')} already holds`))
  assert.equal(checkTargets({ ...dump, presets: [{ pool, no, name: targets.presets[0].label }] }, targets).status, 'failed', 'a matching label is occupied')
  assert.equal(checkTargets({ ...dump, presets: undefined }, targets).status, 'not-checked')
  assert.equal(checkTargets({ ...dump, presetPools: [1, 2, 4] }, targets).status, 'not-checked', 'an unread pool is unknown')
  // a recipe line naming an operator preset or group the console does not have
  assert.equal(checkTargets({ ...dump, pos: [] }, targets).status, 'failed')
  assert.equal(checkTargets({ ...dump, groups: shown.groups }, targets).status, 'failed')
})

test('removal deletes only the app\'s own presets', () => {
  const plan = buildShowPlan(sessions[0])
  const [a, b] = plan.presets
  const [pa, na] = a.ref.split('.').map(Number)
  const [pb, nb] = b.ref.split('.').map(Number)
  const removal = removalCommands(plan, { ...dump, presets: [{ pool: pa, no: na, name: `${a.label}#2` }, { pool: pb, no: nb, name: 'Operator preset' }] })
  assert.ok(removal.includes(`Delete Preset ${a.ref} /NoConfirmation`))
  assert.ok(!removal.some((c) => c.includes(b.ref)))
})

test('library size: compact builds 4 of the 9 MAtricks variants at their own cue numbers, nothing else less', async () => {
  const { MATRICKS_POOL, COMPACT_MATRICKS, MOVEMENT_POOL, DIMMER_POOL, effectCue } = await import('../src/engine/looks.js')
  const full = buildShowPlan(sessions[0])
  const compact = buildShowPlan({ ...sessions[0], show: { ...show, library: 'compact' } })
  assert.equal(COMPACT_MATRICKS.length, 4)
  assert.deepEqual(Object.keys(compact.matricks), COMPACT_MATRICKS)
  for (const id of COMPACT_MATRICKS) assert.equal(compact.matricks[id], full.matricks[id], 'same MAtricks number')
  const stores = (plan, seq) => plan.script.filter((l) => l.type === 'cmd' && l.text.startsWith(`Store Sequence ${seq} Cue`)).map((l) => Number(l.text.split(' ')[4]))
  const want = MOVEMENT_POOL.flatMap((e) => COMPACT_MATRICKS.map((v) => effectCue(MOVEMENT_POOL, e.id, v)))
  assert.deepEqual(stores(compact, compact.sequences.movement), want)
  assert.equal(stores(compact, compact.sequences.dimmer).length, DIMMER_POOL.length * 4)
  assert.deepEqual(stores(compact, compact.sequences.colour), stores(full, full.sequences.colour), 'colour unchanged')
  assert.deepEqual(compact.presets, full.presets, 'every preset still built')
  assert.ok(MATRICKS_POOL.length === 9)
})

test('library size: the engine picks only variants the show was built with', async () => {
  const { createLightingEngine } = await import('../src/engine/lightingEngine.js')
  const { COMPACT_MATRICKS } = await import('../src/engine/looks.js')
  const plan = buildShowPlan({ ...sessions[0], show: { ...show, library: 'compact' } })
  let seed = 7
  const sent = []
  let t = 1_000_000
  const engine = createLightingEngine({ send: (c) => sent.push(c), now: () => t, setTimer: () => 0, clearTimer: () => {}, random: () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) })
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.start()
  const seen = new Set([engine.getState().matricks])
  for (let i = 0; i < 40; i++) { engine.nextLook(); engine.triggerDrop(); t += 20000; seen.add(engine.getState().matricks) }
  for (const id of seen) assert.ok(COMPACT_MATRICKS.includes(id), id)
  const cues = sent.map((c) => c.match(/^Goto Sequence (\d+) Cue (\d+)/)).filter((m) => m && [plan.sequences.movement, plan.sequences.dimmer].includes(Number(m[1]))).map((m) => Number(m[2]) % 100)
  const allowed = COMPACT_MATRICKS.map((id) => plan.matricks[id] - plan.seqStart + 1)
  for (const v of cues) assert.ok(allowed.includes(v), `variant ${v}`)
})

test('every recipe sequence starts clean and every cue starts without MAtricks', () => {
  const cmds = commandsOf(sessions[0])
  cmds.forEach((c, i) => {
    if (/^Store Sequence/.test(c)) {
      const start = cmds.lastIndexOf('ClearSelection', i)
      assert.equal(cmds[start + 1], 'Reset Selection MAtricks', c)
    }
  })
  // before each opening EditRecipe: the groups knocked out and ClearActive (outside the mode)
  let open = false
  cmds.forEach((c, i) => {
    if (c !== 'EditRecipe') return
    if (!open) assert.equal(cmds[i - 1], 'ClearActive', `clean start before EditRecipe at ${i}`)
    open = !open
  })
})

test('an earlier build\'s presets (another palette, another slot) stay protected during a new build', () => {
  const plan = buildShowPlan(sessions[0])
  const targets = scriptTargets(commandsOf(sessions[0]))
  const colour = targets.presets.find((p) => p.no.startsWith('4.'))
  const [pool, no] = colour.no.split('.').map(Number)
  const older = { ...dump, presets: [{ pool, no, name: 'DP RGB 1/2/3 mix', users: [] }, { pool: 1, no: 999, name: 'DP Strobe' }] }
  assert.equal(checkTargets(older, targets).status, 'failed')
  const removal = removalCommands(plan, older)
  assert.ok(removal.includes(`Delete Preset ${colour.no} /NoConfirmation`))
  assert.ok(!removal.includes('Delete Preset 1.999 /NoConfirmation'), 'a labelled preset outside this plan stays put')
  assert.equal(checkTargets({ ...dump, presets: [{ pool, no, name: 'DP Something else' }] }, targets).status, 'failed', 'any other name is foreign')
})

test('a compact build over a full one rejects surplus cues on readback', async () => {
  const { splitParts, verifyPart } = await import('../src/ma3/buildParts.js')
  const compact = commandsOf({ ...sessions[0], show: { ...show, library: 'compact' } })
  const { parts } = splitParts(compact, { max: 100000 })
  const part = parts[0]
  const seqs = [...new Set(compact.map((c) => c.match(/^Label Sequence (\d+) "([^"]*)"$/)).filter(Boolean).map((m) => `${m[1]}|${m[2]}`))]
    .map((x) => ({ no: Number(x.split('|')[0]), name: x.split('|')[1], cues: 500, lines: 5000, mats: 5000 }))
  const mat = compact.map((c) => c.match(/^Label MAtricks (\d+) "([^"]*)"$/)).filter(Boolean).map((m) => ({ no: Number(m[1]), name: m[2] }))
  const presets = compact.map((c) => c.match(/^Label Preset (\d+)\.(\d+) "([^"]*)"$/)).filter(Boolean).map((m) => ({ pool: Number(m[1]), no: Number(m[2]), name: m[3], d: 1 }))
  const after = { ...dump, seq: [...(dump.seq || []), ...seqs], mat, presets }
  assert.match(verifyPart(part, { ...dump, seq: [...(dump.seq || []), ...seqs], mat, presets }, after).join(" "),/500 of .+ cues/)
})
