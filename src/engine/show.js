/**
 * The one lighting engine of the running app, wired to the console link.
 */

import { createLightingEngine } from './lightingEngine.js'
import * as oscClient from '../osc/client.js'
import { connectionKey } from '../ma3/clobber.js'
import { createGatedSend, getTrust } from '../ma3/sendGate.js'

// The sequences and speed masters the dashboard drives (sendGate.planTargets), set by the dashboard.
let gateTargets = { sequences: [], speedMasters: [] }
export function setGateTargets(targets) {
  gateTargets = targets
}
export function currentGate() {
  return { ...getTrust(), targets: gateTargets, host: connectionKey(oscClient.getStatus()) }
}

const gatedSend = createGatedSend({
  send: (command, action) => { void oscClient.sendCmd(command, { action }) },
  note: (text) => oscClient.note(text),
  getGate: currentGate,
})

const eventListeners = new Set()

/** Show moments worth finding later among the tempo lines of the app log. */
export function logShowEvent(event) {
  if (event.type === 'drop' && event.auto) oscClient.note(`Automatic drop at ${event.bpm} BPM`)
}

export const engine = createLightingEngine({
  send: gatedSend,
  onEvent: (event) => {
    logShowEvent(event)
    for (const listener of eventListeners) {
      try { listener(event) } catch { /* UI listeners must not stop the show */ }
    }
  },
})

export function onShowEvent(listener) {
  eventListeners.add(listener)
  return () => eventListeners.delete(listener)
}
