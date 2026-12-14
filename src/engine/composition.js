import { BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MOVEMENT_POOL } from './looks.js'
import { colourEntryColors, colourIndex, NAMED_COLORS, nearestNamedColor } from '../ma3/showPlan.js'

export const PALETTES = {
  Complementary: ['blue', 'orange', 'cyan'],
  Analogous: ['purple', 'blue', 'magenta'],
  Ember: ['orange', 'red', 'yellow'],
  Glacier: ['cyan', 'blue', 'purple'],
  'Warm to cool': ['orange', 'magenta', 'blue'],
}
export const PIGMENTS = NAMED_COLORS.filter(c => c.key !== 'white')
const family = (value, fallback) => typeof value === 'string' && Object.hasOwn(PALETTES, value) ? value : fallback

// Stage proposals have no cue address. Existing recipes select fixed groups at Build.
export const ROLES = [
  'front', 'midstage', 'backlight', 'left', 'centre', 'right', 'high', 'medium', 'floor',
  'audience', 'scenic', 'artist key', 'decorative', 'practical', 'special effects',
]
export const PICTURES = ['Portrait', 'Silhouette', 'Horizontal reveal', 'Tunnel', 'Floor to air', 'Foreground / background', 'DJ frame']
const clamp = (n, low, high, fallback) => Number.isFinite(n) ? Math.min(high, Math.max(low, Math.round(n))) : fallback
const tags = (pool, values) => pool.filter(tag => Array.isArray(values) && values.includes(tag))

export function normalizeStage(value) {
  const groups = Object.entries(value?.groups ?? {}).filter(([name, v]) => name.trim() && v && typeof v === 'object')
  return {
    palette: family(value?.palette, 'Complementary'),
    audience: family(value?.audience, 'Glacier'),
    excluded: tags(PIGMENTS.map(c => c.key), value?.excluded),
    saturation: clamp(value?.saturation, 1, 100, 100),
    noRainbow: value?.noRainbow !== false,
    picture: PICTURES.includes(value?.picture) ? value.picture : PICTURES[0],
    hero: typeof value?.hero === 'string' ? value.hero : '',
    groups: Object.fromEntries(groups.map(([key, v]) => [key, {
      roles: tags(ROLES, v.roles),
      position: Number.isFinite(v.position?.x) && Number.isFinite(v.position?.y)
        ? { x: clamp(v.position.x, 0, 100, 50), y: clamp(v.position.y, 0, 100, 50) } : null,
      weight: clamp(v.weight, 1, 100, 1),
    }])),
  }
}

function matches(group, tag) {
  if (group.roles.includes(tag)) return true
  const side = ['left', 'centre', 'right']
  if (!group.position || !side.includes(tag) || group.roles.some(role => side.includes(role))) return false
  return side[Math.min(2, Math.floor(group.position.x * 3 / 100))] === tag
}

function shape(picture, eligible, second) {
  const tagged = tag => eligible.filter(g => matches(g, tag))
  const pair = (a, b) => {
    const left = tagged(a)
    const right = tagged(b)
    if (!left.length || !right.length || new Set([...left, ...right]).size < 2) return []
    return second ? right : left
  }
  switch (picture) {
    case 'Silhouette': return tagged('backlight')
    case 'Horizontal reveal': return pair('left', 'right')
    case 'Floor to air': return pair('floor', 'high')
    case 'Foreground / background': return pair('front', 'backlight')
    case 'Tunnel': {
      const movers = eligible.filter(g => g.attributes.pt)
      return movers.length >= 2 ? movers : []
    }
    case 'DJ frame': {
      const sides = eligible.filter(g => matches(g, 'left') || matches(g, 'right'))
      return pair('left', 'right').length ? sides : []
    }
    default: return eligible
  }
}

export function resolveComposition(session, value, { second = false, blackout = false } = {}) {
  const stage = normalizeStage(value)
  const seen = new Set()
  const groups = []
  const notes = []
  for (const fixture of session?.fixtureGroups ?? []) {
    const name = String(fixture?.maGroupName ?? '').trim()
    if (!name) continue
    if (seen.has(name)) {
      notes.push('Duplicate group ' + name + ' shown once')
      continue
    }
    seen.add(name)
    const data = Object.hasOwn(stage.groups, name) ? stage.groups[name] : { roles: [], position: null, weight: 1 }
    const blocked = data.roles.some(role => ['audience', 'special effects'].includes(role))
    const protectedKey = data.roles.includes('artist key')
    if (blocked && protectedKey) notes.push(name + ' held — artist key conflicts with restricted role')
    groups.push({ ...data, name, attributes: fixture.attributes ?? {}, blocked, protectedKey, part: blocked ? 'Held' : 'Space' })
  }
  const eligible = groups.filter(g => !g.blocked)
  let picture = stage.picture
  if (picture === 'Silhouette' && eligible.some(g => g.protectedKey)) {
    notes.push('Artist key protected — silhouette replaced by portrait')
    picture = 'Portrait'
  }
  let candidates = shape(picture, eligible, second)
  if (eligible.length && !candidates.length) {
    notes.push(picture + (picture === 'Tunnel' ? ' needs two movers' : ' needs matching stage roles') + ' — using portrait')
    picture = 'Portrait'
    candidates = eligible
  }
  const hero = candidates.find(g => g.name === stage.hero) ?? candidates.find(g => g.protectedKey) ?? candidates[0]
  if (stage.hero && hero?.name !== stage.hero) notes.push('Requested hero unavailable in this picture')
  if (hero) {
    hero.part = 'Hero'
    const budget = picture === 'Portrait' ? Math.min(3, Math.ceil(eligible.length * 0.6)) : candidates.length
    for (const g of candidates.filter(g => g !== hero).slice(0, budget - 1)) g.part = 'Support'
    for (const g of eligible) if (g.protectedKey && g !== hero) g.part = 'Key'
  } else notes.push('Hold — no eligible stage groups')
  if (blackout) for (const g of groups) g.part = 'Off'
  return { picture: blackout ? 'Blackout' : hero ? picture : 'Hold', groups, notes, requiresRebuild: true }
}

// Keep an available transition colour. Use the same family until deliberately changed.
function swatches(stage, name, second, previous) {
  const keys = [...PALETTES[name]]
  if (name === 'Warm to cool' && second) keys.reverse()
  if (!stage.noRainbow) for (const c of PIGMENTS) if (!keys.includes(c.key)) keys.push(c.key)
  const legal = keys.filter(key => !stage.excluded.includes(key))
  if (legal.includes(previous) && !legal.slice(0, 2).includes(previous)) {
    legal.splice(legal.indexOf(previous), 1)
    legal.splice(1, 0, previous)
  }
  return legal.map(key => PIGMENTS.find(c => c.key === key))
}

function allocate(groups, colours) {
  const assignments = new Map()
  if (!colours.length) return assignments
  const sorted = [...groups].sort((a, b) => b.weight - a.weight || Number(b.part === 'Hero') - Number(a.part === 'Hero'))
  const total = sorted.reduce((sum, group) => sum + group.weight, 0)
  const remaining = [0.6, 0.3, 0.1].map(f => total * f)
  let accent = 2
  for (const [i, group] of sorted.entries()) {
    // Reserve at least one group per available role, then fill the largest deficit.
    const count = Math.min(3, colours.length, sorted.length)
    const role = i < count ? i : remaining.indexOf(Math.max(...remaining.slice(0, count)))
    remaining[role] -= group.weight
    const index = role === 2 ? 2 + (accent++ - 2) % (colours.length - 2) : role
    assignments.set(group, { colour: colours[index], role: ['Dominant', 'Supporting', 'Accent'][role] })
  }
  return assignments
}

export function resolvePalette(session, value, composition, { second = false, previous } = {}) {
  const stage = normalizeStage(value)
  const colours = swatches(stage, stage.palette, second, previous?.dominant)
  const audience = swatches(stage, stage.audience, second, previous?.audienceDominant)
  const eligible = composition.groups.filter(g => ['Hero', 'Support'].includes(g.part) && !g.protectedKey &&
    (g.attributes.rgb || g.attributes.colorWheel))
  const planned = allocate(eligible, colours)
  const mapped = PIGMENTS.filter(c => !stage.excluded.includes(c.key) && c.s <= stage.saturation &&
    (!stage.noRainbow || colours.some(other => other.key === c.key)) &&
    /^4\.[1-9]\d*$/.test(String(session?.show?.colorPresets?.[c.key] ?? '').trim()))
  const groups = composition.groups.map(g => {
    if (g.protectedKey || !['Hero', 'Support'].includes(g.part)) {
      return { ...g, reason: g.protectedKey ? 'Preserve skin tone' : g.part }
    }
    const plan = planned.get(g)
    if (!plan) return { ...g, reason: colours.length ? 'Hold · no colour' : 'Hold · palette excluded' }
    const preset = session?.show?.colorMode === 'presets' || !g.attributes.rgb
    if (preset && !mapped.length) return { ...g, reason: 'Hold · no legal mapped preset' }
    const colour = preset ? nearestNamedColor(plan.colour, mapped) : { ...plan.colour, s: stage.saturation }
    const substitution = colour.key === plan.colour.key ? '' : plan.colour.key + ' → '
    return { ...g, colour, reason: plan.role + ' · ' + substitution + colour.key + (preset ? ' (preset)' : '') }
  })
  return {
    groups, dominant: colours[0]?.key, audienceDominant: audience[0]?.key,
    audience: audience.map(c => ({ ...c, s: stage.saturation })),
    accent: colours[2]?.key,
  }
}

function sample(entry, key, phase, fallback) {
  if (!entry?.steps) return entry?.values?.[key] ?? fallback
  const p = ((phase + (entry.phase?.[key] ?? 0) / 360) % 1) * entry.steps.length
  const i = Math.floor(p)
  const a = entry.steps[i][key] ?? fallback
  const b = entry.steps[(i + 1) % entry.steps.length][key] ?? fallback
  return a + (b - a) * (1 - Math.cos((p - i) * Math.PI)) / 2
}

// Pure snapshot of a read-only layer decision. Never fill gaps in the stage map.
export function rehearsalScene(session, stage, layers, { proposal = false, blackout = false } = {}) {
  const composition = resolveComposition(session, stage, { blackout })
  const groups = proposal ? resolvePalette(session, stage, composition).groups : composition.groups
  const entry = COLOUR_POOL.find(c => c.id === layers?.colour)
  const colours = entry ? colourEntryColors(entry, session) : []
  const colourGroups = groups.filter(g => g.attributes.rgb || g.attributes.colorWheel)
  const movers = MOVEMENT_POOL.find(m => m.id === layers?.movement?.form)
  const dimmer = DIMMER_POOL.find(d => d.id === layers?.dimmer?.effect)
  const beam = BEAM_POOL.find(b => b.id === layers?.beam)
  const presetMode = session?.show?.colorMode === 'presets'
  const mapped = NAMED_COLORS.filter(c => String(session?.show?.colorPresets?.[c.key] ?? '').trim())
  const points = []
  for (const g of groups) {
    if (!g.position) continue
    const index = colourGroups.indexOf(g)
    let colour = g.colour
    if (!proposal && index >= 0 && colours.length) {
      const target = colours[colourIndex(entry.layout, index, colourGroups.length, colours.length)]
      colour = presetMode ? (mapped.length ? nearestNamedColor(target, mapped) : null) : g.attributes.rgb ? target : null
    }
    const active = !blackout && (proposal ? ['Hero', 'Support', 'Key'].includes(g.part) : Boolean(layers))
    const z = g.roles.includes('floor') ? 3 : g.roles.includes('high') ? 85 : 46
    points.push({ name: g.name, ...g.position, z, colour, active, attributes: g.attributes })
  }
  return {
    points: points.sort((a, b) => a.y - b.y), unknown: groups.length - points.length,
    label: proposal ? composition.picture + ' proposal' : entry?.label ?? 'Colour unknown',
    movers, dimmer, beam, size: clamp(layers?.movement?.size, 0, 100, 100),
    intensity: clamp(layers?.dimmer?.intensity, 0, 100, 100),
  }
}

export function sampleBeam(scene, point, phase) {
  const movement = point.attributes.pt ? scene.movers : null
  const pan = sample(movement, 'Pan', phase, 0) * scene.size / 100
  const tilt = sample(movement, 'Tilt', phase, 0) * scene.size / 100
  const zoom = point.attributes.zoom ? sample(scene.beam, 'Zoom', phase, 25) : 25
  const iris = point.attributes.iris ? sample(scene.beam, 'Iris', phase, 100) : 100
  const dim = sample(scene.dimmer, 'Dimmer', phase, 100)
  return {
    x: point.x + pan, y: 58 + tilt, z: point.z < 5 ? 66 : 0,
    radius: (5 + zoom / 3) * Math.sqrt(iris / 100),
    level: point.active ? 1 - (1 - dim / 100) * scene.intensity / 100 : 0,
  }
}
