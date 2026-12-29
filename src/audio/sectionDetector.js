/**
 * Live section detector: verse, build, drop or breakdown (GLOSSARY.md), causally, one
 * bpmDetector frame (~93 ms) at a time. Pure: no audio, no clock, no globals.
 *
 * Levels are relative to the track's own, so loudness matters little and genre is not used: "bass" is the
 * low band against a high percentile of itself over the last minutes (the reference).
 *   breakdown  the bass has been away for a while (low against the reference, or thin against
 *              the mids). The detector starts here: no groove has been heard yet. It leaves on
 *              a step in the bass, or on bass plus a confident tempo (started mid-groove).
 *   build      a breakdown whose spectral flux has been rising for 2 bars (riser, snare
 *              roll); it ends only when the flux has been falling as long. buildProgress only rises
 *              within one quiet stretch
 *   drop       armed by a breakdown or build, fired on the first frames the bass is back from
 *              really away, loud; or, un-armed, a step from a thin verse to full that holds half
 *              a bar. Held for 16 bars at most; ends sooner when the loudness falls for 2 bars
 *              (verse) or the bass leaves (breakdown)
 *   verse      bass present otherwise
 * A section holds 2 bars unless a drop fires (or the bass is back from a dip).
 * Tempo is used only for the length of a bar (bar and phrase position are not trusted yet; on the
 * tuning set, real and false drops landed at the same bar counts after the bass left, mod 4 and mod 8 too).
 *
 * Every frame of a drop carries dropConfirmed (true only for a drop out of a build) and dropStrength
 * (1 when confirmed, else the time the bass was away over CONFIRM_BARS, capped at 1); 0 outside drops.
 * The engine strobes only on confirmed drops.
 *
 * Loudness ("loud") is rms against a high percentile of its own slow EMA, like the bass.
 *
 * Quiet: the loudness (not only the bass) held far below the track's own reference for
 * QUIET_TO_BREAKDOWN_MS turns a verse or drop into a breakdown at once, whatever the dwell (a build stays a
 * build, so the drop out of it is still confirmed; the engine shows it as a breakdown meanwhile). NEW: QUIET_TO_BREAKDOWN_MS is the
 * owner's rule ("quiet for more than a few seconds must go to breakdown"), not fitted; QUIET_LEVEL, how far
 * below counts as quiet, was set by hand (-20 dB) and not swept either. The engine applies the same rule.
 *
 * frame.expectDrop: the operator says a drop is coming. The bar is lower then: the next real return of the bass
 * after it left is a confirmed drop, whatever the build, the length of the quiet stretch or the loudness.
 *
 * Constants marked "fitted" were swept on the eval tuning set (11 tracks, 5 genres);
 * the others were set from the definitions and left alone. Fitted: BASS_AWAY, THIN, AWAY_S,
 * BASS_BACK, QUIET_BARS, HEARD_BARS, STEP_FROM, STEP_TO, BUILD_RISE, ARM_BACK, ARM_FRAMES,
 * PRE_MAX, LOUD, DROP_FALL, STEP_BARS. Principled: the rest (EMA rates,
 * reference percentile and length, bar counts from the definitions: DWELL_BARS, RISE_BARS,
 * CONFIRM_BARS, FALL_BARS, HOLD_BARS, BUILD_BARS, DROP_BARS).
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
const EMA_TREND = 0.05    // per frame: spectral flux for the build trend, ~2 s
const RISE_S = 8          // flux trend window
// 1.10, was 1.15: on 15 reviewed tuning tracks 10 of 40 drops are confirmed instead of 7, false ones stay at 5,
// 1.0 to 1.1 score the same and leave-one-song-out picks it every time. Re-tuning the other constants together
// did worse on the song left out (F1 0.43 to 0.53 against 0.56), so they stay.
const BUILD_RISE = 1.1    // fitted: flux up this much over RISE_S turns a breakdown into a build
const BUILD_FALL = 0.95   // and down to this turns it back
const BUILD_BARS = 8      // expected build length, for buildProgress
const ARM_BACK = 0.9      // fitted: armed (in a breakdown or build), a raw frame over this share of the reference...
const ARM_FRAMES = 2      // fitted: ...this many frames running (one frame alone is often a stray hit)...
const ARM_JUMP = 2        // ...the first of them this many times the raw bass of the PRE_S before...
const PRE_S = 0.5
const PRE_MAX = 0.4       // fitted: ...which was under this share of the reference (the bass was really away) is the drop
const LOUD = 0.85         // fitted: and every drop is a loud moment: the frame's rms (out of a build, the last beat's loudest) this share of the loudness reference
// With expectDrop one frame over ARM_BACK is enough, after this long without bass. On 67 labelled drops, armed four
// bars ahead: 42 fired within a bar and 10 early. Without it 10 of the 67 would have fired at all.
const EXPECT_AWAY_BARS = 1
const DROP_FALL = 0.8     // fitted: a drop ends (verse) when the slow loudness stays under this share of that reference...
const FALL_BARS = 2       // ...this long; or when the bass leaves (breakdown)
// ponytail: the engine tests expect a drop to end after 16 bars; the loudness rule alone would hold
// drops to the next section (as the owner marks them). Lift this cap together with those tests.
const DROP_BARS = 16      // a drop holds at most this long, then verse
const DWELL_BARS = 2      // no section change sooner than this, unless a drop fires or the bass is back
const RISE_BARS = 2       // the build evidence (rising flux) holds this long before build starts; gone this long, it ends
const CONFIRM_BARS = 4    // an unconfirmed drop out of a quiet stretch this long has dropStrength 1
const STEP_BARS = 0.5     // fitted: un-armed (a step from a thin verse), the step must hold this long
export const QUIET_TO_BREAKDOWN_MS = 3000 // the owner's rule, not fitted: quiet this long is a breakdown
export const QUIET_LEVEL = 0.1 // set, not fitted: loudness under this share of the reference is quiet

// Bar length from a tempo folded into 90..180 bpm, so a half-time reading does not double it.
const barMs = (bpm) => { let b = bpm > 0 ? bpm : 120; while (b < 90) b *= 2; while (b > 180) b /= 2; return 240000 / b }

/** A high percentile of a value over about the last three minutes. */
function reference() {
  const recent = [], sorted = [] // in arrival order and sorted
  return (v) => {
    // ponytail: sorted-array insert per frame, O(REF_FRAMES); a histogram if frames get faster
    sorted.splice(sortedIndex(sorted, v), 0, v)
    recent.push(v)
    if (recent.length > REF_FRAMES) sorted.splice(sortedIndex(sorted, recent.shift()), 1)
    return sorted[Math.floor(REF_PCT * (sorted.length - 1))]
  }
}

const sortedIndex = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m } return lo }

/**
 * No genre: live, the genre is unknown for the first seconds and wrong most of the time, and a per-genre
 * table bought 2 points on the tuning set only with the labelled (perfect) genre. One detector per song.
 */
export function createSectionDetector() {
  let fast = 0, slow = 0, mid = 0, flux = null, ref = 0 // bass EMAs start at zero, so a click at the start is no level
  let section = 'breakdown', heard = false, start = null, quietSince = null, since = null, awaySince = null, qMin = Infinity, presentSince = null, backSince = null, stepSince = null
  const levels = [] // [ms, flux, slow bass], the last RISE_S seconds
  const lows = [] // [ms, raw bass], the last PRE_S
  const peaks = [] // [ms, rms], the last beat
  let run = 0, pre = Infinity, runLow = 0
  let loud = 0, risingSince = null, fallingSince = null, softSince = null, buildStart = null, progress = 0
  let dropConfirmed = false, dropStrength = 0
  let leftAt = null // when the bass left, for this quiet stretch
  let hushSince = null // when the loudness fell far below its reference
  const bassRef = reference(), loudnessRef = reference()
  let loudRef = 0

  function update(frame = {}) {
    const now = frame.nowMs ?? 0
    const low = frame.lowBandEnergy ?? 0
    const bar = barMs(frame.bpm)
    const quiet = section === 'breakdown' || section === 'build'
    fast += EMA_FAST * (low - fast)
    slow += EMA_SLOW * (low - slow)
    mid += EMA_SLOW * ((frame.midBandEnergy ?? 0) - mid)
    const thin = slow < THIN * mid // spectrally thin: little bass for the mids, whatever the loudness
    const fl = frame.spectralFlux ?? 0
    flux = flux ? flux + EMA_TREND * (fl - flux) : fl // starts at the first real value (the first frame's flux is 0)
    start ??= now
    const rms = frame.rms ?? 0
    loud += EMA_SLOW * (rms - loud)
    // the references: a high percentile of the slow bass and loudness over the last few minutes
    const warm = now - start >= WARM_S * 1000
    ref = warm ? bassRef(slow) : (ref || slow)
    loudRef = warm ? loudnessRef(loud) : 0
    // A loud moment (before the reference exists, anything is). Out of a build the strongest frame of the
    // last beat counts, since one ~90 ms frame may fall between two kicks. Elsewhere that only added false
    // drops on 44 real tracks, so there the frame itself must be loud.
    peaks.push([now, rms])
    while (now - peaks[0][0] > bar / 4) peaks.shift()
    const full = (section === 'build' ? Math.max(...peaks.map(([, level]) => level)) : rms) >= LOUD * loudRef
    since ??= now
    levels.push([now, flux, slow])
    while (levels.length > 1 && now - levels[1][0] >= RISE_S * 1000) levels.shift()

    // away, with a grace period so one loud frame does not restart the clock
    if ((ref > 0 && slow < BASS_AWAY * ref) || thin) { awaySince ??= now; presentSince = null }
    else { presentSince ??= now; if (now - presentSince >= AWAY_GRACE_S * 1000) awaySince = null }
    // the lowest bass of this stretch away (the EMA's first rise from zero is not a low)
    qMin = awaySince != null || quiet ? (now - start < WARM_S * 1000 ? qMin : Math.min(qMin, slow)) : Infinity
    // back: near the reference, and a step up from the stretch's low (not a slow fade-in)
    backSince = ref > 0 && fast >= THIN * mid && fast > BASS_BACK * ref && fast > RETURN_JUMP * qMin ? (backSince ?? now) : null

    // a step up in the bass from a verse: the beat or the full bass coming in
    let before = 0, n = 0
    for (const [t, , b] of levels) if (now - t >= 1000 && now - t < 4000) { before += b; n++ }
    stepSince = n && fast > STEP_TO * ref && before / n < STEP_FROM * ref ? (stepSince ?? now) : null

    // pre: the mean raw bass of the PRE_S before the latest run of frames over ARM_BACK
    const over = low > ARM_BACK * ref && low >= THIN * mid
    run = over ? run + 1 : 0
    if (run === 1) { let p = 0; for (const [, l] of lows) p += l; pre = lows.length ? p / lows.length : Infinity; runLow = low }
    let just = 0
    for (const [, l] of lows) just += l / lows.length
    lows.push([now, low])
    while (now - lows[0][0] > PRE_S * 1000) lows.shift()
    const armed = quiet && heard && now - quietSince >= QUIET_BARS * bar
    const expected = Boolean(frame.expectDrop) && ref > 0 && (quiet || awaySince != null)
    const landed = expected && now - (awaySince ?? quietSince ?? now) >= EXPECT_AWAY_BARS * bar &&
      low > ARM_BACK * ref && low > ARM_JUMP * just && just < PRE_MAX * ref && full || armed && run >= ARM_FRAMES && runLow > ARM_JUMP * pre && pre < PRE_MAX * ref && full
    const trend = now - levels[0][0] >= (RISE_S - 0.5) * 1000 && levels[0][1] > 0
    risingSince = trend && flux > BUILD_RISE * levels[0][1] ? (risingSince ?? now) : null
    fallingSince = trend && flux < BUILD_FALL * levels[0][1] ? (fallingSince ?? now) : null
    softSince = section === 'drop' && loud < DROP_FALL * loudRef ? (softSince ?? now) : null
    hushSince = loudRef > 0 && rms < QUIET_LEVEL * loudRef ? (hushSince ?? now) : null // the frame's own level: no EMA lag
    const hushed = hushSince != null && now - hushSince >= QUIET_TO_BREAKDOWN_MS

    let next = section
    if (landed) next = 'drop'
    else if (hushed && !quiet) next = 'breakdown' // a build that goes quiet stays a build (the pause before a drop)
    else if (quiet) {
      if (backSince != null && now - backSince >= BACK_S * 1000) next = expected || heard && now - quietSince >= QUIET_BARS * bar && full ? 'drop' : 'verse'
      else if (!heard && awaySince == null && now - presentSince >= INIT_BARS * bar && (frame.tempoConfidence ?? 0) >= GROOVE_TC) next = 'verse'
      else if (section === 'breakdown' && risingSince != null && now - risingSince >= RISE_BARS * bar) next = 'build'
      else if (section === 'build' && fallingSince != null && now - fallingSince >= RISE_BARS * bar) next = 'breakdown'
    } else if (awaySince != null && now - Math.max(awaySince, since) >= AWAY_S * 1000 && now - since >= HOLD_BARS * bar) {
      next = 'breakdown'
    } else if (section === 'verse' && heard && stepSince != null && now - stepSince >= STEP_BARS * bar && full) {
      next = 'drop'
    } else if (section === 'drop' && ((softSince != null && now - softSince >= FALL_BARS * bar) || now - since >= DROP_BARS * bar)) {
      next = 'verse'
    }
    // a section holds DWELL_BARS, unless a drop fires or the bass is back (a breakdown that was only a dip)
    if (next !== section && next !== 'drop' && !(quiet && next === 'verse') && !(hushed && !quiet) && now - since < DWELL_BARS * bar) next = section

    // the first bass of a track only sets the reference: it is verse, not a drop
    if (!quiet && now - since >= HEARD_BARS * bar) heard = true
    const changed = next !== section
    let drop, missed
    if (changed) {
      // Why a return of the bass was not a drop, for the operator.
      if (quiet && next === 'verse' && heard && backSince != null) missed = !full ? 'The bass came back, but not loud enough' : 'The break before it was too short'
      // what led to a drop: how long the bass was away and how long the build ran (the eval's histograms)
      if (next === 'drop') {
        const quietMs = quiet ? now - leftAt : 0
        // confirmed: fired from a build (entered after its rise held RISE_BARS). Out of a long quiet stretch alone was confirmed too at
        // first, but half of those were a verse returning (precision 58% against 71% for builds only).
        // ponytail: dropStrength (the time the bass was away over CONFIRM_BARS) separated real from false
        // unconfirmed drops no better than chance on the tuning set; a better cue replaces it, the field stays.
        dropConfirmed = section === 'build' || Boolean(frame.expectDrop)
        dropStrength = dropConfirmed ? 1 : Math.min(1, quietMs / (CONFIRM_BARS * bar))
        drop = { quietMs, buildMs: quiet && buildStart != null ? now - buildStart : 0, barMs: bar, dropConfirmed, dropStrength }
      }
      if (!quiet) { quietSince = now; leftAt = awaySince ?? now }
      since = now
      section = next
    }
    // one build is the build part of one quiet stretch: its progress only rises, whatever the reading does
    if (!(section === 'breakdown' || section === 'build')) { buildStart = null; progress = 0 }
    else if (section === 'build') { buildStart ??= risingSince ?? now; // the build began when its rise did
       progress = Math.max(progress, Math.min(1, (now - buildStart) / (BUILD_BARS * bar))) }
    const buildProgress = section === 'build' ? progress : 0
    const confidence = ref > 0 ? Math.min(1, Math.abs(slow / ref - (BASS_AWAY + BASS_BACK) / 2) * 4) : 0
    if (section !== 'drop') { dropConfirmed = false; dropStrength = 0 }
    return { section, changed, confidence, sinceMs: now - since, buildProgress, dropConfirmed, dropStrength, drop, missed }
  }

  return { update }
}
