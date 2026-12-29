import { normalizeNight } from './night.js'
import { normalizeStage } from './composition.js'
import { normalizeDirection, directPicture, neutral, trims, resolveTrims } from './direction.js'
import { FADE_BEATS } from './looks.js'

export const DEFAULT_PERFORMANCE = Object.freeze({
  type: 'classic',
  night: normalizeNight(), phrase: 0,
  motifs: Object.freeze([]),
  stage: null, direction: null, trims: neutral,
  restraint: 'off', noFlash: false, noStrobe: false, strobeHz: 0,
  energy: 'balanced',
  locks: Object.freeze({ colour: false, position: false, movement: false, dimmer: false, beam: false }),
  fades: Object.freeze({
    colour: FADE_BEATS.colour, movement: FADE_BEATS.effect, dimmer: FADE_BEATS.effect,
    breakdown: FADE_BEATS.breakdown, drop: FADE_BEATS.drop,
  }),
  avoidRepeats: true,
})

export function mergePerformance(current, patch) {
  const locks = { ...current.locks }
  const fades = { ...current.fades }
  for (const key of Object.keys(locks)) {
    if (typeof patch?.locks?.[key] === 'boolean') locks[key] = patch.locks[key]
  }
  for (const key of Object.keys(fades)) {
    const beats = patch?.fades?.[key]
    if (Number.isFinite(beats)) fades[key] = Math.min(32, Math.max(0, beats))
  }
  return Object.freeze({
    type: ['classic', 'band', 'dj'].includes(patch?.type) ? patch.type : current.type ?? 'classic',
    motifs: Array.isArray(patch?.motifs)
      ? Object.freeze(patch.motifs.slice(0,32).map(normalizeDirection).filter(Boolean)) : current.motifs,
    night: patch?.night === undefined ? current.night : normalizeNight(patch.night),
    phrase: [0,4,8,16,32].includes(patch?.phrase) ? patch.phrase : current.phrase,
    stage: patch?.stage === undefined ? current.stage : patch.stage ? normalizeStage(patch.stage) : null,
    trims: trims(current.trims, patch?.trims),
    direction: patch?.direction === undefined ? current.direction : normalizeDirection(patch.direction),
    restraint: ['off', 'moderate', 'high'].includes(patch?.restraint) ? patch.restraint : current.restraint,
    noFlash: typeof patch?.noFlash === 'boolean' ? patch.noFlash : current.noFlash,
    strobeHz: Number.isFinite(patch?.strobeHz) ? Math.min(20, Math.max(0, patch.strobeHz)) : current.strobeHz ?? 0,
    noStrobe: typeof patch?.noStrobe === 'boolean' ? patch.noStrobe : current.noStrobe,
    energy: ['restrained', 'balanced', 'aggressive'].includes(patch?.energy) ? patch.energy : current.energy,
    avoidRepeats: typeof patch?.avoidRepeats === 'boolean' ? patch.avoidRepeats : current.avoidRepeats,
    fades: Object.freeze(fades), locks: Object.freeze(locks),
  })
}

export const energyFactor = (mode) => ({ restrained: 0.7, aggressive: 1.25 }[mode] ?? 1)

// Shape fresh sectionState output only. Never add a layer or lengthen a flash.
export function shapeLayers(layers, section, state, time, built) {
  const { direction } = state.performance
  state.trimState = resolveTrims(state.trimState, state.performance.trims, time ?? 0, section, state.matricks)
  const phase = state.performance.night[state.phase]
  const t = state.trimState.values
  const density = Math.min(t.density, phase?.density ?? 100)
  state.effectiveTrims = density === t.density ? t : {...t,density}
  const motif = directPicture(layers, direction, built, state.program?.variant ?? state.matricks)
  const variant = t.variation > 65 ? state.matricks : t.variation < 35 && built?.includes('unison') ? 'unison' : motif
  // Legacy presets remain exact at centre. A continuous energy request replaces the preset.
  const factor = t.energy === 50 && state.performance.trims.energy === 50
    ? energyFactor(state.performance.energy) : 0.4 + t.energy * 0.012
  const scale = (level, multiplier) => Math.min(phase?.level ?? 100, direction?.level ?? 100, Math.round(level * factor * multiplier))
  if (section !== 'breakdown' || phase) {
    if (phase?.level === 0) layers.movement = layers.dimmer = layers.beam = null
    if (density < 40) layers.beam = null
    if (density < 20) layers.dimmer = null
    if (layers.movement) layers.movement.size = scale(layers.movement.size, t.movement / 50)
    if (layers.dimmer) layers.dimmer.intensity = scale(layers.dimmer.intensity, t.contrast / 50)
  }
  // These are effect levels, never the base intensity or an artist-key preset.
  // Work below the direction and phase ceilings, before applying captured locks.
  if (state.performance.type === 'band' && section !== 'breakdown') {
    const chorus = section === 'drop'
    if (layers.movement) {
      layers.movement.size = Math.round(layers.movement.size * (chorus ? 0.65 : 0.45))
      layers.movement.rate = Math.min(layers.movement.rate, chorus ? 1 : 0.5)
    }
    if (layers.dimmer) {
      layers.dimmer.intensity = Math.round(layers.dimmer.intensity * (chorus ? 0.8 : 0.6))
      layers.dimmer.rate = Math.min(layers.dimmer.rate, 1)
    }
  } else if (state.performance.type === 'dj' && section === 'build') {
    // Scale *after* clipping so even a low-ceiling direction retains headroom.
    // Quantize the ramp to avoid turning continuous detector progress into OSC.
    const step = Math.floor(Math.max(0, Math.min(1, state.program?.progress ?? state.buildPeak ?? 0)) * 4)
    const portion = 0.60 + 0.05 * step
    if (layers.movement) layers.movement.size = Math.round(layers.movement.size * portion)
    if (layers.dimmer) layers.dimmer.intensity = Math.round(layers.dimmer.intensity * portion)
  }
  const variants = { movement: variant, dimmer: variant }
  // An explicit direction or variation trim still takes priority over a recalled pattern.
  if (state.program?.dimmerVariant && !built?.includes(direction?.symmetry) &&
      t.variation >= 35 && t.variation <= 65) variants.dimmer = state.program.dimmerVariant
  for (const [key, locked] of Object.entries(state.performance.locks)) {
    if (!locked) continue
    // A breakdown can park effects without losing their captured state.
    if (section === 'breakdown' && key !== 'colour' && key !== 'position') continue
    state.held[key] ??= { value: layers[key], variant: variants[key] ?? variant }
    layers[key] = state.held[key].value
    variants[key] = state.held[key].variant
  }
  return variants
}
