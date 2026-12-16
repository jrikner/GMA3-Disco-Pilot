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

const books = new WeakMap()

// A new setup edit creates a new session object. Share its resolved palette
// across the recipe compiler, the operator preview and look auditions.
export function wadaPlan(session) {
  const show = session.show
  if (show?.wada?.enabled !== true || show.stageProgram != null) return null
  if (!books.has(session)) {
    const mapped = NAMED_COLORS.filter(c => String(show.colorPresets?.[c.key] ?? '').trim())
    const choices = wadaChoices(session, show.colorMode === 'presets'
      ? c => mapped.length ? nearestNamedColor(c, mapped) : null : undefined)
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
  return lit.length ? lit : palette
}

/** Colours of a COLOUR_POOL entry: its own, or its genre's palette rotated. */
export function colourEntryColors(entry, session = {}) {
  const slot = wadaPlan(session)?.slots[entry.id]
  if (slot) return slot.colors
  if (entry.colors) return entry.colors
  const palette = genrePalette(entry.from.genre, session)
  return palette.map((_, i) => palette[(i + entry.from.rotate) % palette.length])
}

/** Which of n colours group i of `count` takes: alternate, in blocks, or from the centre outward. */
export function colourIndex(layout, i, count, n, offset = 0) {
  if (layout === 'blocks') return Math.floor((i * n) / count) % n
  if (layout === 'centre') return Math.floor(Math.abs(i - (count - 1) / 2)) % n
  return (i + offset) % n
}
