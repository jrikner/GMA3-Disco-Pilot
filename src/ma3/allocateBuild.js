import { buildRecipePlan } from './showPlan.js'
import { groupProblem, verificationTargets } from './programGuard.js'
import { checkTargets, readProblems, speedMasterUntouched } from './clobber.js'
import { recipeProblem } from './recipePolicy.js'

// Keep each pool independent. A busy MAtrick must not move free sequences or presets.
// Never infer that an unscanned address is empty.
export function allocateBuild(session, dump) {
  const plan = buildRecipePlan(session)
  const targets = verificationTargets(plan)
  const invalid = recipeProblem(plan) || readProblems(dump, targets)[0] || groupProblem(plan, session, dump)
  if (invalid) throw Error(invalid)
  if (dump.preview !== false || !dump.show?.trim()) throw Error('Confirm the active show and leave Preview before building.')
  const [first, last] = dump.seqRange
  const moves = []
  function block(kind, start, offsets, used, limit = 9999) {
    const end = Math.min(last, limit) - Math.max(...offsets)
    for (let n = Math.max(first, start); n <= end; n++) {
      if (offsets.some(i => used.has(n + i))) continue
      if (n !== start) moves.push(`${kind} ${start} → ${n}`)
      return n
    }
    throw Error(`No free ${kind} block at or after ${start} in the checked range. Choose another start and check again.`)
  }
  const seqStart = block('sequence', plan.seqStart, plan.slots.map(s => s.offset), new Set(dump.seqUsed))
  const changes = { seqStart, presetStarts: {}, matricksSlots: {} }
  if (targets.matricks.length) {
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
  for (const { no } of targets.presets) {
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
  const problem = recipeProblem(updated) || groupProblem(updated, next, dump)
  if (problem) throw Error(problem)
  const allocated = verificationTargets(updated)
  const result = checkTargets(dump, allocated)
  if (result.status !== 'passed') throw Error(result.problems.join(' '))
  return { changes, targets: allocated, result, moves }
}
