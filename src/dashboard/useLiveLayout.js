/** The live layout shares the dashboard's arming gate, send queue and actions. */
import { useEffect, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import { engine, liveSend, getOutputState, output } from '../engine/show.js'
import { connectionIdentity } from '../engine/liveOutput.js'
import * as oscClient from '../osc/client.js'
import { pickReplyAddress } from '../ma3/importShow.js'
import { consoleKey } from '../ma3/sendGate.js'
import {
  applyPress, layoutView, pressFromAllowed, statusCommand, tileStates, KEEPALIVE_MS, LIVE_PORT, PRESS_ADDRESS,
  SYNC_ADDRESS, syncCommand,
} from '../ma3/liveLayout.js'

const TICK_MS = 500
const RETRY_MS = 2000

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
    const host = pickReplyAddress(status.host, status.localAddresses)
    const state = getOutputState()
    if (record && (record.endpoint !== consoleKey(status) || record.show !== state.show)) {
      setMessage('Layout paused. Saved layout belongs to another show or destination.')
      return
    }
    if (!api?.oscStartReceive || !host) {
      setMessage('Layout paused. No reply address available.')
      return
    }
    const confirmed = record?.protocol === 2
    // A rebuilt show can have more effects than the installed layout has
    // buttons. Keep its read-only cells inactive until they have actual macros.
    const layers = Array.isArray(record?.available)
      ? available.filter(key => record.available.includes(key))
      : available
    const session = crypto.randomUUID().replaceAll('-', '')
    const active = () => !cancelled && getOutputState().mode === 'armed' &&
      getOutputState().connection === connectionIdentity(oscClient.getStatus()) && output.diagnostics().current
    let cancelled = false, timer, soon, stopListening
    let sent = [], lastFull = 0, pending = null, frame = 0, lastPress = 0, acknowledged = false
    const label = record ? `Layout ${record.layout}` : 'Layout'
    const push = (force = false) => {
      if (!active() || !oscClient.isReady()) return
      const now = Date.now()
      const { live, overrides } = useStore.getState()
      const states = tileStates(layoutView(engine.getState(), {
        manualBpm: overrides.manualBpm,
        disabled: overrides.disabledPhasers,
        capturing: live.isCapturing,
        available: layers,
      }))
      const full = force || now - lastFull >= KEEPALIVE_MS
      if (confirmed) {
        if (pending && !force && now - pending.at < RETRY_MS) return
        if (!pending && !full && states.every((s, i) => s === sent[i])) return
        if (pending && !force) {
          acknowledged = false
          setMessage(`${label} · No sync reply. Retrying…`)
        }
        try {
          const command = syncCommand(states, { token: record.token, plugin: record.plugin, session, frame: ++frame, host })
          pending = { at: now, states }
          liveSend(command, 'layout')
        } catch (error) { setMessage(error.message) }
      } else {
        const command = statusCommand(states, sent, { full, host, legacy: Boolean(record && !record.plugin) })
        if (!command) return
        sent = states
        if (full) lastFull = now
        liveSend(command, 'layout')
      }
    }

    const receive = ({ address, args, from }) => {
      if (!active() || (address !== PRESS_ADDRESS && address !== SYNC_ADDRESS)) return
      if (!pressFromAllowed(from, { consoleHost: status.host, localAddresses: status.localAddresses })) return
      let action = String(args?.[0] ?? '')
      if (confirmed) {
        const [id, serial, ...parts] = action.split(' ')
        if (id !== session) return
        action = parts.join(' ')
        if (address === SYNC_ADDRESS) {
          if (!pending || serial !== String(frame)) return
          if (action === 'ok') {
            acknowledged = true
            sent = pending.states
            lastFull = pending.at
            pending = null
            setMessage(`${label} · Synced`)
          } else if (action.startsWith('error ')) {
            acknowledged = false
            setMessage(`${label} · ${action.slice(6)}`)
          }
          return
        }
        if (!acknowledged || !Number.isSafeInteger(+serial) || +serial <= lastPress) return
        lastPress = +serial
      } else if (address !== PRESS_ADDRESS) return
      if (action.startsWith('layer:') && !layers.includes(action.slice(6))) return
      if (!applyPress(action, controlsRef.current)) return
      clearTimeout(soon)
      soon = setTimeout(() => push(action === 'resync'), 80)
    }
    setMessage(`${label} · Connecting…`)
    const start = async () => {
      const listening = await api.oscStartReceive({ port: LIVE_PORT })
      if (!active()) return
      if (!listening?.success) throw Error(listening?.error || `Could not listen on port ${LIVE_PORT}.`)
      stopListening = api.onOscReceived(receive)
      refresh.current = () => push(true)
      if (!confirmed) setMessage(`${label} · Legacy sync, no confirmation`)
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
