import { COLOUR_POOL, MOVEMENT_POOL } from './looks.js'

function preset(name, colour, movement, symmetry, level, hold, focal) {
  return Object.freeze({ version:1, name, colour, movement, symmetry, level, hold, focal })
}
export const directions = Object.freeze([
  preset('Architectural','cold-split','square','wings2',95,1,'Backlight'),
  preset('Cinematic','deep-blue','drift','unison',55,3,'Artist'),
  preset('Minimal','amber','tilt','unison',35,4,'Artist'),
  preset('Underground','uv','nod','reverse',65,2,'Floor'),
  preset('Luxury','gold-purple','sway','wings2',50,3,'Artist'),
  preset('Festival','magenta-cyan','circle','spread',100,1,'Stage'),
  preset('Industrial','cold-split','snap','reverse',85,2,'Floor'),
  preset('Organic','mint-pink','drift','spread',60,2,'Stage'),
  preset('Disco','synthwave','figure8','spread',90,1,'Stage'),
])
export const symmetries = ['spread','reverse','unison','wings2']
export const focalAreas = ['Artist','Stage','Backlight','Floor']

export function normalizeDirection(d) {
  if (d?.version !== 1 || typeof d.name !== 'string' ||
      !COLOUR_POOL.some(c => c.id === d.colour) || !MOVEMENT_POOL.some(m => m.id === d.movement) ||
      !symmetries.includes(d.symmetry) || !focalAreas.includes(d.focal)) return null
  return preset(d.name.slice(0,48), d.colour, d.movement, d.symmetry,
    Number.isFinite(d.level) ? Math.min(100, Math.max(0, d.level)) : 70,
    [1,2,3,4].includes(d.hold) ? d.hold : 1, d.focal)
}

// The motif uses existing cue ids. Group selection stays with the built recipes.
export function directPicture(layers, direction, built, variant) {
  if (!direction) return variant
  layers.colour = direction.colour
  if (layers.movement) layers.movement.form = direction.movement
  return built?.includes(direction.symmetry) ? direction.symmetry : variant
}

export const neutral = Object.freeze({ energy:50, density:50, movement:50, contrast:50, variation:50 })
export function trims(current, patch) {
  return Object.freeze(Object.fromEntries(Object.keys(neutral).map(key => [key,
    Number.isFinite(patch?.[key]) ? Math.min(100, Math.max(0, Math.round(patch[key]))) : current[key]])))
}

// At most five level updates per second. Structural changes wait for a section
// or a fresh musical variant. No smoothing state is serialized.
export function resolveTrims(previous, target, time, section, variant) {
  if (!previous) return { values:target, time, section, variant }
  const elapsed = time - previous.time
  const boundary = section !== previous.section || variant !== previous.variant
  if (!boundary && elapsed >= 0 && elapsed < 200) return previous
  const step = elapsed < 0 ? 0 : Math.floor(elapsed / 200) * 15
  const values = { ...previous.values }
  for (const key of ['energy','movement','contrast']) {
    const delta = target[key] - values[key]
    values[key] += Math.sign(delta) * Math.min(step, Math.abs(delta))
  }
  if (boundary) {
    values.variation = target.variation
    values.density = target.density
  }
  return { values, time:step || elapsed < 0 ? time : previous.time, section, variant }
}
