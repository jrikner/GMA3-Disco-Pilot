import { automaticEffects } from './automaticEffects.js'
import PerformanceBar from './PerformanceBar.jsx'
import Director from './Director.jsx'
/**
 * Live operator dashboard.
 *
 *   row 1: detected genre · audio/BPM · what is on stage
 *   row 2: controls · force genre + panic · effects
 *
 * Keyboard: 1–8 lock genre · 0 auto · Space tap · N next look · D drop ·
 *           B blackout · F freeze · R resync
 */

import { setupCalibration } from '../engine/calibration.js'
import OperatorTools from './OperatorTools.jsx'
import { pauseRecording, recordEvent, describe } from './recorder.js'
import { DEFAULT_PERFORMANCE, mergePerformance } from '../engine/performance.js'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import useStore from '../store/appState.js'
import { initialGenre } from '../audio/genreHeuristics.js'
import { setContextWeights } from '../audio/genreDetector.js'
import { silentDefaultAlternative } from '../audio/capture.js'
import { getProfile, TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
import { buildRecipePlan } from '../ma3/showPlan.js'
import { COLOUR_POOL, MOVEMENT_POOL } from '../engine/looks.js'
import { configureShow, engine, forgetOutputTrust, onShowEvent, output } from '../engine/show.js'
import { acceptsShortcut } from '../engine/liveOutput.js'
import { consoleHeader, recentLines } from '../ma3/sendGate.js'
import useOutputControl from './useOutputControl.js'
import * as oscClient from '../osc/client.js'
import useAudioPipeline, { MIN_INPUT_GAIN, MAX_INPUT_GAIN } from './useAudioPipeline.js'
import ConsolePanel from './ConsolePanel.jsx'
import useLiveLayout from './useLiveLayout.js'
import styles from './Dashboard.module.css'

// Only the generated plan's effects are shown.
const EFFECTS = [
  { key: 'movement', label: 'Movement' },
  { key: 'dimmer', label: 'Dimmer effect' },
  { key: 'strobe', label: 'Strobe' },
  { key: 'beam', label: 'Beam' },
  { key: 'pulse', label: 'Dimmer pulse' },
  { key: 'circle', label: 'Movers: circle' },
  { key: 'pan', label: 'Movers: pan' },
  { key: 'tilt', label: 'Movers: tilt' },
]

const genreColors = {
  techno: '#64d2ff', edm: '#bf5af2', hiphop: '#ffd60a',
  pop: '#ff6eb4', eighties: '#ff9f0a', latin: '#30d158',
  rock: '#ff6961', corporate: '#aeaeb2', unknown: '#8e8e93',
}

function useConsoleLog() {
  const version = useRef(0)
  const subscribe = useCallback(notify => oscClient.subscribe(() => {
    version.current += 1
    notify()
  }), [])
  return useSyncExternalStore(subscribe, () => version.current)
}

const poolLabel = (pool, id) => pool.find((e) => e.id === id)?.label ?? id

export default function Dashboard() {
  const {
    live, osc,
    overrides, setLockedGenre, clearLockedGenre,
    setManualBpm, clearManualBpm, togglePhaser, setBlackout, setHoldFreeze,
    setScreen, session, updateSession, exitExample,
    setAudioDeviceId, inputGain, autoInputGain, setAutoInputGain,
    appendHistory, history,
  } = useStore()

  const {
    isStarting, audioDevices, autoGainStatus, startAudio, stopAudio, setGain, autoGainTargetRef, audioDeviceId,
  } = useAudioPipeline()
  // A silent system default (often a virtual device): offer a real input, never over a chosen one.
  const fallbackInput = silentDefaultAlternative(audioDevices, audioDeviceId)

  const logVersion = useConsoleLog()
  const [showLocked, lockShow] = useState(false)
  const [compact, setCompact] = useState(false)
  const [decision, setDecision] = useState("")
  const [tapTimes, setTapTimes] = useState([])
  const [dropFlash, setDropFlash] = useState(false)
  const [genreFlash, setGenreFlash] = useState(false)
  const [showConsole, setShowConsole] = useState(false)
  const [showContextEditor, setShowContextEditor] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const whiteOn = Boolean(engine.getState().white)
  const [dropDetection, setDropDetection] = useState(true)
  const [, forceRender] = useState(0)

  // The library size the show was built with, so the engine never picks a cue that was not stored.
  const plan = useMemo(() => buildRecipePlan(session.builtLibrary ? { ...session, show: { ...session.show, library: session.builtLibrary } } : session),
    [session.builtLibrary, session.show, session.fixtureGroups, session.avoidColors, session.emphasizeColors])

  const calibration = useMemo(() => setupCalibration(session),
    [session.calibration, session.fixtureGroups, session.buildInventory])
  const control = useOutputControl(plan, session, osc)
  const { state: outputState, armed, rehearsal, held, busy, listening, example } = control

  useEffect(() => example ? pauseRecording() : undefined, [example])

  useEffect(() => {
    recordEvent({ type: 'output', mode: listening ? 'listen only' : outputState.mode,
      reason: outputState.problem || (outputState.verified ? 'Console verified' : '') })
  }, [listening, outputState.mode, outputState.problem, outputState.verified])

  useEffect(() => {
    configureShow({
      plan,
      fallbackGenre: initialGenre(session.tonightContexts),
    })
  }, [plan, session.tonightContexts])

  useEffect(() => {
    engine.setCalibration(calibration)
  }, [plan, calibration])

  useEffect(() => {
    engine.setPerformance(mergePerformance(DEFAULT_PERFORMANCE, session.performance))
  }, [plan, session.tonightContexts, session.performance])

  useEffect(() => {
    let dropTimer, genreTimer
    const off = onShowEvent(event => {
      recordEvent(event)
      if (['decision','sectionChanged','song','drop','look'].includes(event.type)) setDecision(describe(event))
      if (event.type === 'command') return
      if (event.type === 'drop') {
        setDropFlash(true)
        clearTimeout(dropTimer)
        dropTimer = setTimeout(() => setDropFlash(false), 1500)
      }
      if (event.type === 'genre') {
        const { bpm, genreConfidence } = useStore.getState().live
        appendHistory({ ts: Date.now(), genre: event.genre, bpm, confidence: genreConfidence || 0 })
        setGenreFlash(true)
        clearTimeout(genreTimer)
        genreTimer = setTimeout(() => setGenreFlash(false), 600)
      }
      forceRender(n => n + 1)
    })
    engine.setListening(output.getState().listening)
    engine.start()
    const beforeUnload = event => {
      const current = output.getState()
      if (current.mode === 'armed' || current.pending.length) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      off()
      clearTimeout(dropTimer)
      clearTimeout(genreTimer)
      output.disarm()
      engine.stop()
      engine.resetSession()
      forgetOutputTrust()
      output.rehearse()
    }
  }, [appendHistory])

  // ── Overrides → engine ────────────────────────────────────────────────────

  useEffect(() => {
    if (overrides.lockedGenre) engine.lockGenre(overrides.lockedGenre)
    else engine.unlockGenre()
  }, [overrides.lockedGenre])

  useEffect(() => { engine.setManualBpm(overrides.manualBpm) }, [overrides.manualBpm])
  useEffect(() => {
    if (!armed && !rehearsal && engine.getState().white) engine.setHit(false)
  }, [armed, rehearsal])
  useEffect(() => { engine.setBlackout(overrides.blackout) }, [overrides.blackout])
  useEffect(() => { engine.setFrozen(overrides.holdFreeze) }, [overrides.holdFreeze])
  useEffect(() => { engine.setDropDetection(dropDetection) }, [dropDetection])
  useEffect(() => {
    for (const effect of EFFECTS) engine.setDisabled(effect.key, Boolean(overrides.disabledPhasers[effect.key]))
    // Listen Only emits no OSC events and a denied mic supplies no frames.
    // Re-read the engine after the change even when both sources are quiet.
    forceRender(n => n + 1)
  }, [overrides.disabledPhasers])

  // ── Actions ───────────────────────────────────────────────────────────────

  const tap = () => {
    const now = Date.now()
    const recent = [...tapTimes, now].filter((t) => now - t < 4000).slice(-8)
    setTapTimes(recent)
    if (recent.length >= 3) {
      const intervals = recent.slice(1).map((t, i) => t - recent[i])
      setManualBpm(Math.round(60000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)))
    }
  }

  const lockGenre = (id) => {
    if (overrides.lockedGenre === id) clearLockedGenre()
    else setLockedGenre(id)
  }

  const toggleWhite = () => engine.setHit(!engine.getState().white)

  // The console layout shows the same state and presses the same buttons.
  useLiveLayout({
    enabled: armed && Boolean(session.show?.liveLayout),
    white: whiteOn,
    controls: {
      lockGenre: setLockedGenre,
      unlockGenre: clearLockedGenre,
      nextLook: () => engine.nextLook(),
      drop: () => engine.triggerDrop(),
      toggleWhite,
      toggleBlackout: () => setBlackout(!useStore.getState().overrides.blackout),
      toggleFreeze: () => setHoldFreeze(!useStore.getState().overrides.holdFreeze),
      resync: () => engine.resync(),
      toggleEffect: togglePhaser,
    },
  })

  const toggleContext = (id) => {
    const current = session.tonightContexts || []
    const next = current.includes(id) ? current.filter((g) => g !== id) : [...current, id]
    updateSession({ tonightContexts: next })
    setContextWeights(next)
  }

  const saveHistory = async () => {
    if (!history.length) return
    const csv = ['time,genre,bpm,confidence',
      ...history.map((h) => `${new Date(h.ts).toISOString()},${h.genre},${h.bpm},${(h.confidence * 100).toFixed(1)}`),
    ].join('\n')
    await window.electronAPI?.fileSave({
      defaultName: `disco-pilot-${session.name || 'session'}-${new Date().toISOString().slice(0, 10)}.csv`,
      content: csv,
      fileType: 'csv',
    })
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────

  // Ignoring repeated shortcuts still allows Chromium to click a focused
  // button on every Enter keydown. Keep Blackout and other actions latched
  // until a new press, including buttons in the operator tools portal.
  function preventRepeatedActivation(event) {
    if (event.repeat && event.key === 'Enter' && event.target.tagName === 'BUTTON') {
      event.preventDefault()
    }
  }

  const keyHandlerRef = useRef(null)
  keyHandlerRef.current = (event) => {
    if (!acceptsShortcut(event)) return
    const key = event.key.toLowerCase()
    if ((showConsole || document.querySelector('[aria-modal="true"]')) && (key !== 'b' || overrides.blackout)) return
    if (!armed && !rehearsal && ['d', 'r'].includes(key)) return
    if (/^[1-8]$/.test(key)) lockGenre(TONIGHT_CONTEXTS[Number(key) - 1].id)
    else if (key === '0') clearLockedGenre()
    else if (key === ' ') tap()
    else if (key === 'n') engine.nextLook()
    else if (key === 'd') engine.triggerDrop()
    else if (key === 'b') setBlackout(!overrides.blackout)
    else if (key === 'f') setHoldFreeze(!overrides.holdFreeze)
    else if (key === 'r') engine.resync()
    else return
    event.preventDefault()
  }
  useEffect(() => {
    const handler = (event) => keyHandlerRef.current?.(event)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const stage = engine.getState()
  const automatic = automaticEffects(stage, dropDetection, overrides.disabledPhasers, plan.sequences.strobe != null)
  const displayGenre = overrides.lockedGenre ?? live.genre ?? 'unknown'
  const profile = getProfile(displayGenre)
  const stageProfile = getProfile(stage.genre || 'unknown')
  const consoleStatus = oscClient.getStatus()
  const recentCommands = useMemo(() => rehearsal || example
    ? outputState.commands.slice(-7).reverse().map(entry => ({ ...entry, ok: true, ts: entry.at }))
    : recentLines(oscClient.getLog()), [logVersion, rehearsal, example, outputState.commands])
  const hasShow = plan.groups.length > 0
  const header = listening ? { text:'Manual · Output disarmed', dot:'offline' } : rehearsal ? { text: 'Rehearsal · Offline', dot: 'offline' } : consoleHeader({ ...consoleStatus, reachable: osc.reachable, lastError: consoleStatus.lastError || osc.lastError, gateOk: armed })

  return (
    <div className={styles.dashboard} data-compact={compact} onKeyDownCapture={preventRepeatedActivation}>
      <header className={styles.topBar}>
        <span className={styles.appTitle}>{session.name || 'Disco Pilot'}</span>

        {example ? <span role="status" style={{ fontSize: 13 }}>
          <strong>Offline · Output disabled</strong> · {listening ? 'Select Resume Preview to return.' : 'Try Take Over, then Resume Preview.'}
        </span> : (
          <button className={styles.oscStatus} disabled={showLocked || listening} onClick={() => setShowConsole(true)} title="Open console connection">
            <span className={`${styles.oscDot} ${styles[header.dot] || ''}`} />
            {header.text}
            {!rehearsal && consoleStatus.ready && (osc.reachable === false || /reply port/i.test(osc.lastError || '')) && (
              <span style={{ color: 'var(--orange)', marginLeft: 6 }} role="status">
                {/reply port/i.test(osc.lastError || '') ? 'Reply port in use' : /lost/i.test(osc.lastError || '') ? 'Console lost' : 'grandMA3 not answering'}
              </span>
            )}
          </button>
        )}

        <div style={{ flex: 1 }} />

        <div className={styles.topBarRight}>
          {overrides.blackout && <span className={`${styles.badge} ${styles.badgeRed}`}>{listening ? 'Preview blackout' : 'Blackout'}</span>}
          {overrides.holdFreeze && <span className={`${styles.badge} ${styles.badgeRed}`}>Frozen</span>}
          {overrides.lockedGenre && !overrides.holdFreeze && (
            <span className={`${styles.badge} ${styles.badgeOrange}`}>Locked: {getProfile(overrides.lockedGenre).label}</span>
          )}
          <OperatorTools showLocked={showLocked} lockShow={lockShow} session={session} plan={plan} calibration={calibration} control={control} compact={compact} toggle={() => setCompact(v => !v)} blackout={() => setBlackout(listening ? !overrides.blackout : true)}/>
          {example ? <button className={styles.btnSmall} disabled={held || armed} onClick={() => {
            if (listening && !output.resumePreview()) return
            exitExample()
          }}>Exit example</button> : <>
            <button className={styles.btnSmall} disabled={showLocked || listening} onClick={() => setShowConsole(true)}>Console</button>
            {!listening && (armed
              ? <button className={styles.btnSmall} style={{ color: 'var(--red)' }} onClick={() => control.disarm()}>DISARM</button>
              : <button className={styles.btnSmall} disabled={!control.canArm || busy || held} onClick={() => control.verify(true)}>ARM</button>)}
            <button className={styles.btnSmall} disabled={showLocked || listening || armed || busy || held} onClick={() => setScreen('wizard')}>Setup</button>
          </>}
        </div>
      </header>
      <PerformanceBar stage={stage} live={live} control={control} change={type => {
        engine.setPerformance({ type })
        recordEvent({type:'decision',reason:'Performance · '+type})
        forceRender(n => n+1)
      }}/>

      {!armed && held && (
        <div role="alert" style={{ position: 'fixed', top: 60, left: '12%', right: '12%', zIndex: 100, padding: 18, background: '#401414', color: 'white' }}>
          {outputState.draining ? 'Sending Off commands…' : <>
            {outputState.recovery && <div style={{ overflowWrap: 'anywhere' }}>
              <strong>{outputState.recovery.show}</strong> · {outputState.recovery.destination} · Armed {new Date(outputState.recovery.armedAt).toLocaleString()}
            </div>}
            {outputState.problem && <div>{outputState.problem}</div>}
            Output interrupted. Check the original console and turn off any remaining effects manually.
            {outputState.pending.length > 0 && <strong> Check {outputState.pending.join(', ')}.</strong>}
            <button className={styles.btnSmall} onClick={() => output.acknowledge()}>I checked the console</button>
          </>}
        </div>
      )}
      {/* Genre */}
      <section
        className={`${styles.panel} ${styles.genrePanel}`}
        style={genreFlash ? { background: `${genreColors[displayGenre] || '#0a84ff'}22` } : {}}
      >
        <h2 className={styles.panelTitle}>Genre</h2>
        <div className={styles.genreName} style={{ color: genreColors[displayGenre] || 'var(--label-2)' }}>
          {profile.label}
        </div>
        <div className={styles.genreConfidence}>
          {overrides.lockedGenre
            ? 'Locked by you'
            : live.rockBlocked ? 'Ambient fallback · no sustained drums'
            : live.genreConfidence > 0
              ? `${Math.round(live.genreConfidence * 100)}% confidence`
              : (live.isCapturing ? 'Listening…' : 'Not listening')}
          {live.isSilent && live.isCapturing && ' · Silent input'}
        </div>

        <small>{live.isCapturing && live.phrase ? 'Audio bars · '+Object.entries(live.phrase).map(([n,b]) => b+'/'+n).join(' · ') : 'Phrase unknown'}</small>
        <small>{stage.hold ? 'Holding composition · clock running' : stage.restraintReason || decision}</small>
        <small>{stage.performance.direction?.name || 'Genre direction'} · {stage.layers?.colour || 'Cue'} · restraint {stage.performance.restraint}</small>
        {(live.topGenres || []).filter(g => !live.rockBlocked || g.genre !== 'rock').slice(0, 3).map(({ genre, raw }) => (
          <div key={genre} className={styles.genreCandidateRow}>
            <span style={{ minWidth: 120 }}>{getProfile(genre).label}</span>
            <div className={styles.genreBar}>
              <div
                className={styles.genreBarFill}
                style={{ width: `${(raw || 0) * 100}%`, background: genre === displayGenre ? genreColors[genre] : 'var(--surface-2)' }}
              />
            </div>
            <span className={styles.num}>{Math.round((raw || 0) * 100)}%</span>
          </div>
        ))}

        {live.genreDetectorStatus && live.genreDetectorStatus.mode !== 'maest' && (
          <div className={styles.footnote} style={{ marginTop: 'auto', color: 'var(--orange)' }} title={live.genreDetectorStatus.detail || ''}>
            {live.genreDetectorStatus.reason === 'no_webgl' ? 'WebGL unavailable.' : 'Genre model unavailable.'} Genre follows tempo only. Use keys 1–8 to choose.
          </div>
        )}
      </section>

      {/* Tempo and audio */}
      <section
        className={`${styles.panel} ${styles.audioPanel}`}
        style={dropFlash ? { boxShadow: 'inset 0 0 0 2px var(--orange)' } : {}}
      >
        <div className={styles.panelHead}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <h2 className={styles.panelTitle}>
              Tempo
              {dropFlash && <span className={`${styles.badge} ${styles.badgeOrange}`} style={{ marginLeft: 8 }}>Drop</span>}
            </h2>
            <span className={styles.footnote} aria-live="polite">{stage.inDrop ? 'Section: drop' : stage.section && `Section: ${stage.section === 'drop' && !stage.dropConfirmed ? 'drop (unsure)' : stage.section}`}</span>
          </div>
          <button
            className={`${styles.btnSmall} ${live.isCapturing ? styles.btnOn : styles.btnAccent}`}
            onClick={() => (live.isCapturing
              ? stopAudio({ userInitiated: true })
              : startAudio(audioDeviceId, { userInitiated: true }))}
          >
            {isStarting ? 'Starting…' : live.isCapturing ? '● Listening' : 'Start Listening'}
          </button>
        </div>
        <small>DJ link · {live.djStatus || 'not found'} · Tempo {overrides.manualBpm ? 'manual' : live.source || 'audio'}</small>

        {live.audioError && (
          <div className={styles.footnote} style={{ color: 'var(--red)', marginBottom: 8 }} role="alert">
            {/denied|not ?allowed/i.test(live.audioError)
              ? 'The microphone is not allowed yet. Allow GMA3 Disco Pilot in System Settings → Privacy & Security → Microphone, then press Start Listening.'
              : live.audioError}
          </div>
        )}

        {live.isCapturing && live.noSignal && (
          <div className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 8 }} role="status" aria-live="polite">
            No signal from {audioDeviceId
              ? (audioDevices.find((d) => d.deviceId === audioDeviceId)?.label || 'the chosen input')
              : 'the system default input'}. Pick the input that carries the music in the Audio input picker below.
            {fallbackInput && (
              <button
                className={styles.btnSmall} style={{ marginLeft: 8 }}
                onClick={async () => {
                  setAudioDeviceId(fallbackInput.deviceId) // remembered, like a pick in the picker
                  await stopAudio()
                  await startAudio(fallbackInput.deviceId, { userInitiated: true })
                }}
              >
                Use {fallbackInput.label || 'the built-in microphone'}
              </button>
            )}
          </div>
        )}

        <div className={styles.bpmRow}>
          {overrides.manualBpm ?? live.bpm
            ? <div data-testid="bpm" className={styles.bpmDisplay}>{overrides.manualBpm ?? live.bpm}</div>
            : <div className={`${styles.bpmDisplay} ${styles.bpmEmpty}`} role="img" aria-label="no tempo yet">No tempo yet</div>}
          {(overrides.manualBpm ?? live.bpm) ? <div className={styles.bpmLabel}>BPM{overrides.manualBpm ? ' · tapped' : ''}</div> : null}
        </div>

        {stage.performance.type === 'dj' && !overrides.manualBpm && live.source !== 'link' && live.bpm > 0 &&
          stage.bpmSent > 0 && Math.abs(stage.bpmSent - live.bpm) > 3 &&
          <div className={styles.footnote} style={{color:'var(--orange)'}}>
            Audio {Math.round(live.bpm)} · Lighting base {stage.bpmSent} BPM · Tap Tempo to override
          </div>}
        <div className={styles.meterLabel}><span>Input level</span></div>
        <div className={styles.meterTrack}>
          <div
            className={styles.meterFill}
            style={{
              width: `${Math.min((live.energy || 0) / 0.2 * 100, 100)}%`,
              background: dropFlash ? 'var(--orange)' : live.energy > 0.15 ? 'var(--green)' : 'var(--accent)',
            }}
          />
        </div>

        <div style={{ marginTop: 'auto' }}>
          <div className={styles.meterLabel}>
            <span>Input gain</span>
            <span className={styles.num}>{inputGain.toFixed(2)}×</span>
          </div>
          <div className={styles.gainControls}>
            <input
              className={styles.gainSlider}
              type="range"
              aria-label="Input gain"
              min={MIN_INPUT_GAIN}
              max={MAX_INPUT_GAIN}
              step={0.05}
              value={inputGain}
              onChange={(e) => setGain(Number(e.target.value), { immediate: true, trackAsAutoTarget: true })}
            />
            <label className={styles.inlineCheck} title="Check the input level every minute and trim the gain">
              <input
                type="checkbox"
                checked={autoInputGain}
                onChange={() => {
                  if (!autoInputGain) autoGainTargetRef.current = inputGain
                  setAutoInputGain(!autoInputGain)
                }}
              />
              Auto
            </label>
          </div>
          {autoGainStatus && <div className={styles.footnote}>{autoGainStatus}</div>}

          <select
            className={styles.select}
            aria-label="Audio input"
            value={audioDeviceId || ''}
            onChange={async (e) => {
              const id = e.target.value || null
              setAudioDeviceId(id)
              await stopAudio()
              await startAudio(id, { userInitiated: true })
            }}
          >
            <option value="">Input: system default</option>
            {audioDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.slice(0, 8)}`}</option>
            ))}
          </select>
        </div>
      </section>

      {/* On stage */}
      <section className={`${styles.panel} ${styles.profilePanel}`}>
        <h2 className={styles.panelTitle}>{listening ? 'Return preview' : armed ? 'Requested look · check desk' : 'On Stage'}</h2>
        {!armed && <small>{listening ? 'Proposed look · check actual levels at the desk' : rehearsal ? 'Simulation' : 'Output held'}</small>}
        {!hasShow && (
          <div className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 12 }}>
            Open <strong>Setup</strong> to add your lights and build the recipe show.
          </div>
        )}
        <div className={styles.stageLook} style={{ color: stage.blackout ? 'var(--red)' : (genreColors[stage.genre] || 'var(--label-2)') }}>
          {stage.blackout ? (listening ? 'Preview blackout' : 'Blackout')
            : stage.identity ? `${stageProfile.label} · ${poolLabel(COLOUR_POOL, stage.layers?.colour ?? stage.identity.colour)} · ${stage.active.movement && stage.layers?.movement ? poolLabel(MOVEMENT_POOL, stage.layers.movement.form) : 'Stationary'}`
              : stage.genre ? stageProfile.label : '—'}
        </div>
        {listening && <small>{stage.section} · {stage.layers
          ? 'Movement '+(stage.active.movement ? stage.layers.movement?.size ?? 0 : 0)+'% · Dimmer depth '+(stage.active.dimmer ? stage.layers.dimmer?.intensity ?? 0 : 0)+'%'
          : 'Waiting for recipe playback'}{stage.hold ? ' · Hold' : ''}</small>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 16px' }}>
          {[{ key: 'base', label: 'Base' }, ...EFFECTS.filter((e) => plan.sequences[e.key] != null), { key: 'hit', label: 'Flash' }].map((item) => (
            <span key={item.key} className={`${styles.pill} ${stage.active[item.key] && (armed || rehearsal) ? styles.pillOn : ''}`}>
              {item.label}
            </span>
          ))}
        </div>
        <div className={styles.meterLabel}><span>{rehearsal || example ? 'Simulated commands' : 'Last commands'}</span></div>
        <div className={styles.commandLog}>
          {recentCommands.length === 0 && <div style={{ color: 'var(--label-2)' }}>{!example && consoleStatus.sentCount ? `${consoleStatus.sentCount} sent: console status only so far.` : 'Nothing sent yet.'}</div>}
          {recentCommands.map((entry, i) => (
            <div
              key={`${entry.ts}-${i}`}
              style={{ color: entry.ok ? 'var(--label-2)' : 'var(--red)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
              title={entry.error || entry.command}
            >
              {entry.ok ? '' : '✗ '}{entry.command}
            </div>
          ))}
        </div>
      </section>

      {/* Live controls */}
      <section className={`${styles.panel} ${styles.controlsPanel}`}>
        <h2 className={styles.panelTitle}>Perform · Live Controls <span className={styles.scrollHint}>Scroll for more ↓</span></h2>
        <div className={styles.footnote} style={{ marginBottom: 10 }} role="status">
          {example ? 'Temporary example. Exit to configure your groups and verify the console.' : <>
            {listening ? 'Manual control · Use the desk for blackout. Other looks may remain active.' : rehearsal ? 'Rehearsal · No console output.' : armed ? 'Armed · Automatic recipe playback. Disarm releases flash and strobe. Other looks stay.' : 'Disarmed · Verify, then ARM to send the current look.'}
            {' '}{osc.host}:{osc.port} · {oscClient.cmdAddress(osc.prefix)} {outputState.verified && outputState.show}
            {!armed && !listening && <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <button className={styles.btnSmall} disabled={Boolean(control.blocked) || busy || held} onClick={() => control.verify()}>
                {busy ? 'Reading console…' : 'Verify Console'}
              </button>
              {!rehearsal && <button className={styles.btnSmall} disabled={busy || held} onClick={control.rehearse}>Rehearsal</button>}
            </div>}
            {control.blocked && <div role="alert">{control.blocked}</div>}
            {(outputState.problem) && <div style={{ color: 'var(--orange)' }}>{outputState.problem}</div>}
          </>}
        </div>
        <div className={styles.overrideGrid}>
          <button className={`${styles.overrideBtn} ${overrides.manualBpm ? styles.active : ''}`} onClick={tap}>
            <span>{overrides.manualBpm ? `Tapped ${overrides.manualBpm} BPM` : 'Tap Tempo'}</span><kbd>Space</kbd>
          </button>
          <button className={styles.overrideBtn} onClick={clearManualBpm} disabled={!overrides.manualBpm}>
            <span>{overrides.manualBpm ? 'Back to Auto Tempo' : 'Tempo is automatic'}</span>
          </button>
          <button className={styles.overrideBtn} onClick={() => engine.nextLook()}>
            <span>Next Look</span><kbd>N</kbd>
          </button>
          <button className={styles.overrideBtn} disabled={!armed && !rehearsal} onClick={() => engine.triggerDrop()}>
            <span>Drop</span><kbd>D</kbd>
          </button>
          <button className={styles.overrideBtn} disabled={!armed && !rehearsal} onClick={() => engine.resync()}>
            <span>{rehearsal ? 'Replay Preview' : 'Resend to Console'}</span><kbd>R</kbd>
          </button>
        </div>

        <div className={styles.overrideGrid}>
          <button className={styles.overrideBtn} aria-pressed={stage.hold} onClick={() => {
            engine.setHold(!stage.hold)
            forceRender(n => n+1)
          }}>{stage.hold ? 'Release Hold' : 'Hold'}</button>
          <button className={styles.overrideBtn} disabled={!armed && !rehearsal} onClick={() => engine.triggerAccent()}>Accent</button>
          <button className={styles.overrideBtn} onClick={() => {
            engine.setPerformance({trims:{energy:75}, energy:'balanced'})
            forceRender(n => n+1)
          }}>Lift</button>
          <button className={styles.overrideBtn} onClick={() => {
            const saved = mergePerformance(DEFAULT_PERFORMANCE, session.performance)
            engine.setPerformance({energy:saved.energy, trims:saved.trims, direction:saved.direction})
            forceRender(n => n+1)
          }}>Reset trims</button>
        </div>
        {!example && <Director enabled={armed || rehearsal} mode={outputState.mode}/>}
        <label>Night phase <select value={stage.phase ?? ''} onChange={e => {
          engine.setPhase(e.target.value === '' ? null : Number(e.target.value))
          forceRender(n => n+1)
        }}><option value="">Off</option>{stage.performance.night.map((p,i) => <option key={p.name} value={i}>{p.name}</option>)}</select></label>
        <button disabled={showLocked} className={styles.disclosure} aria-expanded={showContextEditor} onClick={() => setShowContextEditor((v) => !v)}>
          {showContextEditor ? '▾' : '▸'} Tonight's genres
        </button>
        {showContextEditor && !showLocked && (
          <div className={styles.genreChips}>
            {TONIGHT_CONTEXTS.map((ctx) => {
              const active = (session.tonightContexts || []).includes(ctx.id)
              return (
                <button
                  key={ctx.id}
                  aria-pressed={active}
                  className={`${styles.genreChip} ${active ? styles.current : ''}`}
                  disabled={armed || busy || held}
                  onClick={() => toggleContext(ctx.id)}
                >
                  {ctx.label}
                </button>
              )
            })}
          </div>
        )}

        <button className={styles.disclosure} aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
          {showHistory ? '▾' : '▸'} History ({history.length})
        </button>
        {showHistory && (
          <div style={{ overflowY: 'auto', minHeight: 0 }}>
            {[...history].reverse().slice(0, 30).map((h, i) => (
              <div key={i} className={styles.historyRow}>
                <span className={styles.num}>
                  {new Date(h.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
                <span style={{ color: genreColors[h.genre] || 'var(--label-2)' }}>{getProfile(h.genre).label}</span>
                <span className={styles.num}>{h.bpm} BPM</span>
              </div>
            ))}
            {history.length > 0 && (
              <button className={styles.btnSmall} style={{ marginTop: 6 }} onClick={saveHistory}>Export CSV…</button>
            )}
          </div>
        )}
      </section>

      {/* Genre override + panic */}
      <section className={`${styles.panel} ${styles.genreSelectorPanel}`}>
        <h2 className={styles.panelTitle}>Choose Genre</h2>
        <div className={styles.genreChips}>
          <button
            className={`${styles.genreChip} ${!overrides.lockedGenre ? styles.current : ''}`}
            aria-pressed={!overrides.lockedGenre}
            onClick={clearLockedGenre}
          >
            <kbd>0</kbd>Automatic
          </button>
          {TONIGHT_CONTEXTS.map((ctx, index) => (
            <button
              key={ctx.id}
              aria-pressed={overrides.lockedGenre === ctx.id}
              className={`${styles.genreChip} ${overrides.lockedGenre === ctx.id ? styles.locked : ''}`}
              onClick={() => lockGenre(ctx.id)}
            >
              <kbd>{index + 1}</kbd>{ctx.label}
            </button>
          ))}
        </div>

        <div className={styles.panicRow}>
          <button
            className={`${styles.panicBtn} ${whiteOn ? styles.panicWhiteOn : ''}`}
            disabled={overrides.blackout || (!armed && !rehearsal)} aria-pressed={whiteOn}
            onClick={toggleWhite}
          >
            {whiteOn ? 'White Is On' : 'All White'}
          </button>
          <button
            className={`${styles.panicBtn} ${styles.panicBlackout} ${overrides.blackout ? styles.panicActive : ''}`}
            aria-pressed={overrides.blackout}
            onClick={() => setBlackout(!overrides.blackout)}
          >
            {overrides.blackout ? (listening ? 'End preview blackout' : 'End Blackout') : listening ? 'Preview blackout' : 'Blackout'}<kbd>B</kbd>
          </button>
          <button
            className={`${styles.panicBtn} ${overrides.holdFreeze ? styles.panicActive : ''}`}
            aria-pressed={overrides.holdFreeze}
            onClick={() => setHoldFreeze(!overrides.holdFreeze)}
          >
            {overrides.holdFreeze ? 'Unfreeze' : 'Freeze'}<kbd>F</kbd>
          </button>
        </div>
      </section>

      {/* Effects */}
      <section className={`${styles.panel} ${styles.phasersPanel}`}>
        <h2 className={styles.panelTitle}>{listening ? 'Return preview settings' : 'Effects'}</h2>
        {EFFECTS.filter((effect) => plan.sequences[effect.key] != null).map((effect) => {
          const disabled = Boolean(overrides.disabledPhasers[effect.key])
          return (
            <div key={effect.key} className={styles.phaserRow}>
              <span>
                {effect.label}
                {stage.active[effect.key] && (armed || rehearsal) && <span style={{ marginLeft: 8, color: 'var(--green)', fontSize: 11 }}>● on</span>}
              </span>
              <label className={styles.toggleSwitch}>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={effect.label}
                  checked={!disabled}
                  onChange={() => togglePhaser(effect.key)}
                />
                <span className={styles.toggleSlider} />
              </label>
            </div>
          )
        })}
        <div className={styles.phaserRow}>
          <span>Respond to drops</span>
          <label className={styles.toggleSwitch}>
            <input
              type="checkbox"
              role="switch"
              aria-label="Automatic drops"
              checked={dropDetection}
              onChange={() => setDropDetection((v) => !v)}
            />
            <span className={styles.toggleSlider} />
          </label>
        </div>
        <p className={styles.footnote} style={{ marginTop: 12 }}>
          {!listening && <strong>Auto flash {automatic.flash ? 'allowed' : 'off'} · Auto strobe {automatic.strobe ? 'allowed' : 'off'}</strong>}
          <span style={{ display:'block' }}>{listening ? 'These settings apply when you resume preview. The desk controls effects.' :
            example ? 'Manual effects preview only.' :
            rehearsal ? 'Manual effects preview only. Set automatic limits in Tools.' :
            !armed ? 'Effects disarmed. Verify and arm before playback.' :
            overrides.blackout ? 'Blackout active. Drop and All White are blocked.' :
            'Manual Drop and All White can still fire.'}</span>
        </p>
      </section>

      {!example && showConsole && <ConsolePanel control={control} locked={armed || busy || held} rehearsal={rehearsal} plan={plan} onClose={() => setShowConsole(false)} />}
    </div>
  )
}
