// Production renderer, fake microphone, real packet reader in memory. No sockets.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { createReader } from '../../electron/djLink.cjs'
import { buildBeat, buildKeepAlive, buildOnAir } from '../../electron/djLinkPackets.cjs'

const server = await preview({build:{outDir:process.env.E2E_DIST||'dist'},preview:{port:0,host:'127.0.0.1'},logLevel:'error'})
const browser = await chromium.launch({args:['--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream','--disable-webgl','--mute-audio']})
let timer
try {
  const page = await browser.newPage({viewport:{width:1024,height:700}})
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    const session = {name:'Friday',fixtureGroups:[{maGroupName:'Heads',attributes:{pt:true,rgb:true}}]}
    localStorage.setItem('disco-pilot', JSON.stringify({version:3,state:{session}}))
    window.starts = []
    window.streams = []
    const media = navigator.mediaDevices
    const capture = media.getUserMedia.bind(media)
    media.getUserMedia = async options => {
      const stream = await capture(options)
      window.streams.push(stream)
      return stream
    }
    window.electronAPI = {
      onMicrophonePermission: () => () => {},
      profileList: async () => ({success:true,profiles:['Broken']}),
      profileLoad: async () => ({success:true,data:{session:{fixtureGroups:[null]}}}),
      onDjState: cb => { window.receive = cb; return () => {} },
      djInterfaces: async () => [{name:'Ethernet',address:'10.0.0.5'}],
      djStart: async (address,generation) => {
        window.starts.push({address,generation})
        if (window.starts.length === 1) return {error:'Port busy'}
        window.receive({generation,listening:true,devices:[]})
      },
      djStop: async () => {},
    }
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const click = name => button(name).click()
  const shot = async name => {
    const dialog = page.getByRole('dialog')
    if (await dialog.isVisible()) assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
  }
  await page.goto(server.resolvedUrls.local[0])
  await page.getByLabel('Open a saved setup').selectOption('Broken')
  const alert = page.getByRole('alert')
  await alert.waitFor()
  assert.ok((await alert.innerText()).trim())
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.ok(await button('Rehearse Friday').isEnabled())
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('disco-pilot')).state.session.name),'Friday')
  await click('Rehearse Friday')
  await button('Stop Listening').waitFor({timeout:30000})
  await click('Open Pro DJ Link')
  await shot('devices-empty')
  await click('Scan for Devices')
  await page.getByText('Port busy').waitFor()
  await click('Retry Scan')
  await page.getByText('Listening for players and mixers…').waitFor()
  const { address, generation } = await page.evaluate(() => window.starts.at(-1))
  assert.equal(address, '*')
  await page.evaluate(() => window.receive({generation:window.starts[0].generation, error:'Expired listener'}))
  assert.equal(await page.getByText('Expired listener').count(),0)
  const send = state => page.evaluate(s => window.receive(s), {...state,generation})
  let last
  const reader = createReader({address:'10.0.0.5',netmask:'255.255.255.0'},state => {last=state})
  let i=0, onAir=[true,true,false,false],busy=false
  async function pulse() {
    if (busy) return
    busy=true
    const now=Date.now()
    for (const number of [1,2,33]) {
      const name = number===33 ? 'DJM-A9' : 'CDJ-3000X'
      reader.receive(50000,buildKeepAlive({number,name,kind:number===33?3:1,mac:'00aa002233'+number.toString(16).padStart(2,'0')}),'10.0.0.'+number,now)
    }
    reader.receive(50001,buildOnAir({channels:onAir}),'10.0.0.33',now)
    for (const number of [1,2]) {
      reader.receive(50001,buildBeat({number,name:'CDJ-3000X',bpm:number===1?128:136,beatInBar:i%4+1}),'10.0.0.'+number,now)
    }
    i++
    try { await send(last) } finally {busy=false}
  }
  await pulse()
  timer=setInterval(()=>pulse().catch(e=>errors.push(e.message)),320)
  const audioSource = () => page.getByText('Audio input',{exact:true}).waitFor()
  const tempo = async bpm => {
    await page.getByText('DJ Link tempo',{exact:true}).waitFor()
    await page.waitForFunction(b => document.querySelector('[data-testid=bpm]')?.textContent === b,String(bpm))
  }
  await audioSource()
  await click('Pair Player 1 at 10.0.0.1')
  await tempo(128)
  await click('Pair Mixer at 10.0.0.33')
  await shot('devices-paired')
  await click('Pair Player 2 at 10.0.0.2')
  await tempo(136)
  onAir=[true,false,false,false]
  await audioSource()
  await shot('devices-off-air')
  onAir=[true,true,false,false]
  await tempo(136)
  await click('Unpair Player 2 at 10.0.0.2')
  await audioSource()
  await page.waitForTimeout(500)
  assert.equal(await button('Audio only').getAttribute('aria-pressed'),'true')
  await audioSource()
  await click('Unpair Mixer at 10.0.0.33')
  await click('Pair Player 1 at 10.0.0.1')
  await tempo(128)
  await click('Close')
  await click('Freeze Input')
  await click('Open Pro DJ Link')
  await click('Unpair Player 1 at 10.0.0.1')
  await audioSource()
  await click('Close')
  await click('Resume Input')
  await click('Open Pro DJ Link')
  await click('Pair Player 2 at 10.0.0.2')
  await tempo(136)
  // FEAT-006: the playback screen moves and locks tempo without opening the dialog.
  await click('Close')
  const lit = name => page.locator('button[aria-pressed=true]',{hasText:name}).waitFor()
  await lit('Locked to P2')
  const { assertPlaybackFits } = await import('./playbackFit.mjs')
  await assertPlaybackFits(page)
  await shot('decks')
  await page.keyboard.press('k')
  await tempo(128)
  await lit('Locked to P1')
  await click('Next deck P2')
  await tempo(136)
  await page.keyboard.press('l')
  await page.locator('button[aria-pressed=false]',{hasText:'Lock to P2'}).waitFor()
  await page.waitForTimeout(700)
  await tempo(136)
  await click('Lock to P2')
  await lit('Locked to P2')
  await click('Open Pro DJ Link')
  clearInterval(timer)
  await send({devices:last.devices.filter(d=>d.number!==2), listening:true})
  await page.getByText(/Disconnected · waiting/).waitFor()
  await audioSource()
  await shot('devices-missing')
  // IMP-012: after a relaunch one press listens on the same network with the same pair. Nothing starts by itself.
  await page.reload()
  await click('Rehearse Friday')
  await button('Stop Listening').waitFor({timeout:30000})
  assert.equal(await page.evaluate(() => window.starts.length),0)
  await page.evaluate(() => window.starts.push({}))
  await shot('dj-resume')
  await click('Resume DJ Link · Player 2')
  await lit('Locked to P2')
  assert.equal(await page.evaluate(() => window.starts.length),2)
  await click('Open Pro DJ Link')
  await page.getByText(/Disconnected · waiting/).waitFor()
  await click('Unpair Player 2 at 10.0.0.2')
  await page.getByLabel('DJ interface').selectOption('')
  await click('Close')
  await click('Stop Listening')
  await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(()=>window.streams.length),1)
  await click('Start Listening')
  await button('Stop Listening').waitFor()
  await page.evaluate(()=>window.streams.at(-1).getAudioTracks()[0].dispatchEvent(new Event('ended')))
  await page.getByText(/Audio input disconnected/).waitFor()
  await button('Stop Listening').waitFor()
  assert.equal(await page.evaluate(()=>window.streams.length),3)
  assert.deepEqual(errors,[])
  console.log('Scan, retry, stale listener, two players, mixer selection, off-air, unpair, freeze, missing player, audio reconnect and damaged setup passed')
} finally {
  clearInterval(timer)
  await browser.close()
  await server.close()
}
