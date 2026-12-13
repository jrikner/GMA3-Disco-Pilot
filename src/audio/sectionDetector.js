/**
 * Live section detector: verse, build, drop or breakdown (GLOSSARY.md), causally, one
 * bpmDetector frame (~93 ms) at a time. Pure: no audio, no clock, no globals.
 *
 * Every level is relative to the track's own running levels, so loudness and genre matter
 * little: bass is the low band against its slow high-water mark.
 *   breakdown  the bass has been away for a while
 *   build      a breakdown whose level is rising (riser, snare roll)
 *   drop       the bass comes back after a breakdown or build; held for a number of bars
 *   verse      bass present otherwise (the default)
 * Tempo is used only for the length of a bar (bar and phrase position are not trusted yet).
 */

const EMA_FAST = 0.5      // per frame: bass return, ~0.1 s
const EMA_SLOW = 0.12     // per frame: section-level bass and loudness, ~0.8 s
const HW_DECAY = 0.999    // high-water marks halve in about a minute of frames (frozen while quiet)
const BASS_AWAY = 0.45    // slow bass under this share of its high-water mark = away
const BASS_BACK = 0.7     // fast bass over this share = back
const AWAY_S = 2          // bass away this long = breakdown
const AWAY_GRACE_S = 0.6  // bass back for less than this does not end "away"
const BACK_S = 0.3        // bass back this long ends a breakdown
const DROP_DEPTH = 0.3    // a return is a drop if the bass fell under this share while away, else verse
const HOLD_BARS = 2       // no breakdown sooner than this after a change
const DROP_BARS = 16      // a drop holds this long, then verse
const BUILD_RISE = 1.15   // level now vs four seconds ago, to call a breakdown a build
const BUILD_FALL = 0.95   // and back to breakdown when it falls
const BUILD_BARS = 8      // expected build length, for buildProgress
const RISE_S = 4

// Bar length from a tempo folded into 90..180 bpm, so a half-time reading does not double it.
const barMs = (bpm) => { let b = bpm > 0 ? bpm : 120; while (b < 90) b *= 2; while (b > 180) b /= 2; return 240000 / b }

export function createSectionDetector() {
  let fast = 0, slow = 0, level = null, hwLow = 0 // bass EMAs start at zero: a click at the start does not set the high-water mark
  let section = 'verse', since = null, awaySince = null, depth = 1, presentSince = null, backSince = null
  const levels = [] // [ms, level]

  function update(frame = {}) {
    const now = frame.nowMs ?? 0
    const low = frame.lowBandEnergy ?? 0
    const rms = frame.rms ?? 0
    const bar = barMs(frame.bpm)
    const quiet = section === 'breakdown' || section === 'build'
    fast += EMA_FAST * (low - fast)
    slow += EMA_SLOW * (low - slow)
    level = level == null ? rms : level + EMA_SLOW * (rms - level)
    hwLow = Math.max(slow, quiet ? hwLow : hwLow * HW_DECAY)
    since ??= now
    levels.push([now, level])
    while (levels.length > 1 && now - levels[1][0] >= RISE_S * 1000) levels.shift()

    // away, with a grace period so one loud frame does not restart the clock
    if (hwLow > 0 && slow < BASS_AWAY * hwLow) { awaySince ??= now; presentSince = null }
    else { presentSince ??= now; if (now - presentSince >= AWAY_GRACE_S * 1000) awaySince = null }
    // how deep the bass fell during this stretch away
    depth = awaySince != null || quiet ? Math.min(depth, slow / hwLow) : 1
    backSince = hwLow > 0 && fast > BASS_BACK * hwLow ? (backSince ?? now) : null

    let next = section
    if (quiet) {
      const full = now - levels[0][0] >= (RISE_S - 0.5) * 1000
      const rising = full && level > BUILD_RISE * levels[0][1]
      const falling = full && level < BUILD_FALL * levels[0][1]
      if (backSince != null && now - backSince >= BACK_S * 1000) next = depth < DROP_DEPTH ? 'drop' : 'verse'
      else if (section === 'breakdown' && rising) next = 'build'
      else if (section === 'build' && falling) next = 'breakdown'
    } else if (awaySince != null && now - Math.max(awaySince, since) >= AWAY_S * 1000 && now - since >= HOLD_BARS * bar) {
      next = 'breakdown'
    } else if (section === 'drop' && now - since >= DROP_BARS * bar) {
      next = 'verse'
    }

    const changed = next !== section
    if (changed) {
      since = now
      section = next
    }
    const buildProgress = section === 'build' ? Math.min(1, (now - since) / (BUILD_BARS * bar)) : 0
    const confidence = hwLow > 0 ? Math.min(1, Math.abs(slow / hwLow - (BASS_AWAY + BASS_BACK) / 2) * 4) : 0
    return { section, changed, confidence, sinceMs: now - since, buildProgress }
  }

  return { update }
}
