import { mergePerformance } from './performance.js'

export const cues = Object.freeze({
  'More intimate': {density:15,movement:25},
  Bigger: {energy:85,density:95},
  Darker: {energy:15,contrast:25},
  'More elegant': {movement:25,variation:20},
  'More rhythmic': {movement:70,contrast:70},
  'Less busy': {density:25,variation:15},
  'More dramatic': {contrast:95,energy:65},
  'Hold this feeling': {},
})

/** The running cue, shared with Tools so that saving a setup never makes a 16 second change permanent. */
export const cueRun = { current: null }
export function withoutCue(performance, cue) {
  if (!cue || cue.hold) return performance
  const trims = Object.fromEntries(Object.entries(performance.trims).map(([k, v]) => [k, v === cue.applied.trims[k] ? cue.before.trims[k] : v]))
  return mergePerformance(performance, { trims, energy: performance.energy === cue.applied.energy ? cue.before.energy : performance.energy })
}

/** Unapplied edits: only the fields that were touched, so everything else keeps following the live state. */
export function addChange(changes, patch) {
  const next = { ...changes, ...patch }
  for (const key of ['trims', 'locks', 'fades']) if (patch[key]) next[key] = { ...changes[key], ...patch[key] }
  return next
}

export function ratings(value) {
  return Object.fromEntries(Object.keys(cues).map(k => [k, Number.isSafeInteger(value?.[k]) ? value[k] : 0]))
}

export function suggestion(scores) {
  return Object.keys(cues).filter(k => scores[k] > 0).sort((a,b) => scores[b]-scores[a])[0]
}

export function signatureEligible(stage, now, next) {
  return stage.phase === 3 && stage.running && !stage.blackout && !stage.frozen && !stage.hold && now >= next
}
