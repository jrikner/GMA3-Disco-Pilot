/**
 * Real-time BPM + energy detector.
 *
 * Two time scales run side by side:
 *   - Tempo: 512-sample hops (~11 ms) of full, low and high band energy feed
 *     the tempo tracker (tempoTracker.js), which owns the tempo decision.
 *   - Spectral features (Meyda) every 4096 samples (~93 ms), which also sets
 *     the rate of the callback:
 * - rms              → energy/loudness
 * - energy           → frame energy
 * - spectralCentroid → brightness (higher = more treble-heavy)
 * - zcr              → zero crossing rate (transient density)
 * - spectralFlux     → frame-to-frame spectral change (onset detection)
 * - amplitudeSpectrum → per-bin magnitudes (multi-band energy)
 *
 * Onsets (for the drop detector and beat-lock strength) come from spectral
 * flux and low-band energy with an adaptive threshold.
 */

import Meyda from 'meyda'
import { getAppAssetUrl } from '../utils/appAssetUrl.js'
import { computeAdaptiveThreshold } from './tempoAnalysis.js'
import { createTempoTracker } from './tempoTracker.js'
import { createBarTracker } from './barTracker.js'
import { createDrumEvidence } from './drumEvidence.js'

const BUFFER_SIZE = 4096
const DEFAULT_SAMPLE_RATE = 44100
const BEAT_HISTORY_MAX = 90         // Increased from 60 for more stable estimates
const SILENCE_THRESHOLD = 0.005     // RMS below this = silence
const BPM_RESYNC_WINDOW_MS = 12000  // Increased from 10s for more history
const MIN_ONSET_INTERVAL_MS = 220
const MAX_ANALYSIS_RATE = 48000     // windows below are counted in samples and frames, tuned at 44.1 and 48 kHz

// Spectral flux onset detection thresholds
const FLUX_STDDEV_MULTIPLIER = 1.45  // Adaptive threshold on spectral-flux-like onset strength
const ENERGY_ONSET_THRESHOLD = 1.22   // Energy must exceed smoothed energy by this ratio
const LOW_BAND_ONSET_THRESHOLD = 1.5 // Low-band energy spike threshold for kick detection
const FLUX_HISTORY_SIZE = 43

// Multi-band frequency boundaries (bin indices derived from runtime sample rate)
const LOW_BAND_MAX_HZ = 300
const MID_BAND_MAX_HZ = 2000

const FEATURE_EXTRACTORS = ['rms', 'energy', 'spectralCentroid', 'zcr', 'amplitudeSpectrum']
const BPM_BUFFER_WORKLET_URL = getAppAssetUrl('worklets/bpm-buffer-processor.js')

let analyzer = null
let onsetHistory = []               // timestamps of detected onsets
let lastOnsetTime = 0
let smoothedEnergy = 0
let smoothedCentroid = 0
let smoothedLowBand = 0            // EMA of low-band energy
let silenceFrames = 0
let relearnFrames = 0
let previousAmplitudeSpectrum = null // Prior spectrum for manual spectral flux calculation
let fluxHistory = []                 // recent onset-strength values for adaptive thresholding
const SILENCE_FRAMES_THRESHOLD = 30 // ~3 seconds of silence
const FORGET_TEMPO_S = 5 // this much silence ends a song
const RELEARN_TEMPO_S = 10 // and the tracker needs this long to move to the next one

let callback = null
let processorNode = null
let processorMessagePort = null
let previousFrame = null
let pendingSamples = []
let connectedSourceNode = null
let currentSampleRate = DEFAULT_SAMPLE_RATE
let decimate = null
const loadedWorkletContexts = new WeakSet()

// Hop-rate tempo tracker state (sample clock)
const HOP_SIZE = 512
const HOP_FLUX_HISTORY = 86          // ~1 s of hops
const HOP_ONSET_STDDEV = 1.4
let sampleClock = 0                  // samples consumed so far
let hopFill = 0
let hopEnergySum = 0
let hopLowSum = 0
let hopLowpassState = 0
let hopLowpassAlpha = 0
let hopHighSum = 0
const highBandHop = new Float32Array(HOP_SIZE)
let olderHigh = 0, previousHigh = 0
let curvatureSum = 0, centreSum = 0, curvatureCross = 0
let hopHighLowpassState = 0         // the high band is the signal minus this 3 kHz low-pass
let hopHighLowpassAlpha = 0
let tempoTracker = null
let barTracker = null
let drums = null
let barPosition = null              // where the latest beat sits: beat in bar, bar in phrase
let barStartMs = null               // sample-clock time of the latest bar start
let phraseStartMs = null            // and of the latest phrase boundary (8 bars or longer)
let hopPrevEnergy = 0
let hopPrevLow = 0
let hopFluxHistory = []
let lastHopOnsetMs = -Infinity
function resetHopTracker(sampleRate) {
  sampleClock = 0
  hopFill = 0
  hopEnergySum = 0
  hopLowSum = 0
  hopLowpassState = 0
  hopLowpassAlpha = Math.exp(-(2 * Math.PI * 180) / sampleRate)
  hopHighSum = 0
  olderHigh = previousHigh = 0
  curvatureSum = centreSum = curvatureCross = 0
  hopHighLowpassState = 0
  hopHighLowpassAlpha = Math.exp(-(2 * Math.PI * 3000) / sampleRate)
  tempoTracker = createTempoTracker({ hopSeconds: HOP_SIZE / sampleRate })
  barTracker = createBarTracker({ hopSeconds: HOP_SIZE / sampleRate })
  drums = createDrumEvidence()
  barPosition = null
  barStartMs = null
  phraseStartMs = null
  hopPrevEnergy = 0
  hopPrevLow = 0
  hopFluxHistory = []
  lastHopOnsetMs = -Infinity
}

function clockMs() {
  return (sampleClock / currentSampleRate) * 1000
}

function finishHop() {
  const energy = Math.sqrt(hopEnergySum / HOP_SIZE)
  const low = Math.sqrt(hopLowSum / HOP_SIZE)
  const high = Math.sqrt(hopHighSum / HOP_SIZE)
  // For a sinusoid the second difference is proportional to the centre
  // sample. Remove that component before counting noisy high-band attacks.
  const tonal = centreSum > 0 ? curvatureCross * curvatureCross / centreSum : 0
  const noise = Math.sqrt(Math.max(0, curvatureSum - tonal) / HOP_SIZE)
  curvatureSum = centreSum = curvatureCross = 0
  hopEnergySum = 0
  hopLowSum = 0
  hopHighSum = 0
  hopFill = 0
  // below the silence floor the tracker hears nothing, not the noise floor's "rhythm"
  if (energy > SILENCE_THRESHOLD) tempoTracker.push(energy, low, high)
  else tempoTracker.push(0, 0, 0)

  const t = clockMs()
  drums.push(t, energy, low, high, noise, highBandHop)
  const level = Math.log(1 + energy / SILENCE_THRESHOLD) + Math.log(1 + low / SILENCE_THRESHOLD)
  const beat = barTracker.push(tempoTracker.onset, level, tempoTracker.bpm)
  if (beat) {
    barPosition = beat
    if (beat.beatInBar === 1) barStartMs = t
    if (beat.phrase) phraseStartMs = t
  }
  const flux = Math.max(0, energy - hopPrevEnergy) + Math.max(0, low - hopPrevLow) * 0.9
  hopPrevEnergy = energy
  hopPrevLow = low
  hopFluxHistory.push(flux)
  if (hopFluxHistory.length > HOP_FLUX_HISTORY) hopFluxHistory.shift()

  if (
    hopFluxHistory.length >= 8
    && energy > SILENCE_THRESHOLD
    && flux > computeAdaptiveThreshold(hopFluxHistory, HOP_ONSET_STDDEV)
    && (t - lastHopOnsetMs) >= MIN_ONSET_INTERVAL_MS
  ) {
    lastHopOnsetMs = t
    onsetHistory.push(t)
    while (onsetHistory.length && (t - onsetHistory[0]) > BPM_RESYNC_WINDOW_MS) onsetHistory.shift()
    if (onsetHistory.length > BEAT_HISTORY_MAX) onsetHistory.shift()
  }
}

/** Bring 88.2 to 192 kHz audio down to 44.1 or 48 kHz: a windowed-sinc low-pass, then every nth sample. */
export function createDecimator(factor) {
  const half = 8 * factor
  const taps = Float32Array.from({ length: 2 * half + 1 }, (_, i) => {
    const x = i - half, cut = 0.9 / factor
    const sinc = x ? Math.sin(Math.PI * cut * x) / (Math.PI * x) : cut
    return sinc * (0.54 + 0.46 * Math.cos(Math.PI * x / half))
  })
  const gain = taps.reduce((a, b) => a + b, 0)
  taps.forEach((_, i) => { taps[i] /= gain })
  const line = new Float32Array(taps.length)
  let at = 0, phase = 0
  return samples => {
    const out = new Float32Array(Math.floor((phase + samples.length) / factor))
    let n = 0
    for (const sample of samples) {
      line[at] = sample
      at = (at + 1) % line.length
      if (++phase < factor) continue
      phase = 0
      let sum = 0
      for (let i = 0, j = at; i < taps.length; i++) { sum += taps[i] * line[j]; if (++j === line.length) j = 0 }
      out[n++] = sum
    }
    return out
  }
}

function resetDetectorState(sampleRate, cb) {
  const factor = sampleRate > MAX_ANALYSIS_RATE ? Math.ceil(sampleRate / MAX_ANALYSIS_RATE) : 1
  decimate = factor > 1 ? createDecimator(factor) : null
  sampleRate /= factor
  callback = cb
  onsetHistory = []
  silenceFrames = relearnFrames = 0
  lastOnsetTime = 0
  smoothedEnergy = 0
  smoothedCentroid = 0
  smoothedLowBand = 0
  previousAmplitudeSpectrum = null
  fluxHistory = []
  previousFrame = null
  pendingSamples = []
  currentSampleRate = sampleRate
  resetHopTracker(sampleRate)

  Meyda.bufferSize = BUFFER_SIZE
  Meyda.sampleRate = currentSampleRate
  Meyda.windowingFunction = 'hanning'
}

/**
 * Run the live detector without Web Audio: feed it mono samples directly.
 * Used by the tempo accuracy tests so they exercise the real live code path.
 */
export function startOfflineBPMDetector(sampleRate, cb) {
  resetDetectorState(sampleRate, cb)
}

export function feedBPMDetector(samples) {
  processChunk(samples)
}

export async function startBPMDetector(audioContext, sourceNode, cb) {
  if (!audioContext || audioContext.state === 'closed') {
    throw new Error('Audio context is unavailable for BPM detector startup.')
  }

  resetDetectorState(audioContext?.sampleRate || DEFAULT_SAMPLE_RATE, cb)

  if (!audioContext.audioWorklet) {
    throw new Error('AudioWorklet is unavailable in this environment.')
  }

  if (!loadedWorkletContexts.has(audioContext)) {
    await audioContext.audioWorklet.addModule(BPM_BUFFER_WORKLET_URL)
    loadedWorkletContexts.add(audioContext)
  }

  if (audioContext.state === 'closed') {
    throw new Error('Audio context closed before BPM worklet could be created.')
  }

  const processor = new AudioWorkletNode(audioContext, 'bpm-buffer-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions: {
      chunkSize: BUFFER_SIZE,
    },
  })

  processor.port.onmessage = (event) => {
    const chunk = event.data instanceof Float32Array
      ? event.data
      : new Float32Array(event.data)
    processChunk(chunk)
  }

  sourceNode.connect(processor)
  connectedSourceNode = sourceNode
  processorNode = processor
  processorMessagePort = processor.port
  analyzer = {
    stop() {
      if (connectedSourceNode && processorNode) {
        connectedSourceNode.disconnect(processorNode)
        connectedSourceNode = null
      }
      if (processorMessagePort) {
        processorMessagePort.onmessage = null
        processorMessagePort.close()
        processorMessagePort = null
      }
      if (processorNode) {
        processorNode.disconnect()
        processorNode = null
      }
    },
  }
}

export function stopBPMDetector() {
  if (analyzer) {
    analyzer.stop()
    analyzer = null
  }
  onsetHistory = []
  silenceFrames = 0
  lastOnsetTime = 0
  previousAmplitudeSpectrum = null
  fluxHistory = []
  previousFrame = null
  pendingSamples = []
  connectedSourceNode = null
  currentSampleRate = DEFAULT_SAMPLE_RATE
  decimate = null
  callback = null
}

function processChunk(chunk) {
  if (!chunk?.length) return
  if (decimate) chunk = decimate(chunk.every(Number.isFinite) ? chunk : chunk.map(v => Number.isFinite(v) ? v : 0))

  for (let i = 0; i < chunk.length; i++) {
    // One NaN would stay in every running average until a restart.
    const sample = Number.isFinite(chunk[i]) ? chunk[i] : 0
    hopEnergySum += sample * sample
    hopLowpassState = hopLowpassAlpha * hopLowpassState + (1 - hopLowpassAlpha) * sample
    hopLowSum += hopLowpassState * hopLowpassState
    hopHighLowpassState = hopHighLowpassAlpha * hopHighLowpassState + (1 - hopHighLowpassAlpha) * sample
    const high = sample - hopHighLowpassState
    highBandHop[hopFill] = high
    const curvature = high - 2 * previousHigh + olderHigh
    curvatureSum += curvature * curvature
    centreSum += previousHigh * previousHigh
    curvatureCross += curvature * previousHigh
    olderHigh = previousHigh
    previousHigh = high
    hopHighSum += high * high
    sampleClock++
    if (++hopFill === HOP_SIZE) finishHop()

    pendingSamples.push(sample)
    if (pendingSamples.length === BUFFER_SIZE) {
      const frame = Float32Array.from(pendingSamples)
      pendingSamples = []
      const features = Meyda.extract(FEATURE_EXTRACTORS, frame, previousFrame)
      previousFrame = frame
      handleFrame(features, frame)
    }
  }
}

function computeLevelDiagnostics(samples) {
  if (!samples?.length) {
    return { peakAbs: 0, clipRatio: 0 }
  }

  let peakAbs = 0
  let clippedSamples = 0
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i] || 0)
    if (abs > peakAbs) peakAbs = abs
    if (abs >= 0.985) clippedSamples++
  }

  return {
    peakAbs,
    clipRatio: clippedSamples / samples.length,
  }
}

function computeSpectralFlux(amplitudeSpectrum) {
  if (!amplitudeSpectrum || amplitudeSpectrum.length === 0) {
    previousAmplitudeSpectrum = null
    return 0
  }

  if (!previousAmplitudeSpectrum || previousAmplitudeSpectrum.length !== amplitudeSpectrum.length) {
    previousAmplitudeSpectrum = amplitudeSpectrum.slice()
    return 0
  }

  let flux = 0
  for (let i = 0; i < amplitudeSpectrum.length; i++) {
    const delta = Math.abs(amplitudeSpectrum[i]) - Math.abs(previousAmplitudeSpectrum[i])
    if (delta > 0) flux += delta
  }

  previousAmplitudeSpectrum = amplitudeSpectrum.slice()
  return flux
}

function computeBandEnergies(amplitudeSpectrum) {
  if (!amplitudeSpectrum || amplitudeSpectrum.length === 0) {
    return { low: 0, mid: 0, high: 0 }
  }

  let low = 0
  let mid = 0
  let high = 0
  const len = amplitudeSpectrum.length
  const nyquist = Math.max(1, currentSampleRate / 2)
  const binHz = nyquist / len
  const lowBandMaxBin = Math.min(len - 1, Math.max(0, Math.round(LOW_BAND_MAX_HZ / binHz)))
  const midBandMaxBin = Math.min(len - 1, Math.max(lowBandMaxBin + 1, Math.round(MID_BAND_MAX_HZ / binHz)))

  for (let i = 0; i < len; i++) {
    const mag = amplitudeSpectrum[i] * amplitudeSpectrum[i]  // energy = magnitude^2
    if (i <= lowBandMaxBin) {
      low += mag
    } else if (i <= midBandMaxBin) {
      mid += mag
    } else {
      high += mag
    }
  }

  return {
    low: Math.sqrt(low / Math.max(1, lowBandMaxBin)),
    mid: Math.sqrt(mid / Math.max(1, midBandMaxBin - lowBandMaxBin)),
    high: Math.sqrt(high / Math.max(1, len - midBandMaxBin)),
  }
}

function handleFrame(features, frameSamples = null) {
  if (!features) return

  const { rms, spectralCentroid, zcr, amplitudeSpectrum } = features
  const now = clockMs()
  const flux = computeSpectralFlux(amplitudeSpectrum)
  const { peakAbs, clipRatio } = computeLevelDiagnostics(frameSamples)

  // Compute multi-band energies
  const bands = computeBandEnergies(amplitudeSpectrum)

  // Silence detection
  if (rms < SILENCE_THRESHOLD) {
    silenceFrames++
  } else {
    silenceFrames = 0
  }

  const isSilent = silenceFrames > SILENCE_FRAMES_THRESHOLD
  // After a long silence the old tempo proves nothing about the next song: unknown until that has been heard a while.
  // The tracker itself carries on. Restarting it cost a correct tempo on real tracks with a pause in them.
  if (silenceFrames * BUFFER_SIZE / currentSampleRate >= FORGET_TEMPO_S) relearnFrames = Math.ceil(RELEARN_TEMPO_S * currentSampleRate / BUFFER_SIZE)
  else if (relearnFrames && !isSilent) relearnFrames--

  // Smooth features (exponential moving average)
  smoothedEnergy = smoothedEnergy * 0.85 + (rms || 0) * 0.15
  smoothedCentroid = smoothedCentroid * 0.9 + (spectralCentroid || 5000) * 0.1
  smoothedLowBand = smoothedLowBand * 0.85 + bands.low * 0.15

  // ── Onset detection ─────────────────────────────────────────────────
  // Adaptive thresholding inspired by Beat-and-Tempo-Tracking's moving mean/std-dev onset gate.
  const onsetStrength = Math.max(0, flux) + Math.max(0, bands.low - smoothedLowBand) * 0.85
  fluxHistory.push(onsetStrength)
  if (fluxHistory.length > FLUX_HISTORY_SIZE) fluxHistory.shift()

  const fluxThreshold = computeAdaptiveThreshold(fluxHistory, FLUX_STDDEV_MULTIPLIER)
  const fluxOnset = fluxHistory.length >= 8 && onsetStrength > fluxThreshold && onsetStrength > 0.001
  const energyOnset = rms > smoothedEnergy * ENERGY_ONSET_THRESHOLD
  const lowBandOnset = bands.low > smoothedLowBand * LOW_BAND_ONSET_THRESHOLD && smoothedLowBand > 0.001
  const isOnset = !isSilent
    && (now - lastOnsetTime) > MIN_ONSET_INTERVAL_MS
    && ((fluxOnset && energyOnset) || (lowBandOnset && energyOnset))

  if (isOnset) lastOnsetTime = now

  // 120 until the tracker has heard enough (about 8 s), then its tempo.
  const outputBpm = Math.round(tempoTracker.bpm ?? 120)
  const beatLockStrength = estimateBeatLockStrength(onsetHistory, outputBpm)

  callback?.({
    bpm: outputBpm,
    energy: smoothedEnergy,
    spectralCentroid: smoothedCentroid,
    rms: rms || 0,
    peakAbs,
    clipRatio,
    zcr: zcr || 0,
    lowBandEnergy: bands.low,
    midBandEnergy: bands.mid,
    spectralFlux: flux,
    isOnset,
    onsetStrength,
    onsetThreshold: fluxThreshold,
    beatLockStrength,
    drums: !isSilent && drums.present,
    tempoConfidence: relearnFrames ? 0 : tempoTracker.confidence,
    // Beat, bar and phrase (barTracker.js). Times are on the sample clock, in ms from the start.
    beatPhase: barTracker.beatPhase,
    beatInBar: barPosition?.beatInBar ?? null,
    barInPhrase: barPosition?.barInPhrase ?? null,
    barStartMs,
    phraseStartMs,
    downbeatConfidence: barTracker.confidence,
    isSilent,
  })
}

function estimateBeatLockStrength(timestamps, referenceBpm) {
  if (timestamps.length < 6 || !Number.isFinite(referenceBpm) || referenceBpm <= 0) return 0

  const expectedInterval = 60000 / referenceBpm
  const intervals = []
  for (let i = 1; i < timestamps.length; i++) {
    intervals.push(timestamps[i] - timestamps[i - 1])
  }
  if (!intervals.length) return 0

  let coherent = 0
  for (const interval of intervals) {
    const closest = Math.min(
      Math.abs(interval - expectedInterval),
      Math.abs(interval - expectedInterval * 0.5),
      Math.abs(interval - expectedInterval * 2),
    )
    if (closest <= 40) coherent++  // Tightened from 45ms
  }

  return coherent / intervals.length
}
