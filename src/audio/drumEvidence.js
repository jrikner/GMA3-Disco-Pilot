/**
 * A conservative percussion hint, using the existing 512-sample RMS hops.
 * A tempo, a loud sustained bass note and a single accent are all insufficient.
 * Look for repeated sharp low-end or noisy attacks that decay quickly, relative
 * to the local mix. All times are from the audio sample clock.
 */
export function createDrumEvidence() {
  let bass = 0, treble = 0, level = 0
  let prevLow = 0, prevHigh = 0
  let attack = null
  let lastAttack = -Infinity
  const hits = []
  let until = -Infinity, lastTime = 0

  return {
    get present() { return until > lastTime },
    push(time, energy, low, high) {
      lastTime = time
      if (attack) {
        const value = attack.kick ? low : high
        if (time - attack.at < 40) attack.peak = Math.max(attack.peak, value)
        if (time - attack.at >= 95) {
          if (value < 0.75 * attack.peak) {
            hits.push(attack.at)
            while (hits[0] < attack.at - 4500) hits.shift()
            // Allow syncopation and short rests without treating a roll as a groove.
            if (hits.length >= 4 && attack.at - hits[0] >= 1000) until = time + 3000
          }
          attack = null
        }
      }
      if (time - lastAttack >= 155 && energy > 0.005 && energy > level * 1.07) {
        // Require an abrupt edge as well as a rise above the moving
        // average. Slow swells can easily exceed the latter on every beat.
        const kick = low > prevLow * 1.35 && low > bass * 1.4 && low > energy * 0.62
        const snare = high > prevHigh * 1.35 && high > treble * 1.55 && high > energy * 0.16
        if (kick || snare) {
          attack = { at: time, kick, peak: kick ? low : high }
          lastAttack = time
        }
      }
      prevLow = low
      prevHigh = high
      bass += (low - bass) * 0.08
      treble += (high - treble) * 0.08
      level += (energy - level) * 0.08
    },
  }
}
