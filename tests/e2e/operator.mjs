import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { interfaces, listen } from '../../electron/djLink.cjs'

export async function testOperator(page) {
  const nic = interfaces().find(i => i.internal)
  let stop, fake
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.exposeFunction('startTest', address => {
    assert.equal(address, nic.address)
    stop = listen(address, state => page.evaluate(s => window.receive(s), state))
  })
  await page.exposeFunction('stopTest', () => stop?.())
  await page.evaluate(nic => {
    Object.assign(window.electronAPI, {
      djInterfaces: async () => [nic], djStart: window.startTest, djStop: window.stopTest,
      onDjState: cb => { window.receive = cb; return () => {} },
      fileSave: async data => { window.saved = JSON.parse(data.content); return { success: true } },
    })
    window.timestamps = {}
    new MutationObserver(() => {
      const value = document.querySelector('[data-testid=bpm]')?.textContent
      if (value) window.timestamps[value] ??= Date.now()
    }).observe(document.body, { childList: true, characterData: true, subtree: true })
  }, nic)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 4000 })
  try {
    await page.setViewportSize({ width: 1024, height: 700 })
    await click('Tools')
    await click('restrained')
    await click('Save to setup')
    await click('Compact dashboard')
    await click('Audition')
    await click('DJ Link')
    await page.getByLabel('DJ interface').selectOption(nic.address)
    await page.getByRole('dialog').getByText('Listening for players and mixers…').waitFor({ timeout: 3500 })
    await click('Close')
    fake = spawn(process.execPath, ['scripts/fake-djlink.mjs'], { stdio: ['ignore','pipe','inherit'] })
    for await (const line of createInterface({ input: fake.stdout })) {
      const { bpm, at } = JSON.parse(line)
      await page.waitForFunction(b => window.timestamps[b], bpm, { timeout: 1700 })
      const latency = await page.evaluate(b => window.timestamps[b], bpm) - at
      console.log('DJ Link', bpm, latency, 'ms')
      assert(latency >= 0 && latency < 60000 / bpm)
      await page.getByText('DJ Link tempo', { exact: true }).waitFor({ timeout: 1200 })
    }
    await page.getByLabel('no tempo yet').waitFor({ timeout: 2200 })
    await page.getByText('Audio input', { exact: true }).first().waitFor({ timeout: 1200 })
    await click('Tools')
    await click('Timeline')
    await click('Incorrect drop')
    await page.getByLabel('Timeline filter').selectOption('Feedback')
    await page.getByText(/feedback · Incorrect drop/).waitFor({ timeout: 2000 })
    await page.getByLabel('Timeline filter').selectOption('Output')
    await page.getByText(/Output · rehearsal/).first().waitFor({ timeout: 2000 })
    await page.getByLabel('Timeline filter').selectOption('All events')
    await click('Export JSON')
    await page.waitForFunction(() => window.saved?.events.some(e => e.type === 'feedback'))
    assert(await page.evaluate(() => window.saved.frames.some(f => f.source === 'link')))
    await click('Replay')
    await click('Close')
    assert.deepEqual(errors, [])
  } finally { fake?.kill(); stop?.() }
}
