import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createShowLog } = require('../electron/showLog.cjs')
const { validateAction } = require('../electron/boundary.cjs')

test('the show log keeps one capped file per day, in order, and drops the oldest days', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pilot-log-')), 'logs')
  let day = new Date(2026, 11, 20, 23, 59)
  const log = createShowLog({ dir, now: () => day, maxBytes: 60, keepDays: 2 })
  log.append(['one'])
  await log.append(['two', 'three'])
  assert.equal(fs.readFileSync(log.file(), 'utf8'), 'one\ntwo\nthree\n')
  await log.append(['x'.repeat(80)])
  await log.append(['late'])
  assert.equal(fs.readFileSync(log.file(), 'utf8'), 'one\ntwo\nthree\nLog full for today.\n')
  for (const d of [21, 22]) { day = new Date(2026, 11, d, 1); await log.append(['next']) }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['show-2026-12-21.log', 'show-2026-12-22.log'])
  fs.rmSync(dir, { recursive: true })
  await log.append(['still fine']).catch(() => {})
  fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})
test('only plain short lines may reach the log', () => {
  assert.equal(validateAction('log:append', { lines: ['ok'] }), true)
  for (const lines of [[], ['a\nb'], ['x'.repeat(501)], [1], 'text']) assert.equal(validateAction('log:append', { lines }), false)
})
test('commands, decisions and failed sends are written once a second with their time', async t => {
  const sent = []
  globalThis.window = { electronAPI: { logAppend: async ({ lines }) => { sent.push(...lines); return { success: true } } } }
  t.after(() => { delete globalThis.window })
  const { recordEvent } = await import('../src/dashboard/recorder.js')
  const { sendCmd } = await import('../src/osc/client.js')
  const { flushLog } = await import('../src/showLog.js')
  recordEvent({ type: 'output', mode: 'disarmed', reason: 'The console stopped\nanswering' }, new Date(2026, 11, 20, 23, 40, 5, 7).getTime())
  recordEvent({ type: 'command', mode: 'armed', action: 'cue', command: 'Goto Sequence 901 Cue 4' })
  await sendCmd('Off Sequence 9')
  assert.equal(sent.length, 0)
  flushLog()
  assert.equal(sent[0], '23:40:05.007 Output · disarmed · The console stopped answering')
  assert.match(sent[1], / armed · cue · Goto Sequence 901 Cue 4$/)
  assert.match(sent[2], /Send failed · not connected · Off Sequence 9$/)
})
