// A pitched attack can have several strong harmonics left after the
// single-tone filter. Check for a repeating waveform only on candidate
// transients. Bound the work to half a hop and allocate no per-lag arrays.
function periodic(samples) {
  for (let lag = 4; lag <= samples.length / 2; lag++) {
    let cross = 0, first = 0, second = 0
    for (let i = lag; i < samples.length; i++) {
      const a = samples[i - lag], b = samples[i]
      cross += a * b
      first += a * a
      second += b * b
    }
    if (cross > 0.8 * Math.sqrt(first * second)) return true
  }
  return false
}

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
    push(time, energy, low, high, noise, highBand) {
      lastTime = time
      if (attack) {
        const value = attack.kick ? low : high
        if (time - attack.at < 40) attack.peak = Math.max(attack.peak, value)
        if (time - attack.at >= 95) {
          if (value < 0.75 * attack.peak) {
            hits.push(attack)
            while (hits[0].at < attack.at - 4500) hits.shift()
            // Allow syncopation and short rests without treating a roll as a groove.
            const recentNoise = hits.findLast(h => h.noisy)
            if (hits.length >= 4 && recentNoise && attack.at - hits[0].at >= 1000) {
              // Later bass notes cannot extend the noisy strike's own deadline.
              until = Math.min(time + 1900, recentNoise.at + 2200)
            }
          }
          attack = null
        }
      }
      if (time - lastAttack >= 155 && energy > 0.005) {
        // Require an abrupt edge as well as a rise above the moving
        // average. Slow swells can easily exceed the latter on every beat.
        const kick = energy > level * 1.07 && low > prevLow * 1.35 && low > bass * 1.4 && low > energy * 0.62
        // A hi-hat over a sustained bass or synth may barely move full-band RMS.
        const snare = high > prevHigh * 1.28 && high > treble * 1.35 &&
          high > energy * 0.1 && noise > high * 0.36 && !periodic(highBand)
        if (kick || snare) {
          attack = { at: time, noisy: snare, kick: !snare, peak: snare ? high : low }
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
