/**
 * Losing the only audio input while live, with no backup named. Muted, local only. Build first with npx vite build.
 * backup.e2e.mjs covers a named backup; resume.e2e.mjs covers losing the console.
 */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Audio loss', show: { positionPreset: '2.1' },
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'rehearsal')
const { page, start, close } = await testRenderer(process.argv[2])
const errors = []
try {
  page.setDefaultTimeout(9000)
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(simulateDesk, { session, fixture })
  await page.addInitScript(() => {
    const media = navigator.mediaDevices, open = media.getUserMedia.bind(media)
    window.tries = 0
    window.streams = []
    media.getUserMedia = async constraints => {
      window.tries++
      if (window.refuse) throw new DOMException('Requested device not found', window.refuse)
      if (window.slow) await new Promise(resolve => { window.letIn = resolve })
      const stream = await open(constraints)
      window.streams.push(stream)
      return stream
    }
    window.unplug = () => window.streams.at(-1).getTracks().forEach(t => { t.stop(); t.dispatchEvent(new Event('ended')) })
    const Real = window.AudioContext
    window.AudioContext = class extends Real { constructor(...a) { super(...a); window.context = this } }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const listening = () => button('Stop Listening').waitFor()
  const tries = () => page.evaluate(() => window.tries)
  const openMics = () => page.evaluate(() => window.streams.flatMap(s => s.getTracks()).filter(t => t.readyState === 'live').length)
  const stillArmed = async why => {
    assert.equal(await button('DISARM').count(), 1, why)
    assert.ok(!(await page.evaluate(() => window.events)).includes('stop'), why)
  }
  await start()
  await button('Rehearse Audio loss').click()
  await listening()
  await button('Verify Console').click()
  await page.waitForSelector('button:enabled:text-is("ARM")')
  await button('ARM').click()
  await button('DISARM').waitFor()
  await page.waitForFunction(() => window.events.some(e => e.startsWith('Goto Sequence')))

  // The interface is unplugged: the look stays on the desk, keys still work, and it reconnects without a click.
  await page.evaluate(() => { window.refuse = 'NotFoundError'; window.unplug() })
  await page.getByText(/Audio input disconnected|Requested device not found/).first().waitFor()
  await stillArmed('losing audio does not release the show')
  const before = await page.evaluate(() => window.events.length)
  await button('Next Look').click()
  await page.waitForFunction(n => window.events.slice(n).some(e => e.startsWith('Goto Sequence')), before)
  const failed = await tries()
  await page.waitForFunction(n => window.tries >= n + 2, failed)
  await page.evaluate(() => { window.refuse = '' })
  await listening()
  assert.equal(await openMics(), 1)
  await stillArmed('reconnecting audio does not re-arm or release')
  console.log('Unplugged while live: show kept, reconnected by itself')

  // The input stays open but goes dead: no frames at all.
  const opened = await page.evaluate(() => window.streams.length)
  await page.evaluate(() => { window.context.resume = async () => {}; return window.context.suspend() })
  await page.waitForFunction(n => window.streams.length > n, opened, { timeout: 12000 })
  await listening()
  assert.equal(await openMics(), 1, 'the dead input is closed, not left open')
  await stillArmed('a stalled input does not release the show')
  console.log('Stalled input restarted')

  // Access refused: say so and stop asking.
  await page.evaluate(() => { window.refuse = 'NotAllowedError'; window.unplug() })
  await page.getByText(/Microphone blocked/).first().waitFor()
  const refused = await tries()
  await page.waitForTimeout(6000)
  assert.equal(await tries(), refused, 'a refusal is not retried')
  await stillArmed('a refused microphone does not release the show')

  // Stop while the input is still opening: it must not start listening afterwards.
  await page.evaluate(() => { window.refuse = ''; window.slow = true })
  await button('Start Listening').click()
  await page.waitForFunction(() => window.letIn)
  const stop = page.getByRole('button', { name: /Stop|Cancel/ }).first()
  await stop.click()
  await page.evaluate(() => { window.slow = false; window.letIn() })
  await page.waitForTimeout(3500)
  assert.equal(await openMics(), 0, 'a late microphone is closed again')
  await button('Start Listening').waitFor()
  await button('DISARM').click()
  await page.waitForFunction(() => window.events.includes('stop'))
  assert.deepEqual(await page.evaluate(() => window.bad), [])
  assert.deepEqual(errors, [])
  console.log('Audio loss while live passed')
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(0, 1500), await page.evaluate(() => [window.bad, window.tries, window.events.slice(-8)]))
  throw error
} finally { await close() }
