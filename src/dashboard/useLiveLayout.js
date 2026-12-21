/** The live layout shares the dashboard's arming gate, send queue and actions. */
import { useEffect, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import { engine, liveSend, getOutputState, output } from '../engine/show.js'
import { connectionIdentity } from '../engine/liveOutput.js'
import * as oscClient from '../osc/client.js'
import { paired, controller } from '../ma3/layoutProtocol.js'
import { consoleKey } from '../ma3/sendGate.js'
import {
  applyPress, layoutView, tileStates, LIVE_PORT, PRESS_ADDRESS,
  SYNC_ADDRESS,
} from '../ma3/liveLayout.js'

const TICK_MS = 500

export default function useLiveLayout({ enabled, controls, available }) {
  const record = useStore(s => s.session.layoutInventory)
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  const refresh = useRef(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    const api = window.electronAPI
    if (!enabled) { setMessage(''); return }
    const status = oscClient.getStatus()
    const host = status.replyHost
    const state = getOutputState()
    if (!paired(record, available)) { setMessage('Layout paused. Install the current buttons in Setup.'); return }
    if (record && (record.endpoint !== consoleKey(status) || record.show !== state.show)) {
      setMessage('Layout paused. Saved layout belongs to another show or destination.')
      return
    }
    if (!api?.oscStartReceive || !host) {
      setMessage('Layout paused. No reply address available.')
      return
    }
    const client = controller({ record, available, host })
    const active = () => !cancelled && getOutputState().mode === 'armed' &&
      getOutputState().connection === connectionIdentity(oscClient.getStatus()) && output.diagnostics().current
    let cancelled = false, timer, soon, stopListening
    const label = 'Layout ' + record.layout
    const picture = () => {
      const { live, overrides } = useStore.getState()
      return tileStates(layoutView(engine.getState(), {
        manualBpm: overrides.manualBpm, disabled: overrides.disabledPhasers,
        capturing: live.isCapturing, available,
      }))
    }
    const push = (force = false) => {
      if (!active() || !oscClient.isReady()) return
      try {
        const cmd = client.next(picture(), force)
        if (!cmd) return
        setMessage(label + (cmd.includes('hello ') ? ' · Waiting for pairing. Check plugin or other controller.' : ' · Awaiting display receipt'))
        liveSend(cmd, 'layout')
      } catch (error) { setMessage(error.message) }
    }
    const receive = ({ address, args, from }) => {
      if (!active() || !status.peer || from?.replace(/^::ffff:/,'') !== status.peer) return
      const value = String(args?.[0] ?? '')
      if (address === SYNC_ADDRESS) {
        const reply = client.ack(value)
        if (reply === 'pair') push(true)
        else if (reply) setMessage(label + ' · ' + (reply === 'ok' ? 'Synced' : reply))
        return
      }
      if (address !== PRESS_ADDRESS) return
      const action = client.press(value, picture(), useStore.getState().overrides.blackout)
      if (action === undefined) return
      if (action) applyPress(action, controlsRef.current)
      else setMessage(label + ' · Stale press ignored')
      clearTimeout(soon)
      soon = setTimeout(() => push(true), 80)
    }
    setMessage(`${label} · Connecting…`)
    const start = async () => {
      const listening = await api.oscStartReceive({ port: LIVE_PORT })
      if (!active()) return
      if (!listening?.success) throw Error(listening?.error || `Could not listen on port ${LIVE_PORT}.`)
      stopListening = api.onOscReceived(receive)
      refresh.current = () => push(true)
      timer = setInterval(push, TICK_MS)
      push(true)
    }
    start().catch(error => {
      if (!cancelled) setMessage(`${label} · ${error.message}`)
    })
    return () => {
      cancelled = true
      refresh.current = null
      clearInterval(timer)
      clearTimeout(soon)
      stopListening?.()
    }
  }, [enabled, record, available])

  return { message, refresh: () => refresh.current?.() }
}
