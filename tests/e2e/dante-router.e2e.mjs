import {assertPlaybackFits} from './playbackFit.mjs'
// Packaged Electron, temporary settings. Replace the network and Bonjour at
// the system boundary. The receiver, IPC, worklet and analysis run unmodified.
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'

assert.equal(process.env.DISCO_ISOLATED,'1')
assert.ok(!process.env.MONITOR_OUTPUT, 'This simulation never opens a monitor.')
const stage=path.resolve(fs.realpathSync(process.argv[2]),'../../../../..')
assert.equal(path.dirname(stage),fs.realpathSync('release/pilot-1218'))
assert.match(path.basename(stage),/^stage-[a-zA-Z0-9]+$/)
const proof=JSON.parse(fs.readFileSync(path.join(stage,'evidence/candidate-proof.json'),'utf8'))
const archive=path.join(stage,'mac-arm64/Disco Pilot Layout Sync.app/Contents/Resources/app.asar')
assert.equal(createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),proof.archive)
const executablePath=path.join(stage,'mac-arm64/Disco Pilot Layout Sync.app/Contents/MacOS/Disco Pilot Layout Sync')
assert.equal(fs.realpathSync(process.argv[2]),executablePath)
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'disco-dante-'))
const app = await _electron.launch({
  executablePath,
  args:['--user-data-dir='+dir,'--mute-audio','--use-fake-device-for-media-stream',
    '--disable-webgl','--disable-background-networking'],
  env:{...process.env,NODE_ENV:'production'},timeout:90000,
})
const page = await app.firstWindow()
const errors = []
page.on('pageerror',e=>errors.push(e.message))
page.on('console',msg=>{ if(msg.type()==='error') console.log('renderer',msg.text().slice(0,200)) })
page.setDefaultTimeout(13000)
const shot = async name => {
  if(process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png',scale:'css'})
}
const button = name=>page.getByRole('button',{name,exact:true})
const click = name=>button(name).click()
const label = name=>name === 'Multicast address' ? page.getByLabel(name) : page.getByRole('combobox',{name,exact:true})
try {
  assert.equal(fs.realpathSync(await app.evaluate(({app})=>app.getPath('userData'))),fs.realpathSync(dir))
  const identity=await app.evaluate(({app})=>({exe:process.execPath,packaged:app.isPackaged,isolated:process.env.DISCO_ISOLATED,muted:app.commandLine.hasSwitch('mute-audio'),fake:app.commandLine.hasSwitch('use-fake-device-for-media-stream')}))
  assert.deepEqual(identity,{exe:executablePath,packaged:true,isolated:'1',muted:true,fake:true})
  console.log(identity,dir)
  assert.equal(await page.evaluate(()=>window.electronAPI.isolated),true)
  await button('Set Up Console').waitFor()
  await page.evaluate(()=>{
    const session={name:'Offline',fixtureGroups:[{maGroupName:'Truss',attributes:{rgb:true,pt:true,dimmer:true}}]}
    localStorage.setItem('disco-pilot',JSON.stringify({version:3,state:{session}}))
  })
  await page.reload()
  await app.evaluate(({BrowserWindow,ipcMain,app})=>{
    const os = process.getBuiltinModule('os')
    const cp = process.getBuiltinModule('child_process')
    const udp = process.getBuiltinModule('dgram')
    const {EventEmitter} = process.getBuiltinModule('events')
    const {PassThrough} = process.getBuiltinModule('stream')
    BrowserWindow.getAllWindows()[0].setContentSize(1440,900)
    os.networkInterfaces = ()=>({en9:[{family:'IPv4',address:'10.3.2.1',internal:false}]})
    const state=globalThis.router={requests:0,releases:0}
    cp.execFile=()=>{throw Error('No external processes permitted')}
    cp.spawn=(cmd,args)=>{
      if(cmd!=='/usr/bin/dns-sd'||args[1]!=='en9') throw Error('Unexpected discovery')
      const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.emit('close')}})
      setTimeout(()=>{
        if(args.includes('-G')) child.stdout.write('10:24:25.010 Add 40000002 13 test.local. 10.3.2.6 120\n')
        if(!args.includes('_netaudio-chan._udp')) return
        for(const [id,label] of ['Left','Right'].entries()){
          const name=label+'@Mix'
          const fqdn=name+'._netaudio-chan._udp'
          if(args.includes('-B')) child.stdout.write('09:13:52.106 Add 3 14 local. _netaudio-chan._udp. '+name+'\n')
          if(args.includes('-Z')) child.stdout.write(fqdn+' SRV 0 0 4455 test.local.\n'+fqdn+' TXT "dbcp1=0x1200" "id='+(id+1)+'" "dbcp=0x1004" "rate=48000" "enc=24" "fpp=8,2" "nchan=64"\n')
        }
      },30)
      return child
    }
    const sockets=[]
    udp.createSocket=()=>{
      const s=new EventEmitter()
      const port=51000+sockets.length
      sockets.push(s)
      s.address=()=>({port})
      s.bind=(n,addr,cb)=>{if(n||addr!=='10.3.2.1') throw Error('Wrong interface');setImmediate(cb)}
      s.send=(b,n,addr,cb)=>{
        if(n===4321) return cb()
        if(n!==4455||addr!=='10.3.2.6') throw Error('Unexpected receiver destination')
        if(b.readUInt16BE(6)===257){
          if(!b.subarray(10).equals(Buffer.alloc(6,state.requests))) throw Error('Wrong flow released')
          state.releases++
          const reply=Buffer.from(b)
          reply.writeUInt16BE(1,8)
          setImmediate(()=>s.emit('message',reply,{address:addr,port:n}))
          return cb()
        }
        if(b.readUInt16BE(22)!==2||b.readUInt16BE(26)!==1||b.readUInt16BE(28)!==2)throw Error('Incorrect TX pair')
        state.requests++
        const media=sockets[b.readUInt16BE(b.readUInt16BE(24)+2)-51000]
        const ack=Buffer.alloc(16,state.requests)
        b.copy(ack,0,0,8)
        ack.writeUInt16BE(16,2)
        ack.writeUInt16BE(1,8)
        setImmediate(()=>s.emit('message',ack,{address:addr,port:n}))
        let sample=0
        media.interval=setInterval(()=>{
          for(let j=0;j<30;j++){
            const pcm=Buffer.alloc(57)
            pcm.writeUInt32BE(Math.floor(sample/48000),1)
            pcm.writeUInt32BE(sample%48000,5)
            for(let i=0;i<8;i++,sample++)pcm.writeIntBE(Math.round(6000000*Math.sin(sample*.055)),9+i*6,3)
            media.emit('message',pcm,{address:addr,port:4321})
          }
        },5)
        cb()
      }
      s.close=()=>{clearInterval(s.interval);s.emit('close')}
      return s
    }
    const requireModule=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/electron/main.cjs')
    const {registerDante}=requireModule('./danteIpc.cjs')
    const renderer=BrowserWindow.getAllWindows()[0].webContents
    const adapter={
      handle(channel,fn){
        if(!channel.startsWith('dante:'))throw Error('Wrong channel')
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel,channel==='dante:output'?()=>'' : fn)
      },
      on(channel,fn){
        if(!channel.startsWith('dante:'))throw Error('Wrong channel')
        ipcMain.removeAllListeners(channel)
        ipcMain.on(channel,fn)
      }
    }
    globalThis.stopMockDante=registerDante(adapter,event=>event.sender===renderer && event.senderFrame===renderer.mainFrame)
  })
  const stats=()=>app.evaluate(()=>globalThis.router)
  await page.getByRole('button',{name:/Dante input/}).click()
  await click('Input A · Mix TX 1 Left')
  await click('Mix B · Mix TX 2 Right')
  assert.deepEqual(await stats(),{requests:0,releases:0})
  await click('Check level')
  await page.waitForFunction(()=>document.querySelector('meter')?.value>0)
  await shot('preview')
  await button('Check level').waitFor()
  await click('Use Dante')
  await click('Rehearse Offline')
  await button('Start Listening').waitFor()
  assert.deepEqual(await stats(),{requests:1,releases:1})
  await click('Start Listening')
  await page.getByTitle('Receiving Dante from 10.3.2.6 · Before input gain').waitFor()
  await page.waitForFunction(()=>Number(document.querySelector('[aria-label="Input level"]').getAttribute('aria-valuenow'))>10)
  const auto=page.getByRole('checkbox',{name:'Auto',exact:true})
  const gain=page.getByLabel('Input gain',{exact:true})
  await auto.uncheck()
  await gain.press('End')
  assert.equal(await gain.inputValue(),'64')
  await auto.check()
  assert.equal(await gain.inputValue(),'32')
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('disco-pilot')).state.manualInputGain),64)
  await auto.uncheck()
  assert.equal(await gain.inputValue(),'64')
  console.log('64 manual, 32 Auto, 64 restored',await stats())
  // Opt in with an explicit device name. Electron stays muted throughout.
  if(process.env.MONITOR_OUTPUT){
    const mix=page.getByRole('button',{name:/^Monitor mix/})
    await mix.click()
    const monitor=page.getByLabel('Monitor output')
    await page.waitForFunction(()=>document.querySelectorAll('[aria-label="Monitor output"] option').length>1)
    const rows=await monitor.locator('option').allTextContents()
    assert(rows.length>1)
    const index=rows.findIndex(s=>s.includes(process.env.MONITOR_OUTPUT))
    assert(index>0)
    await monitor.selectOption({index})
    await click('Monitor on')
    await button('Mute monitor').waitFor()
    const meter=page.getByRole('meter',{name:'Monitor level'})
    await page.waitForFunction(()=>Number(document.querySelector('[aria-label="Monitor level"]')?.getAttribute('aria-valuenow'))>65)
    const read=async()=>Number(await meter.getAttribute('aria-valuenow'))
    const a=await read()
    await page.getByLabel('Monitor gain').press('End')
    await page.waitForTimeout(500)
    const b=await read()
    console.log('Meter before/after',a,b)
    assert(b>a && b<=98)
    assert.equal((await stats()).requests,2)
    await click('Done')
    await page.getByLabel('Input gain',{exact:true}).press('End')
    assert.equal(await page.getByLabel('Input gain',{exact:true}).inputValue(),'64')
    await assertPlaybackFits(page)
    await shot('monitor')
    await click('Mute monitor')
    await mix.click()
    await button('Monitor on').waitFor()
    assert.equal(await meter.count(),0)
    assert.deepEqual(await stats(),{requests:2,releases:1})
    await page.getByLabel('Monitor gain').press('Home')
    await click('Monitor on')
    await button('Mute monitor').waitFor()
  }
  await assertPlaybackFits(page)
  await click('Stop Listening')
  if(process.env.MONITOR_OUTPUT){
    assert.equal(await button('Mute monitor').count(),0)
    assert.equal(await page.getByRole('meter',{name:'Monitor level'}).count(),0)
  }
  await button('Start Listening').waitFor()
  assert.deepEqual(await stats(),{requests:2,releases:2})
  assert.deepEqual(errors,[])
  console.log('Isolated packaged unicast passed. Named TX A+B, no automatic request, muted check, analyser, both releases.')
} catch(error){console.log((await page.locator('body').innerText()).slice(-800));await shot('router-error');throw error}
finally{await app.close();fs.rmSync(dir,{recursive:true,force:true})}
