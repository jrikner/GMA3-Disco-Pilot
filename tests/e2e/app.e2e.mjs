/**
 * End-to-end run of the real renderer in Chromium.
 *
 * Audio: the browser's fake microphone plays the generated proof track
 * (tests/fixtures/proofTrack.mjs: 128 BPM, a planted breakdown, build and drop).
 * Console: window.electronAPI is replaced by a recorder, so every OSC message the
 * app would put on the wire is captured and checked. The fake console answers the
 * ping (with its Preview state), the show reader (an empty show plus what was
 * built) and tracks Preview On/Off. Check both mapped and generated presets,
 * then build, verify and play the layered recipe show.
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
const wav = process.env.E2E_ENDURANCE_WAV || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-e2e-')), 'proof.wav')
if (!process.env.E2E_ENDURANCE_WAV) fs.writeFileSync(wav, wavBytes(track()))
else assert.ok(Number(process.env.E2E_ENDURANCE_SECONDS) > 0)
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
  window.__exports = []
  window.electronAPI = {
    oscConnect: async () => ({ success: true, reachable: true, localAddresses: ['10.0.0.5'] }),
    oscSend: async (msg) => {
      const wire = String(msg.args?.[0])
      // Mirror the create-only guard's inner desk command. Its rejection paths
      // run separately in the Lua tests.
      const cmd = wire.match(/assert\(Cmd\('(.+?)'\)=='OK'\)/)?.[1]
        .replace(/'\.\.string\.char\((\d+)\)\.\.'/g, (_, n) => String.fromCharCode(+n)) ?? wire
      if (wire !== cmd) msg = { ...msg, args: [cmd] }
      // Stand in for the console: answer the "are you there" ping with the version and whether it is in Preview,
      const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
      // ...and the show reader: an empty show (default speed masters at their default level) plus what was built.
      const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
      remember(cmd)
      const emptyShow = JSON.stringify({
        v: 1, show: 'e2e', preview, seqRange: [901, 1200], types: [
          {name:'Wash',attrs:['Dimmer','Pan','Tilt','ColorRGB_R','ColorRGB_G','ColorRGB_B','Zoom']},
          {name:'Special',attrs:['SafetyChannel']},
        ], groups: [{ no: 1, name: 'Movers', n:10, t:window.__hazard ? [[1,9],[2,1]] : [[1,10]] }, { no: 2, name: 'Pars', n:4, t:[[1,4]] }],
        color: [{ no: 3, name: 'Red' }], pos: [{ no: 1, name: 'Centre' }],
        seqUsed: [...seq.keys()], seq: [...seq.values()].map((x) => ({ no: x.no, name: x.name, cues: x.cueSet.size, mats: x.mats, lines: x.lines })),
        mat: window.__missing ? [] : [...mat.values()], matSize: 1000, presets: [...presets.values()].map(p => ({ ...p, users: [] })), presetPools: [1, 2, 3, 4, 21],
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
    fileSave: async file => { window.__exports.push(file); return { success: true } },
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

// Audit the actual commands delivered, independently of the fake console's counters.
// Attribute values belong in presets. Every cue store needs fresh recipe lines.
function assertRecipeCues(commands, existing = []) {
  const presets = new Set(existing)
  let recipe = false, group = false, lines = 0, stores = 0
  for (const command of commands) {
    if (command === 'EditRecipe') {
      assert.equal(lines, 0)
      recipe = !recipe
      group = false
    }
    const stored = command.match(/^Store Preset (\d+\.\d+) /)
    if (stored) presets.add(stored[1])
    if (recipe) {
      assert.doesNotMatch(command, /^(Attribute |Step |Store Preset )/)
      if (command === 'ClearSelection') group = false
      if (/^Group /.test(command)) group = true
    }
    if (command.startsWith('At Preset ')) {
      assert.ok(recipe && group && presets.has(command.slice('At Preset '.length)), command)
      lines++
    }
    if (command.startsWith('Store Sequence ')) {
      assert.ok(recipe && lines > 0, command)
      stores++
      lines = 0
      group = false
    }
  }
  assert.equal(recipe, false)
  assert.ok(stores > 0)
}

try {
  // ── Setup flow ────────────────────────────────────────────────────────────
  const protectedRun = process.env.E2E_PROTECTED === '1'
  if (protectedRun) await page.addInitScript(() => {
    if (localStorage.getItem('disco-pilot')) return
    const stage = {picture:'DJ frame',groups:{Movers:{roles:['left']},'2':{roles:['artist key']}}}
    const session = {
      name: 'Protected', show: { looks: 'cues' }, actions: { 'on:hit': 'Go+ Sequence 12' },
      builtAt: 123, builtLibrary: 'full',
      fixtureGroups: [{ id: 'one', maGroupName: 'Movers', fixtureType: 'Moving Head (Wash)', attributes: { rgb: true, pt: true, dimmer: true } }],
      performance: { stage },
    }
    localStorage.setItem('disco-pilot',JSON.stringify({version:2,state:{session}}))
  })
  await page.goto(`http://localhost:${port}/`)
  const button = name => page.getByRole('button', { name, exact: true })
  if (protectedRun) {
    await button('Rehearse Protected').click()
    await page.getByText(/Build and verify the current fixture selection/).waitFor()
    assert.equal(await button('Verify Console').isDisabled(), true)
    assert.equal(await button('ARM').isDisabled(), true)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.session)
    assert.equal(saved.builtAt, null)
    assert.equal(saved.builtLibrary, null)
    assert.ok(!('actions' in saved) && !('looks' in saved.show))
    assert.equal(saved.fixtureGroups[0].maGroupName, 'Movers')
    await button('Console').click()
    await button('Commands').click()
    assert.equal(await button('Clear legacy command overrides').count(), 0)
    await page.keyboard.press('Escape')
    assert.equal((await osc()).length, 0, 'old settings open without sending commands')
    await button('Setup').click()
  } else await button('Set Up Console').click()
  await page.getByPlaceholder('192.168.1.100').fill('192.168.1.50')
  await page.getByRole('button', { name: 'Test Connection' }).click()
  await page.getByText('grandMA3 2.5.1.1 answered').waitFor()
  let sent = await osc()
  assert.equal(sent[0].address, '/cmd')
  assert.match(sent[0].cmd, /Disco Pilot connected/)
  await shot('1-console')

  await page.getByRole('button', { name: "Next: Lights", exact: true }).click()
  await page.getByPlaceholder('e.g. Friday Club Night').fill('E2E Night')
  await page.getByPlaceholder('e.g. Moving Heads or Group 3').fill('Movers')
  await page.locator('select').first().selectOption('Moving Head (Wash)')
  await page.getByRole('button', { name: '+ Add Group' }).click()
  await page.getByPlaceholder('e.g. Moving Heads or Group 3').nth(1).fill('2')
  await page.locator('select').nth(1).selectOption('LED PAR')
  await shot('2-groups')
  await page.getByRole('button', { name: "Next: Colours", exact: true }).click()
  await page.getByRole('button', { name: "Next: Tonight's genres", exact: true }).click()
  await page.getByRole('button', { name: "Next: Build the show", exact: true }).click()
  await page.getByText('Build the show').first().waitFor()
  await shot('3-build')

  // A legacy profile must also get only the recipe workflow.
  const waitForBuild = async timeout => {
    const status = page.locator('[role="status"]').filter({ hasText: /Sent \d+ commands|Stopped after/ })
    await status.waitFor({ timeout })
    assert.match(await status.innerText(), /^Sent \d+ commands/)
  }
  const send = page.getByRole('button', { name: /Send to Console|Sending/ })
  const checked = page.getByText('Console checked: the numbers Build writes are free.')
  const checkConsole = page.getByRole('button', { name: 'Check Console' })
  const generated = page.getByLabel(/Generate RGB presets/)
  assert.equal(await page.getByLabel(/24 fixed look cues|Mix RGB directly/).count(), 0)
  assert.equal(await generated.isChecked(), true)
  assert.equal(await send.isDisabled(), true, 'build needs a console check')

  await page.getByText(/Colour and position presets ·/).click()
  const advanced = page.getByText(/Recipe script and Lua export ·/)
  await advanced.click()
  const script = page.getByLabel('Build script')
  assert.equal(await script.isEditable(), false)
  const exportBuild = page.getByRole('button', { name: /Export Lua Plugin to Downloads/ })
  await page.getByLabel(/Use my colour presets/).check()
  const colour = page.getByPlaceholder('4.x').first()
  const position = page.getByPlaceholder('e.g. 2.1, 2.4, 2.7')
  await position.fill('2.1')
  await colour.fill('4.invalid')
  assert.equal(await exportBuild.isDisabled(), true, 'invalid references prevent export')
  assert.equal(await send.isDisabled(), true)
  await colour.fill('4.99')
  await checkConsole.click()
  await page.getByText(/Preset 4\.99 .*does not exist/).first().waitFor({ timeout: 10000 })
  assert.equal(await send.isDisabled(), true, 'unresolved preset blocks send')
  await colour.fill('4.3')
  await page.getByText('Recipes also reference your existing presets 2.1, 4.3.').waitFor()
  await checkConsole.click()
  await checked.waitFor({ timeout: 10000 })
  assert.equal(await send.isEnabled(), true)
  await exportBuild.click()
  const files = await page.evaluate(() => window.__exports)
  assert.deepEqual(files.map(file => file.fileType), ['lua', 'xml'])
  const exported = [...files[0].content.matchAll(/^\s*checkedCmd\('(.*)'\)$/gm)].map(match => match[1])
  assert.ok(exported.includes('At Preset 4.3') && exported.includes('At Preset 2.1'))
  assertRecipeCues(exported, ['4.3', '2.1'])
  await page.getByText('Console layout and plugin',{exact:true}).click()
  const layoutSettings = page.getByText('Layout history and plugin files',{exact:true})
  await layoutSettings.click()
  const exportLayout = page.getByRole('button', { name: /Export Plugin Files/ })
  await exportLayout.click()
  await page.waitForFunction(() => window.__exports.length === 4)
  const [luaName,xmlName] = await page.evaluate(() => window.__exports.slice(2).map(f => f.defaultName))
  assert.match(luaName, /^DiscoPilotDinner[01]{4}[.]lua$/)
  assert.equal(xmlName, luaName.replace('.lua','.xml'))

  // The native paired export reports a folder or error only beside the requesting plugin.
  await page.evaluate(() => {
    window.electronAPI.exportPlugin = async ({ name }) => {
      if (/^DiscoPilotDinner[01]{4}$/.test(name) && !window.__retryLayout) throw Error('Layout export denied')
      return '/Downloads/' + name + '-test'
    }
  })
  const buildPanel = page.locator('details').filter({ has: exportBuild })
  const layoutPanel = page.locator('details').filter({ has: exportLayout })
  const buildSaved = /Saved both plugin files in .*DiscoPilotBuild-test/
  await exportBuild.click()
  await buildPanel.getByText(buildSaved).waitFor()
  assert.equal(await layoutPanel.getByText(buildSaved).count(), 0)
  await exportLayout.click()
  await layoutPanel.getByRole('alert').filter({ hasText: 'Layout export denied' }).waitFor()
  assert.equal(await buildPanel.getByText('Layout export denied').count(), 0)
  assert.ok(await buildPanel.getByText(buildSaved).isVisible())
  await page.evaluate(() => { window.__retryLayout = true })
  await exportLayout.click()
  await layoutPanel.getByText(/Saved both plugin files in .*DiscoPilotDinner[01]{4}-test/).waitFor()
  assert.equal(await layoutPanel.getByText('Layout export denied').count(), 0)
  assert.ok(await buildPanel.getByText(buildSaved).isVisible())
  await layoutSettings.click()
  await position.fill('')
  await generated.check()
  await advanced.click()
  assert.equal(await send.isDisabled(), true, 'changing preset references requires a new check')
  if (protectedRun) {
    await page.getByText(/Show options ·/).click()
    await page.getByLabel('Build from the saved stage map').check()
    await page.getByText('Included groups · Movers',{exact:true}).waitFor()
    assert.equal(await page.getByLabel('Build script').isEditable(), false)
    await shot('protected')
  }
  await page.evaluate(() => { window.__hazard = true })
  await checkConsole.click()
  await page.getByText(/contains effects devices/).first().waitFor({ timeout: 10000 })
  assert.equal(await send.isDisabled(), true)
  await page.evaluate(() => { window.__hazard = false })
  await checkConsole.click()
  await checked.waitFor({ timeout: 10000 })
  const before = (await osc()).length
  const expectedScript = await script.inputValue()
  await send.click()
  await waitForBuild(180000)
  const layered = (await osc()).slice(before).map((m) => m.cmd)
  assertRecipeCues(layered)
  const record = await page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.session.buildInventory)
  assert.equal(record.protectedScript, expectedScript, 'save the exact recipe script for verification')
  assert.ok(layered.includes('Group "Movers"'), 'selects named group')
  assert.equal(layered.includes('Group 2'), !protectedRun, 'exclude protected artist key group')
  assert.ok(layered.includes('Store Sequence 907 Cue 1'))
  assert.equal(layered[0], 'Preview On')
  assert.equal(layered.at(-1), 'Preview Off')
  assert.ok(layered.filter((c) => /^Store Preset \d+\.\d+ /.test(c)).length > 10, 'presets stored')
  assert.ok(layered.some((c) => /^Store Sequence 904 Cue \d+/.test(c)), 'movement cues stored')
  assert.ok(layered.some((c) => /^Label MAtricks 90\d /.test(c)), 'MAtricks labelled')
  assert.ok(!layered.includes('ClearAll'))
  if (protectedRun) {
    const groups = layered.filter(c=>/^(Off )?Group /.test(c))
    assert.ok(groups.length > 10 && groups.every(c=>/^(Off )?Group "Movers"$/.test(c)))
  }
  console.log(`layered build: ${layered.length} commands delivered in order`)

  // ── Live show ─────────────────────────────────────────────────────────────
  const liveFrom = (await osc()).length
  await page.getByRole('button', { name: 'Open Dashboard' }).click()
  await page.getByText('Lighting preview').waitFor()
  const arm = async () => {
    await button('Verify Console').click()
    await button('ARM').click()
    await button('DISARM').waitFor()
  }
  await page.waitForTimeout(300)
  assert.equal((await osc()).length, liveFrom, 'rehearsal opens without OSC')
  const duration = Number(process.env.E2E_ENDURANCE_SECONDS)
  if (duration) {
    if (process.env.E2E_HANDOVERS) await button('Band').click()
    for (const name of ['Strobe','Automatic drops']) {
      const toggle = page.getByRole('switch', {name,exact:true})
      if (await toggle.isChecked()) await toggle.evaluate(el=>el.click())
      assert.equal(await toggle.isChecked(), false)
    }
  }
  if (protectedRun) {
    for(const [key,reason] of [['__missing',/missing at matricks/i],['__hazard',/contains effects devices/]]) {
      await page.evaluate(k=>{window[k]=true},key)
      await button('Verify Console').click()
      await page.getByText(reason).first().waitFor({timeout:8000})
      assert.equal(await button('ARM').isDisabled(),true)
      await page.evaluate(k=>{window[k]=false},key)
    }
  }
  if (duration) await page.evaluate(() => {window.__osc.length = 0})
  await arm()
  console.log('ARM confirmed, listening to', process.env.E2E_ENDURANCE_WAV ? 'recorded mix' : 'proof track')
  if (protectedRun) {
    await button('DISARM').click()
    await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('disco-pilot'))
      session.state.session.show.seqStart += 10
      localStorage.setItem('disco-pilot',JSON.stringify(session))
    })
    await page.reload()
    await page.getByRole('button',{name:'Rehearse E2E Night'}).click()
    await page.getByText(/Build and verify the current fixture selection/).waitFor()
    assert.equal(await button('Verify Console').isDisabled(),true)
    assert.equal(await button('ARM').isDisabled(),true)
    assert.equal((await osc()).length,0)
    console.log('Protected program built, armed, released and rejected after slot change')
  } else if (duration) {
    const {endure} = await import('./endurance.mjs')
    await endure(page, button, errors, duration)
  } else {
  const t0 = Date.now()
  await page.waitForTimeout(listenSeconds * 1000)
  await shot('4-dashboard')
  let live = (await osc()).slice(liveFrom)
  const cmds = live.map((m) => m.cmd)
  const bpmText = await page.locator('[class*="bpmDisplay"]').innerText()
  console.log(`detected BPM on screen: ${bpmText}`)
  console.log(cmds.map((c, i) => `  +${((live[i].t - t0) / 1000).toFixed(1)}s ${c}`).join('\n'))

  // Layered layout: colour 901, base 902, movement 904, dimmer 905, strobe 907, hit 908 (showPlan.js LAYER_SLOTS).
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
  // Startup can also fade movement to zero while the detector warms up.
  // Match the planted passage on the track clock, before the build begins.
  const breakdown = live.findIndex(({ t, cmd }) =>
    t - t0 >= AT.breakdown * 1000 && t - t0 < AT.build * 1000 &&
    /^FaderTemp Sequence 904 At 0 Fade [1-9]/.test(cmd))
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

  // The console panel cannot override the verified recipe destinations.
  await button('DISARM').click()
  await button('Console').click()
  await page.getByRole('dialog', { name: 'Console' }).waitFor()
  await button('Commands').click()
  assert.equal(await page.getByRole('button', { name: 'Apply commands' }).count(), 0)
  const flash = page.getByLabel('Command for Drop flash on')
  assert.equal(await flash.isEditable(), false)
  assert.equal(await flash.inputValue(), 'On Sequence 908')
  await shot('6-console-panel')
  await page.keyboard.press('Escape')

  // ── Restart mid-show ──────────────────────────────────────────────────────
  await page.reload()
  await page.getByRole('button', { name: /Rehearse E2E Night/ }).click()
  await page.getByText('Lighting preview').waitFor()
  await page.waitForTimeout(200)
  assert.equal((await osc()).length, 0, 'restart returns to rehearsal')
  await arm()
  await page.waitForTimeout(1000)
  const after = (await osc()).map((m) => m.cmd)
  assert.ok(after.some((c) => c.startsWith('Goto Sequence')), 'after a restart the operator can re-arm')

  }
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
