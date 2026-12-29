/**
 * The whole night in the real renderer: check the console, Build and Send, ARM, play a track, use the keys, restart.
 *
 * Audio: the browser's fake microphone plays the generated proof track (tests/fixtures/proofTrack.mjs: 128 BPM, a
 * planted breakdown, build and drop). Console: simulateDesk (recipeFixture.mjs). It accepts only the wire format the
 * app uses on a desk, and shows an object only after the guarded store for it arrived. No network.
 *
 *   npx vite build && npm run test:e2e
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AT, track, wav as wavBytes } from '../fixtures/proofTrack.mjs'
import { buildRecipePlan } from '../../src/ma3/showPlan.js'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

const endurance = Number(process.env.E2E_ENDURANCE_SECONDS || 0)
const wav = process.env.E2E_ENDURANCE_WAV || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-e2e-')), 'proof.wav')
if (!process.env.E2E_ENDURANCE_WAV) fs.writeFileSync(wav, wavBytes(track()))
else assert.ok(endurance > 0)
const listenSeconds = Number(process.env.E2E_LISTEN_SECONDS || 80)
const shots = process.env.E2E_SHOTS || ''

const session = {
  name: 'E2E Night', tonightContexts: ['edm'], show: { positionPreset: '2.1' },
  fixtureGroups: [
    { id: 'ma-1', fixtureType: 'Moving Head (Wash)', maGroupName: 'Movers', attributes: { dimmer: true, rgb: true, pt: true, strobe: true } },
    { id: 'ma-2', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { dimmer: true, rgb: true, strobe: true } },
  ],
}
const unbuilt = structuredClone(session)
const slots = buildRecipePlan(unbuilt).sequences
const fixture = { ...recipeFixture(session, 'e2e'), storage: {}, building: true }
fixture.dump.poolNo = 1
fixture.dump.speed.push(...Array.from({ length: 16 - fixture.dump.speed.length }, (_, i) => ({ no: fixture.dump.speed.length + i + 1, refs: 0, name: 'Speed' + (fixture.dump.speed.length + i + 1), fader: 50 })))

const { page, start, close } = await testRenderer(process.argv[2], wav)
const errors = []
const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + '.png') }) } }
try {
  page.setDefaultTimeout(30000)
  page.on('pageerror', e => errors.push(e.message))
  // The genre model would hold up the synthetic audio clock; the genre test runs it.
  await page.route('**/models/**', route => route.fulfill({ status: 404, body: '' }))
  await page.addInitScript(() => { window.__dpFastBuild = true }) // no pacing: this desk answers at once (BuildShow.jsx)
  await page.addInitScript(simulateDesk, { session: unbuilt, fixture })
  const button = name => page.getByRole('button', { name, exact: true })
  const heard = () => page.evaluate(() => window.heard)
  const since = async mark => (await heard()).slice(mark).map(m => m.cmd)

  // ── Build and Send ────────────────────────────────────────────────────────
  await start()
  await button('Console').click()
  await page.getByLabel('Console IP address').fill('127.0.0.1')
  await button('Test Connection').click()
  await page.getByText(/grandMA3 [\d.]+ answered/).first().waitFor()
  await button('Build the show').click()
  const send = page.getByRole('button', { name: /Send to Console/ })
  assert.ok(await send.isDisabled(), 'Send needs a console check')
  await button('Check Console').click()
  await page.getByText(/Checked destinations/).waitFor()
  assert.ok(await send.isDisabled(), 'Send needs the separate station confirmed')
  await page.getByLabel('I confirmed a separate').check()
  assert.deepEqual(await page.evaluate(() => window.built), [], 'checking stores nothing')
  const script = (await page.getByLabel('Build script').inputValue()).split('\n').map(l => l.trim()).filter(l => l && !/^(#|\/\/|--)/.test(l))
  await send.click()
  const result = page.locator('[role="status"]').filter({ hasText: /Sent \d+ commands|Stopped after|failed|not / })
  await result.first().waitFor({ timeout: 180000 })
  assert.match(await result.first().innerText(), /^Sent \d+ commands/)
  const built = await page.evaluate(() => window.built)
  assert.equal(built[0], 'Preview On')
  assert.equal(built.at(-1), 'Preview Off')
  assert.ok(!built.some(c => /^ClearAll|\/Overwrite|^Delete /.test(c)), 'nothing is cleared, overwritten or deleted')
  assert.deepEqual(built.filter(c => c.startsWith('Store ')), script.filter(c => c.startsWith('Store ')), 'the desk got the stores the operator saw, in order')
  // Every cue is a recipe: looks come from presets, never raw values.
  let recipe = false, lines = 0
  for (const c of built) {
    if (c === 'EditRecipe') recipe = !recipe
    if (recipe) assert.doesNotMatch(c, /^(Attribute |Step |Store Preset )/)
    if (c.startsWith('At Preset ')) { assert.ok(recipe, c); lines++ }
    if (c.startsWith('Store Sequence ')) { assert.ok(recipe && lines > 0, c); lines = 0 }
  }
  assert.equal(recipe, false, 'edit recipe mode is left off')
  console.log(`Build: ${built.length} commands stored in order`)
  await shot('built')

  // ── Live show ─────────────────────────────────────────────────────────────
  await button('Open Dashboard').click()
  await page.getByText('Lighting preview').waitFor()
  await page.waitForTimeout(300)
  assert.deepEqual(await heard(), [], 'rehearsal plays nothing on the desk')
  const arm = async () => {
    await button('Verify Console').click()
    await page.waitForSelector('button:enabled:text-is("ARM")')
    await button('ARM').click()
    await button('DISARM').waitFor()
  }
  if (endurance) {
    if (process.env.E2E_HANDOVERS) await button('Band').click()
    for (const name of ['Strobe', 'Automatic drops']) {
      const toggle = page.getByRole('switch', { name, exact: true })
      if (await toggle.isChecked()) await toggle.evaluate(el => el.click())
    }
    // endurance.mjs reads the playback transcript as window.__osc
    await page.evaluate(() => { window.__osc = []; const push = window.heard.push.bind(window.heard); window.heard.push = m => { window.__osc.push({ args: [m.cmd], t: m.t }); return push(m) } })
  }
  await arm()
  if (endurance) await (await import('./endurance.mjs')).endure(page, button, errors, endurance)
  else {
    await page.waitForTimeout(listenSeconds * 1000)
    await shot('dashboard')
    const live = await heard(), cmds = live.map(m => m.cmd)
    if (process.env.E2E_VERBOSE) console.log(live.map(m => ((m.t - live[0].t) / 1000).toFixed(1) + ' ' + m.cmd).join('\n'))
    const has = pattern => cmds.some(c => pattern.test(c))
    const seq = key => `Sequence ${slots[key]}`
    assert.ok(has(new RegExp(`^On ${seq('base')}$`)), 'base intensity on')
    for (const key of ['colour', 'movement', 'dimmer']) assert.ok(has(new RegExp(`^Goto ${seq(key)} Cue \\d+`)), `a ${key} layer started`)
    const bpm = Number(await page.getByTestId('bpm').innerText())
    assert.ok(Math.abs(bpm - 128) <= 3, `screen shows ~128 (got ${bpm})`)
    const tempos = cmds.filter(c => /^Master 3\.1 At BPM/.test(c)).map(c => Number(c.split(' ').pop()))
    assert.ok(tempos.some(b => [32, 64, 128].some(x => Math.abs(b - x) <= 3)), `the desk's tempo follows 128 (got ${tempos})`)
    assert.ok(cmds.length / listenSeconds < 3, `command rate stays low (${(cmds.length / listenSeconds).toFixed(2)}/s)`)

    // The planted breakdown fades the movement out, with no strobe; the planted drop flashes and strobes. The fake
    // microphone starts with the page's own listening, so find them by order, not by the clock.
    const strobe = `On ${seq('strobe')}`, hit = `On ${seq('hit')}`
    const drop = cmds.indexOf(hit)
    assert.ok(drop > 0, 'the planted drop flashed the hit')
    const calm = live.findLastIndex((m, i) => i < drop && new RegExp(`^FaderTemp ${seq('movement')} At 0\\b`).test(m.cmd))
    assert.ok(calm >= 0, 'the breakdown faded the movement out')
    const quiet = live.slice(calm + 1, drop).filter(m => m.t - live[calm].t < (AT.build - AT.breakdown - 4) * 1000).map(m => m.cmd)
    assert.ok(!quiet.includes(strobe), `no strobe in the breakdown: ${quiet}`)
    assert.ok(cmds.slice(drop).includes(strobe), 'the drop strobes')
    console.log(`Live: ${cmds.length} commands, ${bpm} BPM, ${cmds.filter(c => c === hit).length} drop flash`)

    // ── Keys ────────────────────────────────────────────────────────────────
    let mark = (await heard()).length
    await page.keyboard.press('7')
    await page.waitForTimeout(500)
    assert.ok((await since(mark)).some(c => c.startsWith(`Goto ${seq('colour')} Cue`)), 'key 7 locks rock: a new look')
    mark = (await heard()).length
    await page.keyboard.press('d')
    await page.waitForTimeout(1200)
    let fresh = await since(mark)
    assert.ok(fresh.includes(hit) && fresh.includes(`Off ${seq('hit')}`), `a manual drop flashes and releases: ${fresh}`)
    mark = (await heard()).length
    await page.keyboard.press('b')
    await page.waitForTimeout(1500)
    fresh = await since(mark)
    assert.ok(await page.evaluate(() => window.events.includes('black')), 'Blackout goes out as one desk step')
    assert.ok(!fresh.some(c => /^(On|Goto) /.test(c) || /^Fader\w+ .* At [1-9]/.test(c)), `nothing starts during Blackout: ${fresh}`)
    mark = (await heard()).length
    await page.keyboard.press('b')
    await page.waitForTimeout(500)
    fresh = await since(mark)
    assert.ok(fresh.includes(`On ${seq('base')}`) && fresh.some(c => c.startsWith(`Goto ${seq('colour')} Cue`)), `ending Blackout restores the look: ${fresh}`)

    // ── Restart ─────────────────────────────────────────────────────────────
    await button('DISARM').click()
    await button('Verify Console').waitFor()
    // The desk confirms the release about a second later. A reload before that asks for a review instead.
    await page.waitForFunction(() => window.events.includes('stop') && window.events.at(-1) === 'check')
    await page.waitForFunction(() => !localStorage.getItem('disco-pilot-unfinished-output'))
    await page.reload()
    await button('Rehearse E2E Night').click()
    await page.getByText('Lighting preview').waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => window.calls.length), 0, 'a restart returns to rehearsal')
    await arm()
    await page.waitForFunction(() => window.heard.some(m => m.cmd.startsWith('Goto Sequence')))
    console.log('Keys, DISARM and restart passed')
  }
  assert.deepEqual(await page.evaluate(() => window.bad), [])
  assert.deepEqual(errors, [])
  console.log('E2E PASS')
} catch (error) {
  await shot('failure').catch(() => {})
  console.error(errors, await page.evaluate(() => [window.bad, document.body.innerText.slice(-2500)]).catch(() => {}))
  throw error
} finally {
  await close()
}
