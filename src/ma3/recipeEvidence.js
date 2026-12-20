// The policy parser validates the complete script. Here we retain the expected
// result of each store, even for one part whose preset definitions came earlier.
export function expectedRecipes(commands) {
  const sequences = new Map()
  let editing = false, lines = [], group
  for (const command of commands) {
    if (command === 'EditRecipe') editing = !editing
    if (!editing) continue
    let m
    if ((m = command.match(/^Group (?:"(.*)"|(\d+))$/))) group = m[1] ?? Number(m[2])
    if ((m = command.match(/^At Preset (\d+\.\d+)$/))) {
      lines.push({ group, preset: m[1], matricks: 0 })
      group = undefined
    }
    if ((m = command.match(/^Store Sequence (\d+) Cue (\d+)$/))) {
      const no = Number(m[1])
      if (!sequences.has(no)) sequences.set(no, [])
      sequences.get(no).push({ cue: Number(m[2]), parts: [{ part: 0, direct: 0, command: '', lines }] })
      lines = []
    }
    if ((m = command.match(/^Assign MAtricks (\d+) At Sequence (\d+) Cue (\d+) Part 0\.(\d+)$/))) {
      const target = sequences.get(+m[2])?.find(item => item.cue === +m[3])?.parts[0]?.lines[+m[4] - 1]
      if (target) target.matricks = +m[1]
    }
  }
  return sequences
}

export function evidenceProblem(target, actual, dump) {
  const prefix = 'Sequence ' + target.no
  const expected = target.recipe
  if (!expected?.length || !Array.isArray(actual?.recipe)) return prefix + ' recipe detail unreadable. Read the console again.'
  if (actual.tracking !== false) return prefix + ' tracking must be off.'
  const restart = target.label === 'DP Movement' ? 'Current Cue' : 'First Cue'
  if (actual.restart !== restart || actual.overridden !== 'No') return prefix + ' restart or override setting changed.'
  const priority = ['DP Hit', 'DP Strobe'].includes(target.label) ? 'High' : 'LTP'
  if (actual.priority !== priority) return prefix + ' priority must be ' + priority + '.'
  if (actual.cues !== expected.length || actual.recipe.length !== expected.length) return prefix + ' cue count changed.'
  let total = 0, mats = 0
  for (const [i, cue] of expected.entries()) {
    const at = prefix + ' cue ' + cue.cue
    const read = actual.recipe[i]
    if (cue.cue !== read?.cue) return at + ' missing or unexpected cue number.'
    if (!Array.isArray(read.parts) || read.parts.length !== 1 || read.parts[0]?.part !== 0) return at + ' requires part 0 only.'
    const part = read.parts[0]
    if (part.timing !== 'default') return at + ' trigger, timing or playback options changed.'
    if (part.cooked !== true) return at + ' cooked values or targets are incomplete or different.'
    if (Object.keys(part).length !== 6 || Object.keys(read).length !== 2) return at + ' unexpected cue data.'
    if (part.command !== '') return at + ' contains a command or cannot be read.'
    if (part.direct !== 0) return at + ' contains direct values or unreadable cooked data.'
    const lines = cue.parts[0].lines
    if (!lines.length || !Array.isArray(part.lines) || part.lines.length !== lines.length) return at + ' recipe line count changed.'
    for (const [k, line] of lines.entries()) {
      const got = part.lines[k]
      const matches = dump.groups?.filter(g => typeof line.group === 'number' ? g.no === line.group : g.name === line.group)
      if (matches?.length !== 1 || !Number.isSafeInteger(matches[0].no) || got?.group !== matches[0].no ||
          got.preset !== line.preset || got.matricks !== line.matricks || Object.keys(got).length !== 3) {
        return at + ' part 0.' + (k + 1) + ' group, preset or modifier changed or unreadable.'
      }
      total++
      if (line.matricks) mats++
    }
  }
  return actual.lines !== total || actual.mats !== mats ? prefix + ' recipe totals disagree.' : ''
}

// Lua key order is not stable. Keep the tree in the receipt, not a count.
export const canonical = value => JSON.stringify(value, (key, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
