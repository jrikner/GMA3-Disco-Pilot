import {testRenderer,simulateDesk} from './recipeFixture.mjs'
import assert from 'node:assert/strict'
const out=process.argv[3] || process.env.E2E_SHOTS
const session={
  name:'Placement',fixtureGroups:['West','East','Singer'].map((maGroupName,i)=>({
    id:'ma-'+(i+1), fixtureType:'Wash',maGroupName,attributes:{dimmer:true,rgb:true,pt:true,zoom:true}})),
  tonightContexts:['edm'],show:{seqStart:917,presetStarts:{1:932},library:'full',positionPreset:'2.1',
    stageProgram:{picture:'DJ frame',groups:{West:{roles:['left']},East:{roles:['right']},Singer:{roles:['artist key']}}}}}
const dump={
  v:1,show:'Studio',user:'Test',profile:'Test',poolNo:1,preview:false,seqRange:[1,1200],seqUsed:[],seq:[],
  speed:[1,2].map(no=>({no,name:'Speed'+no,fader:50,refs:0})),
  mat:[],matSize:1000,presetPools:[1,2,4,21],
  presets:Array.from({length:12},(_,i)=>({pool:1,no:932+i,name:i?'Operator '+i:'DP Full#4'})),
  groups:session.fixtureGroups.map(({maGroupName:name},i)=>({name,no:i+1,n:1,t:[[1,1]]})),
  types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','Zoom','ColorRGB_R','ColorRGB_G','ColorRGB_B']}],
  pos:[{no:1,name:'Focus'}],color:[],
}
const {page,start,close}=await testRenderer(process.argv[2]||undefined)
const b=name=>page.getByRole('button',{name,exact:true})
const click=name=>b(name).click()
const input=name=>page.getByLabel(name,{exact:true})
const shot=async name=>out && page.screenshot({path:out+'/'+name+'.png'})
const pool=async name=>page.locator('summary').filter({hasText:name}).click()
const errors=[]
try{
 page.setDefaultTimeout(15000)
 page.on('pageerror',err=>errors.push(err.message))
 await page.addInitScript(simulateDesk,{session,fixture:{storage:{},dump}})
 await start()
 await click('Console')
 await input('Console IP address').fill('127.0.0.1')
 await click('Test Connection')
 await page.getByText(/grandMA3 [\d.]+ answered/).first().waitFor()
 await click('Colours')
 await click('Wada')
 await click('Choose colours for EDM / House')
 assert.equal(await page.getByRole('button',{name:/^Wada \d{3}$/}).count(),348)
 await click('Wada 002')
 await shot('wada')
 await click('Use Wada 002')
 await click('Build the show')
 const script=input('Build script')
 assert.match(await script.inputValue(),/Wada 002 · edm 1/)
 assert.doesNotMatch(await script.inputValue(),/Group "Singer"/)
 console.log('Selected Wada 002 with active stage map and held artist key')
 await input('Occupied slots').selectOption('exact')
 await click('Check Console')
 await page.getByText('12 occupied numbers').waitFor()
 const send=page.getByRole('button',{name:/Send to Console/})
 assert.ok(await send.isDisabled())
 await pool('Review all 12 conflicts')
 const conflict=page.getByRole('region',{name:'Occupied destinations'})
 await conflict.scrollIntoViewIfNeeded()
 assert.equal(await conflict.locator('details p').count(),12)
 assert.match(await conflict.innerText(),/DP Full#4/)
 await shot('conflicts')
 await click('Use suggested numbers')
 assert.ok(await send.isDisabled())
 assert.equal(await b('Manual Presets').getAttribute('aria-pressed'),'true')
 await pool('1 · Dimmer')
 const full=input('Dimmer preset Full')
 assert.equal(await full.inputValue(),'944')
 await click('Check Console')
 await page.getByText('Checked destinations',{exact:true}).waitFor()
 await page.getByLabel('I confirmed a separate').check()
 assert.ok(await send.isEnabled())
 assert.deepEqual(await page.evaluate(()=>window.events),[])
 console.log('Twelve occupied presets kept, suggested slots accepted, Send gated by recheck and station confirmation')
 await full.fill('945')
 assert.ok(await b('Check Console').isDisabled())
 assert.ok(await send.isDisabled())
 await full.fill('77')
 await pool('2 · Position')
 const pan=input('Position preset Pan sweep')
 await pan.fill('1')
 assert.ok(await b('Check Console').isDisabled())
 await pan.fill('57')
 await pool('4 · Colour')
 await input('Colour preset RGB 23/68/100 mix').fill('42')
 await input('Colour preset RGB 100/63/11 mix').fill('43')
 await input('Colour preset RGB 23/68/100 mix').scrollIntoViewIfNeeded()
 await shot('colours')
 await click('Manual MAtricks')
 const spread=input('MAtricks Phase spread')
 await spread.fill('918')
 assert.ok(await b('Check Console').isDisabled())
 await spread.fill('123')
 await spread.scrollIntoViewIfNeeded()
 await shot('individual')
 await click('Auto MAtricks')
 await click('Auto Presets')
 assert.equal(await input('First dimmer preset (1)').inputValue(),'932')
 await click('Manual MAtricks')
 await click('Manual Presets')
 await pool('1 · Dimmer')
 assert.equal(await full.inputValue(),'77')
 assert.equal(await spread.inputValue(),'123')
 await click('Check Console')
 await page.getByText('Checked destinations',{exact:true}).waitFor()
 const text=await script.inputValue()
 for(const ref of ['1.77','2.57','4.42','4.43']) assert.ok(text.includes('Store Preset '+ref+' '))
 assert.ok(text.includes('Store MAtricks 123\n'))
 assert.ok(text.includes('At Preset 4.42\nGroup "East"\nAt Preset 4.43'))
 assert.deepEqual(await page.evaluate(()=>window.events),[])
 assert.deepEqual(await page.evaluate(()=>window.bad),[])
 assert.deepEqual(errors,[])
 console.log('Individual dimmer, position, RGB and MAtricks, duplicate and source blocks, Auto round trip OK')
}catch(err){await shot('failed').catch(()=>{});console.error(errors,await page.evaluate(()=>[window.bad,document.body.innerText.slice(0,1700)]).catch(()=>{}));throw err}
finally{await close()}
