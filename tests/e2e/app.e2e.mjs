/**
 * End-to-end run of the real renderer in Chromium.
 *
 * Audio: the browser's fake microphone plays the generated proof track
 * (tests/fixtures/proofTrack.mjs: 128 BPM, a planted breakdown, build and drop).
 * Console: window.electronAPI is replaced by a recorder, so every OSC message the
 * app would put on the wire is captured and checked. The fake console answers the
 * ping (with its Preview state), the show reader (an empty show plus what was
 * built) and tracks Preview On/Off. The 24-cue layout is built once; then a fresh
 * console takes the whole layered build, and the live show plays on the layers.
 *
 *   npx vite build && E2E_CHROMIUM=<chrome-headless-shell> npm run test:e2e
 */
import { chromium } from 'playwright'
import { preview } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import { AT, track, wav as wavBytes } from '../fixtures/proofTrack.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-e2e-')), 'proof.wav')
fs.writeFileSync(wav, wavBytes(track()))
const shots = process.env.E2E_SHOTS || ''
const listenSeconds = Number(process.env.E2E_LISTEN_SECONDS || 80)

// A free port, so another tool on the old fixed one cannot stop the test.
const port = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const server = await preview({ root, build: { outDir: process.env.E2E_DIST || 'dist' }, preview: { port, strictPort: true }, logLevel: 'error' })
const browser = await chromium.launch({
  headless: true,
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
// Exercise the offline fallback without headless CPU model inference blocking
// the synthetic audio clock. The dedicated genre suite tests the real model.
await page.route('**/models/**', route => route.fulfill({ status: 404, body: '' }))
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', m => {
  if (m.type() === 'error' && !m.location().url.includes('/models/')) errors.push(m.text())
})

await page.addInitScript(() => {
  window.__osc = []
  window.__dpFastBuild = true // no pacing: this console answers at once (BuildShow.jsx)
  let preview = false // the fake console's Preview state, from the Preview On/Off it was sent
  // What the build stored and labelled, so the read after each part finds it (buildParts.js). Kept in
  // sessionStorage: a real console still holds the show after the app restarts.
  const saved = JSON.parse(sessionStorage.getItem('fake-console') || '{}')
  const seq = new Map((saved.seq || []).map((x) => [x.no, { ...x, cueSet: new Set(x.cueList) }]))
  const mat = new Map(saved.mat || []), presets = new Map(saved.presets || []), masters = new Map(saved.masters || [])
  const save = () => sessionStorage.setItem('fake-console', JSON.stringify({
    seq: [...seq.values()].map(({ cueSet, ...x }) => ({ ...x, cueList: [...cueSet] })), mat: [...mat], presets: [...presets], masters: [...masters],
  }))
  // Recipe lines: each `At Preset` in edit recipe mode becomes a line of the cue stored next; `Assign MAtricks …
  // At Sequence s Cue c Part 0.k` gives one a MAtricks. A preset store counts as holding data (`d`).
  let recipe = false, pendingLines = 0
  const seqOf = (no) => { const s = seq.get(no) || { no, name: '', cueSet: new Set(), lines: 0, mats: 0 }; seq.set(no, s); return s }
  const remember = (cmd) => {
    let m
    if (cmd === 'EditRecipe') { recipe = !recipe; pendingLines = 0; return }
    if (recipe && /^At Preset /.test(cmd)) { pendingLines += 1; return }
    if ((m = cmd.match(/^Store Sequence (\d+) Cue (\d+)/))) { const s = seqOf(+m[1]); s.cueSet.add(m[2]); s.lines += pendingLines; pendingLines = 0 }
    else if ((m = cmd.match(/^Label Sequence (\d+) "([^"]*)"$/))) seqOf(+m[1]).name = m[2]
    else if ((m = cmd.match(/^Assign MAtricks \d+ At Sequence (\d+) Cue \d+ Part 0\.\d+$/))) seqOf(+m[1]).mats += 1
    else if ((m = cmd.match(/^Label MAtricks (\d+) "([^"]*)"$/))) mat.set(+m[1], { no: +m[1], name: m[2] })
    else if ((m = cmd.match(/^Store Preset (\d+)\.(\d+) .*\/NoConfirmation$/))) presets.set(m[1] + '.' + m[2], { ...presets.get(m[1] + '.' + m[2]), pool: +m[1], no: +m[2], d: 1 })
    else if ((m = cmd.match(/^Label Preset (\d+)\.(\d+) "([^"]*)"$/))) presets.set(m[1] + '.' + m[2], { d: 0, ...presets.get(m[1] + '.' + m[2]), pool: +m[1], no: +m[2], name: m[3] })
    else if ((m = cmd.match(/^Label Master 3\.(\d+) "([^"]*)"$/))) masters.set(+m[1], m[2])
    else return
    save()
  }
  // A different console: empty again.
  window.__resetConsole = () => { seq.clear(); mat.clear(); presets.clear(); masters.clear(); save() }
  window.electronAPI = {
    oscConnect: async () => ({ success: true, reachable: true, localAddresses: ['10.0.0.5'] }),
    oscSend: async (msg) => {
      const cmd = String(msg.args?.[0])
      // Stand in for the console: answer the "are you there" ping with the version and whether it is in Preview,
      const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
      // ...and the show reader: an empty show (default speed masters at their default level) plus what was built.
      const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
      remember(cmd)
      const emptyShow = JSON.stringify({
        v: 1, show: 'e2e', preview, seqRange: [901, 1200], types: [], groups: [{ no: 1, name: 'Movers' }, { no: 2, name: 'Pars' }], color: [], pos: [],
        seqUsed: [...seq.keys()], seq: [...seq.values()].map((x) => ({ no: x.no, name: x.name, cues: x.cueSet.size, mats: x.mats, lines: x.lines })),
        mat: [...mat.values()], matSize: 1000, presets: [...presets.values()], presetPools: [1, 2, 3, 4, 21],
        speed: Array.from({ length: 16 }, (_, i) => ({ no: i + 1, name: masters.get(i + 1) ?? `Speed${i + 1}`, refs: 0, fader: 50 })),
      })
      if (cmd === 'Preview On') preview = true
      if (cmd === 'Preview Off') preview = false
      if (ping) setTimeout(() => window.__oscReceived?.({ address: '/dp/ping', args: [ping[1], '2.5.1.1', String(preview), 'e2e'] }), 20)
      else if (read) setTimeout(() => {
        const chunks = emptyShow.match(/[\s\S]{1,900}/g)
        chunks.forEach((chunk, index) => window.__oscReceived?.({
          address: '/dp/import', args: [read[1], index + 1, chunks.length, chunk],
        }))
      }, 20)
      else if (!/^Lua "DP_SRC/.test(cmd)) window.__osc.push({ ...msg, t: Date.now() })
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
  await page.goto(`http://localhost:${port}/`)
  await page.getByRole('button', { name: 'Get Started' }).click()
  await page.getByPlaceholder('192.168.1.100').fill('192.168.1.50')
  await page.getByRole('button', { name: 'Test Connection' }).click()
  await page.getByText('grandMA3 2.5.1.1 answered').waitFor()
  let sent = await osc()
  assert.equal(sent[0].address, '/cmd')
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

  // The layered layout is the default and gated until a check passes.
  const waitForBuild = async timeout => {
    const status = page.locator('[role="status"]').filter({ hasText: /Sent \d+ commands|Stopped after/ })
    await status.waitFor({ timeout })
    assert.match(await status.innerText(), /^Sent \d+ commands/)
  }
  const send = page.getByRole('button', { name: /Send to Console|Sending/ })
  const checked = page.getByText('Console checked: the numbers Build writes are free.')
  assert.equal(await page.getByLabel(/In layers/).isChecked(), true, 'the layered build is the default')
  assert.equal(await send.isDisabled(), true, 'build needs a console check')

  // The 24-cue layout, built whole once so it stays covered.
  await page.getByLabel(/24 fixed look cues/).check()
  await page.getByRole('button', { name: 'Check Console' }).click()
  await checked.waitFor({ timeout: 10000 })
  let before = (await osc()).length
  await send.click()
  await waitForBuild(120000)
  const build = (await osc()).slice(before).map((m) => m.cmd)
  assert.ok(build.includes('Group "Movers"'), 'selects named group')
  assert.ok(build.includes('Group 2'), 'selects numbered group')
  assert.equal(build.filter((c) => /^Store Sequence 901 Cue \d+ \/Overwrite$/.test(c)).length, 24)
  assert.ok(build.includes('Store Sequence 907 Cue 1 /Overwrite'))
  assert.ok(!build.includes('ClearAll'), 'the operator\'s programmer is never cleared')
  assert.equal(build[0], 'Preview On')
  assert.equal(build.at(-1), 'Preview Off')
  console.log(`24-cue build: ${build.length} commands delivered in order`)

  // The layered layout, whole, on a fresh console: other numbers, so the check is needed again.
  await page.evaluate(() => window.__resetConsole())
  await page.getByLabel(/In layers/).check()
  assert.equal(await send.isDisabled(), true, 'another layout needs a new check')
  await page.getByRole('button', { name: 'Check Console' }).click()
  await checked.waitFor({ timeout: 10000 })
  before = (await osc()).length
  await send.click()
  await waitForBuild(180000)
  const layered = (await osc()).slice(before).map((m) => m.cmd)
  assert.equal(layered[0], 'Preview On')
  assert.equal(layered.at(-1), 'Preview Off')
  assert.ok(layered.filter((c) => /^Store Preset \d+\.\d+ /.test(c)).length > 10, 'presets stored')
  assert.ok(layered.some((c) => /^Store Sequence 904 Cue \d+/.test(c)), 'movement cues stored')
  assert.ok(layered.some((c) => /^Label MAtricks 90\d /.test(c)), 'MAtricks labelled')
  assert.ok(!layered.includes('ClearAll'))
  console.log(`layered build: ${layered.length} commands delivered in order`)

  // ── Live show ─────────────────────────────────────────────────────────────
  const liveFrom = (await osc()).length
  await page.getByRole('button', { name: 'Open Dashboard' }).click()
  await page.getByText('On Stage').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  const arm = async () => {
    await button('Verify Console').click()
    await button('ARM').click()
    await button('DISARM').waitFor()
  }
  await page.waitForTimeout(300)
  assert.equal((await osc()).length, liveFrom, 'rehearsal opens without OSC')
  await arm()
  console.log('ARM confirmed, listening to proof track')
  const t0 = Date.now()
  await page.waitForTimeout(listenSeconds * 1000)
  await shot('4-dashboard')
  let live = (await osc()).slice(liveFrom)
  const cmds = live.map((m) => m.cmd)
  const bpmText = await page.locator('[class*="bpmDisplay"]').innerText()
  console.log(`detected BPM on screen: ${bpmText}`)
  console.log(cmds.map((c, i) => `  +${((live[i].t - t0) / 1000).toFixed(1)}s ${c}`).join('\n'))

  // Layered layout: colour 901, base 902, movement 904, dimmer 905, strobe 907, hit 908 (showPlan.js LAYER_SLOTS).
  const at = (re) => live.findIndex((m) => re.test(m.cmd))
  assert.ok(cmds.includes('On Sequence 902'), 'base intensity on')
  assert.ok(cmds.some((c) => /^Goto Sequence 901 Cue \d+/.test(c)), 'a colour layer started')
  assert.ok(cmds.some((c) => /^Goto Sequence 904 Cue \d+/.test(c)), 'a movement layer started')
  assert.ok(cmds.some((c) => /^Goto Sequence 905 Cue \d+/.test(c)), 'a dimmer layer started')
  assert.match(await page.locator('header').innerText(), /Sending to /, 'the header says sending while commands go out')
  assert.ok(cmds.some((c) => /^FaderTemp Sequence 904 At [1-9]\d*/.test(c)), 'movement temp fader set')
  const tempos = cmds.filter((c) => c.startsWith('Master 3.1 At BPM')).map((c) => Number(c.split(' ').pop()))
  assert.ok(tempos.length >= 2, 'tempo sent and updated')
  assert.ok(Math.abs(Number(bpmText) - 128) <= 3, `screen shows ~128 (got ${bpmText})`)
  assert.ok(tempos.some((b) => [32, 64, 128].some((x) => Math.abs(b - x) <= 3)), `tempo follows 128 (got ${tempos})`)
  assert.ok(live.every((m) => m.address === '/cmd'))
  const perSecond = cmds.length / listenSeconds
  assert.ok(perSecond < 3, `command rate stays low (${perSecond.toFixed(2)}/s)`)

  // The planted breakdown reaches the console as the movement fading out on its temp; no strobe in it.
  const breakdown = at(/^FaderTemp Sequence 904 At 0 Fade [1-9]/)
  assert.ok(breakdown >= 0, 'the breakdown faded the movement out')
  const drop = live.findIndex((m, i) => i > breakdown && m.cmd === 'On Sequence 908')
  assert.ok(drop > breakdown, 'the planted drop flashed the hit')
  const quiet = live.filter((m, i) => i > breakdown && m.t - live[breakdown].t < (AT.build - AT.breakdown - 4) * 1000).map((m) => m.cmd)
  assert.ok(!quiet.includes('On Sequence 907'), `no strobe in the breakdown: ${quiet}`)
  assert.ok(!quiet.some((c) => /^FaderTemp Sequence 904 At [1-9]/.test(c) || /^Goto Sequence 904 /.test(c)), `movement stays at temp 0 in the breakdown: ${quiet}`)
  assert.ok(live.slice(drop).some((m) => m.cmd === 'On Sequence 907'), 'the drop strobes')
  const flashes = cmds.filter((c) => c === 'On Sequence 908').length
  console.log(`automatic drops flashed: ${flashes}`)

  // ── Operator controls ─────────────────────────────────────────────────────
  let mark = (await osc()).length
  await page.keyboard.press('7') // rock
  await page.waitForTimeout(300)
  let fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.some((c) => c.startsWith('Goto Sequence 901 Cue')), 'key 7 locks rock: a new song identity')

  mark = (await osc()).length
  await page.keyboard.press('d')
  await page.waitForTimeout(900)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('On Sequence 908') && fresh.includes('Off Sequence 908'), 'manual drop flashes and releases')

  mark = (await osc()).length
  await page.keyboard.press('b')
  await page.waitForTimeout(1500)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('Off Sequence 901') && fresh.includes('Off Sequence 902'), 'blackout kills the layers and base')
  assert.ok(fresh.includes('FaderTemp Sequence 904 At 0'), `blackout leaves the movement temp at 0: ${fresh}`)
  assert.ok(!fresh.some((c) => !c.startsWith('Off') && !/ At 0$/.test(c)), `nothing but Off and 0 during blackout: ${fresh}`)
  assert.ok(!fresh.some((c) => /^FaderTemp Sequence 904 At [1-9]/.test(c)), 'no movement during blackout')
  await shot('5-blackout')
  await page.keyboard.press('b')
  await page.waitForTimeout(300)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('On Sequence 902') && fresh.some((c) => c.startsWith('Goto Sequence 901 Cue')), 'restore brings the look back')

  // Operator's own command for the drop flash
  await button('DISARM').click()
  await page.getByRole('button', { name: 'Console', exact: true }).click()
  await page.getByLabel('Command for Drop flash on').fill('Go+ Sequence 12')
  await page.getByLabel('Command for Drop flash off').fill('Off Sequence 12')
  await button('Apply commands').click()
  await shot('6-console-panel')
  await page.keyboard.press('Escape')
  await arm()
  await page.mouse.click(100, 400)
  mark = (await osc()).length
  await page.keyboard.press('d')
  await page.waitForTimeout(900)
  fresh = (await osc()).slice(mark).map((m) => m.cmd)
  assert.ok(fresh.includes('Go+ Sequence 12') && fresh.includes('Off Sequence 12'), `override is used: ${fresh}`)

  // ── Restart mid-show ──────────────────────────────────────────────────────
  await button('DISARM').click()
  await page.reload()
  await page.getByRole('button', { name: /Continue: E2E Night/ }).click()
  await page.getByText('On Stage').waitFor()
  await page.waitForTimeout(200)
  assert.equal((await osc()).length, 0, 'restart returns to rehearsal')
  await arm()
  await page.waitForTimeout(1000)
  const after = (await osc()).map((m) => m.cmd)
  assert.ok(after.some((c) => c.startsWith('Goto Sequence')), 'after a restart the operator can re-arm')

  assert.deepEqual(errors.filter((e) => !/models\/|Failed to load resource|GenreDetector/.test(e)), [], 'no page errors')
  console.log('E2E PASS')
} catch (error) {
  console.error('page errors:', errors)
  console.error(error)
  await shot('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
