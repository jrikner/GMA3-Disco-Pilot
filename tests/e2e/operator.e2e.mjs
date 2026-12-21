/** Muted local-only checks of the operator screen. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Operator', show: { positionPreset: '2.1' },
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true, strobe: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'rehearsal')
const { page, start, close } = await testRenderer(process.argv[2])
const errors = []
try {
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(simulateDesk, { session, fixture })
  const button = name => page.getByRole('button', { name, exact: true })
  const toggle = name => page.getByRole('switch', { name, exact: true })
  const phase = () => page.getByLabel('Night phase')
  const blackout = () => page.getByText('Preview blackout', { exact: true }).first()
  await start()
  await button('Rehearse Operator').click()
  await page.getByText('Rehearsal · Offline', { exact: true }).waitFor()

  // BUG-011: shortcuts after using a switch, a menu, a slider and a button with the mouse.
  await toggle('Dimmer effect').locator('xpath=..').click()
  assert.equal(await toggle('Dimmer effect').isChecked(), false)
  await page.keyboard.press('Space')
  assert.equal(await toggle('Dimmer effect').isChecked(), false, 'Space taps tempo, it does not flip the switch back')
  await page.keyboard.press('b')
  await blackout().waitFor()
  await page.keyboard.press('b')
  await blackout().waitFor({ state: 'detached' })
  await toggle('Dimmer effect').locator('xpath=..').click()
  await phase().focus()
  await page.keyboard.press('b')
  await blackout().waitFor()
  await page.keyboard.press('b')
  const slider = page.getByLabel('Input gain')
  await slider.click()
  await page.keyboard.press('b')
  await blackout().waitFor()
  await page.keyboard.press('b')
  await toggle('Dimmer effect').focus()
  await page.keyboard.press('Space')
  assert.equal(await toggle('Dimmer effect').isChecked(), false, 'Tab users keep Space')
  await page.keyboard.press('Space')
  console.log('BUG-011 shortcuts passed')

  assert.deepEqual(errors, [])
} finally { await close() }
