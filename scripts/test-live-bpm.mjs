/**
 * Tempo accuracy of the LIVE detector (src/audio/bpmDetector.js), fed offline.
 *
 * Synthetic four-on-the-floor and backbeat patterns across the tempo range,
 * plus the 125 BPM reference recording. Reports what the detector would show
 * on the dashboard after it has settled.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TOLERANCE = Number(process.env.BPM_TOLERANCE || 1.5)

function seeded(seed) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

function synth(bpm, sampleRate, seconds, style = 'four') {
  const out = new Float32Array(Math.floor(sampleRate * seconds))
  const rand = seeded(Math.round(bpm * 100))
  const beat = (60 / bpm) * sampleRate
  const add = (start, len, fn) => {
    for (let i = 0; i < len; i++) {
      const idx = Math.floor(start) + i
      if (idx >= 0 && idx < out.length) out[idx] += fn(i, len)
    }
  }
  const kick = (at, amp = 0.8) => add(at, sampleRate * 0.12, (i, n) => Math.sin(2 * Math.PI * (50 + 70 * Math.exp(-i / 600)) * i / sampleRate) * amp * Math.exp(-5 * i / n))
  const hat = (at, amp = 0.15) => add(at, sampleRate * 0.03, (i, n) => (rand() * 2 - 1) * amp * Math.exp(-8 * i / n))
  const snare = (at, amp = 0.5) => add(at, sampleRate * 0.1, (i, n) => ((rand() * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * 190 * i / sampleRate) * 0.3) * amp * Math.exp(-6 * i / n))
  for (let b = 0; b * beat < out.length; b++) {
    const at = b * beat
    if (style === 'four') {
      kick(at); hat(at + beat / 2); if (b % 2 === 1) snare(at, 0.35)
    } else { // backbeat: kick on 1 and the "and" of 2, snare on 2 and 4
      if (b % 4 === 0) kick(at)
      if (b % 4 === 1) { snare(at); kick(at + beat / 2, 0.6) }
      if (b % 4 === 2) kick(at, 0.7)
      if (b % 4 === 3) snare(at)
      hat(at, 0.1); hat(at + beat / 2, 0.12)
    }
  }
  // a steady bass/pad bed so the signal is not silent between hits
  for (let i = 0; i < out.length; i++) out[i] += Math.sin(2 * Math.PI * 110 * i / sampleRate) * 0.04
  return out
}

function readWavMono(file) {
  const buf = fs.readFileSync(file)
  let offset = 12
  let fmt = null
  while (offset < buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(offset + 10), sampleRate: buf.readUInt32LE(offset + 12), bits: buf.readUInt16LE(offset + 22) }
    if (id === 'data') {
      const frames = size / (fmt.channels * 2)
      const out = new Float32Array(frames)
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < fmt.channels; c++) sum += buf.readInt16LE(offset + 8 + (i * fmt.channels + c) * 2)
        out[i] = sum / fmt.channels / 32768
      }
      return { samples: out, sampleRate: fmt.sampleRate }
    }
    offset += 8 + size
  }
  throw new Error('no data chunk')
}

export function runLive(samples, sampleRate) {
  // The detector reads performance.now(); drive it from the sample position so
  // the run is deterministic and independent of how fast this machine is.
  let fed = 0
  const realNow = performance.now
  performance.now = () => 1000 + (fed / sampleRate) * 1000
  const trace = []
  startOfflineBPMDetector(sampleRate, (frame) => trace.push({ t: fed / sampleRate, bpm: frame.bpm }))
  const chunk = 128 // what an AudioWorklet delivers
  for (let i = 0; i + chunk <= samples.length; i += chunk) {
    fed = i + chunk
    feedBPMDetector(samples.subarray(i, i + chunk))
  }
  stopBPMDetector()
  performance.now = realNow
  return trace
}

function summarize(trace, from) {
  const settled = trace.filter((p) => p.t >= from).map((p) => p.bpm)
  const sorted = settled.slice().sort((a, b) => a - b)
  return { median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted[sorted.length - 1] }
}

const cases = []
for (const sampleRate of (process.env.ONLY_SR ? [Number(process.env.ONLY_SR)] : [44100, 48000])) {
  for (const bpm of (process.env.ONLY_BPM ? [Number(process.env.ONLY_BPM)] : [84, 90, 96, 100, 110, 120, 124, 125, 126, 128, 130, 133, 140, 150])) {
    cases.push({ name: `four-${bpm}@${sampleRate / 1000}k`, bpm, sampleRate, samples: synth(bpm, sampleRate, 45, 'four') })
  }
  for (const bpm of [85, 92, 98, 105]) {
    cases.push({ name: `backbeat-${bpm}@${sampleRate / 1000}k`, bpm, sampleRate, samples: synth(bpm, sampleRate, 45, 'backbeat') })
  }
}
const wav = readWavMono(path.join(root, 'public/test-audio/bpm125-drop-validation.wav'))
cases.push({ name: 'recording-125', bpm: 125, ...wav })

/** First moment after which the reading stays within tolerance of `bpm`. */
function lockTime(trace, bpm, from = 0) {
  let lockedAt = null
  for (const p of trace) {
    if (p.t < from) continue
    if (Math.abs(p.bpm - bpm) <= TOLERANCE) { if (lockedAt == null) lockedAt = p.t } else lockedAt = null
  }
  return lockedAt == null ? null : Number((lockedAt - from).toFixed(1))
}

const rows = cases.map((c) => {
  const trace = runLive(c.samples, c.sampleRate)
  const s = summarize(trace, 25)
  const error = Math.abs(s.median - c.bpm)
  return {
    name: c.name, expected: c.bpm, shown: s.median, range: `${s.min}–${s.max}`,
    error: Number(error.toFixed(1)), lockSec: lockTime(trace, c.bpm), pass: error <= TOLERANCE,
  }
})

// A DJ changing track: 128 BPM for 40 s, then straight into 96 BPM.
{
  const sampleRate = 44100
  const first = synth(128, sampleRate, 40, 'four')
  const second = synth(96, sampleRate, 45, 'backbeat')
  const joined = new Float32Array(first.length + second.length)
  joined.set(first)
  joined.set(second, first.length)
  const trace = runLive(joined, sampleRate)
  const follow = lockTime(trace, 96, 40)
  const end = summarize(trace, 70).median
  rows.push({
    name: 'track-change 128→96', expected: 96, shown: end, range: '', error: Math.abs(end - 96),
    lockSec: follow, pass: Math.abs(end - 96) <= TOLERANCE && follow != null && follow <= 25,
  })
}
console.table(rows)
const failed = rows.filter((r) => !r.pass)
const meanError = rows.reduce((a, r) => a + r.error, 0) / rows.length
console.log(`live tempo: ${rows.length - failed.length}/${rows.length} within ±${TOLERANCE} BPM, mean error ${meanError.toFixed(2)} BPM`)
if (failed.length) process.exitCode = 1
