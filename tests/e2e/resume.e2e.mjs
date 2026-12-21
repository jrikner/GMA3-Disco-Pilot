/** Muted local-only check of losing the console while live. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Resume', show: { positionPreset: '2.1' },
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'rehearsal')
const { page, start, close } = await testRenderer(process.argv[2])
try {
  page.setDefaultTimeout(7500)
  await page.addInitScript(simulateDesk, { session, fixture })
  const button = name => page.getByRole('button', { name, exact: true })
  const reads = () => page.evaluate(() => window.calls.filter(c => /f\('[^']+',\d+,'\w+'/.test(c.cmd)).length)
  const lose = async (how = true) => {
    await page.evaluate(how => { window.unplugged = how }, how)
    await button('Resume show').waitFor({ timeout: 20000 })
    await page.waitForTimeout(400)
  }
  await start()
  await button('Rehearse Resume').click()
  await button('Tools').click()
  await button('System').click()
  await page.getByLabel(/keep Base, Colour and Position on/).check()
  await button('Close').click()
  await button('Verify Console').click()
  await page.waitForSelector('button:enabled:text-is("ARM")')
  await button('Tools').click()
  await button('System').click()
  // FEAT-003: the self-test counts replies. SELF_TEST=1 waits out the full minute and reads the verdict.
  await button('Run 60 s self-test').click()
  await page.getByText(/^[3-9] of 120 pings sent · 0 lost/).waitFor()
  if (process.env.SELF_TEST) {
    await page.locator('[data-self-test]').waitFor({ timeout: 70000 })
    console.log(await page.locator('[data-self-test]').innerText())
    if (process.env.E2E_SHOTS) await page.screenshot({ path: process.env.E2E_SHOTS + '/selftest.png' })
  } else await button('Stop self-test').click()
  await button('Close').click()
  await page.getByText(/ARM sends · .+ · (phase|no night phase).* · auto flash (on|off) · auto strobe (on|off) · trims/).waitFor()
  if (process.env.E2E_SHOTS) await page.screenshot({ path: process.env.E2E_SHOTS + '/arm-line.png' })
  await button('ARM').click()
  await button('DISARM').waitFor()
  assert.ok(await page.evaluate(() => /local keep=\{\[\d+\]=true,\[\d+\]=true/.test(window.calls.map(c => c.cmd.match(/=\[==\[(.*)\]==\]/)?.[1] || '').join(''))), 'the desk knows what to keep')
  await page.getByText(/Desk confirmed Sequence \d+ Cue \d+ · \d+ ms/).waitFor()
  // One packet lost on the way: the next check finds it and sends it again.
  await page.evaluate(() => { window.dropGoto = 1 })
  await button('Next Look').click()
  await page.waitForFunction(() => window.dropped && window.events.lastIndexOf(window.dropped) > window.droppedAt, null, { timeout: 9000 })
  console.log('Lost command repeated')
  await lose()
  await page.getByText(/Position stay on until/).waitFor()

  // Nothing comes back by itself, and a press while the desk is still away changes nothing.
  await page.evaluate(() => { window.unplugged = false; window.events.length = 0 })
  await page.waitForTimeout(3500)
  assert.deepEqual(await page.evaluate(() => window.events), [])
  await page.evaluate(() => { window.unplugged = true })
  await button('Resume show').click()
  await page.getByText(/no answer to/).first().waitFor()
  await button('I checked the console').waitFor()

  // One press: no second read of the show, waits for the desk to finish its own release, whole look sent.
  const before = await reads()
  await page.evaluate(() => { window.unplugged = false; window.releasing = 2 })
  const at = Date.now()
  await button('Resume show').click()
  await button('DISARM').waitFor()
  console.log('Resume took', Date.now() - at, 'ms')
  assert.equal(await reads(), before)
  await page.waitForFunction(() => window.events.some(e => e.startsWith('Goto Sequence')))
  assert.equal(await button('Resume show').count(), 0)

  // This Mac's own cable: the send itself fails, and so does the release.
  await page.evaluate(() => { window.unplugged = 'here' })
  await button('Next Look').click({ timeout: 1000 }).catch(() => {}) // the engine's own next command may fail first
  await page.getByText(/Release unconfirmed/).first().waitFor()
  await button('Resume show').waitFor()
  await page.evaluate(() => { window.unplugged = false; window.events.length = 0 })
  await button('Resume show').click()
  await button('DISARM').waitFor()
  await page.waitForFunction(() => window.events.some(e => e.startsWith('Goto Sequence')))
  console.log('Resume after a failed send passed')

  // Another show on the desk: refused.
  await lose()
  await page.evaluate(() => { window.unplugged = false; window.otherShow = 'Other' ; window.events.length = 0 })
  await button('Resume show').click()
  await page.getByText(/Console show changed/).first().waitFor()
  assert.deepEqual(await page.evaluate(() => window.events), [])
  assert.equal(await button('DISARM').count(), 0)
  await button('I checked the console').click()
  await button('Resume show').waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => window.bad), [])
  console.log('Resume after a dropout passed')
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(0, 1500), await page.evaluate(() => [window.bad, window.events.slice(-10)]))
  throw error
} finally { await close() }
