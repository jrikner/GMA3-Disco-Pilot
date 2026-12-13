/**
 * Live section detector: verse, build, drop or breakdown (GLOSSARY.md), causally, one
 * bpmDetector frame (~93 ms) at a time. Pure: no audio, no clock, no globals.
 *
 * Levels are relative to the track's own, so loudness and genre matter little: "bass" is the
 * low band against a high percentile of itself over the last minutes (the reference).
 *   breakdown  the bass has been away for a while (low against the reference, or thin against
 *              the mids). The detector starts here: no groove has been heard yet. It leaves on
 *              a step in the bass, or on bass plus a confident tempo (started mid-groove).
 *   build      a breakdown whose spectral flux is rising (riser, snare roll)
 *   drop       the bass steps back after a real breakdown or build, or steps up from a thin
 *              verse to full; reported when the return is confirmed, held for 16 bars
 *   verse      bass present otherwise
 * Tempo is used only for the length of a bar (bar and phrase position are not trusted yet).
 *
 * Constants marked "fitted" were swept on the eval tuning set (11 tracks, 5 genres);
 * the others were set from the definitions and left alone.
 */

const EMA_FAST = 0.5      // per frame: bass return, ~0.1 s
const EMA_SLOW = 0.12     // per frame: section-level bass and loudness, ~0.8 s
const REF_PCT = 0.9       // the reference is this percentile of the slow bass...
const REF_FRAMES = 2000   // ...over about the last three minutes
const WARM_S = 1.5        // the EMAs' first rise from zero is not part of the reference
const BASS_AWAY = 0.4     // fitted: slow bass under this share of the reference is away
const THIN = 1.75         // fitted: so is bass under this many times the mid band
const AWAY_S = 2          // fitted: away this long is a breakdown
const AWAY_GRACE_S = 0.6  // back for less than this does not end "away"
const HOLD_BARS = 2       // and no breakdown sooner than this after any change
const BASS_BACK = 0.8     // fitted: fast bass over this share of the reference is back...
const RETURN_JUMP = 2     // ...and a step: this many times the lowest bass while away
const BACK_S = 0.3        // back this long ends a breakdown
const QUIET_BARS = 0.5    // fitted: a return is a drop if the breakdown lasted this long, else verse
const HEARD_BARS = 2      // fitted: bass present this long before the first drop of a track
const STEP_FROM = 0.5     // fitted: in a verse, bass under this share for the last seconds...
const STEP_TO = 0.9       // fitted: ...then over this share is a drop too
const INIT_BARS = 2       // started mid-groove: bass present this long...
const GROOVE_TC = 0.15    // ...with the tempo tracker this sure of a beat is verse, no jump needed
const DROP_BARS = 16      // a drop holds this long, then verse
const EMA_TREND = 0.05    // per frame: spectral flux for the build trend, ~2 s
const RISE_S = 8          // flux trend window
const BUILD_RISE = 1.15   // fitted: flux up this much over RISE_S turns a breakdown into a build
const BUILD_FALL = 0.95   // and down to this turns it back
const BUILD_BARS = 8      // expected build length, for buildProgress

// Per-genre sensitivity, fitted on the four EDM and four hip-hop tuning tracks: hip-hop's sparse
// 808 dips without leaving and its breakdowns stay bassier; EDM breakdowns keep some sub.
// ponytail: fitted on four tracks a genre; any other genre, or none, uses the defaults above.
const GENRE = {
  edm: { away: 0.5 },
  hiphop: { away: 0.3, thin: 1.5 },
}

// Bar length from a tempo folded into 90..180 bpm, so a half-time reading does not double it.
const barMs = (bpm) => { let b = bpm > 0 ? bpm : 120; while (b < 90) b *= 2; while (b > 180) b /= 2; return 240000 / b }

const sortedIndex = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m } return lo }

/** genre: one of the app's genres (genreTaxonomy.js), or nothing for the defaults. */
export function createSectionDetector({ genre } = {}) {
  const away = GENRE[genre]?.away ?? BASS_AWAY, thinRatio = GENRE[genre]?.thin ?? THIN
  let fast = 0, slow = 0, mid = 0, flux = null, ref = 0 // bass EMAs start at zero, so a click at the start is no level
  let section = 'breakdown', heard = false, start = null, quietSince = null, since = null, awaySince = null, qMin = Infinity, presentSince = null, backSince = null, stepSince = null
  const levels = [] // [ms, flux, slow bass], the last RISE_S seconds
  const recent = [], sorted = [] // slow bass, in arrival order and sorted

  function update(frame = {}) {
    const now = frame.nowMs ?? 0
    const low = frame.lowBandEnergy ?? 0
    const bar = barMs(frame.bpm)
    const quiet = section === 'breakdown' || section === 'build'
    fast += EMA_FAST * (low - fast)
    slow += EMA_SLOW * (low - slow)
    mid += EMA_SLOW * ((frame.midBandEnergy ?? 0) - mid)
    const thin = slow < thinRatio * mid // spectrally thin: little bass for the mids, whatever the loudness
    const fl = frame.spectralFlux ?? 0
    flux = flux ? flux + EMA_TREND * (fl - flux) : fl // starts at the first real value (the first frame's flux is 0)
    start ??= now
    // the reference: a high percentile of the slow bass over the last few minutes
    // ponytail: sorted-array insert per frame, O(REF_FRAMES); a histogram if frames get faster
    if (now - start >= WARM_S * 1000) {
      sorted.splice(sortedIndex(sorted, slow), 0, slow)
      recent.push(slow)
      if (recent.length > REF_FRAMES) sorted.splice(sortedIndex(sorted, recent.shift()), 1)
    }
    ref = sorted.length ? sorted[Math.floor(REF_PCT * (sorted.length - 1))] : slow
    since ??= now
    levels.push([now, flux, slow])
    while (levels.length > 1 && now - levels[1][0] >= RISE_S * 1000) levels.shift()

    // away, with a grace period so one loud frame does not restart the clock
    if ((ref > 0 && slow < away * ref) || thin) { awaySince ??= now; presentSince = null }
    else { presentSince ??= now; if (now - presentSince >= AWAY_GRACE_S * 1000) awaySince = null }
    // the lowest bass of this stretch away (the EMA's first rise from zero is not a low)
    qMin = awaySince != null || quiet ? (now - start < WARM_S * 1000 ? qMin : Math.min(qMin, slow)) : Infinity
    // back: near the reference, and a step up from the stretch's low (not a slow fade-in)
    backSince = ref > 0 && fast >= thinRatio * mid && fast > BASS_BACK * ref && fast > RETURN_JUMP * qMin ? (backSince ?? now) : null

    // a step up in the bass from a verse: the beat or the full bass coming in
    let pre = 0, n = 0
    for (const [t, , b] of levels) if (now - t >= 1000 && now - t < 4000) { pre += b; n++ }
    stepSince = n && fast > STEP_TO * ref && pre / n < STEP_FROM * ref ? (stepSince ?? now) : null

    let next = section
    if (quiet) {
      const full = now - levels[0][0] >= (RISE_S - 0.5) * 1000 && levels[0][1] > 0
      const rising = full && flux > BUILD_RISE * levels[0][1]
      const falling = full && flux < BUILD_FALL * levels[0][1]
      if (backSince != null && now - backSince >= BACK_S * 1000) next = heard && now - quietSince >= QUIET_BARS * bar ? 'drop' : 'verse'
      else if (!heard && awaySince == null && now - presentSince >= INIT_BARS * bar && (frame.tempoConfidence ?? 0) >= GROOVE_TC) next = 'verse'
      else if (section === 'breakdown' && rising) next = 'build'
      else if (section === 'build' && falling) next = 'breakdown'
    } else if (awaySince != null && now - Math.max(awaySince, since) >= AWAY_S * 1000 && now - since >= HOLD_BARS * bar) {
      next = 'breakdown'
    } else if (section === 'verse' && heard && stepSince != null && now - stepSince >= BACK_S * 1000) {
      next = 'drop'
    } else if (section === 'drop' && now - since >= DROP_BARS * bar) {
      next = 'verse'
    }

    // the first bass of a track only sets the reference: it is verse, not a drop
    if (!quiet && now - since >= HEARD_BARS * bar) heard = true
    const changed = next !== section
    if (changed) {
      if (!quiet) quietSince = now
      since = now
      section = next
    }
    const buildProgress = section === 'build' ? Math.min(1, (now - since) / (BUILD_BARS * bar)) : 0
    const confidence = ref > 0 ? Math.min(1, Math.abs(slow / ref - (away + BASS_BACK) / 2) * 4) : 0
    return { section, changed, confidence, sinceMs: now - since, buildProgress }
  }

  return { update }
}
