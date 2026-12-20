import { readProblems } from './clobber.js'

// Only suggest destinations from the same complete read that blocked this
// build. The result is a setup edit, never evidence for a send or removal.
export function slotConflicts(show, plan, dump, targets) {
  if (readProblems(dump, targets).length || dump.preview || !dump.show?.trim()) return null
  const [first, end] = dump.seqRange
  const moves = [], switches = [], changes = {}
  let exhausted = false
  function category(mode, field, title, type, numbers, occupied, limit = 9999) {
    if (!show.exactSlots && show[mode] !== 'manual') return
    const last = Math.min(end, limit, 9999)
    const assignments = { ...show[field], ...numbers }
    const prefix = id => field === 'manualPresets' ? id.split(':')[0] + '.' : ''
    const keys = new Map(occupied.map(r => [field === 'manualPresets' ? r.pool+'.'+r.no : String(r.no), r.name]))
    const used = new Set([...keys.keys(), ...Object.entries(assignments).map(([id,no])=>prefix(id)+no)])
    if (field === 'manualPresets') for (const ref of targets.presetRefs || []) used.add(ref)
    const before = moves.length
    for (const [id,no] of Object.entries(numbers)) {
      const pool = prefix(id), address = pool+no
      if (no < first || no > last || !keys.has(address)) continue
      let next = no
      do { next = next === last ? first : next + 1 } while (next !== no && used.has(pool+next))
      if (next === no) exhausted = true
      else {
        assignments[id] = next
        used.add(pool+next)
      }
      moves.push({type, address, name:keys.get(address), to:next === no ? null : pool+next})
    }
    if (moves.length > before) {
      if (show[mode] !== 'manual') switches.push(title)
      changes[mode] = 'manual'
      changes[field] = assignments
    }
  }
  category('sequenceMode','manualSequences','Sequences','Sequence',
    Object.fromEntries(plan.slots.map(({key})=>[key,plan.sequences[key]])), dump.seq)
  if (targets.matricks.length) category('matricksMode','manualMatricks','MAtricks','MAtricks',
    plan.matricks, dump.mat, dump.matSize)
  if (targets.presets.length) {
    if (plan.presets.some(({ref})=>!dump.presetPools.includes(Number(ref.split('.')[0])))) return null
    category('presetMode','manualPresets','Presets','Preset',
      Object.fromEntries(plan.presets.map(({id,ref})=>[id, Number(ref.split('.')[1])])), dump.presets)
  }
  return moves.length ? {moves, switches, changes:exhausted ? null : changes} : null
}
