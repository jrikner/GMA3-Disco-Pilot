import { expectedRecipes } from './recipeEvidence.js'
/**
 * Clobber check — Build writes to the console only after the console said the
 * exact sequences, MAtricks and speed masters it will write are free. Pure: the dump comes from the show reader (reader.js).
 *
 * The rule, in one place:
 *   - targets are read from the commands that will be sent, not from settings,
 *     so an edited script is checked for what it really writes
 *   - a check counts only for the same targets on the same console, so changing
 *     the sequence start or a speed master turns it back into "not run"
 *   - every line must have a shape Build itself writes, inside one Preview
 *     block; anything else (ClearAll, Delete, Copy, a Macro…) is refused
 */

import { BEAM_POOL, DIMMER_POOL, MOVEMENT_POOL, STROBE } from '../engine/looks.js'

// The block the reader looks at when it is not told otherwise (reader.js).
export const DEFAULT_CHECKED_RANGE = [901, 1200]

const DEFAULT_SPEED_NAME = /^speed\s*\d+$/i
// A speed master's level when nothing has moved it (60 BPM). Phasers that name a master
// do not show in its GetReferences (onPC 2.5.1.1), so a moved level is the sign of use left.
// ponytail: a phaser on an untouched default master still passes; scanning every cue's phasers closes that.
const DEFAULT_SPEED_LEVEL = 50

/** Unused as far as the console shows: default name, no references, level never moved. */
export function speedMasterUntouched(master) {
  return master.refs === 0 && DEFAULT_SPEED_NAME.test(master.name) && typeof master.fader === 'number' && Math.abs(master.fader - DEFAULT_SPEED_LEVEL) < 0.01
}

// Every label Build gives starts with this (showPlan.js). A script edited to label a number with the
// operator's own name must not make that object count as Disco Pilot's.
const APP_LABEL = /^DP /

/** The app's label, or that label with the `#2` grandMA3 adds when another object already has the name. */
export function isOwnName(name, label) {
  return APP_LABEL.test(label ?? '') && (name === label || (typeof name === 'string' && name.startsWith(`${label}#`) && /^\d+$/.test(name.slice(label.length + 1))))
}

/**
 * Any name the layered build can give a preset, whatever slot it sits in, so a changed palette or a
 * longer pool can still recognise earlier generated data. Never use a match as permission to write.
 */
export const PRESET_LABELS = ['DP Full', ...[...DIMMER_POOL, STROBE, ...MOVEMENT_POOL, ...BEAM_POOL].map((e) => `DP ${e.label}`)]
export function isOwnPresetName(name) {
  const rgb = typeof name === 'string' && name.match(/^DP RGB \d+\/\d+\/\d+ mix/)?.[0]
  return PRESET_LABELS.some((label) => isOwnName(name, label)) || (rgb ? isOwnName(name, rgb) : false)
}

// Only colour and position can be mapped as inputs from another setup.
// The current console read must resolve every reference to a sequence we
// will replace or remove, never just a matching label or an old inventory.
export function privatePreset(preset, sequences) {
  if (preset.pool !== 2 && preset.pool !== 4) return true
  const { users } = preset
  return Array.isArray(users) && new Set(users).size === users.length &&
    users.every(no => Number.isSafeInteger(no) && no > 0 && sequences.has(no))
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
  'Store Sequence \\d+ Cue \\d+',
  `Label Sequence \\d+(?: Cue \\d+)? ${NAME}`,
  `Set Sequence \\d+ Property ${NAME} ${NAME}`,
  `Label Master 3\\.\\d+ ${NAME}`,
  // MAtricks variants (manual: keyword_matricks, keyword_reset, keyword_store, keyword_call)
  'Reset Selection MAtricks',
  `Set Selection MAtricks ${NAME} ${NUMBER}`,
  'Store MAtricks \\d+',
  `Label MAtricks \\d+ ${NAME}`,
  // Presets and recipes, layered layout (manual: keyword_store, keyword_label, edit-recipe-mode,
  // keyword_editrecipe, keyword_matricks "Assign MAtricks 4 At Cue 1 Part 0.1"), as read back on onPC 2.5.1.1.
  'Store Preset \\d+\\.\\d+ /(?:Universal|Global) /NoConfirmation',
  `Label Preset \\d+\\.\\d+ ${NAME}`,
  'EditRecipe',
  'Assign MAtricks \\d+ At Sequence \\d+ Cue \\d+ Part 0\\.\\d+',
].map((shape) => new RegExp(`^${shape}$`))

/** Why a command list may not be sent or exported, or [] when it may. */
export function scriptProblems(commands = []) {
  const lines = commands.map((c) => String(c).trim())
  const problems = []
  if (lines.some((c) => /\bClearAll\b/i.test(c))) problems.push("The script contains ClearAll, which would wipe the operator's programmer.")
  if (lines[0] !== 'Preview On' || lines[lines.length - 1] !== 'Preview Off') {
    problems.push('The script must start with Preview On and end with Preview Off, so it never uses the live programmer.')
  }
  if (lines.filter((c) => c === 'EditRecipe').length % 2) problems.push('Pair each EditRecipe with a closing EditRecipe.')
  const stores = new Set()
  const masters = new Set()
  for (const line of lines) {
    const store = line.match(/^Store (Sequence \d+ Cue \d+|Preset \d+\.\d+|MAtricks \d+)\b/)?.[1]
    if (store && stores.has(store)) problems.push(`Duplicate store for ${store}.`)
    if (store) stores.add(store)
    const objectLabel = line.match(/^Label (?:Sequence|Master|MAtricks|Preset) [0-9.]+ "([^"]*)"$/i)
    if (objectLabel && !APP_LABEL.test(objectLabel[1])) {
      problems.push('Keep the DP prefix on stored objects so the build can be verified.')
    }
    const match = line.match(/^Label Master 3\.(\d+) /)
    if (!match) continue
    const no = Number(match[1])
    if (masters.has(no) || no < 1 || no > 16) problems.push('Choose different speed masters from 1 through 16.')
    masters.add(no)
  }
  const unknown = lines.slice(1, -1).filter((c) => !ALLOWED.some((shape) => shape.test(c)))
  if (unknown.length) problems.push(`Not a command Build writes: ${unknown.join(' · ')}`)
  const { sequences, speedMasters, matricks, presets } = scriptTargets(lines)
  for (const [kind, slots] of [['Sequence', sequences], ['Speed master', speedMasters], ['MAtricks', matricks], ['Preset', presets]]) {
    for (const { no, label } of slots) {
      if (!label && kind !== 'Speed master') problems.push(`${kind} ${no} is missing its DP label.`)
    }
  }
  return problems
}

/**
 * What a command list writes: `{ sequences, speedMasters, matricks }`, each
 * target `{ no, label }` with the label the script gives it (or null).
 */
/** The block the reader must cover for these targets (importShow's seqFrom–seqTo): sequences, MAtricks and stored presets. */
export function readRange({ sequences = [], matricks = [], presets = [] }) {
  const numbers = [...sequences, ...matricks].map((t) => t.no).concat(presets.map((p) => Number(p.no.split('.')[1])))
  return numbers.length ? { seqFrom: Math.min(...numbers), seqTo: Math.max(...numbers) } : {}
}

export function scriptTargets(commands = []) {
  const sequences = new Map()
  const speedMasters = new Map()
  const matricks = new Map()
  const presets = new Map()
  const refs = new Set()
  const groups = new Set()
  const add = (map, no, label = null) => { if (!map.has(no) || label) map.set(no, label ?? map.get(no) ?? null) }
  for (const command of commands) {
    const text = String(command).trim()
    // Quoted group and cue names can contain words that look like pool references.
    const syntax = text.replace(/"[^"]*"/g, '""')
    for (const m of syntax.matchAll(/\bSequence (\d+)/gi)) add(sequences, Number(m[1]))
    for (const m of syntax.matchAll(/\bSpeedMaster (\d+)|\bMaster 3\.(\d+)/gi)) add(speedMasters, Number(m[1] ?? m[2]))
    const seqLabel = text.match(/^Label Sequence (\d+) "([^"]*)"$/i)
    if (seqLabel) add(sequences, Number(seqLabel[1]), seqLabel[2])
    const masterLabel = text.match(/^Label Master 3\.(\d+) "([^"]*)"$/i)
    if (masterLabel) add(speedMasters, Number(masterLabel[1]), masterLabel[2])
    for (const m of syntax.matchAll(/\bMAtricks (\d+)/gi)) add(matricks, Number(m[1]))
    const matLabel = text.match(/^Label MAtricks (\d+) "([^"]*)"$/i)
    if (matLabel) add(matricks, Number(matLabel[1]), matLabel[2])
    const preStore = text.match(/^Store Preset (\d+\.\d+) /i)
    if (preStore) add(presets, preStore[1])
    const preLabel = text.match(/^Label Preset (\d+\.\d+) "([^"]*)"$/i)
    if (preLabel) add(presets, preLabel[1], preLabel[2])
    const preUse = text.match(/^(?:At )?Preset (\d+\.\d+)$/i)
    if (preUse) refs.add(preUse[1])
    const group = text.match(/^Group (.+)$/)
    if (group) groups.add(group[1])
  }
  const list = (map) => [...map].sort((a, b) => a[0] - b[0]).map(([no, label]) => ({ no, label }))
  const recipes = expectedRecipes(commands)
  const byRef = (a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })
  return {
    sequences: list(sequences).map(item => {
      const recipe = recipes.get(item.no)
      return recipe ? { ...item, recipe } : item
    }),
    speedMasters: list(speedMasters),
    matricks: list(matricks),
    presets: [...presets].sort(byRef).map(([no, label]) => ({ no, label })),
    // presets used but not stored here (the operator's), and the groups the script selects
    presetRefs: [...refs].filter((ref) => !presets.has(ref)).sort(),
    groups: [...groups].sort(),
  }
}

export function targetsKey(targets) {
  return JSON.stringify([targets.sequences, targets.speedMasters, targets.matricks, targets.presets, targets.groups, targets.presetRefs])
}

const slot = (n) => Number.isSafeInteger(n) && n > 0
const records = (rows, preset = false) => Array.isArray(rows)
  && rows.every((r) => slot(r?.no) && typeof r.name === 'string' && (!preset || slot(r.pool)))
  && new Set(rows.map((r) => preset ? `${r.pool}.${r.no}` : r.no)).size === rows.length

/** Never interpret unknown occupancy as an empty slot. Validate before iterating an IPC reply. */
export function readProblems(dump, targets) {
  if (!dump) return ['The console has not been read.']
  const problems = []
  if (typeof dump.preview !== 'boolean') problems.push('Preview state was not read.')
  if (!Array.isArray(dump.seqRange) || dump.seqRange.length !== 2 || !dump.seqRange.every(slot)
      || dump.seqRange[0] > dump.seqRange[1]) problems.push('The checked range is missing or invalid.')
  if (!Array.isArray(dump.seqUsed) || !dump.seqUsed.every(slot) || !records(dump.seq)
      || new Set(dump.seqUsed).size !== dump.seqUsed.length
      || dump.seq.length !== dump.seqUsed.length || dump.seq.some((s) => !dump.seqUsed.includes(s.no))) {
    problems.push('Sequence occupancy is missing or inconsistent.')
  }
  if (targets.matricks?.length && (!records(dump.mat) || !slot(dump.matSize))) problems.push('MAtricks or its pool size could not be read.')
  if (targets.presets?.length && (!records(dump.presets, true) || !Array.isArray(dump.presetPools)
      || !dump.presetPools.every(slot))) problems.push('Preset pools were not completely read.')
  if (targets.speedMasters?.length && !records(dump.speed)) problems.push('Speed masters were not read.')
  if (targets.groups?.length && !Array.isArray(dump.groups)) problems.push('Groups were not read.')
  for (const key of ['groups', 'pos', 'color']) {
    if (dump[key] != null && (!Array.isArray(dump[key]) || dump[key].some((r) => !r || typeof r !== 'object'))) problems.push(`Invalid ${key} list.`)
  }
  return problems
}

/**
 * Compare targets with a show dump. `status` is 'passed', 'failed' (something
 * of the operator's is there) or 'not-checked' (the dump says nothing about it).
 */
export function checkTargets(dump, targets) {
  const incomplete = readProblems(dump, targets)
  if (incomplete.length) return { status: 'not-checked', problems: incomplete }
  // Build would store with the operator's preview programmer and then leave them in live.
  if (dump.preview) return { status: 'failed', problems: ['The console is in Preview. Leave Preview on the console, then check again.'] }
  const [first, last] = dump.seqRange
  const used = new Set(dump.seqUsed || [])
  const names = new Map((dump.seq || []).map((s) => [s.no, s.name]))
  const failed = []
  const unknown = []
  for (const { no, label } of targets.sequences) {
    if (no < first || no > last) unknown.push(`Sequence ${no} is outside the checked block ${first}–${last}.`)
    else if (used.has(no)) {
      failed.push(`Sequence ${no} already holds ${names.has(no) ? `"${names.get(no)}"` : 'something'}.`)
    }
  }
  // The reader leaves `mat` out when it could not read the MAtricks pool: then nothing is known.
  const mats = dump.mat ? new Map(dump.mat.map((m) => [m.no, m.name])) : null
  for (const { no, label } of targets.matricks || []) {
    if (!mats) unknown.push(`MAtricks ${no} could not be read.`)
    // The reader reports MaxCount, including slots beyond the current allocation.
    else if (!dump.matSize) unknown.push(`The size of the MAtricks pool was not read, so MAtricks ${no} is not known to exist.`)
    else if (no > dump.matSize) failed.push(`MAtricks ${no} cannot exist: the MAtricks pool ends at ${dump.matSize}.`)
    else if (no < first || no > last) unknown.push(`MAtricks ${no} is outside the checked block ${first}–${last}.`)
    else if (mats.has(no)) failed.push(`MAtricks ${no} already holds "${mats.get(no)}".`)
  }
  for (const { no, label, binding } of targets.speedMasters) {
    const master = (dump.speed || []).find((m) => m.no === no)
    if (!master) unknown.push(`Speed master ${no} could not be read.`)
    else if (binding) {
      if (binding.no !== no || master.name !== binding.name) failed.push(`Speed master ${no} changed. Choose the shared master again.`)
    }
    else if (!label) continue
    else if (!(master.refs === 0 && DEFAULT_SPEED_NAME.test(master.name))) failed.push(`Speed master ${no} is in use (${master.name}, used ${master.refs} times).`)
    else if (typeof master.fader !== 'number') unknown.push(`The level of speed master ${no} (${master.name}) was not read.`)
    else if (!speedMasterUntouched(master)) failed.push(`Speed master ${no} (${master.name}) has been moved (level ${master.fader}), so something may use it.`)
  }
  // A DP label is never evidence that a preset can be replaced.
  for (const { no, label } of targets.presets || []) {
    const [pool, index] = no.split('.').map(Number)
    if (!dump.presets) unknown.push(`Preset ${no} could not be read.`)
    else if (!(dump.presetPools || []).includes(pool)) unknown.push(`Preset pool ${pool} was not read.`)
    else if (index < first || index > last) unknown.push(`Preset ${no} is outside the checked block ${first}–${last}.`)
    else {
      const there = dump.presets.find((p) => p.pool === pool && p.no === index)
      if (there) {
        failed.push(`Preset ${no} already holds "${there.name}".`)
      }
    }
  }
  // The operator's presets and groups a recipe refers to must be there, or the line cooks nothing.
  const known = { 2: dump.pos, 4: dump.color }
  // The reader stops each walk at 400 presets (reply size): a cut list is no proof a preset is missing.
  const cut = { 2: dump.posCut, 4: dump.colorCut }
  for (const ref of targets.presetRefs || []) {
    const [pool, index] = ref.split('.').map(Number)
    if (!known[pool]) unknown.push(`Preset ${ref} is not one the reader lists.`)
    else if (cut[pool] && !known[pool].some((p) => p.no === index)) unknown.push(`Could not read preset ${ref}: the console has more presets than the reader lists.`)
    else {
      const matches = known[pool].filter(p => p.no === index)
      if (!matches.length) failed.push(`Preset ${ref} is used but does not exist on the console.`)
      else if (matches.length !== 1 || typeof matches[0].name !== 'string') unknown.push(`Preset ${ref} could not be identified.`)
      else if (isOwnPresetName(matches[0].name)) failed.push(`Preset ${ref} belongs to a Disco Pilot build. Map an operator preset instead.`)
    }
  }
  if (dump.groups) {
    for (const ref of targets.groups || []) {
      const name = ref.match(/^"(.*)"$/)?.[1]
      const found = dump.groups.some((g) => (name != null ? g.name === name : String(g.no) === ref))
      if (!found) failed.push(`Group ${ref} does not exist on the console.`)
    }
  }
  const status = failed.length ? 'failed' : unknown.length ? 'not-checked' : 'passed'
  return { status, problems: [...failed, ...unknown] }
}

function describe(targets) {
  const numbers = list => list.length > 1 && list.every((n,i)=>n===list[0]+i)
    ? list[0]+'–'+list.at(-1) : list.join(', ')
  const seq = targets.sequences.map((t) => t.no)
  const seqText = seq.length ? 'sequences ' + numbers(seq) : 'no sequences'
  const speed = targets.speedMasters.map((t) => t.no).join(' and ')
  const mat = (targets.matricks || []).map((t) => t.no)
  const matText = mat.length ? ', MAtricks ' + numbers(mat) : ''
  const preText = targets.presets?.length ? `, ${targets.presets.length} presets` : ''
  return `${seqText}${matText}${preText}${speed ? ` and speed master${targets.speedMasters.length > 1 ? 's' : ''} ${speed}` : ''}`
}

/**
 * May these commands be sent? `check` is `{ host, key, result }` from the last
 * clobber check this session (never persisted); `host` names the live
 * connection, so a reconnect also makes the check "not run". Returns `{ ok, reason }`.
 */
export function buildGate({ commands = [], check = null, host = '', checkedTargets }) {
  const problems = scriptProblems(commands)
  if (problems.length) return { ok: false, reason: problems.join(' ') }
  const targets = checkedTargets || scriptTargets(commands)
  if (!check || check.host !== host || check.key !== targetsKey(targets)) {
    return { ok: false, reason: `Not checked yet: ${describe(targets)}. Press Check Console before sending.` }
  }
  if (check.result?.status !== 'passed') {
    return { ok: false, reason: (check.result?.problems || ['The console check did not pass.']).join(' ') }
  }
  return { ok: true, reason: '' }
}

/**
 * The check, or null once the commands write other targets: a changed sequence start, speed master
 * or script edit puts the check back to "not run", and changing it back does not revive it.
 */
export function keepCheck(check, commands = [], targets) {
  return check && check.key === targetsKey(targets || scriptTargets(commands)) ? check : null
}

/** The live connection a check belongs to: a reconnect makes an older check "not run". */
export function connectionKey(status = {}) {
  return `${status.host}:${status.port}#${status.connectionId}`
}

/**
 * Why a fresh console read forbids sending these commands, or [] when it allows
 * them. A build must pass the clobber check again; a removal must be exactly
 * what `allowedRemoval(dump)` (the names on the console now) allows.
 */
export function freshProblems(commands, dump, allowedRemoval = () => []) {
  if (commands[0] === 'Preview On') {
    const invalid = scriptProblems(commands)
    if (invalid.length) return invalid
    const result = checkTargets(dump, scriptTargets(commands))
    return result.status === 'passed' ? [] : result.problems
  }
  if (dump?.preview !== false) return ['Removal needs confirmation that Preview is off.']
  const invalid = readProblems(dump, scriptTargets(commands))
  if (invalid.length) return invalid
  const allowed = allowedRemoval(dump)
  const same = allowed.length === commands.length && allowed.every((c, i) => c === commands[i])
  return same ? [] : ['The sequences to remove are no longer all labelled by Disco Pilot. Check the console again.']
}

/**
 * Send a build or a removal only on a console read taken just now, so a check
 * made before the operator stored or loaded something cannot let it through.
 * `readConsole(commands)` resolves `{ success, dump, error }`; the rest go to runBuild.
 */
export async function sendChecked(commands, { readConsole, allowedRemoval, ...io }) {
  const read = await readConsole(commands)
  if (!read?.success) {
    return { success: false, sent: 0, error: `The console could not be read just before sending, so nothing was sent.${read?.error ? ` ${read.error}` : ''}` }
  }
  const problems = freshProblems(commands, read.dump, allowedRemoval)
  if (problems.length) return { success: false, sent: 0, error: `Nothing was sent: the console changed since the check. ${problems.join(' ')}` }
  return runBuild(commands, io)
}

// The build asks the console again after this many commands: about 3 s of sending.
export const PREVIEW_RECHECK_EVERY = 40

/**
 * Send a build: refuse if the operator is in Preview now (the check may be old),
 * then Preview On, then the rest only once the console says it is in Preview, so
 * a lost or refused Preview On never lets the stores reach the live programmer.
 * Lists that do not start with Preview On (removal) are sent as they are.
 * `run(list, offset)` sends commands; `inPreview()` asks the console; `sendOff()`
 * sends Preview Off when a build stops after Preview On went out.
 */
export async function runBuild(commands, { run: execute, inPreview: query, sendOff = async () => false }) {
  const run = async (part, offset) => {
    try { return await execute(part, offset) }
    catch (error) { return { success: false, sent: 0, error: error.message } }
  }
  const inPreview = async () => {
    try { return await query() } catch { return null }
  }
  if (commands[0] !== 'Preview On') return run(commands, 0)
  if (await inPreview() !== false) {
    return { success: false, sent: 0, error: 'The console is in Preview or did not answer, so nothing was sent. Leave Preview on the console and send again.' }
  }
  const first = await run(commands.slice(0, 1), 0)
  // A build cut short must not leave the console in Preview.
  const rescue = async (sent, error) => {
    let result
    try { result = await sendOff(sent) }
    catch { result = false }
    if (result === false || result?.success === false) {
      return { success: false, sent, cleanupFailed: true, error: `${error || 'Stopped.'} Preview Off could not be sent. Check Preview and EditRecipe on the original console before continuing.` }
    }
    return { success: false, sent, error: error || 'Stopped.' }
  }
  if (!first.success) return first.sent ? rescue(first.sent, first.error) : first
  if (await inPreview() !== true) {
    return rescue(1, 'The console did not confirm Preview, so nothing was stored. Check the console and send again.')
  }
  // If the operator leaves Preview mid-build, the rest would reach the live programmer: stop.
  let sent = 1
  while (sent < commands.length) {
    // One lost answer is not a reason to stop half way: ask once more before giving up.
    if (sent > 1 && await inPreview() !== true && await inPreview() !== true) {
      return rescue(sent, `The console left Preview during the build or stopped responding. Stopped after ${sent} of ${commands.length} commands. Check the console before sending again.`)
    }
    const part = await run(commands.slice(sent, sent + PREVIEW_RECHECK_EVERY), sent)
    sent += part.sent
    if (!part.success) return rescue(sent, part.error)
  }
  // A lost Preview Off would leave the console in Preview while the app says it is done.
  if (await inPreview() !== false) {
    // UDP sends succeed into a closed port: only an answer after Preview Off says the console took the build
    // (onPC 2.5.1.1 quit 3.5 minutes into a build and the remaining commands still "sent").
    return rescue(commands.length, `All ${commands.length} commands were sent, but the console did not answer after the build or did not confirm it left Preview. Check that grandMA3 is running, that Preview is off, and read the show again.`)
  }
  return { success: true, sent }
}
