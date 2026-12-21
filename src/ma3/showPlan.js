import { presetProblem, whiteSource } from '../fixtures/routes.js'
/**
 * Show plan — what Disco Pilot owns on the console and the script that builds it.
 *
 * Each layer has its own recipe sequence so the layers can combine during
 * playback. The sequence block starts at seqStart, which defaults to 901.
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
 * Each movement and dimmer effect line references a MAtricks variant.
 * The MAtricks block also starts at seqStart. Changing variants takes one Goto.
 *
 * Nothing is assigned to executors: sequences are driven by number from the
 * command line, so the plan cannot collide with the operator's pages.
 *
 * Base holds intensity so colour changes leave the dimmer phaser running.
 */

import { programGroups } from '../engine/composition.js'
import { wadaLabel } from '../profiles/wada.js'
import { allowedColour, wadaPlan, colourEntryColors, colourIndex, genrePalette, NAMED_COLORS, nearestNamedColor } from './colourPlan.js'
export { colourEntryColors, colourIndex, genrePalette, NAMED_COLORS, nearestNamedColor }
import { groupRef, quote } from './commands.js'
import { isOwnName, isOwnPresetName, privatePreset } from './clobber.js'
import {
  BEAM_DEFAULTS, BEAM_FLAGS, BEAM_POOL, COLOUR_POOL, COMPACT_MATRICKS, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, STROBE, effectCue, poolCue,
} from '../engine/looks.js'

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

/** The console check and recommendations reserve this complete block. */
export const SEQUENCE_SLOTS = LAYER_SLOTS

/**
 * Preset pools the layered build stores its own presets in, from `seqStart` in each (manual: presets_pools).
 * Beam values span the Focus, Gobo and Beam feature groups, so they go to the first "All" pool, which takes
 * any attribute.
 */
export const PRESET_POOLS = { dimmer: 1, position: 2, colour: 4, beam: 21 }

/** Conservative suggestion for older imports. Live builds require the actual MaxCount. */
export const MATRICKS_POOL_SIZE = 1000

export const matricksLabel = (variant) => `DP MAtricks ${variant.label}`

export const DEFAULT_SHOW_CONFIG = {
  looks: 'layers',
  seqStart: 901,
  beatSpeedMaster: 1,
  moveSpeedMaster: 2,
  colorMode: 'rgb', // 'rgb' | 'presets'
  colorPresets: {}, // { red: '4.1', ... }
  positionPreset: '', // e.g. '2.1' or '2.1, 2.4, 2.7': Base takes the first, looks cycle through all
  groupPositions: {}, // { [maGroupName]: '2.1, 2.4' }: a mover group's own presets, in place of positionPreset
  buildPhasers: true,
  stageProgram: null, // explicit snapshot from Build, independent of live performance edits
  // Live layout on the console (liveLayout.js)
  library: 'full', // 'full' | 'compact': every MAtricks variant, or COMPACT_MATRICKS only (layered layout)
  holdOnLoss: false, // app or cable lost while armed: keep Base, Colour and Position on instead of releasing everything
  liveLayout: false, // keep the console layout up to date from the dashboard
  liveMacroStart: 901, // the first free block at or after these numbers is used
  liveAppearanceStart: 901,
  liveLayoutNumber: 0, // 0 = first free layout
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

const beamValue = (attr, value) => `Attribute "${attr}" At ${typeof value === 'object' ? `ChannelSet ${value.set}` : value}`
// A beam attribute Build can write: frost only where the type's open channel set was read.
const hasBeam = (group) => Object.entries(BEAM_FLAGS).some(([attr, flag]) => group.attributes?.[flag] && (attr !== 'Frost1' || group.attributes.frostOpen))

function hasColor(group) {
  return Boolean(group.attributes?.rgb || group.attributes?.colorWheel)
}

// The variant's spread lives on its MAtricks. Only the preset's own phase
// offset is stored here, together with the step values and speed master.
function phaserLines(entry, { speedMaster, relative = false }) {
  const attrs = [...new Set(entry.steps.flatMap((step) => Object.keys(step)))]
  const lines = []
  entry.steps.forEach((values, i) => {
    if (i > 0) lines.push(`Step ${i + 1}`)
    for (const [attr, value] of Object.entries(values)) lines.push(`Attribute "${attr}" At ${relative ? 'Relative ' : ''}${value}`)
  })
  for (const attr of attrs) {
    const offset = entry.phase?.[attr] ?? 0
    if (offset) lines.push(`Attribute "${attr}" At Phase ${offset}`)
  }
  // Measure after all steps exist (measured on onPC: set at step 1 it did not take).
  if (entry.measure != null) for (const attr of attrs) lines.push(`Attribute "${attr}" At Measure ${entry.measure}`)
  for (const attr of attrs) lines.push(`Attribute "${attr}" At SpeedMaster ${speedMaster}`)
  lines.push('Step 1')
  return lines
}

/**
 * @returns {{
 *   mode: 'layers',
 *   seqStart: number,
 *   slots: Array<{ key, offset, label }>,
 *   sequences: Record<string, number|null>,
 *   matricks: Record<string, number>,
 *   positions: number,
 *   speedMasters: { beat: number, move: number },
 *   groups: string[],
 *   restricted: boolean,
 *   script: Array<{ type: 'comment'|'cmd', text: string }>,
 *   warnings: string[],
 * }}
 */
export function buildRecipePlan(session = {}) {
  return buildShowPlan(session, true)
}

// A saved layout preference cannot change the programming format. Operator
// routes also require the strict group and preset checks for every build.
export function buildShowPlan(session = {}, protectAll = false) {
  const config = { ...DEFAULT_SHOW_CONFIG, ...(session.show || {}) }
  let slots = LAYER_SLOTS
  const { groups, restricted: protectedGroups, warnings, coloursFor } = programGroups(session)
  const restricted = protectAll || protectedGroups
  const movers = groups.filter((g) => g.attributes?.pt)
  const colorGroups = groups.filter(hasColor)
  const dimmers = groups.filter(g=>g.attributes?.dimmer !== false)
  const flash = dimmers.filter(g=>g.attributes?.flash !== false)
  const sourceRefs = Object.create(null)
  const routeProblems = new Set()
  const checkSource = (g,ref)=>{
    const refs = sourceRefs[g.maGroupName] ??= []
    if (refs.includes(ref)) return
    refs.push(ref)
    const issue = presetProblem(g,ref,config.presetEvidence)
    if (issue) routeProblems.add(issue)
  }
  let hasWhite = false
  const seqStart = Math.max(1, Math.floor(Number(config.seqStart) || DEFAULT_SHOW_CONFIG.seqStart))
  const presetStart = pool => Number(config.presetStarts?.[pool]) || seqStart
  const manualPresets = config.presetMode === 'manual'
  const manualMatricks = config.matricksMode === 'manual'
  // The app's own movement presets (Position pool, from seqStart) are relative phasers, never a position:
  // a list saved from an import of an earlier Disco Pilot build may still name them.
  const storesMovement = movers.length > 0 && config.buildPhasers
  const notOwnMove = (ref) => {
    // Individual destinations can be sparse. Keep all source aims and reject
    // an actual collision with a generated preset after compiling the plan.
    if (!storesMovement || manualPresets) return true
    const [pool, no] = ref.split('.').map(Number)
    return !(pool === PRESET_POOLS.position && no >= presetStart(pool) && no < presetStart(pool) + MOVEMENT_POOL.length)
  }
  const usablePositions = (text) => positionList(text).filter(notOwnMove)
  const positions = movers.length ? usablePositions(config.positionPreset) : []
  // Each mover group's own position presets (the operator's, never invented), else the shared list.
  const ownPositions = Object.keys(config.groupPositions || {}).length > 0
  const groupPositions = (g) => usablePositions(config.groupPositions?.[g.maGroupName] ?? config.positionPreset)
  const moving = movers.filter(g=>g.attributes.motion !== false && groupPositions(g).length)
  for (const mover of movers) {
    const aims = groupPositions(mover)
    if (!aims.length) warnings.push(mover.maGroupName+' · movement held until a base position is approved.')
    for (const ref of aims) checkSource(mover,ref)
  }
  const positionCount = ownPositions ? Math.max(0, ...movers.map((g) => groupPositions(g).length)) : positions.length
  const beat = Number(config.beatSpeedMaster) || 1
  const move = Number(config.moveSpeedMaster) || 2

  const sequences = {}
  for (const slot of slots) sequences[slot.key] = seqStart + slot.offset
  const matricks = {}
  const mapped = NAMED_COLORS.filter((c) => allowedColour(c,session) && String(config.colorPresets?.[c.key] ?? '').trim())
  if (!colorGroups.some((g) => g.colourSource || coloursFor || (config.colorMode === 'presets' ? mapped.length : g.attributes?.rgb))) sequences.colour = null
  if (colorGroups.length && (session.avoidColors||[]).length && (!NAMED_COLORS.some(c=>allowedColour(c,session)) || config.colorMode==='presets' && !mapped.length)) {
    sequences.colour=null
    warnings.push('No permitted colour remains. Remap colours, change the avoid list or leave colour to the desk.')
  }
  if (!positionCount) sequences.position = null
  if (!storesMovement || !moving.length) sequences.movement = null
  if (!dimmers.length) sequences.dimmer = null
  if (groups.length && !dimmers.length) warnings.unshift('No light: no group lets Disco Pilot use its dimmer. The desk must hold the intensity. Check Dimmer in Lights and its permission.')
  if (!dimmers.length && !positionCount) sequences.base = null
  if (!flash.length) { sequences.hit = null; sequences.strobe = null }
  if (!config.buildPhasers) { sequences.dimmer = null; sequences.strobe = null }
  if (!groups.some(g=>hasBeam(g) && (g.attributes.zoom || g.attributes.iris || g.attributes.prism ||
      g.attributes.gobo || (g.attributes.frost && g.attributes.frostOpen?.low)))) sequences.beam = null
  if (sequences.movement != null || sequences.dimmer != null) {
    // A previous check may have moved a Compact variant into a Full-only
    // slot. Reserve the checked numbers before filling in new variants.
    const active = v => config.library !== 'compact' || COMPACT_MATRICKS.includes(v.id)
    const assigned = manualMatricks ? config.manualMatricks : config.matricksSlots
    const reserved = new Set(MATRICKS_POOL.filter(active).map(v => assigned?.[v.id]))
    let index = 0
    MATRICKS_POOL.forEach((variant, i) => {
      if (!active(variant)) return
      const saved = assigned?.[variant.id]
      // Retain legacy gaps for previously built shows. An explicit start
      // requests consecutive slots without changing the effect cue IDs.
      let no = config.matricksStart == null ? seqStart + i : config.matricksStart + index
      if (saved != null) no = saved
      else {
        if (manualMatricks && no > 9999) no = 1
        while (Number.isSafeInteger(no) && reserved.has(no)) no = manualMatricks ? no % 9999 + 1 : no + 1
      }
      matricks[variant.id] = no
      reserved.add(no)
      index++
    })
  }

  const manual = config.sequenceMode === 'manual'
  if (manual) {
    // Keep an operator's per-role choices separate from the last automatic
    // allocation. Suggest a free number only for a newly enabled role.
    slots = slots.filter(s => sequences[s.key] != null)
    const saved = config.manualSequences || {}
    const reserved = new Set(slots.map(s => saved[s.key]))
    let suggestion = seqStart
    slots = slots.map(s => {
      let no = saved[s.key]
      if (no === undefined) {
        if (suggestion > 9999) suggestion = 1
        while (reserved.has(suggestion)) suggestion = suggestion % 9999 + 1
        no = suggestion
        reserved.add(no)
      }
      sequences[s.key] = no
      return { ...s, offset:no - seqStart }
    })
  } else if (restricted) {
    let next = seqStart
    slots = slots.filter(s => sequences[s.key] != null).map((s) => {
      const selected = config.sequenceSlots?.[s.key]
      const no = Number.isSafeInteger(selected) && selected >= next ? selected : next
      next = no + 1
      sequences[s.key] = no
      return { ...s, offset: no - seqStart }
    })
  }
  const script = []
  const comment = (text) => script.push({ type: 'comment', text })
  const cmd = (text) => script.push({ type: 'cmd', text })
  // Preview has its own programmer. ClearActive alone leaves deactivated
  // attributes behind, which another value in the same activation group can
  // reactivate. Knock out our groups before every definition and sequence.
  const fresh = () => {
    cmd('ClearSelection')
    // MAtricks belong to the selection: start every layered store without them.
    // Preview has its own selection and MAtricks; the operator's stay as they are (onPC 2.5.1.1).
    cmd('Reset Selection MAtricks')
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
    cmd(`Set Sequence ${sequences[key]} Property "Tracking" "No"`)
    // Keep the underlying layers active when a flash takes priority.
    cmd(`Set Sequence ${sequences[key]} Property "OffWhenOverridden" "No"`)
  }
  // Layers: the label right after a sequence's first cue, so a build cut short leaves a half-built
  // sequence that can be identified on readback. A new build skips occupied slots.
  const store = (key, cue = 1) => {
    cmd(`Store Sequence ${sequences[key]} Cue ${cue}`)
    label(key)
  }
  const labelCue = (key, cue, text) => cmd(`Label Sequence ${sequences[key]} Cue ${cue} ${quote(text)}`)
  let ownPresets = [] // the presets the layered build stores: { id, ref, label }
  let beamIds = null // Populated only when a recipe program is produced.
  let colourSignatures = {}
  const wada = sequences.colour == null ? null : wadaPlan(session)?.slots
  if (wada && !Object.keys(wada).length) warnings.push('No Wada combinations fit the colour preferences. Using standard palettes.')
  const plan = () => ({
    restricted,
    colourSignatures,
    hasWhite, sourceRefs,
    routes:{dimmer:dimmers.map(g=>g.maGroupName),flash:flash.map(g=>g.maGroupName),movement:moving.map(g=>g.maGroupName)},
    ...(wada && Object.keys(wada).length ? { wada } : {}),
    presets: ownPresets,
    mode: 'layers',
    seqStart,
    slots,
    sequences,
    matricks,
    positions: sequences.position == null ? 0 : positionCount,
    beams: beamIds,
    speedMasters: { beat, move },
    masterBindings: config.masterBindings,
    groups: groups.map((g) => g.maGroupName),
    script,
    warnings,
  })

  if (![beat, move].every((n) => Number.isInteger(n) && n >= 1 && n <= 16) || beat === move || !Number(config.beatSpeedMaster) || !Number(config.moveSpeedMaster)) {
    warnings.push('Choose two different speed masters from 1 through 16 before building.')
    return plan()
  }

  if (restricted && (movers.some(g => groupPositions(g).some(ref => !/^2\.[1-9]\d*$/.test(ref))) ||
    positions.some(ref => !/^2\.[1-9]\d*$/.test(ref)) ||
    (config.colorMode === 'presets' && Object.values(config.colorPresets || {}).some(value => {
      const ref = String(value ?? '').trim()
      return ref && !/^4\.[1-9]\d*$/.test(ref)
    })))) {
    warnings.push('Use numbered position and colour presets only, for example 2.1 and 4.1.')
    return plan()
  }

  if (!groups.length) {
    warnings.push(restricted ? 'No eligible fixture groups. Assign a role or map a position and check the palette.' : 'No fixture groups with a name — nothing to build.')
    return plan()
  }

  const activeSlots = slots.filter(s => sequences[s.key] !== null)
  if (!Number.isSafeInteger(Number(config.seqStart)) || Number(config.seqStart) < 1 ||
      activeSlots.some(({key}) => !Number.isSafeInteger(sequences[key]) || sequences[key] < 1 || sequences[key] > 9999)) {
    warnings.push('Use distinct whole sequence numbers from 1 through 9999.')
    return plan()
  }
  const duplicate = activeSlots.find((s,i) => activeSlots.findIndex(other => sequences[other.key] === sequences[s.key]) !== i)
  if (duplicate) {
    const no = sequences[duplicate.key]
    const names = slots.filter(s => sequences[s.key] === no).map(s => s.label.replace(/^DP /,''))
    warnings.push(`Sequence ${no} is assigned to ${names.join(' and ')}. Choose a different number for each.`)
    return plan()
  }
  const destinations = slots.map(s => sequences[s.key]).filter(Boolean).join(', ')
  const matricksNos = Object.values(matricks).sort((a,b) => a - b)
  if (matricksNos.some((no) => !Number.isSafeInteger(no) || no < 1 || no > 9999)) {
    routeProblems.add('Use whole MAtricks numbers from 1 to 9999.')
  }
  const repeated = matricksNos.find((n,i) => n === matricksNos[i-1])
  if (repeated != null) routeProblems.add(`MAtricks ${repeated} is assigned twice. Choose a different number for each pattern.`)
  const matDescription = manualMatricks ? matricksNos.join(', ') : `${matricksNos[0]}–${matricksNos.at(-1)}`
  const matricksText = matricksNos.length ? ', MAtricks ' + matDescription : ''
  comment(`Disco Pilot show — sequences ${destinations}${matricksText}`)
  comment('Generated program. Each layered cue references presets through recipe lines.')
  comment('Built in Preview, so your programmer and the stage are left as they are.')
  cmd('Preview On')
  if (!config.masterBindings?.beat) cmd(`Label Master 3.${config.beatSpeedMaster} ${quote(SPEED_MASTER_LABELS.beat)}`)
  if (!config.masterBindings?.move && Number(config.moveSpeedMaster) !== Number(config.beatSpeedMaster)) { // the engine drives it live either way
    cmd(`Label Master 3.${config.moveSpeedMaster} ${quote(SPEED_MASTER_LABELS.move)}`)
  }

  recipeLayers()
  const sources = new Set(Object.values(sourceRefs).flat())
  const used = new Map()
  for (const {ref,label} of ownPresets) {
    if (!/^[1-9]\d*\.[1-9]\d{0,3}$/.test(ref)) routeProblems.add('Use an earlier preset start. Each pool must fit between 1 and 9999.')
    if (used.has(ref)) routeProblems.add(`Preset ${ref} is assigned to ${used.get(ref)} and ${label}. Choose different numbers.`)
    if (manualPresets && sources.has(ref)) routeProblems.add(`Preset ${ref} is an existing recipe source. Choose another number for ${label}.`)
    used.set(ref,label)
  }
  if (routeProblems.size || !Object.values(sequences).some(Boolean)) {
    script.length=0
    warnings.push(...(routeProblems.size ? routeProblems : ['No permitted routes. Review fixture permissions.']))
  }
  return plan()

  /**
   * The layered layout, built with recipes (docs/adr/0001, amendment): the app first stores its own
   * presets (values and phasers, in Preview, the only programmer work) and its MAtricks; then every cue
   * is recipe lines only, each a group, a preset and (effects) a MAtricks, made in edit recipe mode
   * (manual: edit-recipe-mode, keyword_editrecipe) and stored; the store cooks the cue. Relative pan/tilt
   * offsets stay values inside the movement presets: they are offsets around the operator's position
   * presets, not preset material. Command shapes as read back on onPC 2.5.1.1.
   */
  function recipeLayers() {
    const own = []
    const next = Object.fromEntries(Object.keys(PRESET_POOLS).map((k) => [k, presetStart(PRESET_POOLS[k])]))
    // Address by definition, not by its index. Adding a group, changing a
    // palette or hiding an effect must not transfer its number to a neighbour.
    const reserved = new Set()
    if (manualPresets) for (const [id,no] of Object.entries(config.manualPresets || {})) {
      reserved.add(id.split(':')[0] + '.' + no)
    }
    const ownPreset = (kind, key, label, option, values) => {
      const pool = PRESET_POOLS[kind]
      const id = pool + ':' + key
      let no = manualPresets ? config.manualPresets?.[id] : undefined
      if (no === undefined) {
        if (manualPresets) {
          if (next[kind] > 9999) next[kind] = 1
          for (let i=0; i<9999 && reserved.has(pool + '.' + next[kind]); i++) next[kind] = next[kind] % 9999 + 1
          if (reserved.has(pool + '.' + next[kind])) routeProblems.add('No unused manual numbers remain in preset pool '+pool+'.')
        }
        no = next[kind]++
      }
      if (!Number.isSafeInteger(no) || no < 1 || no > 9999) routeProblems.add('Use whole preset numbers from 1 to 9999.')
      const ref = `${pool}.${no}`
      reserved.add(ref)
      fresh()
      values()
      // /NoConfirmation: without it a store can open a pop-up (store mode, or preset mode when the values
      // suggest another) that blocks every later command, and only the last option counted (onPC 2.5.1.1).
      cmd(`Store Preset ${ref} /${option} /NoConfirmation`)
      cmd(`Label Preset ${ref} ${quote(`DP ${label}`)}`)
      own.push({ id, ref, label: `DP ${label}` })
      return ref
    }
    ownPresets = own

    if (!colorGroups.length) warnings.push('No group has RGB or a colour wheel — looks will not change colour.')
    if (!coloursFor && config.colorMode === 'rgb' && colorGroups.some((g) => !g.attributes?.rgb)) {
      warnings.push('Colour-wheel groups are skipped in RGB mode. Use "my colour presets" to include them.')
    }
    if (config.colorMode === 'presets' && !mapped.length) warnings.push('Colour mode is "my colour presets" but no preset numbers are filled in.')

    // ── The app's own presets ───────────────────────────────────────────────
    comment('')
    comment(manualPresets ? 'Presets — individually assigned numbers' : `Presets ${Object.values(PRESET_POOLS).map((p) => `${p}.${presetStart(p)}…`).join(', ')} — the values every cue refers to`)
    const full = dimmers.length && ownPreset('dimmer', 'full', 'Full', 'Universal', () => { select(dimmers); cmd('Attribute "Dimmer" At 100') })
    const rgbPresets = new Map()
    /** The preset a colour group takes for a colour: the operator's (presets mode) or the app's own RGB preset. */
    const colourPreset = (group, color) => {
      if (group.colourSource && color.key!=='white' && color.l!==100) {
        const ref = group.colourSource.preset
        if (!/^4\.[1-9]\d*$/.test(ref)) routeProblems.add('Invalid colour reference')
        checkSource(group,ref)
        return ref
      }
      if (coloursFor && (config.colorMode === 'presets' || !group.attributes?.rgb)) {
        // Already resolved against legal mappings. Never remap to an excluded preset.
        const ref = String(config.colorPresets[color.key]).trim()
        checkSource(group,ref)
        return ref
      }
      if (config.colorMode === 'presets') {
        if (!mapped.length) return null
        const ref = String(config.colorPresets[nearestNamedColor(color, mapped).key]).trim()
        checkSource(group,ref)
        return ref
      }
      if (!group.attributes?.rgb) return null
      const [r, g, b] = hslToRgbPercent(color)
      const key = `${r}/${g}/${b}`
      if (!rgbPresets.has(key)) {
        rgbPresets.set(key, ownPreset('colour', key, `RGB ${key} mix`, 'Universal', () => {
          select(colorGroups.filter((x) => x.attributes?.rgb))
          cmd(`Attribute "ColorRGB_R" At ${r}`)
          cmd(`Attribute "ColorRGB_G" At ${g}`)
          cmd(`Attribute "ColorRGB_B" At ${b}`)
        }))
      }
      return rgbPresets.get(key)
    }
    const colourLines = (colours, layout = 'alternate', cue) => {
      const assigned = coloursFor?.(colours[0],cue)
      const eligible = wada && !coloursFor && config.colorMode === 'rgb' ? colorGroups.filter(g => g.attributes?.rgb) : colorGroups
      return eligible.map((group, i) => {
        const color = assigned ? assigned.get(group.maGroupName) : colours[colourIndex(layout, i, eligible.length, colours.length)]
        return { group, preset: colourPreset(group, color) }
      }).filter(line => line.preset)
    }
    const colourCues = sequences.colour == null ? [] : COLOUR_POOL.map((entry) => colourLines(colourEntryColors(entry, session), entry.layout, entry.id))
    if (!manualPresets && coloursFor && config.colorMode === 'rgb' && colourCues.some(lines =>
      lines.some(line => !line.group.attributes.rgb && own.some(p => p.ref === line.preset)))) {
      // A shared reference would replace a wheel preset with our own RGB mix.
      script.length = 0
      ownPresets = []
      warnings.push('A mapped wheel colour overlaps a generated RGB preset. Change the start number or the mapped preset.')
      return
    }
    colourSignatures = Object.fromEntries(colourCues.map((lines, i) => [COLOUR_POOL[i].id, lines.map((l) => l.preset).join('|')]))
    // Stage hits raise intensity without replacing the programmed palette.
    const distinct = new Set(Object.values(colourSignatures)).size
    if (distinct && distinct < colourCues.length) warnings.push(distinct+' distinct colour results across '+colourCues.length+' cues. Other calls repeat the same sources.')
    const whiteRef = config.colorPresets?.white
    const genuine = config.colorMode === 'rgb' || (whiteRef && whiteSource(config.presetEvidence?.[whiteRef]))
    const white = coloursFor || !genuine || !flash.length ? [] : colorGroups.filter(g=>flash.includes(g))
      .map(group=>({group,preset:config.colorMode==='rgb'?colourPreset(group,{ h:0,s:0,l:100 }):whiteRef})).filter(l=>l.preset)
    if (config.colorMode==='presets') for (const {group,preset} of white) checkSource(group,preset)
    hasWhite = white.length > 0 && white.length === groups.length
    if (!hasWhite) warnings.push('All White unavailable. Check flash permission and measured white coverage on every group.')

    const effectPresets = (pool, list, kind, speedMaster, relative) => Object.fromEntries(pool.map((entry) => [entry.id,
      ownPreset(kind, entry.id, entry.label, 'Universal', () => { select(list); phaserLines(entry, { speedMaster, relative }).forEach(cmd) })]))
    const dimmerFx = sequences.dimmer == null ? {} : effectPresets(DIMMER_POOL, dimmers, 'dimmer', beat, false)
    const strobe = sequences.strobe == null ? null : effectPresets([STROBE], flash, 'dimmer', beat, false).strobe
    const moveFx = sequences.movement == null ? {} : effectPresets(MOVEMENT_POOL, moving, 'position', move, true)
    const beamGroups = groups.filter(hasBeam)
    // Frost only where the reader found the type's "open" channel set; a frosted value only where open
    // is at DMX 0 (one type seen on the console has frost in at 0 and open higher up).
    const frostValue = (group, value) => (value && group.attributes.frostOpen.low ? value : { set: group.attributes.frostOpen.set })
    const noFrost = groups.filter((g) => g.attributes?.frost && !g.attributes.frostOpen).map((g) => g.maGroupName)
    if (noFrost.length) warnings.push(`No frost for ${noFrost.join(', ')}: which value is open is not known for the fixture type (import from the console to read it).`)
    const openFrost = beamGroups.filter((g) => g.attributes?.frostOpen && !g.attributes.frostOpen.low).map((g) => g.maGroupName)
    if (openFrost.length) warnings.push(`Frost stays open on ${openFrost.join(', ')}: open is not at DMX 0 on that type, so a frosted value is not known.`)
    // An entry that needs an attribute no group has would store an empty preset (verifyPart rejects it): skip it.
    const beamTargets = entry => {
      const flags = Object.keys(entry.steps?.[0] || entry.values).map(k=>BEAM_FLAGS[k])
      const required = flags.length > 1 ? flags.filter(f=>f!=='zoom') : flags
      return beamGroups.filter(g=>required.every(f=>g.attributes[f] && (f!=='frost' || g.attributes.frostOpen?.low)))
    }
    const beams = sequences.beam == null ? [] : BEAM_POOL.filter(entry=>beamTargets(entry).length).map((entry) => ({
      entry,
      // Global: per fixture type, so a gobo or prism slot is that type's own channel set.
      preset: ownPreset('beam', entry.id, entry.label, 'Global', () => {
        if (entry.needs) {
          select(groups.filter((g) => g.attributes?.[entry.needs]))
          for (const [attr, value] of Object.entries(entry.values)) cmd(beamValue(attr, value))
          return
        }
        // Explicitly reopen supported optics on other groups so a previous
        // gobo, prism or frost cannot linger after switching to this cue.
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
      groups: entry.needs ? beamTargets(entry) : beamGroups,
    }))

    const pools = Object.values(PRESET_POOLS).map((pool) => own.filter((p) => p.ref.startsWith(`${pool}.`)).map((p) => p.ref)).filter((l) => l.length)
    if (!manualPresets) warnings.push(`It also writes ${own.length} presets of its own: ${pools.map((l) => (l.length > 1 ? `${l[0]}–${l.at(-1).split('.')[1]}` : l[0])).join(', ')}, under the same check.`)


    // ── MAtricks variants: the pool objects the effect recipe lines refer to ─
    if (matricksNos.length) {
      comment('')
      comment(`MAtricks ${matDescription} — how effects spread over the fixtures`)
      cmd('ClearSelection')
      MATRICKS_POOL.filter((v) => matricks[v.id] != null).forEach((variant) => {
        cmd('Reset Selection MAtricks')
        for (const [property, value] of Object.entries(variant.matricks)) cmd(`Set Selection MAtricks "${property}" ${value}`)
        // The phase spread lives in the MAtricks object now, not in each cue (keyword_matricks: "SpeedFromX").
        cmd(`Set Selection MAtricks "PhaseFromX" ${variant.phase[0]}`)
        cmd(`Set Selection MAtricks "PhaseToX" ${variant.phase[1]}`)
        cmd(`Store MAtricks ${matricks[variant.id]}`)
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
        for (const line of lines) {
          cmd(groupRef(line.group.maGroupName))
          cmd(`At Preset ${line.preset}`)
        }
        store(key, cue)
        // Right after its store, so a sequence cut short is short of cues, not of MAtricks on a cue it holds.
        lines.forEach((line, k) => { if (line.matricks) cmd(`Assign MAtricks ${line.matricks} At Sequence ${sequences[key]} Cue ${cue} Part 0.${k + 1}`) })
        if (text) labelCue(key, cue, text)
      }
      cmd('EditRecipe')
      after()
    }
    const positionLines = (i) => movers.flatMap((g) => {
      const list = groupPositions(g)
      return list.length ? [{ group: g, preset: list[i % list.length] }] : []
    })
    recipeSequence('base', 'DP Base — intensity (+ position)', [{ cue: 1, lines: [...dimmers.map((g) => ({ group: g, preset: full })), ...positionLines(0)] }])
    recipeSequence('colour', 'DP Colour — one cue per palette', colourCues.map((lines, i) => ({ cue: i + 1, lines, text: (wada?.[COLOUR_POOL[i].id] ? wadaLabel(wada[COLOUR_POOL[i].id].number) + ' · ' : '') + COLOUR_POOL[i].label })))
    recipeSequence('position', 'DP Position — one cue per position', Array.from({ length: sequences.position == null ? 0 : positionCount }, (_, i) => {
      const lines = positionLines(i)
      const label = 'Position ' + lines.map(l => l.group.maGroupName + ' ' + l.preset).join(', ')
      // The routed references remain in the recipe and matrix. Keep the optional
      // display label short enough for the desk and the guarded OSC command.
      const text = new TextEncoder().encode(label).length <= 96 ? label : 'Position ' + (i + 1) + ' · ' + lines.length + ' groups'
      return {cue:i+1,lines,text}
    }))
    recipeSequence('hit', 'DP Hit — flashed on a drop', [{ cue: 1, lines: [...flash.map((g) => ({ group: g, preset: full })), ...white] }],
      () => cmd(`Set Sequence ${sequences.hit} Property "Priority" "High"`))
    const effectCuesOf = (pool, presets, list) => pool.flatMap((entry) => MATRICKS_POOL.filter((v) => matricks[v.id] != null).map((variant) => ({
      cue: effectCue(pool, entry.id, variant.id),
      lines: list.map((g) => ({ group: g, preset: presets[entry.id], matricks: matricks[variant.id] })),
      text: `${entry.label} ${variant.label}`,
    })))
    recipeSequence('dimmer', `DP Dimmer FX — cue = effect×100 + MAtricks variant, on Speed ${beat}`, effectCuesOf(DIMMER_POOL, dimmerFx, dimmers))
    // The engine runs movement on its temp fader (its size); raising the temp after Goto and Off then plays that cue
    // again, not cue 1 (read back on onPC 2.5.1.1).
    recipeSequence('movement', `DP Movement — cue = form×100 + MAtricks variant, on Speed ${move}`, effectCuesOf(MOVEMENT_POOL, moveFx, moving),
      () => cmd(`Set Sequence ${sequences.movement} Property "RestartMode" "Current Cue"`))
    recipeSequence('strobe', 'DP Strobe — fast dimmer phaser above the effects', strobe ? [{ cue: 1, lines: flash.map((g) => ({ group: g, preset: strobe })) }] : [],
      () => cmd(`Set Sequence ${sequences.strobe} Property "Priority" "High"`))
    beamIds = beams.map((b) => b.entry.id)
    recipeSequence('beam', 'DP Beam — one cue per beam entry', beams.map((b) => ({ cue: poolCue(BEAM_POOL, b.entry.id), lines: b.groups.map((g) => ({ group: g, preset: b.preset })), text: b.entry.label })))

    comment('')
    fresh()
    cmd('Preview Off')
  }
}

/** Script as text: one command per line, `#` starts a comment. */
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
 * their default name and level.
 */
export function removalCommands(plan, dump) {
  const seqNames = new Map((dump?.seq || []).map((s) => [s.no, s.name]))
  const matNames = new Map((dump?.mat || []).map((m) => [m.no, m.name]))
  const start = plan.seqStart
  const sequences = new Set()
  // Earlier releases used these labels at fixed offsets. Only removal
  // recognises them, so an existing installation can still be cleaned up.
  const previousLabels = ['DP Looks', null, 'DP Move Circle', 'DP Move Pan', 'DP Move Tilt', 'DP Dim Pulse', 'DP Hit']
  for (const { offset, label } of LAYER_SLOTS) {
    const name = seqNames.get(start + offset)
    if (isOwnName(name, label) || isOwnName(name, previousLabels[offset])) sequences.add(start + offset)
  }
  // Any variant's label in any slot of the block: a pool reordered since the build still leaves nothing behind.
  const variantLabels = MATRICKS_POOL.map(matricksLabel)
  const matricks = MATRICKS_POOL.map((v, i) => start + i).filter((no) => variantLabels.some((label) => isOwnName(matNames.get(no), label)))
  const numbers = [...sequences].sort((a, b) => a - b)
  // The app's own presets: a slot in its pools and block whose name is a label this plan gives.
  // The reader can include other setups further up the pool. Never scan to the end of its block.
  const refs = new Set(plan.presets.map((p) => p.ref))
  const presets = (dump?.presets || [])
    .filter((p) => refs.has(`${p.pool}.${p.no}`) && isOwnPresetName(p.name) && privatePreset(p, sequences))
    .map((p) => `${p.pool}.${p.no}`)
  // A speed master Build claimed was default-named at its default level (the clobber check allows no other),
  // so it goes back to exactly that: "Speed n" at 60 BPM.
  const speed = new Map((dump?.speed || []).map((m) => [m.no, m.name]))
  const masters = [...new Set(Object.entries(plan.speedMasters || {}).filter(([role]) => !plan.masterBindings?.[role]).map(([,no]) => no))]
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
