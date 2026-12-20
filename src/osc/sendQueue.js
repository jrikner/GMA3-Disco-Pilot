/**
 * One paced queue for every live command (engine, live layout, rehearsals), so
 * features firing on the same beat cannot burst the console's command line.
 * A newer command for the same thing (a sequence's state, its level, a speed
 * master) replaces an older queued one: a Goto/On/Off in its place, a level at the end. Hit changes and the strobe release never wait.
 * Build and show import pace themselves (client.runScript) and do not use this.
 */

// ponytail: guessed, not measured on a console. Raise it if a busy drop looks late; lower it if
// the console's command line falls behind.
export const LIVE_MAX_PER_SECOND = 20

const URGENT = new Set(['on:hit', 'off:hit', 'off:strobe'])
// A movement restart is temp 0, Goto, Off, temp level: its temp 0 and its Off must not replace, or be
// replaced by, the Goto and the level around them.
const KEEP = new Set(['stop:movement', 'restart:movement'])

/** What a command sets, so a newer one can replace it in the queue; null for commands that never replace. */
export function supersedeKey(command) {
  const text = String(command).trim()
  let m = text.match(/^Master 3\.(\d+)\b/i)
  if (m) return `master:${m[1]}`
  m = text.match(/^FaderMaster Sequence (\d+)\b/i)
  if (m) return `level:${m[1]}`
  m = text.match(/^FaderTemp Sequence (\d+)\b/i)
  if (m) return `temp:${m[1]}`
  m = text.match(/^(?:Goto|On|Off) Sequence (\d+)\b/i)
  if (m) return `seq:${m[1]}`
  // Layout status lines send only the tiles that changed since the last line: none may be dropped.
  return null
}

export function createSendQueue({
  send,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  perSecond = LIVE_MAX_PER_SECOND,
}) {
  const gap = 1000 / perSecond
  let queue = []
  let lastAt = -Infinity
  let waiting = false
  const dispatchTimes = []

  const out = (command, action, shutdown, until) => { lastAt = now()
    dispatchTimes.push(lastAt)
    if (dispatchTimes.length > 512) dispatchTimes.shift()
    send(command, action, shutdown, until) }
  // The live sender checks verification age at dispatch. On a backwards
  // wall-clock jump it must see the reversal before the clock catches up.
  function remainingGap() {
    const t = now()
    return t < lastAt ? 0 : Math.max(0, lastAt + gap - t)
  }
  const schedule = () => {
    if (waiting || !queue.length) return
    waiting = true
    // Always a timer, even when quiet: a burst queued in one tick is complete before any of it goes,
    // so a hit queued in the same tick is first.
    setTimer(drain, remainingGap())
  }
  function drain() {
    waiting = false
    // A hit may have gone out since this was scheduled: keep the gap after it.
    if (remainingGap() > 0) { schedule(); return }
    const next = queue.shift()
    if (next) out(next.command, next.action, next.shutdown, next.until)
    schedule()
  }

  function enqueue(command, action, shutdown = false, until) {
    // Custom strobe commands (e.g. Go+ or a macro) may have no parseable
    // sequence key. Never let a queued start follow its urgent release.
    if (action === 'off:strobe' || action === 'on:strobe') {
      queue = queue.filter(q => q.action !== 'on:strobe')
    }
    const key = KEEP.has(action) ? null : supersedeKey(command)
    // The engine can change cues again before a pending Goto goes out.
    // Replace the restart around that Goto, keeping its master raise since
    // the engine can omit an unchanged master on the second transition.
    if (action === 'stop:movement') {
      const goto = queue.find(q => q.action?.startsWith('movement:'))
      if (goto) {
        queue = queue.filter(q => !KEEP.has(q.action) && q.action !== 'size:movement')
        queue.splice(queue.indexOf(goto), 0, { command, action, key, shutdown, until, queuedAt: now() })
        return
      }
    }
    // An Off drops a queued master or temp raise of its sequence: raising either after the Off would start
    // the sequence again. A queued level 0 stays. The restart Off (KEEP) is followed by its own raise.
    const off = key?.startsWith('seq:') && /^Off /i.test(String(command).trim()) ? key.slice(4) : null
    if (off) {
      queue = queue.filter((q) => !(q.key === `level:${off}` || q.key === `temp:${off}`)
        || !(Number(String(q.command).match(/\bAt\s+([\d.]+)/i)?.[1]) > 0))
    }
    // A Goto/On/Off takes the place of the one it replaces; a level goes last. So a layer's Goto stays
    // ahead of its master raise (raising a master first would start the sequence at cue 1).
    const at = key?.startsWith('seq:') && !URGENT.has(action) ? queue.findIndex((q) => q.key === key) : -1
    if (at >= 0) { queue[at] = { command, action, key, shutdown, until, queuedAt: now() }; queue = queue.filter((q, i) => i === at || q.key !== key); return }
    if (key) queue = queue.filter((q) => q.key !== key)
    if (URGENT.has(action)) out(command, action, shutdown, until)
    else { queue.push({ command, action, key, shutdown, until, queuedAt: now() }); schedule() }
  }
  // An old drain callback may still run. It sees only the new queue.
  enqueue.clear = () => {
    const dropped = queue
    queue = []
    return dropped
  }
  enqueue.depth = () => queue.length
  enqueue.metrics = () => {
    const t = now()
    return { depth:queue.length, oldestMs:queue.reduce((age,q) => Math.max(age,t-q.queuedAt),0),
      perSecond:dispatchTimes.filter(at => t >= at && t-at < 1000).length }
  }
  return enqueue
}
