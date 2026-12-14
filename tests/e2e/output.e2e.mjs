/** Offline dashboard verification. Run after vite build with node tests/e2e/output.e2e.mjs. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { buildShowPlan } from '../../src/ma3/showPlan.js'
import { planTargets } from '../../src/ma3/sendGate.js'

const session = {
  name: 'Output test',
  fixtureGroups: [{ id: 'one', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { rgb: true } }],
  tonightContexts: ['edm'], actions: {},
}
const targets = planTargets(buildShowPlan(session))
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
  await page.addInitScript(({ session, targets }) => {
    localStorage.setItem('disco-pilot', JSON.stringify({
      version: 2, state: { session, osc: { host: '127.0.0.1', port: 8000, prefix: 'gma3' } },
    }))
    window.calls = []
    window.showName = 'practice'
    window.previewMode = false
    const listeners = new Set()
    const reply = (address, args) => setTimeout(() => {
      for (const listener of listeners) listener({ address, args, from: '127.0.0.1' })
    }, 10)
    const rows = list => list.map(({ no, label }) => ({ no, name: label, cues: 2, mats: 0, lines: 2 }))
    const seq = rows(targets.sequences)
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
          v: 1, show: window.showName, preview: window.previewMode, seqRange: [901, 1200],
          seqUsed: seq.map(s => s.no), seq, speed: rows(targets.speedMasters), types: [], groups: [], color: [], pos: [],
        })])
        return { success: true }
      },
      onMicrophonePermission: () => () => {},
      profileList: async () => ({ success: true, profiles: [] }),
    }
  }, { session, targets })
  const button = name => page.getByRole('button', { name, exact: true })
  const calls = () => page.evaluate(() => window.calls)
  await page.goto(server.resolvedUrls.local[0])
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.osc.prefix), '')
  await button('Continue: Output test').click()
  await page.getByText('On Stage').waitFor()
  await button('All White').click()
  await button('White Is On').click()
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
  assert.ok(await button('ARM').isDisabled())
  await button('Verify Console').click()
  await button('ARM').click()
  await button('DISARM').waitFor()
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
  await button('Send anyway').waitFor({ timeout: 15000 })
  assert.ok(await button('ARM').isDisabled())
  page.once('dialog', async dialog => {
    assert.match(dialog.message(), /different.*127.0.0.1/)
    await dialog.accept()
  })
  await button('Send anyway').click()
  await button('DISARM').waitFor()
  await page.evaluate(() => { window.showName = 'changed while sending' })
  await button('I checked the console').waitFor()
  await page.reload()
  await button('Continue: Output test').click()
  const recovery = page.getByRole('alert').filter({ hasText: 'Output interrupted' })
  assert.match(await recovery.innerText(), /different.*Armed/)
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
