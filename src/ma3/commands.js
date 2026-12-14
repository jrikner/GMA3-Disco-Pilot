/**
 * grandMA3 command-line builders.
 *
 * Everything the app does on the console goes through the MA3 command line
 * (OSC address `/<prefix>/cmd` with one string argument), so every action is
 * plain text an operator can read, test and override.
 *
 * Syntax sources (grandMA3 manual, v2.x):
 *   Goto Sequence 6 Cue 4 Fade 2        (sequence first: with the cue first, Fade is ignored on onPC 2.5.1)
 *   On Sequence 5 · Off Sequence 5      (On / Off keywords)
 *   Master 3.1 At BPM 42                (speed masters live in Master pool 3)
 *   FaderMaster Sequence 5 At 70 Fade 2 (a sequence's master level, faded: read back moving over 2 s on onPC 2.5.1.1)
 *   FaderTemp Sequence 5 At 60 Fade 1   (a sequence's temp fader, faded: read back 100 → 78 → 50 over 2 s on onPC 2.5.1.1)
 */

export const GENRES = ['techno', 'edm', 'hiphop', 'pop', 'eighties', 'latin', 'rock', 'corporate']

/** Quote a name for the MA3 command line. MA3 has no escape for `"` inside names. */
export function quote(name) {
  return `"${String(name ?? '').replace(/"/g, '').trim()}"`
}

/**
 * Turn what the operator typed into a group reference.
 *   "3" or "Group 3" → Group 3
 *   "Movers"         → Group "Movers"
 */
export function groupRef(nameOrNumber) {
  const raw = String(nameOrNumber ?? '').trim()
  const numeric = raw.match(/^(?:group\s*)?(\d+(?:\.\d+)?)$/i)
  if (numeric) return `Group ${numeric[1]}`
  return `Group ${quote(raw)}`
}

function trimNumber(value, digits = 2) {
  return String(Number(Number(value).toFixed(digits)))
}

export function gotoCue(sequence, cue, fadeSeconds = null) {
  const base = `Goto Sequence ${sequence} Cue ${cue}`
  if (fadeSeconds == null || !Number.isFinite(fadeSeconds)) return base
  return `${base} Fade ${trimNumber(Math.max(0, fadeSeconds))}`
}

export function sequenceOn(sequence) {
  return `On Sequence ${sequence}`
}

export function sequenceOff(sequence) {
  return `Off Sequence ${sequence}`
}

/** Speed masters accept 0–225 BPM. */
export function speedMasterBpm(master, bpm) {
  const clamped = Math.max(1, Math.min(225, Number(bpm)))
  return `Master 3.${master} At BPM ${trimNumber(clamped, 1)}`
}

/** Fill `{bpm}` style placeholders in an operator-supplied command. */
export function fillTemplate(template, values = {}) {
  return String(template ?? '').replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  ))
}

/** What a Test press fills in: one value for every placeholder an action's command can hold. */
export const TEST_VALUES = { bpm: 120, fade: 1, level: 100, size: 50, section: 'drop', progress: 0.5 }

/** A command to test now; `missing` names any placeholder left unfilled (then it is not sent). */
export function testCommand(template) {
  const command = fillTemplate(template, TEST_VALUES)
  return { command, missing: [...command.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) }
}

/**
 * A sequence's master level, 0–100, optionally faded (manual: keyword_fadermaster).
 * Read back on onPC 2.5.1.1: `At 20 Fade 3` moved the master 100 → 90 → 63 → 34 → 20 over 3 s;
 * at 0 the sequence turns itself off (Auto Stop), and raising the master of a sequence that is off
 * starts it at cue 1 (Auto Start), so send the Goto with or before it. A Goto with the master at 0
 * runs the cue at 0. `Off Sequence n Fade t` is accepted, but the playback read back off within 0.4 s.
 */
export function sequenceLevel(sequence, level, fadeSeconds = null) {
  return faderCommand('FaderMaster', sequence, level, fadeSeconds)
}

function faderCommand(keyword, sequence, level, fadeSeconds) {
  const base = `${keyword} Sequence ${sequence} At ${Math.round(Math.max(0, Math.min(100, Number(level))))}`
  if (fadeSeconds == null || !Number.isFinite(fadeSeconds)) return base
  return `${base} Fade ${trimNumber(Math.max(0, fadeSeconds))}`
}

/**
 * A sequence's temp fader, 0–100, optionally faded (manual: keyword_fadertemp). Read back on onPC 2.5.1.1:
 * above 0 it starts the sequence and 0 stops it; raising it plays the first cue, or with the sequence's
 * RestartMode "Current Cue" the cue it was last on. A Goto or Go+ drops it to 0 and runs the cue as usual,
 * so a cue change is `Goto`, `Off`, then the temp level. The size it gives a relative phaser has no read-back
 * on onPC (no DMX output to read).
 */
export function sequenceTemp(sequence, level, fadeSeconds = null) {
  return faderCommand('FaderTemp', sequence, level, fadeSeconds)
}
