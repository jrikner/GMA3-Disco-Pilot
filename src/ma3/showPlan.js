/**
 * Show plan — what Disco Pilot owns on the console and the script that builds it.
 *
 * Two layouts, chosen by the `looks` setting. 'layers' (default) builds one
 * sequence per layer so layers combine live (docs/adr/0001), numbered from
 * `seqStart`, default 901:
 *
 *   +0 DP Colour      one cue per COLOUR_POOL entry (cue = pool index + 1)
 *   +1 DP Base        dimmer at full (+ first position preset). Stays on.
 *   +2 DP Position    one cue per position preset              (movers with presets only)
 *   +3 DP Movement    relative pan/tilt phasers, cue = form×100 + MAtricks variant (movers only)
 *   +4 DP Dimmer FX   dimmer phasers, cue = effect×100 + MAtricks variant
 *   +5 DP Beam        one cue per BEAM_POOL entry   (groups with zoom, iris, gobo, prism or frost)
 *   +6 DP Strobe      fast dimmer phaser, priority High
 *   +7 DP Hit         everything full + white, flashed on a drop
 *
 * plus one MAtricks pool object per MATRICKS_POOL variant, numbered from
 * `seqStart` in the MAtricks pool ("DP MAtricks …"). Each effect cue is stored
 * with its variant's MAtricks called, so switching variant is one Goto.
 *
 * 'cues' is the old layout, kept as a fallback:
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
import { isOwnName, isOwnPresetName } from './clobber.js'
import {
  BEAM_DEFAULTS, BEAM_FLAGS, BEAM_POOL, COLOUR_POOL, COMPACT_MATRICKS, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, STROBE, effectCue, poolCue,
} from '../engine/looks.js'

export const LOOK_VARIANTS = 3

/** Labels Build gives the speed masters it claims, so a rebuild can tell they are its own. */
export const SPEED_MASTER_LABELS = { beat: 'DP Beat', move: 'DP Move' }

export const LAYER_SLOTS = [
  { key: 'colour', offset: 0, label: 'DP Colour' },
  { key: 'base', offset: 1, label: 'DP Base' },
  { key: 'position', offset: 2, label: 'DP Position' },
  { key: 'movement', offset: 3, label: 'DP Movement' },
  { key: 'dimmer', offset: 4, label: 'DP Dimmer FX' },
  { key: 'beam', offset: 5, label: 'DP Beam' },
  { key: 'strobe', offset: 6, label: 'DP Strobe' },
  { key: 'hit', offset: 7, label: 'DP Hit' },
]

export const CUE_SLOTS = [
  { key: 'looks', offset: 0, label: 'DP Looks' },
  { key: 'base', offset: 1, label: 'DP Base' },
  { key: 'circle', offset: 2, label: 'DP Move Circle' },
  { key: 'pan', offset: 3, label: 'DP Move Pan' },
  { key: 'tilt', offset: 4, label: 'DP Move Tilt' },
  { key: 'pulse', offset: 5, label: 'DP Dim Pulse' },
  { key: 'hit', offset: 6, label: 'DP Hit' },
]

/** The bigger of the two layouts: the block the console check and the recommendations size for. */
export const SEQUENCE_SLOTS = LAYER_SLOTS

/**
 * Preset pools the layered build stores its own presets in, from `seqStart` in each (manual: presets_pools).
 * Beam values span the Focus, Gobo and Beam feature groups, so they go to the first "All" pool, which takes
 * any attribute.
 */
export const PRESET_POOLS = { dimmer: 1, position: 2, colour: 4, beam: 21 }

/** The MAtricks pool has this many slots (grandMA3 2.5); sequences go to 9999. */
export const MATRICKS_POOL_SIZE = 1000

export const matricksLabel = (variant) => `DP MAtricks ${variant.label}`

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
  looks: 'layers', // 'layers' | 'cues' (the old 24 look cues, as a fallback)
  seqStart: 901,
  beatSpeedMaster: 1,
  moveSpeedMaster: 2,
  colorMode: 'rgb', // 'rgb' | 'presets'
  colorPresets: {}, // { red: '4.1', ... }
  positionPreset: '', // e.g. '2.1' or '2.1, 2.4, 2.7': Base takes the first, looks cycle through all
  groupPositions: {}, // { [maGroupName]: '2.1, 2.4' }: a mover group's own presets, in place of positionPreset
  buildPhasers: true,
  // Live layout on the console (liveLayout.js)
  library: 'full', // 'full' | 'compact': every MAtricks variant, or COMPACT_MATRICKS only (layered layout)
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

const beamValue = (attr, value) => `Attribute "${attr}" At ${typeof value === 'object' ? `ChannelSet ${value.set}` : value}`
// A beam attribute Build can write: frost only where the type's open channel set was read.
const hasBeam = (group) => Object.entries(BEAM_FLAGS).some(([attr, flag]) => group.attributes?.[flag] && (attr !== 'Frost1' || group.attributes.frostOpen))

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

/**
 * Phaser lines for a pool entry: values per step, phase (the variant's spread
 * plus the entry's own offset), measure, the speed master, back to step 1.
 */
function phaserLines(entry, { variant = null, speedMaster, relative = false }) {
  const attrs = [...new Set(entry.steps.flatMap((step) => Object.keys(step)))]
  const lines = []
  entry.steps.forEach((values, i) => {
    if (i > 0) lines.push(`Step ${i + 1}`)
    for (const [attr, value] of Object.entries(values)) lines.push(`Attribute "${attr}" At ${relative ? 'Relative ' : ''}${value}`)
  })
  for (const attr of attrs) {
    const offset = entry.phase?.[attr] ?? 0
    const [from, to] = variant?.phase ?? [0, 0]
    if (variant || offset) lines.push(`Attribute "${attr}" At Phase ${from + offset}${from === to ? '' : ` Thru ${to + offset}`}`)
  }
  // Measure after all steps exist (measured on onPC: set at step 1 it did not take).
  if (entry.measure != null) for (const attr of attrs) lines.push(`Attribute "${attr}" At Measure ${entry.measure}`)
  for (const attr of attrs) lines.push(`Attribute "${attr}" At SpeedMaster ${speedMaster}`)
  lines.push('Step 1')
  return lines
}

/**
 * @returns {{
 *   mode: 'layers'|'cues',
 *   seqStart: number,
 *   slots: Array<{ key, offset, label }>,
 *   sequences: Record<string, number|null>,
 *   matricks: Record<string, number>,
 *   positions: number,
 *   speedMasters: { beat: number, move: number },
 *   variants: number,
 *   groups: string[],
 *   script: Array<{ type: 'comment'|'cmd', text: string }>,
 *   warnings: string[],
 * }}
 */
export function buildShowPlan(session = {}) {
  const config = { ...DEFAULT_SHOW_CONFIG, ...(session.show || {}) }
  const mode = config.looks === 'cues' ? 'cues' : 'layers'
  const slots = mode === 'cues' ? CUE_SLOTS : LAYER_SLOTS
  const groups = usableGroups(session.fixtureGroups)
  const movers = groups.filter((g) => g.attributes?.pt)
  const colorGroups = groups.filter(hasColor)
  const seqStart = Math.max(1, Math.floor(Number(config.seqStart) || DEFAULT_SHOW_CONFIG.seqStart))
  // The app's own movement presets (Position pool, from seqStart) are relative phasers, never a position:
  // a list saved from an import of an earlier Disco Pilot build may still name them.
  const notOwnMove = (ref) => {
    const [pool, no] = ref.split('.').map(Number)
    return !(pool === PRESET_POOLS.position && no >= seqStart && no < seqStart + MOVEMENT_POOL.length)
  }
  const usablePositions = (text) => positionList(text).filter(notOwnMove)
  const positions = movers.length ? usablePositions(config.positionPreset) : []
  // Each mover group's own position presets (the operator's, never invented), else the shared list.
  const ownPositions = Object.keys(config.groupPositions || {}).length > 0
  const groupPositions = (g) => usablePositions(config.groupPositions?.[g.maGroupName] ?? config.positionPreset)
  const positionCount = ownPositions ? Math.max(0, ...movers.map((g) => groupPositions(g).length)) : positions.length
  const beat = Number(config.beatSpeedMaster) || 1
  const move = Number(config.moveSpeedMaster) || 2
  const warnings = []

  const sequences = {}
  for (const slot of slots) sequences[slot.key] = seqStart + slot.offset
  const matricks = {}
  if (mode === 'cues') {
    if (!movers.length || !config.buildPhasers) {
      sequences.circle = null
      sequences.pan = null
      sequences.tilt = null
    }
    if (!config.buildPhasers) sequences.pulse = null
  } else {
    const white = { h: 0, s: 0, l: 100 }
    if (!colorGroups.some((g) => colorCommands(g, white, config))) sequences.colour = null
    if (!positionCount) sequences.position = null
    if (!movers.length || !config.buildPhasers) sequences.movement = null
    if (!config.buildPhasers) { sequences.dimmer = null; sequences.strobe = null }
    if (!groups.some(hasBeam)) sequences.beam = null
    if (sequences.movement != null || sequences.dimmer != null) {
      MATRICKS_POOL.forEach((variant, i) => {
        if (config.library !== 'compact' || COMPACT_MATRICKS.includes(variant.id)) matricks[variant.id] = seqStart + i
      })
    }
  }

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
    // MAtricks belong to the selection: start every layered store without them.
    // Preview has its own selection and MAtricks; the operator's stay as they are (onPC 2.5.1.1).
    if (mode === 'layers') cmd('Reset Selection MAtricks')
    groups.forEach((g) => cmd(`Off ${groupRef(g.maGroupName)}`))
    cmd('ClearActive')
  }
  const select = (list) => list.forEach((g) => cmd(groupRef(g.maGroupName)))
  const labelled = new Set()
  const label = (key) => {
    if (labelled.has(key)) return
    labelled.add(key)
    const slot = slots.find((s) => s.key === key)
    cmd(`Label Sequence ${sequences[key]} ${quote(slot.label)}`)
    // The pool default differs per show. With "Yes", the pulse switches Base off
    // and the drop flash switches Looks and pulse off for good (seen on onPC 2.5.1).
    cmd(`Set Sequence ${sequences[key]} Property "OffWhenOverridden" "No"`)
  }
  // Layers: the label right after a sequence's first cue, so a build cut short leaves a half-built
  // sequence that reads as the app's own and is rebuilt on resume (buildParts.js).
  const store = (key, cue = 1) => {
    cmd(`Store Sequence ${sequences[key]} Cue ${cue} /Overwrite`)
    if (mode === 'layers') label(key)
  }
  const labelCue = (key, cue, text) => cmd(`Label Sequence ${sequences[key]} Cue ${cue} ${quote(text)}`)
  let ownPresets = [] // the presets the layered build stores: { ref, label }
  let beamIds = null // the BEAM_POOL entries the layered build stores (null: not layered)
  let colourSignatures = {}
  const plan = () => ({
    colourSignatures,
    presets: ownPresets,
    mode,
    seqStart,
    slots,
    sequences,
    matricks,
    positions: sequences.position == null ? 0 : positionCount,
    beams: beamIds,
    speedMasters: { beat, move },
    variants: LOOK_VARIANTS,
    groups: groups.map((g) => g.maGroupName),
    script,
    warnings,
  })

  if (![beat, move].every((n) => Number.isInteger(n) && n >= 1 && n <= 16) || beat === move || !Number(config.beatSpeedMaster) || !Number(config.moveSpeedMaster)) {
    warnings.push('Choose two different speed masters from 1 through 16 before building.')
    return plan()
  }

  if (!groups.length) {
    warnings.push('No fixture groups with a name — nothing to build.')
    return plan()
  }

  const lastSeq = seqStart + slots.length - 1
  const matricksNos = Object.values(matricks)
  if (matricksNos.some((no) => no > MATRICKS_POOL_SIZE)) {
    warnings.push(`MAtricks ${matricksNos[0]}–${matricksNos[matricksNos.length - 1]} do not exist: the MAtricks pool ends at ${MATRICKS_POOL_SIZE}. Start the sequences at ${MATRICKS_POOL_SIZE - MATRICKS_POOL.length + 1} or lower.`)
  }
  const matricksText = matricksNos.length ? `, MAtricks ${matricksNos[0]}–${matricksNos[matricksNos.length - 1]}` : ''
  warnings.push(`Building writes over sequences ${seqStart}–${lastSeq}${matricksText} and speed masters ${config.beatSpeedMaster} and ${config.moveSpeedMaster}. It runs only after the console check finds them empty or already Disco Pilot's.`)
  comment(`Disco Pilot show — sequences ${seqStart}–${lastSeq}${matricksText}`)
  comment('One command per line. Edit anything before sending.')
  comment('Built in Preview, so your programmer and the stage are left as they are.')
  cmd('Preview On')
  cmd(`Label Master 3.${config.beatSpeedMaster} ${quote(SPEED_MASTER_LABELS.beat)}`)
  if (Number(config.moveSpeedMaster) !== Number(config.beatSpeedMaster)) { // the engine drives it live either way
    cmd(`Label Master 3.${config.moveSpeedMaster} ${quote(SPEED_MASTER_LABELS.move)}`)
  }

  /** Position i of every mover group's own list (a group cycles through its own presets). */
  const positionParts = (i) => {
    const parts = []
    for (const g of movers) {
      const list = groupPositions(g)
      if (!list.length) continue
      cmd(groupRef(g.maGroupName))
      cmd(`At Preset ${list[i % list.length]}`)
      cmd('ClearSelection')
      parts.push(`${g.maGroupName} ${list[i % list.length]}`)
    }
    return parts
  }

  if (mode === 'layers') {
    recipeLayers()
    return plan()
  }

  /**
   * The layered layout, built with recipes (docs/adr/0001, amendment): the app first stores its own
   * presets (values and phasers, in Preview, the only programmer work) and its MAtricks; then every cue
   * is recipe lines only, each a group, a preset and (effects) a MAtricks, made in edit recipe mode
   * (manual: edit-recipe-mode, keyword_editrecipe) and stored; the store cooks the cue. Relative pan/tilt
   * offsets stay values inside the movement presets: they are offsets around the operator's position
   * presets, not preset material. Command shapes as read back on onPC 2.5.1.1.
   */
  function recipeLayers() {
    const own = [] // { ref, label } of every preset the plan stores
    const next = Object.fromEntries(Object.keys(PRESET_POOLS).map((k) => [k, seqStart]))
    const ownPreset = (kind, label, option, values) => {
      const ref = `${PRESET_POOLS[kind]}.${next[kind]++}`
      fresh()
      values()
      // /NoConfirmation: without it a store can open a pop-up (store mode, or preset mode when the values
      // suggest another) that blocks every later command, and only the last option counted (onPC 2.5.1.1).
      cmd(`Store Preset ${ref} /${option} /Overwrite /NoConfirmation`)
      cmd(`Label Preset ${ref} ${quote(`DP ${label}`)}`)
      own.push({ ref, label: `DP ${label}` })
      return ref
    }
    ownPresets = own

    if (!colorGroups.length) warnings.push('No group has RGB or a colour wheel — looks will not change colour.')
    if (config.colorMode === 'rgb' && colorGroups.some((g) => !g.attributes?.rgb)) {
      warnings.push('Colour-wheel groups are skipped in RGB mode. Use "my colour presets" to include them.')
    }
    const mapped = NAMED_COLORS.filter((c) => String(config.colorPresets?.[c.key] ?? '').trim())
    if (config.colorMode === 'presets' && !mapped.length) warnings.push('Colour mode is "my colour presets" but no preset numbers are filled in.')

    // ── The app's own presets ───────────────────────────────────────────────
    comment('')
    comment(`Presets ${Object.values(PRESET_POOLS).map((p) => `${p}.${seqStart}…`).join(', ')} — the values every cue refers to`)
    const full = ownPreset('dimmer', 'Full', 'Universal', () => { select(groups); cmd('Attribute "Dimmer" At 100') })
    const rgbPresets = new Map()
    /** The preset a colour group takes for a colour: the operator's (presets mode) or the app's own RGB preset. */
    const colourPreset = (group, color) => {
      if (config.colorMode === 'presets') {
        if (!mapped.length) return null
        return String(config.colorPresets[nearestNamedColor(color, mapped).key]).trim()
      }
      if (!group.attributes?.rgb) return null
      const [r, g, b] = hslToRgbPercent(color)
      const key = `${r}/${g}/${b}`
      if (!rgbPresets.has(key)) {
        rgbPresets.set(key, ownPreset('colour', `RGB ${key} mix`, 'Universal', () => {
          select(colorGroups.filter((x) => x.attributes?.rgb))
          cmd(`Attribute "ColorRGB_R" At ${r}`)
          cmd(`Attribute "ColorRGB_G" At ${g}`)
          cmd(`Attribute "ColorRGB_B" At ${b}`)
        }))
      }
      return rgbPresets.get(key)
    }
    const colourLines = (colours, layout = 'alternate') => colorGroups
      .map((group, i) => ({ group, preset: colourPreset(group, colours[colourIndex(layout, i, colorGroups.length, colours.length, 0)]) }))
      .filter((line) => line.preset)
    const colourCues = sequences.colour == null ? [] : COLOUR_POOL.map((entry) => colourLines(colourEntryColors(entry, session), entry.layout))
    colourSignatures = Object.fromEntries(colourCues.map((lines, i) => [COLOUR_POOL[i].id, lines.map((l) => l.preset).join('|')]))
    const white = colourLines([{ h: 0, s: 0, l: 100 }])
    const effectPresets = (pool, list, kind, speedMaster, relative) => Object.fromEntries(pool.map((entry) => [entry.id,
      ownPreset(kind, entry.label, 'Universal', () => { select(list); phaserLines(entry, { speedMaster, relative }).forEach(cmd) })]))
    const dimmerFx = sequences.dimmer == null ? {} : effectPresets(DIMMER_POOL, groups, 'dimmer', beat, false)
    const strobe = sequences.strobe == null ? null : effectPresets([STROBE], groups, 'dimmer', beat, false).strobe
    const moveFx = sequences.movement == null ? {} : effectPresets(MOVEMENT_POOL, movers, 'position', move, true)
    const beamGroups = groups.filter(hasBeam)
    // Frost only where the reader found the type's "open" channel set; a frosted value only where open
    // is at DMX 0 (one type seen on the console has frost in at 0 and open higher up).
    const frostValue = (group, value) => (value && group.attributes.frostOpen.low ? value : { set: group.attributes.frostOpen.set })
    const noFrost = groups.filter((g) => g.attributes?.frost && !g.attributes.frostOpen).map((g) => g.maGroupName)
    if (noFrost.length) warnings.push(`No frost for ${noFrost.join(', ')}: which value is open is not known for the fixture type (import from the console to read it).`)
    const openFrost = beamGroups.filter((g) => g.attributes?.frostOpen && !g.attributes.frostOpen.low).map((g) => g.maGroupName)
    if (openFrost.length) warnings.push(`Frost stays open on ${openFrost.join(', ')}: open is not at DMX 0 on that type, so a frosted value is not known.`)
    // An entry that needs an attribute no group has would store an empty preset (verifyPart rejects it): skip it.
    const beams = sequences.beam == null ? [] : BEAM_POOL.filter((entry) => !entry.needs || groups.some((g) => g.attributes?.[entry.needs])).map((entry) => ({
      entry,
      // Global: per fixture type, so a gobo or prism slot is that type's own channel set.
      preset: ownPreset('beam', entry.label, 'Global', () => {
        if (entry.needs) {
          select(groups.filter((g) => g.attributes?.[entry.needs]))
          for (const [attr, value] of Object.entries(entry.values)) cmd(beamValue(attr, value))
          return
        }
        for (const group of beamGroups) {
          const has = (attr) => group.attributes?.[BEAM_FLAGS[attr]] && (attr !== 'Frost1' || group.attributes.frostOpen)
          cmd(groupRef(group.maGroupName))
          const phased = entry.steps && Object.keys(entry.steps[0]).every(has)
          if (phased) phaserLines(entry, { speedMaster: beat }).forEach(cmd)
          for (const [attr, value] of Object.entries({ ...BEAM_DEFAULTS, ...entry.values })) {
            if (!has(attr) || (phased && attr in entry.steps[0])) continue
            cmd(beamValue(attr, attr === 'Frost1' ? frostValue(group, value) : value))
          }
          cmd('ClearSelection')
        }
      }),
      groups: entry.needs ? groups.filter((g) => g.attributes?.[entry.needs]) : beamGroups,
    }))

    const pools = Object.values(PRESET_POOLS).map((pool) => own.filter((p) => p.ref.startsWith(`${pool}.`)).map((p) => p.ref)).filter((l) => l.length)
    warnings.push(`It also writes ${own.length} presets of its own: ${pools.map((l) => (l.length > 1 ? `${l[0]}–${l.at(-1).split('.')[1]}` : l[0])).join(', ')}, under the same check.`)
    if (movers.length && !positionCount) warnings.push('No position preset set — movers will move around their home position.')

    // ── MAtricks variants: the pool objects the effect recipe lines refer to ─
    if (matricksNos.length) {
      comment('')
      comment(`MAtricks ${matricksNos[0]}–${matricksNos[matricksNos.length - 1]} — how effects spread over the fixtures`)
      cmd('ClearSelection')
      MATRICKS_POOL.filter((v) => matricks[v.id] != null).forEach((variant) => {
        cmd('Reset Selection MAtricks')
        for (const [property, value] of Object.entries(variant.matricks)) cmd(`Set Selection MAtricks "${property}" ${value}`)
        // The phase spread lives in the MAtricks object now, not in each cue (keyword_matricks: "SpeedFromX").
        cmd(`Set Selection MAtricks "PhaseFromX" ${variant.phase[0]}`)
        cmd(`Set Selection MAtricks "PhaseToX" ${variant.phase[1]}`)
        cmd(`Store MAtricks ${matricks[variant.id]} /Overwrite`)
        cmd(`Label MAtricks ${matricks[variant.id]} ${quote(matricksLabel(variant))}`)
      })
      cmd('Reset Selection MAtricks')
    }

    // ── Sequences: recipe lines only ────────────────────────────────────────
    // In edit recipe mode `At Preset p.n` makes a line for the selected group (a bare `Preset p.n` does not), and
    // a group selected again starts its next line. `MAtricks n` does not attach to a line: after the store,
    // `Assign MAtricks n At Sequence s Cue c Part 0.k` does, k counted in the order the lines were made, as a
    // reference. Store cooks the cue, and so do Assign and a later change to a preset or MAtricks (onPC 2.5.1.1).
    const recipeSequence = (key, title, cues, after = () => {}) => {
      if (sequences[key] == null || !cues.length) return
      comment('')
      comment(`${sequences[key]} ${title}`)
      // A clean start before edit recipe mode (there, Off with a group would remove a recipe line instead).
      fresh()
      cmd('EditRecipe')
      for (const { cue, lines, text } of cues) {
        cmd('ClearSelection')
        cmd('Reset Selection MAtricks')
        let group = null
        for (const line of lines) {
          if (line.group !== group) cmd(groupRef(line.group.maGroupName))
          group = line.group
          cmd(`At Preset ${line.preset}`)
        }
        store(key, cue)
        // Right after its store, so a sequence cut short is short of cues, not of MAtricks on a cue it holds.
        lines.forEach((line, k) => { if (line.matricks) cmd(`Assign MAtricks ${line.matricks} At Sequence ${sequences[key]} Cue ${cue} Part 0.${k + 1}`) })
        if (text) labelCue(key, cue, text)
      }
      cmd('EditRecipe')
      label(key)
      after()
    }
    const positionLines = (i) => movers.flatMap((g) => {
      const list = groupPositions(g)
      return list.length ? [{ group: g, preset: list[i % list.length] }] : []
    })
    recipeSequence('base', 'DP Base — intensity (+ position)', [{ cue: 1, lines: [...groups.map((g) => ({ group: g, preset: full })), ...positionLines(0)] }])
    recipeSequence('colour', 'DP Colour — one cue per palette', colourCues.map((lines, i) => ({ cue: i + 1, lines: lines.length ? lines : groups.map((g) => ({ group: g, preset: full })), text: COLOUR_POOL[i].label })))
    recipeSequence('position', 'DP Position — one cue per position', Array.from({ length: sequences.position == null ? 0 : positionCount }, (_, i) => ({
      cue: i + 1, lines: positionLines(i), text: `Position ${positionLines(i).map((l) => `${l.group.maGroupName} ${l.preset}`).join(', ')}`,
    })))
    recipeSequence('hit', 'DP Hit — flashed on a drop', [{ cue: 1, lines: [...groups.map((g) => ({ group: g, preset: full })), ...white] }],
      () => cmd(`Set Sequence ${sequences.hit} Property "Priority" "High"`))
    const effectCuesOf = (pool, presets, list) => pool.flatMap((entry) => MATRICKS_POOL.filter((v) => matricks[v.id] != null).map((variant) => ({
      cue: effectCue(pool, entry.id, variant.id),
      lines: list.map((g) => ({ group: g, preset: presets[entry.id], matricks: matricks[variant.id] })),
      text: `${entry.label} ${variant.label}`,
    })))
    recipeSequence('dimmer', `DP Dimmer FX — cue = effect×100 + MAtricks variant, on Speed ${beat}`, effectCuesOf(DIMMER_POOL, dimmerFx, groups))
    // The engine runs movement on its temp fader (its size); raising the temp after Goto and Off then plays that cue
    // again, not cue 1 (read back on onPC 2.5.1.1).
    recipeSequence('movement', `DP Movement — cue = form×100 + MAtricks variant, on Speed ${move}`, effectCuesOf(MOVEMENT_POOL, moveFx, movers),
      () => cmd(`Set Sequence ${sequences.movement} Property "RestartMode" "Current Cue"`))
    recipeSequence('strobe', 'DP Strobe — fast dimmer phaser above the effects', strobe ? [{ cue: 1, lines: groups.map((g) => ({ group: g, preset: strobe })) }] : [],
      () => cmd(`Set Sequence ${sequences.strobe} Property "Priority" "High"`))
    beamIds = beams.map((b) => b.entry.id)
    recipeSequence('beam', 'DP Beam — one cue per beam entry', beams.map((b) => ({ cue: poolCue(BEAM_POOL, b.entry.id), lines: b.groups.map((g) => ({ group: g, preset: b.preset })), text: b.entry.label })))

    comment('')
    fresh()
    cmd('Preview Off')
  }

  // ── Base: intensity (+ position) ──────────────────────────────────────────
  comment('')
  comment(`${sequences.base} DP Base — intensity`)
  fresh()
  select(groups)
  cmd('Attribute "Dimmer" At 100')
  if (ownPositions && positionCount) {
    cmd('ClearSelection')
    positionParts(0)
  } else if (positions.length) {
    cmd('ClearSelection')
    select(movers)
    cmd(`At Preset ${positions[0]}`)
  } else if (movers.length) {
    warnings.push('No position preset set — movers will move around their home position.')
  }
  store('base')
  label('base')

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

  /** Colour commands for every colour group, spread by `layout` (colourIndex). */
  const colourParts = (colours, offset = 0, layout = 'alternate') => {
    const parts = []
    colorGroups.forEach((group, groupIndex) => {
      const result = colorCommands(group, colours[colourIndex(layout, groupIndex, colorGroups.length, colours.length, offset)], config)
      if (!result) return
      cmd(groupRef(group.maGroupName))
      result.commands.forEach(cmd)
      cmd('ClearSelection')
      parts.push(`${group.maGroupName}: ${result.label}`)
    })
    return parts
  }

  if (mode === 'cues') {
    // ── Looks: colour per genre variant ─────────────────────────────────────
    comment('')
    comment(`${sequences.looks} DP Looks — colour, cue = genre×10 + variant`)
    for (const genre of GENRES) {
      const palette = genrePalette(genre, session)
      for (let variant = 0; variant < LOOK_VARIANTS; variant++) {
        const cue = lookCue(genre, variant)
        fresh()
        const parts = colourParts(palette, variant)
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
        labelCue('looks', cue, `${GENRE_PROFILES[genre].label} ${variant + 1}`)
      }
    }
    label('looks')
  }

  // ── Hit: drop flash ───────────────────────────────────────────────────────
  comment('')
  comment(`${sequences.hit} DP Hit — flashed on a drop`)
  fresh()
  select(groups)
  cmd('Attribute "Dimmer" At 100')
  cmd('ClearSelection')
  colourParts([{ h: 0, s: 0, l: 100 }])
  store('hit')
  label('hit')
  // The flash must win over a pulse that (re)starts while it is on, then release.
  cmd(`Set Sequence ${sequences.hit} Property "Priority" "High"`)

  if (mode === 'cues') {
    // ── Phasers ─────────────────────────────────────────────────────────────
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
  }

  comment('')
  fresh()
  cmd('Preview Off')
  return plan()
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
 * Commands that take the Disco Pilot objects off the console again: only the
 * sequences and MAtricks the console names with the app's own label (or that
 * label with the `#2` grandMA3 adds when the name is taken) (`dump` from the
 * show reader), then the presets it labelled, one number at a time, and the speed masters it labelled back to
 * their default name and level. Either layout's labels count, so a show
 * built with the other layout can be cleared too.
 */
export function removalCommands(plan, dump) {
  const seqNames = new Map((dump?.seq || []).map((s) => [s.no, s.name]))
  const matNames = new Map((dump?.mat || []).map((m) => [m.no, m.name]))
  const start = plan.seqStart
  const sequences = new Set()
  for (const slot of [...LAYER_SLOTS, ...CUE_SLOTS]) {
    if (isOwnName(seqNames.get(start + slot.offset), slot.label)) sequences.add(start + slot.offset)
  }
  // Any variant's label in any slot of the block: a pool reordered since the build still leaves nothing behind.
  const variantLabels = MATRICKS_POOL.map(matricksLabel)
  const matricks = MATRICKS_POOL.map((v, i) => start + i).filter((no) => variantLabels.some((label) => isOwnName(matNames.get(no), label)))
  const numbers = [...sequences].sort((a, b) => a - b)
  // The app's own presets: a slot in its pools and block whose name is a label this plan gives.
  // The reader can include other setups further up the pool. Never scan to the end of its block.
  const refs = new Set(plan.presets.map((p) => p.ref))
  const presets = (dump?.presets || [])
    .filter((p) => refs.has(`${p.pool}.${p.no}`) && isOwnPresetName(p.name))
    .map((p) => `${p.pool}.${p.no}`)
  // A speed master Build claimed was default-named at its default level (the clobber check allows no other),
  // so it goes back to exactly that: "Speed n" at 60 BPM.
  const speed = new Map((dump?.speed || []).map((m) => [m.no, m.name]))
  const masters = [...new Set([plan.speedMasters?.beat, plan.speedMasters?.move])]
    .filter((no) => Object.values(SPEED_MASTER_LABELS).some((label) => isOwnName(speed.get(no), label)))
  // Every sequence off before the first delete, MAtricks last, one command a second (REMOVAL_INTERVAL_MS).
  return [
    ...numbers.map((no) => `Off Sequence ${no}`),
    ...numbers.map((no) => `Delete Sequence ${no} /NoConfirmation`),
    ...matricks.map((no) => `Delete MAtricks ${no} /NoConfirmation`),
    ...presets.map((ref) => `Delete Preset ${ref} /NoConfirmation`),
    ...masters.flatMap((no) => [`Label Master 3.${no} "Speed${no}"`, `Master 3.${no} At BPM 60`]),
  ]
}

/**
 * Pause between removal commands. On onPC 2.5.1.1, removals sent 80 ms apart were followed by an
 * exit (no crash report) twice, the second time 0.2 s after the last of 19. At 1000 ms, every removal
 * tried survived (17, 2, and about 40 single deletes). onPC also exited once with nothing sent for
 * a minute, and once mid-build at the moment it autosaved, so the pace is the safeguard that has
 * held, not a proven cause.
 */
export const REMOVAL_INTERVAL_MS = 1000
