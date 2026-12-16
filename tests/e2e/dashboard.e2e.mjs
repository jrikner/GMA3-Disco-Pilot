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
    '--mute-audio', '--disable-webgl',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${silentWav()}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
})
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })

// Leave model assets available and verify a GPU failure keeps the dashboard usable.
page.on('pageerror', e => console.error(e))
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
  if (process.env.DJ_LOOPBACK) {
    await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('disco-pilot')).state.session
      window.electronAPI.profileSave = async () => ({ success: false, error: 'Test failure' })
      window.electronAPI.profileList = async () => ({ success: true, profiles: ['Comparison'] })
      window.electronAPI.profileLoad = async () => ({ success: true, data: { session: { ...session, name: 'Comparison' } } })
    })
    await page.getByRole('button', { name: 'Save Setup' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Test failure').waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByLabel('Open a saved setup').selectOption('Comparison')
    await page.getByText('Compare with Comparison').waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: 'Open in rehearsal' }).click()
  } else {
    await page.getByRole('button', { name: /Rehearse Dashboard E2E/ }).click()
  }
  await page.getByText('Lighting preview').waitFor()

  // Empty tempo: a light placeholder with an accessible name, not a heavy dash.
  const tempo = page.getByLabel('no tempo yet')
  await tempo.waitFor({ timeout: 3000 })
  assert.notEqual((await tempo.innerText()).trim(), '–', 'no bare en dash at tempo size')
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'dashboard-empty-tempo.png') }) }

  // Silent input: a visible, announced hint naming the input and the picker.
  const hint = page.getByRole('status').filter({ hasText: /No signal/ })
  await hint.waitFor({ timeout: 15000 })
  await page.getByText(/WebGL unavailable/).waitFor({ timeout: 5000 })
  assert.match(await hint.innerText(), /system default input/i)
  assert.match(await hint.innerText(), /input picker|Audio input/i)
  // Silence is no tempo: not the detector's 120 default.
  assert.equal(await page.getByLabel('no tempo yet').count(), 1, 'a silent input shows no tempo')
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-no-signal.png') })
  if (process.env.DJ_LOOPBACK) {
    const { testOperator } = await import('./operator.mjs')
    await testOperator(page)
  }
  if (!process.env.DJ_LOOPBACK) {
    const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4000})
    await page.setViewportSize({width:1024,height:700})
    await page.emulateMedia({reducedMotion:'reduce'})
    await click('Tools')
    await click('Compare synthetic passage')
    await page.getByText(/4 automatic hits/).waitFor({timeout:5000})
    await click('moderate')
    await click('Cinematic')
    await click('Stage')
    await click('Place at centre')
    await click('Open 3D rehearsal')
    await click('Capture A')
    await page.getByLabel('2D plan').check()
    if (shots) await page.screenshot({path:path.join(shots,'design.png')})
    await click('System')
    await page.getByText('Show preflight').waitFor({timeout:2000})
    await click('Lock setup')
    await click('Design')
    assert(await page.getByRole('button',{name:'Save to setup'}).isDisabled())
    await click('Apply')
    await click('Close')
    assert.equal(await page.evaluate(() => document.activeElement.textContent),'Tools')
    await page.getByText(/Cinematic · .*moderate/).waitFor({timeout:3000})
    await click('Hold Look')
    await click('Release Hold')
    await click('Director cues')
    await click('Run 16s')
    await page.getByRole('button',{name:/Undo Bigger/}).click({timeout:2000})
    await click('Tools')
    await page.getByRole('dialog').getByRole('button', {name:'Blackout', exact:true}).click()
    await page.getByRole('button', {name:'End Blackout', exact:true}).waitFor()
    if (shots) await page.screenshot({path:path.join(shots,'blackout.png')})
  }
  console.log('DASHBOARD E2E PASS')
} catch (error) {
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-failure.png') }).catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
