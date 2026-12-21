import { consoleKey, createGatedSend, gateStatus } from '../ma3/sendGate.js'
import { LOST_AFTER_MISSES, PING_INTERVAL_MS, PING_TIMEOUT_MS } from '../osc/heartbeat.js'
import { createSendQueue } from '../osc/sendQueue.js'

// A sleeping machine can resume queue timers before the heartbeat timer.
export const MAX_REPLY_AGE = LOST_AFTER_MISSES * PING_INTERVAL_MS + PING_TIMEOUT_MS + 1000
const SEND_TIMEOUT_MS = 4000
const CRASH_KEY = 'disco-pilot-unfinished-output'
const EFFECTS = ['hit', 'strobe']
// Electron locks the profile between processes. Within its renderer a second
// controller must not acknowledge an active owner's record, even while Off
// commands are draining. A new renderer after a crash has no in-memory owner.
const owners = new WeakMap()
const LOST_OWNER = 'Output ownership changed. Check effects at the original console.'

// A verification applies to one socket, including its command prefix, and one
// plan. A connection to the same address later still needs a fresh read.
export function connectionIdentity(status) {
  return `${consoleKey(status)}#${status.connectionId}`
}

export function acceptsShortcut(event) {
  if (event.repeat || event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false
  const { tagName, type = 'text', isContentEditable } = event.target || {}
  // Only typing blocks a shortcut. A switch, slider or menu that still has focus must not stop Blackout.
  const control = tagName === 'INPUT' && /^(checkbox|radio|range|button)$/.test(type)
  if (isContentEditable || tagName === 'TEXTAREA' || (tagName === 'INPUT' && !control)) return false
  // Space keeps operating a control reached with Tab.
  return !(event.key === ' ' && (control || tagName === 'BUTTON' || tagName === 'SELECT'))
}

// Take Over can replay the release after DISARM. Accept only one complete,
// immediate command on a known sequence. A prefix match would also accept a
// second command after a semicolon, ranges, and other unintended targets.
function effectProblem(actions, plan) {
  if (Object.keys(actions).length) return 'Recipe playback cannot use custom commands. Rebuild the setup.'
  if (plan.speedMasters?.beat != null && plan.speedMasters.beat === plan.speedMasters.move)
    return 'Choose separate speed masters for beat and movement in Setup before arming.'
  for (const effect of EFFECTS) {
    const target = plan.sequences[effect]
    if (target == null) continue
    const conflict = Object.keys(plan.sequences).find(key => key !== effect && String(plan.sequences[key]) === String(target))
    if (conflict) return `Use a separate sequence for ${effect} before arming. Sequence ${target} is assigned to ${conflict}.`
  }
  return ''
}

function isPlanShutdown(command, action, sequences) {
  command = command.replace(/ Fade 0(?:\.0+)?$/, '')
  if (action === 'level:dimmer') return command === `FaderMaster Sequence ${sequences.dimmer} At 0`
  if (action === 'size:movement') return command === `FaderTemp Sequence ${sequences.movement} At 0`
  const no = sequences[action.slice(4)]
  return action.startsWith('off:') && Number.isSafeInteger(no) && command === `Off Sequence ${no}`
}

export function createLiveOutput({
  status, getGate, send, expiry, note, onCommand, onDisarm = () => {}, now = Date.now, ticks = () => performance.now(), setTimer, storage,
  setDeliveryTimer = setTimeout, clearDeliveryTimer = clearTimeout,
}) {
  const listeners = new Set()
  const owner = Symbol('output controller')
  let marker = null, recovery = null, lastReply = null, lastTick = null
  // The wall clock also counts sleep, so it decides. It can be corrected backwards at any time: then the steady
  // clock says how old the reply is. NTP moving a millisecond must not end a show.
  const replyAge = () => { const age = now() - lastReply; return age >= 0 ? age : ticks() - lastTick }
  const replied = () => { lastReply = now(); lastTick = ticks() }
  try {
    marker = storage?.getItem(CRASH_KEY)
    const saved = marker && JSON.parse(marker)
    if (typeof saved?.show === 'string' && typeof saved.destination === 'string' &&
        Number.isFinite(saved.armedAt)) recovery = { show: saved.show, destination: saved.destination, armedAt: saved.armedAt }
  } catch { /* Older and damaged markers still require manual acknowledgement. */ }
  let state = {
    mode: 'rehearsal', listening: false, commands: [], pending: [], problem: '', interrupted: Boolean(marker),
    show: '', connection: '', draining: false, verified: false, recovery, deskPreview: false,
    resumable: false, // armed output was lost, and nobody has acknowledged it yet
  }
  const publish = patch => {
    state = { ...state, ...patch }
    for (const notify of [...listeners]) notify()
  }
  function ownsOutput() {
    try {
      return Boolean(marker) && owners.get(storage) === owner && storage.getItem(CRASH_KEY) === marker
    } catch { return false }
  }

  function forgetMarker(manual = false) {
    if (!marker) return true
    try {
      if (owners.has(storage) && owners.get(storage) !== owner) {
        publish({ interrupted: true, problem: 'Another controller owns output. Disarm it and wait for releases before acknowledging.' })
        return false
      }
      const current = storage.getItem(CRASH_KEY)
      // A clean shutdown by another controller may have removed the record
      // since this recovery panel opened. Never erase a replacement.
      if (current !== marker && !(manual && current == null)) throw Error()
      if (current != null) storage.removeItem(CRASH_KEY)
      owners.delete(storage)
      marker = null
      publish({ recovery: null })
      return true
    } catch {
      publish({ interrupted: true, problem: 'Recovery record changed or could not be cleared. Check the original console and reopen the app.' })
      return false
    }
  }

  function fresh() {
    if (!state.verified) return false
    if (replyAge() < MAX_REPLY_AGE) return true
    disarm('Console verification expired during a pause. Check the original console.', true)
    return false
  }

  let permission = null
  let config = null
  let generation = 0
  let shuttingDown = false
  // Track effects when their On actually leaves the queue. An Off is pending
  // until the transport accepts it. UDP cannot confirm the physical result.
  const active = new Map()
  const pending = new Map()
  const sameSocket = () => {
    const current = status()
    return current.ready && !current.building && connectionIdentity(current) === state.connection
  }
  const updatePending = () => {
    publish({ pending: [...pending.keys()], draining: [...pending.values()].some(entry => entry.sending) })
    if (!pending.size && state.mode !== 'armed' && !state.interrupted) forgetMarker()
  }
  const event = (command, action, mode) => {
    const entry = { at: now(), command, action }
    if (mode === 'rehearsal') publish({ commands: [...state.commands.slice(-99), entry] })
    onCommand({ ...entry, mode, type: 'command' })
  }

  // `sendFailed`: still try to release, but if that fails too the connection is gone and Resume show applies.
  function disarm(problem = '', lost = false, takingOver = false, sendFailed = false) {
    generation++
    blackRun = null
    const dropped = state.mode !== 'disarmed' || lost ? queue.clear() : []
    const wasArmed = state.mode === 'armed'
    if (wasArmed && !lost && replyAge() >= MAX_REPLY_AGE) {
      lost = true
      problem = 'Console verification expired. Check the original console.'
    }
    if (wasArmed && !lost && !sameSocket()) {
      lost = true
      problem = 'Connection changed. Check effects at the original console.'
    }
    if (wasArmed) {
      // A DISARM immediately after Blackout must finish its pre-authorised
      // shutdown, including zeroing the movement and dimmer faders.
      for (const { command, action, shutdown } of dropped) {
        if (shutdown) pending.set(action.replace(/^off:/, ''), { command, action })
      }
      for (const [effect, entry] of active) {
        if (!pending.has(effect)) pending.set(effect, entry)
      }
    }
    // With a desk lease, one atomic stop fences later starts, releases all
    // dispatched layers and confirms playback independently of UDP delivery.
    const release = wasArmed && expiry && !lost && ownsOutput()
    if (release) {
      pending.clear()
      pending.set('playback', { sending:true })
    }
    active.clear()
    onDisarm()
    publish({
      mode: 'disarmed', listening: state.listening || takingOver, verified: false, deskPreview: false,
      problem, interrupted: state.interrupted || (lost && (wasArmed || pending.size > 0)),
      resumable: state.resumable || (lost && wasArmed),
    })
    if (release) {
      updatePending()
      expiry.stop().then(() => {
        pending.delete('playback')
        updatePending()
      }, error => {
        pending.set('playback', { sending:false })
        publish({interrupted:true,resumable:state.resumable || sendFailed,problem:'Release unconfirmed. Check the original console. '+error.message})
        updatePending()
      })
      return
    }
    if (wasArmed && !lost && sameSocket()) {
      // Only previously authorised Off commands can finish after disarm.
      // No new action is accepted while they drain.
      for (const entry of pending.values()) {
        if (state.interrupted) break
        if (!entry.sending) dispatch(entry.command, entry.action)
      }
    }
    updatePending()
  }

  // The promise concerns local dispatch only. A stalled transport must not
  // leave the operator permanently stuck waiting for recovery.
  async function deliver(command, action, until) {
    let timer
    try {
      return await Promise.race([
        send(command, action, until),
        new Promise(resolve => {
          timer = setDeliveryTimer(() => resolve({ success: false, error: 'Local send timed out. Check the console.' }), SEND_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      return { success: false, error: error?.message }
    } finally { clearDeliveryTimer(timer) }
  }

  function dispatch(command, action, shutdown = false, until) {
    if (state.mode === 'rehearsal') { event(command, action, 'rehearsal'); return }
    const effect = action.replace(/^off:/, '')
    // The queue already removed this authorised shutdown. If dispatch loses
    // the socket, verification or ownership, disarm can only collect the tail.
    // Keep this release visible too, until delivery replaces and settles it.
    if (shutdown && state.mode === 'armed') pending.set(effect, { command, action })
    const cleanup = effect && pending.get(effect)
    const finishing = state.mode === 'disarmed' && cleanup && cleanup.command === command
    if (!finishing && state.mode === 'armed' && !fresh()) return
    if (!sameSocket()) {
      disarm('Connection changed. Check effects at the original console.', true)
      return
    }
    if (!finishing && (state.mode !== 'armed' || !gateStatus(getGate()).ok)) {
      disarm('Output permission expired.')
      return
    }
    const run = generation
    const gate = finishing ? permission : getGate()
    const accepted = createGatedSend({
      getGate: () => gate, note: () => {},
      send: () => {
        // Check at the point of dispatch, including each urgent or cleanup
        // send. Publish changes only after handing the command to transport,
        // so listeners cannot change ownership between the check and send.
        if (!ownsOutput()) {
          disarm(LOST_OWNER, true)
          return
        }
        let pendingChanged = false
        if (action === 'on:hit' || action === 'on:strobe') {
          const key = action.slice(3)
          active.set(key, { action: 'off:' + key, command: config.off[key] })
          pendingChanged = pending.delete(key)
        }
        let entry
        if (finishing || shutdown || (action.startsWith('off:') && EFFECTS.includes(effect))) {
          entry = { command, action, sending: true }
          pending.set(effect, entry)
          pendingChanged = true
        }
        const result = deliver(command, action, until)
        if (pendingChanged) updatePending()
        event(command, action, 'armed')
        result.then(reply => {
          if (entry && pending.get(effect) === entry) {
            entry.sending = false
            if (reply?.success) {
              pending.delete(effect)
              active.delete(effect)
            } else {
              // Keep the unresolved entry for a manual recovery decision.
              disarm(reply?.error || 'Off failed. Check the console.', true)
              return
            }
            updatePending()
          }
          if (run === generation && !reply?.success) {
            disarm(reply?.error || 'Send failed. Verify the console again.', false, false, true)
          }
        })
      },
    })(command, action)
    if (!accepted) disarm('The gate refused an output command.', true)
  }

  // One desk step for the whole blackout, repeated until the desk confirms it or the look comes back.
  let blackRun = null
  function startBlack() {
    if (!fresh()) return
    if (!sameSocket()) { disarm('Connection changed. Check effects at the original console.', true); return }
    if (!ownsOutput()) { disarm(LOST_OWNER, true); return }
    const run = blackRun = {}
    pending.set('blackout', { sending: true })
    updatePending()
    const current = () => run === blackRun && state.mode === 'armed'
    void (async () => {
      try {
        while (current()) if (await expiry.black()) break
        if (!current()) return
        pending.clear()
        active.clear()
        updatePending()
      } catch (error) {
        if (current()) disarm('Blackout not confirmed. Check the console. ' + error.message, true)
      }
    })()
  }
  function endBlack() {
    if (!blackRun) return
    blackRun = null
    if (pending.delete('blackout')) updatePending()
  }

  const queue = createSendQueue({ send: dispatch, now, setTimer })
  // Acknowledge, DISARM and setup changes must never release the operator's latch.
  // Returning from Listen Only always goes through an explicit offline preview.
  function enterRehearsal(resuming) {
    if (state.listening !== resuming || state.mode === 'armed' || pending.size || state.interrupted) return false
    generation++
    queue.clear()
    publish({ mode: 'rehearsal', listening: false, commands: [], verified: false, show: '', connection: '', problem: '' })
    return true
  }
  return {
    getState: () => state,
    diagnostics: () => {
      const age = state.verified && lastReply != null ? replyAge() : null
      return { ...queue.metrics(), age, current: age != null && age < MAX_REPLY_AGE }
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    configure(plan, actions = {}) {
      if (config && config.plan === plan && config.actions === actions) return
      if (state.mode !== 'rehearsal') disarm('Setup changed. Verify again.')
      else queue.clear()
      config = {
        plan, actions, sequences: { ...plan.sequences }, problem: effectProblem(actions, plan),
        on: Object.fromEntries(EFFECTS.map(key => [key, (plan.sequences[key] && 'On Sequence ' + plan.sequences[key])])),
        off: Object.fromEntries(EFFECTS.map(key => [key, (plan.sequences[key] && 'Off Sequence ' + plan.sequences[key])])),
      }
    },
    verify(connection, show) {
      if (state.mode !== 'disarmed' || state.listening || state.interrupted || pending.size || !status().ready || status().building || !show || connectionIdentity(status()) !== connection) return false
      replied()
      publish({ verified: true, connection, show, problem: '' })
      return true
    },
    fresh,
    confirmReply(connection, show) {
      if (connection !== state.connection || show !== state.show || !sameSocket() || !fresh()) return false
      if (state.mode === 'armed' && !ownsOutput()) {
        disarm(LOST_OWNER, true)
        return false
      }
      replied()
      return true
    },
    arm() {
      const gate = getGate()
      if (state.mode !== 'disarmed' || state.listening || state.interrupted || pending.size || !state.verified || !sameSocket() || !gateStatus(gate).ok || !config) return false
      if (config.problem) { publish({ problem: config.problem }); return false }
      if (!fresh()) return false
      const record = { show: state.show, destination: consoleKey(status()), armedAt: now() }
      try {
        if (owners.has(storage) || storage.getItem(CRASH_KEY)) {
          publish({ problem: 'Another output session has a recovery record. Check the console and reopen the app.' })
          return false
        }
        const value = JSON.stringify({ ...record, owner: globalThis.crypto.randomUUID() })
        owners.set(storage, owner)
        storage.setItem(CRASH_KEY, value)
        if (storage.getItem(CRASH_KEY) !== value) throw Error()
        marker = value
      } catch {
        if (owners.get(storage) === owner) owners.delete(storage)
        publish({ problem: 'Cannot save recovery details. Check local storage before arming.' })
        return false
      }
      permission = gate
      generation++
      queue.clear()
      publish({ mode: 'armed', problem: '', recovery: record })
      return true
    },
    disarm,
    /** The desk ignores starts while in Preview. Returns true when it has just left it and needs the look again. */
    setDeskPreview(on) {
      if (state.mode !== 'armed' || state.deskPreview === on) return false
      if (on) queue.clear()
      publish({ deskPreview: on })
      return !on
    },
    /** Commands the desk never ran. Wait while newer ones are queued: the next check compares again. */
    resend(lost) {
      if (state.mode !== 'armed' || state.deskPreview || blackRun || queue.depth()) return
      note(`Resent ${lost.length} command${lost.length === 1 ? '' : 's'} the desk did not receive`)
      for (const { command, action } of lost) queue(command, action)
    },
    takeOver() {
      if (!state.listening) disarm(state.problem, false, true)
    },
    rehearse: () => enterRehearsal(false),
    resumePreview: () => enterRehearsal(true),
    acknowledge() {
      if (state.mode === 'armed' || state.draining || !forgetMarker(true)) return
      queue.clear()
      pending.clear()
      publish({ interrupted: false, problem: '', verified: false, resumable: false })
      updatePending()
    },
    clearQueue() {
      if (state.mode === 'disarmed') return
      queue.clear()
      // sendDark emits this shutdown synchronously. Do not retain later
      // releases or adjustments from a different event.
      shuttingDown = true
      queueMicrotask(() => { shuttingDown = false })
      if (state.mode === 'armed' && expiry?.black) startBlack()
    },
    enqueue(command, action = 'custom', until) {
      if (state.mode === 'disarmed') return
      // Already carried by the one blackout request: record it, send nothing more.
      if (shuttingDown && blackRun) { event(command, action, 'armed'); return }
      if (blackRun && !action.startsWith('off:')) endBlack()
      if (state.deskPreview && !shuttingDown && !action.startsWith('off:')) return
      let effectRelease = false
      if (state.mode === 'armed') {
        // Guard before enqueue so a changed release cannot replace a queued
        // command or become a pre-authorised blackout action during DISARM.
        const effect = /^(on|off):(hit|strobe)$/.exec(action)
        if (effect) {
          const approved = config[effect[1]][effect[2]]
          if (!approved || approved === '-' || approved !== command.trim()) {
            disarm('Effect command changed. Check the original console and verify again.')
            return
          }
          effectRelease = effect[1] === 'off'
        }
      }
      if (queue.depth() >= 128 && !action.startsWith('off:')) {
        disarm('Command backlog exceeded the limit. Check the console.')
        return
      }
      // Action labels alone cannot authorise a custom command to run after
      // disarm. Keep the approved effect releases and the plan's own shutdown.
      const shutdown = shuttingDown && state.mode === 'armed' &&
        (effectRelease || isPlanShutdown(command, action, config.sequences))
      queue(command, action, shutdown, until)
    },
  }
}
