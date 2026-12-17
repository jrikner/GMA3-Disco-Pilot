// Run with the path to the packaged Electron executable. The desk is a local
// UDP peer on a private ephemeral port. No show or real console is used.
import { _electron as electron } from 'playwright'
import { Client, Server } from 'node-osc'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { recipeFixture } from './recipeFixture.mjs'
import { buildRecipePlan } from '../../src/ma3/showPlan.js'
import { layoutIdentity, installCommands, liveConfig, layoutMacroCount } from '../../src/ma3/liveLayout.js'

const executablePath = path.resolve(process.argv[2])
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'disco-layout-'))
const host = '127.0.0.1'
const server = new Server(0, host)
await once(server, 'listening')
const port = server._sock.address().port
const client = new Client(host,9124)
const osc = {host,port,prefix:''}
const session = {name:'Layout test',tonightContexts:['edm'],fixtureGroups:[
  {id:'one',fixtureType:'Moving head',maGroupName:'Test',attributes:{rgb:true,pt:true,dimmer:true,zoom:true}},
]}
const {dump,storage} = recipeFixture(session,'practice')
const config = liveConfig({},buildRecipePlan(session))
const chunks = JSON.stringify(dump).match(/.{1,1200}/g)
const errors = [], frames = [], uploads = []
const reply = (addr,...args) => client.send(addr,...args)
let token, dropped = true, badReply = false
server.on('message', ([address,cmd]) => {
  try {
    assert.equal(address, '/cmd')
    const ping = cmd.match(/p\('\/dp\/ping'\)\.\.p\(',ssss'\)\.\.p\('(\w+)'\)/)
    const read = cmd.match(/f\('[^']+',\d+,'(\w+)'/)
    if (ping) reply('/dp/ping',ping[1],'2.5.1.1','false','practice')
    if (read) chunks.forEach((v,i)=>reply('/dp/import',read[1],i+1,chunks.length,v))
    if (cmd.includes('DP_LAYOUT_')) {
      const id = cmd.match(/DP_LAYOUT_(\w+)/)[1]
      if (cmd.endsWith('={}"')) uploads.push([])
      const latest=uploads.at(-1)
      latest.push(cmd)
      if (cmd.includes('table.concat(DP_LAYOUT_')) {
        assert.deepEqual(latest,installCommands({host,show:'practice',config:{...config,token:id}}))
        const action = token ? 'linked' : 'built'
        token ||= id
        reply('/dp/built',id+' '+action+' '+token+' 8 949 '+(948+layoutMacroCount(config.available))+' 973 995')
      }
    }
    if (cmd.startsWith("Plugin '")) assert.ok(cmd.startsWith("Plugin '" + layoutIdentity(config.available).plugin + "' "))
    const match = cmd.match(/^Plugin 'DiscoPilotDinner[01]{4}' "(sync|test) (\w+) (\w+) (\d+) 127\.0\.0\.1 9124 (.*)"$/)
    if (match) {
      const [,verb,id,run,n,payload]=match
      assert.equal(id,token)
      assert.equal(payload.split('|').length,23)
      if (verb==='test') {
        assert.match(payload,/DISARMED.*SYNC TEST OK/)
      } else {
        frames.push({run,n,payload})
        if (dropped) {dropped=false;reply('/dp/synced','obsolete '+n+' ok');return}
        if (badReply) { reply('/dp/synced',run+' '+n+' error Missing appearance');return }
      }
      reply('/dp/synced',run+' '+n+' ok')
    }
  } catch (e) { errors.push(String(e).slice(0,400)); console.error(errors.at(-1)) }
})
const wait = async predicate => {
  for (let i=0;i<150;i++){ if (predicate()) return; await delay(50) }
  throw Error('Timed out waiting for a frame. '+JSON.stringify(frames.at(-1)))
}
let app,page
try {
  app=await electron.launch({executablePath,env:{...process.env,NODE_ENV:'production'},timeout:90000,
    args:['--user-data-dir='+profile,'--use-fake-device-for-media-stream','--mute-audio','--disable-webgl','--disable-background-networking']})
  page=await app.firstWindow({timeout:45000})
  const [packaged,dir]=await app.evaluate(({app})=>[app.isPackaged,app.getPath('userData')])
  assert(packaged && fs.realpathSync(dir)===fs.realpathSync(profile))
  page.on('pageerror',e=>errors.push(String(e)))
  page.setDefaultTimeout(12500)
  const button = name=>page.getByRole('button',{name,exact:true})
  const click = name=>button(name).click()
  const shot = name=>process.env.E2E_SHOTS && page.screenshot({path:path.join(process.env.E2E_SHOTS,name+'.png')})
  await button('Set Up Console').waitFor()
  await page.evaluate(({state,storage,port})=>{
    localStorage.setItem('disco-pilot',JSON.stringify({version:3,state}))
    for(const [k,v] of Object.entries(storage))localStorage.setItem(k.replaceAll('127.0.0.1:8000','127.0.0.1:'+port),v.replaceAll('127.0.0.1:8000','127.0.0.1:'+port))
  },{state:{osc,session:{...session,buildInventory:{...session.buildInventory,endpoint:host+':'+port}}},storage,port})
  await page.reload()
  await click('Console')
  await click('Test Connection')
  await page.getByText(/grandMA3 2\.5\.1\.1 answered/).waitFor()
  await click('Build the show')
  await click('Install Layout on Console')
  await page.getByText(/Built Layout 8/).waitFor()
  await click('Install Layout on Console')
  await page.getByText(/Reconnected to Layout 8/).waitFor()
  await click('Test Layout Sync')
  await page.getByText(/Layout 8 confirmed all 23 tiles/).waitFor()
  await shot('test')
  console.log('Packaged Electron and UDP · matching uploads, reconnect and disarmed layout test passed')
  await page.reload()
  await click('Rehearse Layout test')
  await click('Verify Console')
  await page.waitForSelector('button:enabled:text-is("ARM")')
  assert.equal(frames.length,0)
  await click('ARM')
  await wait(()=>frames.length===1)
  await delay(300)
  assert.equal(await page.getByText('Layout 8 · Synced').count(),0)
  await page.getByText('Layout 8 · Synced').waitFor()
  assert(frames.length>=2)
  const run=frames.at(-1).run
  reply('/dp/press','obsolete 1 blackout')
  reply('/dp/press','blackout')
  reply('/dp/press',run+' 1 lock:techno')
  await wait(()=>frames.at(-1).payload.includes('Techno LOCKED'))
  const blackout=page.getByRole('button',{name:/Blackout/}).first()
  assert.equal(await blackout.getAttribute('aria-pressed'),'false')
  reply('/dp/press',run+' 1 blackout')
  await delay(300)
  assert.equal(await blackout.getAttribute('aria-pressed'),'false')
  await shot('synced')
  await click('All White')
  await wait(()=>frames.at(-1).payload.includes('16.3.'))
  await click('End All White')
  await wait(()=>frames.at(-1).payload.includes('16.1.'))
  badReply=true
  await page.getByRole('button',{name:/^Resend to Console/}).click()
  await page.getByText('Layout 8 · Missing appearance').waitFor()
  badReply=false
  await page.getByText('Layout 8 · Synced').waitFor()
  console.log('Confirmed retry, stale and duplicate press rejection, desk genre lock, dashboard White, error reporting and recovery')
  await click('DISARM')
  await page.getByText('Layout paused while disarmed').waitFor()
  const count=frames.length
  reply('/dp/press',run+' 2 blackout')
  await delay(1100)
  assert.equal(frames.length,count)
  assert.equal(await blackout.getAttribute('aria-pressed'),'false')
  // Model a show that has gained a Beam sequence since the desk layout was installed.
  await page.evaluate(()=>{
    const saved=JSON.parse(localStorage.getItem('disco-pilot'))
    const layout=saved.state.session.layoutInventory
    layout.available=layout.available.filter(key=>key!=='beam')
    layout.macros[1]--
    localStorage.setItem('disco-pilot',JSON.stringify(saved))
  })
  await page.reload()
  await click('Rehearse Layout test')
  await click('Verify Console')
  await page.waitForSelector('button:enabled:text-is("ARM")')
  await click('ARM')
  await wait(()=>frames.length>count)
  await page.getByText('Layout 8 · Synced').waitFor()
  const second=frames.at(-1)
  assert.notEqual(second.run,run)
  assert.equal(second.payload.split('|')[21],'22.1.Unused')
  reply('/dp/press',second.run+' 1 layer:beam')
  reply('/dp/press',second.run+' 2 layer:movement')
  await wait(()=>frames.at(-1).payload.includes('Movement OFF'))
  assert.equal(await page.getByRole('switch',{name:'Beam',exact:true}).isChecked(),true)
  await click('DISARM')
  console.log('Rebuilt show kept missing layout controls inactive while other buttons remained live.')
  assert.deepEqual(errors,[])
  console.log('Disarm stopped updates and presses. No renderer errors.')
} catch (e) {
  console.error((await page?.locator('body').innerText({timeout:1500}))?.slice(-1800),errors)
  throw e
} finally {
  client.close()
  server.close()
  if (app) await app.evaluate(({app})=>app.exit(0)).catch(()=>{})
}
