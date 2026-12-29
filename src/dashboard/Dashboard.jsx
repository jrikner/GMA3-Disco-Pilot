import {armSummary} from './automaticEffects.js'
import {liveConfig} from '../ma3/liveLayout.js'
import {shortcutFor,keyLabel,shortcutMap} from './shortcuts.js'
import DanteInput from './DanteInput.jsx'
import { DANTE_INPUT, channelLabel } from '../audio/dante.js'
import { automaticEffects } from './automaticEffects.js'
import { crash } from './CrashScreen.jsx'
import OutputBar from './OutputBar.jsx'
import PlaybackDetails from './PlaybackDetails.jsx'
import WadaPlayback from './WadaPlayback.jsx'
import { wadaLabel } from '../profiles/wada.js'
import PerformanceBar from './PerformanceBar.jsx'
import Director from './Director.jsx'
/**
 * Live operator dashboard.
 *
 *   Input and playback · look and genre · effects and show controls.
 *   Output status and overrides stay outside the scrolling regions.
 *
 * Keyboard: 1–8 lock genre · 0 auto · Space tap · N next look · D drop ·
 *           B blackout · F freeze · R resync
 */

import { setupCalibration } from '../engine/calibration.js'
import OperatorTools from './OperatorTools.jsx'
import { snapshot, pauseRecording, recordEvent, describe } from './recorder.js'
import { DEFAULT_PERFORMANCE, mergePerformance } from '../engine/performance.js'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import useStore from '../store/appState.js'
import { initialGenre } from '../audio/genreHeuristics.js'
import { setContextWeights } from '../audio/genreDetector.js'
import { silentDefaultAlternative } from '../audio/capture.js'
import { getProfile, TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
import { Icon } from '../WorkspaceBar.jsx'
import { buildRecipePlan, colourEntryColors } from '../ma3/showPlan.js'
import { COLOUR_POOL, MOVEMENT_POOL } from '../engine/looks.js'
import { configureShow, engine, forgetOutputTrust, onShowEvent, output } from '../engine/show.js'
import { SPEED_MASTER_MAX_BPM } from '../engine/lightingEngine.js'
import { linkLabel } from '../djlink/lastLink.js'
import { identity, nextDeck } from '../djlink/liveDeck.js'
import { liveChanges } from './liveChanges.js'
import { acceptsShortcut } from '../engine/liveOutput.js'
import { expiry } from '../ma3/deskExpiry.js'
import { consoleHeader, recentLines } from '../ma3/sendGate.js'
import useOutputControl from './useOutputControl.js'
import * as oscClient from '../osc/client.js'
import useAudioPipeline from './useAudioPipeline.js'
import {MIN_INPUT_GAIN,maxInputGain} from '../audio/inputGain.js'
import {dbText,levelLabel} from '../audio/dante.js'
import MonitorMix from './MonitorMix.jsx'
import ConsolePanel from './ConsolePanel.jsx'
import useLiveLayout from './useLiveLayout.js'
import styles from './Dashboard.module.css'

// Only the generated plan's effects are shown.
const EFFECTS = [
  { key: 'movement', label: 'Movement' },
  { key: 'dimmer', label: 'Dimmer effect' },
  { key: 'strobe', label: 'Strobe' },
  { key: 'beam', label: 'Beam' },
  { key: 'hit', label: 'Flash and White' }, // one sequence does both
]

const genreColors = {
  techno: '#64d2ff', edm: '#bf5af2', hiphop: '#ffd60a',
  pop: '#ff6eb4', eighties: '#ff9f0a', latin: '#30d158',
  rock: '#ff6961', corporate: '#aeaeb2', unknown: '#aeb7ca',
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
  useEffect(()=>{
    if(!window.electronAPI?.isolated) return
    window.qualification=()=>{
      const {isCapturing,bpm,rms,genre,phrase,noSignal,genreDetectorStatus}=useStore.getState().live
      const {section,layers,listening}=engine.getState()
      const {mode,pending}=output.getState()
      return {at:Date.now(),detector:genreDetectorStatus?.reason,isCapturing,bpm,rms,genre,phrase,noSignal,section,layers,listening,mode,pending,
        events:snapshot().events.slice(-100)}
    }
    return ()=>{delete window.qualification}
  },[])
  const [bindings,setBindings]=useState(shortcutMap)
  useEffect(()=>{
    const refresh=()=>setBindings(shortcutMap())
    window.addEventListener('shortcut-change',refresh)
    return ()=>window.removeEventListener('shortcut-change',refresh)
  },[])
  const opener=useRef(null)
  const openDialog=(event,set)=>{
    opener.current=event.currentTarget
    set(true)
  }
  const closeDialog=set=>{
    const button=opener.current
    set(false)
    requestAnimationFrame(()=>button?.isConnected && button.focus({preventScroll:true}))
  }
  const hint=action=>keyLabel(action,bindings) && <kbd aria-hidden="true">{keyLabel(action,bindings)}</kbd>
  const {
    live, osc, djState, djAddress, djChoice, chooseDj, djLast, resumeDj,
    overrides, setLockedGenre, clearLockedGenre,
    setManualBpm, clearManualBpm, togglePhaser, setBlackout, setHoldFreeze,
    setScreen, setWizardStep, session, updateSession, exitExample,
    setAudioDeviceId, danteRoute, inputGain, autoInputGain, setAutoInputGain,
    appendHistory, history,
  } = useStore()

  const {
    isStarting, retrying, cleanupWarning, audioDevices, autoGainStatus, startAudio, stopAudio, setGain, autoGainTargetRef, audioDeviceId, danteStatus, danteLevel,
  } = useAudioPipeline()
  // A silent system default (often a virtual device): offer a real input, never over a chosen one.
  const [editDante, setEditDante] = useState(false)
  const dante = audioDeviceId === DANTE_INPUT
  async function changeInput(id) {
    await stopAudio()
    await startAudio(id, { userInitiated:true })
  }
  const fallbackInput = silentDefaultAlternative(audioDevices, audioDeviceId)

  const logVersion = useConsoleLog()
  const djTrigger = useRef(null)
  const [toolTab, setToolTab] = useState(null)
  const [showLocked, lockShow] = useState(false)
  const [compact, setCompact] = useState(false)
  const [decision, setDecision] = useState("")
  const [tapTimes, setTapTimes] = useState([])
  const [dropFlash, setDropFlash] = useState(false)
  const [genreFlash, setGenreFlash] = useState(false)
  const [showConsole, setShowConsole] = useState(false)
  const whiteOn = Boolean(engine.getState().white)
  const [run] = useState(() => useStore.getState().run) // this run's choices from before a visit elsewhere
  const kept = useRef(run)
  const [dropDetection, setDropDetection] = useState(run?.dropDetection ?? true)
  const dropsRef = useRef(dropDetection)
  dropsRef.current = dropDetection
  const [, forceRender] = useState(0)

  // The library size the show was built with, so the engine never picks a cue that was not stored.
  const plan = useMemo(() => buildRecipePlan(session.builtLibrary ? { ...session, show: { ...session.show, library: session.builtLibrary } } : session),
    [session.builtLibrary, session.show, session.fixtureGroups, session.avoidColors, session.emphasizeColors])

  const calibration = useMemo(() => setupCalibration(session),
    [session.calibration, session.fixtureGroups, session.buildInventory])
  const control = useOutputControl(plan, session, osc)
  crash.live = { plan, session }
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
  }, [plan])

  useEffect(() => {
    engine.setCalibration(calibration)
  }, [plan, calibration])

  useEffect(() => {
    engine.setPerformance(kept.current?.performance ?? mergePerformance(DEFAULT_PERFORMANCE, session.performance))
    kept.current = null
    forceRender(n=>n+1)
  }, [plan, session.performance])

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
    if (run) engine.setPhase(run.phase)
    engine.start()
    const beforeUnload = event => {
      const current = output.getState()
      if (current.mode === 'armed' || current.pending.length) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    // Quit chosen while live: release like Take Over, and say when the desk has confirmed it.
    let leaving = false
    const settled = () => { if (leaving && !output.getState().pending.length) window.electronAPI?.released?.() }
    const stopWatching = output.subscribe(settled)
    const stopRelease = window.electronAPI?.onRelease?.(() => {
      leaving = true
      output.takeOver()
      engine.setListening(true)
      settled()
    })
    return () => {
      if (crash.failed) return // CrashScreen.jsx keeps the output and offers the way out
      crash.live = null
      window.removeEventListener('beforeunload', beforeUnload)
      stopWatching()
      stopRelease?.()
      off()
      clearTimeout(dropTimer)
      clearTimeout(genreTimer)
      const { performance, phase } = engine.getState()
      useStore.getState().setRun({ performance, phase, dropDetection: dropsRef.current })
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
  useEffect(() => {
    // setFrozen emits no event. A stopped input won't provide a frame to
    // refresh the status strip and cue availability after resuming.
    engine.setFrozen(overrides.holdFreeze)
    forceRender(n => n + 1)
  }, [overrides.holdFreeze])
  useEffect(() => { engine.setDropDetection(dropDetection) }, [dropDetection])
  useEffect(() => {
    for (const effect of EFFECTS) engine.setDisabled(effect.key, Boolean(overrides.disabledPhasers[effect.key]))
    // Listen Only emits no OSC events and a denied mic supplies no frames.
    // Re-read the engine after the change even when both sources are quiet.
    forceRender(n => n + 1)
  }, [overrides.disabledPhasers])

  // ── Actions ───────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!tapTimes.length) return
    const reset = setTimeout(() => setTapTimes([]), 4000)
    return () => clearTimeout(reset)
  }, [tapTimes])

  const tap = () => {
    const now = Date.now()
    if (now - tapTimes.at(-1) < 110) return
    const recent = [...tapTimes, now].filter((t) => now - t < 4000).slice(-8)
    setTapTimes(recent)
    if (recent.length >= 3) {
      const intervals = recent.slice(1).map((t, i) => t - recent[i])
      let bpm = 60000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)
      while (bpm > SPEED_MASTER_MAX_BPM) bpm /= 2 // tapped eighths: the desk cannot follow, so screen and desk would disagree
      setManualBpm(Math.round(bpm))
    }
  }

  // The operator decides when tempo moves in a long blend, instead of the automatic choice.
  const deckLock = typeof djChoice === 'object' ? djChoice : null
  const deck = djState.live
  const deckAfter = djAddress && !djState.blocked ? nextDeck(djState.devices, djState.channels, deckLock ?? deck, Date.now()) : null
  const toggleDeckLock = () => {
    if (!deckLock && !deck) return
    chooseDj(deckLock ? 'auto' : identity(deck))
    recordEvent({ type: 'decision', reason: deckLock ? 'Tempo follows the mix again' : 'Tempo locked to player ' + deck.number })
  }
  const moveDeck = () => {
    if (!deckAfter) return
    chooseDj(identity(deckAfter))
    recordEvent({ type: 'decision', reason: 'Tempo moved to player ' + deckAfter.number })
  }

  // The usual tempo mistake is exactly half or double.
  const tempoNow = overrides.manualBpm ?? live.bpm
  const scaled = factor => { const bpm = Math.round(tempoNow * factor); return bpm >= 40 && bpm <= SPEED_MASTER_MAX_BPM ? bpm : null }
  const scaleTempo = factor => { setTapTimes([]); setManualBpm(scaled(factor)) }

  const undoChange = (reset) => {
    if (typeof reset === 'object' && !reset.mute) engine.setPerformance(reset)
    else if (reset.mute) togglePhaser(reset.mute)
    else if (reset === 'phase') engine.setPhase(null)
    else if (reset === 'genre') clearLockedGenre()
    else if (reset === 'tempo') { setTapTimes([]); clearManualBpm() }
    else if (reset === 'colour') engine.setColourChoice(null)
    else if (reset === 'drops') setDropDetection(true)
    forceRender(n => n + 1)
  }

  const lockGenre = (id) => {
    if (overrides.lockedGenre === id) clearLockedGenre()
    else setLockedGenre(id)
  }

  const toggleWhite = () => {
    if(!plan.hasWhite) return
    engine.setHit(!engine.getState().white)
    forceRender(n => n + 1)
  }

  const toggleHold = () => {
    engine.setHold(!engine.getState().hold)
    forceRender(n => n + 1)
  }

  // The console layout shows the same state and presses the same buttons.
  const layout = useLiveLayout({
    enabled: armed && Boolean(session.show?.liveLayout),
    available: useMemo(() => liveConfig({},plan).available, [plan]),
    controls: {
      lockGenre,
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

  const [exportMessage,setExportMessage]=useState('')
  const saveHistory = async () => {
    if (!history.length) return
    const csv = ['time,genre,bpm,confidence',
      ...history.map((h) => `${new Date(h.ts).toISOString()},${h.genre},${h.bpm},${(h.confidence * 100).toFixed(1)}`),
    ].join('\n')
    try {const result=await window.electronAPI?.fileSave({
      defaultName: `disco-pilot-${session.name || 'session'}-${new Date().toISOString().slice(0, 10)}.csv`,
      content: csv,
      fileType: 'csv',
    })
    setExportMessage(result?.success?'Saved to '+result.filePath:result?.canceled?'Save cancelled':(result?.error||'Save failed')+'. Retry Export CSV.')
    }catch(error){setExportMessage(error.message+'. Retry Export CSV.')}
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

  // After a mouse click, drop focus so the next Space is a tempo tap and never repeats
  // that click. Keep the normal Space and Enter behaviour for Tab navigation.
  const byPointer = useRef(false)
  function releaseClicked(event) {
    if (!event.detail) return
    const control = event.target.closest('button, label')
    if (control) requestAnimationFrame(() => {
      const focused = document.activeElement
      if (focused?.matches('button, input[type=checkbox], input[type=radio]') && (control === focused || control.contains(focused))) focused.blur()
    })
  }
  // The same for a key that arrives before that frame: on a busy screen it would press the control again.
  const releasedBy = useRef(null)
  function releaseBeforeKey(event) {
    const focused = document.activeElement
    if (byPointer.current && focused?.matches('button, input[type=checkbox], input[type=radio]')) {
      focused.blur()
      releasedBy.current = event
    }
    byPointer.current = false
  }
  function releaseChosen(event) {
    if (byPointer.current && event.target.tagName === 'SELECT') event.target.blur()
  }
  function releaseDragged() {
    const focused = document.activeElement
    if (byPointer.current && focused?.matches('input[type=range]')) focused.blur()
  }

  const keyHandlerRef = useRef(null)
  keyHandlerRef.current = (event) => {
    const { key: pressed, repeat, isComposing, defaultPrevented, metaKey, ctrlKey, altKey } = event
    const target = releasedBy.current === event ? document.body : event.target
    if (!acceptsShortcut({ key: pressed, repeat, isComposing, defaultPrevented, metaKey, ctrlKey, altKey, target })) return
    const key = shortcutFor(event.key.toLowerCase())
    if (!key) return
    if ((showConsole || document.querySelector('[aria-modal="true"]')) && (key !== 'b' || overrides.blackout)) return
    if (document.querySelector(':popover-open') && (key !== 'b' || overrides.blackout)) return
    if ((overrides.blackout || held) && ['n','d','g','a','e','w'].includes(key)) return
    if (held && key === 'r') return
    if (!armed && !rehearsal && ['d', 'r', 'g', 'a', 'e', 'w'].includes(key)) return
    if (/^[1-8]$/.test(key)) lockGenre(TONIGHT_CONTEXTS[Number(key) - 1].id)
    else if (key === '0') clearLockedGenre()
    else if (key === ' ') tap()
    else if (key === 'n') engine.nextLook()
    else if (key === 'd') engine.triggerDrop()
    else if (key === 'g') engine.downbeat()
    else if (key === 'a') engine.armDrop()
    else if (key === 'e') { if (!stage.active.hit) engine.triggerAccent() }
    else if (key === 'l') toggleDeckLock()
    else if (key === 'k') moveDeck()
    else if (key === 'h') toggleHold()
    else if (key === 'w') {
      if (!whiteOn) whiteKey.current = { key: event.key.toLowerCase(), at: Date.now() }
      toggleWhite()
    }
    else if (key === 'b') setBlackout(!overrides.blackout)
    else if (key === 'f') setHoldFreeze(!overrides.holdFreeze)
    else if (key === 'r') { engine.resync(); layout.refresh() }
    else return
    event.preventDefault()
  }
  // A tap on the White key latches, a hold flashes: letting go after 0.3 s ends it. Losing the window counts as letting go.
  const whiteKey = useRef(null)
  function releaseWhite(event) {
    const held = whiteKey.current
    if (!held || (event.type === 'keyup' && event.key.toLowerCase() !== held.key)) return
    whiteKey.current = null
    if ((event.type === 'blur' || Date.now() - held.at > 300) && engine.getState().white) toggleWhite()
  }
  const releaseWhiteRef = useRef(null)
  releaseWhiteRef.current = releaseWhite

  useEffect(() => {
    const handler = (event) => keyHandlerRef.current?.(event)
    const release = (event) => releaseWhiteRef.current(event)
    // On the window: with nothing focused a key never passes through the dashboard, and Tab must count as a key too.
    window.addEventListener('keydown', releaseBeforeKey, true)
    window.addEventListener('keydown', handler)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', releaseBeforeKey, true)
      window.removeEventListener('keydown', handler)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
    }
  }, [])

  const stage = engine.getState()
  const automatic = automaticEffects(stage, dropDetection, overrides.disabledPhasers, plan.sequences.strobe != null)
  const changes = example ? [] : liveChanges(stage, session.performance, overrides, dropDetection, EFFECTS)
  const raw = dante && live.isCapturing && !live.audioError && danteStatus?.state==='receiving' && danteLevel
  const rx = danteRoute?.receiver
  const inputName = rx
    ? rx.device+' RX '+rx.rx+' ← '+danteRoute.device+' TX '+danteRoute.channel
    : (danteRoute?.device || danteRoute?.name || danteRoute?.group)+' · '+channelLabel(danteRoute)
  const signalText = raw && (levelLabel(raw)==='Signal' ? (live.noSignal?'Low input':'Dante') : levelLabel(raw))
  const inputStatus = isStarting ? 'Starting audio…' : !live.isCapturing ? 'Select a genre or start audio'
    : live.noSignal ? 'Waiting for music' : 'Listening…'
  const displayGenre = overrides.lockedGenre ?? (overrides.holdFreeze || stage.hold ? stage.genre : live.genre) ?? 'unknown'
  const profile = getProfile(displayGenre)
  const stageProfile = getProfile(stage.genre || 'unknown')
  const consoleStatus = oscClient.getStatus()
  const recentCommands = useMemo(() => rehearsal || example
    ? outputState.commands.slice(-7).reverse().map(entry => ({ ...entry, ok: true, ts: entry.at }))
    : recentLines(oscClient.getLog()), [logVersion, rehearsal, example, outputState.commands])
  const hasShow = plan.groups.length > 0
  const setupLocked = showLocked || listening || armed || busy || held
  const colour = COLOUR_POOL.find(entry => entry.id === (stage.layers?.colour ?? stage.identity?.colour))
  const wada = plan.wada?.[colour?.id]
  const palette = useMemo(() => colour ? colourEntryColors(colour, session) : [], [colour, session])
  const readyForCue = (armed || rehearsal) && !held && !overrides.blackout
  const movement = stage.active.movement && stage.layers?.movement
  const dimmer = stage.active.dimmer && stage.layers?.dimmer
  const sectionName = stage.inDrop ? 'drop' : stage.program?.name ? stage.program.name : stage.section === 'drop' && !stage.dropConfirmed ? 'possible drop' : stage.section
  const header = listening ? { text:'Manual · Output disarmed', dot:'offline' } : rehearsal ? { text: 'Rehearsal · Offline', dot: 'offline' } : consoleHeader({ ...consoleStatus, reachable: osc.reachable, lastError: consoleStatus.lastError || osc.lastError, gateOk: armed, desk: armed ? expiry.health() : null, preview: outputState.deskPreview })

  return (
    <div className={styles.dashboard} data-compact={compact} onKeyDownCapture={event => { preventRepeatedActivation(event) }}
      onPointerDownCapture={() => { byPointer.current = true }} onPointerUpCapture={releaseDragged} onChangeCapture={releaseChosen} onClickCapture={releaseClicked}>
      <header className={styles.topBar}>
        {!example && <button className={styles.back} disabled={setupLocked} title="Back to Overview" aria-label="Overview"
          onClick={() => setScreen('home')}><Icon name="right" /></button>}
        <span className={styles.appTitle}>{session.name || 'Disco Pilot'}</span>

        {example ? <span className={styles.oscStatus} role="status">Offline · Output disabled</span> : (
          <button className={styles.oscStatus} disabled={showLocked || listening} onClick={event=>openDialog(event,setShowConsole)} title="Open console connection">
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
          {showLocked && <button className={styles.btnSmall} onClick={() => lockShow(false)}>Unlock setup</button>}
          <OperatorTools tab={toolTab} select={setToolTab} djTrigger={djTrigger} showLocked={showLocked} lockShow={lockShow} session={session} plan={plan} calibration={calibration} control={control} compact={compact} toggle={() => setCompact(v => !v)} blackout={() => setBlackout(listening ? !overrides.blackout : true)}/>
          {example ? <button className={styles.btnSmall} disabled={held || armed} onClick={() => {
            if (listening && !output.resumePreview()) return
            exitExample()
          }}>Exit example</button> : <>
            <button className={styles.btnSmall} disabled={setupLocked} onClick={() => setScreen('wizard')}>
              <Icon name="settings" size={16} />Setup
            </button>
            <button className={styles.btnSmall} disabled={showLocked || listening} onClick={event=>openDialog(event,setShowConsole)}>
              <Icon name="Console" size={16} />Console
            </button>
            {!listening && <div className={styles.outputMode} role="group" aria-label="Playback mode" data-live={armed}>
              <button className={styles.btnSmall} aria-pressed={rehearsal} disabled={busy || held || armed}
                title={armed ? 'DISARM before returning to rehearsal' : 'Rehearse offline without sending to grandMA3'}
                onClick={() => !rehearsal && control.rehearse()}>Rehearsal</button>
              <span>Live</span>
              {armed ? <button className={`${styles.btnSmall} ${styles.disarm}`} onClick={() => control.disarm()}>DISARM</button>
              : <>
                <button className={styles.btnSmall} disabled={Boolean(control.blocked) || busy || held}
                  title={control.blocked || 'Check this show without sending playback'} onClick={() => control.verify()}>
                  {busy ? 'Reading console…' : 'Verify Console'}
                </button>
                <button className={`${styles.btnSmall} ${styles.arm}`} disabled={!control.canArm || busy || held}
                  title={control.blocked || (control.canArm ? 'Send the current look to grandMA3' : 'Verify the console first')}
                  onClick={() => control.verify(true)}>ARM</button>
              </>}
            </div>}
          </>}
        </div>
      </header>
      <PerformanceBar armLine={!armed && control.canArm && armSummary(stage, automatic, stage.identity && [stageProfile.label,
        wada ? wadaLabel(wada.number) : poolLabel(COLOUR_POOL, stage.layers?.colour ?? stage.identity.colour),
        movement ? poolLabel(MOVEMENT_POOL, movement.form) : 'Stationary'].join(', '))} starting={isStarting} lockedGenre={overrides.lockedGenre} manualBpm={overrides.manualBpm} stage={stage} live={live} control={control} change={type => {
        engine.setPerformance({ type })
        recordEvent({type:'decision',reason:'Performance · '+type})
        forceRender(n => n+1)
      }}>
        {changes.length > 0 && <PlaybackDetails title="Live changes" label={<>Changes <b>{changes.length}</b></>}>
          <p>Different from the saved setup. Press one to put it back.</p>
          <div className={styles.changes}>
            {changes.map(({ id, label, reset }) => <button key={id} className={styles.btnSmall} aria-label={'Reset ' + label}
              disabled={reset === 'colour' && Boolean(stage.hold || stage.white || stage.blackout || stage.frozen || stage.performance.locks.colour)}
              onClick={() => undoChange(reset)}>{label} <span aria-hidden="true">↺</span></button>)}
          </div>
          {changes.length > 1 && <button className={styles.btnSmall} onClick={() => changes.forEach(({ reset }) => undoChange(reset))}>Reset all</button>}
        </PlaybackDetails>}
      </PerformanceBar>

      {armed && outputState.deskPreview && (
        <div role="alert" className={styles.recovery}>
          Blocked by Preview on the desk. The current look holds and new looks wait. Strobe Off, Blackout and DISARM still work.
          Leave Preview to continue.
        </div>
      )}
      {!armed && held && (
        <div role="alert" className={styles.recovery}>
          {outputState.draining ? 'Sending Off commands…' : <>
            {outputState.recovery && <div style={{ overflowWrap: 'anywhere' }}>
              <strong>{outputState.recovery.show}</strong> · {outputState.recovery.destination} · Armed {new Date(outputState.recovery.armedAt).toLocaleString()}
            </div>}
            {outputState.problem && <div>{outputState.problem}</div>}
            Output interrupted. Check the original console and turn off any remaining effects manually.
            {outputState.resumable && session.show?.holdOnLoss && ' Base, Colour and Position stay on until you resume or turn them off on the desk.'}
            {outputState.pending.length > 0 && <strong> Check {outputState.pending.join(', ')}.</strong>}
            {control.canResume && <button className={`${styles.btnSmall} ${styles.btnAccent}`} disabled={busy} onClick={control.resume}
              title="Check the show and its objects again, then send the current look">{busy ? 'Checking console…' : 'Resume show'}</button>}
            <button className={styles.btnSmall} disabled={busy} onClick={() => output.acknowledge()}>I checked the console</button>
          </>}
        </div>
      )}
      <section className={`${styles.panel} ${styles.audioPanel}`}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Audio &amp; tempo</h2>
          <button
            className={`${styles.btnSmall} ${live.isCapturing ? styles.btnOn : styles.btnAccent}`}
            onClick={() => (live.isCapturing || retrying || isStarting
              ? stopAudio({ userInitiated: true })
              : startAudio(audioDeviceId, { userInitiated: true }))}
          >
            {live.isCapturing ? 'Stop Listening' : isStarting ? 'Cancel start' : retrying ? 'Stop retry' : 'Start Listening'}
          </button>
        </div>
        <div className={styles.bpmRow}>
          {overrides.manualBpm ?? live.bpm
            ? <div data-testid="bpm" className={styles.bpmDisplay}>{overrides.manualBpm ?? live.bpm}</div>
            : <div className={`${styles.bpmDisplay} ${styles.bpmEmpty}`} role="img" aria-label="no tempo yet">No tempo yet</div>}
          {(overrides.manualBpm ?? live.bpm) ? <div className={styles.bpmLabel}>BPM{overrides.manualBpm ? ' · manual' : ''}</div> : null}
          <div className={styles.tempoActions}>
            <button className={styles.tap} aria-keyshortcuts={keyLabel(' ',bindings)} onClick={tap} title="Tap at least three times to set tempo">
              {tapTimes.length && tapTimes.length < 3 ? `Tap ${tapTimes.length} of 3` : 'Tap Tempo'} {hint(' ')}
            </button>
            {tempoNow ? <div className={styles.scaleTempo}>
              {[[0.5,'½','Half tempo'],[2,'2×','Double tempo']].map(([factor,text,label]) => <button key={text} className={styles.btnSmall}
                aria-label={label} title={label} disabled={!scaled(factor)} onClick={() => scaleTempo(factor)}>{text}</button>)}
            </div> : null}
            {overrides.manualBpm && <button className={styles.link} onClick={() => {
              setTapTimes([])
              clearManualBpm()
            }}>Use Auto Tempo</button>}
          </div>
        </div>
        <div className={styles.source}>
          {raw ? <span className={styles.rawLevel} title={danteStatus.message+' · Before input gain'}>
            {signalText} <b>{dbText(raw.peak)}</b>
          </span> : <span>{overrides.manualBpm ? 'Manual tempo' : live.source === 'link' ? 'DJ Link tempo' : dante ? 'Dante input' : 'Audio input'}</span>}
          {!example && <button ref={djTrigger} className={styles.djLink} onClick={() => setToolTab('DJ Link')}
            aria-label="Open Pro DJ Link" title="Scan for devices and choose a player">
            DJ Link <b>{djState.status}</b><Icon name="right" size={13}/>
          </button>}
        </div>
        {!djAddress && djLast && !example && <div className={styles.decks}>
          <button className={styles.btnSmall} onClick={resumeDj} title="Listen on the last DJ network and pair the same devices again">Resume DJ Link · {linkLabel(djLast)}</button>
        </div>}
        {djAddress && (deck || deckLock || deckAfter) && <div className={styles.decks}>
          <button className={styles.btnSmall} aria-pressed={Boolean(deckLock)} disabled={!deck && !deckLock} onClick={toggleDeckLock}
            title={deckLock ? 'Release: follow the on-air player again' : 'Keep taking tempo from this player only'}>
            {deckLock ? `Locked to P${deckLock.number}` : deck ? `Lock to P${deck.number}` : 'Lock to deck'}{hint('l')}</button>
          <button className={styles.btnSmall} disabled={!deckAfter} onClick={moveDeck}
            title="Take tempo from the next player that is on air, and stay there">{deckAfter ? `Next deck P${deckAfter.number}` : 'Next deck'}{hint('k')}</button>
        </div>}
        {stage.performance.type === 'dj' && !overrides.manualBpm && live.source !== 'link' && live.bpm > 0 &&
          stage.bpmSent > 0 && Math.abs(stage.bpmSent - live.bpm) > 3 &&
          <div className={styles.footnote} style={{color:'var(--orange)'}}>
            Audio {Math.round(live.bpm)} · Lighting base {stage.bpmSent} BPM · Tap Tempo to override
          </div>}

        <div className={styles.meterTrack} role="meter" aria-label="Input level" aria-valuenow={Math.min(100, Math.round((live.energy || 0) * 500))}>
          <div
            className={styles.meterFill}
            style={{
              width: `${Math.min((live.energy || 0) / 0.2 * 100, 100)}%`,
              background: dropFlash ? 'var(--orange)' : live.energy > 0.15 ? 'var(--green)' : 'var(--accent)',
            }}
          />
        </div>

        <div className={styles.inputRow}>
          <select className={styles.select} aria-label="Audio input" title={dante ? inputName : undefined} value={audioDeviceId || ''}
            disabled={showLocked || isStarting} onChange={e=>{
              const id = e.target.value || null
              setAudioDeviceId(id)
              void changeInput(id)
            }}>
            <option value="">Input: system default</option>
            {dante && <option value={DANTE_INPUT}>{rx ? 'RX '+rx.rx+' · '+rx.device : inputName}</option>}
            {audioDeviceId && !dante && !audioDevices.some((d) => d.deviceId === audioDeviceId) && <option value={audioDeviceId}>Chosen input · not connected</option>}
            {audioDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.slice(0, 8)}`}</option>
            ))}
          </select>
          {window.electronAPI?.danteInterfaces && !example &&
            <button className={styles.btnSmall} aria-label="Configure Dante input" disabled={showLocked || isStarting}
              onClick={event=>openDialog(event,setEditDante)}>Dante…</button>}
        </div>
        {editDante && <DanteInput locked={showLocked} close={()=>closeDialog(setEditDante)} listen={changeInput}/>}
        {dante && danteStatus && !raw && !live.audioError && <div role="status" className={styles.footnote}
          style={{color:danteStatus.state==='receiving'?'var(--green)':'var(--orange)',marginBottom:6}}>
          {danteStatus.message}
        </div>}
        {cleanupWarning && <div role="alert" className={styles.footnote}>{cleanupWarning}</div>}
        {live.backupInput && <div role="alert" className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 6 }}>
          Main input lost. Backup in use: {live.backupInput}. It returns by itself when stable.
        </div>}
        {live.audioError && (
          <div className={styles.footnote} style={{ color: 'var(--red)', marginBottom: 8 }} role="alert">
            {!dante && /denied|not ?allowed/i.test(live.audioError)
              ? 'Microphone blocked. Allow access in System Settings → Privacy & Security → Microphone.'
              : live.audioError}
          </div>
        )}

        {live.isCapturing && live.noSignal && !dante && (
          <div className={styles.footnote} style={{ color: 'var(--orange)', marginBottom: 8 }} role="status" aria-live="polite">
            No signal from {live.backupInput ? 'the backup input' : audioDeviceId
              ? (audioDevices.find((d) => d.deviceId === audioDeviceId)?.label || 'the chosen input')
              : 'the system default input'}. Choose another audio input.
            {fallbackInput && (
              <button
                className={styles.btnSmall} style={{ marginLeft: 8 }} disabled={showLocked || isStarting}
                onClick={async () => {
                  if(showLocked || isStarting)return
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

          <div className={styles.gainControls}>
            <span>Gain</span>
            <input
              className={styles.gainSlider}
              type="range"
              aria-label="Input gain"
              min={MIN_INPUT_GAIN}
              max={dante && autoInputGain ? 32 : maxInputGain(audioDeviceId)}
              step={0.05}
              value={inputGain}
              onChange={(e) => setGain(Number(e.target.value), { immediate: true, trackAsAutoTarget: true })}
            />
            <span className={styles.num}>{Number(inputGain.toFixed(2))}×</span>
            <label className={styles.inlineCheck} title={dante?'Adjust every 3 seconds from raw Dante levels, up to 32×':'Check the input level every minute and trim the gain'}>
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

          {!example && <MonitorMix listening={live.isCapturing && !live.backupInput} route={danteRoute} deviceId={audioDeviceId} previewOpen={editDante}/>}

      </section>

      <section className={`${styles.panel} ${styles.controlsPanel}`}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Playback</h2>
          <span className={styles.footnote}>Energy {stage.performance.trims.energy}%</span>
        </div>
        <div className={styles.overrideGrid} data-pads="">
          <button className={styles.overrideBtn} disabled={overrides.blackout || !stage.genre || held}
            onClick={() => engine.nextLook()}>Next Look{hint('n')}</button>
          <button className={styles.overrideBtn} aria-pressed={stage.hold} title="Keep this look while the musical clock runs"
            aria-keyshortcuts={keyLabel('h',bindings)} onClick={toggleHold}>
            {stage.hold ? 'Release Hold' : 'Hold Look'}{hint('h')}
          </button>
          <button className={styles.overrideBtn} disabled={!readyForCue}
            title="Trigger the drop now. Manual drops can include flash and strobe."
            onClick={() => engine.triggerDrop()}>Drop{hint('d')}</button>
          <button className={styles.overrideBtn} disabled={!readyForCue || whiteOn || stage.active.hit || overrides.disabledPhasers.hit}
            title={overrides.disabledPhasers.hit ? 'Flash and White is muted under Effects' : 'Flash white for one beat'} onClick={() => engine.triggerAccent()}>Flash Accent{hint('e')}</button>
          <button className={styles.overrideBtn} onClick={() => {
            engine.setPerformance({trims:{energy:75}, energy:'balanced'})
            forceRender(n => n+1)
          }} title="Set energy to 75%">Lift energy</button>
          <button className={styles.overrideBtn} onClick={() => {
            const saved = mergePerformance(DEFAULT_PERFORMANCE, session.performance)
            engine.setPerformance({energy:saved.energy, trims:saved.trims, direction:saved.direction})
            forceRender(n => n+1)
          }} title="Restore saved energy, trims and direction">Reset trims</button>
          <button className={styles.overrideBtn} disabled={!readyForCue} aria-pressed={stage.dropArmed}
            title="The next time the bass returns, fire the drop with flash and strobe even if it is uncertain. Once, within 16 bars."
            onClick={() => engine.armDrop()}>{stage.dropArmed ? 'Drop armed' : 'Arm Next Drop'}{hint('a')}</button>
          <button className={styles.overrideBtn} disabled={!readyForCue} aria-pressed={stage.downbeatPending}
            title="Press on the 1. Running dimmer and movement effects restart on the next 1."
            onClick={() => engine.downbeat()}>{stage.downbeatPending ? 'On the next 1' : 'Downbeat'}{hint('g')}</button>
        </div>
        <button data-pad="" className={styles.replay} disabled={(!armed && !rehearsal) || held}
          onClick={() => { engine.resync(); layout.refresh() }}>
          {armed ? 'Resend to Console' : 'Replay Preview'} {hint('r')}
        </button>
      </section>

      <section className={`${styles.panel} ${styles.profilePanel}`}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{listening ? 'Return preview' : armed ? 'Requested look · check desk' : 'Lighting preview'}</h2>
          <span className={styles.sectionName} data-drop={dropFlash}>{sectionName}</span>
        </div>
        <div className={styles.stageLook} data-dark={stage.blackout}>
          {stage.blackout ? (armed ? 'Blackout' : 'Preview blackout')
            : whiteOn ? 'All White' : stage.genre ? stageProfile.label : 'Waiting for a look'}
        </div>
        {stage.identity && !stage.blackout && !whiteOn && <>
          <div className={styles.swatches} title="Look palette before console preset mapping" aria-label="Look palette">
            {palette.map(({ h, s, l }, index) => <i key={index} style={{ backgroundColor: `hsl(${h} ${s}% ${l}%)` }} />)}
          </div>
          <span className={styles.lookName}>{wada ? wadaLabel(wada.number) : poolLabel(COLOUR_POOL, stage.layers?.colour ?? stage.identity.colour)}
            {' · '}{movement ? poolLabel(MOVEMENT_POOL, movement.form) : 'Stationary'}</span>
          <span className={styles.footnote}>Movement {movement ? movement.size ?? 0 : 0}% · Dimmer depth {dimmer ? dimmer.intensity ?? 0 : 0}%</span>
        </>}
        {listening && <small>Proposed look · check actual levels at the desk</small>}
        {!listening && !armed && !rehearsal && <small>Output held</small>}
        {recentCommands.some(entry => !entry.ok) && <div role="alert" className={styles.commandError}>Command failed. Open the log for details.</div>}
      </section>

      <section className={`${styles.panel} ${styles.genreSelectorPanel}`}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Choose Genre</h2>
          <span className={styles.genreMode}>{overrides.lockedGenre ? 'Locked by you' : overrides.holdFreeze || stage.hold ? 'Held'
            : live.rockBlocked ? 'No sustained drums' : live.genreConfidence > 0 && live.isCapturing
              ? Math.round(live.genreConfidence * 100) + '% confidence' : 'Automatic'}</span>
        </div>
        <div className={styles.genreName} style={{ color: overrides.lockedGenre ? 'var(--accent)' : genreFlash ? genreColors[displayGenre] : undefined }}>
          {displayGenre === 'unknown' ? inputStatus : profile.label}
        </div>
        {!overrides.lockedGenre && live.genreDetectorStatus && live.genreDetectorStatus.mode !== 'maest' &&
          <p className={styles.footnote}>Genre follows tempo only.</p>}
        <div data-pads="" className={styles.genreMatrix}>
          <button
            className={`${styles.genreChip} ${!overrides.lockedGenre ? styles.current : ''}`}
            aria-pressed={!overrides.lockedGenre}
            onClick={clearLockedGenre}
          >
            {hint('0')}Automatic
          </button>
          {TONIGHT_CONTEXTS.map((ctx, index) => (
            <button
              key={ctx.id}
              aria-pressed={overrides.lockedGenre === ctx.id}
              className={`${styles.genreChip} ${overrides.lockedGenre === ctx.id ? styles.locked : ''}`}
              onClick={() => lockGenre(ctx.id)}
            >
              {hint(String(index+1))}{ctx.label}
            </button>
          ))}
        </div>

      </section>

      <section className={`${styles.panel} ${styles.phasersPanel}`}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{listening ? 'Return preview settings' : 'Effects'}</h2>
          <span className={styles.footnote}>{armed ? 'Requested' : 'Preview'}</span>
        </div>
        {EFFECTS.filter((effect) => plan.sequences[effect.key] != null).map((effect) => {
          const disabled = Boolean(overrides.disabledPhasers[effect.key])
          return (
            <div key={effect.key} className={styles.phaserRow}>
              <span>{effect.label}</span>
              <small data-active={!disabled && !!stage.active[effect.key] && (armed || rehearsal)}>
                {disabled ? 'Muted' : !(armed || rehearsal) ? 'Enabled' : stage.active[effect.key] ? armed ? 'Requested' : 'Active' : 'Idle'}
              </small>
              <label className={styles.toggleSwitch}>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={effect.label}
                  checked={!disabled}
                  onChange={() => togglePhaser(effect.key)}
                />
                <span aria-hidden="true" className={styles.toggleSlider} />
              </label>
            </div>
          )
        })}
        <div className={styles.phaserRow}>
          <span>Automatic drops</span><small>{dropDetection ? 'On' : 'Off'}</small>
          <label className={styles.toggleSwitch}>
            <input
              type="checkbox"
              role="switch"
              aria-label="Automatic drops"
              checked={dropDetection}
              onChange={() => setDropDetection((v) => !v)}
            />
            <span aria-hidden="true" className={styles.toggleSlider} />
          </label>
        </div>
        <p className={styles.autoNote}>
          {!listening && !overrides.blackout && <strong>Auto flash {automatic.flash ? 'allowed' : 'off'} · Auto strobe {automatic.strobe ? 'allowed' : 'off'}</strong>}
          <span>{listening ? 'These settings apply when you resume preview. The desk controls effects.' :
            overrides.blackout ? 'Blackout active. Drop and All White are blocked.' :
            whiteOn ? 'End All White to restore the look.' : !readyForCue ? 'Manual triggers are unavailable while output is held.' : 'Manual triggers enabled.'}</span>
          {!listening && stage.skippedDrop && <span>Last drop skipped {new Date(stage.skippedDrop.at).toLocaleTimeString()} · {stage.skippedDrop.reason}</span>}
        </p>
      </section>

      <section className={`${styles.panel} ${styles.optionsPanel}`}>
        <div className={styles.panelHead}><h2 className={styles.panelTitle}>Show controls</h2>
          <span className={styles.footnote}>{stage.phase == null ? 'Night phase off'
            : [stage.performance.night[stage.phase].name, stage.performance.night[stage.phase+1] && 'next ' + stage.performance.night[stage.phase+1].name].filter(Boolean).join(' · ')}</span></div>
        <div className={styles.phases} role="group" aria-label="Night phase">
          {stage.performance.night.map((p,i) => <button key={p.name} className={styles.overrideBtn} aria-pressed={stage.phase === i}
            title={stage.phase === i ? 'Press again to turn the phase off' : `Effects up to ${p.level}%, density up to ${p.density}%${p.effects ? '' : ', no automatic flash or strobe'}`}
            onClick={() => { engine.setPhase(stage.phase === i ? null : i); forceRender(n => n+1) }}>{p.name}</button>)}
        </div>
        {plan.wada && <WadaPlayback slots={plan.wada} choice={stage.colourChoice}
          disabled={!readyForCue || stage.hold || stage.white || stage.frozen || stage.listening || stage.performance.locks.colour}
          choose={id=>{ engine.setColourChoice(id); forceRender(n=>n+1) }}/>}
        {!example && <Director enabled={readyForCue} mode={outputState.mode} onChange={() => forceRender(n => n+1)}/>}
        <PlaybackDetails title="Tonight's genres" disabled={showLocked}>
          <p>{armed || busy || held ? 'Disarm and finish verification before editing genre priorities.' : 'Give these styles more weight during automatic detection.'}</p>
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
        </PlaybackDetails>
        <PlaybackDetails title="Analysis details">
          {dante && <p>{inputName}</p>}
          {dante && danteStatus && <p>{danteStatus.message}</p>}
          {autoGainStatus && <p>{autoGainStatus}</p>}
          {live.genreDetectorStatus?.mode && live.genreDetectorStatus.mode !== 'maest' &&
            <p>{live.genreDetectorStatus.reason==='no_webgl'?'WebGL unavailable. ':''}Tempo is the only input to automatic genre selection. A manual genre overrides it.</p>}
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

          <dl className={styles.readout}>
            <div><dt>Phrase</dt><dd>{live.isCapturing && live.phrase
              ? Object.entries(live.phrase).map(([n,b]) => b+'/'+n).join(' · ') : '—'}</dd></div>
            <div><dt>Last change</dt><dd>{stage.hold ? 'Hold · clock running' : stage.restraintReason || decision || '—'}</dd></div>
            <div><dt>Effect limits</dt><dd>{stage.performance.restraint}</dd></div>
          </dl>
        </PlaybackDetails>
        <PlaybackDetails title="Genre history" label={`Genre history (${history.length})`}>
          {history.length === 0 && <p>Genre changes will appear here during playback.</p>}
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
              <><button className={styles.btnSmall} style={{ marginTop: 6 }} onClick={saveHistory}>Export CSV…</button><span role="status">{exportMessage}</span></>
            )}
        </PlaybackDetails>
        <PlaybackDetails title={rehearsal || example ? 'Simulated commands' : 'Command log'}>
          <div className={styles.commandLog}>
            {recentCommands.length === 0 && <div style={{ color: 'var(--label-2)' }}>{!example && consoleStatus.sentCount ? `${consoleStatus.sentCount} sent: console status only so far.` : 'Nothing sent yet.'}</div>}
            {recentCommands.map((entry, i) => (
              <div
                key={`${entry.ts}-${i}`}
                style={{ color: entry.ok ? 'var(--label-2)' : 'var(--red)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                title={entry.error || entry.command}
              >
                {entry.ok ? '' : 'Failed · '}{entry.command}{entry.error && ' · ' + entry.error}
              </div>
            ))}
          </div>
        </PlaybackDetails>
      </section>

      <OutputBar bindings={bindings} hasWhite={plan.hasWhite} control={control} osc={osc} session={session} layout={layout} hasShow={hasShow}
        setupLocked={setupLocked} openSetup={step => { setWizardStep(step); setScreen('wizard') }}
        overrides={overrides} whiteOn={whiteOn} toggleWhite={toggleWhite} setBlackout={setBlackout} setHoldFreeze={setHoldFreeze} />

      {!example && showConsole && <ConsolePanel control={control} locked={armed || busy || held} rehearsal={rehearsal} plan={plan} onClose={()=>closeDialog(setShowConsole)} />}
    </div>
  )
}
