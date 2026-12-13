/**
 * grandMA3 command-line builders.
 *
 * Everything the app does on the console goes through the MA3 command line
 * (OSC address `/<prefix>/cmd` with one string argument), so every action is
 * plain text an operator can read, test and override.
 *
 * Syntax sources (grandMA3 manual, v2.x):
 *   Goto Cue 4 Sequence 6 Fade 2        (Goto keyword / cue playback)
 *   On Sequence 5 · Off Sequence 5      (On / Off keywords)
 *   Master 3.1 At BPM 42                (speed masters live in Master pool 3)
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
  const base = `Goto Cue ${cue} Sequence ${sequence}`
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
