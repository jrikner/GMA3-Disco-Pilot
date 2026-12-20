import { remainingTargets } from './buildParts.js'
import { buildRecipePlan } from './showPlan.js'
import { groupProblem, verificationTargets } from './programGuard.js'
import { checkTargets, readProblems, speedMasterUntouched } from './clobber.js'
import { recipeProblem } from './recipePolicy.js'
import { slotConflicts } from './slotConflicts.js'

// Keep each pool independent. A busy MAtrick must not move free sequences or presets.
// Never infer that an unscanned address is empty.
export function allocateBuild(session, dump, reuse) {
  const plan = buildRecipePlan(session)
  const targets = verificationTargets(plan)
  const invalid = recipeProblem(plan) || readProblems(dump, targets)[0] || groupProblem(plan, session, dump)
  if (invalid) throw Error(invalid)
  if (dump.preview !== false || !dump.show?.trim()) throw Error('Confirm the active show and leave Preview before building.')
  if (reuse) {
    const result = checkTargets(dump, remainingTargets(targets,new Set(reuse.passed)))
    if (result.status !== 'passed') throw Error('Interrupted build has conflicts. ' + result.problems.join(' ') + ' Choose a different start.')
    return { changes:{}, targets, result, moves:[], reuse }
  }
  const [first, last] = dump.seqRange
  const moves = []
  const exact = session.show?.exactSlots === true
  const manual = session.show?.sequenceMode === 'manual'
  const manualMatricks = session.show?.matricksMode === 'manual'
  const manualPresets = session.show?.presetMode === 'manual'
  if (exact || manual || manualMatricks || manualPresets) {
    // Speed masters have a separate, explicit shared/automatic choice below.
    const pinned = exact ? { ...targets, speedMasters: [] } : {
      sequences:manual ? targets.sequences : [], matricks:manualMatricks ? targets.matricks : [],
      presets:manualPresets ? targets.presets : [], speedMasters:[] }
    const checked = checkTargets(dump, pinned)
    if (checked.status !== 'passed') {
      const count = checked.problems.length
      const error = Error(checked.problems[0] + (count > 1 ? ' And ' + (count - 1) + ' more conflicts.' : '') +
        (exact ? ' Change the start or choose Find free slots.' : ' Change that number or switch its pool to Auto.'))
      if (checked.status === 'failed') error.conflicts = slotConflicts(session.show, plan, dump, targets)
      throw error
    }
  }
  function block(kind, start, offsets, used, limit = 9999) {
    const end = Math.min(last, limit) - Math.max(...offsets)
    for (let n = Math.max(first, start); n <= end; n++) {
      if (offsets.some(i => used.has(n + i))) continue
      if (n !== start) moves.push(`${kind} ${start} → ${n}`)
      return n
    }
    throw Error(`No free ${kind} block at or after ${start} in the checked range. Choose another start and check again.`)
  }
  const changes = { presetStarts: { ...session.show?.presetStarts } }
  if (manual) {
    changes.manualSequences = { ...session.show.manualSequences }
    for (const {key} of plan.slots) changes.manualSequences[key] = plan.sequences[key]
  } else {
    const sequenceSlots = {}
    let nextSequence = plan.seqStart
    const occupied = new Set(dump.seqUsed)
    for (const {key} of plan.slots) {
      sequenceSlots[key] = exact ? plan.sequences[key] : block('sequence ' + key, nextSequence, [0], occupied)
      nextSequence = sequenceSlots[key] + 1
    }
    changes.seqStart = Object.values(sequenceSlots)[0]
    changes.sequenceSlots = sequenceSlots
  }
  if (manualMatricks) {
    changes.manualMatricks = { ...session.show.manualMatricks, ...plan.matricks }
  } else if (targets.matricks.length) {
    changes.matricksSlots = {}
    const used = new Set(dump.mat.map(m => m.no))
    const limit = Math.min(dump.matSize, last)
    // Keep every available requested number before allocating replacements.
    for (const [id, n] of Object.entries(plan.matricks)) {
      if (n >= first && n <= limit && !used.has(n)) {
        changes.matricksSlots[id] = n
        used.add(n)
      }
    }
    for (const [id, n] of Object.entries(plan.matricks)) {
      if (changes.matricksSlots[id]) continue
      const slot = block('MAtricks', n, [0], used, limit)
      changes.matricksSlots[id] = slot
      used.add(slot)
    }
  }
  const pools = new Map()
  if (manualPresets) {
    changes.manualPresets = { ...session.show.manualPresets }
    for (const {id,ref} of plan.presets) changes.manualPresets[id] = Number(ref.split('.')[1])
  } else for (const { no } of targets.presets) {
    const [pool, n] = no.split('.').map(Number)
    if (!pools.has(pool)) pools.set(pool, [])
    pools.get(pool).push(n)
  }
  for (const [pool, numbers] of pools) {
    const used = new Set(dump.presets.filter(p => p.pool === pool).map(p => p.no))
    const start = Math.min(...numbers)
    changes.presetStarts[pool] = block(`preset pool ${pool}`, start, numbers.map(n => n - start), used)
  }
  const free = new Set(dump.speed.filter(speedMasterUntouched).map(m => m.no).filter(n => n <= 16))
  const wanted = Object.entries(plan.speedMasters)
  for (const [role, no] of wanted) if (plan.masterBindings?.[role]) {
    const binding = plan.masterBindings[role]
    if (binding.no !== no || dump.speed.find(m => m.no === no)?.name !== binding.name)
      throw Error(`Speed master ${no} changed or is missing. Choose it again before building.`)
    free.delete(no)
    changes[role + 'SpeedMaster'] = no
  }
  for (const [role, no] of wanted) if (free.delete(no)) changes[role + 'SpeedMaster'] = no
  for (const [role, no] of wanted) {
    if (changes[role + 'SpeedMaster']) continue
    const next = [...free].sort((a,b) => a - b)
    const n = next.find(n => n > no) ?? next[0]
    if (!n) throw Error('Two unused speed masters are required. No free pair was found.')
    free.delete(n)
    changes[role + 'SpeedMaster'] = n
    moves.push(`${role} speed master ${no} → ${n}`)
  }
  const next = { ...session, show: { ...session.show, ...changes } }
  const updated = buildRecipePlan(next)
  if ((manual || exact) && Object.keys(plan.sequences).some(k => plan.sequences[k] !== updated.sequences[k])) {
    throw Error('The active sequences changed. Review the numbers and check again.')
  }
  if (((exact || manualMatricks) && Object.keys(plan.matricks).some(k => plan.matricks[k] !== updated.matricks[k])) ||
      ((exact || manualPresets) && (plan.presets.length !== updated.presets.length ||
        plan.presets.some(({id,ref},i) => updated.presets[i].id !== id || updated.presets[i].ref !== ref)))) {
    throw Error('The requested destinations changed. Review the numbers and check again.')
  }
  const problem = recipeProblem(updated) || groupProblem(updated, next, dump)
  if (problem) throw Error(problem)
  const allocated = verificationTargets(updated)
  const result = checkTargets(dump, allocated)
  if (result.status !== 'passed') throw Error(result.problems.join(' '))
  return { changes, targets: allocated, result, moves }
}
