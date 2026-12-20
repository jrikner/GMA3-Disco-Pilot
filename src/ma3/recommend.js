/**
 * Recommended setup from an imported show (see reader.js for the dump shape).
 * Pure: takes the dump and the current show settings, returns suggestions the
 * operator reviews before anything is applied.
 */

import { denyAll, memberProblem, presetEvidence, presetProblem, reviewedGroup } from '../fixtures/routes.js'
import { groupRef } from './commands.js'
import { DEFAULT_SHOW_CONFIG, MATRICKS_POOL_SIZE, NAMED_COLORS, buildRecipePlan, hslToRgbPercent } from './showPlan.js'
import { DEFAULT_CHECKED_RANGE, isOwnPresetName, speedMasterUntouched } from './clobber.js'

// Groups that are a slice of another group make poor default picks.
const SUBSET_NAME = /\b(odd|even|left|right|inner|outer|every|half|sl|sr|mirror)\b|\d\s*\/\s*\d/i
// Flames, CO2, fog and the like must never be driven by a beat detector.
const HAZARD_NAME = /flame|fire|pyro|co2|jet|spark|confetti|haze|fog|smoke|blower/i
const HAZARD_ATTRS = /^(Safety|Fog|Haze|Blower|Effects)/
// MAC Aura XIP Basic exposes onboard light macros as Effects channels.
// Match the console fixture type and capabilities, never the group label.
const AURA_FX = /^Effects(?:[12](?:Rate)?|Sync)$/
function auraWash(type) {
  return /^MAC Aura XIP$/i.test(type?.name?.trim()) && /^Basic$/i.test(type?.mode?.trim()) &&
    Array.isArray(type.attrs) && ['Dimmer', 'Pan', 'Tilt', 'ColorRGB_R', 'ColorRGB_G', 'ColorRGB_B']
      .every(attr => type.attrs.includes(attr))
}

function effectsReason(name, members, types) {
  if (HAZARD_NAME.test(name)) return 'Group name matches an effects device'
  for (const [index] of members) {
    const type = types[index - 1]
    if (HAZARD_NAME.test(type?.name)) return type.name
    const wash = auraWash(type)
    const attr = type?.attrs?.find(a => HAZARD_ATTRS.test(a) && !(wash && AURA_FX.test(a)))
    if (attr) return [type.name, attr].filter(Boolean).join(' · ')
  }
  return ''
}
const COLOR_ALIASES = {
  red: ['red', 'röd'],
  orange: ['orange', 'amber'],
  yellow: ['yellow', 'gul'],
  green: ['green', 'grön'],
  cyan: ['cyan', 'turquoise', 'aqua'],
  blue: ['blue', 'blå'],
  purple: ['purple', 'violet', 'lila', 'lavender'],
  magenta: ['magenta', 'pink', 'rosa'],
  white: ['white', 'vit', 'open'],
}
const POSITION_WORDS = ['home', 'center', 'centre', 'straight down', 'mid', 'down', 'front', 'default']
const MAX_LOOK_POSITIONS = 6
const MAX_COLOR_DISTANCE = 60 // of ~173 possible; beyond this a preset is a different colour
const MAX_NAMED_DISTANCE = 100 // a preset the operator named exactly after the colour gets more room
const NAME_ONLY_DISTANCE = 30 // a preset with no readable values but an exact colour name

const OPEN_SET = /^(open|off|out|clear|no frost|frost off|none)\b/i
function frostOpen(sets) {
  if (!Array.isArray(sets)) return null
  const i = sets.findIndex(([name]) => OPEN_SET.test(String(name ?? '').trim()))
  return i < 0 ? null : { set: i + 1, low: Number(sets[i][1]) === 0 }
}

/** What a fixture type can do, in the app's terms, from its real attribute names. */
export function classifyType(type) {
  const attrs = type.attrs || []
  const has = (prefix) => attrs.some((a) => a.startsWith(prefix))
  const rgb = ['ColorRGB_R', 'ColorRGB_G', 'ColorRGB_B'].every((a) => attrs.includes(a))
  const cmy = ['ColorRGB_C', 'ColorRGB_M', 'ColorRGB_Y'].every((a) => attrs.includes(a))
  const attributes = {
    pt: attrs.includes('Pan') && attrs.includes('Tilt'),
    rgb,
    // "Colour wheel" is the app's flag for "has colour, but not by RGB mixing".
    colorWheel: has('Color1') || has('Color2') || (cmy && !rgb),
    strobe: has('Shutter'),
    dimmer: attrs.includes('Dimmer'),
    zoom: attrs.includes('Zoom'),
    iris: attrs.includes('Iris'),
    gobo: has('Gobo'),
    prism: has('Prism'),
    frost: has('Frost'),
    // Which Frost1 channel set is "open" (`fr`: the reader's [name, DMX from] list, counted across the
    // channel's functions like `At ChannelSet n`); `low` when it starts at DMX 0. null: not known.
    frostOpen: frostOpen(type.fr),
  }
  const name = `${type.name} ${type.mode}`
  let fixtureType = 'Other'
  if (attributes.pt) {
    if (attributes.gobo) fixtureType = attributes.zoom ? 'Moving Head (Spot)' : 'Moving Head (Beam)'
    else fixtureType = 'Moving Head (Wash)'
  } else if (/strob|strike/i.test(name)) fixtureType = 'Strobe'
  else if (/blind|mole/i.test(name)) fixtureType = 'Blinder'
  else if (rgb) fixtureType = /bar|batten|line|pixel/i.test(name) ? 'LED Bar / Batten' : 'LED PAR'
  return { fixtureType, attributes }
}

export function recommendGroups(dump) {
  const nameCount = new Map()
  const key = value => String(value ?? '').trim().toLowerCase()
  for (const g of dump.groups) nameCount.set(key(g.name), (nameCount.get(key(g.name)) || 0) + 1)

  const rows = dump.groups.map((g) => {
    const [typeIndex, typeCount] = [...(g.t || [])].sort((a, b) => b[1] - a[1])[0] || []
    const type = dump.types[typeIndex - 1]
    const { fixtureType, attributes } = type ? classifyType(type) : { fixtureType: 'Other', attributes: {} }
    const name = String(g.name ?? '')
    const members = g.members?.map(m => {
      const t = dump.types[m.ti - 1]
      const info = t && classifyType({...t, attrs:m.attrs})
      const reason = effectsReason('', [[m.ti]], dump.types)
      const unsafe = (m.attrs || []).find(a=>HAZARD_ATTRS.test(a) && !(auraWash(t) && AURA_FX.test(a)))
      return { ...m, type:t?.name, mode:t?.mode, frost:t?.fr, capabilities:info?.attributes,
        effect:!!(reason || unsafe), reason:reason || unsafe, unknown:!info || info.fixtureType==='Other' }
    })
    const evidence = members && {show:dump.show,pool:g.pool || dump.pool,no:g.no,count:g.n,members}
    // Never use a parent fixture's union of cells as proof for selected channels.
    if (members) for (const k of Object.keys(attributes)) {
      if (!members.every(m=>m.capabilities?.[k] && (k!=='frostOpen' || JSON.stringify(m.capabilities[k])===JSON.stringify(attributes[k])))) attributes[k]=false
    }
    const hazardReason = effectsReason(name, g.t || [], dump.types)
    const issue = memberProblem({evidence}) || (typeCount !== g.n && !evidence ? 'Mixed selection · reimport with member data' : '')
    return {
      no: g.no,
      name,
      count: g.n,
      typeIndex,
      typeName: type?.name || 'Unknown',
      pure: Boolean(type) && typeCount === g.n && !issue,
      evidence, issue,
      // A single effects device in a mixed group is enough to exclude the group.
      hazard: Boolean(hazardReason || (issue && !members)),
      hazardReason,
      fixtureType,
      attributes,
      // By name when the name is safe on the command line, else by number.
      maGroupName: name && nameCount.get(key(name)) === 1 && name === name.trim() && !/["*?;\r\n]/.test(name) && !/^\d/.test(name) && groupRef(name).startsWith('Group "') ? name : String(g.no),
      recommended: false,
    }
  })

  // One group per fixture type: the largest that holds only that type.
  // Unrecognised types ("Other": plain dimmers, media servers, house lights) are left for the operator.
  const best = new Map()
  for (const row of rows) {
    const usable = row.pure && !row.hazard && row.fixtureType !== 'Other'
    if (!usable || SUBSET_NAME.test(row.name)) continue
    const current = best.get(row.typeIndex)
    if (!current || row.count > current.count) best.set(row.typeIndex, row)
  }
  for (const row of best.values()) row.recommended = true
  return rows
}

// Old setups only stored a boolean. Reconsider it on an explicit console
// check, and only for a complete, unambiguous single-type Aura group.
export function refreshAuraGroups(session, dump) {
  if (!session.fixtureGroups?.some(g => g.hazard && !g.hazardReason)) return session
  const rows = recommendGroups(dump)
  let changed = false
  const fixtureGroups = session.fixtureGroups.map(group => {
    if (!group.hazard || group.hazardReason || group.fixtureType !== 'Moving Head (Wash)') return group
    const matches = rows.filter(r => group.id === 'ma-' + r.no)
    const row = matches[0]
    if (matches.length !== 1 || row.hazard || row.maGroupName !== group.maGroupName ||
        !Number.isInteger(row.count) || row.count < 1) return group
    const members = dump.groups.find(g => g.no === row.no).t
    const type = dump.types[row.typeIndex - 1]
    if (members?.length !== 1 || members[0][1] !== row.count || !auraWash(type) ||
        !type.attrs.some(a => AURA_FX.test(a))) return group
    changed = true
    const { hazard, ...wash } = group
    return wash
  })
  return changed ? { ...session, fixtureGroups, builtAt: null, builtLibrary: null } : session
}

/** Stage colour of a preset from its first fixture's values, or null. */
export function presetRgb(preset) {
  const v = Object.fromEntries(preset.c || [])
  let rgb = null
  if ('ColorRGB_R' in v && 'ColorRGB_G' in v && 'ColorRGB_B' in v) rgb = [v.ColorRGB_R, v.ColorRGB_G, v.ColorRGB_B]
  else if ('ColorRGB_C' in v && 'ColorRGB_M' in v && 'ColorRGB_Y' in v) rgb = [100 - v.ColorRGB_C, 100 - v.ColorRGB_M, 100 - v.ColorRGB_Y]
  if (!rgb) return null
  const white = v.ColorRGB_W || 0
  const lifted = rgb.map((x) => Math.min(100, x + white))
  const peak = Math.max(...lifted)
  return peak < 1 ? null : lifted.map((x) => Math.round((x / peak) * 100))
}

function recommendColors(dump) {
  const presets = dump.color.map((p) => ({ ...p, rgb: presetRgb(p), words: String(p.name ?? '').toLowerCase().trim() }))
  const out = {}
  for (const color of NAMED_COLORS) {
    const target = hslToRgbPercent(color)
    const aliases = COLOR_ALIASES[color.key] || [color.key]
    let best = null
    for (const p of presets) {
      const exactName = aliases.includes(p.words)
      let distance
      if (p.rgb) distance = Math.hypot(...p.rgb.map((x, i) => x - target[i]))
      else if (exactName) distance = NAME_ONLY_DISTANCE
      else continue
      if (distance > (exactName ? MAX_NAMED_DISTANCE : MAX_COLOR_DISTANCE)) continue
      // An exact name ("PINK") beats a closer shade with another name ("LIGHT PINK").
      const better = !best || (exactName !== best.exactName ? exactName : distance < best.distance)
      if (better) {
        best = { preset: `4.${p.no}`, name: p.name, rgb: p.rgb, distance, exactName, universal: /universal/i.test(p.m || ''), types: p.ty || [] }
      }
    }
    if (best) out[color.key] = best
  }
  return out
}

/** Position presets never offered: aimed at the crowd or the ceiling, or not a position at all. */
export const UNSAFE_POSITION = /blind|audience|\bup\b|release|remove/

function recommendPosition(dump) {
  for (const [rank, word] of POSITION_WORDS.entries()) {
    const hit = dump.pos.find((p) => String(p.name ?? '').toLowerCase().includes(word) && !UNSAFE_POSITION.test(String(p.name).toLowerCase()))
    if (!hit) continue
    // Siblings for the looks to cycle through: same name prefix ("Group A …"), nothing aimed at the crowd or ceiling.
    // With no prefix (the word starts the name) only presets that name a position word qualify.
    // ponytail: name-prefix heuristic; read real pan/tilt values from the presets if it picks badly.
    const name = String(hit.name).toLowerCase()
    const prefix = name.slice(0, name.indexOf(word))
    // A name that starts with the word ("Home") has no prefix, which every preset would match: then only
    // presets that are themselves named by a position word join, never "Crowd" or "Mirror ball".
    const more = dump.pos.filter((p) => {
      const n = String(p.name ?? '').toLowerCase().trim()
      const family = prefix ? n.startsWith(prefix) : POSITION_WORDS.some((w) => n.includes(w))
      return p !== hit && family && !UNSAFE_POSITION.test(n)
    }).slice(0, MAX_LOOK_POSITIONS - 1)
    return { preset: `2.${hit.no}`, name: hit.name, strong: rank < 3, more: more.map((p) => ({ preset: `2.${p.no}`, name: p.name })) }
  }
  return null
}

/**
 * Position presets per mover group: universal ones; global ones holding data for the group's
 * fixture type (`ty`); others only when they hold values for the group's own fixtures (`gr`;
 * an older reader: by type). Never an unsafe name; position words first. A selective preset
 * stored for other fixtures of the same type does nothing to the group (onPC 2.5.1.1: such
 * cues stored no values for it); a global one applies to every fixture of its types.
 * Empty when the reader did not say which types a preset covers (an older reader).
 */
function recommendGroupPositions(dump, groups) {
  if (!dump.pos.some((p) => Array.isArray(p.ty))) return {}
  const rank = (p) => {
    const n = String(p.name ?? '').toLowerCase()
    const i = POSITION_WORDS.findIndex((w) => n.includes(w))
    return i < 0 ? POSITION_WORDS.length : i
  }
  const out = {}
  for (const g of groups.filter((row) => row.attributes.pt)) {
    const list = dump.pos
      .filter(p=>!g.evidence || !presetProblem(g,'2.'+p.no,{['2.'+p.no]:p}))
      .filter((p) => (/universal/i.test(p.m || '') || (Array.isArray(p.gr) ? p.gr.includes(g.no) || (/global/i.test(p.m || '') && (p.ty || []).includes(g.typeIndex)) : (p.ty || []).includes(g.typeIndex)))
        && !UNSAFE_POSITION.test(String(p.name ?? '').toLowerCase()))
      .sort((a, b) => rank(a) - rank(b) || a.no - b.no)
      .slice(0, MAX_LOOK_POSITIONS)
    if (list.length) out[g.no] = list.map((p) => ({ preset: `2.${p.no}`, name: p.name }))
  }
  return out
}

function recommendNumbers(dump, session) {
  const { show } = session
  // Build once at a known start. Each pool moves independently by the same offset.
  const base = 901
  // Applying the proposed numbers resets old per-pool offsets in buildPatch.
  const baseline = { ...show, sequenceMode:'auto', presetMode:'auto', matricksMode:'auto',
    seqStart: base, sequenceSlots: {}, presetStarts: {}, matricksSlots: {}, matricksStart: undefined }
  const plan = buildRecipePlan({ ...session, show: baseline })
  // Only slots emitted by the selected fixture routes can conflict.
  const sequences = plan.slots.map(({ offset }) => base + offset)
  const mats = Object.values(plan.matricks)
  const presets = plan.presets.map(({ ref }) => ref.split('.').map(Number))
  const usedSeq = new Set(dump.seqUsed || [])
  const usedMat = new Set((dump.mat || []).map((m) => m.no))
  const usedPreset = new Set((dump.presets || []).map((p) => `${p.pool}.${p.no}`))
  const [first, last] = dump.seqRange || DEFAULT_CHECKED_RANGE
  const span = Math.max(base, ...sequences, ...mats, ...presets.map(([, no]) => no)) - base
  const checked = (start) => start >= first && start + span <= last
  const free = (start) => {
    const offset = start - base
    return checked(start)
      && sequences.every((no) => !usedSeq.has(no + offset))
      && mats.every((no) => no + offset <= (dump.matSize ?? MATRICKS_POOL_SIZE) && !usedMat.has(no + offset))
      && presets.every(([pool, no]) => !usedPreset.has(`${pool}.${no + offset}`))
  }
  // Prefer the requested slot, then scan forward. For an out-of-range
  // request the import review can offer a checked alternative. Live allocation
  // still requires a fresh read and never wraps to a lower address.
  const floor = Math.max(base, first)
  const ceiling = Math.min(last, 9999) - span
  const requested = Number(show.seqStart)
  let seqStart = Number.isInteger(requested) && free(requested) ? requested : null
  const start = Number.isInteger(requested) && checked(requested) ? Math.max(first, requested) : floor
  for (let n = start; seqStart == null && n <= ceiling; n++) if (free(n)) seqStart = n
  for (let n = floor; seqStart == null && n < start && n <= ceiling; n++) if (free(n)) seqStart = n

  const speedFree = (dump.speed || []).filter(speedMasterUntouched).map((m) => m.no)
  const keep = (no) => speedFree.includes(no)
  const spare = speedFree.filter((no) => no !== show.beatSpeedMaster && no !== show.moveSpeedMaster)
  const beatSpeedMaster = show.masterBindings?.beat || keep(show.beatSpeedMaster) ? show.beatSpeedMaster : spare.shift() ?? null
  const moveSpeedMaster = show.masterBindings?.move || keep(show.moveSpeedMaster) ? show.moveSpeedMaster : spare.shift() ?? null

  const describe = (no) => {
    const m = (dump.speed || []).find((x) => x.no === no)
    if (!m) return 'unknown'
    if (m.refs === 0 && /^speed\s*\d+$/i.test(m.name)) return typeof m.fader === 'number' ? `${m.name}, level moved to ${m.fader}` : `${m.name}, level not read`
    return `${m.name}, used ${m.refs} times`
  }
  return {
    seqStart,
    offsets: plan.slots.map(slot => slot.offset),
    seqConflict: !checked(show.seqStart) ? 'not-checked' : !free(show.seqStart),
    beatSpeedMaster,
    moveSpeedMaster,
    beatConflict: keep(show.beatSpeedMaster) ? null : describe(show.beatSpeedMaster),
    moveConflict: keep(show.moveSpeedMaster) ? null : describe(show.moveSpeedMaster),
  }
}

/**
 * Ticked groups the matched colour presets hold no values for. A global
 * preset only reaches the fixture types it was stored with, so building
 * looks from presets would leave these groups without colour.
 */
export function uncoveredGroups(rec, groupNos) {
  const presets = Object.values(rec.colors)
  return rec.groups.filter((g) => {
    if (!groupNos.includes(g.no) || !(g.attributes.rgb || g.attributes.colorWheel)) return false
    const reaching = presets.filter((c) => c.universal || c.types.includes(g.typeIndex)).length
    return reaching < presets.length / 2
  })
}

export function recommend(dump, show = DEFAULT_SHOW_CONFIG, picks = {}, session = {}) {
  const colors = recommendColors({ ...dump, color: (dump.color || []).filter(p => !isOwnPresetName(p.name)) })
  const groups = recommendGroups(dump)
  const ticked = groups.filter((g) => g.recommended).map((g) => g.no)
  // Never the app's own presets as positions: its movement presets are relative phasers.
  // ponytail: by label only; the reader does not say whether a preset holds a phaser or relative values.
  const operatorPos = { ...dump, pos: (dump.pos || []).filter((p) => !isOwnPresetName(p.name)) }
  const rec = {
    groups,
    previous:session.fixtureGroups || [],
    presetEvidence:presetEvidence(dump),
    colors,
    usePresets: Object.keys(colors).length >= 6 && uncoveredGroups({ groups, colors }, ticked).length === 0,
    position: recommendPosition(operatorPos),
    groupPositions: recommendGroupPositions(operatorPos, groups),
  }
  const trial = buildPatch(rec, {
    groupNos: picks.groupNos ?? ticked,
    useColors: picks.useColors ?? rec.usePresets,
    usePosition: picks.usePosition ?? Boolean(rec.position?.strong),
    useNumbers: false,
  }, { ...DEFAULT_SHOW_CONFIG, ...show })
  return { ...rec, numbers: recommendNumbers(dump, { ...session, ...trial }) }
}

/** The session changes for what the operator ticked in the review. */
export function buildPatch(rec, { groupNos, useColors, usePosition, useNumbers }, show = DEFAULT_SHOW_CONFIG) {
  const picked = rec.groups.filter((g) => groupNos.includes(g.no))
  const next = { ...show, presetEvidence:rec.presetEvidence }
  if (useColors) {
    next.colorMode = 'presets'
    next.colorPresets = Object.fromEntries(Object.entries(rec.colors).map(([key, c]) => [key, c.preset]))
  }
  if (usePosition && rec.position) {
    next.positionPreset = [rec.position, ...(rec.position.more || [])].map((p) => p.preset).join(', ')
  }
  if (usePosition) {
    // A mover group no preset reaches gets none, rather than the shared list that does not reach it either.
    const own = Object.keys(rec.groupPositions || {}).length ? picked.filter((g) => g.attributes.pt) : []
    next.groupPositions = Object.fromEntries(own.map((g) => [g.maGroupName, (rec.groupPositions[g.no] || []).map((p) => p.preset).join(', ')]))
    if (picked.some(g=>g.evidence)) {
      for (const g of picked.filter(g=>g.attributes.pt)) next.groupPositions[g.maGroupName] ??= ''
    }
  }
  if (useNumbers) {
    for (const key of ['sequenceMode','presetMode','matricksMode']) if (next[key] === 'manual') next[key] = 'auto'
    delete next.sequenceSlots
    delete next.presetStarts
    delete next.matricksSlots
    delete next.matricksStart
    for (const key of ['seqStart', 'beatSpeedMaster', 'moveSpeedMaster']) {
      if (rec.numbers[key] != null) next[key] = rec.numbers[key]
    }
  }
  return {
    fixtureGroups: picked.map((g) => reviewedGroup({
      ...(g.evidence ? {evidence:g.evidence, detected:{fixtureType:g.fixtureType,attributes:{...g.attributes}},
        permissions:g.hazard || g.issue ? denyAll() : {}} : {}),
      id: `ma-${g.no}`,
      fixtureType: g.fixtureType,
      maGroupName: g.maGroupName,
      attributes: { ...g.attributes },
      attributesCustomized: true,
      ...(g.hazard ? { hazard: true, hazardReason: g.hazardReason } : {}),
    },rec.previous?.find(old=>old.id==='ma-'+g.no))),
    show: next,
  }
}
