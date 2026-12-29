// A stalled window or lost packets put a short stretch of silence into the audio. The detectors would read it as a
// real dip, so the frames around it are left out: they keep what they knew. Input that stays broken is let
// through after a second, because then the silence is real.
const SKIP_MS = 250 // one analysis frame plus the audio still on its way
const LONGEST_MS = 1000

export function createGapFilter({ now = () => performance.now() } = {}) {
  let from = -Infinity, last = -Infinity, count = 0
  return {
    /** True when this gap starts a new run of them. */
    gap() {
      const t = now()
      const first = t - last > 2 * LONGEST_MS
      if (first) from = t
      last = t
      count++
      return first
    },
    skip() { const t = now(); return t - last < SKIP_MS && t - from < LONGEST_MS },
    get count() { return count },
  }
}
