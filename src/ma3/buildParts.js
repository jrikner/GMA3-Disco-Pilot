import { evidenceProblem, expectedRecipes } from './recipeEvidence.js'
/**
 * Build in parts — a long build script is sent as several Preview blocks, split
 * only between the objects it stores, with a console read between them.
 *
 * Seen on onPC 2.5.1.1: a 6,500-command build sent in one go ended with onPC
 * quitting twice (at about command 1,250 and 4,920); the same build in two parts
 * (3,191 and 3,317) went through whole. Builds of 627, 673 and 1,845 commands
 * survived. onPC also quit twice while idle, so size is the safeguard that has
 * held, not a proven cause.
 *
 * Pure except `sendInParts`, whose console io is injected (like runBuild).
 */

import { checkTargets, isOwnName, readProblems, runBuild, scriptProblems, scriptTargets } from './clobber.js'

/** Largest part sent in one Preview block (see above: 1,845 survived, 4,920 did not). */
export const BUILD_PART_MAX = 2000
/** Pause between parts, before the console is asked again. */
export const BUILD_PART_PAUSE_MS = 3000

// Objects a script stores, and the references to them other commands make.
const DEFINES = /^Store (MAtricks \d+|Preset \d+\.\d+)\b/
const STORE_SEQ = /^Store Sequence (\d+) Cue (\d+)\b/
const NAMES_SEQ = /^(?:(?:Label|Set) Sequence|Assign MAtricks \d+ At Sequence) (\d+)\b/
const NAMES_DEF = /^(?:Store|Label) (MAtricks \d+|Preset \d+\.\d+)\b/

/**
 * The script cut into what it stores: `{ prelude, tail, segments }`. A segment is
 * `{ key, lines, defines }`: one sequence (`seq:N`), or one object other cues
 * refer to (a MAtricks or preset: `def:MAtricks 901`, `def:Preset 4.901`). A command belongs to the next store it
 * prepares, a Label/Set Sequence line to its sequence; `Label Master` lines are the
 * prelude (sent once), the clean-up after the last store is the tail.
 */
export function scriptSegments(commands) {
  const body = commands.slice(1, -1)
  const prelude = body.filter((c) => /^Label Master /.test(c))
  const rest = body.filter((c) => !/^Label Master /.test(c))
  const keyOf = (c) => {
    const seq = c.match(STORE_SEQ) || c.match(NAMES_SEQ)
    if (seq) return `seq:${seq[1]}`
    const def = c.match(NAMES_DEF)
    return def ? `def:${def[1]}` : null
  }
  const segments = []
  let pending = []
  for (const command of rest) {
    const key = keyOf(command)
    const last = segments[segments.length - 1]
    // The EditRecipe that closes a sequence's recipe mode is that sequence's, not the next one's.
    if (command === 'EditRecipe' && last && last.lines.filter((c) => c === 'EditRecipe').length % 2) {
      last.lines.push(...pending, command)
      pending = []
      continue
    }
    if (!key) { pending.push(command); continue }
    if (last?.key === key) last.lines.push(...pending, command)
    else segments.push({ key, lines: [...pending, command] })
    pending = []
  }
  for (const segment of segments) {
    segment.defines = segment.lines.map((c) => c.match(DEFINES)?.[1]).filter(Boolean)
  }
  return { prelude, tail: pending, segments }
}

/** What a segment must show on the console when it is complete. */
function expected(segment) {
  const stores = new Set()
  let label = null
  let mats = 0
  let lines = 0
  let recipe = false
  for (const c of segment.lines) {
    if (c === 'EditRecipe') recipe = !recipe
    if (recipe && /^At Preset /.test(c)) lines += 1
    const m = c.match(STORE_SEQ)
    if (m) stores.add(m[2])
    if (/^Assign MAtricks /.test(c)) mats += 1
    const l = c.match(/^Label Sequence \d+ "([^"]*)"$/)
    if (l) label = l[1]
  }
  const no = segment.key.startsWith('seq:') ? Number(segment.key.slice(4)) : null
  const objects = segment.defines.map((d) => {
    const name = segment.lines.map((c) => c.match(new RegExp(`^Label ${d.replace('.', '\\.')} "([^"]*)"$`))?.[1]).find(Boolean) ?? null
    return { ref: d, label: name }
  })
  return { no, label, cues: stores.size, mats, lines, objects, recipe: expectedRecipes(segment.lines).get(no) }
}

const objectName = (dump, ref) => {
  const [kind, number] = ref.split(' ')
  if (kind === 'MAtricks') return (dump.mat || []).find((m) => m.no === Number(number))?.name
  return (dump.presets || []).find((p) => `${p.pool}.${p.no}` === number)?.name
}

const hasPresetData = (p) => Number.isSafeInteger(p?.d) && p.d > 0
const presetOf = (dump, ref) => (dump.presets || []).find((p) => `Preset ${p.pool}.${p.no}` === ref)

/**
 * Is this segment already on the console as the script would leave it? A sequence:
 * its label and its number of cues (a count the reader could not give is not complete);
 * a definition run: every object carries its label.
 */
export function segmentComplete(segment, dump) {
  if (!dump) return false
  const want = expected(segment)
  if (want.no != null) {
    const seq = (dump.seq || []).find((s) => s.no === want.no)
    // A recipe line gets its MAtricks after its cue is stored: a cut in between leaves the count right and a line short.
    // A cue stored outside edit recipe mode (a toggle left on in Preview turns every one round) holds no lines.
    return Boolean(seq) && isOwnName(seq.name, want.label) && ['cues', 'mats', 'lines'].every((key) =>
      Number.isSafeInteger(seq[key]) && seq[key] === want[key]) && !evidenceProblem(want, seq, dump)
  }
  return want.objects.every((o) => isOwnName(objectName(dump, o.ref), o.label) && (!o.ref.startsWith('Preset ') || hasPresetData(presetOf(dump, o.ref))))
}

// Every definition and master label is written once. Later Preview blocks
// reference the definitions verified on the desk after earlier blocks.
export function splitParts(commands, { max = BUILD_PART_MAX, skip = () => false } = {}) {
  const { prelude, tail, segments } = scriptSegments(commands)
  const todo = segments.filter((s) => !skip(s))
  if (todo.length === segments.length && commands.length <= max) return { parts: [{ commands, segments }], warnings: [] }
  const parts = []
  const assemble = list => [
    'Preview On', ...(parts.length || todo.length !== segments.length ? [] : prelude),
    ...list.flatMap(s => s.lines), ...tail, 'Preview Off',
  ]
  const warnings = []
  let current = []
  for (const segment of todo) {
    const next = [...current, segment]
    if (current.length && assemble(next).length > max) {
      parts.push({ commands: assemble(current), segments: current })
      current = [segment]
    } else current = next
    if (current.length === 1 && assemble(current).length > max) {
      warnings.push(`${segment.key.replace('seq:', 'Sequence ')} alone is ${assemble(current).length} commands, more than the ${max} a part should hold: it is sent as one part.`)
    }
  }
  if (current.length) parts.push({ commands: assemble(current), segments: current })
  return { parts, warnings }
}

/**
 * The parts still to send. Skipped is only what an earlier attempt at these same commands saw pass its
 * read-back (`passed`: segment keys) and the fresh read still shows the same recipes.
 */
export function resumeParts(commands, dump, { passed = [], ...options } = {}) {
  const known = new Set(passed)
  return splitParts(commands, { ...options, skip: (s) => known.has(s.key) && segmentComplete(s, dump) })
}

/** The passed segment keys of a cut-short build, only for the same script on the same connection (`connectionKey`). */
export function resumablePassed(record, script, host) {
  return record && record.script === script && record.host === host ? record.passed : []
}

/**
 * Why the console after a part does not show what the part wrote, or that something
 * else in the read block changed meanwhile; [] when it is as expected.
 */
export function verifyPart(part, before, after) {
  const problems = []
  for (const segment of part.segments) {
    const want = expected(segment)
    if (want.no != null) {
      const seq = (after.seq || []).find((s) => s.no === want.no)
      if (!seq || !isOwnName(seq.name, want.label)) problems.push(`Sequence ${want.no} is not there as "${want.label}".`)
      else if (!['cues', 'lines', 'mats'].every((key) => Number.isSafeInteger(seq[key]))) problems.push(`Sequence ${want.no} could not be counted. Check its cues and recipes.`)

      else if (seq.cues != null && seq.cues !== want.cues) problems.push(`Sequence ${want.no} has ${seq.cues} of ${want.cues} cues.`)
      else if (seq.lines != null && seq.lines !== want.lines) problems.push(`Sequence ${want.no} has ${seq.lines} of ${want.lines} recipe lines.`)
      else if (seq.mats != null && seq.mats !== want.mats) problems.push(`Sequence ${want.no} has a MAtricks on ${seq.mats} of ${want.mats} recipe lines.`)
      else {
        const problem = evidenceProblem(want, seq, after)
        if (problem) problems.push(problem)
      }
    } else {
      for (const o of want.objects) {
        if (!isOwnName(objectName(after, o.ref), o.label)) problems.push(`${o.ref} is not there as "${o.label}".`)
        // A store a pop-up blocked or emptied still takes its label (seen on onPC 2.5.1.1).
        else if (o.ref.startsWith('Preset ') && !hasPresetData(presetOf(after, o.ref))) problems.push(`${o.ref} is empty or could not be read.`)
      }
    }
  }
  const written = scriptTargets(part.commands)
  const seqs = new Set(written.sequences.map((t) => t.no))
  const mats = new Set(written.matricks.filter(t => t.label).map(t => t.no))
  const pres = new Set((written.presets || []).map((t) => t.no))
  const same = (a = [], b = [], skipSet, id) => {
    const map = new Map(b.map((x) => [id(x), x.name]))
    const left = a.filter((x) => !skipSet.has(id(x)))
    const right = b.filter((x) => !skipSet.has(id(x)))
    return left.length === right.length && left.every((x) => map.get(id(x)) === x.name)
  }
  if (!same(before.seq, after.seq, seqs, (x) => x.no)) problems.push('Sequences outside this part changed on the console during the build.')
  if (!same(before.mat, after.mat, mats, (x) => x.no)) problems.push('MAtricks outside this part changed on the console during the build.')
  if (!same(before.presets, after.presets, pres, (x) => `${x.pool}.${x.no}`)) problems.push('Presets outside this part changed on the console during the build.')
  return problems
}

// Use only verified segments from the same attempt as references. All other
// slots, including interrupted and previously labelled stores, must be free.
export function remainingTargets(targets, done) {
  return {
    ...targets,
    sequences: targets.sequences.filter(t => !done.has('seq:' + t.no)),
    speedMasters: done.size ? targets.speedMasters.filter(t => t.binding) : targets.speedMasters,
    presets: targets.presets.filter(t => !done.has('def:Preset ' + t.no)),
    matricks: targets.matricks.filter(t => !done.has('def:MAtricks ' + t.no)),
  }
}

/**
 * Send a build in parts. `readConsole(commands)` resolves `{ success, dump, error }` for the
 * whole block; `run`, `inPreview`, `sendOff` go to runBuild; `send(command)` sends one command even after a Stop
 * (the edit recipe toggle a cut-short part needs); `pause(ms)` waits.
 * `passed`: the segment keys an earlier attempt at these same commands saw pass (resume); [] sends all.
 * Returns `{ success, sent, error, preview?, parts, done, passed }`: `preview` when the console
 * is in Preview before anything was sent (the operator leaves it, then sends again); `passed` for the next attempt.
 */
export async function sendInParts(commands, { readConsole, pause = async () => {}, max = BUILD_PART_MAX, pauseMs = BUILD_PART_PAUSE_MS, onPart = () => {}, onCheckpoint = async () => {}, checkedTargets, passed = [], ...io }) {
  let done = new Set(passed)
  const fail = (error, extra = {}) => ({ success: false, error, passed: [...done], ...extra })
  const targets = checkedTargets || scriptTargets(commands)
  const invalid = scriptProblems(commands)
  if (!checkedTargets && targets.speedMasters.some(t => !t.label)) invalid.push('Speed master is missing its DP label or explicit binding.')
  if (invalid.length) return fail(invalid.join(' '), { sent: 0 })
  let read = await readConsole(commands)
  if (!read?.success) return fail(`The console could not be read just before sending, so nothing was sent.${read?.error ? ` ${read.error}` : ''}`, { sent: 0 })
  const incomplete = readProblems(read.dump, targets)
  if (incomplete.length) return fail(incomplete.join(' '), { sent: 0 })
  if (read.dump.preview) {
    return fail('The console is in Preview, perhaps left there by a build that was cut short. Leave Preview first; nothing was sent.', { sent: 0, preview: true })
  }
  const { parts } = resumeParts(commands, read.dump, { max, passed })
  const sending = new Set(parts.flatMap((p) => p.segments.map((s) => s.key)))
  const segments = scriptSegments(commands).segments
  done = new Set(segments.filter(s => !sending.has(s.key)).map(s => s.key))
  const verifyRemaining = () => {
    const changed = segments.find(s => done.has(s.key) && !segmentComplete(s, read.dump))
    if (changed) return [changed.key + ' changed since verification. Check Console again.']
    if (done.size && targets.speedMasters.some(t => t.label && !isOwnName(read.dump.speed.find(m => m.no === t.no)?.name, t.label))) {
      return ['Build speed masters changed. Check Console again.']
    }
    const check = checkTargets(read.dump, remainingTargets(targets, done))
    return check.problems
  }
  let sent = 0
  for (const [i, part] of parts.entries()) {
    const name = parts.length > 1 ? `Part ${i + 1} of ${parts.length}` : 'The build'

    const blocked = verifyRemaining()
    if (blocked.length) {
      return fail(`${name} was not sent: the console changed since the check. ${blocked.join(' ')}`, { sent, parts: parts.length, done: i })
    }
    onPart(i, parts.length, sent, part.commands.length, segments.length - done.size, parts.reduce((n,p) => n + p.commands.length, 0))
    // EditRecipe is a toggle: a part cut short between the pair would leave edit recipe mode on.
    let mode = ''
    const sendOff = async (sentCount) => {
      if (io.guardedExit) return io.guardedExit()
      if (part.commands.slice(0, sentCount).filter((c) => c === 'EditRecipe').length % 2) {
        // Not through `run`: after a Stop it sends nothing more. `send` goes out regardless, as Preview Off does.
        let left = false
        try { left = (await io.send?.('EditRecipe'))?.success }
        catch { /* Still attempt Preview Off through the guarded transport. */ }
        mode = left ? ' It stopped in edit recipe mode, so EditRecipe was sent once more to leave it: check the console.'
          : ' It stopped in edit recipe mode and EditRecipe could not be sent to leave it: leave edit recipe mode on the console before sending again.'
      }
      return io.sendOff ? io.sendOff() : false
    }
    const result = await runBuild(part.commands, { ...io, sendOff })
    sent += result.sent ?? 0
    if (!result.success) {
      const resume = result.cleanupFailed || mode ? '' : ' Check Console again to find free slots.'
      return fail(`${name} failed: ${result.error || 'Stopped.'}${mode}${resume}`, { sent, parts: parts.length, done: i })
    }
    await pause(pauseMs)
    const after = await readConsole(commands)
    if (!after?.success) {
      return fail(`${name} was sent, but the console did not answer afterwards (it may have quit). When it is back, Check Console and Send again: occupied slots are protected.${after?.error ? ` ${after.error}` : ''}`, { sent, parts: parts.length, done: i })
    }
    if (after.dump?.show !== read.dump.show) return fail('The active show changed. Check Console again.', { sent, parts: parts.length, done: i, passed: [] })
    const unread = readProblems(after.dump, targets)
    if (unread.length) return fail(`${name} read-back failed. ${unread.join(' ')}`, { sent, parts: parts.length, done: i })
    const problems = after.dump.preview ? ['The console is still in Preview.'] : verifyPart(part, read.dump, after.dump)
    if (problems.length) {
      return fail(`${name} is not complete on the console: ${problems.join(' ')} Check Console again to find free slots.`, { sent, parts: parts.length, done: i })
    }
    for (const segment of part.segments) done.add(segment.key)
    read = after
    const late = verifyRemaining()
    if (late.length) return fail(late.join(' '), { sent, passed: [] })
    await onCheckpoint(read.dump, [...done], done.size === segments.length)
  }
  const incompleteSegment = scriptSegments(commands).segments.find((s) => !segmentComplete(s, read.dump))
  const missingMaster = targets.speedMasters.find(({ no, label, binding }) => {
    const actual = read.dump.speed.find(m => m.no === no)
    return !actual || (binding ? actual.name !== binding.name : label && !isOwnName(actual.name, label))
  })
  if (incompleteSegment || missingMaster) {
    return fail(`Final check failed for ${incompleteSegment?.key ?? 'speed master ' + missingMaster.no}. Check Console again.`, { sent, passed: [] })
  }
  return { success: true, sent, error: null, parts: parts.length, done: parts.length, passed: [...done], dump: read.dump }
}
