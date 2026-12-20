import { assignWada, wadaChoices } from '../profiles/wada.js'
import { buildCueFriendlyPalette } from '../profiles/paletteAdapter.js'

/** Named colours the operator can map to their own colour presets. */
export const NAMED_COLORS = [
  { key: 'red', label: 'Red', h: 0, s: 100, l: 50 },
  { key: 'orange', label: 'Orange / Amber', h: 30, s: 100, l: 50 },
  { key: 'yellow', label: 'Yellow', h: 55, s: 100, l: 50 },
  { key: 'green', label: 'Green', h: 120, s: 100, l: 45 },
  { key: 'cyan', label: 'Cyan', h: 185, s: 100, l: 50 },
  { key: 'blue', label: 'Blue', h: 230, s: 100, l: 50 },
  { key: 'purple', label: 'Purple', h: 275, s: 100, l: 50 },
  { key: 'magenta', label: 'Magenta / Pink', h: 315, s: 100, l: 55 },
  { key: 'white', label: 'White', h: 0, s: 0, l: 100 },
]

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

export function nearestNamedColor(color, available = NAMED_COLORS) {
  const pool = available.length ? available : NAMED_COLORS
  const white = pool.find((c) => c.key === 'white')
  if ((color.s ?? 100) < 25 && white) return white
  const chromatic = pool.filter((c) => c.key !== 'white')
  if (!chromatic.length) return pool[0]
  return chromatic.reduce((best, candidate) => (
    hueDistance(candidate.h, color.h) < hueDistance(best.h, color.h) ? candidate : best
  ))
}

export function allowedColour(c,session) {
  return !(session.avoidColors||[]).some(a=> (a.s<25 || c.s<25) ? a.s<25 && c.s<25 : hueDistance(c.h,a.h)<30)
}

export const PALETTES = {
  Complementary: ['blue', 'orange', 'cyan'],
  Analogous: ['purple', 'blue', 'magenta'],
  Ember: ['orange', 'red', 'yellow'],
  Glacier: ['cyan', 'blue', 'purple'],
  'Warm to cool': ['orange', 'magenta', 'blue'],
}

// Older setups may contain a Wada selection that the stage map had disabled.
// Keep their compiled output stable until the operator explicitly opts back in.
export function wadaEnabled(show) {
  return show?.wada?.enabled === true && (show.stageProgram == null || show.wada.useWithStage === true)
}

const books = new WeakMap()

// A new setup edit creates a new session object. Share its resolved palette
// across the recipe compiler, the operator preview and look auditions.
export function wadaPlan(session) {
  const show = session.show
  if (!wadaEnabled(show)) return null
  if (!books.has(session)) {
    const stage = show.stageProgram
    const cap = Number.isFinite(stage?.saturation) ? Math.min(100,Math.max(1,Math.round(stage.saturation))) : 100
    const excluded = new Set(stage?.excluded || [])
    const family = Object.hasOwn(PALETTES, stage?.palette) ? PALETTES[stage.palette] : PALETTES.Complementary
    const mapped = NAMED_COLORS.filter(c => allowedColour(c,session) && /^4\.[1-9]\d*$/.test(String(show.colorPresets?.[c.key] ?? '').trim()) &&
      (!stage || (c.key !== 'white' && !excluded.has(c.key) && c.s <= cap &&
        (stage.noRainbow === false || family.includes(c.key)))))
    const choices = wadaChoices(session, c => {
      if (stage && excluded.has(nearestNamedColor(c).key)) return null
      if (show.colorMode === 'presets') return mapped.length ? nearestNamedColor(c, mapped) : null
      if (stage && c.s > cap) return { h:c.h, s:cap, l:c.l }
      return c
    })
    books.set(session, { slots:assignWada(session, choices), choices })
  }
  return books.get(session)
}

/** The colours a genre cycles through, darkest "mood" entries dropped. */
export function genrePalette(genre, session = {}) {
  const palette = buildCueFriendlyPalette(genre, {
    avoidColors: session.avoidColors || [],
    emphasizeColors: session.emphasizeColors || [],
    maxColors: 4,
  })
  const lit = palette.filter((c) => c.l >= 25)
  const safe=(lit.length ? lit : palette).filter(c=>allowedColour(c,session))
  return safe.length?safe:NAMED_COLORS.filter(c=>allowedColour(c,session)).slice(0,1)
}

/** Colours of a COLOUR_POOL entry: its own, or its genre's palette rotated. */
export function colourEntryColors(entry, session = {}) {
  const slot = wadaPlan(session)?.slots[entry.id]
  if (slot) return slot.colors
  if (entry.colors) {
    const safe=entry.colors.filter(c=>allowedColour(c,session))
    return safe.length ? safe : NAMED_COLORS.filter(c=>allowedColour(c,session)).slice(0,1)
  }
  const palette = genrePalette(entry.from.genre, session)
  return palette.map((_, i) => palette[(i + entry.from.rotate) % palette.length])
}

/** Which of n colours group i of `count` takes: alternate, in blocks, or from the centre outward. */
export function colourIndex(layout, i, count, n, offset = 0) {
  if (layout === 'blocks') return Math.floor((i * n) / count) % n
  if (layout === 'centre') return Math.floor(Math.abs(i - (count - 1) / 2)) % n
  return (i + offset) % n
}
