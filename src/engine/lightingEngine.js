/**
 * Lighting engine — turns "what the music is doing" into console commands.
 *
 * Pure logic: the clock, the timers and the command sender are injected, so the
 * whole show can be replayed in a test without audio, a window or a console.
 *
 * Every command the engine emits belongs to a named action. The operator can
 * replace the command behind any action (see `actions` in the config), which is
 * how the app drives a show the operator programmed themselves.
 */

import { getProfile } from '../profiles/genreProfiles.js'
import { createDropDetector } from '../audio/dropDetector.js'
import { createSectionDetector } from '../audio/sectionDetector.js'
import {
  GENRES, fillTemplate, gotoCue, sequenceOff, sequenceOn, speedMasterBpm,
} from '../ma3/commands.js'
import { LOOK_VARIANTS, lookCue } from '../ma3/showPlan.js'

// Which genres fire the hit and the drop pulse on an automatic drop. Every genre tracks sections.
const DROP_GENRES = { edm: true, techno: true, pop: true, rock: true, hiphop: true, eighties: false, latin: false, corporate: false }
const DROP_GENRE_DEFAULT = false // a genre missing from the table
// ponytail: the old drop detector was only ever checked on these; goes when the old detector does.
const OLD_DROP_GENRES = new Set(['edm', 'techno', 'pop', 'rock'])
const DROP_DEDUPE_BEATS = 8 // both detectors can report the same drop: one hit per this many beats
const BUILD_PROGRESS_MS = 250 // buildProgress goes out at most 4 times a second
const MOVER_ROTATE_MS = 180000
const BPM_MIN_INTERVAL_MS = 500
const BPM_CHANGE_MIN = 2 // BPM of change worth telling the console about
const BPM_HOLD_MS = 5000 // small changes are sent at most this often
const BPM_JUMP = 8 // a change this big is a new track: send it at once
const BPM_WINDOW_MS = 2000 // the tempo sent is the median of this much detector output
const BPM_RESYNC_MS = 15000
const DROP_PULSE_BEATS = 16
const HIT_MIN_MS = 180
// ponytail: guessed, not tuned. The bar tracker's downbeat confidence (0.25 is chance) above which
// look changes wait for a phrase start; the tracker is at chance on real music so far.
const DOWNBEAT_CONFIDENT = 0.6
const PHRASE_SLACK_BEATS = 4 // a phrase start this close to the end of the hold may take the change
// ponytail: a detector flapping between build and breakdown would change the look every frame; one
// bar between section-driven changes. Drop it once the section detector holds its sections.
const SECTION_LOOK_MIN_BARS = 1

/** How many beats a look holds before the next colour variant. */
export function lookHoldBeats(profile) {
  if (profile.phasers?.colorChase) return 16
  if (profile.movementSpeed <= 0.1) return 128
  return 32
}

/** Movement runs on its own speed master, a musical fraction of the beat. */
export function movementBpm(bpm, profile) {
  const speed = profile.movementSpeed ?? 0.5
  const divisor = speed >= 0.7 ? 4 : speed >= 0.4 ? 8 : 16
  return Math.max(2, Math.round((bpm / divisor) * 10) / 10)
}

export function createLightingEngine({
  send,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  onEvent = () => {},
} = {}) {
  let plan = null
  let actions = {}
  let fallbackGenre = 'edm'

  // ponytail: two drop sources. The section detector misses the short-dip drops of the bundled
  // test clip that the old drop detector catches; drop the old one once the section detector does.
  const dropDetector = createDropDetector()
  let sectionDetector = null // made on the first non-silent frame, for the genre on stage
  let sectionGenre = null

  const state = {
    running: false,
    genre: null, // genre currently on stage
    lockedGenre: null,
    variant: 0,
    lastLookAt: 0,
    bpm: 120,
    manualBpm: null,
    lastBpmSent: null,
    lastMoveBpmSent: null,
    lastBpmSentAt: 0,
    active: {}, // sequence key → on?
    moverMode: 'circle',
    lastMoverRotateAt: 0,
    disabled: new Set(),
    blackout: false,
    frozen: false,
    dropUntil: 0, // the pulse of a manual or old-detector drop
    lastDropAt: -Infinity,
    pulseForDrop: false,
    dropDetection: true,
    section: null, // verse | build | drop | breakdown; null while stopped or silent
    buildProgress: 0,
    sectionConfidence: 0,
    lastBuildProgressAt: -Infinity,
    lastPhraseStartMs: null,
  }
  let hitTimer = null
  let bpmWindow = [] // [{ t, bpm }] of recent non-silent frames

  // ── Output ──────────────────────────────────────────────────────────────────

  function emit(action, defaultCommand, values = {}) {
    const override = actions?.[action]
    const hasOverride = typeof override === 'string' && override.trim() !== ''
    if (hasOverride && override.trim() === '-') return // "-" silences an action
    const command = hasOverride ? fillTemplate(override, values) : defaultCommand
    if (!command) return
    send?.(command, action)
  }

  function sequenceNumber(key) {
    return plan?.sequences?.[key] ?? null
  }

  function setSequence(key, on, { force = false } = {}) {
    const number = sequenceNumber(key)
    const hasOverride = Boolean(actions?.[`${on ? 'on' : 'off'}:${key}`])
    if (number == null && !hasOverride) return
    if (!force && Boolean(state.active[key]) === on) return
    state.active[key] = on
    emit(`${on ? 'on' : 'off'}:${key}`, number == null ? '' : (on ? sequenceOn(number) : sequenceOff(number)))
  }

  function sendLook(fadeSeconds) {
    if (!state.genre) return
    const cue = lookCue(state.genre, state.variant)
    const number = sequenceNumber('looks')
    const action = `look:${state.genre}:${state.variant + 1}`
    emit(action, number == null || cue == null ? '' : gotoCue(number, cue, fadeSeconds), {
      genre: state.genre, variant: state.variant + 1, cue, fade: fadeSeconds,
    })
    state.lastLookAt = now()
    onEvent({ type: 'look', genre: state.genre, variant: state.variant })
  }

  function sendBpm({ force = false } = {}) {
    const profile = getProfile(state.genre || fallbackGenre)
    const bpm = effectiveBpm()
    if (!Number.isFinite(bpm) || bpm <= 0) return
    const t = now()
    if (!force) {
      const change = state.lastBpmSent == null ? Infinity : Math.abs(bpm - state.lastBpmSent)
      const since = t - state.lastBpmSentAt
      const changed = change >= BPM_JUMP || (change >= BPM_CHANGE_MIN && since >= BPM_HOLD_MS)
      const due = since >= BPM_RESYNC_MS
      if (!changed && !due) return
      if (since < BPM_MIN_INTERVAL_MS) return
    }
    const beat = Math.round(bpm)
    const move = movementBpm(bpm, profile)
    if (profile.bpmTracking !== false || force) {
      emit('bpm', plan ? speedMasterBpm(plan.speedMasters.beat, beat) : '', { bpm: beat })
    }
    if (force || move !== state.lastMoveBpmSent) {
      emit('bpm:move', plan ? speedMasterBpm(plan.speedMasters.move, move) : '', { bpm: move })
    }
    state.lastBpmSent = bpm
    state.lastMoveBpmSent = move
    state.lastBpmSentAt = t
  }

  function effectiveBpm() {
    return state.manualBpm ?? state.bpm
  }

  function beatMs() {
    return 60000 / Math.max(40, effectiveBpm() || 120)
  }

  // ── Phasers ─────────────────────────────────────────────────────────────────

  function dropActs() {
    return state.dropDetection && (DROP_GENRES[state.genre] ?? DROP_GENRE_DEFAULT)
  }

  function inDrop() {
    return (state.section === 'drop' && dropActs()) || now() < state.dropUntil
  }

  function resetSections() {
    sectionDetector = null
    state.section = null
    state.buildProgress = 0
    state.sectionConfidence = 0
  }

  function wantedSequences() {
    const profile = getProfile(state.genre || fallbackGenre)
    const inDrop_ = inDrop()
    state.pulseForDrop = inDrop_
    const movers = Boolean(profile.phasers?.ptSlow)
    const wanted = {
      base: true,
      pulse: Boolean(profile.phasers?.dimPulse) || inDrop_,
      circle: movers && state.moverMode === 'circle',
      pan: movers && (state.moverMode === 'pan' || state.moverMode === 'both'),
      tilt: movers && (state.moverMode === 'tilt' || state.moverMode === 'both'),
    }
    for (const key of state.disabled) wanted[key] = false
    return wanted
  }

  function applySequences({ force = false } = {}) {
    if (state.blackout) return
    const wanted = wantedSequences()
    // Switch things off before switching others on, so movers hand over cleanly.
    for (const key of Object.keys(wanted)) if (!wanted[key]) setSequence(key, false, { force })
    for (const key of Object.keys(wanted)) if (wanted[key]) setSequence(key, true, { force })
  }

  function rotateMoverMode() {
    const modes = ['circle', 'pan', 'tilt', 'both']
    const others = modes.filter((m) => m !== state.moverMode)
    state.moverMode = others[Math.floor(random() * others.length)] ?? 'circle'
    state.lastMoverRotateAt = now()
  }

  // ── Genre / look ────────────────────────────────────────────────────────────

  function showGenre(genre, { fade } = {}) {
    const target = GENRES.includes(genre) ? genre : fallbackGenre
    const changed = target !== state.genre
    state.genre = target
    if (changed) state.variant = 0
    if (state.blackout) return changed
    const profile = getProfile(target)
    sendLook(fade ?? profile.transitionTime)
    applySequences()
    sendBpm({ force: changed })
    if (changed) onEvent({ type: 'genre', genre: target })
    return changed
  }

  function nextLook({ fade } = {}) {
    if (!state.genre || state.blackout) return
    state.variant = (state.variant + 1) % (plan?.variants || LOOK_VARIANTS)
    sendLook(fade ?? Math.min(2, (beatMs() * 2) / 1000))
  }

  /** pulse: hold the drop pulse for DROP_PULSE_BEATS; a section drop holds it while the section lasts. */
  function triggerDrop({ auto = false, pulse = true } = {}) {
    if (state.blackout || !state.running) return
    if (auto && now() - state.lastDropAt < DROP_DEDUPE_BEATS * beatMs()) return
    state.lastDropAt = now()
    const hitMs = Math.max(HIT_MIN_MS, beatMs())
    if (pulse) state.dropUntil = now() + beatMs() * DROP_PULSE_BEATS
    onEvent({ type: 'drop', auto, bpm: Math.round(effectiveBpm()) })

    setSequence('hit', true, { force: true })
    if (hitTimer) clearTimer(hitTimer)
    hitTimer = setTimer(() => {
      hitTimer = null
      setSequence('hit', false, { force: true })
    }, hitMs)

    emit('drop', '', { bpm: Math.round(effectiveBpm()) })
    rotateMoverMode()
    state.variant = (state.variant + 1) % (plan?.variants || LOOK_VARIANTS)
    sendLook(0)
    applySequences()
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  return {
    /** @param {{ plan: object, actions?: object, fallbackGenre?: string }} config */
    configure(config = {}) {
      if (config.plan !== undefined) plan = config.plan
      if (config.actions !== undefined) actions = config.actions || {}
      if (config.fallbackGenre && GENRES.includes(config.fallbackGenre)) {
        fallbackGenre = config.fallbackGenre
      }
    },

    /** Put the starting look on stage. Safe to call again: it re-sends everything. */
    start() {
      state.running = true
      state.lastMoverRotateAt = now()
      this.resync()
    },

    stop() {
      state.running = false
      if (hitTimer) { clearTimer(hitTimer); hitTimer = null }
      dropDetector.reset()
      resetSections()
    },

    /** Re-assert the complete state — after a console restart or a lost packet. */
    resync() {
      if (!state.running || state.blackout) return
      const genre = state.lockedGenre ?? state.genre ?? fallbackGenre
      state.genre = GENRES.includes(genre) ? genre : fallbackGenre
      state.lastBpmSent = null
      state.lastMoveBpmSent = null
      sendLook(getProfile(state.genre).transitionTime)
      applySequences({ force: true })
      setSequence('hit', false, { force: true })
      sendBpm({ force: true })
    },

    /** Detector output. Ignored while locked, frozen or stopped. */
    onGenre(genre) {
      if (!state.running || state.frozen || state.lockedGenre) return false
      if (!GENRES.includes(genre)) return false // "unknown" holds the current look
      if (genre === state.genre) return false
      return showGenre(genre)
    },

    lockGenre(genre) {
      state.lockedGenre = GENRES.includes(genre) ? genre : null
      if (state.lockedGenre && state.running) showGenre(state.lockedGenre, { fade: 1 })
    },

    unlockGenre() {
      state.lockedGenre = null
    },

    /** Called ~10×/s with the BPM detector frame. */
    onFrame(frame = {}) {
      if (!state.running || state.frozen) return
      if (frame.isSilent) {
        // silence would read as an endless breakdown: start the sections afresh after it
        dropDetector.reset()
        resetSections()
        bpmWindow = []
        return
      }
      const t = now()
      if (Number.isFinite(frame.bpm) && frame.bpm > 0) {
        // A median over a short window ignores wobble and one-frame outliers,
        // and still follows a real tempo change within about half the window.
        bpmWindow = bpmWindow.filter((x) => t - x.t < BPM_WINDOW_MS)
        bpmWindow.push({ t, bpm: frame.bpm })
        const sorted = bpmWindow.map((x) => x.bpm).sort((a, b) => a - b)
        state.bpm = sorted[Math.floor((sorted.length - 1) / 2)]
      }

      // The detector always listens, so its history is warm the moment a drop
      // genre comes on stage; only drop genres act on what it hears.
      if (state.dropDetection) {
        const result = dropDetector.update({
          nowMs: t,
          bpm: effectiveBpm(),
          energy: frame.energy,
          lowBandEnergy: frame.lowBandEnergy ?? 0,
          isOnset: frame.isOnset ?? false,
          onsetStrength: frame.onsetStrength ?? 0,
          onsetThreshold: frame.onsetThreshold ?? 0,
          beatLockStrength: frame.beatLockStrength ?? 0,
        })
        if (result.triggered && state.section !== 'drop' && dropActs() && OLD_DROP_GENRES.has(state.genre)) triggerDrop({ auto: true })
      }

      if (!sectionDetector || sectionGenre !== state.genre) {
        sectionDetector = createSectionDetector({ genre: state.genre })
        sectionGenre = state.genre
      }
      const section = sectionDetector.update({ ...frame, bpm: effectiveBpm(), nowMs: t })
      state.section = section.section
      state.buildProgress = section.buildProgress
      state.sectionConfidence = section.confidence

      if (state.blackout) return
      if (section.changed) {
        emit('sectionChanged', '', { section: section.section })
        onEvent({ type: 'sectionChanged', section: section.section, confidence: section.confidence })
        if (section.section === 'drop' && dropActs()) triggerDrop({ auto: true, pulse: false })
        // a new section is a new look (a drop that fired has already moved it)
        if (t - state.lastLookAt >= SECTION_LOOK_MIN_BARS * 4 * beatMs()) nextLook()
      }
      if (section.section === 'build' && t - state.lastBuildProgressAt >= BUILD_PROGRESS_MS) {
        state.lastBuildProgressAt = t
        const progress = Math.round(section.buildProgress * 100) / 100
        emit('buildProgress', '', { progress })
        onEvent({ type: 'buildProgress', buildProgress: progress })
      }
      sendBpm()

      // The drop pulse started or ran out.
      if (inDrop() !== state.pulseForDrop) applySequences()

      // Otherwise the look holds for lookHoldBeats, then changes on the next phrase start when the
      // downbeat is trusted, or right away (a bar count from the tempo) when it is not.
      const profile = getProfile(state.genre || fallbackGenre)
      const phraseStarted = frame.phraseStartMs != null && frame.phraseStartMs !== state.lastPhraseStartMs
      state.lastPhraseStartMs = frame.phraseStartMs ?? null
      const held = t - state.lastLookAt
      const holdMs = lookHoldBeats(profile) * beatMs()
      if (state.genre && ((frame.downbeatConfidence ?? 0) > DOWNBEAT_CONFIDENT
        ? phraseStarted && held >= holdMs - PHRASE_SLACK_BEATS * beatMs()
        : held >= holdMs)) {
        nextLook()
      }

      if (profile.phasers?.ptSlow && (t - state.lastMoverRotateAt) >= MOVER_ROTATE_MS) {
        rotateMoverMode()
        applySequences()
      }
    },

    nextLook,
    triggerDrop: () => triggerDrop(),

    /** Latch the full-white hit look (panic "all white"). */
    setHit(on) {
      if (!state.running || state.blackout) return
      if (hitTimer) { clearTimer(hitTimer); hitTimer = null }
      setSequence('hit', Boolean(on), { force: true })
    },

    setManualBpm(bpm) {
      const next = Number.isFinite(bpm) && bpm > 0 ? bpm : null
      if (next === state.manualBpm) return
      state.manualBpm = next
      if (state.running && !state.blackout) sendBpm({ force: true })
    },

    setDisabled(key, disabled) {
      if (disabled) state.disabled.add(key)
      else state.disabled.delete(key)
      if (state.running) applySequences()
    },

    setDropDetection(enabled) {
      state.dropDetection = Boolean(enabled)
      if (!enabled) dropDetector.reset()
      if (state.running && !state.blackout) applySequences()
    },

    setFrozen(frozen) {
      state.frozen = Boolean(frozen)
    },

    setBlackout(on) {
      const next = Boolean(on)
      if (next === state.blackout) return
      if (next) {
        state.blackout = true
        if (hitTimer) { clearTimer(hitTimer); hitTimer = null }
        for (const key of ['hit', 'pulse', 'circle', 'pan', 'tilt', 'base']) {
          setSequence(key, false, { force: true })
        }
        const looks = sequenceNumber('looks')
        emit('off:looks', looks == null ? '' : sequenceOff(looks))
        emit('blackout', '')
      } else {
        state.blackout = false
        emit('restore', '')
        this.resync()
      }
      onEvent({ type: 'blackout', on: next })
    },

    getState() {
      return {
        running: state.running,
        genre: state.genre,
        lockedGenre: state.lockedGenre,
        variant: state.variant,
        bpm: effectiveBpm(),
        moverMode: state.moverMode,
        active: { ...state.active },
        blackout: state.blackout,
        frozen: state.frozen,
        inDrop: inDrop(),
        section: state.section,
        buildProgress: state.buildProgress,
        confidence: state.sectionConfidence,
      }
    },
  }
}

/** Every action the engine can emit, with the command it sends by default. */
export function listActions(plan) {
  if (!plan) return []
  const rows = []
  const seq = plan.sequences
  for (const genre of GENRES) {
    for (let variant = 0; variant < plan.variants; variant++) {
      rows.push({
        id: `look:${genre}:${variant + 1}`,
        label: `${getProfile(genre).label} — look ${variant + 1}`,
        command: seq.looks == null ? '' : gotoCue(seq.looks, lookCue(genre, variant), getProfile(genre).transitionTime),
        group: 'Looks',
      })
    }
  }
  const sequenceLabels = {
    base: 'Base intensity', pulse: 'Dimmer pulse', circle: 'Movers: circle',
    pan: 'Movers: pan', tilt: 'Movers: tilt', hit: 'Drop flash',
  }
  for (const [key, label] of Object.entries(sequenceLabels)) {
    rows.push({ id: `on:${key}`, label: `${label} on`, command: seq[key] == null ? '' : sequenceOn(seq[key]), group: 'Effects' })
    rows.push({ id: `off:${key}`, label: `${label} off`, command: seq[key] == null ? '' : sequenceOff(seq[key]), group: 'Effects' })
  }
  rows.push(
    { id: 'bpm', label: 'Beat tempo ({bpm})', command: speedMasterBpm(plan.speedMasters.beat, 128).replace('128', '{bpm}'), group: 'Tempo' },
    { id: 'bpm:move', label: 'Movement tempo ({bpm})', command: speedMasterBpm(plan.speedMasters.move, 16).replace('16', '{bpm}'), group: 'Tempo' },
    { id: 'drop', label: 'Extra command on a drop', command: '', group: 'Moments' },
    { id: 'sectionChanged', label: 'Extra command on a section change ({section})', command: '', group: 'Moments' },
    { id: 'buildProgress', label: 'Extra command as a build rises ({progress}, 0 to 1)', command: '', group: 'Moments' },
    { id: 'off:looks', label: 'Looks off (blackout)', command: seq.looks == null ? '' : sequenceOff(seq.looks), group: 'Moments' },
    { id: 'blackout', label: 'Extra command on blackout', command: '', group: 'Moments' },
    { id: 'restore', label: 'Extra command when blackout ends', command: '', group: 'Moments' },
  )
  return rows
}
