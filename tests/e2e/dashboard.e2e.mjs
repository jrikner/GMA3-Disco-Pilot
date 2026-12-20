/**
 * Dashboard states that need no console build: a silent input and the empty
 * tempo placeholder. Headless Chromium, muted, a fake microphone that plays an
 * all-zero WAV, and a recorder in place of the console.
 *
 *   npx vite build && node tests/e2e/dashboard.e2e.mjs
 */
import { chromium,_electron } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {compareRestraint} from '../../src/engine/rehearsalTrace.js'
import {buildRecipePlan} from '../../src/ma3/showPlan.js'
import {DEFAULT_PERFORMANCE} from '../../src/engine/performance.js'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shots = process.env.E2E_SHOTS || ''

function silentWav(seconds = 30, sampleRate = 44100) {
  const data = Buffer.alloc(seconds * sampleRate * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-e2e-')), 'silence.wav')
  fs.writeFileSync(file, Buffer.concat([header, data]))
  return file
}

const executablePath=process.argv[2]
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'pilot-silent-'))
const server=executablePath?null:await preview({root,preview:{port:0,host:'127.0.0.1'},logLevel:'error'})
const args=[
    '--mute-audio', '--disable-webgl',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${silentWav()}`,
    '--autoplay-policy=no-user-gesture-required',
  '--disable-background-networking']
if(executablePath)assert.ok(fs.realpathSync(executablePath).includes('/release/pilot-1218/stage-'))
const browser=executablePath ? await _electron.launch({executablePath,env:{...process.env,DISCO_ISOLATED:'1'},args:[...args,'--user-data-dir='+profile]}) :
  await chromium.launch({headless:true,executablePath:process.env.E2E_CHROMIUM||undefined,args})
const page=executablePath?await browser.firstWindow():await browser.newPage({viewport:{width:1400,height:900}})
if(executablePath){
  const [packaged,exe,dir]=await browser.evaluate(({app})=>[app.isPackaged,process.execPath,app.getPath('userData')])
  assert.ok(packaged && exe===executablePath && fs.realpathSync(dir)===fs.realpathSync(profile))
}else await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort())
page.setDefaultTimeout(11000)
// Leave model assets available and verify a GPU failure keeps the dashboard usable.
page.on('pageerror', e => console.error(e))
await page.addInitScript(() => {
  localStorage.setItem('disco-pilot', JSON.stringify({
    version: 2,
    state: {
      session: {
        name: 'Dashboard E2E',
        fixtureGroups: [{ id: 'g1', fixtureType: 'LED PAR', maGroupName: 'Pars', attributes: { rgb: true } }],
        tonightContexts: ['edm'],
        actions: {},
      },
      osc: { host: '', port: 8000, prefix: 'gma3' },
      audioDeviceId: null,
      inputGain: 1.6,
      autoInputGain: false,
    },
  }))
  if(typeof OffscreenCanvas!=='undefined'){
    const make=OffscreenCanvas.prototype.getContext
    OffscreenCanvas.prototype.getContext=function(type,...args){
      return /webgl/.test(type)?null:make.call(this,type,...args)
    }
  }
  const context=HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext=function(type,...args){
    return /webgl/.test(type)?null:context.call(this,type,...args)
  }
  if(!window.electronAPI)window.electronAPI = {
    oscConnect: async () => ({ success: false, error: 'no console in this test' }),
    oscSend: async () => ({ success: false }),
    oscStartReceive: async () => ({ success: true }),
    onOscReceived: () => () => {},
    oscDisconnect: async () => ({ success: true }),
    onMicrophonePermission: () => () => {},
    fileSave: async () => ({ success: true }),
    profileList: async () => ({ success: true, profiles: [] }),
    profileSave: async () => ({ success: true }),
    profileLoad: async () => ({ success: false }),
  }
})

try {
  if(executablePath)await page.reload()
  else await page.goto(server.resolvedUrls.local[0])
  if (process.env.DJ_LOOPBACK) {
    await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('disco-pilot')).state.session
      window.electronAPI.profileSave = async () => ({ success: false, error: 'Test failure' })
      window.electronAPI.profileList = async () => ({ success: true, profiles: ['Comparison'] })
      window.electronAPI.profileLoad = async () => ({ success: true, data: { session: { ...session, name: 'Comparison' } } })
    })
    await page.getByRole('button', { name: 'Save Setup' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Test failure').waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByLabel('Open a saved setup').selectOption('Comparison')
    await page.getByText('Compare with Comparison').waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: 'Open in rehearsal' }).click()
  } else {
    await page.getByRole('button', { name: /Rehearse Dashboard E2E/ }).click()
  }
  await page.getByText('Lighting preview').waitFor()

  // Empty tempo: a light placeholder with an accessible name, not a heavy dash.
  const tempo = page.getByLabel('no tempo yet')
  await tempo.waitFor({ timeout: 3000 })
  assert.notEqual((await tempo.innerText()).trim(), '–', 'no bare en dash at tempo size')
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'dashboard-empty-tempo.png') }) }

  // Silent input: a visible, announced hint naming the input and the picker.
  const hint = page.getByRole('status').filter({ hasText: /No signal/ })
  await hint.waitFor({ timeout: 15000 })
  await page.getByText(/Genre follows tempo only/).waitFor({ timeout: 5000 })
  console.log('Silent input, forced WebGL loss and tempo-only fallback visible')
  assert.match(await hint.innerText(), /system default input/i)
  assert.match(await hint.innerText(), /input picker|Audio input/i)
  // Silence is no tempo: not the detector's 120 default.
  assert.equal(await page.getByLabel('no tempo yet').count(), 1, 'a silent input shows no tempo')
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-no-signal.png') })
  if (process.env.DJ_LOOPBACK) {
    const { testOperator } = await import('./operator.mjs')
    await testOperator(page)
  }
  if (!process.env.DJ_LOOPBACK) {
    const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4000})
    if(executablePath)await browser.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1024,700))
    else await page.setViewportSize({width:1024,height:700})
    await page.emulateMedia({reducedMotion:'reduce'})
    await click('Tools')
    await click('Compare synthetic passage')
    const rows=page.getByText(/automatic hits? · [0-9]+ strobes? \(/)
    await rows.first().waitFor({timeout:5000})
    assert.equal(await rows.count(),3)
    const rig=await page.evaluate(()=>JSON.parse(localStorage.getItem('disco-pilot')).state.session)
    const expected=compareRestraint(DEFAULT_PERFORMANCE,buildRecipePlan(rig))
    const actual=await rows.allTextContents()
    for(const [i,r] of expected.entries()){
      assert.equal(r.manualHits,0)
      assert.ok(actual[i].includes(r.restraint+' · '+r.automaticHits+' automatic hits · '+r.strobeStarts+' strobes ('+r.strobeMs+' ms)'))
      assert.ok(actual[i].includes(r.layerChanges+' layer changes · queue peak '+r.peakQueueDepth))
    }
    console.log('comparison',actual)
    await click('moderate')
    await click('Cinematic')
    await click('Stage')
    await click('Place at centre')
    await click('Open 3D rehearsal')
    await click('Capture A')
    await page.getByLabel('2D plan').check()
    if (shots) await page.screenshot({path:path.join(shots,'design.png')})
    await click('System')
    await page.getByText('Show preflight').waitFor({timeout:2000})
    await click('Lock setup')
    await click('Design')
    assert(await page.getByRole('button',{name:'Save to setup'}).isDisabled())
    await click('Apply')
    await click('Close')
    assert.equal(await page.evaluate(() => document.activeElement.textContent),'Tools')
    await page.getByText(/Cinematic · .*moderate/).waitFor({timeout:3000})
    await click('Hold Look')
    await click('Release Hold')
    await click('Director cues')
    await click('Run 16s')
    await page.getByRole('button',{name:/Undo Bigger/}).click({timeout:2000})
    await click('Tools')
    await page.getByRole('dialog').getByRole('button', {name:'Preview blackout', exact:true}).click()
    await page.getByRole('dialog').getByText('Blackout active').waitFor()
    if (shots) await page.screenshot({path:path.join(shots,'blackout.png')})
  }
  console.log('DASHBOARD E2E PASS')
} catch (error) {
  if (shots) await page.screenshot({ path: path.join(shots, 'dashboard-failure.png') }).catch(() => {})
  console.error((await page.locator('body').innerText()).slice(-660))
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  if(server) await server.close()
  fs.rmSync(profile,{recursive:true,force:true})
}
