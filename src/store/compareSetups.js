import { references, setupCalibration } from '../engine/calibration.js'

// Validate the parts rendered by comparison, setup and the playback pads
// before replacing the active show. Omitted legacy fields get defaults.
export function validSetup(session) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value)
  const colour = c => record(c) && typeof c.label === 'string' && [c.h, c.s, c.l].every(Number.isFinite)
  const optionalList = (list, test) => list === undefined || (Array.isArray(list) && list.every(test))
  return Boolean(record(session) && (session.name == null || typeof session.name === 'string') &&
    Array.isArray(session.fixtureGroups) && session.fixtureGroups.every(g => record(g) &&
      (g.maGroupName == null || ['string','number'].includes(typeof g.maGroupName))) &&
    optionalList(session.avoidColors, colour) && optionalList(session.emphasizeColors, colour) &&
    optionalList(session.tonightContexts, v => typeof v === 'string'))
}

function describeCalibration(session) {
  const saved = setupCalibration(session)
  if (!saved) return session.calibration ? 'Inactive · review rig' : 'Default'
  return saved.points.map((p, i) => p && `${references[i].name} ${p.size}% / ${p.rate}× / ${p.depth}%`)
    .filter(Boolean).join(' · ')
}

// Display exactly which sections changed without rendering raw command overrides.
export function compareSetups(a, b) {
  const rows = []
  function compare(label, left, right) {
    if (JSON.stringify(left) === JSON.stringify(right)) return
    const render = value => {
      if (value == null) return '—'
      if (Array.isArray(value)) return value.map(v => v?.maGroupName ?? v?.label ?? String(v)).join(', ') || 'None'
      if (typeof value === 'object') return Object.keys(value).length + ' entries'
      return String(value)
    }
    const l = render(left)
    const r = render(right)
    rows.push([label, l, l === r ? r + ' (different values)' : r])
  }
  compare('Performance type', a.performance?.type ?? 'classic', b.performance?.type ?? 'classic')
  compare('Calibration · size / speed / depth', describeCalibration(a), describeCalibration(b))
  compare('Direction', a.performance?.direction?.name, b.performance?.direction?.name)
  compare('Motifs', Array.isArray(a.performance?.motifs) ? a.performance.motifs.map(m => m?.name ?? '') : [], Array.isArray(b.performance?.motifs) ? b.performance.motifs.map(m => m?.name ?? '') : [])
  compare('Restraint', a.performance?.restraint ?? 'off', b.performance?.restraint ?? 'off')
  for (const [key, label] of Object.entries({
    name: 'Name', fixtureGroups: 'Groups', tonightContexts: 'Genres',
    avoidColors: 'Excluded colours', emphasizeColors: 'Preferred colours', performance: 'Performance',
    builtLibrary: 'Built library', buildInventory: 'Build record', layoutInventory: 'Layout record',
  })) compare(label, a[key], b[key])
  for (const key of new Set([...Object.keys(a.show ?? {}), ...Object.keys(b.show ?? {})])) {
    compare(key.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()), a.show?.[key], b.show?.[key])
  }
  return rows.length ? rows : [['No changes', 'Same', 'Same']]
}
