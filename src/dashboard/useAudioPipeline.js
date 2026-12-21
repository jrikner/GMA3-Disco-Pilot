import { createGapFilter } from '../audio/gapFilter.js'
import {MIN_INPUT_GAIN,clampInputGain,danteGainTarget,loudGainTarget} from '../audio/inputGain.js'
import { DANTE_INPUT, checkDanteLevel } from '../audio/dante.js'
import { createBackupPlan, findBackup } from '../audio/backupInput.js'
import { phraseEvidence } from '../engine/night.js'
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
  captureFailure, startCapture, stopCapture, listAudioDevices, getInputGain, setInputGain as applyInputGain,
} from '../audio/capture.js'
import { startBPMDetector, stopBPMDetector } from '../audio/bpmDetector.js'
import {
  initGenreDetector, startGenreDetector, setGenreSilent, stopGenreDetector, getGenreDetectorStatus,
} from '../audio/genreDetector.js'
import { createGenrePipeline } from '../audio/genreHeuristics.js'
import { currentGuidance } from './useTracks.js'
import useDjLink from './useDjLink.js'
import { mergeFrame } from '../djlink/mergeFrame.js'
import { recordEvent, recordFrame } from './recorder.js'
import { frameStep } from './frameStep.js'
import { engine } from '../engine/show.js'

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
const STALLED_MS = 2000 // frames arrive about 11 times a second; none for this long and the input has stalled
const BACKUP_CHECK_MS = 5000 // pause between looks at the lost input while the backup runs
const BACKUP_GAIN = 1.6
const NO_SIGNAL_MS = 5000 // this long below the silence level and the input is called out

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0)
function percentile(values, ratio) {
  if (!values.length) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1))]
}
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export default function useAudioPipeline() {
  const link = useDjLink()
  const updateLive = useStore((s) => s.updateLive)
  const audioDeviceId = useStore((s) => s.audioDeviceId)
  const inputGain = useStore((s) => s.inputGain)
  const setInputGain = useStore((s) => s.setInputGain)
  const autoInputGain = useStore((s) => s.autoInputGain)
  const isCapturing = useStore((s) => s.live.isCapturing)

  const [cleanupWarning,setCleanupWarning]=useState('')
  useEffect(()=>{
    const show=e=>setCleanupWarning(e.detail)
    window.addEventListener?.('dante-cleanup',show)
    return ()=>window.removeEventListener?.('dante-cleanup',show)
  },[])
  const [retrying,setRetrying]=useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [danteLevel,setDanteLevel]=useState(null)
  const rawLevels=useRef([])
  const [danteStatus, setDanteStatus] = useState(null)
  const [audioDevices, setAudioDevices] = useState([])
  const [autoGainStatus, setAutoGainStatus] = useState('')

  const startTokenRef = useRef(0)
  const startInFlightRef = useRef(false)
  const shouldRunRef = useRef(true)
  const retryTimerRef = useRef(null)
  const reconnectingRef = useRef(false) // a running unicast input dropped out: reconnect it without a click
  const lastFrameAtRef = useRef(-Infinity)
  const backupRef = useRef(null)
  backupRef.current ??= createBackupPlan()
  const probeRef = useRef(null) // the check of the lost Dante input in flight
  const inputLostRef = useRef(null) // the running input's recovery path
  const genrePipelineRef = useRef(createGenrePipeline())
  const frameMemoRef = useRef({ locked: null }) // frameStep's memory between frames
  const lastSignalAtRef = useRef(0)
  const gainImmediateRef = useRef(true)
  const gapsRef = useRef(null)
  gapsRef.current ??= createGapFilter()
  const autoGainTargetRef = useRef(1.6)
  const autoGainCollectingRef = useRef(false)
  const autoGainSamplesRef = useRef([])
  const autoGainIntervalRef = useRef(null)
  const autoGainTimeoutRef = useRef(null)

  // ── Devices ───────────────────────────────────────────────────────────────

  const deviceRequest = useRef(0)
  const loadAudioDevices = useCallback(async () => {
    const id = ++deviceRequest.current
    try {
      // Enumeration must not open another microphone after Stop Listening.
      const devices = await listAudioDevices()
      if (id === deviceRequest.current) setAudioDevices(devices.filter(d => d.deviceId))
    } catch { /* Capture owns permission errors. Retain the last usable list. */ }
  }, [])

  useEffect(() => {
    loadAudioDevices()
    const onChange = () => { loadAudioDevices() }
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    return () => {
      deviceRequest.current++
      navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
    }
  }, [loadAudioDevices])

  // ── Genre decisions ───────────────────────────────────────────────────────

  const applyGenre = useCallback((genre, confidence, extra = {}) => {
    updateLive({ genre, genreConfidence: confidence, ...extra })
    engine.onGenre(genre)
  }, [updateLive])

  // Deck tempo normally rides on audio frames. Without them it still drives the speed masters.
  useEffect(() => {
    let ticked = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      // After sleep this timer may run before the first new frame: give the audio its time again.
      if (now - ticked > 1000) lastFrameAtRef.current = now
      ticked = now
      const age = now - lastFrameAtRef.current
      if (age < 500) return
      // Silence and "no signal" are read from frames, so only this notices that frames stopped.
      if (age >= STALLED_MS && inputLostRef.current) {
        lastFrameAtRef.current = now
        void inputLostRef.current('Audio stalled: no data from the input. Restarting it…')
      }
      const beat = mergeFrame({}, link.current)
      if (beat.source !== 'link') return
      engine.onLinkTempo(beat)
      if (!useStore.getState().overrides.holdFreeze) updateLive({ bpm: Number(beat.bpm.toFixed(2)), source: 'link' })
    }, 100)
    return () => window.clearInterval(timer)
  }, [link, updateLive])

  const handleBpmFrame = useCallback((audio) => {
    lastFrameAtRef.current = performance.now()
    if (gapsRef.current.skip()) return
    const frame = mergeFrame(audio, link.current)
    recordFrame(frame)
    const state = useStore.getState()
    setGenreSilent(Boolean((frame.audioFrame ?? frame).isSilent))
    const locked = state.overrides.lockedGenre
    const bpm = frame.bpm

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

    const frozen = Boolean(state.overrides.holdFreeze)
    if (!frozen) {
      updateLive({
        // The detector reports its 120 default over silence: show no tempo rather than one nobody played.
        bpm: frame.source === 'link' ? Number(bpm.toFixed(2)) : frame.isSilent || frame.tempoConfidence === 0 ? null : bpm,
        source: frame.source ?? 'audio',
        phrase: phraseEvidence(frame.audioFrame ?? frame),
        energy: frame.energy,
        spectralCentroid: frame.spectralCentroid,
        rms: frame.rms,
        isSilent: frame.isSilent,
      })
    }
    if (frame.source === 'link' && !frozen && !noSignal) frame.guidance = currentGuidance(link.current?.live, state, now)
    frameStep(frame, { frozen, locked, memo: frameMemoRef.current, pipeline: genrePipelineRef.current, applyGenre, engine })
  }, [applyGenre, updateLive, link])

  const handleGenreResult = useCallback((result) => {
    if (useStore.getState().overrides.holdFreeze) return
    const pipeline = genrePipelineRef.current
    const genre = pipeline.onModel(result)
    const confidence = pipeline.rockBlocked ? 0 : result.scores?.[genre] ?? result.rawConfidence ?? 0
    applyGenre(genre, confidence, { rockBlocked: pipeline.rockBlocked,
      topGenres: (result.topGenres || []).slice(0, 3), genreProvisional: Boolean(result.provisional) })
  }, [applyGenre])

  // ── Start / stop ──────────────────────────────────────────────────────────

  const clearRetry = () => {
    setRetrying(false)
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }

  const detachInput = useRef(null)
  const teardown = async () => {
    inputLostRef.current = null
    probeRef.current?.abort()
    detachInput.current?.()
    detachInput.current = null
    engine.clearLinkTiming()
    stopBPMDetector()
    stopGenreDetector()
    await stopCapture()
  }

  // While the backup runs, look at the lost input without opening it for analysis: a muted Dante check, or the device list.
  const watchPrimary = async (stale) => {
    const plan = backupRef.current
    while (!stale()) {
      await new Promise(resolve => window.setTimeout(resolve, BACKUP_CHECK_MS))
      if (stale()) return
      const { audioDeviceId: id, danteRoute } = useStore.getState()
      let ok = false
      try {
        if (id === DANTE_INPUT) {
          probeRef.current = new AbortController()
          const level = await checkDanteLevel(danteRoute, probeRef.current.signal, () => {}, 4000)
          ok = !level.error && level.packets > 0 && !['dropout', 'incomplete'].includes(level.health)
        } else {
          const devices = await listAudioDevices()
          ok = id ? devices.some(d => d.deviceId === id) : devices.length > 0
        }
      } catch { /* counts as not back yet */ }
      if (stale()) return
      if (!plan.checked(ok)) continue
      const back = ++startTokenRef.current
      recordEvent({ type: 'decision', reason: 'Main input is stable again. Leaving the backup input.' })
      updateLive({ isCapturing: false, backupInput: null, noSignal: false, bpm: null, source: 'audio' })
      await teardown()
      if (back !== startTokenRef.current || !shouldRunRef.current) return
      startInFlightRef.current = false
      reconnectingRef.current = true
      void startAudio(id)
      return
    }
  }

  const startAudio = useCallback(async (deviceId = useStore.getState().audioDeviceId, { userInitiated = false, backup = null } = {}) => {
    if (userInitiated) backupRef.current.reset()
    const unicast = deviceId === DANTE_INPUT && useStore.getState().danteRoute?.kind === 'unicast'
    if (userInitiated) reconnectingRef.current = false
    if (unicast && !userInitiated && !reconnectingRef.current) {
      shouldRunRef.current = false
      setDanteStatus({state:'waiting',message:'Press Start Listening to connect to the selected Dante channel.'})
      return
    }
    if (userInitiated) shouldRunRef.current = true
    if (startInFlightRef.current) return
    clearRetry()
    startInFlightRef.current = true
    setIsStarting(true)
    genrePipelineRef.current = createGenrePipeline()
    updateLive({ genre: 'unknown', genreConfidence: 0, rockBlocked: false, topGenres: [] })
    const token = ++startTokenRef.current
    const stale = () => token !== startTokenRef.current
    function scheduleRetry() {
      if ((unicast && !reconnectingRef.current) || !shouldRunRef.current || useStore.getState().live.isCapturing || retryTimerRef.current) return
      setRetrying(true)
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null
        if (shouldRunRef.current && !useStore.getState().live.isCapturing) void restart()
      }, AUTO_MIC_RETRY_MS)
    }
    async function restart() {
      const at = startTokenRef.current
      const { audioDeviceId: main, session } = useStore.getState()
      const choice = session.show?.backupInput
      const input = choice && backupRef.current.due() ? findBackup(choice, await listAudioDevices().catch(() => []), main) : null
      if (at !== startTokenRef.current || !shouldRunRef.current) return
      if (input) startAudio(input.deviceId, { backup: input })
      else startAudio()
    }
    const lost = () => backupRef.current.failed(Boolean(backup))

    try {
      setDanteStatus(null)
      setDanteLevel(null)
      rawLevels.current=[]
      const ended = async (reason) => {
        if (stale() || !shouldRunRef.current) return
        const loss = ++startTokenRef.current
        const { audioDeviceId: main, danteRoute } = useStore.getState()
        reconnectingRef.current = backup ? main === DANTE_INPUT && danteRoute?.kind === 'unicast' : unicast
        lost()
        startInFlightRef.current=false
        setIsStarting(false)
        updateLive({ isCapturing: false, backupInput: null, noSignal: false, source: 'audio', bpm: null,
          audioError: typeof reason === 'string' ? reason : 'Audio input disconnected. Retrying the selected input…' })
        await teardown()
        if (loss === startTokenRef.current && shouldRunRef.current && !startInFlightRef.current) scheduleRetry()
      }
      const { audioContext, sourceNode, stream } = await startCapture(deviceId, {
        route:useStore.getState().danteRoute,
        gain:backup ? BACKUP_GAIN : Math.min(deviceId===DANTE_INPUT && useStore.getState().autoInputGain ? 32 : Infinity,useStore.getState().inputGain),
        onGap:()=>{ if (!stale() && gapsRef.current.gap()) recordEvent({type:'decision',reason:`Gap in the Dante audio (${gapsRef.current.count} so far). Detection skipped it.`}) },
        onLevel:level=>{
          if(stale())return
          setDanteLevel(level)
          if(rawLevels.current.length>=30)rawLevels.current.shift()
          rawLevels.current.push(level)
        },
        onStatus:status => {
          if (stale()) return
          setDanteStatus(status)
          if (status.state === 'error') void ended(status.message)
        },
      })
      if (stale()) return
      if (deviceId !== DANTE_INPUT) void loadAudioDevices()
      const tracks = stream?.getAudioTracks() || []
      detachInput.current = () => tracks.forEach(t => t.removeEventListener('ended', ended))
      tracks.forEach(t => t.addEventListener('ended', ended, { once: true }))
      if (tracks.some(t => t.readyState === 'ended')) { await ended(); return }
      autoGainTargetRef.current = getInputGain()

      await startBPMDetector(audioContext, sourceNode, (frame) => {
        if (!stale()) handleBpmFrame(frame)
      })
      if (stale()) return

      // Show tempo and levels while the heavier genre model is loading.
      lastFrameAtRef.current = performance.now()
      inputLostRef.current = ended
      backupRef.current.started(Boolean(backup))
      updateLive({ isCapturing: true, audioError: null, backupInput: backup ? backup.label || 'Backup input' : null })
      if (backup) {
        recordEvent({ type: 'decision', reason: 'Main input lost. Backup input in use: ' + (backup.label || 'unnamed') })
        void watchPrimary(stale)
      }
      await initGenreDetector(useStore.getState().session.tonightContexts || [])
      if (stale() || !audioContext || audioContext.state === 'closed') return
      updateLive({ genreDetectorStatus: getGenreDetectorStatus() })

      // Tempo already runs: a genre failure must not take it down.
      let genreProcessor = null, genreStatus = null
      try {
        genreProcessor = await startGenreDetector(audioContext, (result) => {
          if (!stale()) handleGenreResult(result)
        })
      } catch (error) {
        if (stale()) return
        console.warn('Genre analysis did not start:', error)
        genreStatus = { mode: 'bpm', reason: 'start_failed', detail: error.message }
        recordEvent({ type: 'decision', reason: 'Genre analysis did not start. Tempo continues; choose a genre by hand or restart listening.' })
      }
      if (genreProcessor) sourceNode.connect(genreProcessor)
      if (stale()) return

      // A suspended context can resume without changing the selected input.
      audioContext.addEventListener?.('statechange', () => {
        if (!stale() && audioContext.state === 'suspended') audioContext.resume().catch(() => {})
      })

      updateLive({ isCapturing: true, audioError: null, genreDetectorStatus: genreStatus ?? getGenreDetectorStatus() })
    } catch (err) {
      if (stale()) return
      const failure = captureFailure(err, { reconnecting: reconnectingRef.current })
      lost()
      // With a backup named, a refused reconnect or a refused backup must not end the attempts.
      const covered = backupRef.current.canUse() && useStore.getState().session.show?.backupInput
      if (!failure.retry && !covered) shouldRunRef.current = reconnectingRef.current = false
      else console.warn('Audio input interrupted, retrying:', err)
      await teardown()
      if (!stale()) updateLive({ isCapturing: false, backupInput: null, bpm: null, source: 'audio', audioError: failure.message })
    } finally {
      if (!stale()) {
        startInFlightRef.current = false
        setIsStarting(false)
        scheduleRetry()
      }
    }
  }, [handleBpmFrame, handleGenreResult, loadAudioDevices, updateLive])

  const stopAudio = useCallback(async ({ userInitiated = false } = {}) => {
    if (userInitiated) shouldRunRef.current = false
    backupRef.current.reset()
    reconnectingRef.current = false
    startTokenRef.current += 1
    startInFlightRef.current=false
    setIsStarting(false)
    setDanteStatus(null)
    clearRetry()
    genrePipelineRef.current = createGenrePipeline()
    lastSignalAtRef.current = 0
    updateLive({ isCapturing: false, backupInput: null, noSignal: false, bpm: null, source: 'audio', energy: 0, rms: 0, audioError:null })
    await teardown()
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
    const auto=audioDeviceId===DANTE_INPUT && autoInputGain
    if(audioDeviceId===DANTE_INPUT && !auto){
      if(useStore.getState().manualInputGain!==inputGain)useStore.setState({manualInputGain:inputGain})
    }
    const next=auto ? Math.min(inputGain,32) : inputGain
    if(next!==inputGain)setInputGain(next)
    applyInputGain(next, { immediate: gainImmediateRef.current })
    gainImmediateRef.current = true
  }, [inputGain, audioDeviceId, autoInputGain,setInputGain])

  const setGain = useCallback((value, { immediate = true, trackAsAutoTarget = false } = {}) => {
    const {audioDeviceId:id,autoInputGain:auto}=useStore.getState()
    const next = Math.min(id===DANTE_INPUT && auto ? 32 : Infinity,clampInputGain(value,id))
    if (trackAsAutoTarget) {autoGainTargetRef.current = next; rawLevels.current=[]}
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
    setAutoGainStatus('')
    if (!isCapturing || !autoInputGain) { stopLoop(); return undefined }

    if (audioDeviceId===DANTE_INPUT) {
      rawLevels.current=[]
      autoGainIntervalRef.current=window.setInterval(()=>{
        if(backupRef.current.active())return // the saved gain belongs to the main input
        const current=getInputGain()
        const next=danteGainTarget(rawLevels.current.splice(0),current)
        if(next!==current)setGain(next,{immediate:false})
      },3000)
      return stopLoop
    }
    const measure = () => {
      if (backupRef.current.active()) return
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
          const current = getInputGain()
          const lower = loudGainTarget(p95Peak, current)
          if (lower < current) setGain(lower, { immediate: false })
          setAutoGainStatus(`${clock()} Auto gain: loud input, ${lower < current ? `lowered to ${lower.toFixed(2)}×` : 'already at the lowest gain. Turn the source down.'}`)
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
  }, [autoInputGain, audioDeviceId, isCapturing, setGain])

  return {
    isStarting, retrying, cleanupWarning, audioDevices, autoGainStatus, startAudio, stopAudio, setGain,
    autoGainTargetRef, audioDeviceId, danteStatus, danteLevel,
  }
}
