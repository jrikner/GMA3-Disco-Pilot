// These transports use host networking. Never run as a default smoke test.
if(process.env.DISCO_HARDWARE_TEST!== 'track-native'){
  console.log('Skipped host transport. Select an isolated target before opting in.')
  process.exit(0)
}
// Isolated Electron. Only the JAR's offline mode is run. Replay its output
// through the main-process reader while an actual loopback beat socket runs.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { once } from 'node:events'
import dgram from 'node:dgram'
import { buildBeat, buildKeepAlive } from '../../electron/djLinkPackets.cjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'disco-track-test-'))
const host = '127.0.0.1'
const socket = dgram.createSocket('udp4')
socket.bind(0,host)
await once(socket,'listening')
const app = await electron.launch({
  executablePath:path.resolve(process.argv[2]),
  args:['--user-data-dir='+dir,'--mute-audio','--use-fake-device-for-media-stream',
    '--disable-webgl','--disable-background-networking'],
  env:{...process.env,NODE_ENV:'production'},timeout:90000,
})
let timer
try {
  const page = await app.firstWindow()
  const profile = await app.evaluate(({app}) => app.getPath('userData'))
  assert.equal(fs.realpathSync(dir),fs.realpathSync(profile))
  const errors = []
  page.on('pageerror', e=>errors.push(e.message))
  page.setDefaultTimeout(15000)
  const button = name=>page.getByRole('button',{name,exact:true})
  const click = name=>button(name).click()
  await button('Set Up Console').waitFor()
  await page.evaluate(() => {
    const session={name:'Offline',fixtureGroups:[{maGroupName:'Wash',attributes:{rgb:true}}]}
    localStorage.setItem('disco-pilot', JSON.stringify({version:3,state:{session}}))
  })
  await page.reload()
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const osc = ctx.createOscillator()
      const dest = ctx.createMediaStreamDestination()
      osc.connect(dest)
      osc.start()
      window.virtualMic = {ctx,osc,dest}
      return dest.stream
    }
  })
  await click('Rehearse Offline')
  await button('Stop Listening').waitFor()
  await click('DJ')
  await click('Open Pro DJ Link')
  await page.getByLabel('DJ interface').selectOption(host)
  await page.getByText('Listening for players and mixers…').waitFor()
  assert(await button('Start Track Data').isDisabled())
  const sample = process.argv[3] && path.resolve(process.argv[3])
  // Replace spawn before enabling loopback. An invocation may only run the
  // offline self-test, regardless of any arguments received from the app.
  await app.evaluate((_, sample) => {
    const cp = process.getBuiltinModule('child_process')
    const os = process.getBuiltinModule('os')
    const { PassThrough } = process.getBuiltinModule('stream')
    const { EventEmitter } = process.getBuiltinModule('events')
    const originalSpawn = cp.spawn
    cp.spawn = (java, args) => {
      if (!java.endsWith('/java') || args.at(-1) !== '127.0.0.1' || !args[2].endsWith('/beat-link/bridge.jar')) {
        throw Error('Unexpected packaged reader invocation')
      }
      const result = cp.execFileSync(java,['-jar',args[2],'--self-test',...(sample ? [sample] : [])],{encoding:'utf8'})
      const record = JSON.parse(result.split('\n')[0])
      record.address = '127.0.0.1'
      record.beat = sample ? 223 : 3
      const child = new EventEmitter()
      child.stdout = new PassThrough()
      child.stdin = new PassThrough()
      const send = obj => child.stdout.write(JSON.stringify(obj)+'\n')
      const heartbeat = setInterval(() => {
        if (sample) record.beat = record.beat >= 225 ? 207 : record.beat + 1
        send(record)
      }, 500)
      child.stdin.once('finish', () => {
        cp.spawn = originalSpawn
        clearInterval(heartbeat)
        child.stdout.end()
        child.emit('close',0)
      })
      setImmediate(() => {
        send({type:'ready',number:4,address:'127.0.0.1'})
        send({type:'device',number:2,address:'127.0.0.1',name:'Offline player',mac:'00:11:22:33:44:55'})
        send(record)
      })
      return child
    }
    os.networkInterfaces = () => ({test:[{family:'IPv4',address:'127.0.0.1',netmask:'255.0.0.0',internal:false}]})
  },sample)
  await click('Close')
  await click('Open Pro DJ Link')
  let beat = 0
  timer = setInterval(() => socket.send(buildBeat({name:'Test',number:2,bpm:120,beatInBar:beat++%4+1}),50001,host),450)
  await page.waitForFunction(() => document.querySelector('[data-testid=bpm]')?.textContent === '120')
  await click('Start Track Data')
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/Offline "track"/).waitFor()
  await dialog.getByText(/of 1024/).waitFor()
  console.log(await dialog.innerText())
  if (sample) await dialog.getByText(/Possible drop in .* beats/).waitFor()
  if (sample) {
    const bars = await dialog.locator('[aria-label="Track structure"] span').evaluateAll(nodes =>
      nodes.map(n => ({height:n.offsetHeight,width:n.offsetWidth})))
    assert(bars.length > 3 && bars.every(b=>b.height >= 20 && b.width > 0))
  }
  if (sample) {
    await click('Remember Look')
    await dialog.getByText('Saved look active').waitFor()
  }
  if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/track-native.png',scale:'css'})
  if (sample) {
    await click('Close')
    await page.getByText(/Saved look/).first().waitFor()
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/phrase-live.png',scale:'css'})
    await click('Open Pro DJ Link')
    await click('Forget Look')
  }
  await click('Stop Track Data')
  await button('Start Track Data').waitFor()
  await dialog.getByText(/Offline "track"/).waitFor({state:'hidden'})
  socket.send(buildKeepAlive({name:'After stop',number:3}),50000,host)
  await dialog.getByText(/Player 3 · After stop/).waitFor()
  await page.getByLabel('DJ interface').selectOption('')
  await click('Close')
  assert(await button('ARM').isDisabled())
  const saved = await page.evaluate(()=>localStorage.getItem('disco-pilot'))
  assert(!saved.includes('trackId') && !saved.includes('Offline "track"'))
  assert.deepEqual(errors,[])
  console.log('Packaged Java self-test replay, loopback beat continuity, Stop, discovery restoration and storage passed')
} catch (error) {
  console.error(error)
  const page = await app.firstWindow()
  console.error((await page.locator('body').innerText()).slice(-1800))
  throw error
} finally {
  clearInterval(timer)
  socket.close()
  const timeout = setTimeout(()=>app.process().kill('SIGKILL'),15000)
  try { await app.close() } finally { clearTimeout(timeout) }
  fs.rmSync(dir,{recursive:true,force:true})
}
