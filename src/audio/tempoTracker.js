/**
 * Causal tempo tracker. One instance per audio stream; no module state.
 *
 *   hop energies (full, low and high band)
 *     → onset envelope: rise of each band, measured against the level of the mix
 *     → autocorrelation of the last 12 s, leaky-averaged over time
 *     → comb tempogram: a tempo scores by the correlation at 1, 2, 3 and 4 beats
 *     → octave choice between the winner's fast level (120–200) and its half
 *
 * Octave choice. The comb cannot tell a tempo from its half, so the two levels
 * are compared directly, with three pieces of evidence multiplied together:
 *   - comb score of the fast level over the slow one;
 *   - a tempo prior, log-normal around 120 BPM and 1.5 octaves wide (the usual
 *     preferred-tempo curve, deliberately broad);
 *   - odd over even beat lags at the fast level. A level is the beat only if the
 *     music repeats from one beat to the next and not just every second beat;
 *     when lags 1 and 3 correlate far worse than 2 and 4, the fast level is a
 *     subdivision (hats, off-beats) of the slow one. This is what separates
 *     a half-time groove from four-on-the-floor at twice its tempo, which no
 *     prior can.
 * A track keeps its octave between verse and drop, so the evidence is averaged
 * over the last 20 s of the same tempo family, weighted by how periodic the
 * music was, with a dead band.
 *
 * Fitted on the tuning tracks of the local evaluation set, not derived:
 *   - OCTAVE_PASS was placed between the half-time and full-time groups (and
 *     the synthetic test patterns); the gap it sits in is narrow and it was
 *     not swept afterwards.
 *   - PRIOR_OCTAVES: 1.5 did best of 0.7, 1.0, 1.5 and no prior.
 *   - OCTAVE_MEMORY_S: 15 and 20 s got one more track right than 30 and 45 s.
 * The window, memory, compression and switch delay were tried at a few values
 * and made no difference worth keeping.
 *
 * ponytail: a kick-snare breakbeat is the same pattern at 87 and at 174, so
 * drum and bass sits on the pass mark and can read at half. Telling them apart
 * needs more than the onset envelope (the genre detector could say).
 * ponytail: a triplet or shuffle feel can win at 3:2 of the tempo; only the
 * half/double family is reasoned about. Add a 3:2 family check if it matters.
 */
const WINDOW_S = 12
const FIRST_ESTIMATE_S = 8
const UPDATE_S = 0.5
const MEMORY_S = 8 // leaky average of the autocorrelation
const OCTAVE_MEMORY_S = 20
const LEVEL_S = 3 // how slowly the reference level of the mix follows
const COMPRESSION = 3
const COMB_BEATS = 4
const GRID_STEP = 0.25
const PRIOR_CENTRE = 120
const PRIOR_OCTAVES = 1.5
const OCTAVE_PASS = 0.77
const OCTAVE_DEAD_BAND = 0.03
const SWITCH_UPDATES = 4 // a different tempo must win this many updates in a row (2 s)
const SAME_TEMPO = 0.04 // within 4 %: the same tempo, follow it at once
const SILENCE = 0.005

const prior = (tempo) => Math.exp(-0.5 * (Math.log2(tempo / PRIOR_CENTRE) / PRIOR_OCTAVES) ** 2)

export function createTempoTracker({ hopSeconds, minBpm = 60, maxBpm = 200 }) {
  const size = Math.round(WINDOW_S / hopSeconds)
  const firstAt = Math.round(FIRST_ESTIMATE_S / hopSeconds)
  const every = Math.round(UPDATE_S / hopSeconds)
  const maxLag = Math.ceil((COMB_BEATS * 60) / minBpm / hopSeconds) + 2
  const keep = Math.exp(-UPDATE_S / MEMORY_S)
  const keepOctave = Math.exp(-UPDATE_S / OCTAVE_MEMORY_S)
  const ring = new Float32Array(size)
  const acc = new Float64Array(maxLag + 2) // acc[0] is the sum of weights
  let filled = 0, head = 0, sinceUpdate = 0
  let prev = null, level = 0, onset1 = 0, onset2 = 0
  let bpm = null, confidence = 0, pending = null, pendingCount = 0
  let isFast = false, octaveSum = 0, octaveWeight = 0

  const lerp = (x) => { const i = Math.floor(x); return acc[i] + (acc[i + 1] - acc[i]) * (x - i) }
  /** Correlation near a lag, best of ±1 hop: the peaks are narrow. */
  const at = (lag) => Math.max(lerp(lag - 1), lerp(lag - 0.5), lerp(lag), lerp(lag + 0.5), lerp(lag + 1))
  const comb = (tempo) => {
    const period = 60 / tempo / hopSeconds
    let sum = 0
    for (let k = 1; k <= COMB_BEATS; k++) sum += lerp(k * period)
    return sum / COMB_BEATS
  }
  const peakNear = (tempo) => {
    let best = tempo, bestScore = -Infinity
    for (let t = Math.max(minBpm, tempo * 0.98); t <= Math.min(maxBpm, tempo * 1.02); t += GRID_STEP / 2) {
      const s = comb(t)
      if (s > bestScore) { bestScore = s; best = t }
    }
    return best
  }
  const oddEven = (tempo) => {
    const p = 60 / tempo / hopSeconds
    return (at(p) + at(3 * p)) / Math.max(1e-6, at(2 * p) + at(4 * p))
  }

  function update() {
    // autocorrelation of the window, mean removed, each lag normalised by its overlap
    const n = filled
    const x = new Float32Array(n)
    let mean = 0
    for (let i = 0; i < n; i++) { x[i] = ring[(head - n + i + size) % size]; mean += x[i] }
    mean /= n
    let r0 = 0
    for (let i = 0; i < n; i++) { x[i] -= mean; r0 += x[i] * x[i] }
    if (r0 <= 1e-9) return // silence or a flat signal: keep what we had
    r0 /= n
    for (let i = 0; i < acc.length; i++) acc[i] *= keep
    acc[0] += 1
    for (let lag = 1; lag < acc.length; lag++) {
      let s = 0
      for (let i = lag; i < n; i++) s += x[i] * x[i - lag]
      acc[lag] += s / (n - lag) / r0
    }

    let top = minBpm, topScore = -Infinity
    for (let t = minBpm; t <= maxBpm; t += GRID_STEP) {
      const s = comb(t)
      if (s > topScore) { topScore = s; top = t }
    }
    // The octave family of the winner: its fastest member in range, and that one's half.
    let fast = top
    while (fast * 2 <= maxBpm) fast *= 2
    fast = peakNear(fast)
    const slow = fast / 2 >= minBpm ? peakNear(fast / 2) : null
    const evidence = slow == null ? 1
      : oddEven(fast) * (comb(fast) * prior(fast)) / Math.max(1e-6, comb(slow) * prior(slow))
    const weight = Math.max(0, comb(fast)) / acc[0]

    const inFamily = bpm != null && [0.5, 1, 2].some((r) => Math.abs(fast - bpm * r) <= bpm * r * SAME_TEMPO)
    if (inFamily) {
      octaveSum = octaveSum * keepOctave + weight * evidence
      octaveWeight = octaveWeight * keepOctave + weight
      const average = octaveWeight > 0 ? octaveSum / octaveWeight : evidence
      if (average >= OCTAVE_PASS + OCTAVE_DEAD_BAND) isFast = true
      else if (average <= OCTAVE_PASS - OCTAVE_DEAD_BAND) isFast = false
      bpm = isFast || slow == null ? fast : slow
      pending = null; pendingCount = 0
    } else {
      // A different tempo: judge its octave on the spot, and take it once it has persisted.
      const choice = slow == null || evidence >= OCTAVE_PASS ? fast : slow
      pendingCount = pending != null && Math.abs(choice - pending) <= pending * SAME_TEMPO ? pendingCount + 1 : 1
      pending = choice
      if (bpm == null || pendingCount >= SWITCH_UPDATES) {
        bpm = choice; isFast = choice === fast
        octaveSum = weight * evidence; octaveWeight = weight
        pending = null; pendingCount = 0
      }
    }
    confidence = Math.max(0, Math.min(1, comb(bpm) / acc[0]))
  }

  return {
    /** One hop of RMS energies: the whole signal, below ~180 Hz, above ~3 kHz. */
    push(energy, low, high) {
      // Each band's rise counts by how loud it is against the whole mix, so the
      // measure ignores input gain and a hat in an empty band does not pass for a kick.
      level += (energy - level) * Math.min(1, hopSeconds / LEVEL_S)
      const ref = Math.max(level, SILENCE)
      const now = [energy, low, high]
      let onset = 0
      if (prev) for (let b = 0; b < 3; b++) onset += Math.max(0, Math.log((1 + COMPRESSION * now[b] / ref) / (1 + COMPRESSION * prev[b] / ref)))
      prev = now
      // [1 2 1] smoothing: an onset that straddles two hops must look like one that does not
      ring[head] = (onset2 + 2 * onset1 + onset) / 4
      onset2 = onset1; onset1 = onset
      head = (head + 1) % size
      if (filled < size) filled++
      if (++sinceUpdate >= every && filled >= firstAt) { sinceUpdate = 0; update() }
    },
    /** Onset strength of the latest hop (for the bar tracker). */
    get onset() { return onset1 },
    /** null until the first estimate, about 8 s in. */
    get bpm() { return bpm },
    /** 0..1: how periodic the music is at the reported tempo. */
    get confidence() { return confidence },
  }
}
