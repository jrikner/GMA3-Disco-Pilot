import { patchKey } from '../fixtures/routes.js'
// Nominal inputs to the layered show. A rate of 1 is one movement master
// beat per bar. These are reference levels, independent of song sections.
export const references = [
  { name: 'Subtle', size: 40, rate: 0.5, depth: 40 },
  { name: 'Groove', size: 60, rate: 1, depth: 60 },
  { name: 'Peak', size: 100, rate: 2, depth: 100 },
]
const keys = ['size', 'rate', 'depth']
const limits = { size: [1, 100], depth: [1, 100], rate: [0.125, 4] }

// A replacement rig inside a setup needs its own review. Never share a
// global profile by name, or treat a matching rig as console verification.
export function rigKey(session) {
  const groups = (session.fixtureGroups ?? []).filter(g => String(g?.maGroupName ?? '').trim())
    .map(g => [String(g.maGroupName).trim(), g.id, g.fixtureType, g.attributes, g.permissions, g.memberChoices, g.profile, patchKey(g)])
  return JSON.stringify([session.buildInventory?.show ?? null, groups])
}

// Only explicitly chosen points travel with a setup. Reject corrupt or
// descending curves as a unit instead of guessing at the operator's intent.
export function normalizeCalibration(value) {
  if (value?.version !== 1 || typeof value.rig !== 'string' ||
      !Array.isArray(value.points) || value.points.length !== references.length) return null
  let previous = null
  const points = []
  for (const point of value.points) {
    if (point === null) { points.push(null); continue }
    const clean = {}
    for (const key of keys) {
      const n = point?.[key]
      const [min, max] = limits[key]
      if (!Number.isFinite(n) || n < min || n > max || (previous && n < previous[key])) return null
      clean[key] = n
    }
    previous = Object.freeze(clean)
    points.push(previous)
  }
  return previous && Object.freeze({ version: 1, rig: value.rig, points: Object.freeze(points) })
}

export function setupCalibration(session) {
  const saved = normalizeCalibration(session.calibration)
  return saved && saved.rig === rigKey(session) ? saved : null
}

// Piecewise linear through the origin and taught points. Without a taught
// peak, converge to the normal maximum, never below a raised earlier point.
export function calibratedValue(points, key, input) {
  if (!input || !points) return input
  let x = 0, y = 0
  for (let i = 0; i < references.length; i++) {
    const nextX = references[i][key]
    if (!points[i] && i < references.length - 1) continue
    const nextY = points[i]?.[key] ?? Math.max(y, nextX)
    if (input <= nextX) {
      const result = y + (nextY - y) * (input - x) / (nextX - x)
      // An estimate must itself be a valid teachable point, even when
      // the operator has set Peak to the smallest possible value.
      return Math.max(limits[key][0], key === 'rate' ? Math.round(result * 1000) / 1000 : Math.round(result))
    }
    x = nextX
    y = nextY
  }
  return y
}

export function referenceValues(points, index) {
  return Object.fromEntries(keys.map(key => [key, calibratedValue(points, key, references[index][key])]))
}

export function adjustmentRange(points, index, key) {
  const [min, max] = limits[key]
  return [points.slice(0, index).findLast(Boolean)?.[key] ?? min,
    points.slice(index + 1).find(Boolean)?.[key] ?? max]
}

// Called only on fresh layered decisions, before performance trims, ceilings,
// holds and mutes. The shared beat master, strobe and breakdown stay untouched.
export function calibrateLayers(layers, calibration, plan) {
  const points = calibration?.points
  if (!points) return
  if (layers.movement && plan.sequences.movement != null) {
    layers.movement.size = calibratedValue(points, 'size', layers.movement.size)
    layers.movement.rate = calibratedValue(points, 'rate', layers.movement.rate)
  }
  if (layers.dimmer && plan.sequences.dimmer != null) {
    layers.dimmer.intensity = calibratedValue(points, 'depth', layers.dimmer.intensity)
  }
}
