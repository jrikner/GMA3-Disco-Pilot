/**
 * Keeps the console's Disco Pilot layout (ma3/liveLayout.js) in step with the
 * show, and carries out the tiles the operator presses there.
 */

import { useEffect, useRef } from 'react'
import useStore from '../store/appState.js'
import { engine, liveSend, getOutputState } from '../engine/show.js'
import * as oscClient from '../osc/client.js'
import { pickReplyAddress } from '../ma3/importShow.js'
import {
  applyPress, layoutView, pressFromAllowed, statusCommand, tileStates, KEEPALIVE_MS, LIVE_PORT, PRESS_ADDRESS,
} from '../ma3/liveLayout.js'

const TICK_MS = 1000 // at most one status command a second reaches the console
const DROP_LOG_EVERY = 100 // a flood of foreign presses must not push the commands out of the log

/**
 * @param {{ enabled: boolean, white: boolean, layered: boolean, controls: object }} options
 *   `controls` are the dashboard's own actions (see applyPress); `layered`: the plan is the layered show.
 */
export default function useLiveLayout({ enabled, white, layered, controls }) {
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  const whiteRef = useRef(white)
  whiteRef.current = white
  const layeredRef = useRef(layered)
  layeredRef.current = layered

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI : null
    if (!enabled || !api?.oscStartReceive) return undefined

    let cancelled = false
    const active = () => !cancelled && getOutputState().mode === 'armed'
    let sent = []
    let lastFull = 0
    let soon = null
    let dropped = 0

    const push = () => {
      if (!active() || !oscClient.isReady()) return
      const { live, overrides } = useStore.getState()
      const states = tileStates(layoutView(engine.getState(), {
        manualBpm: overrides.manualBpm,
        disabled: overrides.disabledPhasers,
        white: whiteRef.current,
        capturing: live.isCapturing,
        layered: layeredRef.current,
        modernLayout: Boolean(useStore.getState().session.layoutInventory?.layered),
        available: useStore.getState().session.layoutInventory?.available,
      }))
      const full = Date.now() - lastFull >= KEEPALIVE_MS
      const status = oscClient.getStatus()
      const command = statusCommand(states, sent, {
        full,
        host: pickReplyAddress(status.host, status.localAddresses) || '127.0.0.1',
      })
      if (!command) return
      sent = states
      if (full) lastFull = Date.now()
      liveSend(command, 'layout')
    }

    void api.oscStartReceive({ port: LIVE_PORT }).then((listening) => {
      // Presses from the console cannot arrive: say so where the operator looks.
      if (!active() || listening?.success) return
      oscClient.note(listening?.error || `Could not listen on port ${LIVE_PORT}.`)
      useStore.getState().updateOsc({ lastError: listening?.error })
    })
    const stopListening = api.onOscReceived(({ address, args, from }) => {
      if (!active() || address !== PRESS_ADDRESS) return
      const status = oscClient.getStatus()
      if (!pressFromAllowed(from, { consoleHost: status.host, localAddresses: status.localAddresses })) {
        dropped += 1
        if (dropped % DROP_LOG_EVERY === 1) oscClient.note(`Ignored a layout press from ${from || 'an unknown address'}: only the console may press (${dropped} ignored)`)
        return
      }
      const available = useStore.getState().session.layoutInventory?.available
      const [kind, key] = String(args?.[0] ?? '').split(':')
      if (available && ['layer', 'fx'].includes(kind) && !available.includes(key)) return
      if (!applyPress(args?.[0], controlsRef.current, { layered: layeredRef.current })) return
      // Show the result of a press right away instead of on the next tick.
      clearTimeout(soon)
      soon = setTimeout(push, 80)
    })
    const timer = setInterval(push, TICK_MS)
    push()

    return () => {
      cancelled = true
      clearInterval(timer)
      clearTimeout(soon)
      stopListening?.()
    }
  }, [enabled])
}
