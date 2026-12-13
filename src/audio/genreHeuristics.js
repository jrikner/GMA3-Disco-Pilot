/**
 * Tempo/genre heuristics tuned on real club audio.
 *
 * The BPM detector reports a raw tempo and MAEST reports genre scores; these
 * helpers reconcile the two (half/double-time folding per genre, EDM↔Techno and
 * Hip-Hop disambiguation by tempo band, and a tempo-only fallback when the
 * genre model is unavailable).
 */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

const BPM_HARMONIC_MULTIPLIERS = [0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2]
const HIPHOP_ALIAS_MULTIPLIERS = [5 / 6, 7 / 8, 8 / 9]
const BPM_GENRE_MAX_STEP_PER_FRAME = 2
const EDM_TECHNO_DISAMBIGUATION_MIN_BPM = 126
const EDM_TECHNO_DISAMBIGUATION_MAX_BPM = 122
const EDM_TECHNO_SCORE_RATIO_THRESHOLD = 0.72
const HIPHOP_DISAMBIGUATION_MAX_BPM = 102
const HIPHOP_DISAMBIGUATION_SCORE_RATIO_THRESHOLD = 0.62
const EDM_TECHNO_REMAP_TO_TECHNO_BPM = 127
const EDM_TECHNO_REMAP_TO_EDM_BPM = 124
export const EDM_TECHNO_REMAP_STABLE_FRAMES = 20
export const HIPHOP_AUTO_REMAP_MIN_BPM = 74
export const HIPHOP_AUTO_REMAP_MAX_BPM = 102
export const HIPHOP_AUTO_REMAP_SCORE_FLOOR = 0.1
export const HIPHOP_AUTO_REMAP_STABLE_FRAMES = 24
export const GENRE_FALLBACK_MIN_STABLE_FRAMES = 18
const BPM_GENRE_RANGES = {
  edm: [110, 145],
  techno: [118, 155],
  hiphop: [70, 105],
  pop: [90, 140],
  eighties: [90, 135],
  latin: [85, 135],
  rock: [85, 155],
  corporate: [70, 130],
  unknown: [60, 200],
}

export function normalizeBpmByGenre(rawBpm, genre, previousBpm = null) {
  if (!Number.isFinite(rawBpm)) return rawBpm

  const [min, max] = BPM_GENRE_RANGES[genre] || BPM_GENRE_RANGES.unknown
  const multipliers = genre === 'hiphop'
    ? [...BPM_HARMONIC_MULTIPLIERS, ...HIPHOP_ALIAS_MULTIPLIERS]
    : BPM_HARMONIC_MULTIPLIERS
  const uniqueMultipliers = [...new Set(multipliers)]
  const candidates = uniqueMultipliers
    .map((multiplier) => rawBpm * multiplier)
    .filter((value) => value >= 60 && value <= 200)

  const inRange = candidates.filter((value) => value >= min && value <= max)
  const pool = inRange.length ? inRange : candidates
  let target = Number.isFinite(previousBpm) ? previousBpm : rawBpm

  // Hip-hop/R&B tracks often show a stable +10-12 BPM alias around 95-105 for
  // true tempos in the mid-80s. Bias candidate selection toward that pocket.
  if (
    genre === 'hiphop'
    && rawBpm >= 95
    && rawBpm <= 105
    && (!Number.isFinite(previousBpm) || previousBpm > 90)
  ) {
    target = rawBpm * 0.85
  }

  let best = pool[0] ?? rawBpm
  let bestDelta = Math.abs(best - target)
  for (let i = 1; i < pool.length; i++) {
    const candidate = pool[i]
    const delta = Math.abs(candidate - target)
    if (delta < bestDelta) {
      best = candidate
      bestDelta = delta
    }
  }

  if (!inRange.length) {
    best = clamp(best, min, max)
  }

  if (Number.isFinite(previousBpm)) {
    const delta = best - previousBpm
    const boundedDelta = clamp(delta, -BPM_GENRE_MAX_STEP_PER_FRAME, BPM_GENRE_MAX_STEP_PER_FRAME)
    best = previousBpm + boundedDelta
  }

  return Math.round(best)
}

export function resolveAmbiguousGenre(result, bpmHint, previousGenre = null) {
  const selectedGenre = result?.genre || 'unknown'
  const entries = Array.isArray(result?.topGenres) ? result.topGenres : []
  const scoreFor = (genre) => {
    const entry = entries.find((item) => item?.genre === genre)
    if (!entry) return 0
    if (Number.isFinite(entry.weighted)) return entry.weighted
    if (Number.isFinite(entry.raw)) return entry.raw
    return 0
  }

  if (!Number.isFinite(bpmHint)) {
    return selectedGenre
  }

  const edmScore = scoreFor('edm')
  const technoScore = scoreFor('techno')
  const hiphopScore = scoreFor('hiphop')
  const technoCloseEnough = technoScore > 0 && technoScore >= (edmScore * EDM_TECHNO_SCORE_RATIO_THRESHOLD)
  const edmCloseEnough = edmScore > 0 && edmScore >= (technoScore * EDM_TECHNO_SCORE_RATIO_THRESHOLD)
  const topScore = Math.max(edmScore, technoScore, hiphopScore, 0)
  const hiphopCloseEnough = hiphopScore > 0 && hiphopScore >= (topScore * HIPHOP_DISAMBIGUATION_SCORE_RATIO_THRESHOLD)

  if (
    (selectedGenre === 'edm' || selectedGenre === 'techno')
    && bpmHint <= HIPHOP_DISAMBIGUATION_MAX_BPM
    && (hiphopCloseEnough || (previousGenre === 'hiphop' && hiphopScore > 0))
  ) {
    return 'hiphop'
  }

  if (
    selectedGenre === 'edm'
    && bpmHint >= EDM_TECHNO_DISAMBIGUATION_MIN_BPM
    && (technoCloseEnough || (previousGenre === 'techno' && technoScore > 0))
  ) {
    return 'techno'
  }

  if (
    selectedGenre === 'techno'
    && bpmHint <= EDM_TECHNO_DISAMBIGUATION_MAX_BPM
    && edmCloseEnough
  ) {
    return 'edm'
  }

  return selectedGenre
}

export function inferFallbackGenreFromBpm(bpm) {
  if (!Number.isFinite(bpm)) return 'unknown'
  if (bpm >= 126) return 'techno'
  if (bpm >= 108 && bpm < 126) return 'edm'
  if (bpm >= 72 && bpm <= 102) return 'hiphop'
  return 'unknown'
}

export function inferEdmTechnoRemapGenre(currentGenre, bpm) {
  if (!Number.isFinite(bpm)) return currentGenre
  if (currentGenre === 'edm' && bpm >= EDM_TECHNO_REMAP_TO_TECHNO_BPM) return 'techno'
  if (currentGenre === 'techno' && bpm <= EDM_TECHNO_REMAP_TO_EDM_BPM) return 'edm'
  return currentGenre
}

export function getTopGenreScore(topGenres, genre) {
  if (!Array.isArray(topGenres) || !genre) return 0
  const match = topGenres.find((entry) => entry?.genre === genre)
  if (!match) return 0
  if (Number.isFinite(match.raw)) return match.raw
  if (Number.isFinite(match.weighted)) return match.weighted
  return 0
}

