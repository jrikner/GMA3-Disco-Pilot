// These transports use host networking. Never run as a default smoke test.
if(process.env.DISCO_HARDWARE_TEST!== 'dj-native'){
  console.log('Skipped host transport. Select an isolated target before opting in.')
  process.exit(0)
}
// Isolated packaged Electron, loopback only. No lighting console or physical decks.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { once } from 'node:events'
import dgram from 'node:dgram'
import { buildBeat, buildKeepAlive, buildOnAir } from '../../electron/djLinkPackets.cjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'disco-dj-test-'))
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
  const [packaged, profile] = await app.evaluate(({app})=>[app.isPackaged,app.getPath('userData')])
  assert(packaged && fs.realpathSync(dir)===fs.realpathSync(profile))
  const errors = []
  page.on('pageerror', e=>errors.push(e.message))
  page.setDefaultTimeout(15000)
  const button = name=>page.getByRole('button',{name,exact:true})
  const click = name=>button(name).click()
  const shot = async name=> {
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png',scale:'css'})
  }
  await button('Set Up Console').waitFor()
  await page.evaluate(async () => {
    const name='Årets kväll'
    const session={name,fixtureGroups:[{maGroupName:'Wash',attributes:{rgb:true}}]}
    const save = n=>window.electronAPI.profileSave({name:n,data:{version:3,session},overwrite:false})
    if (!(await save(name.normalize('NFD'))).success) throw Error('Swedish setup failed')
    if ((await save(name)).success || (await save('../bad')).success) throw Error('Unsafe overwrite or path')
    if ((await window.electronAPI.profileLoad({name})).data.session.name !== name) throw Error('Name mismatch')
    localStorage.setItem('disco-pilot', JSON.stringify({version:3,state:{session}}))
  })
  await page.reload()
  await page.getByLabel('Open a saved setup').selectOption({label:'Årets kväll'})
  await click('Open in rehearsal')
  await click('Open Pro DJ Link')
  await page.getByLabel('DJ interface').selectOption(host)
  await page.getByText('Listening for players and mixers…').waitFor()
  console.log('Packaged IPC loaded Swedish setup, rejected duplicate and invalid path, opened loopback')
  let beat=0
  function pulse() {
    for (const number of [1,2,33]) {
      const name = number===33 ? 'DJM-A9' : 'CDJ-3000X'
      socket.send(buildKeepAlive({name,number,kind:number===33?3:1}),50000,host)
      if (number!==33) socket.send(buildBeat({name,number,beatInBar:beat%4+1,bpm:number===1?128:136}),50001,host)
    }
    socket.send(buildOnAir({name:'DJM-A9',channels:[false,true,false,false,false,false]}),50001,host)
    beat++
  }
  timer=setInterval(pulse,450)
  pulse()
  await click('Pair Player 2 at '+host)
  await click('Pair Mixer at '+host)
  await page.getByText(/136 BPM · Beat . of 4 · On air/).waitFor()
  await page.getByText('3 devices found').waitFor()
  await shot('dj-native')
  await click('Scan for Devices')
  await button('Unpair Player 2 at '+host).waitFor()
  await click('Close')
  await click('Open Pro DJ Link')
  await click('Unpair Player 2 at '+host)
  assert.equal(await button('Audio only').getAttribute('aria-pressed'),'true')
  await click('Unpair Mixer at '+host)
  await page.getByLabel('DJ interface').selectOption('')
  await page.getByText('Devices',{exact:true}).waitFor({state:'hidden'})
  await click('Close')
  assert.equal(await button('ARM').isDisabled(),true)
  const stored = await page.evaluate(()=>localStorage.getItem('disco-pilot'))
  assert(!stored.includes('djChoice') && !stored.includes('CDJ-3000X') && !stored.includes('djAddress'))
  assert.deepEqual(errors,[])
  console.log('Two players and mixer found. Pair, rescan, reopen, unpair, stop and profile isolation passed.')
} finally {
  clearInterval(timer)
  socket.close()
  await app.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
