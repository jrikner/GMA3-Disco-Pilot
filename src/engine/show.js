import { expiry } from '../ma3/deskExpiry.js'
/** The sole live engine, with rehearsal and armed commands sharing the paced queue. */
import { recipePlayback } from '../ma3/recipePlayback.js'
import { createLightingEngine } from './lightingEngine.js'
import { createLiveOutput } from './liveOutput.js'
import * as oscClient from '../osc/client.js'
import { consoleKey, forgetChecks, getTrust, planTargets } from '../ma3/sendGate.js'

let allowsPlayback = () => false
let gateTargets = { sequences: [], speedMasters: [] }
export function currentGate() {
  return { ...getTrust(), targets: gateTargets, host: consoleKey(oscClient.getStatus()) }
}

export function forgetOutputTrust() {
  forgetChecks()
}

const eventListeners = new Set()

/** Show moments worth finding later among the tempo lines of the app log. */
export function logShowEvent(event) {
  if (event.type === 'drop' && event.auto) oscClient.note(`Automatic drop at ${event.bpm} BPM`)
}

function notify(event) {
  logShowEvent(event)
  for (const listener of [...eventListeners]) {
    try { listener(event) } catch { /* UI listeners must not stop the show */ }
  }
}

export function onShowEvent(listener) {
  eventListeners.add(listener)
  return () => eventListeners.delete(listener)
}

let storage
try { storage = typeof window !== 'undefined' ? window.localStorage : null } catch { /* disabled */ }
export const output = createLiveOutput({
  status: oscClient.getStatus,
  getGate: currentGate,
  expiry,
  send: (command, action, until) => allowsPlayback(command, action)
    ? oscClient.sendCmd(expiry.wrap(command, until, action), { action })
    : { success: false, error: 'Command is outside the verified recipe show. Check Setup.' },
  note: oscClient.note,
  onCommand: notify,
  onDisarm: forgetOutputTrust,
  storage,
})
export const getOutputState = output.getState
export const onOutputChange = output.subscribe
export const liveSend = output.enqueue

export const engine = createLightingEngine({
  send: liveSend,
  onShutdown: output.clearQueue,
  onEvent: notify,
})

export function configureShow(config) {
  // Finish any outstanding shutdown on the old plan before replacing the
  // gate targets. Old queued commands must never become free on the new plan.
  output.configure(config.plan)
  allowsPlayback = recipePlayback(config.plan)
  forgetOutputTrust()
  gateTargets = planTargets(config.plan)
  engine.configure(config)
}
