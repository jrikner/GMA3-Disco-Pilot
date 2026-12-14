/**
 * End-to-end run of the real renderer in Chromium.
 *
 * Audio: the browser's fake microphone plays public/test-audio (125 BPM with
 * three drops). Console: window.electronAPI is replaced by a recorder, so every
 * OSC message the app would put on the wire is captured and checked. The fake
 * console answers the ping (with its Preview state), the show reader (an empty
 * show) and tracks Preview On/Off. The 24-cue layout runs the whole build; the
 * layered layout is checked only up to its first part going out.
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const wav = path.join(root, 'public/test-audio/bpm125-drop-validation.wav')
const shots = process.env.E2E_SHOTS || ''
const listenSeconds = Number(process.env.E2E_LISTEN_SECONDS || 50)

// A free port, so another tool on the old fixed one cannot stop the test.
const port = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const server = await preview({ root, preview: { port, strictPort: true }, logLevel: 'error' })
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
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.addInitScript(() => {
  window.__osc = []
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
  window.electronAPI = {
    oscConnect: async () => ({ success: true, reachable: true, localAddresses: ['10.0.0.5'] }),
    oscSend: async (msg) => {
      const cmd = String(msg.args?.[0])
      // Stand in for the console: answer the "are you there" ping with the version and whether it is in Preview,
      const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',sss'\)\.\.p\('(\w+)'\)/)
      // ...and the show reader: an empty show (default speed masters at their default level) plus what was built.
      const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
      remember(cmd)
      const emptyShow = JSON.stringify({
        v: 1, show: 'e2e', preview, types: [], groups: [{ no: 1, name: 'Movers' }, { no: 2, name: 'Pars' }], color: [], pos: [],
        seqUsed: [...seq.keys()], seq: [...seq.values()].map((x) => ({ no: x.no, name: x.name, cues: x.cueSet.size, mats: x.mats, lines: x.lines })),
        mat: [...mat.values()], matSize: 1000, presets: [...presets.values()], presetPools: [1, 2, 3, 4, 21],
        speed: Array.from({ length: 16 }, (_, i) => ({ no: i + 1, name: masters.get(i + 1) ?? `Speed${i + 1}`, refs: 0, fader: 50 })),
      })
      if (cmd === 'Preview On') preview = true
      if (cmd === 'Preview Off') preview = false
      if (ping) setTimeout(() => window.__oscReceived?.({ address: '/dp/ping', args: [ping[1], '2.5.1.1', String(preview)] }), 20)
      else if (read) setTimeout(() => window.__oscReceived?.({ address: '/dp/import', args: [read[1], 1, 1, emptyShow] }), 20)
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

  // The layered layout (the default) is offered, gated until a check passes, and starts its first part.
  const send = page.getByRole('button', { name: /Send to Console|Sending/ })
  const checked = page.getByText('Console checked: the numbers Build writes are free.')
  assert.equal(await page.getByLabel(/In layers/).isChecked(), true, 'the layered build is the default')
  assert.equal(await send.isDisabled(), true, 'build needs a console check')
  await page.getByRole('button', { name: 'Check Console' }).click()
  await checked.waitFor({ timeout: 10000 })
  let before = (await osc()).length
  await send.click()
  await page.waitForFunction((from) => window.__osc.slice(from).filter((m) => /^Store Preset /.test(m.args[0])).length >= 3, before, { timeout: 30000 })
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByText(/Stopped after \d+ of \d+/).waitFor({ timeout: 30000 })
  const layered = (await osc()).slice(before).map((m) => m.cmd)
  assert.equal(layered[0], 'Preview On')
  assert.equal(layered.at(-1), 'Preview Off', 'a build cut short leaves Preview')
  console.log(`layered build: first part started, ${layered.length} commands before Stop`)

  // The 24-cue layout: other numbers, so the check is needed again; then the whole build.
  await page.getByLabel(/24 fixed look cues/).check()
  assert.equal(await send.isDisabled(), true, 'another layout needs a new check')
  await page.getByRole('button', { name: 'Check Console' }).click()
  await checked.waitFor({ timeout: 10000 })
  before = (await osc()).length
  await send.click()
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

  // The send queue puts Offs first (the hit's Off), then the look.
  assert.match(cmds.find((c) => !c.startsWith('Off ')), /^Goto Sequence 901 Cue \d+ Fade/, 'first thing on stage is a look')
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
