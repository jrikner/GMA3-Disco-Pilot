import { calibrateLayers, normalizeCalibration } from './calibration.js'
import { phraseLayers, phraseProgram } from './phraseLighting.js'
import { phraseEvidence } from './night.js'
/**
 * Lighting engine — turns "what the music is doing" into console commands.
 *
 * Pure logic: the clock, the timers and the command sender are injected, so the
 * whole show can be replayed in a test without audio, a window or a console.
 *
 * A song keeps its palette and form across sections. The section controls
 * intensity, and section changes and trusted phrase starts vary MAtricks.
 * Only changed layer commands are sent between resyncs.
 */

import { getProfile } from '../profiles/genreProfiles.js'
import { QUIET_LEVEL, QUIET_TO_BREAKDOWN_MS, createSectionDetector } from '../audio/sectionDetector.js'
import {
  GENRES, gotoCue, sequenceLevel, sequenceOff, sequenceOn, sequenceTemp, speedMasterBpm,
} from '../ma3/commands.js'
import {
  BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MATRICKS_POOL, MOVEMENT_POOL, STROBE,
  chooseSongIdentity, effectCue, nextMatricks, poolCue, sectionRow, sectionState,
} from './looks.js'
import { RESTRAINT, initialRestraint, decideRestraint } from './restraint.js'
import { createSongChangeDetector } from './songChange.js'

// Which genres fire the hit on an automatic drop. Every genre tracks sections.
const DROP_GENRES = { edm: true, techno: true, pop: true, rock: true, hiphop: true, eighties: false, latin: false, corporate: false }
const DROP_GENRE_DEFAULT = false // a genre missing from the table
const DROP_DEDUPE_BEATS = 8 // a manual drop and the detector's: one hit per this many beats
const BUILD_PROGRESS_MS = 250 // buildProgress goes out at most 4 times a second
const BPM_MIN_INTERVAL_MS = 500
const BPM_CHANGE_MIN = 2 // BPM of change worth telling the console about
const BPM_HOLD_MS = 5000 // small changes are sent at most this often
const BPM_JUMP = 8 // a change this big is a new track: send it at once
const BPM_WINDOW_MS = 2000 // the tempo sent is the median of this much detector output
const BPM_RESYNC_MS = 15000
const BPM_OCTAVE_HOLD_MS = 8000 // Classic and Band accept a sustained half/double after this long
const DJ_AUDIO_GAP_MS = 8000 // forget the beat division when recent audio evidence disappears
const octaveRatio = (bpm, base) => base > 0 && [0.5, 2].find(r => Math.abs(bpm / (base * r) - 1) < 0.04)
// ponytail: the section detector's groove bar, reused. Pink noise peaks near 0.1, music runs 0.14 to 0.41
// (median per reviewed track), so frames below it keep the last tempo. Tune with real low-confidence tracks.
const BPM_MIN_CONFIDENCE = 0.15
// An unsure tempo is taken anyway when it is a big jump from the tempo sent (BPM_JUMP; half or double
// counts as the same tempo) and the unsure readings agree within UNSURE_AGREE_BPM for UNSURE_JUMP_HOLD_MS:
// a new song whose intro the tracker is unsure of. Pink noise also holds one reading that long (144 for
// 17 s), so onsets must be present too: at least UNSURE_MIN_ONSETS in the last UNSURE_JUMP_HOLD_MS. Pink noise
// gives at most 5 in any 6 s; real music's unsure stretches had 6 or more 5% to 74% of the time (tuning set),
// while their beatLockStrength almost never reached a level noise does not. ponytail: one above noise's most.
const UNSURE_JUMP_HOLD_MS = 6000
const UNSURE_AGREE_BPM = 2
const UNSURE_MIN_ONSETS = 6
const DROP_PULSE_BEATS = 16
// The drum detector needs about four hits, so a build without drums proves its drop up to a bar late.
const DROP_WAIT_BEATS = 4
const ARMED_DROP_BARS = 16
// Downbeat: how much before the next "1" the restart leaves, for the send queue, the network and the desk.
// ponytail: estimated, never measured on a console. Raise it if effects land late, lower it if early.
const DOWNBEAT_LEAD_MS = 60
const HIT_MIN_MS = 180
// ponytail: a running strobe is re-checked at the frame rate by its own timer; an exact deadline timer if this ever costs
const STROBE_CHECK_MS = 100
// ponytail: guessed, not tuned. The bar tracker's downbeat confidence (0.25 is chance) above which
// look changes wait for a phrase start; the tracker is at chance on real music so far.
const DOWNBEAT_CONFIDENT = 0.6
const PHRASE_SLACK_BEATS = 4 // a phrase start this close to the end of the hold may take the change
// ponytail: a detector flapping between build and breakdown would change the look every frame; one
// bar between section-driven changes. Drop it once the section detector holds its sections.
const SECTION_LOOK_MIN_BARS = 1
// One real track can trip several song signals (the tempo jumps, then the genre detector catches
// up): after a new song identity, automatic song changes wait this long. Next Look always works.
const SONG_SETTLE_MS = 20000
export const SPEED_MASTER_MAX_BPM = 225 // speed masters accept 0–225 BPM (commands.js)
// The owner's rule: silent, or far below the song's running level (QUIET_LEVEL), for QUIET_TO_BREAKDOWN_MS
// is a breakdown. ponytail: the running level is a slow EMA of rms (~20 s), so a whole song 20 dB quieter
// than the last reads as quiet until the EMA catches up (about a minute); a per-song reference if that bites.
const LEVEL_EMA = 0.005 // per frame

/** bpm × rate, halving the rate until it fits on a speed master, so a fast rate stays on the beat. */
export function fitRate(bpm, rate) {
  let r = rate
  while (r > 1 && bpm * r > SPEED_MASTER_MAX_BPM) r /= 2
  return bpm * r
}

/** How many beats a look holds before the next MAtricks variant. */
export function lookHoldBeats(profile) {
  if (profile.phasers?.colorChase) return 16
  if (profile.movementSpeed <= 0.1) return 128
  return 32
}

import { DEFAULT_PERFORMANCE, mergePerformance, shapeLayers, energyFactor } from './performance.js'

export function createLightingEngine({
  onShutdown = () => {},
  send,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  onEvent = () => {},
  createSections = createSectionDetector, // injectable so a test can script the sections

} = {}) {
  let plan = null
  let fallbackGenre = 'edm'

  // Drops come from the section detector (and the Drop button) only. The old drop detector could not tell
  // a drop out of a build, so it would have been unconfirmed: below the hit threshold, nothing to do.
  const songDetector = createSongChangeDetector()
  let sectionDetector = null // one per song: made on the first non-silent frame, dropped on stop and after silence

  const initialState = () => ({
    listening: false,
    white: false,
    phase: null,
    hold: false,
    eventId: 0,
    restraint: initialRestraint(),
    restraintReason: '',
    dropAllowed: false,
    downbeatAt: null, // the next "1" the running effects restart on
    skippedDrop: null, // { at, reason }: the last drop that passed without flash or strobe
    armedDropUntil: null, // the operator expects a drop before this
    dropWaitUntil: null, // a detected drop waiting for its drums
    softDrop: false,
    strobeUntil: 0,
    lastMovementAt: null,
    exposure: { white: 0, hit: 0, strobe: 0 },
    exposureStart: {},
    performance: DEFAULT_PERFORMANCE,
    program: null, alternateFor: null, colourChoice: null,
    calibration: null,
    held: {},
    recent: [],
    linkBpm: null,
    lastSourceSent: null,
    linkBeatId: null,
    beatInBar: null,
    linkBeats: 0,
    running: false,
    genre: null, // genre currently on stage
    lockedGenre: null,
    lastLookAt: 0,
    bpm: 120,
    rawAudioBpm: null,
    djAudioAt: null,
    octaveAdjusted: false,
    manualBpm: null,
    lastBpmSent: null,
    lastMoveBpmSent: null,
    lastBpmSentAt: 0,
    octaveSince: null, // when the tempo first read as half or double the one sent
    active: {}, // sequence key → on?
    disabled: new Set(),
    blackout: false,
    frozen: false,
    dropUntil: 0, // the pulse of a manual drop
    lastDropAt: -Infinity,
    dropDetection: true,
    section: null, // verse | build | drop | breakdown; null while stopped or silent
    dropConfirmed: false, // the detector's drop fired from a build: only then the full drop
    dropStrength: 0,
    buildProgress: 0,
    sectionConfidence: 0,
    lastBuildProgressAt: -Infinity,
    lastPhraseStartMs: null,
    // layered looks
    identity: null, // { genre, colour, position, movement, dimmer } held for the song
    matricks: MATRICKS_POOL[0].id,
    sectionSince: 0, // when the detector's section began
    buildPeak: 0, // buildProgress only rises within a build
    layerSection: undefined, // the section the layers were last shaped for
    layerSent: {}, // layer key → what was last sent for it
    masters: {}, // effect layer → the master level last sent (0 after a fade out, which also switches it off)
    temps: {}, // layer → the temp fader level last sent (the movement size; 0 stops it)
    layers: null, // the last section state
    rates: { beat: 1, move: 1 },
    songAt: -Infinity,
    songCorrected: false,
    previousIdentity: null,
    shownMatricks: {}, // effect layer → the variant it last ran with
    drops: 0, // drops in this song so far: verses step up after the first
    silent: false, // the last frame was silent
    quietSince: null, // the first frame of the current silent or far-below-level stretch
    level: 0, // the song's running level (rms)
  })
  const edits = {}
  function edited(k) { edits[k]=(edits[k]||0)+1 }
  let state = initialState()
  const policy = () => RESTRAINT[state.performance.restraint]
  const restrained = () => state.performance.restraint !== 'off'
  let hitTimer = null
  let strobeTimer = null // ends a running strobe at its bars without frames (Freeze, a lost input)
  let bpmWindow = [] // [{ t, bpm }] of recent non-silent frames
  let unsure = null // { since, lo, hi, values } the run of agreeing unsure readings
  let onsets = [] // times of the onsets in the last UNSURE_JUMP_HOLD_MS

  // ── Output ──────────────────────────────────────────────────────────────────

  function emit(action, command, until) {
    if (!plan || state.listening || !command) return
    send?.(command, action, until)
  }

  function sequenceNumber(key) {
    return plan?.sequences?.[key] ?? null
  }

  // Elapsed logical exposure only. Never infer physical state from OSC.
  function exposure(key, on) {
    if (on) state.exposureStart[key] ??= now()
    else if (state.exposureStart[key] != null) {
      state.exposure[key] += now() - state.exposureStart[key]
      delete state.exposureStart[key]
    }
  }

  function whiteLatch(on) {
    if (state.white === on) return
    exposure('white', on)
    state.white = on
    if (on) state.program = null
    onEvent({ type: 'white', on })
  }

  function cancelHit() {
    whiteLatch(false)
    if (hitTimer != null) clearTimer(hitTimer)
    hitTimer = null
  }

  function setSequence(key, on, { force = false, blackout = false, until } = {}) {
    // Blackout suspends manual white. Stop, disarm and mute still release it.
    if (key === 'hit' && !on) {
      if (blackout && state.white) exposure('white', false)
      else cancelHit()
    }
    const number = sequenceNumber(key)
    if (number == null) return
    if (!force && Boolean(state.active[key]) === on) return
    state.active[key] = on
    const slowed = state.strobeSlowed
    const beat = () => plan.speedMasters && emit('bpm', speedMasterBpm(plan.speedMasters.beat, beatMaster(state.lastBpmSent ?? effectiveBpm() ?? 120)))
    // Slow the master before the strobe starts, and give it back after the strobe is off.
    if (key === 'strobe' && on && state.performance.strobeHz) beat()
    emit(`${on ? 'on' : 'off'}:${key}`, on ? sequenceOn(number) : sequenceOff(number), on && key === 'strobe' ? state.strobeUntil : until)
    if (key === 'strobe') {
      exposure('strobe', on)
      if (!on && state.layers) state.layers.strobe = false
      watchStrobe()
      if (!on && slowed && !blackout) beat()
    }
    if (key === 'hit' && !on) exposure('hit', false)
    if (on && (key === 'hit' || key === 'strobe')) { state.lastDropFiredAt = now(); state.skippedDrop = null }
  }

  /** While the strobe runs, check its bars on a timer: frames may stop (Freeze holds them, an input may vanish). */
  function watchStrobe() {
    if (!state.active.strobe) { if (strobeTimer != null) clearTimer(strobeTimer); strobeTimer = null; return }
    if (strobeTimer != null) return
    strobeTimer = setTimer(() => {
      strobeTimer = null
      if (!state.running || state.blackout || !plan) return
      strobeDue()
      watchStrobe()
    }, Math.min(STROBE_CHECK_MS, Math.max(0, state.strobeUntil - now())))
  }

  function markLook() {
    state.lastLookAt = now()
    state.linkBeats = 0
  }

  /**
   * The beat master's BPM. The strobe runs on it too, so with a flash limit it is halved while the strobe runs until
   * the strobe fits. The strobe stays on the beat, and lies above the dimmer effects that slow down with it.
   */
  function beatMaster(bpm) {
    let beat = Math.round(fitRate(bpm, state.rates.beat))
    const { strobeHz } = state.performance
    state.strobeSlowed = false
    while (strobeHz && state.active.strobe && beat / 60 / STROBE.measure > strobeHz && beat > 1) { beat /= 2; state.strobeSlowed = true }
    return Math.max(1, Math.round(beat * 10) / 10)
  }

  function sendBpm({ force = false } = {}) {
    // Rehearsal can run while the speed master assignments are incomplete.
    if (!plan?.speedMasters || Number(plan.speedMasters.beat) === Number(plan.speedMasters.move)) return
    const profile = getProfile(state.genre || fallbackGenre)
    let bpm = effectiveBpm()
    if (!Number.isFinite(bpm) || bpm <= 0) return
    const t = now()
    // Detectors flip between a tempo and its half or double (128 and 64): that is the same
    // music, so hold the tempo sent unless the other reading lasts. Also when a layer's rate
    // change forces a send; a tapped tempo is never held.
    let held = false
    const last = state.lastBpmSent
    const source = tempoSource()
    const octave = state.performance.type !== 'dj' && source === 'audio' &&
      state.lastSourceSent !== 'link' && octaveRatio(bpm, last)
    if (!octave) state.octaveSince = null
    else {
      state.octaveSince ??= t
      if (t - state.octaveSince < BPM_OCTAVE_HOLD_MS) { bpm = last; held = true }
    }
    if (!force) {
      const change = state.lastBpmSent == null ? Infinity : Math.abs(bpm - state.lastBpmSent)
      const since = t - state.lastBpmSentAt
      const changed = source !== state.lastSourceSent || (source === 'link' && change >= 0.1)
        || change >= BPM_JUMP || (change >= BPM_CHANGE_MIN && since >= BPM_HOLD_MS)
      const due = since >= BPM_RESYNC_MS
      if (!changed && !due) return
      if (since < BPM_MIN_INTERVAL_MS) return
    }
    const rates = state.rates
    const beat = beatMaster(bpm)
    // layers: one movement master beat per bar, so the section table's rates mean the same bars in every genre
    const move = Math.round(fitRate(bpm / 4, rates.move) * 10) / 10
    if (profile.bpmTracking !== false || source === 'link' || force) {
      emit('bpm', speedMasterBpm(plan.speedMasters.beat, beat))
    }
    if (force || move !== state.lastMoveBpmSent) {
      emit('bpm:move', speedMasterBpm(plan.speedMasters.move, move))
    }
    state.lastSourceSent = source
    state.lastBpmSent = bpm
    if (!held) state.octaveSince = null
    state.lastMoveBpmSent = move
    state.lastBpmSentAt = t
  }

  // Keep the DJ beat division through a continuous mix. Fold the median
  // before section timing and master rates so both follow gradual pitch drift.
  // Taps, deck tempo, the startup fallback and forced sends never seed it.
  function acceptAudioTempo(median, t) {
    const dj = state.performance.type === 'dj'
    const age = state.djAudioAt == null ? Infinity : t - state.djAudioAt
    const ratio = dj && age >= 0 && age <= DJ_AUDIO_GAP_MS && octaveRatio(median, state.bpm)
    state.bpm = ratio ? median / ratio : median
    state.octaveAdjusted = Boolean(ratio)
    state.djAudioAt = dj ? t : null
  }

  /** An unsure reading: taken only at the end of a run that agrees, has onsets and jumps far enough. */
  function unsureTempo(frame, t) {
    const bpm = frame.bpm
    // A continuous breakdown may lose confidence while still reporting
    // the same pulse. Preserve an existing DJ reference without retuning it.
    if (state.djAudioAt != null && t >= state.djAudioAt && t - state.djAudioAt <= DJ_AUDIO_GAP_MS &&
        (Math.abs(bpm / state.bpm - 1) < 0.04 || octaveRatio(bpm, state.bpm))) {
      state.djAudioAt = t
    }
    if (!unsure || Math.max(unsure.hi, bpm) - Math.min(unsure.lo, bpm) > UNSURE_AGREE_BPM) unsure = { since: t, lo: bpm, hi: bpm, values: [] }
    unsure.lo = Math.min(unsure.lo, bpm)
    unsure.hi = Math.max(unsure.hi, bpm)
    unsure.values.push(bpm)
    if (unsure.values.length > 64) unsure.values.shift()
    const last = state.lastSourceSent === 'link' ? state.bpm : state.lastBpmSent ?? state.bpm
    const jump = Math.min(...[1, 0.5, 2].map((r) => Math.abs(bpm - last * r))) >= BPM_JUMP
    if (!jump || t - unsure.since < UNSURE_JUMP_HOLD_MS || onsets.length < UNSURE_MIN_ONSETS) return
    const sorted = [...unsure.values].sort((a, b) => a - b)
    const median = sorted[Math.floor((sorted.length - 1) / 2)]
    acceptAudioTempo(median, t)
    bpmWindow = [{ t, bpm: median }]
    unsure = null
  }

  // The MAtricks variants the show was built with (library size: full or compact).
  const built = () => Object.keys(plan?.matricks || {})
  const nextVariant = () => nextMatricks(state.matricks, random, Object.values(state.shownMatricks), built())

  // Stop every layer and clear pending fader raises on blackout and resync.
  function sendDark() {
    onShutdown()
    state.layerSent = {}
    // Base first: it holds the dimmers at full, so dropping an effect above it first would flash the rig.
    for (const key of ['base', 'hit', 'strobe', 'beam', 'dimmer', 'movement', 'position', 'colour']) {
      setSequence(key, false, { force: true, blackout: true })
    }
    // A master still fading up could start its sequence again after the Off: set it to 0 at once. Read back
    // on onPC 2.5.1.1: Off then master 0 stopped a rising fade for good and the next Goto ran at 0 (master 0
    // then Off left the master at 100). The movement's temp fader likewise.
    const dimmer = sequenceNumber('dimmer')
    state.masters.dimmer = 0
    emit('level:dimmer', dimmer == null ? '' : sequenceLevel(dimmer, 0))
    const movement = sequenceNumber('movement')
    state.temps.movement = 0
    emit('size:movement', movement == null ? '' : sequenceTemp(movement, 0))
  }

  function effectiveBpm() {
    return state.manualBpm ?? state.linkBpm ?? state.bpm
  }

  function tempoSource() {
    return state.manualBpm != null ? 'manual' : state.linkBpm != null ? 'link' : 'audio'
  }

  function beatMs() {
    return 60000 / Math.max(40, effectiveBpm() || 120)
  }

  // ── Phasers ─────────────────────────────────────────────────────────────────

  function dropActs() {
    return state.dropDetection && (DROP_GENRES[state.genre] ?? DROP_GENRE_DEFAULT)
  }

  function inDrop() {
    return (state.section === 'drop' && state.dropAllowed && dropActs()) || now() < state.dropUntil
  }

  function resetSections() {
    sectionDetector = null
    state.dropAllowed = false
    state.softDrop = false
    state.section = null
    state.dropConfirmed = false
    state.dropStrength = 0
    state.buildProgress = 0
    state.sectionConfidence = 0
  }

  // ── Layered looks ───────────────────────────────────────────────────────────

  /** reason: 'start' | 'manual' (Next Look, a genre lock) always; 'tempo' | 'silence' | 'genre' settle. */
  function newSong(reason) {
    const genre = state.genre || fallbackGenre
    let previous = state.identity
    // A withdrawn Rock verdict must also retire its palette and movement family.
    const leavingRock = state.identity?.genre === 'rock' && genre === 'corporate'
    if (!leavingRock && reason !== 'manual' && reason !== 'start' && state.identity && now() - state.songAt < SONG_SETTLE_MS) {
      // Inside the settle time only one correction: the genre detector naming this song's real genre.
      if (reason !== 'genre' || state.songCorrected || state.identity.genre === genre) return
      state.songCorrected = true
      previous = state.previousIdentity // still never the song before
    } else {
      state.songAt = now()
      state.songCorrected = false
      state.previousIdentity = state.identity
    }
    const profile = getProfile(genre)
    const { energy, avoidRepeats } = state.performance
    if (state.identity) state.recent = [state.identity, ...state.recent.slice(0, 2)]
    state.identity = chooseSongIdentity(genre, Math.min(1, (profile.movementSpeed ?? 0.5) * energyFactor(energy)), previous, random, {
      positions: plan?.positions ?? 0, size: profile.effectSize ?? 1, beams: plan?.beams ?? null,
      recent: avoidRepeats ? state.recent : [], colourSignatures: avoidRepeats ? plan?.colourSignatures : undefined,
    })
    if (plan?.wada) {
      const keys = [1,2,3].map(n => genre + '-' + n).filter(id => plan.wada[id] && id !== previous?.colour && (!previous || plan.colourSignatures?.[id]!==plan.colourSignatures?.[previous.colour]))
      if (keys.length) state.identity.colour = keys[Math.min(keys.length-1, Math.floor(random()*keys.length))]
    }
    for (const key of ['colour', 'position']) {
      if (state.held[key]) state.identity[key] = state.held[key].value
    }
    state.matricks = nextVariant()
    state.drops = 0
    onEvent({ type: 'song', reason, identity: state.identity })
  }

  /** The section the layers follow: a manual drop holds 'drop' for its pulse. */
  function currentSection() {
    if (now() < state.dropUntil) return { section: 'drop', since: state.lastDropAt }
    // Keep detector history independent. Only an accepted audio or manual
    // peak can supersede the phrase picture with the drop row.
    if (state.program && !state.program.audio && !(state.section === 'drop' && state.dropAllowed && state.dropDetection)) {
      return { section: state.program.section, since: state.sectionSince }
    }
    // The operator's drop switch off: the detector's drop is played as a verse (no drop row, no strobe).
    if (state.section === 'drop' && (!state.dropDetection || (!state.dropAllowed && !state.softDrop))) return { section: 'verse', since: state.sectionSince }
    // An unconfirmed drop is a strong verse: the genre's most intense verse row, no strobe, not counted as a drop.
    if (state.section === 'drop' && state.softDrop) return { section: 'verse', strong: true, since: state.sectionSince }
    return { section: state.section, since: state.sectionSince }
  }

  /** Send the layer commands that differ from what was sent; `force` sends them all. */
  function applyLayers({ force = false, fade = null, startStrobe = false, manual = false, restart = false } = {}) {
    if (!plan || state.blackout || !state.running) return
    if (!state.identity) newSong('start')
    const seq = plan.sequences
    const holding = Boolean(state.hold && state.layers && !manual)
    const { section, since, strong } = currentSection()
    const key = strong ? 'verse:strong' : section
    const entering = !holding && key !== state.layerSection
    if (entering) {
      // MAtricks is the variation inside a song: a new section gets a new variant
      // (at most once a bar, against a detector that flaps between sections)
      if ((!state.program || (state.program.audio && !state.program.recalled)) && state.layerSection !== undefined && canVary()) {
        state.matricks = nextVariant()
        markLook()
      }
      state.layerSection = key
      if (section === 'drop') state.drops += 1
    }
    const genre = state.genre || fallbackGenre
    const peak = state.program?.progress ?? state.buildPeak
    const verses = strong || state.program?.accent ? Infinity : state.drops
    const s = holding ? { ...state.layers } : sectionState(state.identity, genre, section, peak, (now() - since) / (4 * beatMs()), verses, { unsure: strong })
    if (!holding) phraseLayers(s, state.program, section, plan)
    if (!holding && section !== 'breakdown') calibrateLayers(s, state.calibration, plan)
    const variants = holding ? { movement: state.matricks, dimmer: state.matricks, ...state.shownMatricks } : shapeLayers(s, section, state, now(), built())
    const { fades } = state.performance
    if (!holding && state.colourChoice && plan.wada?.[state.colourChoice] && !state.performance.locks.colour) {
      s.colour = state.colourChoice
    }
    state.layers = s

    const layer = (key, on, action, command) => {
      const sig = on ? (key==='colour' && plan.wada ? plan.colourSignatures?.[s.colour] || action : action) : 'off' // a different fade alone is not a change
      if (!force && state.layerSent[key] === sig) return
      state.layerSent[key] = sig
      state.active[key] = on
      if (on) emit(action, command)
      else {
        // The Off drops a master raise still queued (sendQueue.js): send the master again with the next Goto.
        delete state.masters[key]
        emit(`off:${key}`, seq[key] == null ? '' : sequenceOff(seq[key]))
      }
    }
    // An effect layer's master (FaderMaster, read back on onPC 2.5.1.1): always after the layer's Goto,
    // since raising the master of a sequence that is off starts it at cue 1.
    const master = (key, level, fadeSeconds) => {
      if (!force && state.masters[key] === level) return
      state.masters[key] = level
      emit(`level:${key}`, seq[key] == null ? '' : sequenceLevel(seq[key], level, fadeSeconds))
    }
    // Into a breakdown an effect layer fades out by its master (at 0 the sequence switches itself off;
    // `Off Sequence n Fade t` does not fade). Elsewhere it goes off at once.
    const off = (key) => {
      if (!(entering && section === 'breakdown' && state.active[key])) { layer(key, false); return }
      state.layerSent[key] = 'off'
      state.active[key] = false
      state.masters[key] = 0
      emit(`off:${key}`, seq[key] == null ? '' : sequenceLevel(seq[key], 0, seconds(fades.breakdown)))
    }
    const goto = (key, cue, fadeSeconds) => (seq[key] == null || cue == null ? '' : gotoCue(seq[key], cue, fadeSeconds))
    const allowed = (key) => !state.disabled.has(key)
    const seconds = (beats) => Math.round((beats * beatMs()) / 100) / 10
    // onto a drop: a snap; into a breakdown: a slower fade down; otherwise a short crossfade
    const transition = entering && (section === 'drop' || section === 'breakdown') ? fades[section] : null
    const movementFade = restart ? 0 : seconds(transition ?? fades.movement)
    const dimmerFade = restart ? 0 : seconds(transition ?? fades.dimmer)
    // The same cues again from their start. grandMA3 restarts a running phaser on Goto.
    if (restart) for (const key of ['dimmer', 'movement']) if (state.active[key]) state.layerSent[key] = null

    // Movement runs on its temp fader, whose level is its size (owner: temp 50 swings half as far). On onPC
    // 2.5.1.1 a temp above 0 started the sequence and 0 stopped it, so the temp alone switches it on and off;
    // a Goto drops the temp to 0, so a cue change is Goto, Off, temp (RestartMode "Current Cue", set by Build).
    const temp = (size, fadeSeconds) => {
      if (!force && state.temps.movement === size) return
      state.temps.movement = size
      emit('size:movement', seq.movement == null ? '' : sequenceTemp(seq.movement, size, fadeSeconds))
    }
    const movementOff = () => {
      if (!force && state.layerSent.movement === 'off') return
      state.layerSent.movement = 'off'
      state.active.movement = false
      // into a breakdown it fades out on the temp (at 0 it stops); elsewhere it goes off at once (Off sets the temp to 0)
      if (entering && section === 'breakdown') { temp(0, seconds(fades.breakdown)); return }
      state.temps.movement = 0
      delete state.masters.movement
      emit('off:movement',seq.movement == null ? '' : sequenceOff(seq.movement))
    }
    const movement = Boolean(s.movement) && allowed('movement')
    const dimmer = Boolean(s.dimmer) && allowed('dimmer')
    const beam = Boolean(s.beam) && allowed('beam') && (!plan.beams || plan.beams.includes(s.beam)) // only a look the plan built
    // Only the accepted edge can raise a strobe. Resync, unmute and
    // tempo changes may shorten an active lease but never renew it.
    const strobe = Boolean(s.strobe && allowed('strobe') && now() < state.strobeUntil && (startStrobe || state.active.strobe))
    s.strobe = strobe
    // Off first, so nothing new is overridden by what is about to go.
    if (!strobe) setSequence('strobe', false, { force })
    if (!movement) movementOff()
    if (!dimmer) off('dimmer')
    if (!beam) layer('beam', false)

    setSequence('base', true, { force })
    const colourFade = fades.colour === DEFAULT_PERFORMANCE.fades.colour && fade != null ? fade : seconds(fades.colour)
    layer('colour', true, `colour:${s.colour}`, goto('colour', poolCue(COLOUR_POOL, s.colour), colourFade))
    if (s.position != null) layer('position', true, `position:${s.position + 1}`, goto('position', s.position + 1, colourFade))
    if (movement) {
      state.shownMatricks.movement = variants.movement
      const action = `movement:${s.movement.form}:${variants.movement}`
      if (force || state.layerSent.movement !== action) {
        if (state.layerSent.movement !== action) state.lastMovementAt = now()
        state.layerSent.movement = action
        state.active.movement = true
        // A temp fade still running when the Goto came made the temp take the next cue instead (read back on
        // onPC 2.5.1.1); the temp to 0 first kept the cue asked for.
        if (state.temps.movement) emit('stop:movement', seq.movement == null ? '' : sequenceTemp(seq.movement, 0))
        emit(action, goto('movement', effectCue(MOVEMENT_POOL, s.movement.form, variants.movement)))
        // An older engine faded this master to 0; the sequence runs now, so raising it starts nothing.
        master('movement', 100, 0)
        emit('restart:movement', seq.movement == null ? '' : sequenceOff(seq.movement))
        state.temps.movement = 0
      }
      temp(s.movement.size, movementFade)
    }
    if (dimmer) {
      state.shownMatricks.dimmer = variants.dimmer
      layer('dimmer', true, `dimmer:${s.dimmer.effect}:${variants.dimmer}`, goto('dimmer', effectCue(DIMMER_POOL, s.dimmer.effect, variants.dimmer), dimmerFade))
      master('dimmer', s.dimmer.intensity, dimmerFade)
    }
    if (beam) layer('beam', true, `beam:${s.beam}`, goto('beam', poolCue(BEAM_POOL, s.beam), dimmerFade))
    const startStrobeNow = () => {
      if (!strobe) return
      setSequence('strobe', true)
      s.strobe = Boolean(state.active.strobe)
    }
    const { strobeHz } = state.performance
    if (!strobeHz) startStrobeNow()

    const rates = { beat: s.dimmer?.rate ?? 1, move: s.movement?.rate ?? 1 }
    // No tempo while the input is silent (a quiet breakdown): the new rate goes out with the first sound.
    if ((rates.beat !== state.rates.beat || rates.move !== state.rates.move) && !state.silent) {
      state.rates = rates
      if (!force) sendBpm({ force: true })
    }
    // With a flash limit it starts last: the final tempo is known and slowed by then.
    if (strobeHz) startStrobeNow()
  }

  // ── Genre / look ────────────────────────────────────────────────────────────

  function showGenre(genre, { fade, reason = 'genre' } = {}) {
    const target = GENRES.includes(genre) ? genre : fallbackGenre
    const changed = target !== state.genre
    state.genre = target
    if (state.blackout) { if (changed || !state.identity) newSong(reason); return changed }
    const profile = getProfile(target)
    if (changed || !state.identity) newSong(reason)
    applyLayers({ manual: reason === 'manual', fade: fade ?? profile.transitionTime })
    sendBpm({ force: changed })
    if (changed) onEvent({ type: 'genre', genre: target })
    return changed
  }

  function nextLook({ fade } = {}) {
    if (!state.running || !state.genre || state.blackout) return
    if (state.program) {
      state.alternateFor = state.program.load
      state.program = null
    }
    newSong('manual')
    applyLayers({ manual: true, fade: fade ?? Math.min(2, (beatMs() * 2) / 1000) })
    markLook()
  }

  const holdFactor = () => policy().hold * (state.performance.type === 'band' ? 2 : 1)

  function canVary() {
    if (state.hold) return false
    if (restrained()) {
      if (!(state.sectionConfidence >= policy().confidence)) return false
      if (state.section === 'drop' && !inDrop()) return false
    }
    return now() - state.lastLookAt >= SECTION_LOOK_MIN_BARS * 4 * holdFactor() * beatMs()
  }

  function skipDrop(reason) {
    state.skippedDrop = { at: now(), reason }
    // Restraint already reports its own decisions, once per reason.
    if (!restrained()) onEvent({ type: 'decision', reason: 'No drop effects · ' + reason })
  }

  function cancelDrop() {
    state.armedDropUntil = null
    state.dropWaitUntil = null
    state.dropAllowed = false
    state.dropUntil = 0
  }

  function canStart(key) {
    return !state.disabled.has(key) && sequenceNumber(key) != null
  }

  function triggerDrop({ auto = false } = {}) {
    if (!plan || state.blackout || !state.running) return
    if (state.listening || (auto && state.white)) return
    state.armedDropUntil = null
    state.dropWaitUntil = null
    const { restraint: level, noFlash, noStrobe } = state.performance
    const bandAuto = auto && state.performance.type === 'band'
    const phaseAllows = !bandAuto && state.performance.night[state.phase]?.effects !== false
    const decision = decideRestraint(state.restraint, {
      eventId: ++state.eventId, now: now(), level, manual: !auto,
      confirmed: !auto || state.dropConfirmed, strength: state.dropStrength,
      confidence: state.sectionConfidence, white: state.white, hold: state.hold,
      hit: (!auto || (phaseAllows && !noFlash)) && canStart('hit'),
      strobe: (!auto || (phaseAllows && !noStrobe)) && canStart('strobe')
        && sectionRow(state.genre || fallbackGenre, 'drop').strobeBars > 0,
      dedupeMs: DROP_DEDUPE_BEATS * beatMs(),
    })
    state.restraint = decision.next
    state.heldBack = decision.action === 'allow' ? '' : decision.reason
    if (auto) {
      state.dropAllowed = decision.action === 'allow'
      state.softDrop = decision.action === 'soften' || (!restrained() && !state.dropConfirmed && !state.hold)
      if (restrained() || state.hold) {
        if (state.restraintReason !== decision.reason) {
          onEvent({ type: 'decision', reason: decision.reason, action: decision.action, dominant: decision.dominant })
        }
        state.restraintReason = decision.reason
      } else if (decision.action === 'soften') onEvent({ type: 'decision', reason: decision.reason })
      if (!state.dropAllowed) {
        if (decision.hit) flashHit()
        return
      }
    }
    if (!auto && restrained()) state.restraintReason = decision.reason
    state.lastDropAt = now()
    if (!auto) state.dropUntil = now() + beatMs() * DROP_PULSE_BEATS
    onEvent({ type: 'drop', auto, bpm: Math.round(effectiveBpm()) })
    if (decision.hit && (!restrained() || hitTimer == null)) flashHit()
    if (!state.active.strobe) state.strobeUntil = now() + policy().strobeMs
    applyLayers({ startStrobe: decision.strobe, manual: !auto })
  }

  /** Switch the strobe off once its bars have run out, and change nothing else. */
  function strobeDue() {
    if (now() >= state.strobeUntil) { setSequence('strobe', false); return }
    if (!state.identity) return // a new plan dropped it (configure): the next applyLayers picks one and decides
    const { section, since, strong } = currentSection()
    const s = sectionState(state.identity, state.genre || fallbackGenre, section, state.buildPeak, (now() - since) / (4 * beatMs()), strong ? Infinity : state.drops, { unsure: strong })
    if (!s.strobe) {
      if (state.layers) state.layers.strobe = false
      setSequence('strobe', false)
    }
  }

  /** The hit: one full-intensity flash for a beat. */
  function flashHit() {
    if (!canStart('hit')) return false
    cancelHit()
    setSequence('hit', true, { force: true, until: now()+Math.max(HIT_MIN_MS, beatMs()) })
    if (!state.active.hit) return false
    exposure('hit', true)
    hitTimer = setTimer(() => {
      hitTimer = null
      setSequence('hit', false, { force: true })
    }, Math.max(HIT_MIN_MS, beatMs()))
    return true
  }

  let downbeatTimer = null
  function cancelDownbeat() {
    if (downbeatTimer != null) clearTimer(downbeatTimer)
    downbeatTimer = state.downbeatAt = null
  }

  /** Pressed on a "1": restart the running dimmer and movement effects on the next one, one bar later. */
  function downbeat() {
    cancelDownbeat()
    if (!plan || !state.running || state.blackout || state.listening) return false
    const wait = 4 * beatMs()
    state.downbeatAt = now() + wait
    downbeatTimer = setTimer(() => {
      cancelDownbeat()
      applyLayers({ restart: true })
      onEvent({ type: 'decision', reason: 'Effects restarted on the downbeat' })
    }, wait - DOWNBEAT_LEAD_MS)
    onEvent({ type: 'decision', reason: 'Downbeat set. Effects restart on the next 1.' })
    return true
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  return {
    /** @param {{ plan: object, fallbackGenre?: string }} config */
    configure(config = {}) {
      if (config.plan !== undefined && config.plan !== plan) {
        cancelDrop()
        // Off through the old plan's numbers: the new plan may number the strobe and hit differently.
        setSequence('strobe', false)
        if (!state.white || plan?.sequences?.hit !== config.plan?.sequences?.hit || config.plan?.mode !== 'layers') {
          setSequence('hit', false)
        }
        state.program = state.alternateFor = state.colourChoice = null
        state.calibration = null
        state.held = {}
        state.layers = null
        const oldWada = plan?.wada
        plan = config.plan?.mode === 'layers' ? config.plan : null
        // stop() keeps the song's choices across a Setup visit; a plan built another way may lack them
        // (a compact library after a full one): pick again what it did not build before anything is sent.
        const variants = built()
        if (variants.length && !variants.includes(state.matricks)) state.matricks = nextVariant()
        const id = state.identity
        if (id && (Boolean(oldWada) !== Boolean(plan?.wada) || (plan?.wada && !plan.wada[id.colour]) ||
          (id.position != null && id.position >= (plan?.positions ?? 0)) || (id.beam && plan?.beams && !plan.beams.includes(id.beam)))) state.identity = null
      }
      if (config.fallbackGenre && GENRES.includes(config.fallbackGenre)) {
        fallbackGenre = config.fallbackGenre
      }
    },

    /** Put the starting look on stage. Safe to call again: it re-sends everything. */
    start() {
      if (!state.running) markLook()
      state.running = true
      this.resync()
    },

    stop() {
      state.running = false
      cancelDownbeat()
      state.program = state.alternateFor = state.colourChoice = null
      cancelDrop()
      // The look stays on the console, but a strobe or flash has no end once its timer is gone.
      setSequence('strobe', false)
      setSequence('hit', false)
      if (hitTimer != null) { clearTimer(hitTimer); hitTimer = null }
      if (strobeTimer != null) { clearTimer(strobeTimer); strobeTimer = null }
      bpmWindow = []
      state.djAudioAt = null
      state.rawAudioBpm = null
      state.octaveAdjusted = false
      unsure = null
      onsets = []
      state.dropUntil = 0
      state.lastDropAt = -Infinity
      state.linkBpm = null
      state.linkBeatId = null
      state.beatInBar = null
      state.quietSince = null
      state.silent = false
      state.level = 0
      state.lastPhraseStartMs = null
      state.layerSection = undefined
      songDetector.reset()
      resetSections()
    },

    resetSession() {
      this.stop()
      state = initialState()
    },

    // The output owner must disarm first, including cleanup of dispatched effects.
    // Keep analysing frames and computing pictures silently. Leaving this mode
    // never sends anything. Only an explicit resync can restore the full picture.
    setListening(on) {
      const next = Boolean(on)
      if (state.listening === next) return
      state.listening = next
      state.program = null
      if (!next) return
      cancelDownbeat()
      cancelDrop()
      setSequence('hit', false)
      setSequence('strobe', false)
      state.strobeUntil = 0
      state.softDrop = false
      state.restraintReason = ''
      if (state.running && !state.frozen && !state.blackout) {
        applyLayers()
      }
    },

    setPhase(index) {
      state.phase = Number.isInteger(index) && state.performance.night[index] ? index : null
      applyLayers() // the operator's own changes go out during Freeze too: it pauses the music, not the desk
      onEvent({ type:'decision', reason: state.performance.night[state.phase]?.name ?? 'Night limits off' })
    },

    setCalibration(value) {
      state.calibration = plan ? normalizeCalibration(value) : null
      if (plan) applyLayers()
    },

    editVersions() { return {...edits} },
    setPerformance(patch) {
      for (const [k,v] of Object.entries(patch.trims||{})) if(v!==state.performance.trims[k]) edited(k)
      if ('energy' in patch && patch.energy!==state.performance.energy) edited('$energy')
      const updated = mergePerformance(state.performance, patch)
      for (const [key, locked] of Object.entries(updated.locks)) {
        if (!locked) delete state.held[key]
        else if (!state.performance.locks[key] && state.layers) {
          state.held[key] = { value: state.layers[key], variant: state.shownMatricks[key] ?? state.matricks }
        }
      }
      if (updated.restraint !== state.performance.restraint) state.restraintReason = ''
      if ((updated.type === 'dj') !== (state.performance.type === 'dj')) {
        state.program = null
        state.djAudioAt = null
        state.octaveAdjusted = false
        state.octaveSince = null
      }
      const changed = JSON.stringify(updated)!==JSON.stringify(state.performance)
      const limit = updated.strobeHz !== state.performance.strobeHz
      state.performance = updated
      applyLayers()
      if (limit && state.active.strobe) sendBpm({ force: true })
      if (changed) onEvent({type:"performance"})
      return updated
    },

    /** Re-assert the complete state — after a console restart or a lost packet. */
    resync() {
      if (!state.running) return
      // A console that comes back during blackout must stay dark.
      if (state.blackout) { sendDark(); return }
      const genre = state.lockedGenre ?? state.genre ?? fallbackGenre
      state.genre = GENRES.includes(genre) ? genre : fallbackGenre
      state.lastBpmSent = null
      state.lastMoveBpmSent = null
      applyLayers({ force: true })
      const restoreWhite = state.white && !state.listening && canStart('hit')
      setSequence('hit', restoreWhite, { force: true })
      if (restoreWhite) exposure('white', true)
      sendBpm({ force: true })
    },

    /** Detector output. Ignored while locked, frozen or stopped. */
    onGenre(genre) {
      if (!state.running || state.frozen || state.hold || state.lockedGenre) return false
      if (!GENRES.includes(genre)) return false // "unknown" holds the current look
      if (genre === state.genre) return false
      return showGenre(genre)
    },

    lockGenre(genre) {
      state.lockedGenre = GENRES.includes(genre) ? genre : null
      if (state.lockedGenre && state.running) showGenre(state.lockedGenre, { fade: 1, reason: 'manual' })
    },

    unlockGenre() {
      state.lockedGenre = null
    },

    /** Called ~10×/s with the BPM detector frame. */
    onFrame(input = {}) {
      if (!state.running) return
      // Freeze holds the look; a running strobe still ends at its bars by its own timer (watchStrobe), as the hit does.
      if (state.frozen) return
      const t = now()
      const linked = input.source === 'link' && Number.isFinite(input.bpm) && input.bpm > 0
      const frame = linked ? input.audioFrame ?? { ...input, bpm: undefined } : input
      const previousSource = tempoSource()
      state.linkBpm = linked ? input.bpm : null
      const source = tempoSource()
      if (previousSource !== source) onEvent({ type: 'decision', reason: source === 'link' ? 'DJ link acquired' : 'Audio tempo restored' })
      state.beatInBar = input.beatInBar ?? null
      const id = source === 'link' ? input.linkBeatId ?? state.beatInBar : null
      const freshBeat = id != null && id !== state.linkBeatId
      if (freshBeat) {
        if (state.linkBeatId == null) state.linkBeats = Math.floor((t - state.lastLookAt) / beatMs())
        else state.linkBeats++
      }
      state.linkBeatId = id
      state.silent = Boolean(frame.isSilent)
      state.rawAudioBpm = !state.silent && Number.isFinite(frame.bpm) && frame.bpm > 0 ? frame.bpm : null
      // Quiet from the first silent or far-below-level frame (the detector calls it silent only ~3 s in).
      const rms = Number.isFinite(frame.rms) ? frame.rms : null
      if (frame.isSilent || (rms != null && state.level > 0 && rms < QUIET_LEVEL * state.level)) state.quietSince ??= t
      else state.quietSince = null
      if (rms != null && !frame.isSilent) state.level = state.level ? state.level + LEVEL_EMA * (rms - state.level) : rms
      const quietLong = state.quietSince != null && t - state.quietSince >= QUIET_TO_BREAKDOWN_MS
      const lastProgram = state.program
      if (input.guidance && input.guidance.load !== state.alternateFor) state.alternateFor = null
      state.program = source === 'link' && !quietLong && !frame.isSilent
        ? phraseProgram(input.guidance, state, plan) : null
      if (state.program && (lastProgram?.name !== state.program.name || lastProgram.load !== state.program.load ||
          lastProgram.recalled !== state.program.recalled)) {
        onEvent({ type:'decision', reason:'DJ · ' + state.program.name + (state.program.recalled ? ' · Saved look' : '') })
      }
      if (frame.isSilent) {
        state.djAudioAt = null
        state.octaveAdjusted = false
        bpmWindow = []
        unsure = null
        onsets = []
        songDetector.update({ nowMs: t, isSilent: true })
        // Past the owner's limit: breakdown, and the sections start afresh (a new detector starts in breakdown).
        if (quietLong) {
          const was = state.section
          resetSections()
          state.level = 0 // the next sound sets the level anew
          state.section = 'breakdown'
          if (was !== 'breakdown') {
            state.sectionSince = t
            if (!state.blackout) {
              onEvent({ type: 'sectionChanged', section: 'breakdown', confidence: 0, reason: 'Sustained silence' })
              applyLayers()
            }
          } else if (!state.blackout) {
            // still quiet: a manual drop's pulse and strobe bars run out here too (diffs only, no tempo while silent)
            applyLayers()
          }
        }
        return
      }
      onsets = onsets.filter((x) => t - x < UNSURE_JUMP_HOLD_MS)
      if (frame.isOnset) onsets.push(t)
      if (frame.tempoConfidence === 0) unsure = null // nothing heard yet: 120 is only a placeholder, keep the speed
      else if (Number.isFinite(frame.bpm) && frame.bpm > 0 && (frame.tempoConfidence ?? 1) < BPM_MIN_CONFIDENCE) unsureTempo(frame, t)
      else if (Number.isFinite(frame.bpm) && frame.bpm > 0) {
        unsure = null
        // A median over a short window ignores wobble and one-frame outliers,
        // and still follows a real tempo change within about half the window.
        bpmWindow = bpmWindow.filter((x) => t - x.t < BPM_WINDOW_MS)
        bpmWindow.push({ t, bpm: frame.bpm })
        const sorted = bpmWindow.map((x) => x.bpm).sort((a, b) => a - b)
        acceptAudioTempo(sorted[Math.floor((sorted.length - 1) / 2)], t)
      }
      // When fewer than half the onset intervals fit the beat during a
      // breakdown or build, require more evidence to replace the palette.
      // Tempo tracking, including the speed masters, stays independent.
      const weakPulse = source === 'audio' && (state.section === 'breakdown' || state.section === 'build')
        && (frame.beatLockStrength ?? 1) < 0.5
      const song = songDetector.update({ nowMs: t, bpm: state.bpm, weakPulse })
      if (song.changed && !state.blackout && !state.hold) newSong(song.reason)

      if (state.armedDropUntil != null && t > state.armedDropUntil) {
        state.armedDropUntil = null
        onEvent({ type: 'decision', reason: `No drop within ${ARMED_DROP_BARS} bars. Arm it again.` })
      }
      sectionDetector ??= createSections() // no genre: a genre change mid-song keeps the section
      const detected = sectionDetector.update({ ...frame, expectDrop: state.armedDropUntil != null, bpm: state.manualBpm ?? state.bpm, nowMs: t })
      // Far below the level for too long: breakdown whatever the detector says, until the level returns.
      const section = quietLong && detected.section !== 'breakdown'
        ? { ...detected, section: 'breakdown', dropConfirmed: false, dropStrength: 0, buildProgress: 0 }
        : detected
      // the detector's own change, or the quiet rule starting or ending (a fresh detector after silence starts in breakdown too)
      const changed = section.section !== state.section && (state.section != null || detected.changed)
      if (changed) state.sectionSince = t
      state.section = section.section
      if (changed) {
        state.dropWaitUntil = null
        state.dropAllowed = false
        state.softDrop = false
      }
      state.dropConfirmed = section.dropConfirmed === true
      state.dropStrength = section.dropStrength ?? (state.dropConfirmed ? 1 : 0)
      state.buildProgress = section.buildProgress
      state.buildPeak = section.section === 'build' ? Math.max(changed ? 0 : state.buildPeak, section.buildProgress) : 0
      state.sectionConfidence = section.confidence

      if (state.blackout) return
      if (changed) {
        onEvent({ type: 'sectionChanged', section: section.section, confidence: section.confidence,
          reason: quietLong ? 'Sustained low level' : section.section !== 'drop' ? 'Audio section change'
            : state.dropConfirmed ? 'Drop confirmed after build' : 'Unconfirmed drop, holding verse effects' })
        if (section.section === 'drop' && state.armedDropUntil != null && !state.white) {
          // The operator asked for this one: it plays like a press on Drop, then holds as a confirmed drop.
          state.dropAllowed = true
          triggerDrop()
        } else if (section.section === 'drop' && !state.listening && (!state.program || (state.program.audio && !state.program.recalled) || state.dropConfirmed)) {
          if (dropActs() && frame.drums === false) {
            state.dropWaitUntil = t + DROP_WAIT_BEATS * beatMs()
            onEvent({type:'decision',reason:'Drop detected. Waiting for drums before flash and strobe.'})
          } else if (dropActs()) triggerDrop({ auto: true })
          else if (!restrained() && state.dropDetection && !state.hold) {
            state.dropAllowed = state.dropConfirmed
            state.softDrop = !state.dropConfirmed
          }
        }
        if (section.section === 'drop' && state.dropWaitUntil == null) {
          const { performance } = state
          if (state.lastDropFiredAt !== t && !state.listening) skipDrop(!state.dropDetection ? 'Automatic drops are switched off'
            : !dropActs() ? 'This genre plays without drops'
            : state.white ? 'All White was on' : state.hold ? 'The look was held'
            : performance.type === 'band' ? 'Band plays no automatic flash or strobe'
            : performance.night[state.phase]?.effects === false ? 'Off in this night phase'
            : !state.dropConfirmed ? 'Unconfirmed: no build was heard before it'
            : performance.noFlash && performance.noStrobe ? 'Automatic flash and strobe are off'
            : state.heldBack || 'Flash and strobe are muted or not in this show')
        }
      }
      if (section.missed) skipDrop(section.missed)
      if (state.dropWaitUntil != null) {
        if (t > state.dropWaitUntil) {
          state.dropWaitUntil = null
          state.skippedDrop = { at: t, reason: 'No drums within a bar of it' }
          onEvent({type:'decision',reason:'No percussion within a bar of the drop. Automatic flash and strobe suppressed.'})
        } else if (frame.drums === true && dropActs()) triggerDrop({ auto: true })
      }
      if (section.section === 'build' && t - state.lastBuildProgressAt >= BUILD_PROGRESS_MS) {
        state.lastBuildProgressAt = t
        const progress = Math.round(section.buildProgress * 100) / 100
        onEvent({ type: 'buildProgress', buildProgress: progress })
      }
      const profile = getProfile(state.genre || fallbackGenre)
      const phraseStarted = frame.phraseStartMs != null && frame.phraseStartMs !== state.lastPhraseStartMs
      state.lastPhraseStartMs = frame.phraseStartMs ?? null
      const trusted = (frame.downbeatConfidence ?? 0) > DOWNBEAT_CONFIDENT
      const hold = lookHoldBeats(profile) * holdFactor() * (state.performance.direction?.hold ?? 1)
      const held = (t - state.lastLookAt) / beatMs()
      const bars = state.performance.phrase
      const boundary = bars && phraseEvidence(frame)?.[bars] === 1 && frame.beatInBar === 1 &&
        frame.barStartMs != null && frame.barStartMs !== state.lastAudioBar
      state.lastAudioBar = frame.barStartMs
      const advance = bars ? boundary && previousSource === source && held >= hold - PHRASE_SLACK_BEATS : source === 'link'
        ? freshBeat && state.beatInBar === 1 && state.linkBeats >= hold
        : trusted && phraseStarted && held >= hold - PHRASE_SLACK_BEATS
      if (advance && (!state.program || (state.program.audio && !state.program.recalled)) && state.genre && !state.hold && (!restrained() || canVary())) {
        state.matricks = nextVariant()
        markLook()
        onEvent({ type: 'decision', reason: !bars && source === 'link' ? 'DJ downbeat after look hold'
          : trusted ? 'Trusted audio phrase' : 'Tempo hold elapsed' })
      }
      applyLayers()
      sendBpm()
    },

    /** Deck tempo while no audio arrives. Sections, drops and look changes still need audio. */
    onLinkTempo({ bpm, beatInBar = null, linkBeatId = null }) {
      if (!state.running || state.frozen || !(bpm > 0)) return
      if (state.linkBpm == null && state.manualBpm == null) onEvent({ type: 'decision', reason: 'DJ link acquired' })
      state.linkBpm = bpm
      state.linkBeatId = linkBeatId
      state.beatInBar = beatInBar
      if (!state.blackout) sendBpm()
    },

    nextLook,
    setColourChoice(id) {
      if (!plan?.wada || (id !== null && !Object.hasOwn(plan.wada, id))) return false
      if (state.hold || state.blackout || state.white || state.frozen || state.listening ||
          !state.running || state.performance.locks.colour) return false
      state.colourChoice = id
      applyLayers()
      return true
    },
    useSavedLook() { state.alternateFor = null },
    triggerDrop: () => triggerDrop(),
    downbeat,
    /** The next drop fires hit and strobe even when the detector is unsure. Once, within 16 bars. */
    armDrop() {
      const on = state.armedDropUntil == null
      if (on && (!plan || !state.running || state.blackout || state.listening)) return false
      state.armedDropUntil = on ? now() + ARMED_DROP_BARS * 4 * beatMs() : null
      onEvent({ type: 'decision', reason: on ? 'Next drop armed' : 'Next drop no longer armed' })
      return on
    },
    triggerAccent: () => !state.listening && state.running && !state.blackout && !state.white && hitTimer == null && flashHit(),

    setHold(on) {
      edited('$hold')
      if (state.hold && !on) state.restraintReason = ''
      if (on) state.program = null
      state.hold = Boolean(on)
    },

    /** Latch the full-white hit look (panic "all white"). */
    setHit(on) {
      if (!state.running || (on && (state.blackout || state.listening || !canStart('hit')))) return false
      if (state.blackout) { cancelHit(); return false }
      cancelHit()
      exposure('hit', false)
      setSequence('hit', Boolean(on), { force: true })
      whiteLatch(Boolean(on && state.active.hit))
      return state.white
    },

    // Transport loss is not a musical event. Drop stale timing even during
    // Freeze or a manual override, without dispatching from the DJ listener.
    clearLinkTiming() {
      state.program = null
      if (state.linkBpm == null) return
      state.linkBpm = null
      state.linkBeatId = null
      state.linkBeats = 0
      state.beatInBar = null
    },

    setManualBpm(bpm) {
      const next = Number.isFinite(bpm) && bpm > 0 ? bpm : null
      if (next === state.manualBpm) return
      state.manualBpm = next
      state.program = null
      if (state.running && !state.blackout) sendBpm({ force: true })
    },

    setDisabled(key, disabled) {
      if (disabled && key === 'hit') setSequence('hit', false)
      if (disabled) state.disabled.add(key)
      else state.disabled.delete(key)
      if (state.running) applyLayers()
    },

    setDropDetection(enabled) {
      state.dropDetection = Boolean(enabled)
      if (!enabled) state.program = null
      if (!enabled) state.dropAllowed = false
      if (state.running && !state.blackout) applyLayers()
    },

    setFrozen(frozen) {
      state.frozen = Boolean(frozen)
      if (frozen) state.program = null
      else applyLayers() // no audio frame may ever come to bring the look up to date
    },

    setBlackout(on) {
      const next = Boolean(on)
      if (next === state.blackout) return
      if (next) {
        state.blackout = true
        state.program = null
        cancelDownbeat()
        cancelDrop()
        if (hitTimer != null) { clearTimer(hitTimer); hitTimer = null }
        if (strobeTimer != null) { clearTimer(strobeTimer); strobeTimer = null }
        sendDark()
      } else {
        state.blackout = false
        this.resync()
      }
      onEvent({ type: 'blackout', on: next })
    },

    getState() {
      const time = now()
      return {
        listening: state.listening,
        phase: state.phase,
        performance: state.performance,
        effectiveTrims: state.effectiveTrims,
        tempoSource: tempoSource(),
        beatInBar: state.beatInBar,
        skippedDrop: state.skippedDrop,
        dropArmed: state.armedDropUntil != null && now() <= state.armedDropUntil,
        downbeatPending: state.downbeatAt != null,
        white: state.white,
        hold: state.hold,
        restraintReason: state.restraintReason,
        restraintStats: {
          ...state.restraint,
          lookAgeMs: time - state.lastLookAt,
          movementAgeMs: state.lastMovementAt == null ? null : time - state.lastMovementAt,
          recoveryMs: Math.max(0, policy().recoveryMs - (time - state.restraint.lastPeak)),
          exposureMs: Object.fromEntries(Object.entries(state.exposure).map(([key, ms]) =>
            [key, ms + (time - (state.exposureStart[key] ?? time))])),
        },
        running: state.running,
        genre: state.genre,
        lockedGenre: state.lockedGenre,
        bpm: effectiveBpm(),
        rawAudioBpm: state.rawAudioBpm,
        octaveAdjusted: tempoSource() === 'audio' && state.octaveAdjusted,
        // The tempo last sent to the console: the held value, steady while the detector wobbles.
        bpmSent: state.lastBpmSent == null ? null : Math.round(state.lastBpmSent),
        active: { ...state.active },
        blackout: state.blackout,
        frozen: state.frozen,
        inDrop: inDrop(),
        section: state.section,
        dropConfirmed: (state.section === 'drop' && state.dropAllowed) || now() < state.dropUntil, // a manual drop is confirmed
        buildProgress: state.buildProgress,
        confidence: state.sectionConfidence,
        identity: state.identity,
        matricks: state.matricks,
        layers: state.layers,
        program: state.program,
        colourChoice: state.colourChoice,
        shownMatricks: { ...state.shownMatricks },
      }
    },
  }
}

function listLayerActions(plan) {
  const seq = plan.sequences
  const rows = []
  const goto = (key, cue) => (seq[key] == null ? '' : gotoCue(seq[key], cue))
  COLOUR_POOL.forEach((entry, i) => rows.push({ id: `colour:${entry.id}`, label: `Colour: ${entry.label}`, command: seq.colour == null ? '' : gotoCue(seq.colour, i + 1).concat(' Fade {fade}'), group: 'Colour' }))
  for (let i = 0; i < (plan.positions || 0); i++) rows.push({ id: `position:${i + 1}`, label: `Position ${i + 1}`, command: goto('position', i + 1), group: 'Position' })
  for (const [key, pool, group] of [['movement', MOVEMENT_POOL, 'Movement'], ['dimmer', DIMMER_POOL, 'Dimmer effects']]) {
    for (const entry of pool) {
      for (const variant of MATRICKS_POOL.filter((v) => plan.matricks?.[v.id] != null)) {
        rows.push({ id: `${key}:${entry.id}:${variant.id}`, label: `${entry.label}, ${variant.label}`, command: goto(key, effectCue(pool, entry.id, variant.id)), group })
      }
    }
  }
  rows.push({ id: 'level:dimmer', label: 'Dimmer effect level ({level}, over {fade} s)', command: seq.dimmer == null ? '' : `FaderMaster Sequence ${seq.dimmer} At {level} Fade {fade}`, group: 'Dimmer effects' })
  rows.push({ id: 'level:movement', label: 'Movement master ({level})', command: seq.movement == null ? '' : `FaderMaster Sequence ${seq.movement} At {level} Fade {fade}`, group: 'Movement' })
  rows.push({ id: 'stop:movement', label: 'Movement temp fader to 0 before a new cue', command: seq.movement == null ? '' : `FaderTemp Sequence ${seq.movement} At 0`, group: 'Movement' })
  rows.push({ id: 'restart:movement', label: 'Movement off before its temp fader takes the new cue', command: seq.movement == null ? '' : sequenceOff(seq.movement), group: 'Movement' })
  rows.push({ id: 'size:movement', label: 'Movement size: temp fader ({size}, over {fade} s)', command: seq.movement == null ? '' : `FaderTemp Sequence ${seq.movement} At {size} Fade {fade}`, group: 'Movement' })
  BEAM_POOL.forEach((entry, i) => { if (!plan.beams || plan.beams.includes(entry.id)) rows.push({ id: `beam:${entry.id}`, label: `Beam: ${entry.label}`, command: goto('beam', i + 1), group: 'Beam' }) })
  const labels = { base: 'Base intensity', strobe: 'Strobe', hit: 'Drop flash' }
  for (const [key, label] of Object.entries(labels)) {
    rows.push({ id: `on:${key}`, label: `${label} on`, command: seq[key] == null ? '' : sequenceOn(seq[key]), group: 'Effects' })
  }
  const offLabels = { ...labels, colour: 'Colour', position: 'Position', movement: 'Movement', dimmer: 'Dimmer effect', beam: 'Beam' }
  for (const [key, label] of Object.entries(offLabels)) {
    rows.push({ id: `off:${key}`, label: `${label} off`, command: seq[key] == null ? '' : sequenceOff(seq[key]), group: 'Effects' })
  }
  return rows
}

/** Read-only command examples for the console drawer. */
export function listActions(plan) {
  if (plan?.mode !== 'layers') return []
  const rows = listLayerActions(plan)
  rows.push(
    { id: 'bpm', label: 'Beat tempo ({bpm})', command: speedMasterBpm(plan.speedMasters.beat, 128).replace('128', '{bpm}'), group: 'Tempo' },
    { id: 'bpm:move', label: 'Movement tempo ({bpm})', command: speedMasterBpm(plan.speedMasters.move, 16).replace('16', '{bpm}'), group: 'Tempo' },
  )
  return rows
}
