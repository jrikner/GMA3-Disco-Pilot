/**
 * Import from console — pushes the show reader (reader.js) to the console
 * and collects its answer.
 */

import * as oscClient from '../osc/client.js'
import { buildReaderCommands, IMPORT_ADDRESS, IMPORT_PORT } from './reader.js'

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

export async function importShow({ timeoutMs = 8000, replyHost } = {}) {
  const api = typeof window !== 'undefined' ? window.electronAPI : null
  if (!api?.oscStartReceive || !oscClient.isReady()) {
    return { success: false, error: 'Connect to the console first (Console step).' }
  }
  const status = oscClient.getStatus()
  const host = String(replyHost || '').trim() || pickReplyAddress(status.host, status.localAddresses)
  if (!host) return { success: false, error: "Could not work out this computer's network address." }

  const listening = await api.oscStartReceive({ port: IMPORT_PORT })
  if (!listening?.success) return { success: false, error: listening?.error || `Could not listen on port ${IMPORT_PORT}.` }

  const token = `t${Date.now().toString(36)}`
  const assembler = createAssembler(token)
  let settle
  const answer = new Promise((resolve) => { settle = resolve })
  const stopListening = api.onOscReceived(({ address, args }) => {
    if (address !== IMPORT_ADDRESS) return
    const state = assembler.add(args)
    if (state.error) settle({ success: false, error: state.error })
    else if (state.done) settle({ success: true, dump: state.dump })
  })
  const timer = setTimeout(() => settle({
    success: false,
    error: `No complete answer from the console (${assembler.progress()}). `
      + `It was asked to answer to ${host}:${IMPORT_PORT}; check that address and any firewall, then run the import again.`,
  }), timeoutMs)

  const sent = await oscClient.runScript(buildReaderCommands({ host, token }), { intervalMs: 60 })
  if (!sent.success) settle({ success: false, error: sent.error || 'Could not send to the console.' })
  const result = await answer
  clearTimeout(timer)
  stopListening?.()
  return { ...result, replyHost: host }
}
