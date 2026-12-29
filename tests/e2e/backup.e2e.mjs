/** Muted local-only check of losing the main audio input. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Backup', show: { positionPreset: '2.1' },
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'rehearsal')
const { page, start, close } = await testRenderer(process.argv[2])
try {
  page.setDefaultTimeout(9000)
  await page.addInitScript(simulateDesk, { session, fixture })
  // Unplug by name: the track ends, the device leaves the list and cannot be opened.
  await page.addInitScript(() => {
    const media = navigator.mediaDevices, open = media.getUserMedia.bind(media), list = media.enumerateDevices.bind(media)
    window.opened = []
    media.enumerateDevices = async () => (await list()).filter(d => !window.unpluggedId || d.deviceId !== window.unpluggedId)
    media.getUserMedia = async constraints => {
      const id = constraints.audio?.deviceId?.exact
      if (id && id === window.unpluggedId) throw new DOMException('Requested device not found', 'NotFoundError')
      const stream = await open(constraints)
      window.opened.push({ id, stream })
      return stream
    }
    window.unplug = id => { window.unpluggedId = id; window.opened.at(-1).stream.getTracks().forEach(t => { t.stop(); t.dispatchEvent(new Event('ended')) }) }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await start()
  await button('Rehearse Backup').click()
  const input = page.getByLabel('Audio input', { exact: true })
  await button('Stop Listening').waitFor()
  await input.selectOption({ label: 'Fake Audio Input 1' })
  await page.waitForFunction(() => window.opened.at(-1).id)
  await button('Stop Listening').waitFor()
  const main = await input.inputValue()
  await button('Tools').click()
  await button('System').click()
  await page.getByLabel('Backup audio input').selectOption({ label: 'Fake Audio Input 2' })
  await button('Close').click()
  await page.waitForTimeout(500)

  const lost = Date.now()
  await page.evaluate(id => window.unplug(id), main)
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor({ timeout: 15000 })
  console.log('Backup took over after', Date.now() - lost, 'ms')
  assert.equal(await input.inputValue(), main, 'the chosen input stays the chosen input')
  assert.notEqual(await page.evaluate(() => window.opened.at(-1).id), main)
  if (process.env.E2E_SHOTS) await page.screenshot({ path: process.env.E2E_SHOTS + '/backup.png' })
  await page.waitForTimeout(6000)
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor()

  await page.evaluate(() => { window.unpluggedId = null })
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor({ state: 'detached', timeout: 25000 })
  await button('Stop Listening').waitFor()
  await page.waitForFunction(id => window.opened.at(-1).id === id, main)
  console.log('Back on the main input')

  // Stop means stop: no backup may start by itself.
  await button('Stop Listening').click()
  const count = await page.evaluate(() => window.opened.length)
  await page.waitForTimeout(6000)
  assert.equal(await page.evaluate(() => window.opened.length), count)
  console.log('Backup input passed')

  // A packaged app keeps its own Dante bridge, blocked in isolated mode, so this part needs the plain browser.
  if (process.argv[2]) { console.log('Dante part skipped in the packaged app'); await close(); process.exit(0) }

  // The same with a Dante transmitter as the main input. The app looks for it with muted checks and never leaves one open.
  const route = { kind: 'unicast', address: '10.0.0.3', source: '10.0.0.9', device: 'Desk', name: 'House', channel: 1, sampleRate: 48000, bits: 24, channels: 2, port: 4440, fpp: [16, 2] }
  await page.addInitScript(route => {
    const saved = JSON.parse(localStorage.getItem('disco-pilot'))
    if (saved.state.audioDeviceId !== 'dante:multicast') { Object.assign(saved.state, { audioDeviceId: 'dante:multicast', danteRoute: route }); localStorage.setItem('disco-pilot', JSON.stringify(saved)) }
    const callbacks = new Map(), open = window.danteOpen = new Map()
    window.danteStarts = []
    window.dante = { on: true, drop() { this.on = false; for (const id of open.keys()) callbacks.get(id)?.({ status: { state: 'error', message: 'No Dante audio.' } }) } }
    Object.assign(window.simulatedDesk ?? {}, {
      danteInterfaces: async () => [], danteOutput: async () => '',
      onDanteInput(id, cb) { callbacks.set(id, cb); return () => callbacks.delete(id) },
      async danteStart(id) {
        window.danteStarts.push(id)
        if (!window.dante.on) return { error: 'Desk is not on the Dante network.', invalid: true, missing: true }
        callbacks.get(id)?.({ status: { state: 'receiving', message: 'Receiving' } })
        open.set(id, setInterval(() => {
          callbacks.get(id)?.({ level: { peak: 0.3, a: 0.3, b: 0.3, rms: 0.1, packets: 16, interval: 1, health: 'delivered' } })
          if (!id.startsWith('meter-')) callbacks.get(id)?.({ samples: Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 20) * 0.3), at: Date.now() })
        }, 100))
        return { success: true }
      },
      async danteStop(id) { clearInterval(open.get(id)); open.delete(id); return { confirmed: true } },
    })
  }, route)
  await page.reload()
  await button('Rehearse Backup').click()
  await button('Start Listening').click()
  await button('Stop Listening').waitFor()
  assert.equal(await page.evaluate(() => window.danteOpen.size), 1)
  await page.evaluate(() => window.dante.drop())
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor({ timeout: 20000 })
  await page.waitForFunction(() => window.danteStarts.some(id => id.startsWith('meter-')), null, { timeout: 9000 })
  await page.evaluate(() => { window.dante.on = true })
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor({ state: 'detached', timeout: 40000 })
  await button('Stop Listening').waitFor()
  await page.waitForFunction(() => window.danteOpen.size === 1 && ![...window.danteOpen.keys()][0].startsWith('meter-'))
  console.log('Back on Dante')

  await page.evaluate(() => window.dante.drop())
  await page.getByText('Backup in use: Fake Audio Input 2').waitFor({ timeout: 20000 })
  await page.evaluate(() => { window.dante.on = true })
  await page.waitForFunction(() => [...window.danteOpen.keys()].some(id => id.startsWith('meter-')), null, { timeout: 9000 })
  await button('Stop Listening').click()
  await page.waitForFunction(() => window.danteOpen.size === 0, null, { timeout: 1500 })
  console.log('Dante backup passed, Stop Listening ends a check in flight')
} catch (error) {
  console.log(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally { await close() }
