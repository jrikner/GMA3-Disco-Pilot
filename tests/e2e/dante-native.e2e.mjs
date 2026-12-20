// These transports use host networking. Never run as a default smoke test.
if(process.env.DISCO_HARDWARE_TEST!== 'dante-native'){
  console.log('Skipped host transport. Select an isolated target before opting in.')
  process.exit(0)
}
import {assertPlaybackFits} from './playbackFit.mjs'
// Packaged Electron, temporary settings. Replace the network and Bonjour at
// the system boundary. The receiver, IPC, worklet and analysis run unmodified.
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'disco-dante-'))
const app = await _electron.launch({
  executablePath:path.resolve(process.argv[2]),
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
  await button('Set Up Console').waitFor()
  await page.evaluate(()=>{
    const session={name:'Offline',fixtureGroups:[{maGroupName:'Truss',attributes:{rgb:true,pt:true,dimmer:true}}]}
    localStorage.setItem('disco-pilot',JSON.stringify({version:3,state:{session}}))
  })
  await page.reload()
  await app.evaluate(({BrowserWindow})=>{
    const os = process.getBuiltinModule('os')
    const cp = process.getBuiltinModule('child_process')
    const udp = process.getBuiltinModule('dgram')
    const {EventEmitter} = process.getBuiltinModule('events')
    const {PassThrough} = process.getBuiltinModule('stream')
    BrowserWindow.getAllWindows()[0].setContentSize(1024,700)
    os.networkInterfaces = ()=>({en9:[{family:'IPv4',address:'10.3.2.1',internal:false}]})
    const state = globalThis.danteFixture = {paused:false,joins:0,closes:0,scans:0}
    cp.spawn = (cmd,args)=>{
      if(cmd!=='/usr/bin/dns-sd'||args[0]!=='-i'||args[1]!=='en9') throw Error('Unexpected discovery')
      if (args.includes('-L')) state.scans++
      const child = Object.assign(new EventEmitter(),{
        stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.emit('close')},
      })
      setTimeout(()=>child.stdout.write(args.includes('-B')
        ? '12:00:00.000 Add 2 9 local. _netaudio-bund._udp. House Mix\n'
        : 'a.0=239.255.0.22 p.0=4321 rate=48000 enc=24 nchan=4 fpp=48\n'),50)
      return child
    }
    udp.createSocket = () => {
      const sock = new EventEmitter()
      sock.bind = (port,ip,done)=>{
        if(port!==4321||ip!=='239.255.0.22')throw Error('Unexpected bind')
        setImmediate(done)
      }
      let timer
      sock.addMembership = (group,address)=>{
        if(address!=='10.3.2.1'||group!=='239.255.0.22')throw Error('Wrong network')
        state.joins++
        let sample = 0
        const t0 = performance.now()
        timer = setInterval(()=>{
          const until = Math.floor(performance.now()-t0)*48
          if(state.paused){sample=until;return}
          sample = Math.max(sample,until-1920)
          while(sample<until){
            const data = Buffer.alloc(9+48*4*3)
            data[0]=2
            data.writeUInt32BE(Math.floor(sample/48000),1)
            data.writeUInt32BE(sample%48000,5)
            for(let i=0;i<48;i++,sample++){
              // Only ch 3 contains audio. An incorrect mapping yields silence.
              const t = sample/48000
              const phase = t % (60/128)
              const kick = .8*Math.exp(-phase*18)*Math.sin(2*Math.PI*(50+80*Math.exp(-phase*30))*phase)
              const bass = .20*Math.sin(2*Math.PI*55*t)*(1-Math.exp(-phase*20))
              data.writeIntBE(Math.round(7400000*(kick+bass)),9+12*i+6,3)
            }
            sock.emit('message',data,{address:'10.3.2.6'})
          }
        },5)
      }
      sock.close = ()=>{state.closes++;clearInterval(timer);sock.emit('close')}
      return sock
    }
  })
  await page.getByRole('button',{name:/Dante input/}).click()
  await click('Enter manually')
  await label('Multicast address').fill('10.0.0.1')
  assert(await button('Use Dante').isDisabled())
  await label('Multicast address').fill('239.255.0.22')
  assert(await button('Use Dante').isEnabled())
  await shot('manual')
  await click('Find flows')
  // Choosing discovery starts the scoped scan.
  await page.getByRole('button',{name:/House Mix/}).click()
  await label('Input channel').selectOption('3')
  await label('Mix with').selectOption('4')
  await shot('flows')
  await click('Use Dante')
  await page.reload()
  await page.getByRole('button',{name:/Dante input.*House Mix/}).waitFor()
  await page.evaluate(()=>{
    window.openedMic=0
    const media = navigator.mediaDevices
    const get = media.getUserMedia.bind(media)
    media.getUserMedia = (...args)=>{window.openedMic++;return get(...args)}
  })
  await click('Rehearse Offline')
  await button('Stop Listening').waitFor()
  await page.getByTitle('Receiving Dante from 10.3.2.6 · Before input gain').waitFor()
  const level = up=>page.waitForFunction(up=>{
    const value=Number(document.querySelector('[aria-label="Input level"]').getAttribute('aria-valuenow'))
    return up?value>10:value===0
  },up)
  await level(true)
  assert.equal(await page.evaluate(()=>window.openedMic),0)
  assert(await button('ARM').isDisabled())
  await page.waitForFunction(()=>Math.abs(Number(document.querySelector('[data-testid=bpm]')?.textContent)-128)<2, null, {timeout:25000})
  console.log('Tempo from 128 BPM Dante fixture:',await page.getByTestId('bpm').textContent())
  await shot('audio')
  await app.evaluate(()=>{globalThis.danteFixture.paused=true})
  await page.getByRole('status').filter({hasText:/Waiting for Dante audio/}).waitFor()
  await assertPlaybackFits(page)
  await level(false)
  await app.evaluate(()=>{globalThis.danteFixture.paused=false})
  await level(true)
  await click('Stop Listening')
  await button('Start Listening').waitFor()
  await click('Start Listening')
  await button('Stop Listening').waitFor()
  await level(true)
  await click('Configure Dante input')
  await click('Enter manually')
  await label('Input channel').selectOption('1')
  await label('Mix with').selectOption('')
  await click('Listen to Dante')
  await button('Stop Listening').waitFor()
  await page.getByTitle('Receiving Dante from 10.3.2.6 · Before input gain').waitFor()
  await level(false)
  assert.equal(await page.evaluate(()=>window.openedMic),0)
  await label('Audio input').selectOption('')
  await button('Stop Listening').waitFor()
  await page.waitForFunction(()=>window.openedMic===1)
  await click('Stop Listening')
  const result = await app.evaluate(()=>globalThis.danteFixture)
  assert(result.scans >= 1)
  assert.deepEqual({...result,scans:0},{joins:3,closes:3,scans:0,paused:false})
  assert.deepEqual(errors,[])
  console.log('Packaged Dante passed',result,'discovery, persistence, channel mix, level, loss, return, stop, manual change and microphone switch')
} catch(error) {
  console.error(errors,(await page.locator('body').innerText()).slice(0,1150))
  await shot('error')
  throw error
} finally {
  await app.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
