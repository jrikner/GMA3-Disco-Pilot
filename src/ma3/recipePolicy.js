import { groupRef } from './commands.js'
import { scriptProblems } from './clobber.js'
import { BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MOVEMENT_POOL, STROBE, effectCue, poolCue } from '../engine/looks.js'

function requireLine(ok, message) {
  if (!ok) throw new Error(message)
}

// An edited text buffer, a parsed command list and Build's records must all
// describe the same commands. Never let a multiline comment hide a command.
function commandsOf(script) {
  if (typeof script === 'string') return script.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'))
  requireLine(Array.isArray(script), 'Generate a recipe script in Setup.')
  const commands = []
  for (const row of script) {
    const text = typeof row === 'string' ? row : row?.text
    requireLine(typeof text === 'string' && !/[\r\n]/.test(text), 'Use one recipe command per line.')
    if (row.type === 'comment') continue
    requireLine(typeof row === 'string' || row.type === 'cmd', 'Unknown recipe script entry.')
    commands.push(text.trim())
  }
  return commands
}

const groupPattern = /^Group (?:"([^"*?;]+)"|([1-9]\d*))$/
const presetPattern = /^At Preset ((?:1|2|4|21)\.[1-9]\d*)$/

// Consume each cue from a fresh selection, with no inherited group, values
// or MAtricks. Only the preset definitions may use programmer values.
function readRecipes(commands, plan) {
  const recipes = {}
  const groups = plan && new Set(plan.groups.map(groupRef))
  const fresh = groups && ['ClearSelection', 'Reset Selection MAtricks', ...Array.from(groups, g => 'Off ' + g), 'ClearActive']
  const presets = new Set()
  const matricks = new Set()
  let selected = false
  let values = false
  let started = false
  let i = 0
  const expect = text => requireLine(commands[i++] === text, `Expected ${text} at recipe command ${i}.`)
  while (i < commands.length) {
    const c = commands[i++]
    if (c === 'EditRecipe') {
      started = true
      requireLine(!values && commands[i - 2] === 'ClearActive', 'Clear programmer values before starting recipes.')
      requireLine(!fresh || fresh.every((line, j) => commands[i - 1 - fresh.length + j] === line),
        'Reset the fixture groups before each recipe sequence.')
      let sequence
      do {
        expect('ClearSelection')
        expect('Reset Selection MAtricks')
        const lines = []
        while (commands[i]?.startsWith('Group ')) {
          const ref = commands[i++]
          const group = ref.match(groupPattern)
          requireLine(group && (!groups || groups.has(ref)), `Unknown recipe group at command ${i}.`)
          const preset = commands[i++]?.match(presetPattern)?.[1]
          requireLine(preset && Number.isSafeInteger(Number(preset.split('.')[1])), `${ref} needs a numbered At Preset reference.`)
          requireLine(presets.has(preset) || /^[24]\./.test(preset), `Preset ${preset} was never stored.`)
          lines.push({ group: group[1] ?? Number(group[2]), preset, matricks: null })
        }
        requireLine(lines.length, `Expected a group and preset at recipe command ${i + 1}.`)
        const store = commands[i++]?.match(/^Store Sequence ([1-9]\d*) Cue ([1-9]\d*)$/)
        requireLine(store, `Expected a recipe cue store at command ${i}. Each line needs a group and a preset.`)
        const [, seq, cue] = store
        sequence ??= seq
        const target = `Sequence ${seq} Cue ${cue}`
        requireLine(seq === sequence && !recipes[seq]?.[cue], `Unexpected or repeated recipe for ${target}.`)
        recipes[seq] ??= {}
        recipes[seq][cue] = lines
        if (commands[i]?.startsWith(`Label Sequence ${seq} "`)) {
          i++
          expect(`Set Sequence ${seq} Property "Tracking" "No"`)
          expect(`Set Sequence ${seq} Property "OffWhenOverridden" "No"`)
        }
        while (commands[i]?.startsWith('Assign MAtricks ')) {
          const assignment = commands[i++]?.match(/^Assign MAtricks (\d+) At Sequence (\d+) Cue (\d+) Part 0\.([1-9]\d*)$/)
          const line = assignment && lines[Number(assignment[4]) - 1]
          requireLine(line && line.matricks === null && assignment[2] === seq && assignment[3] === cue &&
            matricks.has(assignment[1]), `Invalid MAtricks assignment for ${target}.`)
          line.matricks = Number(assignment[1])
        }
        if (commands[i]?.startsWith(`Label ${target} "`)) i++
      } while (commands[i] === 'ClearSelection')
      expect('EditRecipe')
      continue
    }
    if (c === 'ClearSelection' || c === 'ClearActive') {
      requireLine(c !== 'ClearActive' || !values, 'Store preset values before clearing the programmer.')
      selected = false
      continue
    }
    if (c.startsWith('Off Group ')) {
      requireLine(!groups || groups.has(c.slice(4)), 'Unexpected group in recipe cleanup.')
      continue
    }
    if (c === 'Reset Selection MAtricks' || c === 'Preview On' || c === 'Preview Off' ||
        /^Set Sequence \d+ Property (?:"Priority" "High"|"RestartMode" "Current Cue")$/.test(c)) continue
    requireLine(!started, `Unexpected command outside recipe mode at command ${i}.`)
    if (groupPattern.test(c) && (!groups || groups.has(c))) selected = true
    else if (selected && /^(Attribute |Step )/.test(c)) values ||= c.startsWith('Attribute ')
    else if (c.startsWith('Store Preset ')) {
      const ref = c.split(' ')[2]
      requireLine(values && !presets.has(ref), `Empty or repeated recipe preset ${ref}.`)
      presets.add(ref)
      values = false
      selected = false
    } else if (c.startsWith('Store MAtricks ')) matricks.add(c.split(' ')[2])
    else requireLine(/^(Label (Master|Preset|MAtricks) |Set Selection MAtricks )/.test(c), `Invalid preset definition at command ${i}.`)
  }
  if (plan) {
    requireLine(presets.size === plan.presets.length && plan.presets.every(p => presets.has(p.ref)), 'Missing or unexpected recipe presets.')
    const variants = Object.values(plan.matricks)
    requireLine(matricks.size === variants.length && variants.every(no => matricks.has(String(no))), 'Missing or unexpected recipe MAtricks.')
  }
  return recipes
}

/** Expected read-back for a validated script or build part, keyed by sequence then cue. */
export function recipeLines(script) {
  return readRecipes(commandsOf(script))
}

// Require the whole playable library, including the correct variant on every
// effect line. A balanced EditRecipe pair alone does not ensure a complete cue.
function checkLayers(plan, recipes) {
  const variants = Object.keys(plan.matricks)
  const labels = new Map(plan.presets.map(({ ref, label }) => [ref, label]))
  const groups = plan.groups.map(groupRef)
  const dimmers = plan.routes.dimmer.map(groupRef)
  const flash = plan.routes.flash.map(groupRef)
  const moving = plan.routes.movement.map(groupRef)
  const groupOrder = (lines, expected = groups) =>
    lines.length === expected.length && lines.every((line, i) => groupRef(line.group) === expected[i])
  const position = line => line.preset.startsWith('2.') && !labels.has(line.preset)
  const colour = line => line.preset.startsWith('4.')
  const intensity = line => line.preset.startsWith('1.') && labels.get(line.preset) === 'DP Full'
  const uses = (line, pool, entry) => line.preset.startsWith(pool + '.') && labels.get(line.preset) === 'DP ' + entry.label
  const valid = {
    base: lines => groupOrder(lines.filter(intensity), dimmers) && lines.every(line => intensity(line) || position(line)),
    hit: lines => groupOrder(lines.filter(intensity), flash) && lines.every(line => intensity(line) || colour(line)),
    colour: (lines, n) => lines.every(colour) && lines.map(line => line.preset).join('|') === plan.colourSignatures[COLOUR_POOL[n - 1].id],
    position: lines => lines.every(position),
    beam: (lines, n) => lines.every(line => uses(line, 21, BEAM_POOL[n - 1])),
    dimmer: (lines, n) => groupOrder(lines,dimmers) && lines.every(line => uses(line, 1, DIMMER_POOL[Math.floor(n / 100) - 1])),
    movement: (lines, n) => groupOrder(lines,moving) && lines.every(line => uses(line, 2, MOVEMENT_POOL[Math.floor(n / 100) - 1])),
    strobe: lines => groupOrder(lines,flash) && lines.every(line => uses(line, 1, STROBE)),
  }
  const expected = {
    base: [1], hit: [1], strobe: [1],
    colour: COLOUR_POOL.map((_, i) => i + 1),
    position: Array.from({ length: plan.positions }, (_, i) => i + 1),
    beam: plan.beams.map(id => poolCue(BEAM_POOL, id)),
  }
  const effects = { dimmer: DIMMER_POOL, movement: MOVEMENT_POOL }
  for (const [layer, pool] of Object.entries(effects)) {
    expected[layer] = pool.flatMap(entry => variants.map(id => effectCue(pool, entry.id, id)))
  }
  const active = Object.entries(plan.sequences).filter(([, no]) => no != null)
  requireLine((!dimmers.length || plan.sequences.base) && (!flash.length || plan.sequences.hit) && Object.keys(recipes).length === active.length, 'Missing or unexpected recipe sequences.')
  for (const [layer, no] of active) {
    const cues = recipes[no]
    requireLine(cues && expected[layer]?.length === Object.keys(cues).length, `Incomplete ${layer} recipe sequence.`)
    const firstGroups = cues[expected[layer][0]]?.map(line => groupRef(line.group))
    for (const [index, cue] of expected[layer].entries()) {
      const variant = effects[layer] ? plan.matricks[variants[index % variants.length]] : null
      requireLine(cues[cue] && valid[layer](cues[cue], cue), `Check the group and preset references for ${layer} cue ${cue}.`)
      if (['position', 'colour', 'movement'].includes(layer)) {
        requireLine(groupOrder(cues[cue], firstGroups), `Inconsistent fixture groups for ${layer} cue ${cue}.`)
      }
      requireLine(cues[cue].every(line => line.matricks === variant), `Check ${layer} cue ${cue} and its MAtricks assignments.`)
    }
  }
  const basePositions = recipes[plan.sequences.base]?.[1].filter(position) ?? []
  const firstPositions = recipes[plan.sequences.position]?.[1] ?? []
  requireLine(JSON.stringify(basePositions) === JSON.stringify(firstPositions), 'The base recipe must use the first position for each mapped group.')
}

/** Empty when the generated layered recipe program is safe to pass to the
 * console checks. Imported position and colour existence still needs read-back. */
export function recipeProblem(plan, script = plan?.script) {
  if (plan?.mode !== 'layers') return 'Build layered recipes before arming.'
  try {
    const commands = commandsOf(script)
    if (!commands.length) return 'No recipes generated. Check the fixture groups and preset mappings.'
    if (!Array.isArray(plan.groups) || !plan.groups.length ||
        plan.groups.some(name => /["*?;\x00-\x1f\x7f]/.test(name) || !groupPattern.test(groupRef(name))) ||
        new Set(plan.groups.map(name => groupRef(name).toLowerCase())).size !== plan.groups.length) {
      return 'Use distinct group names or positive group numbers in recipes.'
    }
    if (!Number.isSafeInteger(plan.positions) || plan.positions < 0 || plan.positions > commands.length) return 'Invalid position cue count.'
    if (script !== plan.script) {
      const generated = commandsOf(plan.script)
      if (commands.length !== generated.length || commands.some((c, i) => c !== generated[i])) {
        return 'The recipe commands changed. Regenerate the build from Setup.'
      }
    }
    if (commands.some(c => /[;\x00-\x1f\x7f]/.test(c))) return 'Use one recipe command per line.'
    const [problem] = scriptProblems(commands)
    if (problem) return problem
    checkLayers(plan, readRecipes(commands, plan))
    return ''
  } catch (error) {
    return error.message || 'Invalid recipe program.'
  }
}
