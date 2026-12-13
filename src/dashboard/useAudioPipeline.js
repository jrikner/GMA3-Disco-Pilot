/**
 * Audio pipeline for the dashboard: microphone capture → BPM + genre detectors
 * → lighting engine. Also owns the periodic auto input gain.
 *
 * Capture restarts itself if the device drops out (a USB interface being
 * re-plugged mid-show must not need a click).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import {
  startCapture, stopCapture, listAudioDevices, getInputGain, setInputGain as applyInputGain,
} from '../audio/capture.js'
import { startBPMDetector, stopBPMDetector } from '../audio/bpmDetector.js'
import {
  initGenreDetector, startGenreDetector, stopGenreDetector, getGenreDetectorStatus,
} from '../audio/genreDetector.js'
import {
  normalizeBpmByGenre, resolveAmbiguousGenre, inferFallbackGenreFromBpm, inferEdmTechnoRemapGenre,
  getTopGenreScore, HIPHOP_AUTO_REMAP_MIN_BPM, HIPHOP_AUTO_REMAP_MAX_BPM, HIPHOP_AUTO_REMAP_SCORE_FLOOR,
  HIPHOP_AUTO_REMAP_STABLE_FRAMES, EDM_TECHNO_REMAP_STABLE_FRAMES, GENRE_FALLBACK_MIN_STABLE_FRAMES,
} from '../audio/genreHeuristics.js'
import { engine } from '../engine/show.js'

export const MIN_INPUT_GAIN = 0.25
export const MAX_INPUT_GAIN = 8
const AUTO_GAIN_CHECK_INTERVAL_MS = 60000
const AUTO_GAIN_MEASUREMENT_WINDOW_MS = 10000
const AUTO_GAIN_SILENT_RMS_THRESHOLD = 0.005
const AUTO_GAIN_QUIET_RMS_MAX = 0.02
const AUTO_GAIN_TARGET_RMS = 0.035
const AUTO_GAIN_MIN_RMS_FOR_TARGET = 0.006
const AUTO_GAIN_LOUD_CLIP_RATIO_AVG = 0.002
const AUTO_GAIN_LOUD_PEAK_P95 = 0.92
const AUTO_GAIN_LOUD_RMS_P95 = 0.1
const AUTO_GAIN_MAX_BOOST = 2
const AUTO_MIC_RETRY_MS = 2500
const NO_SIGNAL_MS = 5000 // this long below the silence level and the input is called out

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0)
function percentile(values, ratio) {
  if (!values.length) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1))]
}
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function newCandidates() {
  return {
    fallback: { genre: null, count: 0 },
    edmTechno: { genre: null, count: 0 },
    hiphop: { genre: null, count: 0 },
  }
}

export default function useAudioPipeline() {
  const updateLive = useStore((s) => s.updateLive)
  const audioDeviceId = useStore((s) => s.audioDeviceId)
  const inputGain = useStore((s) => s.inputGain)
  const setInputGain = useStore((s) => s.setInputGain)
  const autoInputGain = useStore((s) => s.autoInputGain)
  const isCapturing = useStore((s) => s.live.isCapturing)

  const [isStarting, setIsStarting] = useState(false)
  const [audioDevices, setAudioDevices] = useState([])
  const [autoGainStatus, setAutoGainStatus] = useState('')

  const startTokenRef = useRef(0)
  const startInFlightRef = useRef(false)
  const shouldRunRef = useRef(true)
  const retryTimerRef = useRef(null)
  const adjustedBpmRef = useRef(null)
  const lastModelGenreRef = useRef(null)
  const lastSignalAtRef = useRef(0)
  const candidatesRef = useRef(newCandidates())
  const gainImmediateRef = useRef(true)
  const autoGainTargetRef = useRef(1.6)
  const autoGainCollectingRef = useRef(false)
  const autoGainSamplesRef = useRef([])
  const autoGainIntervalRef = useRef(null)
  const autoGainTimeoutRef = useRef(null)

  // ── Devices ───────────────────────────────────────────────────────────────

  const loadAudioDevices = useCallback(async () => {
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach((t) => t.stop())
      setAudioDevices(await listAudioDevices())
    } catch (err) {
      updateLive({ audioError: err?.message || 'Microphone access is unavailable.' })
    }
  }, [updateLive])

  useEffect(() => {
    loadAudioDevices()
    const onChange = () => { loadAudioDevices() }
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
  }, [loadAudioDevices])

  // ── Genre decisions ───────────────────────────────────────────────────────

  const applyGenre = useCallback((genre, confidence, extra = {}) => {
    updateLive({ genre, genreConfidence: confidence, ...extra })
    engine.onGenre(genre)
  }, [updateLive])

  /** Run one "N stable frames then switch" vote. */
  const vote = (slot, genre, needed) => {
    const candidates = candidatesRef.current
    if (!genre) { candidates[slot] = { genre: null, count: 0 }; return false }
    if (candidates[slot].genre === genre) candidates[slot].count += 1
    else candidates[slot] = { genre, count: 1 }
    if (candidates[slot].count < needed) return false
    candidates[slot] = { genre: null, count: 0 }
    return true
  }

  const handleBpmFrame = useCallback((frame) => {
    const state = useStore.getState()
    const liveState = state.live || {}
    const locked = state.overrides.lockedGenre
    const effectiveGenre = locked || liveState.genre || 'unknown'
    const adjusted = normalizeBpmByGenre(frame.bpm, effectiveGenre, adjustedBpmRef.current)
    if (Number.isFinite(adjusted)) adjustedBpmRef.current = adjusted
    const bpm = Number.isFinite(adjusted) ? adjusted : frame.bpm

    if (autoGainCollectingRef.current) {
      autoGainSamplesRef.current.push({
        rms: Number.isFinite(frame.rms) ? frame.rms : 0,
        peakAbs: Number.isFinite(frame.peakAbs) ? frame.peakAbs : 0,
        clipRatio: Number.isFinite(frame.clipRatio) ? frame.clipRatio : 0,
      })
    }

    // Checked straight from the level, not from the detector's slower silence flag.
    const now = Date.now()
    if (!lastSignalAtRef.current || (frame.rms || 0) >= AUTO_GAIN_SILENT_RMS_THRESHOLD) lastSignalAtRef.current = now
    const noSignal = now - lastSignalAtRef.current >= NO_SIGNAL_MS
    if (noSignal !== Boolean(state.live.noSignal)) updateLive({ noSignal })

    if (state.overrides.holdFreeze) return

    updateLive({
      bpm,
      energy: frame.energy,
      spectralCentroid: frame.spectralCentroid,
      rms: frame.rms,
      isSilent: frame.isSilent,
    })

    if (!locked && !frame.isSilent) {
      const currentGenre = liveState.genre || 'unknown'
      const topGenres = Array.isArray(liveState.topGenres) ? liveState.topGenres : []

      // Sustained hip-hop tempo with at least a hint from the model.
      let hiphopVote = null
      if (currentGenre !== 'hiphop' && bpm >= HIPHOP_AUTO_REMAP_MIN_BPM && bpm <= HIPHOP_AUTO_REMAP_MAX_BPM) {
        const score = getTopGenreScore(topGenres, 'hiphop')
        if (score >= HIPHOP_AUTO_REMAP_SCORE_FLOOR || bpm <= 96 || currentGenre === 'unknown') hiphopVote = 'hiphop'
      }
      if (vote('hiphop', hiphopVote, HIPHOP_AUTO_REMAP_STABLE_FRAMES)) {
        applyGenre('hiphop', Math.max(0.3, getTopGenreScore(topGenres, 'hiphop') || liveState.genreConfidence || 0))
      }

      // EDM ↔ Techno by sustained tempo band.
      let edmTechnoVote = null
      if (currentGenre === 'edm' || currentGenre === 'techno') {
        const remap = inferEdmTechnoRemapGenre(currentGenre, bpm)
        if (remap !== currentGenre) edmTechnoVote = remap
      }
      if (vote('edmTechno', edmTechnoVote, EDM_TECHNO_REMAP_STABLE_FRAMES)) {
        applyGenre(edmTechnoVote, Math.max(0.32, liveState.genreConfidence || 0))
      }

      // No model verdict yet (or no model at all): go by tempo.
      let fallbackVote = null
      if (currentGenre === 'unknown') {
        const inferred = inferFallbackGenreFromBpm(bpm)
        if (inferred !== 'unknown') fallbackVote = inferred
      }
      if (vote('fallback', fallbackVote, GENRE_FALLBACK_MIN_STABLE_FRAMES)) {
        applyGenre(fallbackVote, 0.25)
      }
    }

    engine.onFrame({ ...frame, bpm })
  }, [applyGenre, updateLive])

  const handleGenreResult = useCallback((result) => {
    const state = useStore.getState()
    if (state.overrides.holdFreeze) return
    const liveState = state.live || {}
    // The detector repeats its verdict every window: an unchanged one only refreshes the scores,
    // so it does not undo a tempo decision made in between.
    if (result.genre === lastModelGenreRef.current) {
      updateLive({ topGenres: (result.topGenres || []).slice(0, 3) })
      return
    }
    lastModelGenreRef.current = result.genre
    const bpmHint = Number.isFinite(liveState.bpm) && liveState.bpm > 0 ? liveState.bpm : adjustedBpmRef.current
    const genre = resolveAmbiguousGenre(result, bpmHint, liveState.genre)
    const confidence = (result.topGenres || []).find((entry) => entry?.genre === genre)?.raw
      ?? result.rawConfidence
      ?? result.confidence
      ?? 0
    applyGenre(genre, confidence, { topGenres: (result.topGenres || []).slice(0, 3) })
  }, [applyGenre, updateLive])

  // ── Start / stop ──────────────────────────────────────────────────────────

  const clearRetry = () => {
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }

  const teardown = async () => {
    stopBPMDetector()
    stopGenreDetector()
    await stopCapture()
  }

  const startAudio = useCallback(async (deviceId = useStore.getState().audioDeviceId, { userInitiated = false } = {}) => {
    if (userInitiated) shouldRunRef.current = true
    if (startInFlightRef.current) return
    clearRetry()
    startInFlightRef.current = true
    setIsStarting(true)
    adjustedBpmRef.current = null
    lastModelGenreRef.current = null
    candidatesRef.current = newCandidates()
    const token = ++startTokenRef.current
    const stale = () => token !== startTokenRef.current

    try {
      const { audioContext, sourceNode } = await startCapture(deviceId)
      if (stale()) { await stopCapture(); return }
      autoGainTargetRef.current = getInputGain()

      await initGenreDetector(useStore.getState().session.tonightContexts || [])
      if (stale() || !audioContext || audioContext.state === 'closed') { await teardown(); return }
      updateLive({ genreDetectorStatus: getGenreDetectorStatus() })

      await startBPMDetector(audioContext, sourceNode, (frame) => {
        if (!stale()) handleBpmFrame(frame)
      })
      if (stale()) { await teardown(); return }

      const genreProcessor = await startGenreDetector(audioContext, (result) => {
        if (!stale()) handleGenreResult(result)
      })
      if (genreProcessor) sourceNode.connect(genreProcessor)
      if (stale()) { await teardown(); return }

      // A device that disappears ends its track; pick capture back up.
      audioContext.addEventListener?.('statechange', () => {
        if (!stale() && audioContext.state === 'suspended') audioContext.resume().catch(() => {})
      })

      updateLive({ isCapturing: true, audioError: null, genreDetectorStatus: getGenreDetectorStatus() })
    } catch (err) {
      if (stale()) return
      console.error('Failed to start audio:', err)
      await teardown()
      updateLive({ isCapturing: false, audioError: err?.message || 'Unable to start audio capture.' })
    } finally {
      startInFlightRef.current = false
      setIsStarting(false)
      if (shouldRunRef.current && !useStore.getState().live?.isCapturing && !retryTimerRef.current) {
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null
          if (shouldRunRef.current && !useStore.getState().live?.isCapturing) startAudio()
        }, AUTO_MIC_RETRY_MS)
      }
    }
  }, [handleBpmFrame, handleGenreResult, updateLive])

  const stopAudio = useCallback(async ({ userInitiated = false } = {}) => {
    if (userInitiated) shouldRunRef.current = false
    startTokenRef.current += 1
    clearRetry()
    adjustedBpmRef.current = null
    candidatesRef.current = newCandidates()
    await teardown()
    lastSignalAtRef.current = 0
    updateLive({ isCapturing: false, noSignal: false })
  }, [updateLive])

  useEffect(() => {
    shouldRunRef.current = true
    startAudio()
    return () => {
      shouldRunRef.current = false
      clearRetry()
      stopAudio()
    }
    // Mount/unmount only: device changes restart explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Input gain ────────────────────────────────────────────────────────────

  useEffect(() => {
    applyInputGain(inputGain, { immediate: gainImmediateRef.current })
    gainImmediateRef.current = true
  }, [inputGain])

  const setGain = useCallback((value, { immediate = true, trackAsAutoTarget = false } = {}) => {
    const next = clamp(value, MIN_INPUT_GAIN, MAX_INPUT_GAIN)
    if (trackAsAutoTarget) autoGainTargetRef.current = next
    gainImmediateRef.current = immediate
    setInputGain(next)
    return next
  }, [setInputGain])

  useEffect(() => {
    const stopLoop = () => {
      if (autoGainIntervalRef.current) window.clearInterval(autoGainIntervalRef.current)
      if (autoGainTimeoutRef.current) window.clearTimeout(autoGainTimeoutRef.current)
      autoGainIntervalRef.current = null
      autoGainTimeoutRef.current = null
      autoGainCollectingRef.current = false
      autoGainSamplesRef.current = []
    }
    if (!isCapturing || !autoInputGain) { stopLoop(); return undefined }

    const measure = () => {
      autoGainCollectingRef.current = true
      autoGainSamplesRef.current = []
      autoGainTimeoutRef.current = window.setTimeout(() => {
        autoGainCollectingRef.current = false
        const samples = autoGainSamplesRef.current.splice(0)
        const rms = samples.map((s) => s.rms).filter(Number.isFinite)
        if (!rms.length) return
        const meanRms = mean(rms)
        if (meanRms < AUTO_GAIN_SILENT_RMS_THRESHOLD) {
          setAutoGainStatus(`${clock()} Auto gain: pause detected, no change`)
          return
        }
        const avgClip = mean(samples.map((s) => s.clipRatio).filter(Number.isFinite))
        const p95Peak = percentile(samples.map((s) => s.peakAbs).filter(Number.isFinite), 0.95)
        const p95Rms = percentile(rms, 0.95)
        if (avgClip >= AUTO_GAIN_LOUD_CLIP_RATIO_AVG
          || (p95Peak >= AUTO_GAIN_LOUD_PEAK_P95 && p95Rms >= AUTO_GAIN_LOUD_RMS_P95)) {
          const reset = clamp(autoGainTargetRef.current, MIN_INPUT_GAIN, AUTO_GAIN_MAX_BOOST)
          setGain(reset, { immediate: false })
          setAutoGainStatus(`${clock()} Auto gain: loud input, reset to ${reset.toFixed(2)}×`)
          return
        }
        if (meanRms < AUTO_GAIN_QUIET_RMS_MAX) {
          const current = getInputGain()
          const target = clamp(
            current * (AUTO_GAIN_TARGET_RMS / Math.max(meanRms, AUTO_GAIN_MIN_RMS_FOR_TARGET)),
            MIN_INPUT_GAIN,
            AUTO_GAIN_MAX_BOOST,
          )
          if (target > current + 0.01) {
            setGain(target, { immediate: false })
            setAutoGainStatus(`${clock()} Auto gain: raised to ${target.toFixed(2)}×`)
          } else {
            setAutoGainStatus(`${clock()} Auto gain: quiet input, already at the limit`)
          }
          return
        }
        setAutoGainStatus(`${clock()} Auto gain: level healthy`)
      }, AUTO_GAIN_MEASUREMENT_WINDOW_MS)
    }

    autoGainIntervalRef.current = window.setInterval(measure, AUTO_GAIN_CHECK_INTERVAL_MS)
    return stopLoop
  }, [autoInputGain, isCapturing, setGain])

  return {
    isStarting, audioDevices, autoGainStatus, startAudio, stopAudio, setGain,
    autoGainTargetRef, audioDeviceId,
  }
}
