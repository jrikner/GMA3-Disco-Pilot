/** Muted local-only Band / DJ handover test. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const session = {
  name: 'Handover', show:{positionPreset:'2.1'},
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'rehearsal')
const {page,start,close}=await testRenderer(process.argv[2])
try {
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(simulateDesk,{session,fixture})
  async function capture(name) {
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const calls = () => page.evaluate(() => window.calls.map(c => c.cmd))
  const listen = async () => {
    await click('Take Over')
    await page.getByText('Listen Only', { exact: true }).first().waitFor()
    for (const name of ['ARM', 'Verify Console', 'DISARM']) assert.equal(await button(name).count(), 0)
  }
  const resume = async () => {
    const before = await calls()
    await click('Resume Preview')
    await page.getByText(/Rehearsal · Offline/).first().waitFor()
    assert.ok(await button('ARM').isDisabled())
    assert.deepEqual(await calls(), before, 'return to rehearsal must not contact the desk')
  }
  const verify = async () => {
    await click('Verify Console')
    await page.waitForSelector('button:enabled:text-is("ARM")')
  }
  const armWhite = async () => {
    await verify()
    await click('ARM')
    await button('DISARM').waitFor()
    await page.evaluate(() => { window.whiteStart = window.events.length; window.hit=JSON.parse(localStorage.getItem('disco-pilot')).state.session.buildInventory.targets.sequences.find(s=>s.label==='DP Hit').no })
    await click('All White')
    await page.waitForFunction(() => window.events.slice(window.whiteStart).includes('On Sequence '+window.hit))
  }

  await start()
  await click('Rehearse Handover')
  await click('Band')
  await capture('band')
  await click('Tools')
  for (const name of ['No automatic flash','No automatic strobe']) await page.getByLabel(name,{exact:true}).check()
  await click('Compare synthetic passage')
  await page.getByText(/0 automatic hits · 0 strobes [(]0 ms[)]/).nth(2).waitFor()
  assert.equal(await page.getByText(/0 automatic hits · 0 strobes [(]0 ms[)]/).count(),3)
  await capture('safe-compare')
  await page.getByLabel('No automatic flash',{exact:true}).uncheck()
  assert.equal(await page.getByText(/0 automatic hits ·/).count(),0)
  await page.getByLabel('No automatic flash',{exact:true}).check()
  await click('Save to setup')
  await click('Close')
  assert.deepEqual(await page.evaluate(()=>window.bad),[])
  await page.reload()
  await click('Rehearse Handover')
  await page.getByText('Rehearsal · Offline',{exact:true}).waitFor()
  assert.equal(await button('ARM').isDisabled(),true)
  assert.equal(await button('Band').getAttribute('aria-pressed'), 'true')
  await listen()
  await capture('listen-only')
  await click('Tools')
  await click('Audition')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-output-status'))
  for (const name of ['Preview blackout','End preview blackout']) {
    await click('Tools')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Use the desk for output',{exact:true}).waitFor()
    await dialog.getByRole('button',{name,exact:true}).click()
    await click('Close')
    assert.deepEqual(await calls(), [])
  }
  await page.getByText('Return preview settings').waitFor()
  const movement = page.getByRole('switch', {name:'Movement',exact:true})
  await movement.uncheck()
  await page.getByText(/Movement 0% · Dimmer depth/).waitFor()
  await page.getByText(/Stationary/).first().waitFor()
  await movement.check()
  await page.keyboard.press('d')
  await page.keyboard.press('r')
  await resume()
  assert.deepEqual(await calls(), [])

  // The pending verification cannot regain authority through sleep or clock rollback.
  for (const jump of [60000,-60000]) {
    await page.evaluate(() => { window.delayRead = true; window.lateReply = null })
    await click('Verify Console')
    await page.waitForFunction(() => !!window.lateReply)
    await page.evaluate(offset => {
      window.delayRead = false
      window.realClock = Date.now
      Date.now = () => window.realClock() + offset
      window.lateReply()
    }, jump)
    await page.getByText(/Verification expired during a pause/).first().waitFor()
    await page.evaluate(() => { Date.now = window.realClock })
    assert.ok(await button('ARM').isDisabled())
    assert.ok((await calls()).every(cmd=>cmd.startsWith('Lua ')))
  }
  await verify()
  await page.evaluate(()=>{
    window.stallArm=true
    window.lateReply = null
  })
  await click('ARM')
  await page.getByText(/Verification expired during a pause/).first().waitFor({timeout:18000})
  assert.ok(await button('ARM').isDisabled())
  assert.ok((await calls()).every(cmd=>cmd.startsWith('Lua ')))
  console.log('Expired ARM rejected after clock jumps and a 12.3 second transport stall')

  // Hold back the desk's confirmation during ARM, take over, then deliver that valid but obsolete result.
  await verify()
  await page.evaluate(() => { window.delayArm = true; window.lateReply = null })
  await click('ARM')
  await page.waitForFunction(() => !!window.lateReply)
  await listen()
  await page.evaluate(() => { window.delayArm = false; window.lateReply() })
  await page.waitForTimeout(300)
  assert.ok((await calls()).every(cmd => cmd.startsWith('Lua ')), 'late ARM must not start playback')
  await resume()

  await click('DJ')
  await capture('dj')
  assert.equal(await button('DJ').getAttribute('aria-pressed'), 'true')
  assert.equal(await button('Band').getAttribute('aria-pressed'), 'false')
  await verify()
  await click('ARM')
  await button('DISARM').waitFor()
  await page.evaluate(()=>{window.delayAccent=true})
  await click('Flash Accent')
  await click('Tools')
  const noStrobe = page.getByLabel('No automatic strobe',{exact:true})
  const original = await noStrobe.isChecked()
  await noStrobe.setChecked(!original)
  await page.waitForFunction(()=>window.accentDone)
  assert.equal(await noStrobe.isChecked(), !original)
  await page.evaluate(()=>{window.delayAccent=false})
  await click('Close')
  console.log('Unapplied design edit preserved across a timed Accent release')
  await page.evaluate(() => { window.whiteStart = window.events.length; window.hit=JSON.parse(localStorage.getItem('disco-pilot')).state.session.buildInventory.targets.sequences.find(s=>s.label==='DP Hit').no })
  await click('All White')
  await page.waitForFunction(() => window.events.slice(window.whiteStart).includes('On Sequence '+window.hit))
  await click('Tools')
  await click('Audition')
  await page.getByText(/Output armed · rehearsal/).waitFor()
  await page.getByText('Audition only · live output continues').waitFor()
  await capture('armed-audition')
  await click('Close')
  await listen()
  await page.waitForFunction(() => window.events.at(-1)==='check')
  const after = await calls()
  assert.deepEqual(await page.evaluate(()=>window.events.slice(-2)),['stop','check'])
  await capture('listen-only')
  await click('Tools')
  await click('Audition')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-output-status'))
  for (const name of ['Preview blackout','End preview blackout']) {
    await click('Tools')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Use the desk for output',{exact:true}).waitFor()
    await dialog.getByRole('button',{name,exact:true}).click()
    await click('Close')
    assert.deepEqual(await calls(), after)
  }
  await page.getByText('Return preview settings').waitFor()
  // Switch remains attached through the handover.
  await movement.uncheck()
  await page.getByText(/Movement 0% · Dimmer depth/).waitFor()
  await page.getByText(/Stationary/).first().waitFor()
  await movement.check()
  await page.keyboard.press('d')
  await page.keyboard.press('r')
  await page.waitForTimeout(1200)
  assert.deepEqual(await calls(), after, 'no late raises, layout updates or commands in Listen Only')
  await resume()
  assert.equal(await button('DJ').getAttribute('aria-pressed'), 'true')

  await armWhite()
  await page.evaluate(() => { window.failOff = true })
  await listen()
  await button('I checked the console').waitFor()
  assert.equal(await button('Resume Preview').and(page.locator(':enabled')).count(), 0)
  assert.ok(await page.evaluate(() => !!localStorage.getItem('disco-pilot-unfinished-output')))
  await click('I checked the console')
  await resume()
  assert.ok(await page.evaluate(() => window.calls.every(c => c.address === '/cmd')))
  await click('Tools')
  await page.getByRole('dialog').getByRole('button',{name:'Take Over',exact:true}).click()
  await page.getByText('Listen Only',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.bad),[])
  await page.reload()
  await click('Rehearse Handover')
  assert.equal(await button('Band').getAttribute('aria-pressed'),'true')
  assert.equal(await button('ARM').isDisabled(),true)
  assert.deepEqual(await calls(),[])
  assert.deepEqual(errors, [])
  assert.deepEqual(await page.evaluate(()=>window.bad),[])
  console.log('Offline Band / DJ handover passed')
} catch(error) {
  console.error((await page?.locator('body').innerText())?.slice(-1700),await page?.evaluate(()=>[window.bad,window.events.slice(-10)]))
  throw error
} finally {
  await close()
}
