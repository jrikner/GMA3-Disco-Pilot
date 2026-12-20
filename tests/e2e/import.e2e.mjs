/**
 * Live check of "Import from console": the real Electron app against a
 * grandMA3 that is running with OSC input on (explicit address required).
 * Uses a throwaway profile, so the operator's saved setup is untouched.
 *
 *   E2E_HARDWARE=read-only-import E2E_MA_HOST=... E2E_MA_PORT=... node tests/e2e/import.e2e.mjs
 *   Optional E2E_MA_PREFIX, E2E_SHOTS. Requires a disposable station and free callback port 9124.
 *   Import reads show objects but installs temporary Lua helpers in the station process.
 */
import { _electron as electron } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.env.E2E_HARDWARE !== 'read-only-import') {
  console.log('SKIP hardware import. Explicit read-only opt-in and target required.')
  process.exit(0)
}
const { E2E_MA_HOST: host, E2E_MA_PORT: port } = process.env
assert.ok(host?.trim() && /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535,'Provide a console host and valid OSC port')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'disco-pilot-e2e-'))
const shots = process.env.E2E_SHOTS || ''

// Unpackaged Electron loads the renderer from the Vite dev server.
// Its own port, so it runs beside a normal `npm run dev`.
const vite = await createServer({ root, server: { host:'127.0.0.1', port:0 }, logLevel: 'error' })
await vite.listen()
let app
try {
  app = await electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--mute-audio', '--use-fake-device-for-media-stream'],
    env: { ...process.env, DISCO_DEV_URL: vite.resolvedUrls.local[0] },
  })
  assert.equal(fs.realpathSync(await app.evaluate(({app})=>app.getPath('userData'))),fs.realpathSync(profile))
  const page = await app.firstWindow()
  await page.getByRole('button',{name:'Set Up Console',exact:true}).click()
  await page.getByPlaceholder('192.168.1.100').fill(host)
  const connect = page.getByRole('button',{name:'Test Connection',exact:true})
  await page.locator('input[type="number"]').first().fill(port)
  await page.getByPlaceholder('(none)').fill(process.env.E2E_MA_PREFIX || '')
  await connect.click()
  await page.getByText(/grandMA3 [\d.]+ answered/).waitFor({ timeout: 8000 })
  if (shots) await page.screenshot({ path: path.join(shots, 'console-answered.png') })
  await page.getByRole('button', { name: "Next: Lights" }).click()

  await page.getByRole('button', { name: 'Import from console' }).click()
  await page.getByText(/\d+ groups, \d+ colour presets/).waitFor({ timeout: 15000 })
  // A second run re-opens the listening port and must get a complete answer too.
  await page.getByRole('button', { name: 'Import again' }).click()
  await page.getByRole('button', { name: 'Reading the show…' }).waitFor({ state: 'detached', timeout: 15000 })
  assert.equal(await page.getByRole('alert').count(), 0, 'second import should not fail')
  if (shots) await page.screenshot({ path: path.join(shots, 'import-review.png'), fullPage: true })
  const ticked = await page.locator('input[type="checkbox"]:checked').count()
  assert.ok(ticked >= 1, 'the review should pre-tick at least one group')

  page.once('dialog',d=>d.type()==='confirm' && d.message().startsWith('Apply the console selection') ? d.accept() : d.dismiss())
  await page.getByRole('button', { name: 'Apply to setup' }).click()
  await page.getByRole('button',{name:'Apply to setup'}).waitFor({state:'detached'})
  const names = await page.getByPlaceholder('e.g. Moving Heads or Group 3').evaluateAll((els) => els.map((e) => e.value))
  assert.ok(names.length >= 1 && names.every(Boolean), 'applied groups fill the Lights list')
  if (shots) await page.screenshot({ path: path.join(shots, 'import-applied.png'), fullPage: true })
  // On macOS the app outlives its window. Closing it and opening a new one must not
  // leave a dead socket behind ("Not running" on the next connection test).
  await page.close()
  const reopened = app.waitForEvent('window')
  await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'))
  const again = await reopened
  await again.locator('nav button', { hasText: 'Console' }).click()
  assert.equal(await again.getByLabel('Console IP address',{exact:true}).inputValue(),host)
  assert.equal(await again.getByLabel('Port',{exact:true}).inputValue(),port)
  assert.equal(await again.getByLabel('Prefix',{exact:true}).inputValue(),process.env.E2E_MA_PREFIX || '')
  await again.getByRole('button',{name:'Test Connection',exact:true}).click()
  await again.getByText(/grandMA3 [\d.]+ answered/).waitFor({ timeout: 8000 })

  console.log(`import e2e ok: ${names.length} groups applied: ${names.join(', ')}`)
} finally {
  await app?.close()
  await vite.close()
  fs.rmSync(profile, { recursive: true, force: true })
}
