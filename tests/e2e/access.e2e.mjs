import {_electron} from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const executablePath=fs.realpathSync(process.argv[2])
assert.ok(executablePath.includes('/release/pilot-1218/stage-'))
const profile=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pilot-lifecycle-')))
const directory=path.join(profile,'profiles')
fs.mkdirSync(directory)
const launch=()=>_electron.launch({executablePath,env:{...process.env,NODE_ENV:'production',DISCO_ISOLATED:'1'},
  args:['--user-data-dir='+profile,'--mute-audio','--use-fake-device-for-media-stream','--disable-background-networking'],timeout:60000})
async function verify(app){
  const identity=await app.evaluate(({app})=>[app.isPackaged,process.execPath,app.getPath('userData'),app.commandLine.hasSwitch('mute-audio'),process.env.DISCO_ISOLATED])
  assert.deepEqual(identity,[true,executablePath,profile,true,'1'])
  console.log('Verified',identity)
  const page=await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.getByRole('button',{name:'Set Up Console',exact:true}).waitFor()
  return page
}
const app=await launch()
try{
 const page=await verify(app)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const button=name=>page.getByRole('button',{name,exact:true})
 const click=name=>button(name).click()
 const key=k=>page.keyboard.press(k)
 const session={name:'House tour with extended setup name at minimum width',fixtureGroups:[{id:'one',maGroupName:'West balcony wash long group 00000000001',fixtureType:'Moving Head (Wash)',attributes:{dimmer:true,rgb:true,pt:true,zoom:true}}],show:{positionPreset:'2.1',library:'compact'},tonightContexts:['edm','rock']}
 await page.evaluate(session=>localStorage.setItem('disco-pilot',JSON.stringify({state:{session},version:3})),session)
 await page.reload()
 await click('Rehearse '+session.name)
 await click('Stop Listening')
 const size=async(w,h)=>{
   await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h])
   await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[w,h])
 }
 await size(1024,700)
 for(const [name,exit] of [['Console','Done'],['Console'],['Configure Dante input'],['Tools']]){
   await click(name)
   await page.getByRole('dialog').waitFor()
   if(exit)await click(exit)
   else await key('Escape')
   await page.waitForTimeout(140)
   const got=await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,150))
   assert.ok(await button(name).evaluate(el=>el===document.activeElement),name+' focus '+got)
   console.log('Restored',name,exit||'Escape')
 }
 await click('Tools')
 await key('b')
 await page.getByRole('dialog').getByText('Blackout active').waitFor()
 await click('Close')
 await click('End Blackout')
 const settings=async()=>{
   await click('Tools')
   await click('System')
   await page.getByText(/one-second release of all Disco Pilot playback/).waitFor()
   await page.locator('summary').filter({hasText:'Performance shortcuts'}).click()
   return page.getByRole('checkbox',{name:'Enable performance shortcuts'})
 }
 await (await settings()).uncheck()
 await click('Close')
 await key('b')
 assert.equal(await button('Blackout').getAttribute('aria-keyshortcuts'),null)
 assert.equal(await page.locator('kbd:visible').count(),0)
 await (await settings()).check()
 await page.getByRole('combobox',{name:'Blackout',exact:true}).selectOption('x')
 await click('Close')
 await key('b')
 assert.equal(await button('Blackout').getAttribute('aria-keyshortcuts'),'X')
 await key('x')
 await click('End Blackout')
 console.log('Modal blackout, disabled and remapped hints passed')
 await page.getByRole('combobox',{name:'Night phase'}).selectOption('3')
 await click('Director cues')
 const signature=page.getByLabel('Signature',{exact:true})
 const name='W'.repeat(36)
 await signature.fill('Edit')
 await signature.press('x')
 assert.equal(await button('Blackout').getAttribute('aria-pressed'),'false')
 await signature.pressSequentially('x')
 assert.ok((await signature.inputValue()).includes('x'))
 await signature.fill(name)
 await click('Run selected cue at Peak')
 await key('Escape')
 await click('Band')
 const start=Date.now()
 const {assertPlaybackFits}=await import('./playbackFit.mjs')
 for(const sizeArgs of [[1024,700],[1280,720],[1280,800],[1170,801],[1400,900]]){
   await size(...sizeArgs)
   await assertPlaybackFits(page)
   const timer=page.locator('button').filter({has:page.locator('span[title="'+name+'"]')}).locator('b')
   assert.ok(await timer.evaluate(el=>{
     const r=el.getBoundingClientRect(),p=el.parentElement.getBoundingClientRect()
     return /[0-9]+s/.test(el.textContent)&&r.left>=p.left&&r.right<=p.right&&el.scrollWidth<=el.clientWidth+1&&el.contains(document.elementFromPoint(r.x+1,r.y+2))
   }))
   if(process.env.E2E_SHOTS)await page.screenshot({path:process.env.E2E_SHOTS+'/timer-'+sizeArgs.join('-')+'.png',scale:'css'})
 }
 await button('Director cues').waitFor({timeout:19000})
 assert.equal(await button('Band').getAttribute('aria-pressed'),'true')
 console.log('Long signature fit and Band survived 16 s expiry',Date.now()-start)
 await size(1024,700)
 await click('Director cues')
 await page.getByRole('region',{name:'Director cues'}).getByRole('button',{name:'Done'}).focus()
 await key('Shift+Tab')
 await key('Shift+Tab')
 assert.ok(await page.evaluate(()=>{
   const el=document.activeElement,r=el.getBoundingClientRect()
   return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
 }))
 await key('Enter')
 await key('Escape')
 assert.deepEqual(errors,[])
 console.log('Reverse focus visible, Enter, no page errors')
}finally{
 await app.close()
 fs.rmSync(profile,{recursive:true,force:true})
}
