/**
 * Dashboard states that need no console build: a silent input and the empty
 * tempo placeholder. Headless Chromium, muted, a fake microphone that plays an
 * all-zero WAV, and a recorder in place of the console.
 *
 *   npx vite build && node tests/e2e/dashboard.e2e.mjs
 */
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shots = process.env.E2E_SHOTS || ''

function silentWav(seconds = 30, sampleRate = 44100) {
  const data = Buffer.alloc(seconds * sampleRate * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-e2e-')), 'silence.wav')
  fs.writeFileSync(file, Buffer.concat([header, data]))
  return file
}

// A free port, so another tool on the old fixed one cannot stop the test.
const port = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const server = await preview({ root, preview: { port, strictPort: true }, logLevel: 'error' })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args: [
    '--mute-audio',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${silentWav()}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
})
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })

await page.addInitScript(() => {
  localStorage.setItem('disco-pilot', JSON.stringify({
    version: 2,
    state: {
      session: {
        name: 'Dashboard E2E',
        fixtureGroups: [{ id: 'g1', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { rgb: true } }],
        tonightContexts: ['edm'],
        actions: {},
      },
      osc: { host: '', port: 8000, prefix: 'gma3' },
      audioDeviceId: null,
      inputGain: 1.6,
      autoInputGain: false,
    },
  }))
  window.electronAPI = {
    oscConnect: async () => ({ success: false, error: 'no console in this test' }),
    oscSend: async () => ({ success: false }),
    oscStartReceive: async () => ({ success: true }),
    onOscReceived: () => () => {},
    oscDisconnect: async () => ({ success: true }),
    onMicrophonePermission: () => () => {},
    fileSave: async () => ({ success: true }),
    profileList: async () => ({ success: true, profiles: [] }),
    profileSave: async () => ({ success: true }),
    profileLoad: async () => ({ success: false }),
  }
})

try {
  await page.goto(`http://localhost:${port}/`)
  await page.getByRole('button', { name: /Continue: Dashboard E2E/ }).click()
  await page.getByText('On Stage').waitFor()

  // Empty tempo: a light placeholder with an accessible name, not a heavy dash.
  const tempo = page.getByLabel('no tempo yet')
  await tempo.waitFor({ timeout: 3000 })
  assert.notEqual((await tempo.innerText()).trim(), '–', 'no bare en dash at tempo size')
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'dashboard-empty-tempo.png') }) }

  // Silent input: a visible, announced hint naming the input and the picker.
  const hint = page.getByRole('status').filter({ hasText: /No signal/ })
  await hint.waitFor({ timeout: 15000 })
  assert.match(await hint.innerText(), /system default input/i)
  assert.match(await hint.innerText(), /input picker|Audio input/i)
  // Silence is no tempo: not the detector's 120 default.
  assert.equal(await page.getByLabel('no tempo yet').count(), 1, 'a silent input shows no tempo')
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-no-signal.png') })
  console.log('DASHBOARD E2E PASS')
} catch (error) {
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-failure.png') }).catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
