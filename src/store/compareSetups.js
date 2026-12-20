import { normalizeSetup } from './validateSetup.js'
import { references, setupCalibration } from '../engine/calibration.js'

// Validate the parts rendered by comparison, setup and the playback pads
// before replacing the active show. Omitted legacy fields get defaults.
export function validSetup(session) {
  try { normalizeSetup(session); return true } catch { return false }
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
    if ((left && typeof left === 'object') || (right && typeof right === 'object')) {
      for (const key of new Set([...Object.keys(left??{}),...Object.keys(right??{})])) {
        if (key === 'protectedScript') {
          if (left?.[key]!==right?.[key]) rows.push([label+' · recipe program',left?.[key]?'Stored':'Missing',right?.[key]?'Different':'Missing'])
          continue
        }
        compare(label+' · '+key,left?.[key],right?.[key])
      }
      return
    }
    const render = value => {
      if (value == null) return '—'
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
    builtAt:'Build time',layoutHistory:'Layout history',calibration:'Calibration',builtLibrary: 'Built library', buildInventory: 'Build record', layoutInventory: 'Layout record',
  })) compare(label, a[key], b[key])
  for (const key of new Set([...Object.keys(a.show ?? {}), ...Object.keys(b.show ?? {})])) {
    compare(key.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()), a.show?.[key], b.show?.[key])
  }
  if (JSON.stringify(a.actions)!==JSON.stringify(b.actions)) rows.push(['Legacy actions','Review required','Will be removed on load'])
  return rows.length ? rows : [['No changes', 'Same', 'Same']]
}
