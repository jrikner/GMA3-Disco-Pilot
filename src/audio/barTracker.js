/**
 * Causal beat, bar and phrase counter. One instance per audio stream; pure
 * (no audio, no clock): feed it one hop at a time with the tempo tracker's
 * onset strength and tempo.
 *
 *   beat phase   a phase accumulator running at the tempo, pulled onto the
 *                onsets of the last 8 s (the best-fitting pulse train).
 *   downbeat     sections change on the one. Every beat gets a novelty value:
 *                how much the level of the 2 beats after it differs from the
 *                2 before. Novelty is summed by beat position in a 32-bar
 *                cycle; the beat-in-bar position that collects most is beat 1.
 *   phrase       the same sums by bar position give where 8, 16 and 32-bar
 *                phrases start.
 * Until the music has changed section once, the first beat heard counts as
 * beat 1 of bar 1.
 *
 * ponytail: the downbeat comes from section changes only, so a track that
 * never changes level keeps the first-beat guess. Add a kick/snare pattern
 * cue (low band on 1 and 3, high on 2 and 4) when that is not enough.
 * ponytail: any tempo change over 4 %, octave switches included, restarts
 * the count. Remap the cycle on octave switches if that loses too much.
 */
const WINDOW_S = 8
const CORRECT_S = 0.5
const PULL = 0.3 // share of the measured phase error corrected per update
const CYCLE = 128 // beats: 32 bars of 4
const MEMORY_BEATS = 256
const SAME_TEMPO = 0.04
export const PHRASES = [8, 16, 32]

export function createBarTracker({ hopSeconds }) {
  const size = Math.round(WINDOW_S / hopSeconds)
  const every = Math.round(CORRECT_S / hopSeconds)
  const keep = Math.exp(-1 / MEMORY_BEATS)
  const ring = new Float32Array(size)
  let head = 0, hops = 0, sinceCorrect = 0
  let tempo = null, phase = 0
  let beatIndex = -1, downbeat = 0, phraseStart = { 8: 0, 16: 0, 32: 0 }, confidence = 0
  let beatSum = 0, beatHops = 0
  let levels = [] // mean level of the last 4 beats, oldest first
  let novelty = new Float64Array(CYCLE)

  function restart(bpm) {
    tempo = bpm; phase = 0; beatIndex = -1; downbeat = 0; phraseStart = { 8: 0, 16: 0, 32: 0 }; confidence = 0
    beatSum = 0; beatHops = 0; levels = []; novelty = new Float64Array(CYCLE)
  }

  /** Pull the phase toward the pulse train that best fits the recent onsets. */
  function correct() {
    const period = 60 / tempo / hopSeconds
    const sinceBeat = phase * period // hops since the last beat fired
    let best = 0, bestScore = -Infinity
    for (let shift = -Math.floor(period / 2); shift < period / 2; shift++) {
      let score = 0
      for (let back = sinceBeat + shift; back < size - 1; back += period) {
        if (back >= 0) score += ring[(head - 1 - Math.round(back) + 2 * size) % size]
      }
      // prefer the smallest correction among equals
      if (score > bestScore + 1e-9 || (score > bestScore - 1e-9 && Math.abs(shift) < Math.abs(best))) { bestScore = score; best = shift }
    }
    // best > 0: the onsets sit earlier than our beats, so we are late: advance the phase
    phase = Math.max(0, phase + (PULL * best) / period)
  }

  function learn() {
    // Novelty of the boundary 2 beats ago: the 2 beats since against the 2 before, squared so
    // that a real change of section outweighs many small wobbles. Two beats, because a kick
    // beat and a snare beat differ; a longer span smears the change over every beat position.
    const at = beatIndex - 2
    for (let i = 0; i < CYCLE; i++) novelty[i] *= keep
    novelty[((at % CYCLE) + CYCLE) % CYCLE] += ((levels[2] + levels[3] - levels[0] - levels[1]) / 2) ** 2
    const sums = (period, offset) => { // novelty by position in a cycle of `period` beats, counted from `offset`
      const out = new Float64Array(period)
      for (let i = 0; i < CYCLE; i++) out[(((i - offset) % period) + period) % period] += novelty[i]
      return out
    }
    const argmax = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0)
    const byBeat = sums(4, 0)
    const total = byBeat.reduce((s, v) => s + v, 0)
    if (total <= 0) return
    downbeat = argmax(byBeat)
    confidence = byBeat[downbeat] / total
    for (const bars of PHRASES) {
      const byBar = new Float64Array(bars)
      sums(bars * 4, downbeat).forEach((v, i) => { if (i % 4 === 0) byBar[i / 4] += v })
      phraseStart[bars] = argmax(byBar)
    }
  }

  return {
    /**
     * One hop. `onset` is the onset strength, `level` the loudness (any monotonic
     * measure, e.g. log energy), `bpm` the current tempo or null.
     * Returns null, or on the hop a beat lands:
     *   { beatInBar: 1..4, bar, barInPhrase: { 8, 16, 32 }, phrase: 0 | 8 | 16 | 32 }
     * `phrase` is the longest phrase that starts on this beat (0 if none).
     */
    push(onset, level, bpm) {
      ring[head] = onset
      head = (head + 1) % size
      hops++
      if (!(bpm > 0)) return null
      if (tempo == null || Math.abs(bpm - tempo) > tempo * SAME_TEMPO) restart(bpm)
      tempo = bpm
      beatSum += level; beatHops++
      if (++sinceCorrect >= every && hops >= size / 2) { sinceCorrect = 0; correct() }
      phase += (hopSeconds * tempo) / 60
      if (phase < 1) return null
      phase -= 1
      beatIndex++
      if (beatIndex > 0) { levels.push(beatSum / beatHops); if (levels.length > 4) levels.shift() }
      beatSum = 0; beatHops = 0
      if (levels.length === 4) learn()
      return this.position
    },
    /** Where the latest beat sits. */
    get position() {
      if (beatIndex < 0) return null
      const beat = (((beatIndex - downbeat) % 4) + 4) % 4
      const bar = Math.floor((beatIndex - downbeat) / 4)
      const barInPhrase = {}
      let phrase = 0
      for (const bars of PHRASES) {
        const n = (((bar - phraseStart[bars]) % bars) + bars) % bars
        barInPhrase[bars] = n + 1
        if (beat === 0 && n === 0) phrase = bars
      }
      return { beatInBar: beat + 1, bar, barInPhrase, phrase }
    },
    /** 0..1 through the current beat. */
    get beatPhase() { return phase },
    /** Share of the section-change evidence that sits on the chosen downbeat (0.25 = none). */
    get confidence() { return confidence },
  }
}
