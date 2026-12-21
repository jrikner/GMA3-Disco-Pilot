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
} catch (error) {
  console.log(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally { await close() }
