/**
 * Runs the LIVE detectors over real tracks, offline, and writes what they said.
 *
 *   node scripts/eval/analyze.mjs                  every track, one process per track in parallel
 *   node scripts/eval/analyze.mjs --only 01,07     just these ids
 *   node scripts/eval/analyze.mjs --old            sections and drops from the old drop-only detector
 *   node scripts/eval/analyze.mjs --genre          give the detector each track's labelled genre (to compare);
 *                                                  the default gives it none, as the app has none for the first
 *                                                  seconds and the wrong one most of the time
 *
 * Decoding is ~0.4 s a track and the detectors ~3 s, so there is no PCM cache:
 * running the tracks side by side is what makes a re-run take seconds.
 *
 * Reads $DP_EVAL_DIR/tracks.txt (default ~/DiscoPilotEval): one audio path per
 * line; append a tab and "L" or "R" to use one channel only (timecode on the
 * other). Audio, labels and results stay in that folder, never in the repo.
 *
 * Writes audio/NN.m4a (playback), analysis/NN.json (curves + detector output)
 * and, only where a track has no labels yet, a proposed entry in labels.json.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../../src/audio/bpmDetector.js'
import { createDropDetector } from '../../src/audio/dropDetector.js'
import { createSectionDetector } from '../../src/audio/sectionDetector.js'
import { analyzeOfflineTempo } from '../../src/audio/tempoAnalysis.js'

export const DIR = process.env.DP_EVAL_DIR || path.join(os.homedir(), 'DiscoPilotEval')
const SR = 44100
const DROP_BEATS = 16 // how long the engine treats the music as "in the drop"

function decode(file, channel) {
  const pan = channel === 'L' ? ['-af', 'pan=mono|c0=c0'] : channel === 'R' ? ['-af', 'pan=mono|c0=c1'] : []
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...pan, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 - 1 })
  return { pan, samples: new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4)) }
}

/**
 * Feed the live tempo detector and the section detector exactly as the app does.
 * genre: the labelled genre with --genre, else none (the honest default: live, the genre is often unknown or wrong).
 * old: sections and drops from the old drop-only detector instead (--old, kept to compare).
 */
export function runDetectors(samples, { genre, old = process.env.DP_EVAL_OLD === '1' } = {}) {
  let fed = 0
  const frames = []
  const drops = []
  const bars = new Set(), phrases = new Set() // start times, s
  const dropDetector = createDropDetector()
  const sectionDetector = createSectionDetector({ genre })
  const sections = [], sectionDrops = [], dropInfo = []
  startOfflineBPMDetector(SR, (f) => {
    const t = fed / SR
    frames.push({ t, bpm: f.bpm, rms: f.rms, low: f.lowBandEnergy })
    if (f.barStartMs != null) bars.add(Math.round(f.barStartMs / 10) / 100)
    if (f.phraseStartMs != null) phrases.add(Math.round(f.phraseStartMs / 10) / 100)
    const r = dropDetector.update({
      nowMs: t * 1000, bpm: f.bpm, energy: f.energy, lowBandEnergy: f.lowBandEnergy ?? 0, isOnset: f.isOnset ?? false,
      onsetStrength: f.onsetStrength ?? 0, onsetThreshold: f.onsetThreshold ?? 0,
      beatLockStrength: f.beatLockStrength ?? 0,
    })
    if (r.triggered) drops.push({ t, bpm: f.bpm })
    const s = sectionDetector.update({ ...f, nowMs: t * 1000 })
    if (!sections.length || s.changed) sections.push({ t: sections.length ? t : 0, section: s.section })
    if (s.changed && s.section === 'drop') { sectionDrops.push(t); dropInfo.push({ t, ...s.drop }) }
  })
  for (let i = 0; i + 128 <= samples.length; i += 128) {
    fed = i + 128
    feedBPMDetector(samples.subarray(i, i + 128))
  }
  stopBPMDetector()
  const result = { frames, drops: sectionDrops, dropInfo, sections, bars: [...bars], phrases: [...phrases] }
  if (!old) return result
  // The old engine only knows "in the drop for 16 beats" and "not". Everything else is verse.
  const oldSections = [{ t: 0, section: 'verse' }]
  for (const d of drops) {
    const end = d.t + (60 / (d.bpm || 120)) * DROP_BEATS
    if (oldSections.at(-1).t >= d.t) oldSections.pop()
    oldSections.push({ t: d.t, section: 'drop' }, { t: end, section: 'verse' })
  }
  return { ...result, drops: drops.map((d) => d.t), sections: oldSections }
}

const smooth = (a, n) => a.map((_, i) => {
  let s = 0, c = 0
  for (let j = Math.max(0, i - n); j <= Math.min(a.length - 1, i + n); j++) { s += a[j]; c++ }
  return s / c
})
const mean = (a, from, to) => { let s = 0; for (let i = from; i < to; i++) s += a[i]; return s / Math.max(1, to - from) }

/**
 * First guess at the sections, from the whole track at once (the live detector
 * never sees the future). A starting point for a human to correct, nothing more.
 * ponytail: low-band threshold heuristic; replace with a trained labeller if hand-correcting gets slow.
 */
export function proposeSections(frames, bpm) {
  const dt = frames[1].t - frames[0].t
  const n = Math.round(1 / dt) // ±1 s
  const low = smooth(frames.map((f) => f.low), n)
  const rms = smooth(frames.map((f) => f.rms), n)
  const p90 = low.slice().sort((a, b) => a - b)[Math.floor(low.length * 0.9)] || 1
  const bar = (60 / (bpm || 120)) * 4
  const quiet = low.map((v) => v < 0.35 * p90)
  const marks = [{ t: 0, section: quiet[0] ? 'breakdown' : 'verse' }]
  let i = 0
  while (i < frames.length) {
    if (!quiet[i]) { i++; continue }
    let j = i
    while (j < frames.length && quiet[j]) j++
    const len = (j - i) * dt
    if (len >= 4) {
      if (i > 0) marks.push({ t: frames[i].t, section: 'breakdown' })
      const q = Math.floor((j - i) / 4)
      const rising = mean(rms, j - q, j) > mean(rms, i, i + q) * 1.15
      if (j < frames.length) {
        if (rising) marks.push({ t: Math.max(frames[i].t + 1, frames[j - 1].t - Math.min(len / 2, 8 * bar)), section: 'build' })
        const back = Math.min(frames.length - 1, j + Math.round(2 / dt))
        const isDrop = low[back] > 0.7 * p90
        marks.push({ t: frames[j].t, section: isDrop ? 'drop' : 'verse' })
        if (isDrop && frames[j].t + 16 * bar < frames.at(-1).t) marks.push({ t: frames[j].t + 16 * bar, section: 'verse' })
      }
    }
    i = j
  }
  marks.sort((a, b) => a.t - b.t)
  // a later breakdown may start inside the 16 bars: drop the "back to verse" mark that falls after it
  return marks.filter((m, k) => !(m.section === 'verse' && k > 0 && marks[k - 1].section === 'breakdown'))
    .map((m) => ({ t: Number(m.t.toFixed(2)), section: m.section }))
}

/** One track, in its own process (the live detector keeps its state in the module). Prints one JSON line. */
function analyzeOne(id, file, channel, genre) {
  const { pan, samples } = decode(file, channel)
  const m4a = path.join(DIR, 'audio', `${id}.m4a`)
  if (!fs.existsSync(m4a)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, ...pan, '-vn', '-c:a', 'aac', '-b:a', '128k', m4a])
  const live = runDetectors(samples, { genre })
  const offline = analyzeOfflineTempo(samples, SR)
  const offlineBpm = Number.isFinite(offline?.bpm) ? Number(offline.bpm.toFixed(1)) : null
  const r3 = (v) => Number(v.toFixed(4))
  fs.writeFileSync(path.join(DIR, 'analysis', `${id}.json`), JSON.stringify({
    id, duration: samples.length / SR, dt: live.frames[1].t - live.frames[0].t,
    rms: live.frames.map((f) => r3(f.rms)), low: live.frames.map((f) => r3(f.low)),
    live: { bpm: live.frames.map((f) => Math.round(f.bpm * 10) / 10), drops: live.drops, dropInfo: live.dropInfo, sections: live.sections, bars: live.bars, phrases: live.phrases },
    offlineBpm,
  }))
  console.log(JSON.stringify({ duration: samples.length / SR, offlineBpm, drops: live.drops.length, markers: proposeSections(live.frames, offlineBpm) }))
}

const readTracks = () => fs.readFileSync(path.join(DIR, 'tracks.txt'), 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean)
  .map((line, k) => { const [file, channel] = line.split('\t'); return { id: String(k + 1).padStart(2, '0'), file, channel } })

async function main(argv) {
  if (argv.includes('--old')) process.env.DP_EVAL_OLD = '1' // the per-track processes inherit it
  for (const d of ['audio', 'analysis']) fs.mkdirSync(path.join(DIR, d), { recursive: true })
  const tracks = readTracks()
  const one = argv.indexOf('--one')
  if (one >= 0) { const t = tracks.find((x) => x.id === argv[one + 1]); return analyzeOne(t.id, t.file, t.channel, argv[one + 2] || undefined) }
  const byGenre = argv.includes('--genre')
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null
  const holdout = (process.env.DP_EVAL_HOLDOUT ?? '03,09,14,16').split(',')
  const labelsFile = path.join(DIR, 'labels.json')
  const labels = fs.existsSync(labelsFile) ? JSON.parse(fs.readFileSync(labelsFile, 'utf8')) : { tracks: {} }
  let added = false
  const queue = tracks.filter((t) => !only || only.includes(t.id))
  const self = fileURLToPath(import.meta.url)
  const worker = async () => {
    for (let t; (t = queue.shift());) {
      const out = await new Promise((resolve, reject) => execFile(process.execPath, [self, '--one', t.id, (byGenre && labels.tracks[t.id]?.genre) || ''], { maxBuffer: 2 ** 26 }, (e, stdout) => (e ? reject(e) : resolve(stdout))))
      const r = JSON.parse(out)
      if (!labels.tracks[t.id]) { labels.tracks[t.id] = { reviewed: false, bpm: r.offlineBpm, genre: null, markers: r.markers }; added = true }
      // hold-out tracks report that they ran and nothing else
      console.log(t.id, holdout.includes(t.id) ? 'done (hold-out)' : `${r.duration.toFixed(0)}s offline ${r.offlineBpm} live drops ${r.drops}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(os.availableParallelism(), queue.length) }, worker))
  fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify(tracks.map((t) => ({ id: t.id, name: path.basename(t.file).replace(/\.[^.]+$/, '') }))))
  // labels are hand-corrected: only ever add an entry for a track that has none
  if (added) fs.writeFileSync(labelsFile, JSON.stringify(labels, null, 1))
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2))
