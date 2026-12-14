/**
 * Live operator dashboard.
 *
 *   row 1: detected genre · audio/BPM · what is on stage
 *   row 2: controls · force genre + panic · effects
 *
 * Keyboard: 1–8 lock genre · 0 auto · Space tap · N next look · D drop ·
 *           B blackout · F freeze · R resync
 */

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import useStore from '../store/appState.js'
import { setContextWeights } from '../audio/genreDetector.js'
import { silentDefaultAlternative } from '../audio/capture.js'
import { getProfile, TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
import { buildShowPlan } from '../ma3/showPlan.js'
import { COLOUR_POOL, MOVEMENT_POOL } from '../engine/looks.js'
import { currentGate, engine, onShowEvent, setGateTargets } from '../engine/show.js'
import { consoleHeader, consoleKey, recentLines, gateStatus, onTrustChange, ownProblems, planTargets, recordVerified, setSendAnyway } from '../ma3/sendGate.js'
import * as oscClient from '../osc/client.js'
import useAudioPipeline, { MIN_INPUT_GAIN, MAX_INPUT_GAIN } from './useAudioPipeline.js'
import ConsolePanel from './ConsolePanel.jsx'
import useLiveLayout from './useLiveLayout.js'
import { importShow, pingConsole } from '../ma3/importShow.js'
import { createConsoleWatch, PING_TIMEOUT_MS } from '../osc/heartbeat.js'
import styles from './Dashboard.module.css'

// Layered and 24-cue layouts have different effect sequences; only the plan's own are shown.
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
  return useSyncExternalStore(
    (notify) => oscClient.subscribe(() => { version.current += 1; notify() }),
    () => version.current,
  )
}

const poolLabel = (pool, id) => pool.find((e) => e.id === id)?.label ?? id

export default function Dashboard() {
  const {
    live, osc, updateOsc,
    overrides, setLockedGenre, clearLockedGenre,
    setManualBpm, clearManualBpm, togglePhaser, setBlackout, setHoldFreeze,
    setScreen, session, updateSession,
    setAudioDeviceId, inputGain, autoInputGain, setAutoInputGain,
    appendHistory, history,
  } = useStore()

  const {
    isStarting, audioDevices, autoGainStatus, startAudio, stopAudio, setGain, autoGainTargetRef, audioDeviceId,
  } = useAudioPipeline()
  // A silent system default (often a virtual device): offer a real input, never over a chosen one.
  const fallbackInput = silentDefaultAlternative(audioDevices, audioDeviceId)

  useConsoleLog()
  const [tapTimes, setTapTimes] = useState([])
  const [dropFlash, setDropFlash] = useState(false)
  const [genreFlash, setGenreFlash] = useState(false)
  const [showConsole, setShowConsole] = useState(false)
  const [showContextEditor, setShowContextEditor] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [whiteOn, setWhiteOn] = useState(false)
  const [dropDetection, setDropDetection] = useState(true)
  const [, forceRender] = useState(0)

  // The library size the show was built with, so the engine never picks a cue that was not stored.
  const plan = useMemo(() => buildShowPlan(session.builtLibrary ? { ...session, show: { ...session.show, library: session.builtLibrary } } : session), [session])

  // ── Engine lifecycle ──────────────────────────────────────────────────────

  useEffect(() => {
    setGateTargets(planTargets(plan))
    engine.configure({
      plan,
      actions: session.actions || {},
      fallbackGenre: (session.tonightContexts || [])[0] || 'edm',
    })
  }, [plan, session.actions, session.tonightContexts])

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      if (!oscClient.isReady() && osc.host) {
        const result = await oscClient.connect({ host: osc.host, port: osc.port, prefix: osc.prefix })
        const ping = result?.success ? await pingConsole() : null
        if (cancelled) return
        updateOsc({
          ready: Boolean(result?.success),
          reachable: ping ? ping.success : null,
          lastError: result?.success ? (ping.success ? null : /reply port/i.test(ping.error || '') ? ping.error : 'grandMA3 did not answer') : (result?.error || 'Not connected'),
        })
      }
      if (!cancelled) engine.start()
      // Build may have run in an earlier session: a read of the app's own labels opens the gate.
      if (!cancelled) autoVerify.current?.()
    }
    boot()
    // Keep asking the console to answer; when it comes back, put the show back on it.
    const watch = createConsoleWatch({
      ping: async () => {
        const { osc: link } = useStore.getState()
        if (!link.host) return false
        if (!oscClient.isReady()) {
          const result = await oscClient.connect({ host: link.host, port: link.port, prefix: link.prefix })
          if (!result?.success) return false
        }
        return (await pingConsole({ timeoutMs: PING_TIMEOUT_MS, action: 'ping' })).success
      },
      onLost: () => updateOsc({ reachable: false, lastError: 'Console lost: grandMA3 stopped answering' }),
      onFound: () => {
        updateOsc({ ready: true, reachable: true, lastError: null })
        engine.resync()
        autoVerify.current?.()
      },
    })
    watch.start()
    return () => {
      cancelled = true
      watch.stop()
      engine.stop()
    }
    // Boot once per dashboard visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => onShowEvent((event) => {
    if (event.type === 'drop') {
      setDropFlash(true)
      window.setTimeout(() => setDropFlash(false), 1500)
    }
    if (event.type === 'genre') {
      const liveState = useStore.getState().live
      appendHistory({ ts: Date.now(), genre: event.genre, bpm: liveState.bpm, confidence: liveState.genreConfidence || 0 })
      setGenreFlash(true)
      window.setTimeout(() => setGenreFlash(false), 600)
    }
    forceRender((n) => n + 1)
  }), [appendHistory])

  // ── Overrides → engine ────────────────────────────────────────────────────

  useEffect(() => {
    if (overrides.lockedGenre) engine.lockGenre(overrides.lockedGenre)
    else engine.unlockGenre()
  }, [overrides.lockedGenre])

  useEffect(() => { engine.setManualBpm(overrides.manualBpm) }, [overrides.manualBpm])
  useEffect(() => { engine.setBlackout(overrides.blackout) }, [overrides.blackout])
  useEffect(() => { engine.setFrozen(overrides.holdFreeze) }, [overrides.holdFreeze])
  useEffect(() => { engine.setDropDetection(dropDetection) }, [dropDetection])
  useEffect(() => {
    for (const effect of EFFECTS) engine.setDisabled(effect.key, Boolean(overrides.disabledPhasers[effect.key]))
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

  const toggleWhite = () => {
    const next = !whiteOn
    setWhiteOn(next)
    engine.setHit(next)
  }

  // The console layout shows the same state and presses the same buttons.
  useLiveLayout({
    enabled: Boolean(session.show?.liveLayout),
    white: whiteOn,
    layered: plan.mode === 'layers',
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

  const keyHandlerRef = useRef(null)
  keyHandlerRef.current = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    const key = event.key.toLowerCase()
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

  // ── Send gate: the app's sequences and speed masters only after a check ──

  const [, setTrustVersion] = useState(0)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState('')
  useEffect(() => onTrustChange(() => setTrustVersion((v) => v + 1)), [])
  const gate = gateStatus(currentGate())
  const gateWasOk = useRef(gate.ok)
  useEffect(() => {
    // Commands held back while the gate was shut: put the whole show on the console now.
    if (gate.ok && !gateWasOk.current) engine.resync()
    gateWasOk.current = gate.ok
  }, [gate.ok])

  const verifyConsole = async () => {
    setVerifying(true)
    setVerifyError('')
    const targets = planTargets(plan)
    const numbers = targets.sequences.map((t) => t.no)
    const result = await importShow(numbers.length ? { seqFrom: Math.min(...numbers), seqTo: Math.max(...numbers) } : {})
    setVerifying(false)
    if (!result.success) { setVerifyError(result.error || 'The console could not be read.'); return }
    const problems = ownProblems(result.dump, targets)
    if (problems.length) {
      const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''
      setVerifyError(`Disco Pilot's show is not on this console: ${problems[0].replace(/\.$/, '')}${more}. Build the show in Setup first.`)
      return
    }
    recordVerified(consoleKey(oscClient.getStatus()), targets)
  }
  // The boot and the console watch run once per visit: they reach the latest verify through this.
  const autoVerify = useRef(null)
  autoVerify.current = () => { if (!gateStatus(currentGate()).ok && oscClient.isReady()) void verifyConsole() }

  const toggleSendAnyway = (on) => {
    setSendAnyway(on)
    oscClient.note(on ? 'Send anyway switched on by the operator: no console check' : 'Send anyway switched off')
  }

  // ── Derived ───────────────────────────────────────────────────────────────

  const stage = engine.getState()
  const displayGenre = overrides.lockedGenre ?? live.genre ?? 'unknown'
  const profile = getProfile(displayGenre)
  const stageProfile = getProfile(stage.genre || 'unknown')
  const consoleStatus = oscClient.getStatus()
  const recentCommands = recentLines(oscClient.getLog())
  const hasShow = plan.groups.length > 0 || Object.keys(session.actions || {}).length > 0
  const header = consoleHeader({ ...consoleStatus, reachable: osc.reachable, lastError: consoleStatus.lastError || osc.lastError, gateOk: gate.ok, host: osc.host, port: osc.port })

  return (
    <div className={styles.dashboard}>
      <header className={styles.topBar}>
        <span className={styles.appTitle}>{session.name || 'Disco Pilot'}</span>

        <button className={styles.oscStatus} onClick={() => setShowConsole(true)} title="Open console connection">
          <span className={`${styles.oscDot} ${styles[header.dot]}`} />
          {header.text}
          {consoleStatus.ready && (osc.reachable === false || /reply port/i.test(osc.lastError || '')) && (
            <span style={{ color: 'var(--orange)', marginLeft: 6 }} role="status">
              {/reply port/i.test(osc.lastError || '') ? 'Reply port in use' : /lost/i.test(osc.lastError || '') ? 'Console lost, reconnecting…' : 'grandMA3 not answering'}
            </span>
          )}
        </button>

        <div style={{ flex: 1 }} />

        <div className={styles.topBarRight}>
          {overrides.blackout && <span className={`${styles.badge} ${styles.badgeRed}`}>Blackout</span>}
          {overrides.holdFreeze && <span className={`${styles.badge} ${styles.badgeRed}`}>Frozen</span>}
          {overrides.lockedGenre && !overrides.holdFreeze && (
            <span className={`${styles.badge} ${styles.badgeOrange}`}>Locked: {getProfile(overrides.lockedGenre).label}</span>
          )}
          <button className={styles.btnSmall} onClick={() => setShowConsole(true)}>Console</button>
          <button className={styles.btnSmall} onClick={() => setScreen('wizard')}>Setup</button>
        </div>
      </header>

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
            : live.genreConfidence > 0
              ? `${Math.round(live.genreConfidence * 100)}% confidence`
              : (live.isCapturing ? 'Listening…' : 'Not listening')}
          {live.isSilent && live.isCapturing && ' · Silence, holding the current look'}
        </div>

        {(live.topGenres || []).slice(0, 3).map(({ genre, raw }) => (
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
            Genre model not installed. Genre follows tempo only; use keys 1–8 to choose.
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
            ? <div className={styles.bpmDisplay}>{overrides.manualBpm ?? live.bpm}</div>
            : <div className={`${styles.bpmDisplay} ${styles.bpmEmpty}`} role="img" aria-label="no tempo yet">No tempo yet</div>}
          {(overrides.manualBpm ?? live.bpm) ? <div className={styles.bpmLabel}>BPM{overrides.manualBpm ? ' · tapped' : ''}</div> : null}
        </div>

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
        <h2 className={styles.panelTitle}>On Stage</h2>
        {!hasShow && (
          <div className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 12 }}>
            No show set up yet. Open <strong>Setup</strong> to add your lights and build the looks,
            or map your own sequences in <strong>Console</strong>.
          </div>
        )}
        <div className={styles.stageLook} style={{ color: stage.blackout ? 'var(--red)' : (genreColors[stage.genre] || 'var(--label-2)') }}>
          {stage.blackout ? 'Blackout'
            : stage.identity ? `${stageProfile.label} · ${poolLabel(COLOUR_POOL, stage.identity.colour)} · ${poolLabel(MOVEMENT_POOL, stage.identity.movement)}`
              : stage.genre ? `${stageProfile.label} · look ${stage.variant + 1}` : '—'}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 16px' }}>
          {[{ key: 'base', label: 'Base' }, ...EFFECTS.filter((e) => plan.sequences[e.key] != null), { key: 'hit', label: 'Flash' }].map((item) => (
            <span key={item.key} className={`${styles.pill} ${stage.active[item.key] && gate.ok ? styles.pillOn : ''}`}>
              {item.label}
            </span>
          ))}
        </div>
        <div className={styles.meterLabel}><span>Last commands</span></div>
        <div className={styles.commandLog}>
          {recentCommands.length === 0 && <div style={{ color: 'var(--label-2)' }}>{consoleStatus.sentCount ? `${consoleStatus.sentCount} sent: console status only so far.` : 'Nothing sent yet.'}</div>}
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
        <h2 className={styles.panelTitle}>Live Controls</h2>
        {(!gate.ok || gate.via === 'override') && (
          <div className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 10 }} role="alert">
            {gate.ok ? 'Sending anyway: the console was not checked for these numbers.' : gate.reason}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
              <button className={styles.btnSmall} disabled={verifying || !consoleStatus.ready} onClick={verifyConsole}>
                {verifying ? 'Reading console…' : 'Verify Console'}
              </button>
              <label>
                <input type="checkbox" checked={gate.via === 'override'} onChange={(e) => toggleSendAnyway(e.target.checked)} />
                {' '}Send anyway
              </label>
            </div>
            {verifyError && <div style={{ color: 'var(--red)', marginTop: 6 }}>{verifyError}</div>}
          </div>
        )}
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
          <button className={styles.overrideBtn} onClick={() => engine.triggerDrop()}>
            <span>Drop</span><kbd>D</kbd>
          </button>
          <button className={styles.overrideBtn} onClick={() => engine.resync()} title="Send the current look and tempo to the console again">
            <span>Resend to Console</span><kbd>R</kbd>
          </button>
        </div>

        <button className={styles.disclosure} aria-expanded={showContextEditor} onClick={() => setShowContextEditor((v) => !v)}>
          {showContextEditor ? '▾' : '▸'} Tonight's genres
        </button>
        {showContextEditor && (
          <div className={styles.genreChips}>
            {TONIGHT_CONTEXTS.map((ctx) => {
              const active = (session.tonightContexts || []).includes(ctx.id)
              return (
                <button
                  key={ctx.id}
                  aria-pressed={active}
                  className={`${styles.genreChip} ${active ? styles.current : ''}`}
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
            aria-pressed={whiteOn}
            onClick={toggleWhite}
          >
            {whiteOn ? 'White Is On' : 'All White'}
          </button>
          <button
            className={`${styles.panicBtn} ${styles.panicBlackout} ${overrides.blackout ? styles.panicActive : ''}`}
            aria-pressed={overrides.blackout}
            onClick={() => setBlackout(!overrides.blackout)}
          >
            {overrides.blackout ? 'End Blackout' : 'Blackout'}<kbd>B</kbd>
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
        <h2 className={styles.panelTitle}>Effects</h2>
        {EFFECTS.filter((effect) => plan.sequences[effect.key] != null || session.actions?.[`on:${effect.key}`]).map((effect) => {
          const disabled = Boolean(overrides.disabledPhasers[effect.key])
          return (
            <div key={effect.key} className={styles.phaserRow}>
              <span>
                {effect.label}
                {stage.active[effect.key] && gate.ok && <span style={{ marginLeft: 8, color: 'var(--green)', fontSize: 11 }}>● on</span>}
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
          <span>Flash on drops automatically</span>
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
          An effect you switch off stays off whatever the genre.
          Movers change pattern every 3 minutes and on each drop.
        </p>
      </section>

      {showConsole && <ConsolePanel plan={plan} onClose={() => setShowConsole(false)} />}
    </div>
  )
}
