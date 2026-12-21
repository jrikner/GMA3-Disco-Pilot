import { expiry, prepareLease, playbackProof } from '../ma3/deskExpiry.js'
import { recipeProblem } from '../ma3/recipePolicy.js'
import { groupProblem, programProblem, verificationTargets } from '../ma3/programGuard.js'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { currentGate, engine, forgetOutputTrust, getOutputState, onOutputChange, output } from '../engine/show.js'
import { connectionIdentity } from '../engine/liveOutput.js'
import { consoleKey, gateStatus, planTargets, recordVerified } from '../ma3/sendGate.js'
import { readProblems, readRange } from '../ma3/clobber.js'
import { importShow, pingConsole } from '../ma3/importShow.js'
import { inventoryProblems } from '../ma3/buildInventory.js'
import * as client from '../osc/client.js'
import { createConsoleWatch, PING_TIMEOUT_MS } from '../osc/heartbeat.js'
import useStore from '../store/appState.js'

// A sliced read of a large show takes a while. Longer than this, or a clock that jumps, is a pause.
const READ_LIMIT_MS = 25000
const ARM_LIMIT_MS = 12000
// ARM right after Verify reuses that read. The desk script still proves every object it will play.
export const REUSE_READ_MS = 60000
const RELEASING = /still releasing/

function disarm(reason, lost = false) {
  output.disarm(reason, lost)
}

// Never reconnect automatically or resume output when a desk reappears.
// Require a fresh read of this setup and an explicit ARM.
export default function useOutputControl(plan, session, osc) {
  const state = useSyncExternalStore(onOutputChange, getOutputState)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const lastRead = useRef(null)
  const device = client.getStatus()
  const connection = connectionIdentity(device)
  const matched = client.matchesDestination(osc)
  const armed = state.mode === 'armed'
  const rehearsal = state.mode === 'rehearsal'
  const example = useStore(s => Boolean(s.beforeExample))
  const blocked = useMemo(() => {
    if (example) return 'Offline example. Output disabled.'
    if (!plan.groups.length) return 'Name a fixture group in Setup before verifying output.'
    return recipeProblem(plan) || programProblem(plan, session)
  }, [plan, session, example])
  const held = state.pending.length > 0 || state.interrupted
  const canResume = state.resumable && state.interrupted && !state.draining && !state.listening && !blocked

  useEffect(() => {
    return () => { generation.current++ }
  }, [plan, blocked, osc.host, osc.port, osc.prefix])

  useEffect(() => {
    window.electronAPI?.setArmed?.(armed)
    return () => window.electronAPI?.setArmed?.(false)
  }, [armed])

  // Preview on the desk: keep the look and the timer, hold new looks, then send the whole look again.
  function deskPreview(on) { if (output.setDeskPreview(Boolean(on))) engine.resync() }
  useEffect(() => armed ? expiry.onPreview(deskPreview) : undefined, [armed])

  useEffect(() => {
    if (!state.verified) return
    if (blocked) return void disarm(blocked)
    if (!matched || state.connection !== connection || device.building) {
      disarm('Destination changed. Verify the console again.', true)
      return
    }
    const id = generation.current
    const watch = createConsoleWatch({
      ping: async () => {
        if (!output.fresh() || !client.matchesDestination(useStore.getState().osc)) return false
        // Side by side: one lost ping must not also cost a renewal of the desk timer.
        const renewal = getOutputState().mode === 'armed' ? expiry.renew(output.resend).then(() => null, error => error) : null
        const ping = await pingConsole({ action: 'ping', timeoutMs: PING_TIMEOUT_MS })
        if (id !== generation.current || getOutputState().connection !== connection || !getOutputState().verified) return false
        if (ping.success && ping.show !== state.show) {
          // The desk script still knows its own sequences after Save As, so release them now.
          disarm('Show name changed on the console. Playback released. Verify again before arming.')
          return false
        }
        if (ping.success) deskPreview(ping.preview)
        const failed = await renewal
        if (id !== generation.current || !getOutputState().verified) return false
        if (failed) { disarm('Desk release timer not confirmed. Check playback.', true); return false }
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
  }, [blocked, state.verified, state.connection, state.show, matched, connection, device.building])

  // After a dropout one press checks the show, proves every object on the desk and brings the look back.
  const verify = async (arm = false, resume = false) => {
    const live = getOutputState()
    if (useStore.getState().beforeExample) return
    if (blocked) return disarm(blocked)
    if (busy || (resume ? !canResume : held) || armed || device.building || device.connecting || live.listening || live.mode === 'armed') return
    if (arm && !resume && (!live.verified || live.mode !== 'disarmed' || !output.fresh())) return
    // A reply may be buffered while the renderer sleeps or the send IPC
    // stalls. Do not restart the permission clock on a delayed completion.
    const limit = arm ? ARM_LIMIT_MS : READ_LIMIT_MS
    const started = Date.now()
    const ticking = performance.now()
    let last = started
    function requireFreshRead() {
      const now = Date.now()
      if (now < last || now - started >= limit || performance.now() - ticking >= limit) {
        throw new Error('Verification expired during a pause. Verify again.')
      }
      last = now
    }
    const id = ++generation.current
    const current = () => generation.current === id && getOutputState().mode === 'disarmed' && !getOutputState().listening
    setBusy(true)
    disarm('')
    try {
      if (!matched) {
        const result = await client.connect(osc)
        requireFreshRead()
        if (!current()) return
        if (!result.success) throw new Error(result.error)
      }
      const connected = client.getStatus()
      const key = connectionIdentity(connected)
      const valid = () => current() && key === connectionIdentity(client.getStatus()) && client.matchesDestination(useStore.getState().osc)
      if (!valid()) throw new Error('Connection changed. Verify again.')
      const ping = await pingConsole()
      requireFreshRead()
      if (!valid()) throw new Error('Connection changed. Verify again.')
      useStore.getState().updateOsc({ ready: true, reachable: ping.success, lastError: ping.error || null })
      if (!ping.success) throw new Error(ping.error || 'No reply from the console.')
      if (!ping.show || ping.preview) throw new Error('Leave Preview and check the console show name.')
      if (arm && (state.show !== ping.show || (resume ? !state.connection.startsWith(consoleKey(connected) + '#') : key !== state.connection))) throw new Error('Console show changed. Verify again.')
      const targets = planTargets(plan)
      const fullTargets = verificationTargets(plan)
      const numbers = targets.sequences.map(t => t.no)
      const known = lastRead.current
      const reuse = arm && known && known.plan === plan && known.session === session && known.dump.show === ping.show &&
        (resume ? known.console === consoleKey(connected) : known.key === key && performance.now() - known.at < REUSE_READ_MS)
      const readAt = performance.now()
      const result = reuse ? { success: true, dump: known.dump } : await importShow(readRange(fullTargets))
      requireFreshRead()
      if (!valid()) throw new Error('Connection changed. Verify again.')
      if (!result.success) {
        throw new Error(result.error || 'Could not verify the console.')
      }
      const { dump } = result
      if (dump?.show !== ping.show || dump.preview !== false) throw new Error('Show changed or Preview state is uncertain.')
      const problem = groupProblem(plan, session, dump)
      if (problem) throw new Error(problem)
      const errors = readProblems(dump, fullTargets)
      if (errors.length) throw new Error(errors[0])
      if (numbers.some(n => n < dump.seqRange[0] || n > dump.seqRange[1])) throw new Error('Some sequences are outside the verified range.')
      const problems = inventoryProblems(session.buildInventory, consoleKey(connected), dump, fullTargets)
      if (problems.length) throw new Error(problems[0])
      if (!reuse) {
        lastRead.current = { key, console: consoleKey(connected), plan, session, dump, at: readAt }
        // The read may have taken a while: confirm the show and Preview state as they are now.
        const after = await pingConsole()
        requireFreshRead()
        if (!valid()) throw new Error('Connection changed. Verify again.')
        if (!after.success || after.show !== ping.show || after.preview) throw new Error('Show changed during the read. Verify again.')
      }
      requireFreshRead()
      if (arm) {
        const { base, colour, position } = plan.sequences
        const keep = session.show?.holdOnLoss ? [base, colour, position].filter(n => numbers.includes(n)) : []
        for (;;) {
          try {
            await prepareLease(numbers, ping.show, valid, playbackProof(session.buildInventory,plan), plan.sequences.base, keep)
            break
          } catch (error) {
            // The desk ran out of time by itself and is fading out: that takes about a second.
            requireFreshRead()
            if (!resume || !valid() || !RELEASING.test(error.message)) throw error
            await new Promise(done => setTimeout(done, 300))
          }
        }
        requireFreshRead()
        if (!valid()) return
        if (resume) output.acknowledge()
      }
      recordVerified(consoleKey(connected), targets)
      requireFreshRead()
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
    canResume, resume: () => verify(true, true),
    state, armed, rehearsal, held, busy, example, listening: state.listening,
    blocked, canArm: !blocked && !state.listening && state.verified && matched && state.connection === connection && gateStatus(currentGate()).ok,
    verify, disarm,
    takeOver() {
      // Invalidate outstanding permission reads before an awaited reply can arm.
      generation.current++
      output.takeOver()
      engine.setListening(true)
    },
    resumePreview() {
      if (!output.resumePreview()) return false
      generation.current++
      forgetOutputTrust()
      engine.setListening(false)
      engine.resync()
      return true
    },
    rehearse() {
      if (getOutputState().listening) return
      generation.current++
      forgetOutputTrust()
      if (output.rehearse()) engine.resync()
    },
  }
}
