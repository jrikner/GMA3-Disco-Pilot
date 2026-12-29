import { DEFAULT_PERFORMANCE, mergePerformance } from '../engine/performance.js'
import { getProfile } from '../profiles/genreProfiles.js'

const LOCKS = { colour: 'Colour', position: 'Position', movement: 'Movement', dimmer: 'Dimmer', beam: 'Beam' }
const OTHER = { night: 'Phase limits', stage: 'Stage design', phrase: 'Phrase length', fades: 'Fade times', avoidRepeats: 'Repeat rule', motifs: 'Saved directions' }
const word = text => text[0].toUpperCase() + text.slice(1)

/** Everything that differs from the saved setup, each with what puts it back: a performance patch or a named action. */
export function liveChanges({ performance: now, phase, colourChoice }, saved, overrides, dropDetection, effects) {
  const was = mergePerformance(DEFAULT_PERFORMANCE, saved)
  const list = []
  const add = (id, label, reset) => list.push({ id, label, reset })
  if (phase != null) add('phase', 'Phase ' + now.night[phase]?.name, 'phase')
  if (overrides.lockedGenre) add('genre', 'Genre locked to ' + getProfile(overrides.lockedGenre).label, 'genre')
  if (overrides.manualBpm) add('tempo', 'Manual tempo ' + overrides.manualBpm, 'tempo')
  if (now.type !== was.type) add('type', 'Type ' + word(now.type), { type: was.type })
  for (const [key, value] of Object.entries(now.trims)) if (value !== was.trims[key])
    add('trim-' + key, `${word(key)} ${value}%`, { trims: { [key]: was.trims[key] } })
  if (now.energy !== was.energy) add('energy', 'Response ' + now.energy, { energy: was.energy })
  if (JSON.stringify(now.direction) !== JSON.stringify(was.direction)) add('direction', 'Direction ' + (now.direction?.name ?? 'off'), { direction: was.direction })
  if (now.restraint !== was.restraint) add('restraint', 'Restraint ' + now.restraint, { restraint: was.restraint })
  for (const [key, name] of [['noFlash', 'flash'], ['noStrobe', 'strobe']]) if (now[key] !== was[key])
    add(key, `Automatic ${name} ${now[key] ? 'off' : 'allowed'}`, { [key]: was[key] })
  if (now.strobeHz !== was.strobeHz) add('strobeHz', now.strobeHz ? `Strobe limit ${now.strobeHz} per second` : 'Strobe limit off', { strobeHz: was.strobeHz })
  for (const key of Object.keys(LOCKS)) if (now.locks[key] !== was.locks[key])
    add('lock-' + key, `${LOCKS[key]} ${now.locks[key] ? 'locked' : 'unlocked'}`, { locks: { [key]: was.locks[key] } })
  for (const key of Object.keys(OTHER)) if (JSON.stringify(now[key]) !== JSON.stringify(was[key])) add(key, OTHER[key] + ' changed', { [key]: was[key] })
  if (colourChoice) add('colour', 'Colour chosen by hand', 'colour')
  for (const [key, off] of Object.entries(overrides.disabledPhasers)) if (off) add('mute-' + key, (effects.find(e => e.key === key)?.label ?? word(key)) + ' muted', { mute: key })
  if (!dropDetection) add('drops', 'Automatic drops off', 'drops')
  return list
}
