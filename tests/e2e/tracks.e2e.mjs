// Production renderer with simulated player, mixer and track bridge. No DJ or console traffic.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { createReader } from '../../electron/djLink.cjs'
import { buildBeat, buildKeepAlive, buildOnAir } from '../../electron/djLinkPackets.cjs'

const server = await preview({preview:{port:0,host:'127.0.0.1'},logLevel:'error'})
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
    window.trackCalls = []
    window.electronAPI = {
      onMicrophonePermission: () => () => {},
      profileList: async () => ({success:true,profiles:[]}),
      djInterfaces: async () => [{name:'Ethernet',address:'10.0.0.5'}],
      onDjState: cb => { window.receive = cb; return () => { window.receive = null } },
      djStart: async (address,generation) => {
        window.listener = {address,generation}
        window.receive({generation,listening:true,devices:[]})
      },
      djStop: async () => {},
      onDjTrack: cb => { window.track = cb; return () => { window.track = null } },
      djTracks: async (enabled,generation) => {
        window.trackCalls.push({enabled,generation})
        if (enabled) window.track({generation,type:'ready',number:4,address:'10.0.0.5'})
        return {success:true}
      },
    }
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const click = name => button(name).click()
  const shot = async name => {
    if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS+'/'+name+'.png'})
  }
  await page.goto(server.resolvedUrls.local[0])
  await click('Rehearse Friday')
  await button('Stop Listening').waitFor({timeout:30000})
  await click('DJ')
  await click('Open Pro DJ Link')
  await page.getByLabel('DJ interface').selectOption('10.0.0.5')
  await page.waitForFunction(() => window.listener?.address === '10.0.0.5')
  const { address, generation } = await page.evaluate(() => window.listener)
  let last, busy=false, onAir=true, beat=0
  const reader = createReader({address,netmask:'255.255.255.0'},state => { last=state })
  const deck = {address:'10.0.0.1',number:1}
  const track = {
    ...deck,trackId:'abc',title:'Night Drive',artist:'Test',beat:17,playing:true,
    grid:Array.from({length:64},(_,i) => ({ms:i*500,beat:i%4+1,bpm:120})),
    phrases:[{beat:1,kind:'up'},{beat:33,kind:'chorus'}],endBeat:64,
  }
  let loaded=false
  async function pulse() {
    if (busy) return
    busy=true
    const now=Date.now()
    reader.receive(50000,buildKeepAlive({number:1,name:'CDJ-3000X',kind:1,mac:'00aa00223301'}),deck.address,now)
    reader.receive(50000,buildKeepAlive({number:33,name:'DJM-A9',kind:3,mac:'00aa00223321'}),'10.0.0.33',now)
    reader.receive(50001,buildOnAir({channels:[onAir,false,false,false]}),'10.0.0.33',now)
    reader.receive(50001,buildBeat({number:1,name:'CDJ-3000X',bpm:120,beatInBar:loaded ? (track.beat-1)%4+1 : beat++%4+1}),deck.address,now)
    try {
      await page.evaluate(({state,data}) => {
        window.receive(state)
        if (data) window.track(data)
      },{state:{generation,...last},data:loaded ? {generation,...track} : null})
      if (loaded) track.beat = track.beat >= 31 ? 2 : track.beat + 1
    } finally { busy=false }
  }
  await pulse()
  timer=setInterval(()=>pulse().catch(e=>errors.push(e.message)),500)
  await click('Pair Player 1 at 10.0.0.1')
  await page.getByText('DJ Link tempo',{exact:true}).waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid=bpm]')?.textContent === '120')
  assert.equal(await page.evaluate(() => window.trackCalls.some(c=>c.enabled)),false)
  await click('Start Track Data')
  await button('Stop Track Data').waitFor()
  assert.deepEqual(await page.evaluate(() => window.trackCalls.at(-1)),{enabled:true,generation})
  loaded=true
  await pulse()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/Night Drive/).first().waitFor()
  await dialog.getByText(/Possible drop/i).first().waitFor()
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await click('Remember Look')
  await dialog.getByText('Saved look active').waitFor()
  await shot('tracks-panel')
  await click('Warnings only')
  await button('Update Look').waitFor({state:'hidden'})
  await click('Follow phrases')
  await dialog.getByText('Saved look active').waitFor()
  await click('Close')
  await dialog.waitFor({state:'hidden'})
  const title = page.getByText(/Night Drive/).first()
  const warning = page.getByText(/Possible drop/i).first()
  await title.waitFor()
  await warning.waitFor()
  await shot('tracks-live')

  const firstWarning = await warning.textContent()
  await page.waitForFunction(text => !document.body.innerText.includes(text) && /Possible drop/.test(document.body.innerText),firstWarning)
  // Track data keeps arriving even when the DJ closes the channel.
  onAir=false
  await page.getByText('Audio input',{exact:true}).waitFor()
  await warning.waitFor({state:'hidden'})
  onAir=true
  await page.getByText('DJ Link tempo',{exact:true}).waitFor()
  await warning.waitFor()
  loaded=false
  await page.evaluate(event => window.track(event),{generation,...deck,type:'unload',trackId:null,playing:false})
  await title.waitFor({state:'hidden'})
  await warning.waitFor({state:'hidden'})
  await click('Open Pro DJ Link')
  track.trackId='second-media'
  track.beat=17
  loaded=true
  await pulse()
  await dialog.getByText('Saved look active').waitFor()
  await click('Forget Look')
  await button('Remember Look').waitFor()
  await click('Stop Track Data')
  await button('Start Track Data').waitFor()
  assert.deepEqual(await page.evaluate(() => window.trackCalls.at(-1)),{enabled:false,generation})
  assert.deepEqual(errors,[])
  console.log('Track opt-in, paired deck, phrase warning on panel and playback, off-air, unload and stop passed')
} finally {
  clearInterval(timer)
  await browser.close()
  await server.close()
}
