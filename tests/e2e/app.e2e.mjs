/**
 * End-to-end run of the real renderer in Chromium.
 *
 * Audio: the browser's fake microphone plays public/test-audio (125 BPM with
 * three drops). Console: window.electronAPI is replaced by a recorder, so every
 * OSC message the app would put on the wire is captured and checked.
 *
 *   npm run build && npm run test:e2e
 */
import { chromium } from 'playwright'
import { preview } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const wav = path.join(root, 'public/test-audio/bpm125-drop-validation.wav')
const shots = process.env.E2E_SHOTS || ''
const listenSeconds = Number(process.env.E2E_LISTEN_SECONDS || 50)

const server = await preview({ root, preview: { port: 4179, strictPort: true }, logLevel: 'error' })
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`,
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
  ],
})
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.addInitScript(() => {
  window.__osc = []
  window.electronAPI = {
    oscConnect: async () => ({ success: true, reachable: true, localAddresses: ['10.0.0.5'] }),
    oscSend: async (msg) => {
      // Stand in for the console: answer the "are you there" ping, record everything else.
      const ping = String(msg.args?.[0]).match(/p\('\/dp\/ping'\)\.\.p\(',ss'\)\.\.p\('(\w+)'\)/)
      // ...and the show reader, with an empty show, so the clobber check passes.
      const read = String(msg.args?.[0]).match(/f\('[^']+',\d+,'(\w+)'\)/)
      const emptyShow = JSON.stringify({
        v: 1, show: 'e2e', types: [], groups: [], color: [], pos: [], seqUsed: [], seq: [],
        speed: Array.from({ length: 16 }, (_, i) => ({ no: i + 1, name: `Speed${i + 1}`, refs: 0 })),
      })
      if (ping) setTimeout(() => window.__oscReceived?.({ address: '/dp/ping', args: [ping[1], '2.5.1.1'] }), 20)
      else if (read) setTimeout(() => window.__oscReceived?.({ address: '/dp/import', args: [read[1], 1, 1, emptyShow] }), 20)
      else if (!/^Lua "DP_SRC/.test(String(msg.args?.[0]))) window.__osc.push({ ...msg, t: Date.now() })
      return { success: true }
    },
    oscStartReceive: async () => ({ success: true }),
    onOscReceived: (cb) => { window.__oscReceived = cb; return () => { window.__oscReceived = null } },
    oscDisconnect: async () => ({ success: true }),
    onMicrophonePermission: () => () => {},
    fileSave: async () => ({ success: true }),
    profileList: async () => ({ success: true, profiles: [] }),
    profileSave: async () => ({ success: true }),
    profileLoad: async () => ({ success: false }),
  }
})

const shot = async (name) => {
  if (!shots) return
  fs.mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: path.join(shots, `${name}.png`) })
}
const osc = () => page.evaluate(() => window.__osc.map((m) => ({ address: m.address, cmd: m.args[0], t: m.t })))

try {
  // ── Setup flow ────────────────────────────────────────────────────────────
  await page.goto('http://localhost:4179/')
  await page.getByRole('button', { name: 'Get Started' }).click()
  await page.getByPlaceholder('192.168.1.100').fill('192.168.1.50')
  await page.getByRole('button', { name: 'Test Connection' }).click()
  await page.getByText('grandMA3 2.5.1.1 answered').waitFor()
  let sent = await osc()
  assert.equal(sent[0].address, '/gma3/cmd')
  assert.match(sent[0].cmd, /Disco Pilot connected/)
  await shot('1-console')

  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByPlaceholder('e.g. Friday Club Night').fill('E2E Night')
  await page.getByPlaceholder('e.g. Moving Heads or Group 3').fill('Movers')
  await page.locator('select').first().selectOption('Moving Head (Wash)')
  await page.getByRole('button', { name: '+ Add Group' }).click()
  await page.getByPlaceholder('e.g. Moving Heads or Group 3').nth(1).fill('2')
  await page.locator('select').nth(1).selectOption('LED PAR')
  await shot('2-groups')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByText('Build the show').first().waitFor()
  await shot('3-build')

  // Build stays off until the console check passes for these numbers.
  assert.equal(await page.getByRole('button', { name: /Send to Console/ }).isDisabled(), true, 'build needs a console check')
  await page.getByRole('button', { name: 'Check Console' }).click()
  await page.getByText('Console checked: the numbers Build writes are free.').waitFor({ timeout: 10000 })
  const before = (await osc()).length
  await page.getByRole('button', { name: /Send to Console/ }).click()
  await page.getByText(/Sent \d+ commands/).waitFor({ timeout: 120000 })
  const build = (await osc()).slice(before).map((m) => m.cmd)
  assert.ok(build.includes('Group "Movers"'), 'selects named group')
  assert.ok(build.includes('Group 2'), 'selects numbered group')
  assert.equal(build.filter((c) => /^Store Sequence 901 Cue \d+ \/Overwrite$/.test(c)).length, 24)
  assert.ok(build.includes('Store Sequence 907 Cue 1 /Overwrite'))
  assert.ok(!build.includes('ClearAll'), 'the operator\'s programmer is never cleared')
  assert.equal(build[0], 'Preview On')
  assert.equal(build.at(-1), 'Preview Off')
  console.log(`build script: ${build.length} commands delivered in order`)

  // ── Live show ─────────────────────────────────────────────────────────────
  const liveFrom = (await osc()).length
  await page.getByRole('button', { name: 'Open Dashboard' }).click()
  await page.getByText('On Stage').waitFor()
  const t0 = Date.now()
  await page.waitForTimeout(listenSeconds * 1000)
  await shot('4-dashboard')
  let live = (await osc()).slice(liveFrom)
  const cmds = live.map((m) => m.cmd)
  const bpmText = await page.locator('[class*="bpmDisplay"]').innerText()
  console.log(`detected BPM on screen: ${bpmText}`)
  console.log(cmds.map((c, i) => `  +${((live[i].t - t0) / 1000).toFixed(1)}s ${c}`).join('\n'))

  assert.match(cmds[0], /^Goto Sequence 901 Cue \d+ Fade/, 'first thing on stage is a look')
  assert.ok(cmds.includes('On Sequence 902'), 'base intensity on')
  const tempos = cmds.filter((c) => c.startsWith('Master 3.1 At BPM')).map((c) => Number(c.split(' ').pop()))
  assert.ok(tempos.length >= 2, 'tempo sent and updated')
  const finalTempo = tempos[tempos.length - 1]
  assert.ok(Math.abs(finalTempo - 125) <= 3, `tempo converges on 125 (got ${finalTempo})`)
  assert.ok(Math.abs(Number(bpmText) - 125) <= 3, `screen shows ~125 (got ${bpmText})`)
  assert.ok(live.every((m) => m.address === '/gma3/cmd'))
  const perSecond = cmds.length / listenSeconds
  assert.ok(perSecond < 3, `command rate stays low (${perSecond.toFixed(2)}/s)`)
  const flashes = cmds.filter((c) => c === 'On Sequence 907').length
  console.log(`automatic drops flashed: ${flashes}`)

  // ── Operator controls ─────────────────────────────────────────────────────
  let mark = (await osc()).length
  await page.keyboard.press('7') // rock
  await page.waitForTimeout(300)
  let fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.some((c) => c.startsWith('Goto Sequence 901 Cue 71')), 'key 7 locks rock')

  mark = (await osc()).length
  await page.keyboard.press('d')
  await page.waitForTimeout(900)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('On Sequence 907') && fresh.includes('Off Sequence 907'), 'manual drop flashes and releases')

  mark = (await osc()).length
  await page.keyboard.press('b')
  await page.waitForTimeout(1500)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('Off Sequence 901') && fresh.includes('Off Sequence 902'), 'blackout kills looks and base')
  assert.ok(!fresh.some((c) => !c.startsWith('Off')), `nothing but Off during blackout: ${fresh}`)
  await shot('5-blackout')
  await page.keyboard.press('b')
  await page.waitForTimeout(300)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.some((c) => c.startsWith('Goto Sequence 901 Cue 7')), 'restore brings the locked look back')

  // Operator's own command for a look
  await page.getByRole('button', { name: 'Console', exact: true }).click()
  await page.getByLabel('Command for Rock — look 1').fill('Go+ Sequence 12')
  await shot('6-console-panel')
  await page.keyboard.press('Escape')
  await page.mouse.click(100, 400)
  mark = (await osc()).length
  await page.keyboard.press('0')
  await page.keyboard.press('1')
  await page.keyboard.press('7')
  await page.waitForTimeout(300)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('Go+ Sequence 12'), `override is used: ${fresh}`)

  // ── Restart mid-show ──────────────────────────────────────────────────────
  await page.reload()
  await page.getByRole('button', { name: /Continue: E2E Night/ }).click()
  await page.getByText('On Stage').waitFor()
  await page.waitForTimeout(1000)
  const after = (await osc()).map((m) => m.cmd)
  assert.ok(after.some((c) => c.startsWith('Goto Sequence')), 'after a restart the look goes straight back on')

  assert.deepEqual(errors.filter((e) => !/models\/|Failed to load resource|GenreDetector/.test(e)), [], 'no page errors')
  console.log('E2E PASS')
} catch (error) {
  await shot('failure')
  console.error('page errors:', errors)
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
