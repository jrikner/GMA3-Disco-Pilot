/** Offline calibration on the production renderer. No native OSC bridge. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const server = await preview({ preview:{host:'127.0.0.1',port:0}, logLevel:'error' })
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-webgl','--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport:{width:1024,height:700} })
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    const session = {
      name:'Club',tonightContexts:['rock'],show:{positionPreset:'2.1'}, // no movement without an approved base position
      fixtureGroups:[{maGroupName:'Heads',fixtureType:'Moving head',attributes:{pt:true,rgb:true}}],
    }
    if (!localStorage.getItem('disco-pilot')) localStorage.setItem('disco-pilot', JSON.stringify({version:3,state:{session}}))
    window.calls = []
    window.electronAPI = {
      onMicrophonePermission: () => () => {},
      profileList: async () => ({success:true,profiles:['Hall']}),
      profileLoad: async () => ({success:true,data:{session:{...session,name:'Hall'}}}),
      oscSend: async data => { window.calls.push(data); return {success:false} },
      oscConnect: async () => ({success:false}), onOscReceived: () => () => {},
    }
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const click = name => button(name).click()
  const calibration = () => page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.session.calibration)
  const open = async () => { await click('Tools'); await click('Calibrate') }
  const shot = async name => {
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
    assert(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
  }

  await page.goto(server.resolvedUrls.local[0])
  await click('Rehearse Club')
  const stage = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Lighting preview' }) })
  await stage.getByText(/^Corporate .*Ambient/).waitFor()
  await stage.getByText(/.+ · Stationary$/).waitFor()
  await open()
  await click('Smaller')
  await click('Slower')
  await click('Softer')
  await click('Play preview')
  await click('Pause')
  await click('Design')
  await click('Calibrate')
  assert.match(await button('Groove').innerText(),/55% · 0.75× · 55%/)
  assert.match(await button('Subtle').innerText(),/37% · 0.375× · 37%/)
  assert.equal(await calibration(),undefined)
  await shot('calibration-compact')
  await click('System')
  await click('Lock setup')
  await click('Calibrate')
  assert(await button('Save calibration').isDisabled())
  await click('System')
  await page.getByRole('dialog').getByRole('button', {name:'Unlock setup', exact:true}).click()
  await click('Calibrate')
  await click('Save calibration')
  const saved = await calibration()
  assert.deepEqual(saved.points,[null,{size:55,rate:.75,depth:55},null])
  await click('Reset calibration')
  await click('Undo')
  assert(await button('Save calibration').isDisabled())
  await page.getByRole('dialog').getByRole('button',{name:'Peak',exact:true}).click()
  await click('Smaller')
  await click('Close')
  assert.deepEqual(await calibration(),saved)
  assert.deepEqual(await page.evaluate(() => window.calls),[])
  await page.reload()
  await click('Rehearse Club')
  await open()
  assert.match(await button('Groove').innerText(),/55% · 0.75× · 55%/)
  assert.match(await page.getByRole('dialog').getByRole('button',{name:'Peak',exact:true}).innerText(),/Estimated/)
  await page.setViewportSize({width:1400,height:900})
  await click('Subtle')
  await click('Smaller')
  await click('Slower')
  await shot('calibration')
  await click('Close')
  await page.reload()
  await page.getByLabel('Open a saved setup').selectOption('Hall')
  await page.getByText(/Calibration · size/).waitFor()
  await click('Open in rehearsal')
  await open()
  assert.match(await button('Groove').innerText(),/Default/)
  assert.equal(await calibration(),undefined)
  await click('Keep Groove')
  await click('Save calibration')
  await click('Reset calibration')
  await click('Save calibration')
  assert.equal(await calibration(),null)
  assert.deepEqual(await page.evaluate(() => window.calls),[])
  assert.deepEqual(errors,[])
  console.log('Offline calibration passed')
} finally {
  await browser.close()
  await server.close()
}
