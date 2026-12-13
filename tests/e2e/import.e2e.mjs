/**
 * Live check of "Import from console": the real Electron app against a
 * grandMA3 that is running with OSC input on (default 127.0.0.1:8000, no prefix).
 * Uses a throwaway profile, so the operator's saved setup is untouched.
 *
 *   node tests/e2e/import.e2e.mjs
 *   E2E_MA_HOST, E2E_MA_PORT, E2E_MA_PREFIX, E2E_SHOTS override the defaults.
 */
import { _electron as electron } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'disco-pilot-e2e-'))
const shots = process.env.E2E_SHOTS || ''

// Unpackaged Electron loads the renderer from the Vite dev server.
const vite = await createServer({ root, server: { port: 5173, strictPort: true }, logLevel: 'error' })
await vite.listen()
const app = await electron.launch({ args: [root, `--user-data-dir=${profile}`] })
try {
  const page = await app.firstWindow()
  await page.locator('button', { hasText: /set ?up|start|new/i }).first().click()
  await page.getByPlaceholder('192.168.1.100').fill(process.env.E2E_MA_HOST || '127.0.0.1')
  await page.locator('summary').first().click().catch(() => {})
  await page.locator('input[type="number"]').first().fill(process.env.E2E_MA_PORT || '8000')
  await page.getByPlaceholder('(none)').fill(process.env.E2E_MA_PREFIX || '')
  await page.locator('button', { hasText: /connect/i }).first().click()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Continue' }).click()

  await page.getByRole('button', { name: 'Import from console' }).click()
  await page.getByText(/\d+ groups, \d+ colour presets/).waitFor({ timeout: 15000 })
  // A second run re-opens the listening port and must get a complete answer too.
  await page.getByRole('button', { name: 'Import again' }).click()
  await page.getByRole('button', { name: 'Reading the show…' }).waitFor({ state: 'detached', timeout: 15000 })
  assert.equal(await page.getByRole('alert').count(), 0, 'second import should not fail')
  if (shots) await page.screenshot({ path: path.join(shots, 'import-review.png'), fullPage: true })
  const ticked = await page.locator('input[type="checkbox"]:checked').count()
  assert.ok(ticked >= 1, 'the review should pre-tick at least one group')

  await page.getByRole('button', { name: 'Apply to setup' }).click()
  await page.getByText('Applied.').waitFor()
  const names = await page.getByPlaceholder('e.g. Moving Heads or Group 3').evaluateAll((els) => els.map((e) => e.value))
  assert.ok(names.length >= 1 && names.every(Boolean), 'applied groups fill the Lights list')
  if (shots) await page.screenshot({ path: path.join(shots, 'import-applied.png'), fullPage: true })
  console.log(`import e2e ok: ${names.length} groups applied: ${names.join(', ')}`)
} finally {
  await app.close()
  await vite.close()
  fs.rmSync(profile, { recursive: true, force: true })
}
