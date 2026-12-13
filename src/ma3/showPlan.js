/**
 * Show plan — what Disco Pilot owns on the console and the script that builds it.
 *
 * The app owns a block of sequences (numbered from `seqStart`, default 901):
 *
 *   +0 DP Looks       colour (+ mover position when several position presets are set).
 *                     One cue per genre variant: cue = genre*10 + variant
 *                     (techno 11–13, edm 21–23, … corporate 81–83)
 *   +1 DP Base        dimmer at full (+ optional position preset). Stays on.
 *   +2 DP Move Circle pan/tilt circle phaser            (movers only)
 *   +3 DP Move Pan    pan sweep phaser                  (movers only)
 *   +4 DP Move Tilt   tilt sweep phaser                 (movers only)
 *   +5 DP Dim Pulse   dimmer phaser on the beat
 *   +6 DP Hit         everything full + white, flashed on a drop
 *
 * Nothing is assigned to executors: sequences are driven by number from the
 * command line, so the plan cannot collide with the operator's pages.
 *
 * Looks hold colour only and Base holds intensity, so a look change never
 * steals the dimmer back from the pulse phaser (LTP).
 */

import { GENRE_PROFILES } from '../profiles/genreProfiles.js'
import { buildCueFriendlyPalette } from '../profiles/paletteAdapter.js'
import { GENRES, groupRef, quote } from './commands.js'
import { isOwnName } from './clobber.js'

export const LOOK_VARIANTS = 3

/** Labels Build gives the speed masters it claims, so a rebuild can tell they are its own. */
export const SPEED_MASTER_LABELS = { beat: 'DP Beat', move: 'DP Move' }

export const SEQUENCE_SLOTS = [
  { key: 'looks', offset: 0, label: 'DP Looks' },
  { key: 'base', offset: 1, label: 'DP Base' },
  { key: 'circle', offset: 2, label: 'DP Move Circle' },
  { key: 'pan', offset: 3, label: 'DP Move Pan' },
  { key: 'tilt', offset: 4, label: 'DP Move Tilt' },
  { key: 'pulse', offset: 5, label: 'DP Dim Pulse' },
  { key: 'hit', offset: 6, label: 'DP Hit' },
]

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

export const DEFAULT_SHOW_CONFIG = {
  seqStart: 901,
  beatSpeedMaster: 1,
  moveSpeedMaster: 2,
  colorMode: 'rgb', // 'rgb' | 'presets'
  colorPresets: {}, // { red: '4.1', ... }
  positionPreset: '', // e.g. '2.1' or '2.1, 2.4, 2.7': Base takes the first, looks cycle through all
  buildPhasers: true,
  // Live layout on the console (liveLayout.js)
  liveLayout: false, // keep the console layout up to date from the dashboard
  liveMacroStart: 901, // the first free block at or after these numbers is used
  liveAppearanceStart: 901,
  liveLayoutNumber: 0, // 0 = first free layout
}

export function lookCue(genre, variant = 0) {
  const index = GENRES.indexOf(genre)
  if (index < 0) return null
  return (index + 1) * 10 + (variant % LOOK_VARIANTS) + 1
}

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

export function hslToRgbPercent({ h, s, l }) {
  const sat = s / 100
  const light = l / 100
  const chroma = (1 - Math.abs(2 * light - 1)) * sat
  const hp = (((h % 360) + 360) % 360) / 60
  const x = chroma * (1 - Math.abs((hp % 2) - 1))
  let rgb = [0, 0, 0]
  if (hp < 1) rgb = [chroma, x, 0]
  else if (hp < 2) rgb = [x, chroma, 0]
  else if (hp < 3) rgb = [0, chroma, x]
  else if (hp < 4) rgb = [0, x, chroma]
  else if (hp < 5) rgb = [x, 0, chroma]
  else rgb = [chroma, 0, x]
  const m = light - chroma / 2
  // Stage colour, not screen colour: scale so the strongest channel is at full.
  const raw = rgb.map((v) => v + m)
  const peak = Math.max(...raw, 0.0001)
  return raw.map((v) => Math.round((v / peak) * 100))
}

/** '2.1, 2.4 2.7' → ['2.1', '2.4', '2.7'] */
export function positionList(text) {
  return String(text ?? '').split(/[\s,;]+/).filter(Boolean)
}

function usableGroups(fixtureGroups = []) {
  return fixtureGroups.filter((g) => String(g?.maGroupName ?? '').trim())
}

function hasColor(group) {
  return Boolean(group.attributes?.rgb || group.attributes?.colorWheel)
}

/** Colour commands for the current selection, or null when this group can't take it. */
function colorCommands(group, color, config) {
  if (config.colorMode === 'presets') {
    const mapped = NAMED_COLORS.filter((c) => String(config.colorPresets?.[c.key] ?? '').trim())
    if (!mapped.length) return null
    const named = nearestNamedColor(color, mapped)
    return { label: named.label, commands: [`At Preset ${String(config.colorPresets[named.key]).trim()}`] }
  }
  if (!group.attributes?.rgb) return null
  const [r, g, b] = hslToRgbPercent(color)
  return {
    label: `RGB ${r}/${g}/${b}`,
    commands: [
      `Attribute "ColorRGB_R" At ${r}`,
      `Attribute "ColorRGB_G" At ${g}`,
      `Attribute "ColorRGB_B" At ${b}`,
    ],
  }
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

/**
 * @returns {{
 *   sequences: Record<string, number|null>,
 *   speedMasters: { beat: number, move: number },
 *   variants: number,
 *   groups: string[],
 *   script: Array<{ type: 'comment'|'cmd', text: string }>,
 *   warnings: string[],
 * }}
 */
export function buildShowPlan(session = {}) {
  const config = { ...DEFAULT_SHOW_CONFIG, ...(session.show || {}) }
  const groups = usableGroups(session.fixtureGroups)
  const movers = groups.filter((g) => g.attributes?.pt)
  const colorGroups = groups.filter(hasColor)
  const seqStart = Math.max(1, Math.floor(Number(config.seqStart) || DEFAULT_SHOW_CONFIG.seqStart))
  const positions = movers.length ? positionList(config.positionPreset) : []
  const warnings = []

  const sequences = {}
  for (const slot of SEQUENCE_SLOTS) sequences[slot.key] = seqStart + slot.offset
  if (!movers.length || !config.buildPhasers) {
    sequences.circle = null
    sequences.pan = null
    sequences.tilt = null
  }
  if (!config.buildPhasers) sequences.pulse = null

  const script = []
  const comment = (text) => script.push({ type: 'comment', text })
  const cmd = (text) => script.push({ type: 'cmd', text })
  // Values for the next store, without touching the operator's programmer: the
  // build runs in Preview, which has its own programmer. ClearActive alone is not
  // enough: setting Pan re-activates a deactivated Tilt (same activation group),
  // so DP Move Pan stored the circle's Tilt (seen on onPC 2.5.1.1). Knocking our
  // groups out removes their values; ClearActive keeps anything else out of the store.
  // ponytail: Pan still brings Tilt along at relative 0 (and Tilt brings Pan), which
  // KnockOut does not remove (an earlier ClearAll build read back the same); not checked whether
  // it cancels the other axis when DP Move Pan and Tilt run together ("both" mode).
  const fresh = () => {
    cmd('ClearSelection')
    groups.forEach((g) => cmd(`Off ${groupRef(g.maGroupName)}`))
    cmd('ClearActive')
  }
  const select = (list) => list.forEach((g) => cmd(groupRef(g.maGroupName)))
  const store = (key, cue = 1) => cmd(`Store Sequence ${sequences[key]} Cue ${cue} /Overwrite`)
  const label = (key) => {
    const slot = SEQUENCE_SLOTS.find((s) => s.key === key)
    cmd(`Label Sequence ${sequences[key]} ${quote(slot.label)}`)
    // The pool default differs per show. With "Yes", the pulse switches Base off
    // and the drop flash switches Looks and pulse off for good (seen on onPC 2.5.1).
    cmd(`Set Sequence ${sequences[key]} Property "OffWhenOverridden" "No"`)
  }

  if (!groups.length) {
    warnings.push('No fixture groups with a name — nothing to build.')
    return {
      sequences, speedMasters: { beat: config.beatSpeedMaster, move: config.moveSpeedMaster },
      variants: LOOK_VARIANTS, groups: [], script, warnings,
    }
  }

  warnings.push(`Building overwrites sequences ${seqStart}–${seqStart + SEQUENCE_SLOTS.length - 1} and speed masters ${config.beatSpeedMaster} and ${config.moveSpeedMaster}. It runs only after the console check shows they are free.`)
  comment(`Disco Pilot show — sequences ${seqStart}–${seqStart + SEQUENCE_SLOTS.length - 1}`)
  comment('One command per line. Edit anything before sending.')
  comment('Built in Preview, so your programmer and the stage are left as they are.')
  cmd('Preview On')
  cmd(`Label Master 3.${config.beatSpeedMaster} ${quote(SPEED_MASTER_LABELS.beat)}`)
  if (Number(config.moveSpeedMaster) !== Number(config.beatSpeedMaster)) { // the engine drives it live either way
    cmd(`Label Master 3.${config.moveSpeedMaster} ${quote(SPEED_MASTER_LABELS.move)}`)
  }

  // ── Base: intensity (+ position) ──────────────────────────────────────────
  comment('')
  comment(`${sequences.base} DP Base — intensity`)
  fresh()
  select(groups)
  cmd('Attribute "Dimmer" At 100')
  if (positions.length) {
    cmd('ClearSelection')
    select(movers)
    cmd(`At Preset ${positions[0]}`)
  } else if (movers.length) {
    warnings.push('No position preset set — movers will move around their home position.')
  }
  store('base')
  label('base')

  // ── Looks: colour per genre variant ───────────────────────────────────────
  comment('')
  comment(`${sequences.looks} DP Looks — colour, cue = genre×10 + variant`)
  if (!colorGroups.length) {
    warnings.push('No group has RGB or a colour wheel — looks will not change colour.')
  }
  if (config.colorMode === 'rgb' && colorGroups.some((g) => !g.attributes?.rgb)) {
    warnings.push('Colour-wheel groups are skipped in RGB mode. Use "my colour presets" to include them.')
  }
  if (config.colorMode === 'presets'
    && !NAMED_COLORS.some((c) => String(config.colorPresets?.[c.key] ?? '').trim())) {
    warnings.push('Colour mode is "my colour presets" but no preset numbers are filled in.')
  }

  for (const genre of GENRES) {
    const palette = genrePalette(genre, session)
    for (let variant = 0; variant < LOOK_VARIANTS; variant++) {
      const cue = lookCue(genre, variant)
      const parts = []
      fresh()
      colorGroups.forEach((group, groupIndex) => {
        const color = palette[(groupIndex + variant) % palette.length]
        const result = colorCommands(group, color, config)
        if (!result) return
        cmd(groupRef(group.maGroupName))
        result.commands.forEach(cmd)
        cmd('ClearSelection')
        parts.push(`${group.maGroupName}: ${result.label}`)
      })
      if (positions.length > 1) {
        // Neighbouring cues land on different positions; the move phasers are relative, so they follow.
        const preset = positions[(GENRES.indexOf(genre) * LOOK_VARIANTS + variant) % positions.length]
        select(movers)
        cmd(`At Preset ${preset}`)
        cmd('ClearSelection')
        parts.push(`position ${preset}`)
      }
      if (!parts.length) {
        // Keep the cue number valid even with no colour to store.
        select(groups)
        cmd('Attribute "Dimmer" At 100')
      }
      store('looks', cue)
      cmd(`Label Sequence ${sequences.looks} Cue ${cue} ${quote(`${GENRE_PROFILES[genre].label} ${variant + 1}`)}`)
    }
  }
  label('looks')

  // ── Hit: drop flash ───────────────────────────────────────────────────────
  comment('')
  comment(`${sequences.hit} DP Hit — flashed on a drop`)
  fresh()
  select(groups)
  cmd('Attribute "Dimmer" At 100')
  cmd('ClearSelection')
  for (const group of colorGroups) {
    const result = colorCommands(group, { h: 0, s: 0, l: 100 }, config)
    if (!result) continue
    cmd(groupRef(group.maGroupName))
    result.commands.forEach(cmd)
    cmd('ClearSelection')
  }
  store('hit')
  label('hit')
  // The flash must win over a pulse that (re)starts while it is on, then release.
  cmd(`Set Sequence ${sequences.hit} Property "Priority" "High"`)

  // ── Phasers ───────────────────────────────────────────────────────────────
  if (config.buildPhasers) {
    comment('')
    comment('Phasers — syntax checked on grandMA3 onPC 2.5.1.')
    comment(`Beat effects follow Speed ${config.beatSpeedMaster}, movement follows Speed ${config.moveSpeedMaster}.`)

    comment(`${sequences.pulse} DP Dim Pulse`)
    fresh()
    select(groups)
    cmd('Attribute "Dimmer" At 100')
    cmd('Step 2')
    cmd('Attribute "Dimmer" At 25')
    // A phaser cycle lasts one beat per step by default; Measure 1 makes the
    // whole bright/dim cycle one beat (measured on onPC: 0.5 → 1.0 cycles per beat).
    cmd('Attribute "Dimmer" At Measure 1')
    cmd(`Attribute "Dimmer" At SpeedMaster ${config.beatSpeedMaster}`)
    cmd('Step 1')
    store('pulse')
    label('pulse')

    if (movers.length) {
      const phaser = (key, title, lines) => {
        comment(`${sequences[key]} ${title}`)
        fresh()
        select(movers)
        lines.forEach(cmd)
        cmd('Step 1')
        store(key)
        label(key)
      }
      const speed = (attr) => `Attribute "${attr}" At SpeedMaster ${config.moveSpeedMaster}`

      phaser('circle', 'DP Move Circle', [
        'Attribute "Pan" At Relative -20',
        'Attribute "Tilt" At Relative -12',
        'Step 2',
        'Attribute "Pan" At Relative 20',
        'Attribute "Tilt" At Relative 12',
        'Attribute "Tilt" At Phase 90',
        speed('Pan'),
        speed('Tilt'),
      ])
      phaser('pan', 'DP Move Pan', [
        'Attribute "Pan" At Relative -30',
        'Step 2',
        'Attribute "Pan" At Relative 30',
        'Attribute "Pan" At Phase 0 Thru 360',
        speed('Pan'),
      ])
      phaser('tilt', 'DP Move Tilt', [
        'Attribute "Tilt" At Relative -18',
        'Step 2',
        'Attribute "Tilt" At Relative 18',
        'Attribute "Tilt" At Phase 0 Thru 360',
        speed('Tilt'),
      ])
    }
  }

  comment('')
  fresh()
  cmd('Preview Off')

  return {
    sequences,
    speedMasters: { beat: Number(config.beatSpeedMaster) || 1, move: Number(config.moveSpeedMaster) || 2 },
    variants: LOOK_VARIANTS,
    groups: groups.map((g) => g.maGroupName),
    script,
    warnings,
  }
}

/** Script as editable text: one command per line, `#` starts a comment. */
export function scriptToText(script = []) {
  return script
    .map((line) => (line.type === 'comment' ? (line.text ? `# ${line.text}` : '') : line.text))
    .join('\n')
}

export function parseScriptText(text = '') {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

/**
 * Commands that take the Disco Pilot sequences off the console again: only the
 * ones the console names with the app's own label (or that label with the `#2`
 * grandMA3 adds when the name is taken) (`dump` from the show reader),
 * one number at a time.
 */
export function removalCommands(plan, dump) {
  const names = new Map((dump?.seq || []).map((s) => [s.no, s.name]))
  return SEQUENCE_SLOTS
    .filter((slot) => plan.sequences[slot.key] != null && isOwnName(names.get(plan.sequences[slot.key]), slot.label))
    .flatMap((slot) => [`Off Sequence ${plan.sequences[slot.key]}`, `Delete Sequence ${plan.sequences[slot.key]} /NoConfirmation`])
}
