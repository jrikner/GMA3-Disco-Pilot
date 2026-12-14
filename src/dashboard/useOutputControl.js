import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { currentGate, engine, forgetOutputTrust, getOutputState, onOutputChange, output } from '../engine/show.js'
import { connectionIdentity } from '../engine/liveOutput.js'
import { consoleKey, gateStatus, ownProblems, planTargets, recordVerified, setSendAnyway } from '../ma3/sendGate.js'
import { readProblems } from '../ma3/clobber.js'
import { importShow, pingConsole } from '../ma3/importShow.js'
import { inventoryProblems } from '../ma3/buildInventory.js'
import * as client from '../osc/client.js'
import { createConsoleWatch, PING_TIMEOUT_MS } from '../osc/heartbeat.js'
import useStore from '../store/appState.js'

function disarm(reason, lost = false) {
  output.disarm(reason, lost)
}

// Never reconnect automatically or resume output when a desk reappears.
// Require a fresh read of this setup and an explicit ARM.
export default function useOutputControl(plan, session, osc) {
  const state = useSyncExternalStore(onOutputChange, getOutputState)
  const [busy, setBusy] = useState(false)
  const [exception, setException] = useState('')
  const generation = useRef(0)
  const device = client.getStatus()
  const connection = connectionIdentity(device)
  const matched = client.matchesDestination(osc)
  const armed = state.mode === 'armed'
  const rehearsal = state.mode === 'rehearsal'
  const held = state.pending.length > 0 || state.interrupted

  useEffect(() => {
    setException('')
    return () => { generation.current++ }
  }, [plan, osc.host, osc.port, osc.prefix])

  useEffect(() => {
    if (!state.verified) return
    if (!matched || state.connection !== connection || device.building) {
      disarm('Destination changed. Verify the console again.', true)
      return
    }
    const id = generation.current
    const watch = createConsoleWatch({
      ping: async () => {
        if (!output.fresh() || !client.matchesDestination(useStore.getState().osc)) return false
        const ping = await pingConsole({ action: 'ping', timeoutMs: PING_TIMEOUT_MS })
        if (id !== generation.current || getOutputState().connection !== connection || !getOutputState().verified) return false
        if (ping.success && (ping.show !== state.show || ping.preview)) {
          disarm('Show changed or Preview is active. Check the original console.', true)
          return false
        }
        return ping.success && output.confirmReply(connection, ping.show)
      },
      onReply() {
        const store = useStore.getState()
        if (!store.osc.reachable || store.osc.lastError) store.updateOsc({ reachable: true, lastError: null })
      },
      onLost() {
        disarm('Console lost. Verify again before arming.', true)
        useStore.getState().updateOsc({ reachable: false, lastError: 'Console lost' })
      },
      onFound() {},
    })
    watch.start()
    return () => watch.stop()
  }, [state.verified, state.connection, state.show, matched, connection, device.building])

  const verify = async (arm = false, override = false) => {
    const live = getOutputState()
    if (busy || held || armed || device.building || device.connecting || live.listening || live.mode === 'armed') return
    if (arm && (!live.verified || live.mode !== 'disarmed')) return
    const id = ++generation.current
    const current = () => generation.current === id && getOutputState().mode === 'disarmed' && !getOutputState().listening
    setBusy(true)
    setException('')
    disarm('')
    try {
      if (!matched) {
        const result = await client.connect(osc)
        if (!current()) return
        if (!result.success) throw new Error(result.error)
      }
      const connected = client.getStatus()
      const key = connectionIdentity(connected)
      const valid = () => current() && key === connectionIdentity(client.getStatus()) && client.matchesDestination(useStore.getState().osc)
      if (!valid()) throw new Error('Connection changed. Verify again.')
      const ping = await pingConsole()
      if (!valid()) throw new Error('Connection changed. Verify again.')
      useStore.getState().updateOsc({ ready: true, reachable: ping.success, lastError: ping.error || null })
      if (!ping.success) throw new Error(ping.error || 'No reply from the console.')
      if (!ping.show || ping.preview) throw new Error('Leave Preview and check the console show name.')
      if (arm && (key !== state.connection || state.show !== ping.show)) throw new Error('Console show changed. Verify again.')
      const targets = planTargets(plan)
      if (override) {
        if (!exception || session.buildInventory || !state.verified) throw new Error('Verify the console again.')
        setSendAnyway(true)
        client.note('Send anyway authorised for this setup and connection only')
      } else {
        const numbers = targets.sequences.map(t => t.no)
        const result = await importShow(numbers.length ? { seqFrom: Math.min(...numbers), seqTo: Math.max(...numbers) } : {})
        if (!valid()) throw new Error('Connection changed. Verify again.')
        if (!result.success) {
          if (result.timedOut && !session.buildInventory && output.verify(key, ping.show)) setException(result.error || 'Read failed.')
          throw new Error(result.error || 'Could not verify the console.')
        }
        const { dump } = result
        if (dump?.show !== ping.show || dump.preview !== false) throw new Error('Show changed or Preview state is uncertain.')
        const errors = readProblems(dump, targets)
        if (errors.length) throw new Error(errors[0])
        if (numbers.some(n => n < dump.seqRange[0] || n > dump.seqRange[1])) throw new Error('Some sequences are outside the verified range.')
        const problems = session.buildInventory
          ? inventoryProblems(session.buildInventory, consoleKey(connected), dump, targets)
          : ownProblems(dump, targets)
        if (problems.length) throw new Error(problems[0])
        recordVerified(consoleKey(connected), targets)
      }
      if (!output.verify(key, ping.show)) throw new Error('Verification expired.')
      if (arm) {
        if (output.arm()) engine.resync()
        else disarm(getOutputState().problem || 'Could not arm this setup. Verify again.')
      }
    } catch (error) {
      if (generation.current !== id) return
      if (getOutputState().mode === 'armed') disarm(error.message)
      else if (current()) {
        if (!getOutputState().verified) disarm(error.message)
        else client.note(error.message)
      }
    } finally { setBusy(false) }
  }

  return {
    state, armed, rehearsal, held, busy, exception, listening: state.listening,
    canArm: !state.listening && state.verified && matched && state.connection === connection && gateStatus(currentGate()).ok,
    verify, disarm,
    takeOver() {
      // Invalidate outstanding permission reads before an awaited reply can arm.
      generation.current++
      setException('')
      output.takeOver()
      engine.setListening(true)
    },
    resumePreview() {
      if (!output.resumePreview()) return false
      generation.current++
      setException('')
      forgetOutputTrust()
      engine.setListening(false)
      engine.resync()
      return true
    },
    confirmException() {
      if (getOutputState().listening || !getOutputState().verified || !exception) return
      const targets = planTargets(plan)
      const sequences = targets.sequences.map(t => t.no).join(', ') || 'none'
      const masters = targets.speedMasters.map(t => t.no).join(', ') || 'none'
      if (window.confirm([
        'The show replied, but the object read timed out.',
        state.show + ' · ' + consoleKey(device),
        'Sequences ' + sequences + ' · Speed masters ' + masters,
        'Arm and send the current look and any custom commands to these unverified targets until disarmed?',
      ].join('\n'))) return verify(true, true)
    },
    rehearse() {
      if (getOutputState().listening) return
      generation.current++
      setException('')
      forgetOutputTrust()
      if (output.rehearse()) engine.resync()
    },
  }
}
