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
import { getProfile, TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
import { buildShowPlan } from '../ma3/showPlan.js'
import { engine, onShowEvent } from '../engine/show.js'
import * as oscClient from '../osc/client.js'
import useAudioPipeline, { MIN_INPUT_GAIN, MAX_INPUT_GAIN } from './useAudioPipeline.js'
import ConsolePanel from './ConsolePanel.jsx'
import styles from './Dashboard.module.css'

const EFFECTS = [
  { key: 'pulse', label: 'Dimmer pulse' },
  { key: 'circle', label: 'Movers: circle' },
  { key: 'pan', label: 'Movers: pan' },
  { key: 'tilt', label: 'Movers: tilt' },
]

const genreColors = {
  techno: '#60a5fa', edm: '#a78bfa', hiphop: '#f59e0b',
  pop: '#f472b6', eighties: '#fb923c', latin: '#4ade80',
  rock: '#ef4444', corporate: '#94a3b8', unknown: '#555',
}

function useConsoleLog() {
  const version = useRef(0)
  return useSyncExternalStore(
    (notify) => oscClient.subscribe(() => { version.current += 1; notify() }),
    () => version.current,
  )
}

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

  const plan = useMemo(() => buildShowPlan(session), [session])

  // ── Engine lifecycle ──────────────────────────────────────────────────────

  useEffect(() => {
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
        if (cancelled) return
        updateOsc({
          ready: Boolean(result?.success),
          reachable: result?.reachable ?? null,
          lastError: result?.success ? (result.warning || null) : (result?.error || 'Not connected'),
        })
      }
      if (!cancelled) engine.start()
    }
    boot()
    return () => {
      cancelled = true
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

  // ── Derived ───────────────────────────────────────────────────────────────

  const stage = engine.getState()
  const displayGenre = overrides.lockedGenre ?? live.genre ?? 'unknown'
  const profile = getProfile(displayGenre)
  const stageProfile = getProfile(stage.genre || 'unknown')
  const consoleStatus = oscClient.getStatus()
  const recentCommands = oscClient.getLog().slice(-7).reverse()
  const hasShow = plan.groups.length > 0 || Object.keys(session.actions || {}).length > 0
  const dotClass = !consoleStatus.ready
    ? styles.error
    : (consoleStatus.lastError || osc.reachable === false ? styles.ready : styles.connected)

  return (
    <div className={styles.dashboard}>
      {/* Top bar */}
      <div className={styles.topBar}>
        <span className={styles.appTitle}>GMA3 Disco Pilot</span>
        {session.name && <span style={{ fontSize: 11, color: '#666' }}>{session.name}</span>}
        <div style={{ flex: 1 }} />

        <button
          className={styles.oscStatus}
          style={{ background: 'none', border: 'none', cursor: 'pointer', WebkitAppRegion: 'no-drag' }}
          onClick={() => setShowConsole(true)}
          title="Open console link"
        >
          <div className={`${styles.oscDot} ${dotClass}`} />
          {consoleStatus.ready
            ? `Sending to ${osc.host}:${osc.port} · ${consoleStatus.sentCount} sent`
            : 'Console not connected'}
          {consoleStatus.ready && osc.reachable === false && (
            <span style={{ color: '#f59e0b', marginLeft: 6 }}>no ping reply</span>
          )}
        </button>

        <div className={styles.topBarRight}>
          {overrides.holdFreeze && <span style={{ fontSize: 12, color: '#ef4444', fontWeight: 700 }}>FROZEN</span>}
          {overrides.lockedGenre && !overrides.holdFreeze && (
            <span style={{ fontSize: 12, color: '#d4a82b' }}>Locked: {getProfile(overrides.lockedGenre).label}</span>
          )}
          <button className={styles.btnSmall} onClick={() => setShowConsole(true)}>Console</button>
          <button
            className={`${styles.btnSmall} ${styles.btnDanger}`}
            style={overrides.blackout ? { background: '#000', borderColor: '#ef4444', color: '#ef4444' } : {}}
            onClick={() => setBlackout(!overrides.blackout)}
          >
            {overrides.blackout ? 'UN-BLACKOUT' : 'BLACKOUT'}
          </button>
          <button className={styles.btnSmall} onClick={() => setScreen('wizard')}>Setup</button>
        </div>
      </div>

      {/* Panel 1: Genre */}
      <div
        className={`${styles.panel} ${styles.genrePanel}`}
        style={genreFlash ? { background: `${genreColors[displayGenre] || '#6366f1'}18` } : {}}
      >
        <div className={styles.panelTitle}>Detected Genre</div>
        {live.isSilent && live.isCapturing && (
          <div className={styles.silentBadge}>Silence — holding current look</div>
        )}
        <div className={styles.genreName} style={{ color: genreColors[displayGenre] || '#fff' }}>
          {profile.label}
          {overrides.lockedGenre && <span className={styles.lockedBadge}>locked</span>}
        </div>
        <div className={styles.genreConfidence}>
          {overrides.lockedGenre
            ? 'Manual'
            : live.genreConfidence > 0
              ? `${Math.round(live.genreConfidence * 100)}% confidence`
              : (live.isCapturing ? 'Listening…' : 'Audio off')}
        </div>

        {(live.topGenres || []).slice(0, 3).map(({ genre, raw }) => (
          <div key={genre} className={styles.genreCandidateRow}>
            <span>{getProfile(genre).label}</span>
            <div style={{ flex: 1, margin: '0 12px' }}>
              <div className={styles.genreBar}>
                <div
                  className={styles.genreBarFill}
                  style={{ width: `${(raw || 0) * 100}%`, background: genre === displayGenre ? genreColors[genre] : '#333' }}
                />
              </div>
            </div>
            <span style={{ fontSize: 11, color: '#777', minWidth: 32, textAlign: 'right' }}>
              {Math.round((raw || 0) * 100)}%
            </span>
          </div>
        ))}

        {live.genreDetectorStatus && live.genreDetectorStatus.mode !== 'maest' && (
          <div style={{ marginTop: 'auto', color: '#fbbf24', fontSize: 11, lineHeight: 1.45 }}>
            Genre model not loaded — genre follows tempo only (or your number keys).
            <span style={{ color: '#777' }}> {live.genreDetectorStatus.detail}</span>
          </div>
        )}
      </div>

      {/* Panel 2: Audio */}
      <div
        className={`${styles.panel} ${styles.audioPanel}`}
        style={dropFlash ? { boxShadow: 'inset 0 0 0 2px #f59e0b' } : {}}
      >
        <div className={styles.panelTitle}>
          Audio
          {dropFlash && <span style={{ marginLeft: 10, color: '#f59e0b', fontWeight: 700 }}>DROP</span>}
        </div>

        {live.audioError && (
          <div style={{ marginBottom: 12, color: '#fca5a5', fontSize: 11, lineHeight: 1.4 }}>{live.audioError}</div>
        )}

        <div className={styles.bpmDisplay}>{overrides.manualBpm ?? (live.bpm || '--')}</div>
        <div className={styles.bpmLabel}>BPM{overrides.manualBpm ? ' (manual)' : ''}</div>

        <div className={styles.meter}>
          <div className={styles.meterLabel}>
            <span>Level</span>
            <span>{Math.round((live.energy || 0) * 1000) / 10}</span>
          </div>
          <div className={styles.meterTrack}>
            <div
              className={styles.meterFill}
              style={{
                width: `${Math.min((live.energy || 0) / 0.2 * 100, 100)}%`,
                background: dropFlash ? '#f59e0b' : live.energy > 0.15 ? '#22c55e' : '#6366f1',
              }}
            />
          </div>
        </div>

        <div className={styles.gainSection}>
          <div className={styles.gainHeader}>
            <span>Input Gain</span>
            <span>{inputGain.toFixed(2)}×</span>
          </div>
          <div className={styles.gainControls}>
            <input
              className={styles.gainSlider}
              type="range"
              min={MIN_INPUT_GAIN}
              max={MAX_INPUT_GAIN}
              step={0.05}
              value={inputGain}
              onChange={(e) => setGain(Number(e.target.value), { immediate: true, trackAsAutoTarget: true })}
            />
            <button
              className={`${styles.autoGainBtn} ${autoInputGain ? styles.autoGainBtnActive : ''}`}
              onClick={() => {
                if (!autoInputGain) autoGainTargetRef.current = inputGain
                setAutoInputGain(!autoInputGain)
              }}
              title="Check the input level every minute and trim the gain"
            >
              {autoInputGain ? 'Auto On' : 'Auto Off'}
            </button>
          </div>
          {autoGainStatus && (
            <div style={{ marginTop: 6, color: '#667', fontSize: 10, lineHeight: 1.35 }}>{autoGainStatus}</div>
          )}
        </div>

        <div style={{ marginTop: 'auto' }}>
          <div style={{ fontSize: 10, color: '#666', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Input Device
          </div>
          <select
            style={{
              width: '100%', background: '#12121a', color: '#aaa', border: '1px solid #1e1e2e',
              borderRadius: 6, padding: '5px 8px', fontSize: 11, cursor: 'pointer',
            }}
            value={audioDeviceId || ''}
            onChange={async (e) => {
              const id = e.target.value || null
              setAudioDeviceId(id)
              await stopAudio()
              await startAudio(id, { userInitiated: true })
            }}
          >
            <option value="">System default</option>
            {audioDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.slice(0, 8)}`}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Panel 3: On stage */}
      <div className={`${styles.panel} ${styles.profilePanel}`}>
        <div className={styles.panelTitle}>On Stage</div>
        {!hasShow && (
          <div style={{ color: '#fbbf24', fontSize: 12, lineHeight: 1.5, marginBottom: 12 }}>
            No show set up yet. Open <strong>Setup</strong> to add your groups and build the looks,
            or map your own sequences in <strong>Console</strong>.
          </div>
        )}
        <div style={{ fontSize: 22, fontWeight: 800, color: stage.blackout ? '#ef4444' : (genreColors[stage.genre] || '#888') }}>
          {stage.blackout ? 'Blackout' : stage.genre ? `${stageProfile.label} · look ${stage.variant + 1}` : '—'}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 14px' }}>
          {[{ key: 'base', label: 'Base' }, ...EFFECTS, { key: 'hit', label: 'Flash' }].map((item) => (
            <span
              key={item.key}
              style={{
                fontSize: 11, padding: '3px 8px', borderRadius: 10,
                border: `1px solid ${stage.active[item.key] ? '#166534' : '#1e1e2e'}`,
                color: stage.active[item.key] ? '#86efac' : '#555',
                background: stage.active[item.key] ? '#052e16' : 'transparent',
              }}
            >
              {item.label}
            </span>
          ))}
        </div>
        <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
          Last commands
        </div>
        <div style={{ flex: 1, overflow: 'hidden', fontFamily: 'SF Mono, Menlo, monospace', fontSize: 11, lineHeight: 1.6 }}>
          {recentCommands.length === 0 && <div style={{ color: '#555' }}>Nothing sent yet.</div>}
          {recentCommands.map((entry, i) => (
            <div
              key={`${entry.ts}-${i}`}
              style={{ color: entry.ok ? '#9ca3af' : '#fca5a5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
              title={entry.error || entry.command}
            >
              {entry.ok ? '' : '✗ '}{entry.command}
            </div>
          ))}
        </div>
      </div>

      {/* Panel 4: Controls */}
      <div className={`${styles.panel} ${styles.controlsPanel}`}>
        <div className={styles.panelTitle}>Controls</div>
        <div className={styles.overrideGrid}>
          <button className={`${styles.overrideBtn} ${overrides.manualBpm ? styles.active : ''}`} onClick={tap}>
            <div className={styles.overrideBtnLabel}>Tap BPM · Space</div>
            <div className={styles.overrideBtnValue}>{overrides.manualBpm ? `${overrides.manualBpm} BPM` : 'Tap…'}</div>
          </button>
          <button className={styles.overrideBtn} onClick={clearManualBpm} disabled={!overrides.manualBpm}>
            <div className={styles.overrideBtnLabel}>BPM</div>
            <div className={styles.overrideBtnValue}>{overrides.manualBpm ? 'Back to auto' : 'Auto ✓'}</div>
          </button>
          <button className={styles.overrideBtn} onClick={() => engine.nextLook()}>
            <div className={styles.overrideBtnLabel}>Look · N</div>
            <div className={styles.overrideBtnValue}>Next look</div>
          </button>
          <button className={styles.overrideBtn} onClick={() => engine.triggerDrop()}>
            <div className={styles.overrideBtnLabel}>Moment · D</div>
            <div className={styles.overrideBtnValue}>Drop!</div>
          </button>
          <button
            className={`${styles.overrideBtn} ${live.isCapturing ? styles.active : ''}`}
            onClick={() => (live.isCapturing
              ? stopAudio({ userInitiated: true })
              : startAudio(audioDeviceId, { userInitiated: true }))}
          >
            <div className={styles.overrideBtnLabel}>Audio</div>
            <div className={styles.overrideBtnValue}>{isStarting ? '…' : live.isCapturing ? '● Live' : '○ Off'}</div>
          </button>
          <button className={styles.overrideBtn} onClick={() => engine.resync()}>
            <div className={styles.overrideBtnLabel}>Console · R</div>
            <div className={styles.overrideBtnValue}>Resync</div>
          </button>
        </div>

        <div style={{ marginTop: 12 }}>
          <button
            onClick={() => setShowContextEditor((v) => !v)}
            style={{ background: 'none', border: 'none', color: '#777', fontSize: 11, cursor: 'pointer', padding: '4px 0', textTransform: 'uppercase', letterSpacing: '0.08em' }}
          >
            {showContextEditor ? '▾' : '▸'} Tonight's genres
          </button>
          {showContextEditor && (
            <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {TONIGHT_CONTEXTS.map((ctx) => {
                const active = (session.tonightContexts || []).includes(ctx.id)
                return (
                  <button
                    key={ctx.id}
                    onClick={() => toggleContext(ctx.id)}
                    style={{
                      padding: '4px 10px', borderRadius: 14, fontSize: 11, cursor: 'pointer',
                      border: `1px solid ${active ? '#6366f1' : '#1e1e2e'}`,
                      background: active ? '#1e1e3a' : '#12121a',
                      color: active ? '#a5b4fc' : '#777',
                    }}
                  >
                    {ctx.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div style={{ marginTop: 8, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <button
            onClick={() => setShowHistory((v) => !v)}
            style={{ background: 'none', border: 'none', color: '#777', fontSize: 11, cursor: 'pointer', padding: '4px 0', textTransform: 'uppercase', letterSpacing: '0.08em', textAlign: 'left' }}
          >
            {showHistory ? '▾' : '▸'} History ({history.length})
          </button>
          {showHistory && (
            <div style={{ marginTop: 6, overflowY: 'auto' }}>
              {[...history].reverse().slice(0, 30).map((h, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, fontSize: 11, color: '#777', marginBottom: 3 }}>
                  <span style={{ minWidth: 56 }}>
                    {new Date(h.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                  <span style={{ color: genreColors[h.genre] || '#888' }}>{getProfile(h.genre).label}</span>
                  <span>{h.bpm} BPM</span>
                </div>
              ))}
              {history.length > 0 && (
                <button className={styles.btnSmall} style={{ marginTop: 6 }} onClick={saveHistory}>Export CSV</button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Panel 5: Force genre + panic */}
      <div className={`${styles.panel} ${styles.genreSelectorPanel}`}>
        <div className={styles.panelTitle}>Force Genre · keys 1–8, 0 = auto</div>
        <div className={styles.genreChips}>
          {TONIGHT_CONTEXTS.map((ctx, index) => (
            <button
              key={ctx.id}
              className={`${styles.genreChip} ${live.genre === ctx.id && !overrides.lockedGenre ? styles.current : ''} ${overrides.lockedGenre === ctx.id ? styles.locked : ''}`}
              onClick={() => lockGenre(ctx.id)}
            >
              <span style={{ opacity: 0.5, marginRight: 6 }}>{index + 1}</span>{ctx.label}
            </button>
          ))}
          <button
            className={`${styles.genreChip} ${!overrides.lockedGenre ? styles.current : ''}`}
            onClick={clearLockedGenre}
          >
            <span style={{ opacity: 0.5, marginRight: 6 }}>0</span>Auto
          </button>
        </div>

        <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid #111118' }}>
          <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 8 }}>
            Panic
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
            <button
              className={`${styles.panicBtn} ${styles.panicWhite}`}
              onClick={toggleWhite}
              style={whiteOn ? { background: '#e0e0e0', color: '#000' } : {}}
            >
              {whiteOn ? 'White ON' : 'All White'}
            </button>
            <button
              className={`${styles.panicBtn} ${styles.panicBlackout}`}
              onClick={() => setBlackout(!overrides.blackout)}
              style={overrides.blackout ? { background: '#000', borderColor: '#ef4444' } : {}}
            >
              {overrides.blackout ? 'UN-BLACKOUT' : 'Blackout · B'}
            </button>
            <button
              className={`${styles.panicBtn} ${styles.panicFreeze}`}
              onClick={() => setHoldFreeze(!overrides.holdFreeze)}
              style={overrides.holdFreeze ? { borderColor: '#ef4444', color: '#fca5a5' } : {}}
            >
              {overrides.holdFreeze ? 'FROZEN' : 'Freeze · F'}
            </button>
          </div>
        </div>
      </div>

      {/* Panel 6: Effects */}
      <div className={`${styles.panel} ${styles.phasersPanel}`}>
        <div className={styles.panelTitle}>Effects</div>
        {EFFECTS.filter((effect) => plan.sequences[effect.key] != null || session.actions?.[`on:${effect.key}`]).map((effect) => {
          const disabled = Boolean(overrides.disabledPhasers[effect.key])
          return (
            <div key={effect.key} className={styles.phaserRow}>
              <span className={styles.phaserLabel}>
                {effect.label}
                {stage.active[effect.key] && <span style={{ marginLeft: 8, color: '#22c55e', fontSize: 11 }}>● on</span>}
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
        <div className={styles.phaserRow} style={{ marginTop: 8, borderTop: '1px solid #1a1a28', paddingTop: 12 }}>
          <span className={styles.phaserLabel}>Automatic drops</span>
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
        <p style={{ fontSize: 11, color: '#666', marginTop: 12, lineHeight: 1.5 }}>
          Switch an effect off to keep it off whatever the genre.
          Movers change pattern every 3 minutes and on each drop.
        </p>
      </div>

      {showConsole && <ConsolePanel plan={plan} onClose={() => setShowConsole(false)} />}
    </div>
  )
}
