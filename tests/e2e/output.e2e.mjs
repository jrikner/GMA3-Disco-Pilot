/** Offline dashboard verification. Run after vite build with node tests/e2e/output.e2e.mjs. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { recipeFixture } from './recipeFixture.mjs'

const session = {
  name: 'Output test',
  fixtureGroups: [{ id: 'one', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { rgb: true } }],
  tonightContexts: ['edm'], actions: {},
}
const fixture = recipeFixture(session, 'practice')
const server = await preview({
  build: { outDir: process.env.E2E_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
})
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args: ['--use-fake-device-for-media-stream', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.addInitScript(({ session, fixture }) => {
    localStorage.setItem('disco-pilot', JSON.stringify({
      version: 2, state: { session, osc: { host: '127.0.0.1', port: 8000, prefix: 'gma3' } },
    }))
    for (const [k,v] of Object.entries(fixture.storage)) localStorage.setItem(k,v)
    window.calls = []
    window.showName = 'practice'
    window.previewMode = false
    const listeners = new Set()
    const reply = (address, args) => setTimeout(() => {
      for (const listener of listeners) listener({ address, args, from: '127.0.0.1' })
    }, 10)
    window.electronAPI = {
      oscConnect: async () => ({ success: true, localAddresses: ['127.0.0.1'] }),
      oscStartReceive: async () => ({ success: true }),
      onOscReceived(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      oscSend: async ({ args }) => {
        const cmd = args[0]
        window.calls.push(cmd)
        const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
        const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
        if (ping) reply('/dp/ping', [ping[1], '2.5.1.1', String(window.previewMode), window.showName])
        if (read && window.readMode === 'damaged') reply('/dp/import', [read[1], 1, 1, 'invalid'])
        else if (read && window.readMode !== 'silent') reply('/dp/import', [read[1], 1, 1, JSON.stringify({
          ...fixture.dump, show:window.showName, preview:window.previewMode,
        })])
        return { success: true }
      },
      onMicrophonePermission: () => () => {},
      profileList: async () => ({ success: true, profiles: [] }),
    }
  }, { session, fixture })
  const button = name => page.getByRole('button', { name, exact: true })
  const calls = () => page.evaluate(() => window.calls)
  await page.goto(server.resolvedUrls.local[0])
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.osc.prefix), '')
  await button('Rehearse Output test').click()
  await page.getByText('Lighting preview').waitFor()
  await button('All White').click()
  await button('End All White').click()
  assert.deepEqual(await calls(), [])
  await page.evaluate(() => { window.previewMode = true })
  await button('Verify Console').click()
  await page.getByText(/Leave Preview/).waitFor()
  assert.ok(await button('ARM').isDisabled())
  await page.evaluate(() => { window.previewMode = false })
  await button('Verify Console').click()
  await page.waitForSelector('button:enabled:text-is("ARM")')
  assert.ok((await calls()).every(cmd => cmd.startsWith('Lua ')))
  await page.evaluate(() => { window.showName = 'different' })
  await button('ARM').click()
  await page.getByText(/Console show changed/).waitFor()
  await page.evaluate(()=>{window.showName='practice'})
  assert.ok(await button('ARM').isDisabled())
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()
  const blackout = page.getByRole('button', { name: /Blackout/ })
  await blackout.focus()
  await page.keyboard.down('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'true')
  const afterBlackout = (await calls()).length
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'true', 'holding Enter must not release Blackout')
  await page.waitForTimeout(600)
  assert.deepEqual((await calls()).slice(afterBlackout).filter(c => /^(On |Goto |Fader\w+ .* At [1-9])/.test(c)), [])
  await page.keyboard.press('Enter')
  assert.equal(await blackout.getAttribute('aria-pressed'), 'false', 'a new press can end Blackout')
  await button('All White').click()
  await button('DISARM').click()
  await button('Verify Console').waitFor()
  assert.deepEqual((await calls()).filter(c => /^(On|Off) Sequence 908$/.test(c)).slice(-2), ['On Sequence 908', 'Off Sequence 908'])
  await button('Rehearsal').click()
  const count = (await calls()).length
  await page.keyboard.press('d')
  await page.waitForTimeout(500)
  assert.equal((await calls()).length, count)
  await page.evaluate(() => { window.readMode = 'damaged' })
  await button('Verify Console').click()
  await page.getByText(/answer from the console was damaged/).waitFor()
  assert.equal(await button('Send anyway').count(), 0)
  await page.evaluate(() => { window.readMode = 'silent' })
  await button('Verify Console').click()
  await button('Verify Console').waitFor({timeout:20000})
  assert.equal(await button('Send anyway').count(),0)
  assert.ok(await button('ARM').isDisabled())
  await page.evaluate(()=>{window.readMode='normal'})
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()
  await page.evaluate(() => { window.showName = 'changed while sending' })
  await button('I checked the console').waitFor()
  await page.reload()
  await button('Review Output').click()
  const recovery = page.getByRole('alert').filter({ hasText: 'Output interrupted' })
  assert.match(await recovery.innerText(), /practice.*Armed/)
  assert.deepEqual(await calls(), [])
  await button('I checked the console').click()
  assert.equal(await button('Send anyway').count(), 0)
  assert.ok(await button('ARM').isDisabled())
  assert.deepEqual(errors, [])
  console.log('Offline output E2E passed')
} finally {
  await browser.close()
  await server.close()
}
