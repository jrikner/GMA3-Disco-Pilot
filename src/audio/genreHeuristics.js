/**
 * What tempo may add to the genre model's verdict.
 *
 * The tempo the app uses is the tempo detector's, untouched. Tempo is a weak
 * prior on the model's scores: it can tip a close call, never a confident
 * verdict. Before the model's first verdict, tempo alone gives a guess.
 * Separately, a Rock look requires recent drum evidence, even at high confidence. Once accepted it survives
 * a bridge without drums of up to ROCK_HOLD_BARS; then it needs a new verdict with drums.
 * Each rule here was measured with and without it (scripts/eval/genre.mjs).
 */

const FRAME_S = 4096 / 44100 // one BPM detector frame

/** A tempo-consistent genre's score is multiplied by at most this; a verdict ahead by more never changes. */
export const TEMPO_PRIOR = 1.25
export const ROCK_HOLD_BARS = 12
const HIPHOP_MIN_BPM = 60 // half-time hip-hop sits in the 60s
const HIPHOP_MAX_BPM = 102
export const GENRE_FALLBACK_MIN_STABLE_FRAMES = 18

/** The tempo rules, by name, so the accuracy harness can switch them off one at a time. */
export const GENRE_TEMPO_RULES = ['hiphopPrior', 'fallback']

// Tonight's genres are a bias. At startup there is no percussion evidence.
export function initialGenre(contexts) {
  const first = contexts?.[0] || 'edm'
  return first === 'rock' ? 'corporate' : first
}

export function inferFallbackGenreFromBpm(bpm) {
  if (!Number.isFinite(bpm)) return 'unknown'
  if (bpm >= 126) return 'techno'
  if (bpm >= 108 && bpm < 126) return 'edm'
  if (bpm >= 72 && bpm <= 102) return 'hiphop'
  return 'unknown'
}

/** Per-genre multipliers the tempo suggests. */
export function tempoPrior(bpm, on = { hiphopPrior: true }) {
  if (!Number.isFinite(bpm)) return {}
  if (on.hiphopPrior && bpm >= HIPHOP_MIN_BPM && bpm <= HIPHOP_MAX_BPM) return { hiphop: TEMPO_PRIOR }
  return {}
}

/**
 * The model's verdict, unless the tempo prior lifts another genre's score
 * above the verdict's. `result.scores` are the model's per-genre scores.
 */
export function combineWithTempo(result, bpm, on) {
  const scores = result?.scores || {}
  const prior = tempoPrior(bpm, on)
  const verdict = result?.genre || 'unknown'
  let best = verdict
  let bestScore = (scores[verdict] || 0) * (prior[verdict] || 1)
  for (const [genre, factor] of Object.entries(prior)) {
    const score = (scores[genre] || 0) * factor
    if (score > bestScore) { best = genre; bestScore = score }
  }
  return best
}

/**
 * The dashboard's genre decision: model verdicts and tempo frames in, the
 * genre to show out. Pure, so the accuracy harness runs the same code.
 * `rules` switches single tempo rules off for measurement.
 */
export function createGenrePipeline({ rules = {} } = {}) {
  const on = Object.fromEntries(GENRE_TEMPO_RULES.map((rule) => [rule, rules[rule] !== false]))
  let genre = 'unknown'
  let drums = false
  let rockBlocked = false
  let drumless = 0 // seconds since the last drums, counted in frames
  let modelSeen = false
  let bpm = null
  let fallback = { genre: null, count: 0 }

  return {
    get genre() { return genre },
    get rockBlocked() { return rockBlocked },
    get bpm() { return bpm },
    onModel(result) {
      modelSeen = true
      const choice = combineWithTempo(result, bpm, on)
      rockBlocked = choice === 'rock' && !drums && genre !== 'rock'
      genre = rockBlocked ? 'corporate' : choice
      return genre
    },
    /** One tempo frame. Until the model's first verdict, tempo alone may pick a genre. */
    onFrame(rawBpm, { silent = false, confidence, drums: detected } = {}) {
      drums = !silent && detected === true
      // Do not wait for another 30-second model window to retire Rock.
      // Returning drums alone cannot resurrect an old model result.
      drumless = drums ? 0 : drumless + FRAME_S
      if (genre === 'rock' && !drums && (silent || drumless > ROCK_HOLD_BARS * 240 / (bpm || 120))) {
        rockBlocked = true
        genre = 'corporate'
      }
      if (silent || confidence === 0 || !Number.isFinite(rawBpm)) {
        fallback = { genre: null, count: 0 }
        bpm = null
        return genre
      }
      if (Number.isFinite(rawBpm)) bpm = rawBpm
      if (modelSeen || !on.fallback) return genre
      const guess = inferFallbackGenreFromBpm(bpm)
      if (guess === 'unknown') { fallback = { genre: null, count: 0 }; return genre }
      fallback = fallback.genre === guess ? { genre: guess, count: fallback.count + 1 } : { genre: guess, count: 1 }
      if (fallback.count >= GENRE_FALLBACK_MIN_STABLE_FRAMES) genre = guess
      return genre
    },
  }
}
