/**
 * Console watch — a UDP send "succeeds" whether or not grandMA3 is there, so
 * the dashboard asks the console to answer on a fixed interval. After a few
 * missed answers the console is reported lost; when it answers again it is
 * reported found once. Only the operator may re-arm after a loss.
 *
 * Pure: the ping and the timers are injected.
 */

export const PING_INTERVAL_MS = 3000
export const PING_TIMEOUT_MS = 2000
export const LOST_AFTER_MISSES = 2 // worst case: lost 2 × 3 s + 2 s = 8 s after the last answer

/**
 * @param {{ ping: () => Promise<boolean>, onLost: () => void, onFound: () => void,
 *           setTimer?: Function, clearTimer?: Function }} deps
 */
export function createConsoleWatch({
  ping, onLost, onFound, onReply = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let timer = null
  let running = false
  let generation = 0
  let misses = 0
  let lost = false

  async function beat() {
    // Pings start on a fixed interval; each answers (or times out) before the next.
    timer = setTimer(beat, PING_INTERVAL_MS)
    const run = generation
    let answered = false
    try { answered = Boolean(await ping()) } catch { answered = false }
    if (!running || run !== generation) return
    if (answered) {
      onReply()
      misses = 0
      if (lost) { lost = false; onFound() }
    } else {
      misses += 1
      if (!lost && misses >= LOST_AFTER_MISSES) { lost = true; onLost() }
    }
  }

  return {
    start() {
      if (running) return
      generation += 1
      lost = false
      running = true
      misses = 0
      timer = setTimer(beat, PING_INTERVAL_MS)
    },
    stop() {
      running = false
      if (timer) clearTimer(timer)
      timer = null
    },
  }
}
