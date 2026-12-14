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
