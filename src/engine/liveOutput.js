import { consoleKey, createGatedSend, gateStatus } from '../ma3/sendGate.js'
import { LOST_AFTER_MISSES, PING_INTERVAL_MS, PING_TIMEOUT_MS } from '../osc/heartbeat.js'
import { createSendQueue } from '../osc/sendQueue.js'

// A sleeping machine can resume queue timers before the heartbeat timer.
const MAX_REPLY_AGE = LOST_AFTER_MISSES * PING_INTERVAL_MS + PING_TIMEOUT_MS + 1000
const SEND_TIMEOUT_MS = 4000
const CRASH_KEY = 'disco-pilot-unfinished-output'
const EFFECTS = ['hit', 'strobe']

// A verification applies to one socket, including its command prefix, and one
// plan. A connection to the same address later still needs a fresh read.
export function connectionIdentity(status) {
  return `${consoleKey(status)}#${status.connectionId}`
}

export function acceptsShortcut(event) {
  if (event.repeat || event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false
  if (event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName)) return false
  return !(event.target?.tagName === 'BUTTON' && event.key === ' ')
}

export function effectProblem(actions, plan) {
  if (plan.speedMasters?.beat != null && plan.speedMasters.beat === plan.speedMasters.move)
    return 'Choose separate speed masters for beat and movement in Setup before arming.'
  for (const effect of EFFECTS) {
    const on = actions['on:' + effect]?.trim()
    const off = actions['off:' + effect]?.trim()
    if (on === '-' || (!on && !plan.sequences[effect])) continue
    if (off === '-' || (on && !off) || (off && !on) || off?.includes('{') || (on && off === on)) return `Provide the matching Off command for the ${effect} override before arming.`
  }
  return ''
}

export function createLiveOutput({
  status, getGate, send, note, onCommand, onDisarm = () => {}, now = Date.now, setTimer, storage,
  setDeliveryTimer = setTimeout, clearDeliveryTimer = clearTimeout,
}) {
  const listeners = new Set()
  let marker = null, recovery = null, lastReply = null
  try {
    marker = storage?.getItem(CRASH_KEY)
    const saved = marker && JSON.parse(marker)
    if (typeof saved?.show === 'string' && typeof saved.destination === 'string' &&
        Number.isFinite(saved.armedAt)) recovery = saved
  } catch { /* Older and damaged markers still require manual acknowledgement. */ }
  let state = {
    mode: 'rehearsal', listening: false, commands: [], pending: [], problem: '', interrupted: Boolean(marker),
    show: '', connection: '', draining: false, verified: false, recovery,
  }
  const publish = patch => {
    state = { ...state, ...patch }
    for (const notify of [...listeners]) notify()
  }
  function forgetMarker() {
    if (!marker) return true
    try {
      if (storage.getItem(CRASH_KEY) !== marker) throw Error()
      storage.removeItem(CRASH_KEY)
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
    const elapsed = now() - lastReply
    if (elapsed >= 0 && elapsed < MAX_REPLY_AGE) return true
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

  function disarm(problem = '', lost = false, takingOver = false) {
    generation++
    const dropped = state.mode !== 'disarmed' || lost ? queue.clear() : []
    const wasArmed = state.mode === 'armed'
    if (wasArmed && !lost && (now() - lastReply >= MAX_REPLY_AGE || now() < lastReply)) {
      lost = true
      problem = 'Console verification expired. Check the original console.'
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
    active.clear()
    onDisarm()
    publish({
      mode: 'disarmed', listening: state.listening || takingOver, verified: false,
      problem, interrupted: state.interrupted || (lost && wasArmed),
    })
    if (wasArmed && !lost && sameSocket()) {
      // Only previously authorised Off commands can finish after disarm.
      // No new action is accepted while they drain.
      for (const entry of pending.values()) if (!entry.sending) dispatch(entry.command, entry.action)
    }
    updatePending()
  }

  // The promise concerns local dispatch only. A stalled transport must not
  // leave the operator permanently stuck waiting for recovery.
  async function deliver(command, action) {
    let timer
    try {
      return await Promise.race([
        send(command, action),
        new Promise(resolve => {
          timer = setDeliveryTimer(() => resolve({ success: false, error: 'Local send timed out. Check the console.' }), SEND_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      return { success: false, error: error?.message }
    } finally { clearDeliveryTimer(timer) }
  }

  function dispatch(command, action, shutdown = false) {
    if (state.mode === 'rehearsal') { event(command, action, 'rehearsal'); return }
    const effect = action.replace(/^off:/, '')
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
        if (action === 'on:hit' || action === 'on:strobe') {
          const key = action.slice(3)
          active.set(key, { action: 'off:' + key, command: config.off[key] })
          if (pending.delete(key)) updatePending()
        }
        let entry
        if (finishing || shutdown || (action.startsWith('off:') && EFFECTS.includes(effect))) {
          entry = { command, action, sending: true }
          pending.set(effect, entry)
          updatePending()
        }
        const result = deliver(command, action)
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
            disarm(reply?.error || 'Send failed. Verify the console again.')
          }
        })
      },
    })(command, action)
    if (!accepted) disarm('The gate refused an output command.', true)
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
      const age = state.verified && lastReply != null ? now()-lastReply : null
      return { ...queue.metrics(), age, current: age != null && age >= 0 && age < MAX_REPLY_AGE }
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    configure(plan, actions = {}) {
      if (config && config.plan === plan && config.actions === actions) return
      if (state.mode !== 'rehearsal') disarm('Setup changed. Verify again.')
      else queue.clear()
      config = {
        plan, actions, problem: effectProblem(actions, plan),
        off: Object.fromEntries(EFFECTS.map(key => [key, actions['off:' + key]?.trim() || 'Off Sequence ' + plan.sequences[key]])),
      }
    },
    verify(connection, show) {
      if (state.mode !== 'disarmed' || state.listening || state.interrupted || pending.size || !status().ready || status().building || !show || connectionIdentity(status()) !== connection) return false
      lastReply = now()
      publish({ verified: true, connection, show, problem: '' })
      return true
    },
    fresh,
    confirmReply(connection, show) {
      if (connection !== state.connection || show !== state.show || !sameSocket() || !fresh()) return false
      lastReply = now()
      return true
    },
    arm() {
      const gate = getGate()
      if (state.mode !== 'disarmed' || state.listening || state.interrupted || pending.size || !state.verified || !sameSocket() || !gateStatus(gate).ok || !config) return false
      if (config.problem) { publish({ problem: config.problem }); return false }
      if (!fresh()) return false
      const record = { show: state.show, destination: consoleKey(status()), armedAt: now() }
      try {
        if (storage.getItem(CRASH_KEY)) {
          publish({ problem: 'Another output session has a recovery record. Check the console and reopen the app.' })
          return false
        }
        const value = JSON.stringify(record)
        storage.setItem(CRASH_KEY, value)
        if (storage.getItem(CRASH_KEY) !== value) throw Error()
        marker = value
      } catch {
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
    takeOver() {
      if (!state.listening) disarm(state.problem, false, true)
    },
    rehearse: () => enterRehearsal(false),
    resumePreview: () => enterRehearsal(true),
    acknowledge() {
      if (state.mode === 'armed' || state.draining || !forgetMarker()) return
      queue.clear()
      pending.clear()
      publish({ interrupted: false, problem: '', verified: false })
      updatePending()
    },
    clearQueue() {
      if (state.mode === 'disarmed') return
      queue.clear()
      // sendDark emits this shutdown synchronously. Do not retain later
      // releases or adjustments from a different event.
      shuttingDown = true
      queueMicrotask(() => { shuttingDown = false })
    },
    enqueue(command, action = 'custom') {
      if (state.mode === 'disarmed') return
      if (queue.depth() >= 128 && !action.startsWith('off:')) {
        disarm('Command backlog exceeded the limit. Check the console.')
        return
      }
      const shutdown = shuttingDown && (action.startsWith('off:') || action === 'level:dimmer' || action === 'size:movement')
      queue(command, action, shutdown)
    },
  }
}
