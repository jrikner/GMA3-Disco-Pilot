// Run against the staged renderer or an explicitly supplied packaged executable.
// Only use a disposable profile. No desk or DJ calls.
import { _electron, chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const executablePath = process.argv[2] && path.resolve(process.argv[2])
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'wada-rehearsal-'))
const args = ['--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-webgl','--disable-background-networking']
let app, server, browser, page
const errors = []
const shot = async name => {
  if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
}
try {
  if (executablePath) {
    assert.ok(fs.realpathSync(executablePath).includes('/release/pilot-1218/stage-'))
    app = await _electron.launch({executablePath,env:{...process.env,DISCO_ISOLATED:'1'},args:[...args,'--user-data-dir='+dir],timeout:90000})
    assert.deepEqual(await app.evaluate(({app})=>[app.isPackaged,process.execPath]),[true,executablePath])
    assert.equal(fs.realpathSync(await app.evaluate(({app})=>app.getPath('userData'))),fs.realpathSync(dir))
    page = await app.firstWindow()
  } else {
    server = await preview({preview:{port:0,host:'127.0.0.1'},logLevel:'error'})
    browser = await chromium.launch({args})
    page = await browser.newPage({viewport:{width:1024,height:700}})
    await page.addInitScript(()=>{ window.electronAPI = {
      onMicrophonePermission:()=>()=>{},profileList:async()=>({success:true,profiles:[]}),
    } })
    await page.goto(server.resolvedUrls.local[0])
  }
  page.on('pageerror', e=>errors.push(e.message))
  page.setDefaultTimeout(10000)
  const button = name=>page.getByRole('button',{name,exact:true})
  const click = name=>button(name).click()
  await button('Set Up Console').waitFor({timeout:30000})
  await page.evaluate(()=>{
    const session = {name:'Wada test',fixtureGroups:['Truss','Wash'].map(maGroupName=>({
      maGroupName,attributes:{rgb:true,pt:true,dimmer:true}}))}
    localStorage.setItem('disco-pilot',JSON.stringify({version:3,state:{session}}))
  })
  await page.reload()
  const colours = page.getByRole('button',{name:/^Colour preferences/})
  await colours.click()
  assert.equal(await button('Standard').getAttribute('aria-pressed'),'true')
  await click('Wada')
  const edm = 'Choose colours for EDM / House'
  await shot('wada-auto')
  await click(edm)
  const choices = page.getByRole('button',{name:/^Wada \d{3}$/})
  assert.equal(await choices.count(),348)
  await click('4')
  assert.equal(await choices.count(),108)
  await click('All')
  await click('Wada 002')
  await shot('wada-book')
  const query = page.getByLabel('Find a combination')
  await query.fill('#12354e')
  assert(await button('Wada 002').isVisible())
  await query.fill('002')
  assert.equal(await choices.count(),1)
  await page.getByLabel('Apply to all genres').check()
  await click('Use Wada 002')
  assert.equal(await page.getByRole('button',{name:/^Reset .* to automatic/}).count(),8)
  await click('Reset EDM / House to automatic')
  await click(edm)
  await page.keyboard.press('Escape')
  await click('Overview')
  await page.reload()
  await colours.click()
  const resets = page.getByRole('button',{name:/^Reset .* to automatic/})
  assert.equal(await resets.count(),7)
  for(let i=0;i<7;i++) await resets.first().click()
  await click(edm)
  await click('Wada 002')
  await click('Use Wada 002')
  await shot('wada-setup')
  await click('Overview')
  await click('Rehearse Wada test')
  await button('Stop Listening').waitFor({timeout:30000})
  await click('Wada palette · Follow song')
  const panel = page.getByRole('region',{name:'Wada palette'})
  assert.equal(await panel.getByRole('button',{name:/ · Wada [0-9]{3}$/}).count(),24)
  const manual = 'EDM / House 1 · Wada 002'
  await click(manual)
  assert.equal(await button(manual).getAttribute('aria-pressed'),'true')
  await shot('wada-live')
  await click('Done')
  await page.locator('span').filter({hasText:/^Wada 002 · /}).first().waitFor()
  assert(await button('ARM').isDisabled())
  await shot('wada-playback')
  await click('Wada palette · Wada 002')
  await click('Follow song')
  assert.equal(await button('Follow song').getAttribute('aria-pressed'),'true')
  await click('Done')
  await button('Wada palette · Follow song').waitFor()
  assert.deepEqual(errors,[])
  console.log('Passed',executablePath?'Electron':'Chromium','catalogue, filters, all genres, reset, persistence, manual rehearsal and Follow song')
} catch(error) {
  console.error(errors,await page?.locator('body').innerText({timeout:3000}).catch(()=>''),error)
  await shot('wada-error').catch(()=>{})
  throw error
} finally {
  if(app){
    const timer=setTimeout(()=>app.process().kill('SIGKILL'),15000)
    try { await app.close() } finally { clearTimeout(timer) }
  }
  await browser?.close()
  await server?.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
