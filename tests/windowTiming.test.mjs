import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Timers in the window pace every command. Tests run with DISCO_ISOLATED, so a setting that
// differs there would hide a slow show.
test('the show window is never throttled, in tests or in production, and arming keeps the Mac awake', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /backgroundThrottling: false,/)
  assert.match(main, /powerSaveBlocker\.start\('prevent-app-suspension'\)/)
  assert.match(main, /render-process-gone', sleepAgain/)
})
