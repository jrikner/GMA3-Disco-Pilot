/**
 * Scores what the live detectors said (analysis/*.json) against the labels.
 *
 *   node scripts/eval/score.mjs          reviewed tracks only
 *   node scripts/eval/score.mjs --all    also tracks whose labels nobody has checked (provisional)
 *   node scripts/eval/score.mjs --tune   without the hold-out tracks: the only figures to tune against
 *   node scripts/eval/score.mjs --holdout  the hold-out tracks only, summary line only
 *   node scripts/eval/score.mjs --tune --why  also real versus false drops by what led to them
 *
 * Hold-out ids come from DP_EVAL_HOLDOUT (comma separated), default 03,09,14,16.
 *
 * The section marks in the labels are placed roughly, not on the beat, so drops, sections and
 * bars are each reported loose (one bar of slack, the headline) and strict (the first definition).
 *
 * Prints a summary and writes results/latest.json in the eval folder.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DIR } from './analyze.mjs'

export const SECTIONS = ['verse', 'build', 'drop', 'breakdown']
const BPM_TOL = 1.5
const SETTLE = 15 // seconds the detectors get before they are judged
const DROP_EARLY = 0.5 // a detected drop counts if it lands from 0.5 s before
const DROP_LATE = 1.5 //  to 1.5 s after the labelled one

const sectionAt = (marks, t) => { let s = marks[0]?.section ?? 'verse'; for (const m of marks) { if (m.t <= t) s = m.section; else break } return s }
const median = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : null)
const p90 = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length * 0.9)] : null)
const RETURN_STEP = 0.25 // a bass return is a step of at least this share of the track-level reference

/**
 * When the bass really came back near each labelled drop, from the audio, non-causally (the marks
 * are only placed within about a bar, so they only say where to look). Within a bar of the mark,
 * the step in the low band is the mean of the half second after a frame minus the half second
 * before (3-frame smoothed); the return is the first step within 80 % of the biggest one, at the
 * first raw frame there that reaches halfway up it. Frame j is stamped (j + 1) dt and holds the
 * audio of the dt before, so a detector that fires on that very frame scores 0.
 * Assumption: the first strong step is the return (a pre-hit before the drop counts as the drop).
 * null: no step of RETURN_STEP x the reference (the 90th percentile).
 */
export function bassReturns(low, dt, marks, bar) {
  const sm = low.map((_, i) => (low[Math.max(0, i - 1)] + low[i] + low[Math.min(low.length - 1, i + 1)]) / 3)
  const ref = sm.slice().sort((x, y) => x - y)[Math.floor(sm.length * 0.9)]
  const n = Math.round(0.5 / dt)
  const avg = (from, to) => { let s = 0; for (let i = from; i < to; i++) s += sm[i]; return s / (to - from) }
  return marks.map((w) => {
    const steps = []
    for (let i = Math.max(n, Math.round((w - bar) / dt)); i <= Math.min(sm.length - n, Math.round((w + bar) / dt)); i++) steps.push([i, avg(i, i + n) - avg(i - n, i)])
    const top = Math.max(...steps.map(([, d]) => d))
    if (!(top >= RETURN_STEP * ref)) return null
    const [i, d] = steps.find(([, x]) => x >= 0.8 * top)
    const half = avg(i, i + n) - d / 2
    let j = i - n
    while (j < i + n && low[j] < half) j++
    return (j + 1) * dt
  })
}

export function scoreTrack(label, analysis) {
  const { live, dt, duration } = analysis
  // tempo: share of frames after 15 s that read the labelled tempo
  const settled = live.bpm.slice(Math.round(SETTLE / dt))
  const liveBpm = median(settled)
  const ratio = label.bpm ? liveBpm / label.bpm : null
  const tempo = label.bpm ? {
    label: label.bpm, live: liveBpm,
    onTarget: settled.filter((b) => Math.abs(b - label.bpm) <= BPM_TOL).length / settled.length,
    octave: [0.5, 2, 2 / 3, 1.5].some((r) => Math.abs(ratio - r) < 0.03),
    // octave-tolerant: the label, its half or its double all count
    rightOctave: [0.5, 1, 2].some((r) => Math.abs(liveBpm - label.bpm * r) <= BPM_TOL),
    onTargetOctave: settled.filter((b) => [0.5, 1, 2].some((r) => Math.abs(b - label.bpm * r) <= BPM_TOL)).length / settled.length,
  } : null
  // The section marks are placed by ear, roughly: not beat-accurate. So every figure that
  // depends on them comes twice: strict (as first defined) and loose, which forgives one
  // bar of the labelled tempo either side of a mark. The loose one is the headline.
  const beat = 60 / (label.bpm || 120)
  const bar = 4 * beat
  // drops: one-to-one matching inside the window
  const wanted = label.markers.filter((m) => m.section === 'drop').map((m) => m.t)
  const returns = analysis.low ? bassReturns(analysis.low, dt, wanted, bar) : wanted.map(() => null)
  const match = (early, late, drops = live.drops) => {
    const free = drops.slice()
    const latency = [], audio = [] // audio: detection minus the bass return, for hits whose return was found
    wanted.forEach((w, i) => {
      const k = free.findIndex((d) => d >= w - early && d <= w + late)
      if (k < 0) return
      const d = free.splice(k, 1)[0]
      latency.push(d - w)
      if (returns[i] != null) audio.push(d - returns[i])
    })
    // false drops before the track's first labelled drop (the cold start) and after it
    const early1 = free.filter((d) => !(d >= (wanted[0] ?? Infinity) - late)).length
    return { hit: latency.length, extra: free.length, extraBefore: early1, latency, audio, free }
  }
  // sections: seconds of each labelled section, and how many of them the detector called the same;
  // the loose table leaves out the bar either side of every labelled boundary
  const table = () => Object.fromEntries(SECTIONS.map((a) => [a, Object.fromEntries(SECTIONS.map((b) => [b, 0]))]))
  const confusion = table(), confusionLoose = table()
  const boundaries = label.markers.map((m) => m.t).filter((t) => t > 0)
  for (let t = 0; t < duration; t += 0.1) {
    const said = sectionAt(live.sections, t), is = sectionAt(label.markers, t)
    confusion[is][said] += 0.1
    if (!boundaries.some((x) => Math.abs(x - t) <= bar)) confusionLoose[is][said] += 0.1
  }
  // bars: section starts are downbeats and phrase boundaries. Marks in the first 15 s are
  // left out (no tempo yet). A random bar grid scores about 50 %, a random 8-bar grid 25 %.
  const starts = label.markers.map((m) => m.t).filter((t) => t >= SETTLE)
  const near = (list, tol) => starts.filter((t) => (list ?? []).some((x) => Math.abs(x - t) <= tol)).length
  const bars = { starts: starts.length, onBar: near(live.bars, beat), onPhrase: near(live.phrases, 4 * beat) }
  // stability: section changes the detector reported, and how many of them were a build/breakdown swap
  const swaps = live.sections.filter((m, k) => k > 0 && [m.section, live.sections[k - 1].section].sort().join() === 'breakdown,build').length
  const changes = { n: live.sections.length - 1, swaps, minutes: duration / 60 }
  const loose = match(bar, bar)
  // confirmed drops only (the ones the engine strobes on), within a bar
  const confirmed = match(bar, bar, (live.dropInfo ?? []).filter((d) => d.dropConfirmed).map((d) => d.t))
  // what led to each detected drop (bars the bass was away, bars of build), and whether it was real (within a bar)
  const why = (live.dropInfo ?? []).map((d) => ({ ...d, real: !loose.free.includes(d.t) }))
  return { changes, tempo, drops: { wanted: wanted.length, ...match(DROP_EARLY, DROP_LATE), loose, confirmed }, why, bars, confusion, confusionLoose }
}

export function summarize(rows) {
  const sum = (f) => rows.reduce((s, r) => s + f(r), 0)
  const withTempo = rows.filter((r) => r.tempo)
  const share = (f) => (withTempo.length ? withTempo.reduce((s, r) => s + f(r.tempo), 0) / withTempo.length : null)
  const dropStats = (pick) => {
    const hit = sum((r) => pick(r).hit), extra = sum((r) => pick(r).extra), extraBefore = sum((r) => pick(r).extraBefore)
    // a drop fired more than a frame before the bass returned is early: counted apart, not in the latency
    const all = rows.flatMap((r) => pick(r).audio), audio = all.filter((x) => x >= -0.1)
    return { wanted, hit, extra, extraBefore, recall: wanted ? hit / wanted : null, precision: hit + extra ? hit / (hit + extra) : null, medianLatency: median(rows.flatMap((r) => pick(r).latency)),
      audioLatency: { n: audio.length, early: all.length - audio.length, median: median(audio), p90: p90(audio) } }
  }
  const wanted = sum((r) => r.drops.wanted)
  const sectionStats = (key) => {
    const sections = {}
    let right = 0, total = 0
    for (const s of SECTIONS) {
      const labelled = sum((r) => SECTIONS.reduce((x, d) => x + r[key][s][d], 0))
      const called = sum((r) => SECTIONS.reduce((x, l) => x + r[key][l][s], 0))
      const both = sum((r) => r[key][s][s])
      right += both; total += labelled
      sections[s] = { seconds: Math.round(labelled), recall: labelled ? both / labelled : null, precision: called ? both / called : null }
    }
    return { sections, accuracy: total ? right / total : null }
  }
  const strict = sectionStats('confusion'), loose = sectionStats('confusionLoose')
  return {
    tracks: rows.length,
    changesPerMin: sum((r) => r.changes.n) / sum((r) => r.changes.minutes), swapsPerMin: sum((r) => r.changes.swaps) / sum((r) => r.changes.minutes),
    tempo: {
      tracksRight: withTempo.filter((r) => Math.abs(r.tempo.live - r.tempo.label) <= BPM_TOL).length, of: withTempo.length,
      tracksRightOctave: withTempo.filter((r) => r.tempo.rightOctave).length,
      octaveErrors: withTempo.filter((r) => r.tempo.octave).length,
      meanOnTarget: share((t) => t.onTarget), meanOnTargetOctave: share((t) => t.onTargetOctave),
    },
    drops: { ...dropStats((r) => r.drops), loose: dropStats((r) => r.drops.loose), confirmed: dropStats((r) => r.drops.confirmed) },
    bars: { starts: sum((r) => r.bars.starts), onBar: sum((r) => r.bars.onBar), onPhrase: sum((r) => r.bars.onPhrase) },
    sections: strict.sections, sectionAccuracy: strict.accuracy,
    sectionsLoose: loose.sections, sectionAccuracyLoose: loose.accuracy,
  }
}

const pct = (v) => (v == null ? '  n/a' : `${(v * 100).toFixed(0).padStart(4)}%`)
const tempoLine = (t) => `right on ${t.tracksRight}/${t.of} tracks (${t.tracksRightOctave}/${t.of} allowing half/double), ${t.octaveErrors} half/double/triplet errors, on target ${pct(t.meanOnTarget)} of the time (${pct(t.meanOnTargetOctave)} allowing half/double)`
const barsLine = (b) => `of ${b.starts} section starts, ${pct(b.starts ? b.onPhrase / b.starts : null).trim()} within a bar of a detected phrase boundary; strict: ${pct(b.starts ? b.onBar / b.starts : null).trim()} within a beat of a detected bar start`
const dropsPart = (d) => `${d.hit}/${d.wanted} found (recall ${pct(d.recall)}), ${d.extra} false (${d.extraBefore} before the first real drop), precision ${pct(d.precision)}`
const ms = (v) => (v == null ? 'n/a' : `${Math.round(v * 1000)} ms`)
const audioPart = (a) => `after the bass returned (${a.n} hits, ${a.early} early): median ${ms(a.median)}, 90th pct ${ms(a.p90)}`
const dropsLine = (d) => `confirmed, within a bar: ${dropsPart(d.confirmed)}; all, within a bar: ${dropsPart(d.loose)}, ${audioPart(d.loose.audioLatency)}; strict: ${dropsPart(d)}, median latency ${d.medianLatency?.toFixed(2) ?? 'n/a'} s`
const sectionsLine = (s) => `${pct(s.sectionAccuracyLoose)} of the time correct away from the labelled boundaries; strict: ${pct(s.sectionAccuracy).trim()}; ${s.changesPerMin.toFixed(1)} changes a minute (${s.swapsPerMin.toFixed(1)} build/breakdown swaps)`

/** Real versus false drops by what led to them: bars since the bass left (and mod 4, mod 8), bars of build. */
function whyHistograms(why) {
  const hist = (label, key) => {
    const keys = [...new Set(why.map(key))].sort((a, b) => a - b)
    console.log(`  ${label.padEnd(26)} ${keys.map((k) => String(k).padStart(4)).join('')}`)
    for (const real of [true, false]) console.log(`  ${(real ? '  real' : '  false').padEnd(26)} ${keys.map((k) => String(why.filter((d) => d.real === real && key(d) === k).length).padStart(4)).join('')}`)
  }
  const quietBars = (d) => Math.round(d.quietMs / d.barMs)
  console.log(`Why       ${why.filter((d) => d.real).length} real and ${why.filter((d) => !d.real).length} false drops`)
  hist('bars since the bass left', quietBars)
  hist('  mod 4', (d) => quietBars(d) % 4)
  hist('  mod 8', (d) => quietBars(d) % 8)
  hist('bars of build', (d) => Math.round(d.buildMs / d.barMs))
  hist('unconfirmed, strength x10', (d) => (d.dropConfirmed ? 99 : Math.floor(d.dropStrength * 10)))
}

export function main(argv = process.argv.slice(2)) {
  const all = argv.includes('--all'), tune = argv.includes('--tune'), holdoutOnly = argv.includes('--holdout')
  const holdout = (process.env.DP_EVAL_HOLDOUT ?? '03,09,14,16').split(',').map((s) => s.trim()).filter(Boolean)
  const labels = JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8')).tracks
  const ids = Object.keys(labels).filter((id) => all || labels[id].reviewed)
    .filter((id) => (holdoutOnly ? holdout.includes(id) : !tune || !holdout.includes(id))).sort()
  if (!ids.length) { console.log('No reviewed tracks yet. Review some on the label page, or pass --all for provisional numbers.'); return }
  const rows = ids.map((id) => ({ id, genre: labels[id].genre ?? 'unlabelled', ...scoreTrack(labels[id], JSON.parse(fs.readFileSync(path.join(DIR, 'analysis', `${id}.json`), 'utf8'))) }))
  const summary = { ...summarize(rows), set: holdoutOnly ? 'holdout' : tune ? 'tune' : 'all', provisional: all && ids.some((id) => !labels[id].reviewed) }
  console.log(`${summary.tracks} tracks${summary.set === 'all' ? '' : ` (${summary.set})`}${summary.provisional ? ' (PROVISIONAL: includes unreviewed labels)' : ''}`)
  console.log(`Tempo     ${tempoLine(summary.tempo)}`)
  console.log(`Drops     ${dropsLine(summary.drops)}`)
  console.log(`Bars      ${barsLine(summary.bars)}`)
  console.log(`Sections  ${sectionsLine(summary)}`)
  console.log(`  seconds, labelled (rows) > detected (columns), away from the labelled boundaries:`)
  console.log(`  ${''.padEnd(10)} ${SECTIONS.map((s) => s.padStart(9)).join(' ')}`)
  for (const l of SECTIONS) console.log(`  ${l.padEnd(10)} ${SECTIONS.map((d) => String(Math.round(rows.reduce((x, r) => x + r.confusionLoose[l][d], 0))).padStart(9)).join(' ')}`)
  for (const s of SECTIONS) {
    const l = summary.sectionsLoose[s], x = summary.sections[s]
    console.log(`  ${s.padEnd(10)} ${String(l.seconds).padStart(5)} s  recall ${pct(l.recall)}  precision ${pct(l.precision)}   strict: ${String(x.seconds).padStart(5)} s  recall ${pct(x.recall)}  precision ${pct(x.precision)}`)
  }
  fs.mkdirSync(path.join(DIR, 'results'), { recursive: true })
  // The hold-out stays a single figure: no per-genre or per-track rows, on screen or on disk.
  if (holdoutOnly) { fs.writeFileSync(path.join(DIR, 'results', 'holdout.json'), JSON.stringify({ summary }, null, 1)); return }
  const genres = {}
  for (const g of [...new Set(rows.map((r) => r.genre))].sort()) {
    const s = genres[g] = summarize(rows.filter((r) => r.genre === g))
    console.log(`${g} (${s.tracks})`)
    console.log(`  tempo     ${tempoLine(s.tempo)}`)
    console.log(`  drops     ${dropsLine(s.drops)}`)
    console.log(`  bars      ${barsLine(s.bars)}`)
    console.log(`  sections  ${sectionsLine(s)}; recall away from boundaries ${SECTIONS.map((x) => `${x} ${pct(s.sectionsLoose[x].recall).trim()}`).join(', ')}`)
  }
  if (argv.includes('--why')) whyHistograms(rows.flatMap((r) => r.why))
  for (const r of rows) console.log(`  ${r.id}  tempo ${r.tempo ? `${r.tempo.live} vs ${r.tempo.label}` : 'n/a'}  drops within a bar ${r.drops.loose.hit}/${r.drops.wanted} +${r.drops.loose.extra} false, strict ${r.drops.hit}/${r.drops.wanted} +${r.drops.extra} false`)
  fs.writeFileSync(path.join(DIR, 'results', 'latest.json'), JSON.stringify({ summary, genres, rows }, null, 1))
}

if (import.meta.url === `file://${process.argv[1]}`) main()
