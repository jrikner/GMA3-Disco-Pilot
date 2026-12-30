/** Offline output gates: Preview, a changed show, damaged and silent reads, held Enter and recovery. Run after vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Output test',
  fixtureGroups: [{ id: 'one', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { rgb: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'practice')
const { page, start, close } = await testRenderer(process.argv[2])
const errors = []
try {
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.addInitScript(simulateDesk, { session, fixture })
  const button = name => page.getByRole('button', { name, exact: true })
  const calls = () => page.evaluate(() => window.calls.length)
  const events = () => page.evaluate(() => window.events)
  const set = state => page.evaluate(s => Object.assign(window, s), state)
  const verified = () => page.waitForSelector('button:enabled:text-is("ARM")')
  await start()
  await button('Rehearse Output test').click()
  await page.getByText('Lighting preview').waitFor()
  await button('All White').click()
  await button('End All White').click()
  assert.equal(await calls(), 0, 'rehearsal sends nothing')

  await set({ deskPreview: true })
  await button('Verify Console').click()
  await page.getByText(/Leave Preview/).waitFor()
  assert.ok(await button('ARM').isDisabled())
  await set({ deskPreview: false })
  await button('Verify Console').click()
  await verified()
  assert.deepEqual(await events(), [], 'verifying only reads')

  await set({ otherShow: 'different' })
  await button('ARM').click()
  await page.getByText(/Console show changed/).waitFor()
  assert.deepEqual(await events(), [], 'nothing plays into another show')
  await set({ otherShow: '' })
  assert.ok(await button('ARM').isDisabled())
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()

  const blackout = page.getByRole('button', { name: /Blackout/ })
  await page.keyboard.press('Tab') // reach it by keyboard: a mouse click gives up focus on purpose
  await blackout.focus()
  await page.keyboard.down('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'true')
  await page.waitForTimeout(300)
  const dark = (await events()).length
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'true', 'holding Enter must not release Blackout')
  await page.waitForTimeout(600)
  assert.deepEqual((await events()).slice(dark).filter(c => /^(On |Goto |Fader\w+ .* At [1-9])/.test(c)), [])
  await page.keyboard.press('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'false', 'a new press can end Blackout')
  await button('All White').click()
  await page.waitForFunction(hit => window.events.includes('On Sequence ' + hit), fixture.hit)
  await button('DISARM').click()
  await button('Verify Console').waitFor()
  assert.equal((await events()).at(-1), 'stop', 'DISARM releases everything the app plays')

  await button('Rehearsal').click()
  const count = await calls()
  await page.keyboard.press('d')
  await page.waitForTimeout(500)
  assert.equal(await calls(), count)
  await set({ readMode: 'damaged' })
  await button('Verify Console').click()
  await page.getByText(/answer from the console was damaged/).waitFor()
  assert.equal(await button('Send anyway').count(), 0)
  await set({ readMode: 'silent' })
  await button('Verify Console').click()
  await button('Verify Console').waitFor({ timeout: 30000 }) // a read gives up after 20 s
  assert.equal(await button('Send anyway').count(), 0)
  assert.ok(await button('ARM').isDisabled())
  await set({ readMode: '' })
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()

  await set({ otherShow: 'changed while sending' })
  await page.getByText(/Show name changed on the console. Playback released/).first().waitFor()
  assert.ok(['stop', 'check'].includes((await events()).at(-1)) && (await events()).slice(-2).includes('stop'), 'a renamed or swapped show releases playback')
  await set({ otherShow: '' })
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()

  await set({ unplugged: 'cable' })
  await button('I checked the console').waitFor({ timeout: 30000 })
  await page.reload()
  await button('Review Output').click()
  const recovery = page.getByRole('alert').filter({ hasText: 'Output interrupted' })
  assert.match(await recovery.innerText(), /practice.*Armed/)
  assert.equal(await calls(), 0, 'nothing is sent before the operator has checked')
  await button('I checked the console').click()
  assert.equal(await button('Send anyway').count(), 0)
  assert.ok(await button('ARM').isDisabled())
  assert.deepEqual(await page.evaluate(() => window.bad), [])
  assert.deepEqual(errors, [])
  console.log('Offline output E2E passed')
} finally {
  await close()
}
