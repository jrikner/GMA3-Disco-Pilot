/** Muted local-only Band / DJ handover test. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { buildShowPlan } from '../../src/ma3/showPlan.js'
import { planTargets } from '../../src/ma3/sendGate.js'

const session = {
  name: 'Handover',
  fixtureGroups: [{ id: 'one', fixtureType: 'Moving head', maGroupName: 'Heads', attributes: { rgb: true, pt: true } }],
  tonightContexts: ['edm'], actions: {},
}
const targets = planTargets(buildShowPlan(session))
const server = await preview({
  build: { outDir: process.env.E2E_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
})
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-webgl', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 700 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(server.resolvedUrls.local[0]).origin) return route.continue()
    return route.abort()
  })
  await page.addInitScript(({ session, targets }) => {
    if (!localStorage.getItem('disco-pilot')) localStorage.setItem('disco-pilot', JSON.stringify({
      version: 2, state: { session, osc: { host: '127.0.0.1', port: 8000, prefix: '' } },
    }))
    window.calls = []
    const listeners = new Set()
    const reply = (address, args) => setTimeout(() => {
      for (const listener of listeners) listener({ address, args, from: '127.0.0.1' })
    }, 10)
    const rows = list => list.map(({ no, label }) => ({ no, name: label, cues: 2, mats: 0, lines: 2 }))
    const seq = rows(targets.sequences)
    const dump = JSON.stringify({
      v: 1, show: 'rehearsal', preview: false, seqRange: [901, 1200],
      seqUsed: seq.map(s => s.no), seq, speed: rows(targets.speedMasters), types: [], groups: [], color: [], pos: [],
    })
    window.electronAPI = {
      oscConnect: async () => ({ success: true, localAddresses: ['127.0.0.1'] }),
      oscStartReceive: async () => ({ success: true }),
      onOscReceived(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      oscSend: async ({ address, args }) => {
        const cmd = args[0]
        window.calls.push({ address, cmd })
        const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
        const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
        if (ping) reply('/dp/ping', [ping[1], '2.5.1.1', 'false', 'rehearsal'])
        if (read) {
          const respond = () => reply('/dp/import', [read[1], 1, 1, dump])
          if (window.delayRead) window.lateReply = respond
          else respond()
        }
        if (window.failOff && cmd === 'Off Sequence 908') return { success: false, error: 'Test release failed' }
        return { success: true }
      },
      onMicrophonePermission: () => () => {},
      profileList: async () => ({ success: true, profiles: [] }),
    }
  }, { session, targets })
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
    await page.evaluate(() => { window.whiteStart = window.calls.length })
    await click('All White')
    await page.waitForFunction(() => window.calls.slice(window.whiteStart).some(c => c.cmd === 'On Sequence 908'))
  }

  await page.goto(server.resolvedUrls.local[0])
  await click('Continue: Handover')
  await click('Band')
  await capture('band')
  await click('Tools')
  await click('Save to setup')
  await click('Close')
  await page.reload()
  await click('Continue: Handover')
  await page.getByText('Rehearsal · Offline',{exact:true}).waitFor()
  assert.equal(await button('ARM').isDisabled(),true)
  assert.equal(await button('Band').getAttribute('aria-pressed'), 'true')
  await listen()
  await capture('listen-only')
  await page.keyboard.press('d')
  await page.keyboard.press('r')
  await resume()
  assert.deepEqual(await calls(), [])

  // Suspend the final read during ARM, take over, then deliver that valid but obsolete result.
  await verify()
  await page.evaluate(() => { window.delayRead = true })
  await click('ARM')
  await page.waitForFunction(() => !!window.lateReply)
  await listen()
  await page.evaluate(() => { window.delayRead = false; window.lateReply() })
  await page.waitForTimeout(300)
  assert.ok((await calls()).every(cmd => cmd.startsWith('Lua ')), 'late ARM must not start playback')
  await resume()

  await click('DJ')
  await capture('dj')
  assert.equal(await button('DJ').getAttribute('aria-pressed'), 'true')
  assert.equal(await button('Band').getAttribute('aria-pressed'), 'false')
  await armWhite()
  await listen()
  await page.waitForFunction(() => window.calls.at(-1)?.cmd === 'Off Sequence 908')
  const after = await calls()
  assert.deepEqual(after.filter(c => /^(On|Off) Sequence 908$/.test(c)).slice(-2), ['On Sequence 908', 'Off Sequence 908'])
  await capture('listen-only')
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
  await page.reload()
  await click('Continue: Handover')
  assert.equal(await button('Band').getAttribute('aria-pressed'),'true')
  assert.equal(await button('ARM').isDisabled(),true)
  assert.deepEqual(await calls(),[])
  assert.deepEqual(errors, [])
  console.log('Offline Band / DJ handover passed')
} finally {
  await browser.close()
  await server.close()
}
