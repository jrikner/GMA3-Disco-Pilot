/** Temporary Band example. Run directly against a private, local Vite server. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  logLevel: 'error',
})
let browser
try {
  await server.listen()
  const url = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.E2E_CHROMIUM || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-webgl', '--mute-audio'],
  })
  const page = await browser.newPage({ viewport: { width: 1024, height: 700 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin
    ? route.continue() : route.abort())
  await page.addInitScript(() => {
    window.transport = []
    const trap = name => () => { window.transport.push(name); throw Error(name) }
    window.electronAPI = {
      oscConnect: trap('connect'), oscStartReceive: trap('receive'), oscSend: trap('send'),
      onOscReceived: trap('subscribe'), djStart: trap('djStart'),
    }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const checkOffline = async () => {
    await page.getByText('Offline · Output disabled').waitFor()
    for (const name of ['Setup', 'Console', 'Tools', 'Verify Console', 'ARM', 'DISARM', 'Send anyway']) {
      assert.equal(await button(name).count(), 0, name)
    }
    assert.equal(await page.getByTitle('Open console connection').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.transport), [])
  }
  const saved = () => page.evaluate(() => localStorage.getItem('disco-pilot'))
  const start = async () => {
    await click('Try Band Example')
    await button('Exit example').waitFor() // the title itself is hidden on a narrow window
    await checkOffline()
    assert.equal(await button('Band').getAttribute('aria-pressed'), 'true')
  }
  await page.goto(url)
  await button('Set Up Console').waitFor()
  await start()
  await click('Take Over')
  await button('Resume Preview').waitFor()
  await checkOffline()
  await click('Resume Preview')
  await click('All White')
  await click('Simulated commands')
  await page.getByText('On Sequence 905', { exact: true }).first().waitFor()
  await checkOffline()
  await click('Exit example')
  await button('Set Up Console').waitFor()
  assert.equal(await saved(), null)
  const original = JSON.stringify({ version: 3, state: {
    session: { name: 'Original', fixtureGroups: [{ id: 'real', maGroupName: 'Existing heads', attributes: { pt: true } }] },
    osc: { host: 'example.invalid', port: 8000, prefix: 'existing' }, inputGain: 2, autoInputGain: false,
  } })
  await page.evaluate(value => localStorage.setItem('disco-pilot', value), original)
  await page.reload()
  await button('Rehearse Original').waitFor()
  const timeline = await page.evaluate(async () => {
    const recorder = await import('/src/dashboard/recorder.js')
    recorder.recordEvent({ type: 'look', genre: 'rock' })
    recorder.recordFrame({ bpm: 132 })
    return recorder.snapshot()
  })
  await start()
  await click('Calibrate')
  await click('Softer') // the example rig has no approved base position, so no movement controls
  await click('Apply to example')
  await click('Close')
  assert.equal(await saved(), original)
  await page.getByRole('button', { name: /Tonight's genres/ }).click()
  const priorities = page.getByRole('region', {name: "Tonight's genres"})
  await priorities.getByRole('button', { name: 'Rock', exact: true }).click()
  await priorities.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('checkbox', { name: 'Auto', exact: true }).check()
  await click('DJ')
  await page.getByText('Auto flash off · Auto strobe off').waitFor()
  await click('Take Over')
  await checkOffline()
  assert.equal(await saved(), original)
  await click('Exit example')
  await button('Rehearse Original').waitFor()
  assert.equal(await saved(), original)
  assert.deepEqual(await page.evaluate(async () => (await import('/src/dashboard/recorder.js')).snapshot()), timeline)
  await start()
  await page.reload()
  await button('Rehearse Original').waitFor()
  assert.equal(await saved(), original)
  await page.evaluate(() => localStorage.setItem('disco-pilot', JSON.stringify({
    version: 3, state: { session: {
      name: 'Unconfigured', fixtureGroups: [{ maGroupName: '  ' }], actions: { drop: 'Go+ Sequence 901' },
    } },
  })))
  await page.reload()
  await click('Rehearse Unconfigured')
  await page.getByText('Name a fixture group in Setup before verifying output.').waitFor()
  assert.ok(await button('Verify Console').isDisabled())
  assert.ok(await button('ARM').isDisabled())
  assert.deepEqual(await page.evaluate(() => window.transport), [])
  await page.evaluate(value => {
    localStorage.setItem('disco-pilot', value)
    localStorage.setItem('disco-pilot-unfinished-output', 'interrupted')
  }, original)
  await page.reload()
  await button('Review Output').waitFor()
  assert.ok(await button('Try Band Example').isDisabled())
  assert.equal(await page.evaluate(() => localStorage.getItem('disco-pilot-unfinished-output')), 'interrupted')
  assert.deepEqual(await page.evaluate(() => window.transport), [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log('Temporary Band example stayed offline, preserved the setup and respected recovery')
} finally {
  await browser?.close()
  await server.close()
}
