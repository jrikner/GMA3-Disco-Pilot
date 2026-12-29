const fs = require('node:fs')
const path = require('node:path')

const NAME = /^show-\d{4}-\d\d-\d\d\.log$/
const two = n => String(n).padStart(2, '0')

/** Appends to one file per day in `dir`. A day stops at `maxBytes`; the newest `keepDays` files stay. */
function createShowLog({ dir, now = () => new Date(), maxBytes = 20e6, keepDays = 60 }) {
  let file = null, size = 0, full = false, busy = Promise.resolve()
  async function open(name) {
    await fs.promises.mkdir(dir, { recursive: true })
    const old = (await fs.promises.readdir(dir)).filter(n => NAME.test(n) && n !== name).sort()
    for (const n of old.slice(0, Math.max(0, old.length - keepDays + 1))) await fs.promises.rm(path.join(dir, n), { force: true })
    file = path.join(dir, name)
    size = await fs.promises.stat(file).then(s => s.size, () => 0)
    full = size >= maxBytes
  }
  async function write(lines) {
    const d = now()
    const name = `show-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.log`
    if (!file || path.basename(file) !== name) await open(name)
    if (full) return
    let text = lines.join('\n') + '\n'
    if (size + Buffer.byteLength(text) > maxBytes) { full = true; text = 'Log full for today.\n' }
    await fs.promises.appendFile(file, text, { mode: 0o600 })
    size += Buffer.byteLength(text)
  }
  return {
    // One write at a time, in order. A failed write must not block the next.
    append(lines) { return busy = busy.catch(() => {}).then(() => write(lines)) },
    file: () => file,
  }
}
module.exports = { createShowLog }
