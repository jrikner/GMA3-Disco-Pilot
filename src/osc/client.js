/**
 * Console link — sends grandMA3 command-line commands over OSC.
 *
 * MA3 takes a command as one string on `/<prefix>/cmd` (the prefix is set per
 * OSC line on the console). With no prefix the address is /cmd.
 * UDP sending happens in the Electron main process; without it (browser
 * preview, tests) commands are logged and dropped.
 */

import { logLine } from '../showLog.js'

const LOG_LIMIT = 200
// The OSC line prefix the app, its connection screen and scripts/capture-show-dump.mjs start from.
export const DEFAULT_OSC_PREFIX = ''

let settings = { host: '', port: 8000, prefix: DEFAULT_OSC_PREFIX }
let ready = false
let sentCount = 0
let lastError = null
let localAddresses = []
let connectionId = 0 // changes on every connect, so checks made on an older connection don't count
let building = false
let connecting = false
let lastReply = null
let route = {}
export function invalidateDestination() {
  connectionId++
  ready=false
  lastReply=null
  route={}
  notify()
}

export function beginBuild() {
  if (!ready || building || connecting) return null
  building = true
  notify()
  let released = false
  return () => {
    if (released) return
    released = true
    building = false
    notify()
  }
}

export function matchesDestination({ host, port, prefix = DEFAULT_OSC_PREFIX } = {}) {
  return ready && settings.host === String(host ?? '').trim() && settings.port === Number(port)
    && cmdAddress(prefix) === cmdAddress()
}

export function recordReply(id, version, elapsed) {
  if (id !== connectionId) return
  lastReply = { version, elapsed, at: Date.now() }
  notify()
}

const log = []
const listeners = new Set()

function api() {
  return typeof window !== 'undefined' ? window.electronAPI : null
}

function notify() {
  for (const listener of [...listeners]) {
    try { listener() } catch { /* a broken listener must not stop the show */ }
  }
}

function record(entry) {
  if (!entry.ok) logLine(`Send failed · ${entry.error} · ${entry.command}`, entry.ts)
  log.push(entry)
  if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT)
  notify()
}

export function cmdAddress(prefix = settings.prefix) {
  const clean = String(prefix ?? '').trim().replace(/^\/+|\/+$/g, '')
  return clean ? `/${clean}/cmd` : '/cmd'
}

export async function connect({ host, port, prefix = DEFAULT_OSC_PREFIX }) {
  if (building || connecting) return { success: false, error: 'Connection busy. Wait for the current operation to finish.' }
  if (!String(host ?? '').trim() || !Number.isInteger(Number(port)) || port < 1 || port > 65535)
    return { success: false, error: 'Enter a destination and a valid port.' }
  settings = { host: String(host).trim(), port: Number(port), prefix }
  lastReply = null
  sentCount = 0
  localAddresses = []
  ready = false
  const id = ++connectionId
  route={}
  if (!api()?.oscConnect) {
    lastError = 'Console link needs the desktop app.'
    notify()
    return { success: false, error: lastError }
  }
  connecting = true
  notify()
  let result
  try {
    result = await api().oscConnect({ host: settings.host, port: settings.port })
  } catch (error) {
    result = { success: false, error: error.message }
  } finally {
    connecting = false
  }
  if (id!==connectionId) return {success:false,error:'Destination changed.'}
  ready = Boolean(result?.success)
  if(ready) route={peer:result.peer,replyHost:result.replyHost,iface:result.iface}
  localAddresses = result?.localAddresses || []
  lastError = ready ? null : (result?.error || 'Could not open the OSC socket.')
  notify()
  return result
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
  const id = connectionId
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
  if (id !== connectionId) return { success: false, error: 'Connection changed during send.' }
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
  const id = connectionId
  let sent = 0
  for (const command of commands) {
    if (id !== connectionId) return { success: false, sent, error: 'Connection changed. Script stopped.' }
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
  return { ready, building, connecting, lastReply, sentCount, lastError, localAddresses, connectionId, ...settings,...route }
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
