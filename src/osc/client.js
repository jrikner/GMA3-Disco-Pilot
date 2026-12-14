/**
 * Console link — sends grandMA3 command-line commands over OSC.
 *
 * MA3 takes a command as one string on `/<prefix>/cmd` (the prefix is set per
 * OSC line on the console, "gma3" in most show files; it can be empty).
 * UDP sending happens in the Electron main process; without it (browser
 * preview, tests) commands are logged and dropped.
 */

const LOG_LIMIT = 200
// The OSC line prefix the app, its connection screen and scripts/capture-show-dump.mjs start from.
export const DEFAULT_OSC_PREFIX = 'gma3'

let settings = { host: '', port: 8000, prefix: DEFAULT_OSC_PREFIX }
let ready = false
let sentCount = 0
let lastError = null
let localAddresses = []
let connectionId = 0 // changes on every connect, so checks made on an older connection don't count
const log = []
const listeners = new Set()

function api() {
  return typeof window !== 'undefined' ? window.electronAPI : null
}

function notify() {
  for (const listener of listeners) {
    try { listener() } catch { /* a broken listener must not stop the show */ }
  }
}

function record(entry) {
  log.push(entry)
  if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT)
  notify()
}

export function cmdAddress(prefix = settings.prefix) {
  const clean = String(prefix ?? '').trim().replace(/^\/+|\/+$/g, '')
  return clean ? `/${clean}/cmd` : '/cmd'
}

export async function connect({ host, port, prefix = DEFAULT_OSC_PREFIX }) {
  settings = { host: String(host || '').trim(), port: Number(port) || 8000, prefix }
  ready = false
  connectionId += 1
  if (!api()?.oscConnect) {
    lastError = 'Console link needs the desktop app.'
    notify()
    return { success: false, error: lastError }
  }
  const result = await api().oscConnect({ host: settings.host, port: settings.port })
  ready = Boolean(result?.success)
  localAddresses = result?.localAddresses || []
  lastError = ready ? null : (result?.error || 'Could not open the OSC socket.')
  notify()
  return result
}

export async function disconnect() {
  ready = false
  notify()
  return api()?.oscDisconnect?.()
}

export function isReady() {
  return ready
}

/** A line in the log that is not a command, e.g. an automatic drop. */
export function note(text) {
  record({ ts: Date.now(), command: String(text), action: 'note', ok: true })
}

/**
 * Send one command-line command. Never throws: a failed send is logged and
 * reported in the return value so the show loop keeps running.
 */
export async function sendCmd(command, { action = null } = {}) {
  const text = String(command ?? '').trim()
  if (!text) return { success: false, error: 'Empty command' }
  const entry = { ts: Date.now(), command: text, action, ok: false }
  if (!ready) {
    entry.error = 'not connected'
    record(entry)
    return { success: false, error: 'Not connected' }
  }
  try {
    const result = await api().oscSend({ address: cmdAddress(), args: [text] })
    entry.ok = Boolean(result?.success)
    if (!entry.ok) entry.error = result?.error || 'send failed'
  } catch (error) {
    entry.error = error?.message || 'send failed'
  }
  if (entry.ok) sentCount += 1
  lastError = entry.ok ? null : entry.error
  // Layout status and the console heartbeat go out every few seconds; logging
  // them would push the show's own commands out of the log. A failed one is still worth seeing.
  if (entry.ok && (action === 'layout' || action === 'ping')) notify()
  else record(entry)
  return { success: entry.ok, error: entry.error }
}

/**
 * Send a list of commands in order with a pause between them, so the console
 * can finish each store before the next one arrives.
 */
export async function runScript(commands, { intervalMs = 80, onProgress, shouldStop } = {}) {
  let sent = 0
  for (const command of commands) {
    if (shouldStop?.()) break
    const result = await sendCmd(command, { action: 'build' })
    if (!result.success) return { success: false, sent, error: result.error }
    sent += 1
    onProgress?.(sent, commands.length)
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return { success: sent === commands.length, sent }
}

export function getLog() {
  return log
}

export function getStatus() {
  return { ready, sentCount, lastError, localAddresses, connectionId, ...settings }
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
