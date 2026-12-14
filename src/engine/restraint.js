// Artistic rehearsal defaults. These ceilings describe our logical commands,
// never the behaviour or safety of a fixture or a custom console macro.
export const RESTRAINT = Object.freeze({
  off: Object.freeze({ confidence: 0, recoveryMs: 0, strobeMs: Infinity, hold: 1 }),
  moderate: Object.freeze({ confidence: 0.4, recoveryMs: 12000, strobeMs: 2000, hold: 2 }),
  high: Object.freeze({ confidence: 0.7, recoveryMs: 24000, strobeMs: 1000, hold: 4 }),
})
export const HEADLINE_CONFIDENCE = 0.85
export const HIT_MIN_STRENGTH = 1 // compatibility threshold for unconfirmed onsets
export const SMALL_DROP_STRENGTH = 0.6

export function initialRestraint() {
  return { eventId: -1, lastPeak: -Infinity, peaks: 0, holds: 0, softened: 0 }
}

// eventId is a monotonic musical onset serial, independent of frame rate,
// deck, tempo or genre. An event is consumed even if the answer is hold.
export function decideRestraint(previous, {
  eventId, now, level = 'off', confirmed, confidence, strength, manual = false,
  white = false, hold = false, hit = true, strobe = true, dedupeMs = 0,
}) {
  const policy = RESTRAINT[level]
  const restrained = level !== 'off' && !manual
  const next = { ...previous, eventId }
  const skip = (reason, action = 'hold') => {
    if (action === 'hold') next.holds++
    else next.softened++
    return { action, reason, dominant: action === 'hold' ? null : 'movement', hit: false, strobe: false, next }
  }
  if (eventId <= previous.eventId) {
    return { action: 'hold', reason: 'Accent already considered', dominant: null, hit: false, strobe: false, next: previous }
  }
  if (!manual && hold) return skip('Holding the current look')
  if (restrained && white) return skip('Holding manual White')
  if (!confirmed) {
    if (!restrained && strength >= HIT_MIN_STRENGTH && hit) {
      next.softened++
      return { action: 'soften', reason: 'Unconfirmed drop, hit only', dominant: 'hit', hit, strobe: false, next }
    }
    return skip(strength >= HIT_MIN_STRENGTH ? 'Holding the verse — drop unconfirmed' : 'Holding the verse — drop uncertain')
  }
  if (restrained && !(confidence >= policy.confidence)) return skip('Holding the verse — peak uncertain')
  if (restrained && !(strength >= SMALL_DROP_STRENGTH)) {
    return skip('Small drop — supporting verse only', 'soften')
  }
  // Suppressed events must not extend recovery. At its exact deadline a
  // fresh event can qualify, even if a false onset arrived one frame earlier.
  if (!manual && now - previous.lastPeak < Math.max(dedupeMs, policy.recoveryMs)) {
    return skip('Accent skipped — recovering from peak')
  }
  const headline = !restrained || confidence >= HEADLINE_CONFIDENCE
  next.lastPeak = now
  next.peaks++
  return {
    action: 'allow', reason: manual ? 'Manual drop' : headline ? 'Confirmed peak' : 'Confirmed drop — reserving strobe',
    dominant: headline && strobe ? 'strobe' : hit ? 'hit' : 'dimmer',
    hit, strobe: headline && strobe, next,
  }
}
