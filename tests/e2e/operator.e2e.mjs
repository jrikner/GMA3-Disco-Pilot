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
  const phase = () => page.getByRole('group', { name: 'Night phase' })
  const phaseNow = () => phase().locator('[aria-pressed=true]').innerText()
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
  await page.getByLabel('Audio input', { exact: true }).focus()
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

  // FEAT-001, FEAT-002: both keys show that they are waiting, and a second A cancels.
  await page.keyboard.press('g')
  await page.locator('button', { hasText: 'On the next 1' }).waitFor()
  await page.locator('button', { hasText: 'On the next 1' }).waitFor({ state: 'detached' })
  await page.keyboard.press('a')
  await page.locator('button', { hasText: 'Drop armed' }).waitFor()
  if (process.env.E2E_SHOTS) await page.screenshot({ path: process.env.E2E_SHOTS + '/keys.png' })
  await page.keyboard.press('a')
  await page.locator('button', { hasText: 'Arm Next Drop' }).waitFor()
  console.log('Downbeat and Arm Next Drop passed')

  // IMP-009: H holds, a White tap latches, a held White key flashes, and losing the window lets go.
  const lit = name => page.locator('button[aria-pressed=true]', { hasText: name })
  await page.keyboard.press('h')
  await lit('Release Hold').waitFor()
  await page.keyboard.press('h')
  await page.locator('button', { hasText: 'Hold Look' }).waitFor()
  await page.keyboard.press('w')
  await lit('End All White').waitFor()
  await page.keyboard.press('w')
  await lit('End All White').waitFor({ state: 'detached' })
  await page.keyboard.down('w')
  await lit('End All White').waitFor()
  await page.waitForTimeout(350)
  await page.keyboard.up('w')
  await lit('End All White').waitFor({ state: 'detached' })
  await page.keyboard.down('w')
  await lit('End All White').waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await lit('End All White').waitFor({ state: 'detached' })
  await page.keyboard.up('w')
  await page.keyboard.press('e')
  await page.locator('button:disabled', { hasText: 'Flash Accent' }).waitFor()
  await page.locator('button:enabled', { hasText: 'Flash Accent' }).waitFor()
  console.log('IMP-009 keys passed')

  // BUG-051: the flash has a mute, and it says what it takes with it.
  await toggle('Flash and White').locator('xpath=..').click()
  assert.ok(await button('Flash Accent').isDisabled() && await button('All White').isDisabled())
  await page.getByText('Auto flash off').first().waitFor()
  await toggle('Flash and White').locator('xpath=..').click()
  assert.ok(await button('All White').isEnabled())

  await page.keyboard.press('w')
  await lit('End All White').waitFor()
  await toggle('Flash and White').locator('xpath=..').click()
  await lit('End All White').waitFor({ state: 'detached' })
  await toggle('Flash and White').locator('xpath=..').click()

  // BUG-050: eighth notes at 128 BPM read as 128, not as a speed the desk cannot reach.
  await page.evaluate(() => {
    const now = Date.now
    let at = now()
    Date.now = () => at
    const pad = document.querySelector('[title="Tap at least three times to set tempo"]')
    for (let i = 0; i < 6; i++) { setTimeout(() => pad.click(), i * 60); setTimeout(() => { at += 234.375 }, i * 60 + 30) }
    setTimeout(() => { Date.now = now }, 420)
  })
  await page.waitForTimeout(600)
  assert.equal(await page.getByTestId('bpm').innerText(), '128')
  await button('Use Auto Tempo').click()

  // IMP-008: a tapped tempo doubles and halves, and Auto Tempo releases it.
  for (let i = 0; i < 4; i++) { await page.getByTitle('Tap at least three times to set tempo').click(); await page.waitForTimeout(600) }
  const bpm = async () => Number(await page.getByTestId('bpm').innerText())
  const tapped = await bpm()
  await button('Double tempo').click()
  assert.equal(await bpm(), tapped * 2)
  const { assertPlaybackFits } = await import('./playbackFit.mjs')
  for (const [width, height] of [[1024, 700], [1280, 720], [1280, 800], [1170, 801], [1400, 900]]) {
    await page.setViewportSize({ width, height })
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/fit-${width}.png` })
    await assertPlaybackFits(page)
  }
  await button('Half tempo').click()
  assert.equal(await bpm(), tapped)
  await button('Use Auto Tempo').click()
  console.log('Half and double tempo passed')

  // IMP-011: the list appears with the first change and each entry puts one thing back.
  const changes = () => page.getByRole('button', { name: /^Changes \d/ })
  assert.equal(await changes().count(), 0)
  await button('Lift energy').click()
  await button('Peak').click()
  await button('Changes 2').click()
  if (process.env.E2E_SHOTS) await page.screenshot({ path: process.env.E2E_SHOTS + '/changes.png' })
  await button('Reset Phase Peak').click()
  assert.equal(await button('Peak').getAttribute('aria-pressed'), 'false')
  await button('Reset Energy 75%').click()
  await changes().waitFor({ state: 'detached' })
  console.log('IMP-011 live changes passed')

  // BUG-014: this run's choices survive Overview, and end when another setup opens.
  await button('Band').click()
  await button('Tools').click()
  for (const name of ['No automatic flash', 'No automatic strobe']) await page.getByLabel(name, { exact: true }).check()
  const apply = button('Apply')
  if (await apply.count()) await apply.click()
  await button('Close').click()
  await button('Main act').click()
  await page.getByText('Main act · next Peak').waitFor()
  await toggle('Automatic drops').locator('xpath=..').click()
  const before14 = [await phaseNow(), await page.getByText(/Auto flash .* Auto strobe/).innerText()]
  assert.match(before14[1], /flash off.*strobe off/)
  await button('Overview').click()
  await button('Rehearse Operator').click()
  assert.deepEqual([await phaseNow(), await page.getByText(/Auto flash .* Auto strobe/).innerText()], before14)
  assert.equal(await toggle('Automatic drops').isChecked(), false)
  assert.equal(await button('Band').getAttribute('aria-pressed'), 'true')
  console.log('BUG-014 run choices passed')

  // BUG-035: a cue that ended while Tools was open does not come back with Apply.
  await button('Reset trims').click()
  await page.getByText('Director cues').first().click()
  await page.getByLabel('Director cue', { exact: true }).selectOption('Bigger')
  await button('Run 16s').click()
  await page.getByText('Energy 85%', { exact: true }).first().waitFor()
  await button('Tools').click()
  await button('Design').click()
  await page.waitForTimeout(16500)
  await page.getByLabel(/^variation/).fill('70')
  await button('Apply').click()
  await button('Close').click()
  await page.getByText('Energy 50%').waitFor()
  console.log('BUG-035 cue values passed')

  // BUG-036: a failed save is said on the dashboard, and Tools does not claim it worked.
  await page.evaluate(() => { const real = Storage.prototype.setItem
    window.fullDisk = true
    Storage.prototype.setItem = function (k, v) { if (window.fullDisk && k === 'disco-pilot') throw Error('Disk full'); return real.call(this, k, v) } })
  await button('Tools').click()
  await page.getByLabel(/^variation/).fill('65')
  await button('Save to setup').click()
  await page.getByText('Not saved. Applied for this run only.').waitFor()
  await button('Close').click()
  await page.getByText(/Unsaved changes · Disk full/).waitFor()
  await page.evaluate(() => { window.fullDisk = false })
  await button('Retry autosave').click()
  await page.getByText(/Unsaved changes · Disk full/).waitFor({ state: 'detached' })
  console.log('BUG-036 save status passed')

  // BUG-017: frames stop without the stream ending. The worklet port goes quiet; the app must notice.
  await page.locator('button', { hasText: /^(Stop Listening|Cancel start|Stop retry)$/ }).click()
  await page.evaluate(() => {
    const real = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')
    Object.defineProperty(MessagePort.prototype, 'onmessage', { configurable: true, get: real.get,
      set(fn) { real.set.call(this, fn && (e => { if (!window.stalled) fn(e) })) } })
  })
  await button('Start Listening').click()
  await button('Stop Listening').waitFor()
  await page.waitForTimeout(2500)
  assert.equal(await page.getByText(/Audio stalled/).count(), 0, 'no false alarm while frames arrive')
  await page.evaluate(() => { window.stalled = true })
  await page.getByText(/Audio stalled/).waitFor()
  await page.evaluate(() => { window.stalled = false })
  await button('Stop Listening').waitFor()
  await page.getByText(/Audio stalled/).waitFor({ state: 'detached' })
  console.log('BUG-017 stalled audio passed')

  // BUG-013: a drawing error while armed must not release the lights.
  const arm = async () => {
    await button('Verify Console').click()
    await page.waitForSelector('button:enabled:text-is("ARM")')
    await button('ARM').click()
    await button('DISARM').waitFor()
  }
  await arm()
  assert.deepEqual(errors, [])
  await page.evaluate(() => {
    const real = Number.prototype.toFixed
    Number.prototype.toFixed = function (n) {
      if (!document.body.innerText.includes('The screen stopped working')) throw Error('Test drawing error')
      Number.prototype.toFixed = real
      return real.call(this, n)
    }
  })
  await page.getByText('The screen stopped working').waitFor()
  await page.getByText('Output is still live', { exact: false }).waitFor()
  const renewals = () => page.evaluate(() => window.events.filter(e => e === 'renew').length)
  const before = await renewals()
  await page.waitForTimeout(7000)
  assert.ok(await renewals() >= before + 2, 'the desk timer is still renewed')
  assert.ok(!(await page.evaluate(() => window.events)).includes('stop'))
  await button('Blackout').click()
  await page.waitForFunction(() => window.events.at(-1) === 'black' || window.events.includes('black'))
  assert.equal(await button('Reload').isDisabled(), true)
  await button('DISARM').click()
  await page.waitForFunction(() => window.events.includes('stop'))
  await page.waitForSelector('button:enabled:text-is("Reload")')
  await button('Reload').click()
  await button('Rehearse Operator').waitFor()
  console.log('BUG-013 crash screen passed')
} catch (error) { console.log((await page.locator('body').innerText()).slice(0, 1500)); throw error } finally { await close() }
