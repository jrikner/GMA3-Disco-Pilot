/** Packaged, isolated rehearsal. Pass the absolute path of a staged executable and optionally "fallback". */
import {_electron} from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const executablePath = process.argv[2]
assert.ok(path.isAbsolute(executablePath))
assert.equal(fs.realpathSync(executablePath), executablePath)
assert.ok(executablePath.startsWith(path.resolve('release/pilot-1218/stage-')))
assert.match(executablePath,/\.app\/Contents\/MacOS\/[^/]+$/)
const fallback = process.argv[3] === 'fallback'
const out = path.resolve('release/pilot-1218/fixtures')
fs.mkdirSync(out,{recursive:true})
const dir = fs.mkdtempSync(out+'/rig-')
const profile = fs.mkdtempSync(dir+'/profile-')
const asar = path.resolve(executablePath,'../../Resources/app.asar')
console.log('dir',dir,'asar',createHash('sha256').update(fs.readFileSync(asar)).digest('hex'))
const point = {size:45,rate:.75,depth:30}
const rig = {
  name:'Rig study',tonightContexts:['edm'],
  fixtureGroups:['West','East'].map(name=>({id:name.toLowerCase(),maGroupName:name,
    fixtureType:'Moving Head (Wash)',attributes:{dimmer:true,rgb:true,pt:true,zoom:true}})),
  show:{positionPreset:'2.1, 2.2, 2.3',library:'compact'},
  calibration:{version:1,rig:'old',points:[null,point,null]},
  performance:{stage:{picture:'Horizontal reveal',groups:{
    West:{roles:['left'],position:{x:50,y:50},geometryPatch:null,geometry:{group:{
      x:2,y:4,z:6,rx:0,ry:0,rz:0,minimum:10,maximum:30,zoom:50,panScale:1,tiltScale:1,
      targets:{'2.1':{pan:0,tilt:45},'2.2':{pan:90,tilt:45}}
    }}},
    East:{roles:['right'],position:{x:50,y:50}}
  }}}
}
const app = await _electron.launch({
  executablePath,env:{...process.env,NODE_ENV:'production',DISCO_ISOLATED:'1'},
  args:['--user-data-dir='+profile,'--mute-audio','--use-fake-device-for-media-stream',
    '--disable-background-networking',...(fallback?['--disable-webgl']:[])],timeout:30000
})
let shot
try {
  const identity = await app.evaluate(({app})=>[app.getPath('userData'),process.execPath,app.isPackaged,
    process.env.DISCO_ISOLATED,app.commandLine.hasSwitch('mute-audio')])
  console.log('identity',identity)
  assert.deepEqual(identity,[profile,executablePath,true,'1',true])
  const page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const button = (name,root=page)=>root.getByRole('button',{name,exact:true})
  const click = (name,root)=>button(name,root).first().click()
  const session = ()=>page.evaluate(()=>JSON.parse(localStorage.getItem('disco-pilot')).state.session)
  const seed = async (session=rig)=>{
    await page.evaluate(v=>localStorage.setItem('disco-pilot',v),JSON.stringify({state:{session},version:3}))
    await page.reload()
    await button('Review Build').waitFor()
  }
  shot = async name=>{
    await page.screenshot({path:dir+'/'+name+'.png',scale:'css'})
    fs.writeFileSync(dir+'/'+name+'.txt',await page.locator('body').innerText())
  }
  await button('Set Up Console').waitFor()
  await seed()
  await click('Review Build')
  await click('Lights')
  const west = page.locator('details[aria-label="Routes for West"]')
  await west.locator(':scope > summary').click()
  const combo = (name,root=page)=>root.getByRole('combobox',{name,exact:true})
  const aim = combo('Base aim and cycle',west)
  const role = name=>west.locator('summary').filter({hasText:new RegExp('^'+name+' · Sequence')})
  await role('position').waitFor()
  await aim.selectOption('explicit')
  await west.getByLabel('Aim presets for West').fill('2.13')
  await click('Cancel',west)
  assert.equal(await aim.inputValue(),'inherit')
  await aim.selectOption('none')
  await west.getByLabel('Dimmer',{exact:true}).uncheck()
  for (const key of ['position','movement','dimmer','hit','strobe']) assert.equal(await role(key).count(),0)
  await west.locator('summary').filter({hasText:'Review changes to sources'}).click()
  await shot('routes')
  await click('Apply routes',west)
  assert.equal((await session()).show.groupPositions.West,'')
  assert.equal((await session()).fixtureGroups[0].permissions.dimmer,false)
  await click('Undo to preview',west)
  assert.equal(await aim.inputValue(),'inherit')
  assert.equal((await session()).show.groupPositions.West,'')
  await click('Apply routes',west)
  assert.equal(Object.hasOwn((await session()).show.groupPositions,'West'),false)
  await role('position').waitFor()
  const classification = combo('Classification',west)
  await classification.selectOption('fx')
  assert.equal(await west.getByLabel('Dimmer',{exact:true}).isDisabled(),true)
  await classification.selectOption('light')
  assert.equal(await west.getByLabel('Dimmer',{exact:true}).isChecked(),false)
  await click('Cancel',west)
  console.log('Routes, classification and undo passed')

  // Hold relative movement and zoom on the fixture being measured. East
  // retains its effects so that calibration can still teach movement.
  const reference = structuredClone(rig)
  reference.fixtureGroups[0].permissions={motion:false,zoom:false}
  await seed(reference)
  await click('Rehearse '+rig.name)
  await button('Tools').waitFor()
  const stop = page.getByRole('button',{name:/^(Cancel start|Stop Listening)$/}).first()
  if (await stop.isVisible()) await stop.click()
  await click('Tools')
  await click('Calibrate')
  await page.locator('summary').filter({hasText:'Review suspended calibration'}).click()
  await click('Preview on this rig')
  assert.equal((await session()).calibration.rig,'old')
  await shot('rebind')
  await click('Save calibration')
  const saved = (await session()).calibration
  assert.notEqual(saved.rig,'old')
  assert.deepEqual(saved.points,[null,point,null])
  await click('Reset calibration')
  await click('Undo',page.locator('section[aria-label="Show calibration"]'))
  assert.ok(await button('Save calibration').isDisabled())
  await click('Reset calibration')
  await click('Save calibration')
  assert.equal((await session()).calibration,null)
  console.log('Suspension, rebind, reset and undo passed')

  await click('Stage')
  if (await button('Open 3D rehearsal').isVisible()) await click('Open 3D rehearsal')
  const region = page.locator('section[aria-label="Stage rehearsal"]')
  await region.locator('select').filter({has:page.locator('option[value=measured]')}).selectOption('measured')
  await region.getByLabel('Stage proposal').check()
  const study = combo('Study aim',region)
  await study.selectOption('0')
  const renderer = async ()=>{
    // Some Electron versions ignore --disable-webgl. Exercise an actual
    // context loss on each rehearsal canvas that still has a GPU context.
    const canvases = region.locator('canvas')
    if (fallback) console.log('fallback',await canvases.evaluateAll(items=>items.map(canvas=>{
      const gl=canvas.getContext('webgl')
      if (!gl) return 'webgl unavailable'
      const ext=gl.getExtension('WEBGL_lose_context')
      if (!ext) throw Error('Cannot simulate context loss')
      ext.loseContext()
      return 'WEBGL_lose_context'
    })))
    const expected=region.getByText(fallback?/Canvas · 1 m grid/:/WebGL · 1 m grid/)
    await expected.nth(await canvases.count()-1).waitFor()
    assert.ok(await canvases.evaluateAll((items,type)=>items.length>0&&items.every(canvas=>!!canvas.getContext(type)),fallback?'2d':'webgl'))
  }
  await renderer()
  const first = /West \/ group · 2\.1 · 20\.0° · (off · )?floor 2\.00, 10\.00, 0\.00 m/
  assert.match(await region.innerText(),first)
  await click('Capture A')
  await renderer()
  await study.selectOption('1')
  assert.match(await region.innerText(),first)
  assert.match(await region.innerText(),/West \/ group · 2\.2 · 20\.0° · (off · )?floor -4\.00, 4\.00, 0\.00 m/)
  const labels = region.locator('label > span').filter({hasText:/^(Orbit|Elevation|Distance)$/})
  for (const size of [[1024,700],[1400,900]]) {
    await app.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setContentSize(w,h),size)
    await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,size)
    assert.equal(await labels.count(),6)
    assert.deepEqual(await labels.evaluateAll(nodes=>nodes.filter(n=>{
      const range=document.createRange()
      range.selectNodeContents(n)
      return range.getClientRects().length!==1 || n.scrollWidth>n.clientWidth+1
    }).map(n=>n.textContent)),[])
    await labels.first().scrollIntoViewIfNeeded()
    await shot('compare-'+size[0])
  }
  await click('Clear A')
  await study.selectOption('2')
  assert.match(await region.innerText(),/Unknown calibration .*West \/ group · 2\.3/)
  assert.doesNotMatch(await region.innerText(),/2\.3 · .*floor /)
  await combo('Stack of 2').selectOption('East')
  assert.equal(await combo('Edit group').inputValue(),'East')
  await page.getByLabel('Second half').check()
  assert.match(await region.innerText(),/proposed half B/)
  await shot('unknown')
  await click('Offline sample')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await click('Play cycle')
  await page.waitForTimeout(170)
  await page.emulateMedia({reducedMotion:'reduce'})
  await region.getByText(/Reduced motion · scrub manually/).waitFor()
  assert.ok(await button('Play cycle').isDisabled())
  await region.getByLabel(/Cycle phase/).press('Home')
  assert.equal(await region.getByLabel(/Cycle phase/).inputValue(),'0')
  await shot('reduced')
  assert.deepEqual(errors,[])
  console.log('Calibrated floor, unknown target, camera labels, stack, second half and motion passed')
} catch(error) {
  await shot?.('failure').catch(()=>{})
  throw error
} finally {
  await app.close()
}
