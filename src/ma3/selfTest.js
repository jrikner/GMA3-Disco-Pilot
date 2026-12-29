import { pingConsole } from './importShow.js'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Harmless numbered pings, one every half second. A late or lost one never delays the next. */
export async function measureLink({ seconds = 60, everyMs = 500, timeoutMs = 2000, ping = pingConsole, pause = wait,
  now = () => performance.now(), onProgress = () => {}, stopped = () => false } = {}) {
  const total = Math.round(seconds * 1000 / everyMs)
  const result = { sent: 0, answered: 0, lost: 0, worstMs: 0, preview: false }
  const waiting = []
  const start = now()
  for (let i = 0; i < total && !stopped(); i++) {
    const at = now()
    result.sent++
    waiting.push(Promise.resolve(ping({ timeoutMs, action: 'ping' })).catch(() => null).then(reply => {
      if (reply?.success) {
        result.answered++
        result.worstMs = Math.max(result.worstMs, Math.round(now() - at))
        if (reply.preview) result.preview = true
      } else result.lost++
      onProgress({ ...result, total })
    }))
    await pause(Math.max(0, start + (i + 1) * everyMs - now()))
  }
  await Promise.all(waiting)
  return { ...result, stopped: result.sent < total }
}

const MUST_PASS = ['Show', 'Console connection', 'Preview and targets', 'Audio', 'Effects']
/** Why this is not a go. Empty means go. */
export function noGoReasons(link, rows) {
  const reasons = []
  if (!link.answered) reasons.push('The desk answered none of the pings')
  else if (link.lost) reasons.push(`${link.lost} of ${link.sent} pings were lost`)
  if (link.worstMs > 1000) reasons.push(`The slowest reply took ${(link.worstMs / 1000).toFixed(1)} s`)
  if (link.preview) reasons.push('The desk was in Preview')
  for (const [name, status, detail] of rows)
    if (status === 'blocked' || (MUST_PASS.includes(name) && status !== 'pass')) reasons.push(`${name}: ${detail}`)
  return reasons
}
