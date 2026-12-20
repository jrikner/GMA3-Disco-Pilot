import { createLightingEngine } from './lightingEngine.js'
import { buildShowPlan } from '../ma3/showPlan.js'
import { createSendQueue } from '../osc/sendQueue.js'

export function rehearsalClock() {
  let time = 0, id = 0
  const timers = new Map()
  return {
    now: () => time,
    setTimer(fn, delay) {
      timers.set(++id, { fn, at: time + delay })
      return id
    },
    clearTimer: key => timers.delete(key),
    advanceTo(end) {
      while (timers.size) {
        const [key, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (timer.at > end) break
        timers.delete(key)
        time = timer.at
        timer.fn()
      }
      time = end
    },
  }
}

// Script the detector boundary so every candidate sees exactly the same evidence.
function passage(t) {
  const falseDrop = (t >= 18000 && t < 18200) || (t >= 18300 && t < 18500)
  const confirmed = (t >= 22000 && t < 27000) || (t >= 54000 && t < 59000)
  const build = (t >= 16000 && t < 22000) || (t >= 50000 && t < 54000)
  const silent = t >= 28000 && t < 34000
  const audioFrame = {
    section: confirmed || falseDrop ? 'drop' : build ? 'build' : 'verse',
    dropStrength: confirmed || falseDrop ? 1 : 0, dropConfirmed: confirmed,
    buildProgress: build ? 0.8 : 0, confidence: falseDrop ? 0.3 : 1,
    bpm: 120, rms: silent ? 0 : 0.2, isSilent: silent,
  }
  if (t >= 24000) return audioFrame
  const beat = Math.floor(t / 500)
  return { source: 'link', audioFrame, bpm: t >= 22200 ? 132 : 120, linkBeatId: beat, beatInBar: beat % 4 + 1 }
}

const duration = 64000

/** Isolated simulation. No console client, user profile, real timers or audio input. */
export function rehearsalTrace({ restraint, performance, includeManual = true, stepMs = 100, plan } = {}) {
  if (![25, 50, 100].includes(stepMs)) throw new RangeError('Choose a frame interval of 25, 50 or 100 ms')
  const clock = rehearsalClock()
  let seed = 42
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  plan ??= buildShowPlan({
    fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true, pt: true, zoom: true } }],
    show: { positionPreset: '2.1, 2.2' },
  })
  const events = [], actions = [], dispatched = [], pictures = []
  let peakQueueDepth = 0, manual = false
  const queue = createSendQueue({
    ...clock,
    send(command, action) {
      // Superseded commands never dispatch. Match the newest identical intent.
      const intent = actions.findLast(a => a.action === action && a.command === command)
      dispatched.push({ ...intent, at: clock.now(), age: clock.now() - intent.at })
    },
  })
  const engine = createLightingEngine({
    ...clock, random,
    createSections: () => ({ update: frame => frame }),
    onEvent: event => events.push({ ...event, at: clock.now() }),
    send(command, action) {
      actions.push({ at: clock.now(), action, command, manual })
      queue(command, action)
      peakQueueDepth = Math.max(peakQueueDepth, queue.depth())
    },
  })
  engine.configure({ plan })
  if (restraint !== undefined && (restraint !== "off" || performance)) engine.setPerformance({ ...performance, restraint })
  engine.start()
  let previous
  for (let at = 0; at < duration; at += stepMs) {
    clock.advanceTo(at)
    engine.onFrame(passage(at))
    if (includeManual && at === 42000) {
      manual = true
      engine.nextLook()
      engine.triggerDrop()
      manual = false
    }
    const { tempoSource, section, confidence, layers, matricks, active } = engine.getState()
    const picture = JSON.stringify({ source: tempoSource, section, confidence, layers, matricks, active })
    if (picture !== previous) pictures.push({ at, ...JSON.parse(picture) })
    previous = picture
  }
  clock.advanceTo(duration)
  engine.stop()
  clock.advanceTo(duration + 2000)
  return { events, actions, dispatched, pictures, peakQueueDepth }
}

function summarize(restraint, performance, plan) {
  const { events, dispatched, pictures, peakQueueDepth } = rehearsalTrace({ restraint, performance, plan, includeManual: false })
  let automaticHits = 0, strobeStarts = 0, strobeMs = 0
  const open = new Map()
  for (const { action, at, manual } of dispatched) {
    const [verb, key] = action.split(':')
    if (key !== 'hit' && key !== 'strobe') continue
    // Count repeated hit commands even when they prolong a single pulse.
    if (action === 'on:hit' && !manual) automaticHits++
    if (verb === 'on' && !open.has(key)) {
      open.set(key, at)
      if (key === 'strobe') strobeStarts++
    } else if (verb === 'off' && open.has(key)) {
      if (key === 'strobe') strobeMs += at - open.get(key)
      open.delete(key)
    }
  }
  // Measure sustained compositions independently of a one-beat hit.
  let previous, layerChanges = 0, since = 0, longestHoldMs = 0
  for (const { at, layers, matricks } of pictures) {
    const snapshot = { ...layers, matricks }
    if (previous) {
      const changes = Object.keys(snapshot).filter(k => JSON.stringify(previous[k]) !== JSON.stringify(snapshot[k])).length
      if (changes) {
        layerChanges += changes
        longestHoldMs = Math.max(longestHoldMs, at - since)
        since = at
      }
    }
    previous = snapshot
  }
  return {
    restraint, manualHits:dispatched.filter(e=>e.manual && e.action==="on:hit").length, automaticHits, strobeStarts, strobeMs, layerChanges,
    longestHoldMs: Math.max(longestHoldMs, duration - since),
    peakQueueDepth, oldestDispatchMs: Math.max(0, ...dispatched.map(d => d.age)),
    unresolvedEffects: open.size,
    reasons: [...new Set(events.filter(e => e.type === 'decision').map(e => e.reason))],
  }
}

export function compareRestraint(performance,plan) {
  return ['off', 'moderate', 'high'].map(r => summarize(r, performance,plan))
}
