/** Muted local-only simulated layout test. Build first with npx vite build. */
import assert from 'node:assert/strict'
import { recipeFixture, simulateDesk, testRenderer } from './recipeFixture.mjs'

import { buildRecipePlan } from '../../src/ma3/showPlan.js'
import { layoutIdentity, liveConfig, layoutMacroCount } from '../../src/ma3/liveLayout.js'
const session = {name:'Layout test',tonightContexts:['edm'],show:{liveLayout:true,positionPreset:'2.1'},fixtureGroups:[
  {id:'one',fixtureType:'Moving head',maGroupName:'Test',attributes:{rgb:true,pt:true,dimmer:true,zoom:true}},
]}
const fixture=recipeFixture(session,'practice')
const {available}=liveConfig({},buildRecipePlan(session))
session.layoutInventory={protocol:3,status:'installed',token:'a'.repeat(32),available,
  plugin:layoutIdentity(available).plugin,endpoint:'127.0.0.1:8000',show:'practice',
  layout:8,slot:21,pool:1,macros:[949,948+layoutMacroCount(available)],appearances:[973,995],steps:[]}
const {page,start,close}=await testRenderer(process.argv[2])
try {
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(simulateDesk,{session,fixture})
  async function capture(name) {
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  await start()
  await click('Rehearse Layout test')
  await click('Verify Console')
  await page.waitForSelector('button:enabled:text-is("ARM")')
  assert.equal(await page.evaluate(()=>window.frames.length),0)
  await click('ARM')
  await page.waitForFunction(()=>window.frames.length===1)
  await page.waitForTimeout(300)
  assert.equal(await page.getByText('Layout 8 · Synced').count(),0)
  const synced=()=>page.getByText('Layout 8 · Synced').waitFor()
  await synced()
  const frames=()=>page.evaluate(()=>window.frames)
  const [first,second]=await frames()
  assert.notEqual(first.boot,second.boot)
  const press=async (frame,serial,action)=>page.evaluate(value=>{window.reply('/dp/press',value)},[frame.id,frame.boot,frame.n,serial,action].join(' '))
  await press(first,1,'blackout')
  await press(second,1,'lock:techno')
  await page.waitForFunction(()=>window.frames.at(-1).payload.includes('Techno LOCKED'))
  const third=(await frames()).at(-1)
  assert.equal(third.serial,'1')
  assert.equal(third.result,'y')
  await synced()
  await press(third,1,'blackout')
  await page.waitForTimeout(300)
  const blackout=page.getByRole('button',{name:/Blackout/}).first()
  assert.equal(await blackout.getAttribute('aria-pressed'),'false')
  await capture('synced')
  await click('All White')
  await page.waitForFunction(()=>window.frames.at(-1).payload.includes('16.3.'))
  await click('End All White')
  await page.waitForFunction(()=>window.frames.at(-1).payload.includes('16.1.'))
  await page.evaluate(()=>{window.badReply=true})
  await page.getByText('Layout 8 · Missing appearance').waitFor()
  await page.evaluate(()=>{window.badReply=false})
  await synced()
  console.log('Confirmed retry, stale and duplicate press rejection, desk genre lock, dashboard White, error reporting and recovery')
  await click('DISARM')
  await page.waitForFunction(()=>window.events.at(-1)==='check')
  const count=(await frames()).length
  await press((await frames()).at(-1),2,'blackout')
  await page.waitForTimeout(1100)
  assert.equal((await frames()).length,count)
  assert.equal(await blackout.getAttribute('aria-pressed'),'false')
  assert.deepEqual(errors,[])
  assert.deepEqual(await page.evaluate(()=>window.bad),[])
  console.log('Disarm stopped updates and presses. No renderer errors.')
} catch(error) {
  console.error((await page?.locator('body').innerText())?.slice(-1700),await page?.evaluate(()=>[window.bad,window.events.slice(-10)]))
  throw error
} finally {
  await close()
}
