/**
 * Clobber check — Build writes to the console only after the console said the
 * exact sequences, MAtricks and speed masters it will write are free (or
 * already the app's own, by name). Pure: the dump comes from the show reader (reader.js).
 *
 * The rule, in one place:
 *   - targets are read from the commands that will be sent, not from settings,
 *     so an edited script is checked for what it really writes
 *   - a check counts only for the same targets on the same console, so changing
 *     the sequence start or a speed master turns it back into "not run"
 *   - every line must have a shape Build itself writes, inside one Preview
 *     block; anything else (ClearAll, Delete, Copy, a Macro…) is refused
 */

// The block the reader looks at when it is not told otherwise (reader.js).
export const DEFAULT_CHECKED_RANGE = [901, 1200]

const DEFAULT_SPEED_NAME = /^speed\s*\d+$/i
// A speed master's level when nothing has moved it (60 BPM). Phasers that name a master
// do not show in its GetReferences (onPC 2.5.1.1), so a moved level is the sign of use left.
// ponytail: a phaser on an untouched default master still passes; scanning every cue's phasers closes that.
const DEFAULT_SPEED_LEVEL = 50

/** Unused as far as the console shows: default name, no references, level never moved. */
export function speedMasterUntouched(master) {
  return master.refs === 0 && DEFAULT_SPEED_NAME.test(master.name) && Math.abs(master.fader - DEFAULT_SPEED_LEVEL) < 0.01
}

/** The app's label, or that label with the `#2` grandMA3 adds when another object already has the name. */
export function isOwnName(name, label) {
  return Boolean(label) && (name === label || (typeof name === 'string' && name.startsWith(`${label}#`) && /^\d+$/.test(name.slice(label.length + 1))))
}

const NAME = '"[^"]*"'
const NUMBER = '-?\\d+(?:\\.\\d+)?'
// Every command shape buildShowPlan writes between Preview On and Preview Off.
const ALLOWED = [
  'ClearSelection',
  'ClearActive',
  `(?:Off )?Group (?:${NAME}|\\d+(?:\\.\\d+)?)`,
  `Attribute ${NAME} At (?:${NUMBER}|Relative ${NUMBER}|Phase ${NUMBER}(?: Thru ${NUMBER})?|Measure ${NUMBER}|SpeedMaster \\d+|ChannelSet \\d+)`,
  'At Preset \\d+\\.\\d+',
  'Step \\d+',
  'Store Sequence \\d+ Cue \\d+ /Overwrite',
  `Label Sequence \\d+(?: Cue \\d+)? ${NAME}`,
  `Set Sequence \\d+ Property ${NAME} ${NAME}`,
  `Label Master 3\\.\\d+ ${NAME}`,
  // MAtricks variants (manual: keyword_matricks, keyword_reset, keyword_store, keyword_call)
  'Reset Selection MAtricks',
  `Set Selection MAtricks ${NAME} ${NUMBER}`,
  'Store MAtricks \\d+ /Overwrite',
  `Label MAtricks \\d+ ${NAME}`,
  'MAtricks \\d+',
].map((shape) => new RegExp(`^${shape}$`))

/** Why a command list may not be sent or exported, or [] when it may. */
export function scriptProblems(commands = []) {
  const lines = commands.map((c) => String(c).trim())
  const problems = []
  if (lines.some((c) => /\bClearAll\b/i.test(c))) problems.push("The script contains ClearAll, which would wipe the operator's programmer.")
  if (lines[0] !== 'Preview On' || lines[lines.length - 1] !== 'Preview Off') {
    problems.push('The script must start with Preview On and end with Preview Off, so it never uses the live programmer.')
  }
  const unknown = lines.slice(1, -1).filter((c) => !ALLOWED.some((shape) => shape.test(c)))
  if (unknown.length) problems.push(`Not a command Build writes: ${unknown.join(' · ')}`)
  return problems
}

/**
 * What a command list writes: `{ sequences, speedMasters, matricks }`, each
 * target `{ no, label }` with the label the script gives it (or null).
 */
export function scriptTargets(commands = []) {
  const sequences = new Map()
  const speedMasters = new Map()
  const matricks = new Map()
  const add = (map, no, label = null) => { if (!map.has(no) || label) map.set(no, label ?? map.get(no) ?? null) }
  for (const command of commands) {
    const text = String(command).trim()
    for (const m of text.matchAll(/\bSequence (\d+)/gi)) add(sequences, Number(m[1]))
    for (const m of text.matchAll(/\bSpeedMaster (\d+)|\bMaster 3\.(\d+)/gi)) add(speedMasters, Number(m[1] ?? m[2]))
    const seqLabel = text.match(/^Label Sequence (\d+) "([^"]*)"$/i)
    if (seqLabel) add(sequences, Number(seqLabel[1]), seqLabel[2])
    const masterLabel = text.match(/^Label Master 3\.(\d+) "([^"]*)"$/i)
    if (masterLabel) add(speedMasters, Number(masterLabel[1]), masterLabel[2])
    for (const m of text.matchAll(/\bMAtricks (\d+)/gi)) add(matricks, Number(m[1]))
    const matLabel = text.match(/^Label MAtricks (\d+) "([^"]*)"$/i)
    if (matLabel) add(matricks, Number(matLabel[1]), matLabel[2])
  }
  const list = (map) => [...map].sort((a, b) => a[0] - b[0]).map(([no, label]) => ({ no, label }))
  return { sequences: list(sequences), speedMasters: list(speedMasters), matricks: list(matricks) }
}

export function targetsKey(targets) {
  const part = (list = []) => list.map((t) => `${t.no}=${t.label ?? ''}`).join(',')
  return `seq:${part(targets.sequences)}|speed:${part(targets.speedMasters)}|mat:${part(targets.matricks)}`
}

/**
 * Compare targets with a show dump. `status` is 'passed', 'failed' (something
 * of the operator's is there) or 'not-checked' (the dump says nothing about it).
 */
export function checkTargets(dump, targets) {
  if (!dump) return { status: 'not-checked', problems: ['The console has not been read.'] }
  // Build would store with the operator's preview programmer and then leave them in live.
  if (dump.preview) return { status: 'failed', problems: ['The console is in Preview. Leave Preview on the console, then check again.'] }
  const [first, last] = dump.seqRange || DEFAULT_CHECKED_RANGE
  const used = new Set(dump.seqUsed || [])
  const names = new Map((dump.seq || []).map((s) => [s.no, s.name]))
  const failed = []
  const unknown = []
  for (const { no, label } of targets.sequences) {
    if (no < first || no > last) unknown.push(`Sequence ${no} is outside the checked block ${first}–${last}.`)
    else if (used.has(no) && !isOwnName(names.get(no), label)) {
      failed.push(`Sequence ${no} already holds ${names.has(no) ? `"${names.get(no)}"` : 'something'}.`)
    }
  }
  // The reader leaves `mat` out when it could not read the MAtricks pool: then nothing is known.
  const mats = dump.mat ? new Map(dump.mat.map((m) => [m.no, m.name])) : null
  for (const { no, label } of targets.matricks || []) {
    if (!mats) unknown.push(`MAtricks ${no} could not be read.`)
    // The pool has a fixed number of slots: a store past it fails, and the reader sees nothing there.
    else if (!dump.matSize) unknown.push(`The size of the MAtricks pool was not read, so MAtricks ${no} is not known to exist.`)
    else if (no > dump.matSize) failed.push(`MAtricks ${no} cannot exist: the MAtricks pool ends at ${dump.matSize}.`)
    else if (no < first || no > last) unknown.push(`MAtricks ${no} is outside the checked block ${first}–${last}.`)
    else if (mats.has(no) && !isOwnName(mats.get(no), label)) failed.push(`MAtricks ${no} already holds "${mats.get(no)}".`)
  }
  for (const { no, label } of targets.speedMasters) {
    const master = (dump.speed || []).find((m) => m.no === no)
    if (!master) unknown.push(`Speed master ${no} could not be read.`)
    else if (isOwnName(master.name, label)) continue
    else if (!(master.refs === 0 && DEFAULT_SPEED_NAME.test(master.name))) failed.push(`Speed master ${no} is in use (${master.name}, used ${master.refs} times).`)
    else if (typeof master.fader !== 'number') unknown.push(`The level of speed master ${no} was not read.`)
    else if (!speedMasterUntouched(master)) failed.push(`Speed master ${no} has been moved (level ${master.fader}), so something may use it.`)
  }
  const status = failed.length ? 'failed' : unknown.length ? 'not-checked' : 'passed'
  return { status, problems: [...failed, ...unknown] }
}

function describe(targets) {
  const seq = targets.sequences.map((t) => t.no)
  const seqText = seq.length ? `sequences ${seq[0]}–${seq[seq.length - 1]}` : 'no sequences'
  const speed = targets.speedMasters.map((t) => t.no).join(' and ')
  const mat = (targets.matricks || []).map((t) => t.no)
  const matText = mat.length ? `, MAtricks ${mat[0]}–${mat[mat.length - 1]}` : ''
  return `${seqText}${matText}${speed ? ` and speed master${targets.speedMasters.length > 1 ? 's' : ''} ${speed}` : ''}`
}

/**
 * May these commands be sent? `check` is `{ host, key, result }` from the last
 * clobber check this session (never persisted); `host` names the live
 * connection, so a reconnect also makes the check "not run". Returns `{ ok, reason }`.
 */
export function buildGate({ commands = [], check = null, host = '' }) {
  const problems = scriptProblems(commands)
  if (problems.length) return { ok: false, reason: problems.join(' ') }
  const targets = scriptTargets(commands)
  if (!check || check.host !== host || check.key !== targetsKey(targets)) {
    return { ok: false, reason: `Console check not run for ${describe(targets)} on this console connection. Check the console first.` }
  }
  if (check.result?.status !== 'passed') {
    return { ok: false, reason: (check.result?.problems || ['The console check did not pass.']).join(' ') }
  }
  return { ok: true, reason: '' }
}

/**
 * Send a build: refuse if the operator is in Preview now (the check may be old),
 * then Preview On, then the rest only once the console says it is in Preview, so
 * a lost or refused Preview On never lets the stores reach the live programmer.
 * Lists that do not start with Preview On (removal) are sent as they are.
 * `run(list, offset)` sends commands; `inPreview()` asks the console.
 */
export async function runBuild(commands, { run, inPreview }) {
  if (commands[0] !== 'Preview On') return run(commands, 0)
  if (await inPreview() !== false) {
    return { success: false, sent: 0, error: 'The console is in Preview or did not answer, so nothing was sent. Leave Preview on the console and send again.' }
  }
  const first = await run(commands.slice(0, 1), 0)
  if (!first.success) return first
  if (await inPreview() !== true) {
    return { success: false, sent: 1, error: 'The console did not confirm Preview, so nothing was stored. Check the console and send again.' }
  }
  const rest = await run(commands.slice(1), 1)
  if (!rest.success) return { ...rest, sent: 1 + rest.sent }
  // UDP sends succeed into a closed port: only an answer after Preview Off says the console took the build
  // (onPC 2.5.1.1 quit 3.5 minutes into a build and the remaining commands still "sent").
  if (await inPreview() !== false) {
    return { success: false, sent: 1 + rest.sent, error: 'The console did not answer after the build, or is still in Preview. Check that grandMA3 is running and read the show again.' }
  }
  return { ...rest, sent: 1 + rest.sent }
}
