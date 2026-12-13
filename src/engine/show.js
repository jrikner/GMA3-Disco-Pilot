/**
 * The one lighting engine of the running app, wired to the console link.
 */

import { createLightingEngine } from './lightingEngine.js'
import * as oscClient from '../osc/client.js'

const eventListeners = new Set()

/** Show moments worth finding later among the tempo lines of the app log. */
export function logShowEvent(event) {
  if (event.type === 'drop' && event.auto) oscClient.note(`Automatic drop at ${event.bpm} BPM`)
}

export const engine = createLightingEngine({
  send: (command, action) => { void oscClient.sendCmd(command, { action }) },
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
