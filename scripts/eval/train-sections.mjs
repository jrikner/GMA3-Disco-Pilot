/**
 * A learned section detector, trained and validated against the rule detector (sectionDetector.js).
 *
 *   node scripts/eval/train-sections.mjs --cache DIR    leave-one-track-out and leave-one-genre-out over the
 *                                                       tuning tracks, against the rules (about 20 minutes)
 *
 * Tuning tracks only: reviewed labels, hold-out ids (DP_EVAL_HOLDOUT, default 03,09,14,16) dropped on load.
 * Frames from the live bpmDetector are cached per track in DIR (outside the repo).
 *
 * Features (createFeatures): causal, relative to the track's own running levels. For rms, low band, mid band,
 * spectral flux and onset strength (1-bar means): against the running median and 90th percentile (last 30 s,
 * 180 s, since the start), 1 bar against 8 and 4 against 32, change over 2, 4 and 8 bars; plus low against mid,
 * bars since the bass left and returned, bass against the last sustained loud stretch, onset density and its
 * change, how long the loudness state has held, tempo confidence and beat lock. Bar length from the tempo.
 * Labels: the hand marks, frames within one bar of any boundary left out. Model: multinomial logistic
 * regression on standardised features, tracks weighted equally, classes balanced, L2 chosen per fold by an
 * inner 5-fold cross-validation over that fold's training tracks only (DP_L2 overrides the grid). Two configurations:
 *   learned  the classifier plus a causal smoother for all four sections:
 *            - the class probabilities are averaged exponentially (EMA_P per frame);
 *            - drop is entered when its smoothed probability is over DROP_ENTER for DROP_FRAMES frames
 *              running (precision first, but fast: no dwell); it is left only when it has been under
 *              DROP_LEAVE for LEAVE_BARS and another section leads;
 *            - any other change needs the new section to lead SWITCH_BARS and the old one to have held DWELL_BARS;
 *            - until bass has been heard (low over THIN x mid for HEARD_BARS) it stays breakdown, as the rules do.
 *            Every frame carries dropProbability (smoothed); in a drop, dropStrength is it, and dropConfirmed
 *            is true only for a drop entered from a build (as in the rule detector).
 *   hybrid   the classifier (drop folded into verse) for verse, build and breakdown; drops from the rule
 *            detector, taken only when the learned section is breakdown or build (or was within a bar).
 * The smoother constants were set from the definitions before the first validation run and not swept. The
 * hybrid, its gate, the inner choice of L2, and every 4th frame with 200 steps came after the first run's
 * leave-one-out figures (so they favour the hybrid, which still does not clear the bar).
 *
 * Result, leave-one-track-out over the 11 tuning tracks (5 configurations scored in all; the rules are fitted
 * on the same tracks, so theirs is in-sample):
 *   rules                   59% of the time correct, drops 20/30 found 17 false, confirmed 5/30 2 false, 4.2 changes a minute
 *   learned, L2 0.001       48%, drops 5/30 found 43 false (first run: every 2nd frame, 400 steps); fitted on all 11: 71%
 *   learned, L2 inner CV    41%, drops 1/30 found 5 false: a collapse, not precision. The inner choice (argmax
 *                           accuracy) took the strongest L2, probabilities went flat and the smoother's absolute
 *                           drop threshold was never reached. The classifier's argmax alone: 54%, 311 false drops.
 *   hybrid                  61%, drops 18/30 found 16 false, confirmed 5/30 1 false, 4.5 changes a minute
 *   check run, L2 0.1       learned 45%; hybrid 59%, 17/30 found 15 false
 * Leave-one-genre-out (only edm and hiphop differ from the above): learned 44%, hybrid 59% (19/30, 16 false).
 * The bar applied (5 points of time correct, fewer false drops, at least 15 drops found) is not met, so the
 * rule detector stays the default. The hybrid's 2 points are all edm (53 to 60%); pop, rock and techno got
 * worse, hiphop is flat; breakdown recall rose (60 to 77%) and verse recall fell (67 to 58%). Its drops are
 * the rules' (median 372 ms after the bass returns); the classifier alone lags 1.1 to 2 s (1-bar means).
 * Verse against drop is context (what came before), not level, and 11 tracks do not pin 60 weights.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DIR, decode, readTracks } from './analyze.mjs'
import { scoreTrack, summarize, SECTIONS } from './score.mjs'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../../src/audio/bpmDetector.js'
import { createSectionDetector } from '../../src/audio/sectionDetector.js'

const EPS = 1e-6
const lg = (a, b) => Math.max(-5, Math.min(5, Math.log((a + EPS) / (b + EPS))))
const barMs = (bpm) => { let b = bpm > 0 ? bpm : 120; while (b < 90) b *= 2; while (b > 180) b /= 2; return 240000 / b }
const sortedIndex = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m } return lo }

/** A sorted window over the last n values: median and 90th percentile. */
function window(n) {
  const recent = [], sorted = []
  return (v) => {
    // ponytail: sorted-array insert, O(n) per frame; fine at ~11 frames a second
    sorted.splice(sortedIndex(sorted, v), 0, v)
    recent.push(v)
    if (recent.length > n) sorted.splice(sortedIndex(sorted, recent.shift()), 1)
    const q = (p) => sorted[Math.floor(p * (sorted.length - 1))]
    return [q(0.5), q(0.9)]
  }
}

const SIGNALS = ['rms', 'low', 'mid', 'flux', 'ons']
const PER_SIGNAL = ['med180', 'p90_180', 'p90_30', 'p90_all', 'b1_b8', 'b4_b32', 'd2', 'd4', 'd8']
const FEATURES = [
  ...SIGNALS.flatMap((s) => PER_SIGNAL.map((f) => `${s}_${f}`)),
  'low_mid', 'away', 'bars_since_left', 'bars_since_back', 'low_vs_loud', 'ons_dens1', 'ons_dens4', 'ons_dens_d4',
  'loud', 'loud_held', 'tempo_conf', 'beat_lock', 'rms_dyn', 'low_dyn', 'warm',
]
const FRAME_S = 4096 / 44100
const W30 = Math.round(30 / FRAME_S), W180 = Math.round(180 / FRAME_S), WALL = Math.round(1200 / FRAME_S)
const KEEP = 2048 // frames of history kept: more than 32 bars at 90 bpm

/** Causal features of one frame at a time. */
function createFeatures() {
  const hist = Object.fromEntries(SIGNALS.map((s) => [s, []])) // raw values, last KEEP
  const bar1 = Object.fromEntries(SIGNALS.map((s) => [s, []])) // 1-bar means, last KEEP
  const win = Object.fromEntries(SIGNALS.map((s) => [s, [window(W30), window(W180), window(WALL)]]))
  const onsets = []
  let start = null, away = true, leftAt = null, backAt = null, loudState = false, loudSince = null, loudStart = null
  let loudLow = 0, loudLowRun = 0, loudLowN = 0
  const mean = (a, n) => { n = Math.max(1, Math.min(n, a.length)); let s = 0; for (let i = a.length - n; i < a.length; i++) s += a[i]; return s / n }
  const ago = (a, n) => a[Math.max(0, a.length - 1 - n)]
  return (frame) => {
    const now = frame.nowMs ?? 0
    start ??= now
    const bar = barMs(frame.bpm), nb = Math.max(1, Math.round(bar / (FRAME_S * 1000)))
    const raw = { rms: frame.rms ?? 0, low: frame.lowBandEnergy ?? 0, mid: frame.midBandEnergy ?? 0, flux: frame.spectralFlux ?? 0, ons: frame.onsetStrength ?? 0 }
    const out = [], L1 = {}
    for (const s of SIGNALS) {
      const h = hist[s]; h.push(raw[s]); if (h.length > KEEP) h.shift()
      const l1 = (L1[s] = mean(h, nb))
      const b = bar1[s]; b.push(l1); if (b.length > KEEP) b.shift()
      const [, p30] = win[s][0](l1), [m180, p180] = win[s][1](l1), [, pall] = win[s][2](l1)
      out.push(lg(l1, m180), lg(l1, p180), lg(l1, p30), lg(l1, pall), lg(l1, mean(h, 8 * nb)), lg(mean(h, 4 * nb), mean(h, 32 * nb)),
        lg(l1, ago(b, 2 * nb)), lg(l1, ago(b, 4 * nb)), lg(l1, ago(b, 8 * nb)))
      if (s === 'rms') L1.rmsRef = [m180, p180, pall, win[s][2]]
      if (s === 'low') L1.lowRef = [m180, p180, pall]
    }
    // bass away and back, in bars
    const [lowMed, lowP90] = L1.lowRef
    const nowAway = L1.low < 0.5 * lowP90 || L1.low < 1.75 * L1.mid
    if (nowAway && !away) leftAt = now
    if (!nowAway && away) backAt = now
    away = nowAway
    const barsSince = (t) => Math.log1p(Math.min(64, t == null ? 64 : (now - t) / bar))
    // the bass of the last sustained loud stretch (rms over 0.8 x its 90th percentile for 4 bars)
    const [, rmsP90] = L1.rmsRef
    const isLoud = L1.rms >= 0.8 * rmsP90
    if (isLoud !== loudState) { loudState = isLoud; loudSince = now; if (isLoud) { loudStart = now; loudLowRun = 0; loudLowN = 0 } }
    if (isLoud) { loudLowRun += L1.low; loudLowN++; if (now - loudStart >= 4 * bar) loudLow = loudLowRun / loudLowN }
    onsets.push(frame.isOnset ? 1 : 0); if (onsets.length > KEEP) onsets.shift()
    const dens1 = mean(onsets, nb), dens4 = mean(onsets, 4 * nb)
    const densAgo = (() => { const n = onsets.length - 4 * nb; if (n < nb) return dens1; let s = 0; for (let i = n - nb; i < n; i++) s += onsets[i]; return s / nb })()
    out.push(lg(L1.low, L1.mid), away ? 1 : 0, barsSince(leftAt), barsSince(backAt), loudLow ? lg(L1.low, loudLow) : 0, dens1, dens4, dens1 - densAgo,
      isLoud ? 1 : 0, barsSince(loudSince), frame.tempoConfidence ?? 0, frame.beatLockStrength ?? 0,
      lg(L1.rmsRef[2], L1.rmsRef[0]), lg(L1.lowRef[2], lowMed), Math.min(1, (now - start) / 60000))
    return { x: out, low: L1.low, mid: L1.mid, bar }
  }
}

/** Class probabilities from a model { mean, std, weights[class][feature], bias[class] }. */
function predict(model, x) {
  const z = model.bias.map((b, c) => { let s = b; const w = model.weights[c]; for (let i = 0; i < x.length; i++) s += w[i] * (x[i] - model.mean[i]) / model.std[i]; return s })
  const m = Math.max(...z), e = z.map((v) => Math.exp(v - m)), t = e.reduce((a, b) => a + b, 0)
  return e.map((v) => v / t)
}

const EMA_P = 0.3        // per frame, ~0.3 s
const DROP_ENTER = 0.6   // smoothed drop probability to enter a drop...
const DROP_FRAMES = 3    // ...this many frames running
const DROP_LEAVE = 0.35  // a drop ends when its probability stays under this...
const LEAVE_BARS = 1     // ...this long (and another section leads)
const SWITCH_BARS = 0.5  // any other section must lead this long...
const DWELL_BARS = 2     // ...and the current one have held this long
const THIN = 1.75, HEARD_BARS = 2 // bass heard: low over THIN x mid this long (as in the rule detector)
const BUILD_BARS = 8     // expected build length, for buildProgress

function createLearnedSectionDetector({ model }) {
  const features = createFeatures()
  let p = null, section = 'breakdown', since = null, heard = false, bassSince = null
  let dropRun = 0, leaveSince = null, leadSince = null, lead = null, buildStart = null, progress = 0, leftAt = null
  let dropConfirmed = false

  function update(frame = {}) {
    const now = frame.nowMs ?? 0
    since ??= now
    const f = features(frame)
    const raw = predict(model, f.x)
    p = p ? p.map((v, i) => v + EMA_P * (raw[i] - v)) : raw
    const bar = f.bar
    if (f.low > EPS && f.low >= THIN * f.mid) { bassSince ??= now; if (now - bassSince >= HEARD_BARS * bar) heard = true } else bassSince = null
    const pDrop = p[2]
    dropRun = pDrop >= DROP_ENTER ? dropRun + 1 : 0
    // the leading section other than drop, and how long it has led
    let best = 0
    for (let i = 1; i < 4; i++) if (i !== 2 && p[i] > p[best]) best = i
    if (SECTIONS[best] !== lead) { lead = SECTIONS[best]; leadSince = now }
    leaveSince = section === 'drop' && pDrop < DROP_LEAVE ? (leaveSince ?? now) : null

    let next = section
    if (!heard) next = 'breakdown'
    else if (section !== 'drop' && dropRun >= DROP_FRAMES) next = 'drop'
    else if (section === 'drop') { if (leaveSince != null && now - leaveSince >= LEAVE_BARS * bar && now - since >= DWELL_BARS * bar) next = lead }
    else if (lead !== section && now - leadSince >= SWITCH_BARS * bar && now - since >= DWELL_BARS * bar) next = lead

    const changed = next !== section
    let drop
    if (changed) {
      const quiet = section === 'breakdown' || section === 'build'
      if (next === 'drop') {
        dropConfirmed = section === 'build'
        drop = { quietMs: quiet && leftAt != null ? now - leftAt : 0, buildMs: section === 'build' && buildStart != null ? now - buildStart : 0, barMs: bar, dropConfirmed, dropStrength: pDrop }
      }
      if (!quiet && (next === 'breakdown' || next === 'build')) leftAt = now
      section = next
      since = now
    }
    if (section === 'build') { buildStart ??= now; progress = Math.max(progress, Math.min(1, (now - buildStart) / (BUILD_BARS * bar))) }
    else if (section !== 'breakdown') { buildStart = null; progress = 0 }
    if (section !== 'drop') dropConfirmed = false
    const inDrop = section === 'drop'
    return {
      section, changed, confidence: Math.max(...p), sinceMs: now - since, buildProgress: section === 'build' ? progress : 0,
      dropConfirmed: inDrop && dropConfirmed, dropStrength: inDrop ? pDrop : 0, dropProbability: pDrop, probabilities: raw, drop,
    }
  }
  return { update }
}

/**
 * Hybrid: the learned smoother says verse, build or breakdown (its model is trained with drop folded into
 * verse); drops come from the rule detector (sectionDetector.js) running alongside, and a rule drop is
 * taken only when the learned section is breakdown or build, or was within GATE_BARS: by definition a drop
 * follows a build or breakdown (GLOSSARY.md). It lasts as long as the rule detector holds it.
 */
const GATE_BARS = 1
function createHybridSectionDetector({ model, rules }) {
  const learned = createLearnedSectionDetector({ model })
  let section = 'breakdown', since = null, quietAt = -Infinity, ruleDrop = false
  return { update(frame = {}) {
    const now = frame.nowMs ?? 0
    since ??= now
    const l = learned.update(frame), r = rules.update(frame)
    if (l.section === 'breakdown' || l.section === 'build') quietAt = now
    const bar = barMs(frame.bpm)
    if (r.changed && r.section === 'drop') ruleDrop = now - quietAt <= GATE_BARS * bar
    if (r.section !== 'drop') ruleDrop = false
    const next = ruleDrop ? 'drop' : l.section === 'drop' ? 'verse' : l.section
    const changed = next !== section
    let drop
    if (changed) { if (next === 'drop') drop = { ...r.drop, dropConfirmed: r.dropConfirmed }; section = next; since = now }
    const inDrop = section === 'drop'
    return { section, changed, confidence: inDrop ? r.confidence : l.confidence, sinceMs: now - since, buildProgress: section === 'build' ? l.buildProgress : 0,
      dropConfirmed: inDrop && r.dropConfirmed, dropStrength: inDrop ? r.dropStrength : 0, dropProbability: l.dropProbability, drop }
  } }
}

const SR = 44100
const ITERS = 200, LR = 0.05, STRIDE = 4 // fixed, not swept
// L2 is chosen per fold by an inner cross-validation over that fold's training tracks only
const L2_GRID = (process.env.DP_L2 ?? '0.001,0.01,0.1,1').split(',').map(Number)
const argv = process.argv.slice(2)
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d)
const CACHE = arg('--cache', path.join(os.tmpdir(), 'dp-section-frames'))

/** One track through the live bpmDetector, fed exactly as analyze.mjs does; frames to the cache. */
function cacheOne(id) {
  const t = readTracks().find((x) => x.id === id)
  const { samples } = decode(t.file, t.channel)
  const frames = []
  let fed = 0
  startOfflineBPMDetector(SR, (f) => frames.push({ nowMs: (fed / SR) * 1000, bpm: f.bpm, rms: f.rms, lowBandEnergy: f.lowBandEnergy, midBandEnergy: f.midBandEnergy,
    spectralFlux: f.spectralFlux, onsetStrength: f.onsetStrength, isOnset: f.isOnset, tempoConfidence: f.tempoConfidence, beatLockStrength: f.beatLockStrength }))
  for (let i = 0; i + 128 <= samples.length; i += 128) { fed = i + 128; feedBPMDetector(samples.subarray(i, i + 128)) }
  stopBPMDetector()
  fs.writeFileSync(path.join(CACHE, `${id}.json`), JSON.stringify({ duration: samples.length / SR, frames }))
}

const sectionAt = (marks, t) => { let s = marks[0]?.section ?? 'verse'; for (const m of marks) { if (m.t <= t) s = m.section; else break } return s }

/** Run a detector over cached frames and shape its output like analysis/NN.json for scoreTrack. */
function analysisOf(track, detector) {
  const sections = [], drops = [], dropInfo = []
  for (const f of track.frames) {
    const s = detector.update(f), t = f.nowMs / 1000
    if (!sections.length || s.changed) sections.push({ t: sections.length ? t : 0, section: s.section })
    if (s.changed && s.section === 'drop') { drops.push(t); dropInfo.push({ t, ...s.drop }) }
  }
  const fr = track.frames
  return { dt: (fr[1].nowMs - fr[0].nowMs) / 1000, duration: track.duration, low: fr.map((f) => f.lowBandEnergy),
    live: { bpm: fr.map((f) => Math.round(f.bpm * 10) / 10), drops, dropInfo, sections, bars: [], phrases: [] } }
}

/** The classifier alone, per frame, no smoother: the delay reference. */
const rawDetector = (model) => {
  const features = createFeatures()
  let section = null
  return { update(f) {
    const p = predict(model, features(f).x)
    const next = SECTIONS[p.indexOf(Math.max(...p))], changed = section != null && next !== section
    section = next
    return { section, changed, drop: { quietMs: 0, buildMs: 0, barMs: 0, dropConfirmed: false, dropStrength: p[2] } }
  } }
}

/** Multinomial logistic regression: tracks weighted equally, classes balanced, L2, Adam. */
function train(tracks, { l2, merge }) {
  const X = [], Y = [], W = []
  for (const t of tracks) {
    const idx = t.y.map((y, i) => i).filter((i) => t.y[i] >= 0 && i % STRIDE === 0)
    for (const i of idx) { X.push(t.x[i]); Y.push(merge && t.y[i] === 2 ? 0 : t.y[i]); W.push(1 / idx.length) }
  }
  const d = FEATURES.length, K = 4, n = X.length
  const cw = Array(K).fill(0); Y.forEach((y, i) => (cw[y] += W[i]))
  const total = cw.reduce((a, b) => a + b, 0)
  const present = cw.filter((c) => c > 0).length
  for (let i = 0; i < n; i++) W[i] *= total / (present * cw[Y[i]])
  const wsum = W.reduce((a, b) => a + b, 0)
  const mean = Array(d).fill(0), std = Array(d).fill(0)
  for (const x of X) for (let j = 0; j < d; j++) mean[j] += x[j] / n
  for (const x of X) for (let j = 0; j < d; j++) std[j] += (x[j] - mean[j]) ** 2 / n
  for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]) || 1
  const Z = X.map((x) => Float64Array.from(x, (v, j) => (v - mean[j]) / std[j]))
  // parameters flat: class c, feature j at c * (d + 1) + j, its bias at c * (d + 1) + d
  const P = (d + 1) * K, th = new Float64Array(P), m = new Float64Array(P), v = new Float64Array(P)
  for (let it = 1; it <= ITERS; it++) {
    const g = new Float64Array(P)
    for (let c = 0; c < K; c++) for (let j = 0; j < d; j++) g[c * (d + 1) + j] = l2 * th[c * (d + 1) + j]
    for (let i = 0; i < n; i++) {
      const z = Array.from({ length: K }, (_, c) => { let s = th[c * (d + 1) + d]; for (let j = 0; j < d; j++) s += th[c * (d + 1) + j] * Z[i][j]; return s })
      const mx = Math.max(...z), e = z.map((x) => Math.exp(x - mx)), se = e.reduce((a, c) => a + c, 0)
      for (let c = 0; c < K; c++) {
        const r = (W[i] / wsum) * (e[c] / se - (Y[i] === c ? 1 : 0))
        g[c * (d + 1) + d] += r
        for (let j = 0; j < d; j++) g[c * (d + 1) + j] += r * Z[i][j]
      }
    }
    for (let k = 0; k < P; k++) {
      m[k] = 0.9 * m[k] + 0.1 * g[k]; v[k] = 0.999 * v[k] + 0.001 * g[k] ** 2
      th[k] -= LR * (m[k] / (1 - 0.9 ** it)) / (Math.sqrt(v[k] / (1 - 0.999 ** it)) + 1e-8)
    }
  }
  const w = Array.from({ length: K }, (_, c) => Array.from(th.slice(c * (d + 1), c * (d + 1) + d))), b = Array.from({ length: K }, (_, c) => th[c * (d + 1) + d])
  const r6 = (x) => Number(x.toPrecision(6))
  return { mean: mean.map(r6), std: std.map(r6), weights: w.map((r) => r.map(r6)), bias: b.map(r6) }
}

/** Train with the L2 that does best in a 5-fold cross-validation over these tracks only (balanced frame accuracy, tracks equal). */
function fit(tracks, merge) {
  const map = (y) => (merge && y === 2 ? 0 : y)
  const groups = Array.from({ length: Math.min(5, tracks.length) }, (_, g) => tracks.filter((_, i) => i % 5 === g))
  let best = null
  for (const l2 of L2_GRID.length > 1 ? L2_GRID : []) {
    let acc = 0
    for (const test of groups) {
      const model = train(tracks.filter((t) => !test.includes(t)), { l2, merge })
      for (const t of test) {
        const right = [0, 0, 0, 0], all = [0, 0, 0, 0]
        t.x.forEach((x, i) => { if (t.y[i] < 0 || i % STRIDE) return; const p = predict(model, x), y = map(t.y[i]); all[y]++; if (p.indexOf(Math.max(...p)) === y) right[y]++ })
        const cls = all.map((n, c) => (n ? right[c] / n : null)).filter((v) => v != null)
        acc += cls.reduce((a, b) => a + b, 0) / cls.length / tracks.length
      }
    }
    if (!best || acc > best.acc) best = { l2, acc }
  }
  const l2 = best?.l2 ?? L2_GRID[0]
  return { model: train(tracks, { l2, merge }), l2 }
}

const pct = (v) => (v == null ? 'n/a' : `${(v * 100).toFixed(0)}%`)
const ms = (v) => (v == null ? 'n/a' : `${Math.round(v * 1000)} ms`)
function line(name, rows) {
  const s = summarize(rows), d = s.drops
  return `${name.padEnd(22)} ${pct(s.sectionAccuracyLoose).padStart(4)} correct; drops ${d.loose.hit}/${d.loose.wanted} found, ${d.loose.extra} false (${d.loose.extraBefore} before the first real); ` +
    `confirmed ${d.confirmed.hit}/${d.confirmed.wanted}, ${d.confirmed.extra} false; ${s.changesPerMin.toFixed(1)} changes/min; ` +
    `recall ${SECTIONS.map((x) => `${x} ${pct(s.sectionsLoose[x].recall)}`).join(' ')}; drop delay median ${ms(d.loose.audioLatency.median)} p90 ${ms(d.loose.audioLatency.p90)}`
}
function report(title, rows) {
  console.log(`\n${title}`)
  console.log(line('all', rows))
  for (const g of [...new Set(rows.map((r) => r.genre))].sort()) console.log(line(`  ${g} (${rows.filter((r) => r.genre === g).length})`, rows.filter((r) => r.genre === g)))
  const total = (a, b) => Math.round(rows.reduce((x, r) => x + r.confusionLoose[a][b], 0))
  console.log(`  seconds, labelled (rows) > detected (columns): ${SECTIONS.join(' ')}`)
  for (const a of SECTIONS) console.log(`  ${a.padEnd(10)} ${SECTIONS.map((b) => String(total(a, b)).padStart(6)).join('')}`)
}

async function main() {
  if (argv.includes('--frames')) return cacheOne(arg('--frames'))
  fs.mkdirSync(CACHE, { recursive: true })
  const holdout = (process.env.DP_EVAL_HOLDOUT ?? '03,09,14,16').split(',').map((s) => s.trim())
  const all = JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8')).tracks
  const labels = Object.fromEntries(Object.entries(all).filter(([id, l]) => !holdout.includes(id) && l.reviewed))
  const ids = Object.keys(labels).sort()
  const todo = ids.filter((id) => !fs.existsSync(path.join(CACHE, `${id}.json`)))
  const self = fileURLToPath(import.meta.url)
  await Promise.all(Array.from({ length: Math.min(os.availableParallelism(), todo.length) }, async () => {
    for (let id; (id = todo.shift());) await new Promise((res, rej) => execFile(process.execPath, [self, '--frames', id, '--cache', CACHE], { maxBuffer: 2 ** 26 }, (e) => (e ? rej(e) : res())))
  }))
  const tracks = ids.map((id) => {
    const { duration, frames } = JSON.parse(fs.readFileSync(path.join(CACHE, `${id}.json`), 'utf8'))
    const label = labels[id], bar = 240 / (label.bpm || 120)
    const bounds = label.markers.map((m) => m.t).filter((t) => t > 0)
    const features = createFeatures()
    const x = frames.map((f) => features(f).x)
    const y = frames.map((f) => { const t = f.nowMs / 1000; return bounds.some((b) => Math.abs(b - t) <= bar) ? -1 : SECTIONS.indexOf(sectionAt(label.markers, t)) })
    return { id, genre: label.genre, label, duration, frames, x, y }
  })
  const score = (t, analysis) => ({ id: t.id, genre: t.genre, ...scoreTrack(t.label, analysis) })
  // per-track ids go to the console only; nothing is written to the repo
  report('Rules (fitted on these same 11 tracks: in-sample)', tracks.map((t) => score(t, analysisOf(t, createSectionDetector()))))

  const CONFIGS = { learned: { merge: false, make: (model) => createLearnedSectionDetector({ model }) },
    hybrid: { merge: true, make: (model) => createHybridSectionDetector({ model, rules: createSectionDetector() }) } }
  const folds = (key) => {
    const out = Object.fromEntries(Object.keys(CONFIGS).map((c) => [c, { rows: [], raw: [], l2: [] }]))
    const memo = {}
    for (const t of tracks) {
      const rest = tracks.filter((o) => o[key] !== t[key])
      for (const [c, { merge, make }] of Object.entries(CONFIGS)) {
        const { model, l2 } = (memo[c + t[key]] ??= fit(rest, merge))
        out[c].rows.push(score(t, analysisOf(t, make(model))))
        out[c].raw.push(score(t, analysisOf(t, rawDetector(model))))
        out[c].l2.push(l2)
      }
    }
    return out
  }
  const loto = folds('id')
  for (const c of Object.keys(CONFIGS)) {
    report(`${c}, leave-one-track-out (headline); L2 chosen per fold: ${loto[c].l2.join(' ')}`, loto[c].rows)
    report(`${c}, leave-one-track-out, classifier alone (argmax per frame, no smoother)`, loto[c].raw)
  }
  // only edm and hiphop have more than one track: for the others this equals leave-one-track-out
  const logo = folds('genre')
  for (const c of Object.keys(CONFIGS)) report(`${c}, leave-one-genre-out`, logo[c].rows)

  const { model, l2 } = fit(tracks, false)
  report(`learned, trained and scored on all 11 (in-sample, for reference only), L2 ${l2}`, tracks.map((t) => score(t, analysisOf(t, CONFIGS.learned.make(model)))))
  const weight = FEATURES.map((f, j) => [f, model.weights.map((r) => r[j])]).sort((a, b) => Math.max(...b[1].map(Math.abs)) - Math.max(...a[1].map(Math.abs)))
  console.log('\nStandardised weights, largest first (verse build drop breakdown):')
  for (const [f, w] of weight.slice(0, 20)) console.log(`  ${f.padEnd(18)} ${w.map((v) => v.toFixed(2).padStart(7)).join('')}`)
}

await main()
