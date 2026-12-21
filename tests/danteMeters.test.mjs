import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { meterBank } = createRequire(import.meta.url)('../electron/danteMeters.cjs')

test('levels clear when the window stops renewing, and return with the next renewal', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const sent = []
  let open = 0, report
  const bank = meterBank([{}], rows => sent.push(rows.length), (_, fn) => { open++; report = fn; return () => { open-- } })
  report({ tx: [] })
  t.mock.timers.tick(125)
  assert.equal(sent.at(-1), 1)
  for (let i = 0; i < 40; i++) { report({ tx: [] }); t.mock.timers.tick(125) }
  assert.deepEqual([sent.at(-1), open], [0, 0], 'cleared and closed')
  const count = sent.length
  t.mock.timers.tick(2000)
  assert.equal(sent.length, count)
  bank.renew()
  report({ tx: [] })
  t.mock.timers.tick(125)
  assert.deepEqual([sent.at(-1), open], [1, 1])
  bank.stop()
  bank.renew()
  assert.equal(open, 0, 'closed for good')
})
