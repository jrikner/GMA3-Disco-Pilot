/**
 * The one lighting engine of the running app, wired to the console link.
 */

import { createLightingEngine } from './lightingEngine.js'
import * as oscClient from '../osc/client.js'
import { consoleKey, createGatedSend, getTrust } from '../ma3/sendGate.js'
import { createSendQueue } from '../osc/sendQueue.js'

// The sequences and speed masters the dashboard drives (sendGate.planTargets), set by the dashboard.
let gateTargets = { sequences: [], speedMasters: [] }
export function setGateTargets(targets) {
  gateTargets = targets
}
export function currentGate() {
  return { ...getTrust(), targets: gateTargets, host: consoleKey(oscClient.getStatus()) }
}

const gatedSend = createGatedSend({
  send: (command, action) => { void oscClient.sendCmd(command, { action }) },
  note: (text) => oscClient.note(text),
  getGate: currentGate,
})

/** Every live command goes out here: one paced queue (sendQueue.js), then the gate, then the console. */
export const liveSend = createSendQueue({ send: gatedSend })

const eventListeners = new Set()

/** Show moments worth finding later among the tempo lines of the app log. */
export function logShowEvent(event) {
  if (event.type === 'drop' && event.auto) oscClient.note(`Automatic drop at ${event.bpm} BPM`)
}

export const engine = createLightingEngine({
  send: liveSend,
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
