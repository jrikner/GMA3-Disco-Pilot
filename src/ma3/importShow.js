/**
 * Import from console — pushes the show reader (reader.js) to the console
 * and collects its answer.
 */

import * as oscClient from '../osc/client.js'
import { buildPingCommand, buildReaderCommands, IMPORT_ADDRESS, IMPORT_PORT, PING_ADDRESS, READER_INCOMPLETE, READER_MISSING } from './reader.js'

/**
 * Collects the numbered pieces of one answer. UDP can drop or reorder
 * packets, so pieces are stored by index and a gap means "run again".
 */
export function createAssembler(token) {
  const pieces = new Map()
  let total = null
  return {
    add([gotToken, index, count, payload] = []) {
      if (gotToken !== token) return { done: false }
      if (index === 0) return { done: false, error: String(payload || 'The console could not read the show.') }
      if (!Number.isInteger(count) || count < 1 || count > 32768 || !Number.isInteger(index)
        || index < 1 || index > count || (total !== null && total !== count)
        || typeof payload !== 'string' || payload.length > 4096 || (pieces.has(index) && pieces.get(index) !== payload)) {
        return { done: false, error: 'Inconsistent console reply. Read again.' }
      }
      total = count
      pieces.set(index, String(payload ?? ''))
      if (pieces.size < total) return { done: false }
      let text = ''
      for (let i = 1; i <= total; i += 1) text += pieces.get(i) ?? ''
      try {
        return { done: true, dump: JSON.parse(text) }
      } catch {
        return { done: false, error: 'The answer from the console was damaged. Run the import again.' }
      }
    },
    progress: () => (total ? `${pieces.size} of ${total} pieces arrived` : 'nothing arrived'),
  }
}

/**
 * Which of this computer's addresses the console should answer to: loopback
 * for a console on this machine, otherwise the address on the console's subnet.
 */
export function pickReplyAddress(consoleHost, localAddresses = []) {
  const host = String(consoleHost || '').trim()
  if (host === 'localhost' || host.startsWith('127.')) return '127.0.0.1'
  if (localAddresses.includes(host)) return host
  const shared = (a) => {
    const x = a.split('.')
    const y = host.split('.')
    let n = 0
    while (n < 4 && x[n] === y[n]) n += 1
    return n
  }
  return [...localAddresses].sort((a, b) => shared(b) - shared(a))[0] || null
}

/**
 * Send something to the console and wait for its answer on IMPORT_PORT.
 * `send(host, token)` does the sending; `onMessage(args)` returns the result
 * once the answer is complete, or nothing to keep waiting.
 */
export async function ask({ address, timeoutMs, replyHost, send, onMessage, onTimeout }) {
  const api = typeof window !== 'undefined' ? window.electronAPI : null
  if (!api?.oscStartReceive || !oscClient.isReady()) {
    return { success: false, error: 'Connect to the console first (Console step).' }
  }
  const status = oscClient.getStatus()
  const host = String(replyHost || '').trim() || status.replyHost || pickReplyAddress(status.host, status.localAddresses)
  if(status.replyHost && host!==status.replyHost) return {success:false,error:'Reply address conflicts with the active route via '+status.replyHost}
  if (!host) return { success: false, error: "Could not work out this computer's network address." }

  const listening = await api.oscStartReceive({ port: IMPORT_PORT })
  if (!listening?.success) return { success: false, error: listening?.error || `Could not listen on port ${IMPORT_PORT}.` }

  const token = 't' + crypto.randomUUID().replaceAll('-', '')
  let settle, timer, received = false
  const answer = new Promise((resolve) => { settle = resolve })
  const stopListening = api.onOscReceived((message) => {
    if (oscClient.getStatus().connectionId !== status.connectionId) return
    const sender = message.from?.replace(/^::ffff:/, '')
    if (status.peer && sender!==status.peer) return
    if (!status.peer && sender && /^\d+\.\d+\.\d+\.\d+$/.test(status.host) && sender !== status.host) return
    if (message.address !== address || message.args?.[0] !== token) return
    received = true
    const result = onMessage(message.args)
    if (result) settle(result)
  })

  try {
    if (oscClient.getStatus().connectionId !== status.connectionId) return { success: false, error: 'Connection changed.' }
    const sent = await send(host, token)
    if (!sent.success) return { success: false, error: sent.error || 'Could not send to the console.' }
    timer = setTimeout(() => settle({ success: false, timedOut: !received, error: onTimeout(host) }), timeoutMs)
    const result = await answer
    if (oscClient.getStatus().connectionId !== status.connectionId) return { success: false, error: 'Connection changed.' }
    return { ...result, replyHost: host }
  } catch (error) {
    return { success: false, error: error.message }
  } finally {
    clearTimeout(timer)
    stopListening?.()
  }
}

/** A console that says nothing may be listening on another prefix: name the address in use. */
function noAnswer() {
  return `grandMA3 did not answer: no answer to ${oscClient.cmdAddress()}. Check the OSC prefix on the console's OSC line matches.`
}

/** Does grandMA3 itself answer? Resolves `{ success, version, preview }` within `timeoutMs`. */
export async function pingConsole({ timeoutMs = 2000, replyHost, action = 'test' } = {}) {
  const start = Date.now()
  const id = oscClient.getStatus().connectionId
  const result = await ask({
    address: PING_ADDRESS,
    timeoutMs,
    replyHost,
    send: (host, token) => oscClient.sendCmd(buildPingCommand({ host, token }), { action }),
    onMessage: (args) => ['true', 'false'].includes(args[2]) && typeof args[1] === 'string' && args[1].trim() && (args[3] == null || typeof args[3] === 'string')
      ? { success: true, version: args[1], preview: args[2] === 'true', show: args[3]?.trim() || null }
      : { success: false, error: 'The console did not confirm its Preview state.' },
    onTimeout: () => noAnswer(),
  })
  if (result.success) oscClient.recordReply(id, result.version, Date.now() - start)
  return result
}

// Readers this app has uploaded over the current connection: what they read → their name on the desk.
const uploaded = new Map()
let uploadedOver = null

/** Read the show. `seqFrom`–`seqTo`: a block to check besides 901–1200 (the one Build will write). */
export async function importShow(options = {}) {
  const id = oscClient.getStatus().connectionId
  if (id !== uploadedOver) { uploaded.clear(); uploadedOver = id }
  const kind = JSON.stringify([Boolean(options.fixturesOnly), options.sequenceDetails])
  const known = uploaded.get(kind)
  if (known) {
    const result = await readShow(options, known, true)
    if (result.error !== READER_MISSING) return result
  }
  // The desk keeps one reader: the newest replaces it.
  uploaded.clear()
  const name = 'r' + crypto.randomUUID().replaceAll('-', '')
  let result = await readShow(options, name, false)
  if (result.error === READER_INCOMPLETE) result = await readShow(options, name, false) // a packet was lost on the way
  if (result.success) uploaded.set(kind, name)
  return result
}

function readShow({ timeoutMs = 20000, replyHost, seqFrom, seqTo, sequenceDetails, fixturesOnly = false }, keepAs, installed) {
  let assembler
  const block = Number.isInteger(seqFrom) && seqFrom >= 1 && Number.isInteger(seqTo) && seqTo >= seqFrom ? { seqFrom, seqTo } : {}
  return ask({
    address: IMPORT_ADDRESS,
    timeoutMs,
    replyHost,
    send: (host, token) => {
      assembler = createAssembler(token)
      return oscClient.runScript(buildReaderCommands({ host, token, fixturesOnly, sequenceDetails, keepAs, installed, ...block }), { intervalMs: 60 })
    },
    onMessage: (args) => {
      const state = assembler.add(args)
      if (state.error) return { success: false, error: state.error }
      return state.done ? { success: true, dump: state.dump } : null
    },
    onTimeout: (host) => {
      const progress = assembler?.progress() || 'nothing arrived'
      const hint = progress !== 'nothing arrived' ? 'The response was incomplete. Run the import again.'
        : oscClient.getStatus().lastReply ? 'The connection test answered, but the show read did not finish. Retry the read.'
        : noAnswer()
      return `No complete answer from the console (${progress}). Reply to ${host}:${IMPORT_PORT}. ${hint}`
    },
  })
}
