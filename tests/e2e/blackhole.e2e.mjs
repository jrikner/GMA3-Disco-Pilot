// Explicit, input-only hardware journey. No recording, default mic or speaker fallback.
import {_electron} from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {checkPackagedGenre} from './packagedGenre.mjs'
import {assertPlaybackFits} from './playbackFit.mjs'
if(process.argv[3]!=='--blackhole'){console.log('Select --blackhole to run the local hardware journey');process.exit(0)}
const executablePath=fs.realpathSync(process.argv[2])
assert.ok(executablePath.includes('/release/pilot-1218/stage-'))
const profile=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pilot-audio-')))
const app=await _electron.launch({executablePath,env:{...process.env,NODE_ENV:'production',DISCO_ISOLATED:'1'},args:['--user-data-dir='+profile,'--mute-audio','--disable-background-networking','--disable-renderer-backgrounding'],timeout:50000})
const seconds=Number(process.argv[4]||180)
try{
  const verified=await app.evaluate(({app,systemPreferences})=>[app.isPackaged,process.execPath,app.getPath('userData'),app.commandLine.hasSwitch('mute-audio'),process.env.DISCO_ISOLATED,systemPreferences.getMediaAccessStatus('microphone')])
  console.log(verified)
  assert.deepEqual(verified,[true,executablePath,profile,true,'1','granted'])
  const page=await app.firstWindow()
  const errors=[]
  page.setDefaultTimeout(11000)
  page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)})
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  await button('Set Up Console').waitFor()
  const device=await page.evaluate(async()=>{
    if(!await window.electronAPI.requestMicrophone())return
    const list=await navigator.mediaDevices.enumerateDevices()
    const matches=list.filter(d=>d.kind==='audioinput' && ['BlackHole 2ch','BlackHole 2ch (Virtual)'].includes(d.label) && !['default','communications',''].includes(d.deviceId))
    return {found:list.filter(d=>d.kind==='audioinput'&&/blackhole/i.test(d.label)).map(d=>d.label),available:matches.length,labels:list.filter(d=>d.kind==='audioinput'&&d.label).length,device:matches.length===1 && matches[0].deviceId}
  })
  console.log('BlackHole exact matches',device.available,'labelled inputs',device.labels,device.found)
  if(seconds>0)assert.ok(device.device,'BlackHole 2ch unavailable, refusing other inputs')
  if(seconds===0) {await checkPackagedGenre(page)}
  else {
    await page.evaluate(id=>localStorage.setItem('disco-pilot',JSON.stringify({version:3,state:{session:{name:'Qualification',tonightContexts:['edm'],fixtureGroups:[{id:'heads',maGroupName:'Heads',fixtureType:'Moving Head (Wash)',attributes:{dimmer:true,rgb:true,pt:true,zoom:true}}],show:{positionPreset:'2.1',buildPhasers:true}},audioDeviceId:id}})),device.device)
    await page.reload()
    await page.evaluate(id=>{
      const md=navigator.mediaDevices, get=md.getUserMedia.bind(md)
      window.starts=[]
      md.getUserMedia=async c=>{
        if(c.audio?.deviceId?.exact!==id||c.video)throw Error('Blocked unnamed or wrong source')
        const stream=await get(c)
        const track=stream.getAudioTracks()[0]
        if(!['BlackHole 2ch','BlackHole 2ch (Virtual)'].includes(track.label)){track.stop();throw Error('Unexpected input')}
        window.sourceTrack=track
        const {sampleRate,channelCount}=track.getSettings()
        window.starts.push({at:Date.now(),label:track.label,sampleRate,channelCount})
        return stream
      }
    },device.device)
    await click('Rehearse Qualification')
    await button('Stop Listening').waitFor().catch(async e=>{console.log((await page.locator('body').innerText()).slice(0,800));throw e})
    const start=Date.now()
    const seen=new Set()
    let lastId=0
    const sample=async()=>{
      const q=await page.evaluate(()=>window.qualification())
      assert.ok(q.mode!=='armed' && !q.pending.length)
      assert.match(await page.locator('body').innerText(),/Monitor mix\s*Off/i)
      q.events=q.events.filter(e=>e.id>lastId)
      lastId=q.events.at(-1)?.id??lastId
      q.rssMB=await app.evaluate(({app})=>Math.round(app.getAppMetrics().reduce((s,p)=>s+p.memory.workingSetSize,0)/1024))
      console.log(JSON.stringify(q))
      if(q.isCapturing && q.rms>0.004) seen.add(q.at)
    }
    const sizes=[[1024,700],[1280,720],[1280,800],[1170,801],[1400,900]]
    let loss=false,handed=false
    while(Date.now()-start<seconds*1000){
      const t=(Date.now()-start)/1000
      if(sizes.length){
        const size=sizes.shift()
        await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),size)
        await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,size)
        await assertPlaybackFits(page)
        console.log('Listening viewport',size)
      }
      if(!loss && t>seconds*.37){
        loss=true
        await page.evaluate(()=>{window.sourceTrack.stop();window.sourceTrack.dispatchEvent(new Event('ended'))})
        await page.getByText(/Audio input disconnected/).first().waitFor()
        await sample()
        await button('Stop Listening').waitFor()
        assert.equal(await page.evaluate(()=>window.starts.length),2)
      }
      if(!handed && t>seconds*.74){
        handed=true
        await click('Take Over')
        await page.keyboard.press('Space')
        await page.waitForTimeout(1000)
        assert.ok(await button('Resume Preview').isVisible())
        await sample()
        await click('Resume Preview')
      }
      await sample()
      await page.waitForTimeout(1800)
    }
    await click('Stop Listening')
    await button('Start Listening').waitFor()
    await sample()
    console.log('completed',Date.now()-start,'ms, signal samples',seen.size,'input',await page.evaluate(()=>window.starts))
    assert.ok(loss&&handed&&seen.size>2)
    assert.deepEqual(errors,[])
  }
} finally {
  await app.close()
  fs.rmSync(profile,{recursive:true,force:true})
  console.log('Muted isolated candidate closed')
}
