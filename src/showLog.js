// One plain text line per event, sent to the main process once a second. It writes a file per day.
// Logging can never delay or stop the show: a full buffer drops its oldest line.
let lines = [], timer = null

const two = n => String(n).padStart(2, '0')
const clock = at => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}` }

export function flushLog() {
  clearTimeout(timer)
  timer = null
  const batch = lines
  lines = []
  if (batch.length) globalThis.window?.electronAPI?.logAppend?.({ lines: batch })?.catch?.(() => {})
}
export function logLine(text, at = Date.now()) {
  if (!globalThis.window?.electronAPI?.logAppend) return
  lines.push(`${clock(at)} ${String(text).replace(/\s+/g, ' ').slice(0, 400)}`)
  if (lines.length > 1000) lines.shift()
  timer ??= setTimeout(flushLog, 1000)
}
globalThis.window?.addEventListener?.('pagehide', flushLog)
