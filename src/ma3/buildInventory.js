import { evidenceProblem, canonical } from './recipeEvidence.js'
import { isOwnName, isOwnPresetName, privatePreset, readProblems, speedMasterUntouched } from './clobber.js'

const pools = { sequences: 'seq', speedMasters: 'speed', matricks: 'mat', presets: 'presets' }
const kinds = Object.keys(pools)
const validSlot = (kind, no) => kind === 'presets' ? /^[1-9]\d*\.[1-9]\d*$/.test(no) : Number.isSafeInteger(no) && no > 0
const lookup = (dump, kind, no) => dump[pools[kind]]?.find((item) =>
  (kind === 'presets' ? `${item.pool}.${item.no}` : item.no) === no)
const counts = (kind) => kind === 'sequences' ? ['cues', 'mats', 'lines'] : kind === 'presets' ? ['d'] : []
const same = (kind, record, actual) => actual && record && actual.name === record.name &&
  (kind !== 'sequences' || (Array.isArray(record.recipe) && canonical(record.recipe) === canonical(actual.recipe) &&
    record.tracking === actual.tracking && record.priority === actual.priority &&
    record.restart === actual.restart && record.overridden === actual.overridden)) &&
  record.content === actual.content &&
  counts(kind).every((key) => actual[key] === record[key] && Number.isSafeInteger(record[key]))

// Recipe presets supplied by the operator are dependencies, not owned slots.
// Compare the fields the show reader actually reports, ignoring Lua table order.
function presetReferenceSnapshot(dump, ref) {
  const [pool, no] = ref.split('.').map(Number)
  const rows = pool === 2 ? dump?.pos : pool === 4 ? dump?.color : null
  const matches = Array.isArray(rows) ? rows.filter(row => row?.no === no) : []
  if (matches.length !== 1 || typeof matches[0].name !== 'string') return null
  const { name, m, ty, gr, c, coverage, content } = matches[0]
  if (isOwnPresetName(name)) return null
  if ([ty, gr, c].some(values => values != null && !Array.isArray(values))) return null
  return JSON.stringify([name, m, ty?.slice().sort(), gr?.slice().sort(), c?.slice().sort(),canonical(coverage),content])
}

export function matchesInventory(inventory, endpoint, dump) {
  return Boolean(typeof inventory?.id === 'string' && inventory.id && endpoint && inventory.endpoint === endpoint && dump?.show?.trim?.() &&
    inventory.show === dump.show && (inventory.retained == null || Array.isArray(inventory.retained)) && kinds.every((kind) => Array.isArray(inventory.targets?.[kind]) &&
      new Set(inventory.targets[kind].map((r) => r?.no)).size === inventory.targets[kind].length &&
      inventory.targets[kind].every((r) => r && validSlot(kind, r.no) && isOwnName(r.name, r.label))))
}

export function captureInventory(id, endpoint, dump, targets) {
  const saved = { id, endpoint, show: dump.show, targets: {}, masterBindings: [] }
  const problems = readProblems(dump, targets)
  if (problems.length || dump.preview !== false) throw Error(problems[0] || 'Leave Preview first.')
  for (const t of targets.speedMasters || []) if (t.binding) {
    if (t.binding.no !== t.no || lookup(dump, 'speedMasters', t.no)?.name !== t.binding.name) throw Error('Changed speed master ' + t.no)
    saved.masterBindings.push(t.binding)
  }
  for (const kind of kinds) saved.targets[kind] = (targets[kind] || []).filter(t => !t.binding).map(({ no, label, recipe }) => {
    const actual = lookup(dump, kind, no)
    if (kind === 'sequences') {
      const problem = evidenceProblem({ no, label, recipe }, actual, dump)
      if (problem) throw Error(problem)
    }
    if (kind !== 'speedMasters' && !actual?.content) throw Error(`Could not read contents at ${kind} ${no}.`)
    if (!isOwnName(actual?.name, label) || !same(kind, actual, actual)) throw Error(`Could not verify ${kind} ${no}. Check the console.`)
    return { no, label, name: actual.name, content: actual.content,
      ...(recipe && {recipe: actual.recipe, tracking: actual.tracking, priority: actual.priority, restart:actual.restart, overridden:actual.overridden}), ...Object.fromEntries(counts(kind).map((k) => [k, actual[k]])) }
  })
  if (targets.presetRefs?.length) {
    saved.presetRefs = Object.fromEntries(targets.presetRefs.map(ref => {
      const snapshot = presetReferenceSnapshot(dump, ref)
      if (!snapshot) throw Error(`Referenced preset ${ref} could not be verified. Check the console.`)
      return [ref, snapshot]
    }))
  }
  if (!matchesInventory(saved, endpoint, dump)) throw Error('Could not identify the show or its build.')
  return saved
}

export function inventoryProblems(inventory, endpoint, dump, targets) {
  if (!matchesInventory(inventory, endpoint, dump)) return ['The saved build belongs to another destination or show, or is incomplete.']
  if (typeof window !== 'undefined' && !locallyOwned(window.localStorage, inventory)) {
    return ['Local ownership changed or is unavailable. Check this setup in Build before arming.']
  }
  const problems = readProblems(dump, targets)
  if (dump.preview !== false) problems.push('Preview must be off.')
  if (!problems.length && !covers({ sequences: [], speedMasters: [], presets: [], matricks: [], ...targets }, dump)) problems.push('Incomplete inventory read.')
  if (problems.length) return problems
  for (const kind of kinds) for (const item of targets[kind] || []) {
    if (kind === 'speedMasters' && item.binding) {
      if (lookup(dump, kind, item.no)?.name !== item.binding.name ||
          !inventory.masterBindings?.some(b => b.no === item.no && b.name === item.binding.name))
        problems.push(`Speed master ${item.no} changed. Choose it again in Build.`)
      continue
    }
    if (kind === 'sequences') {
      const issue = evidenceProblem(item, lookup(dump,kind,item.no),dump)
      if (issue) problems.push(issue)
    }
    const record = inventory.targets[kind].find((r) => r.no === item.no && r.label === item.label)
    if (!same(kind, record, lookup(dump, kind, item.no))) problems.push(`Build changed or missing at ${kind} ${item.no}.`)
  }
  for (const ref of targets.presetRefs || []) {
    const snapshot = presetReferenceSnapshot(dump, ref)
    if (!snapshot || snapshot !== inventory.presetRefs?.[ref]) {
      problems.push(`Referenced preset ${ref} changed or could not be verified. Check the setup and rebuild.`)
    }
  }
  return problems
}

// Flag labelled objects outside this build for explicit review.
export function unowned(inventory, endpoint, dump, targets) {
  const owned = matchesInventory(inventory, endpoint, dump)
  const conflicts = []
  for (const kind of kinds) for (const { no, binding } of targets[kind] || []) {
    if (binding) continue
    const actual = lookup(dump, kind, no)
    if (!actual || (kind === 'speedMasters' && speedMasterUntouched(actual))) continue
    const record = owned && inventory.targets[kind].find((r) => r.no === no)
    if (!same(kind, record, actual)) conflicts.push(`${kind} ${no} (${actual.name})`)
  }
  return conflicts
}

function covers(targets, dump) {
  return ['sequences', 'matricks', 'presets'].every((kind) => targets[kind].every(({ no }) => {
    const index = kind === 'presets' ? Number(no.split('.')[1]) : no
    if (kind === 'presets' && !dump.presetPools.includes(Number(no.split('.')[0]))) return false
    return index >= dump.seqRange[0] && index <= dump.seqRange[1]
  })) && targets.speedMasters.every(({ no }) => lookup(dump, 'speedMasters', no))
}

export function inventoryRemoval(inventory, endpoint, dump) {
  if (!matchesInventory(inventory, endpoint, dump) || dump.preview !== false ||
      readProblems(dump, inventory.targets).length || !covers(inventory.targets, dump)) return []
  const { sequences, matricks, presets, speedMasters } = removableInventory(inventory).targets
  if (speedMasters.some(({ no }) => lookup(dump, 'speedMasters', no)?.refs !== 0)) return []
  const present = (kind, rows) => rows.filter((r) => same(kind, r, lookup(dump, kind, r.no)))
  // Never delete dependencies of a changed sequence or reset its masters.
  if (unowned(inventory, endpoint, dump, inventory.targets).length) return []
  const seq = present('sequences', sequences)
  const owners = new Set(seq.map(row => row.no))
  const deleting = present('presets', presets)
  if (deleting.some(({ no }) => !privatePreset(lookup(dump, 'presets', no), owners))) return []
  return [
    ...seq.map(({ no }) => `Off Sequence ${no}`),
    ...seq.map(({ no }) => `Delete Sequence ${no} /NoConfirmation`),
    ...present('matricks', matricks).map(({ no }) => `Delete MAtricks ${no} /NoConfirmation`),
    ...deleting.map(({ no }) => `Delete Preset ${no} /NoConfirmation`),
    ...present('speedMasters', speedMasters).flatMap(({ no }) => [`Label Master 3.${no} "Speed${no}"`, `Master 3.${no} At BPM 60`]),
  ]
}

export function removalComplete(inventory, endpoint, dump) {
  if (!matchesInventory(inventory, endpoint, dump) || dump.preview !== false || readProblems(dump, inventory.targets).length) return false
  const { targets } = removableInventory(inventory)
  return kinds.every((kind) => targets[kind].every(({ no }) => {
    const item = lookup(dump, kind, no)
    if (kind === 'speedMasters') return item && speedMasterUntouched(item)
    const index = kind === 'presets' ? Number(no.split('.')[1]) : no
    if (kind === 'presets' && !dump.presetPools.includes(Number(no.split('.')[0]))) return false
    return index >= dump.seqRange[0] && index <= dump.seqRange[1] && !item
  }))
}

// Compare just the affected slots. Changes in unrelated pools do not invalidate a check.
export function targetSnapshot(dump, targets) {
  const slots = kinds.map((kind) => (targets[kind] || []).map(({ no }) => {
    const row = lookup(dump, kind, no)
    return row && Object.keys(row).sort().map((key) => [key, row[key]])
  }))
  const presetRefs = (targets.presetRefs || []).map(ref => presetReferenceSnapshot(dump, ref))
  return canonical([slots, presetRefs])
}

export function inventoryRange(targets, inventory) {
  return Object.fromEntries(kinds.map((kind) => [kind, [...(targets[kind] || []),
    ...(Array.isArray(inventory?.targets?.[kind]) ? inventory.targets[kind] : []).filter((row) => row && validSlot(kind, row.no))]]))
}

// A saved profile can outlive a rebuild in another setup. Reserve affected
// slots before writing so even interrupted builds invalidate older claims.
const ledgerKey = (endpoint, show) => 'dp-build:' + JSON.stringify([endpoint, show])
const slotKeys = (targets) => kinds.flatMap((kind) => (targets[kind] || []).filter(t => !t.binding).map(({ no }) => kind + ':' + no))
function claims(storage, endpoint, show) {
  const values = JSON.parse(storage.getItem(ledgerKey(endpoint, show)) || '{}')
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('Invalid local build records.')
  return values
}

export function reserveSlots(storage, id, endpoint, show, targets) {
  const values = claims(storage, endpoint, show)
  for (const key of slotKeys(targets)) values[key] = id
  storage.setItem(ledgerKey(endpoint, show), JSON.stringify(values))
}

export function locallyOwned(storage, inventory) {
  if (!inventory) return false
  try {
    const values = claims(storage, inventory.endpoint, inventory.show)
    const keys = slotKeys(inventory.targets)
    return keys.length > 0 && keys.every((key) => values[key] === inventory.id)
  } catch { return false }
}

// A replacement confirmation allows writing. It does not prove that the older
// object is disposable. Retain its dependencies too when a sequence is shared.
export function retainedSlots(inventory, endpoint, dump, targets) {
  const prior = matchesInventory(inventory, endpoint, dump) ? inventory : null
  const retained = new Set()
  for (const kind of kinds) for (const { no, binding } of targets[kind] || []) {
    if (binding) continue
    const actual = lookup(dump, kind, no)
    if (!actual || (kind === 'speedMasters' && speedMasterUntouched(actual))) continue
    const key = kind + ':' + no
    const record = prior?.targets[kind].find((r) => r.no === no)
    if (!same(kind, record, actual) || prior?.retained?.includes(key)) retained.add(key)
  }
  if ([...retained].some((key) => key.startsWith('sequences:'))) {
    for (const key of slotKeys(targets)) if (!key.startsWith('sequences:')) retained.add(key)
  }
  return [...retained]
}

export function removableInventory(inventory) {
  if (!inventory?.retained?.length) return inventory
  const retained = new Set(inventory.retained)
  return {
    ...inventory,
    targets: Object.fromEntries(kinds.map((kind) =>
      [kind, inventory.targets[kind].filter(({ no }) => !retained.has(kind + ':' + no))])),
  }
}

const historyKey = (endpoint, show) => 'dp-receipts:' + JSON.stringify([endpoint, show])

export function buildHistory(storage, endpoint, show) {
  const entries = JSON.parse(storage.getItem(historyKey(endpoint, show)) || '[]')
  if (!Array.isArray(entries) || entries.some(r => !matchesInventory(r, endpoint, { show }))) {
    throw Error('Build history is damaged. Preserve the setup and recover the original records before programming.')
  }
  return entries
}

export function recordReceipt(storage, receipt) {
  const { endpoint, show, id } = receipt
  const kept = buildHistory(storage, endpoint, show).filter(r => r.id !== id)
  storage.setItem(historyKey(endpoint, show), JSON.stringify([receipt, ...kept]))
}

export function checkpointTargets(targets, passed) {
  const keys = new Set(passed)
  return {
    ...targets,
    sequences: targets.sequences.filter(t => keys.has('seq:' + t.no)),
    presets: targets.presets.filter(t => keys.has('def:Preset ' + t.no)),
    matricks: targets.matricks.filter(t => keys.has('def:MAtricks ' + t.no)),
  }
}

export function reusableReceipt(storage, endpoint, dump, script, targets) {
  return buildHistory(storage, endpoint, dump.show).find(r => r.protectedScript === script &&
    r.passed?.length && locallyOwned(storage, r) &&
    !inventoryProblems(r, endpoint, dump, checkpointTargets(targets, r.passed)).length)
}

// A label, setup file or receipt alone never establishes a right to replace.
// Use the last local claim for this address and compare its full saved contents.
// The desk's own token, object handle and references are checked separately.
export function replacementCandidates(storage, endpoint, dump, targets) {
  const issues = readProblems(dump, targets)
  if (issues.length) throw Error(issues[0])
  if (dump.preview !== false || !dump.show?.trim() || !dump.user || !dump.profile ||
      !Number.isSafeInteger(dump.poolNo) || dump.poolNo < 1 || !covers(targets, dump)) {
    throw Error('Read the show, data pool, programming user and all requested slots outside Preview first.')
  }
  const history = buildHistory(storage, endpoint, dump.show)
  const owners = claims(storage, endpoint, dump.show)
  const rows = []
  for (const [kind, type] of Object.entries({ sequences:'Sequence', presets:'Preset', matricks:'MAtricks' })) {
    for (const { no, label, recipe } of targets[kind]) {
      const key = kind + ':' + no
      const old = lookup(dump, kind, no)
      const id = owners[key]
      const receipt = history.find(r => r.id === id)
      const saved = receipt?.targets[kind].find(t => t.no === no)
      const part = kind === 'sequences' ? 'seq:' + no : 'def:' + type + ' ' + no
      if (!old || !saved || !receipt.passed?.includes(part) || receipt.retained?.includes(key) ||
          !/^[a-f0-9]{16}$/.test(saved.content) || !same(kind, saved, old) ||
          targets.presetRefs?.includes(String(no)) ||
          (kind === 'sequences' && (!saved.recipe?.length || !old.recipe?.length))) continue
      rows.push({ key, kind, type, no, id, content:saved.content, before:old.name + (recipe ? ' (' + old.cues + ' cues)' : ''),
        after:label, cueCount:recipe?.length })
    }
  }
  return rows
}
