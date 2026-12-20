import test from 'node:test'
import assert from 'node:assert/strict'
import { wadaBook } from '../src/profiles/wada.js'
import { wadaPlan } from '../src/ma3/colourPlan.js'
import { GENRES } from '../src/ma3/commands.js'
import { buildRecipePlan, scriptToText } from '../src/ma3/showPlan.js'
import { programProblem } from '../src/ma3/programGuard.js'
import { recipePlayback } from '../src/ma3/recipePlayback.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { memoryKey } from '../src/djlink/trackMemory.js'

const base = { name:'Main',fixtureGroups:['Truss','Wash'].map(maGroupName=>({
  maGroupName,attributes:{rgb:true,pt:true,dimmer:true}})) }
const setup = (picks={},show={})=>({...base,show:{wada:{enabled:true,picks},...show}})
const hex = row=>row.colors.map(c=>c.hex)

test('Wada numbers, swatches and book order',()=>{
  assert.equal(wadaBook.length,348)
  for(const [i,row] of wadaBook.entries()){
    assert.equal(row.number,i+1)
    assert.equal(row.colors.length,i<120?2:i<240?3:4)
    for (const c of row.colors) {
      assert.match(c.hex,/^#[a-f0-9]{6}$/)
      assert(c.h>=0 && c.h<360 && c.s>=0 && c.s<=100.001 && c.l>=0 && c.l<=100)
    }
  }
  assert.equal(new Set(wadaBook.map(row=>hex(row).sort().join())).size,348)
  assert.deepEqual(hex(wadaBook[1]),['#12354e','#f99d1b'])
  assert.deepEqual(hex(wadaBook[346]),['#00b49b','#005b8d','#b984af','#a6a159'])
})

test('automatic colours cover every genre, invalid picks fall back and stage programming takes priority',()=>{
  const {slots}=wadaPlan(setup({edm:999}))
  assert.equal(Object.keys(slots).length,24)
  for (const genre of GENRES) {
    const rows=[1,2,3].map(n=>slots[genre+'-'+n])
    assert.equal(new Set(rows.map(r=>r.number)).size,3)
    for (const r of rows) assert.deepEqual(hex(r).sort(),hex(wadaBook[r.number-1]).sort())
  }
  assert.deepEqual(slots,wadaPlan(setup()).slots)
  assert.equal(wadaPlan(setup({edm:2},{stageProgram:{}})),null)
  assert.equal(buildRecipePlan({...setup(),fixtureGroups:[{maGroupName:'Dimmer',attributes:{dimmer:true}}]}).wada,undefined)
})

test('manual pair uses existing recipe slots, rotates the emphasis and invalidates prior verification',()=>{
  const old=buildRecipePlan(base)
  const session=setup({edm:2})
  const plan=buildRecipePlan(session)
  assert.deepEqual(plan.sequences,old.sequences)
  assert.deepEqual(Object.keys(plan.colourSignatures),Object.keys(old.colourSignatures))
  assert.deepEqual(hex(plan.wada['edm-2']),hex(wadaBook[1]).reverse())
  const script=scriptToText(plan.script)
  assert.match(script,/DP RGB 23\/68\/100 mix/)
  assert.match(script,/DP RGB 100\/63\/11 mix/)
  assert.match(script,/Cue 4 "Wada 002 · edm 1"/)
  assert.doesNotMatch(script,/\/Overwrite/i)
  const oldScript=scriptToText(old.script)
  const record=protectedScript=>({builtAt:1,buildInventory:{protectedScript}})
  assert.ok(programProblem(plan,record(oldScript)))
  assert.equal(programProblem(plan,record(script)),'')
  const off=setup({},{wada:{enabled:false,picks:{edm:2}}})
  assert.equal(scriptToText(buildRecipePlan(off).script),oldScript)
  assert.equal(memoryKey(off,'song'),memoryKey(base,'song'))
  assert.notEqual(memoryKey(session,'song'),memoryKey(base,'song'))
})

test('respect avoided swatches and mapped colours, including a single usable preset',()=>{
  const session=setup({edm:2},{colorMode:'presets',colorPresets:{blue:'4.1'}})
  const plan=buildRecipePlan(session)
  assert.equal(plan.colourSignatures['edm-1'],'4.1|4.1')
  assert(Object.values(plan.wada).every(r=>r.colors.every(c=>c.key==='blue')))
  for(const h of [35,230]) {
    const {slots,choices}=wadaPlan({...session,avoidColors:[{h}]})
    assert(choices[1].blocked)
    assert.notEqual(slots['edm-1']?.number,2)
    if(h===230) assert.deepEqual(slots,{})
  }
  assert.deepEqual(wadaPlan(setup({},{colorMode:'presets'})).slots,{})
})

test('song looks follow DJ phrases, operator choice persists until released and respects locks',()=>{
  const plan=buildRecipePlan(setup())
  const allowed=recipePlayback(plan)
  let t=0
  const engine=createLightingEngine({now:()=>t,random:()=>0.1,createSections:()=>({update:f=>f}),
    setTimer:fn=>fn,clearTimer:()=>{},send:(command,action)=>assert(allowed(command,action),command)})
  engine.configure({plan,fallbackGenre:'edm'})
  assert(!engine.setColourChoice('edm-1'))
  engine.setPerformance({type:'dj'})
  engine.start()
  const step=(kind,song='0')=>{
    t+=500
    engine.onFrame({source:'link',linkBeatId:t,beatInBar:(t/500-1)%4+1,bpm:120,
      guidance:{kind,song,load:song},audioFrame:{bpm:120,rms:0.3,confidence:1,section:'verse',buildProgress:0}})
    return engine.getState().layers.colour
  }
  assert.equal(step('verse'),'edm-1')
  assert.equal(step('chorus'),'edm-2')
  assert.equal(step('chorus','1'),'edm-3')
  assert(!engine.setColourChoice('uv'))
  assert(!engine.setColourChoice('toString'))
  assert(engine.setColourChoice('rock-2'))
  assert.equal(step('verse'),'rock-2')
  engine.setPerformance({locks:{colour:true}})
  assert(!engine.setColourChoice('latin-1'))
  assert.equal(step('chorus'),'rock-2')
  engine.setPerformance({locks:{colour:false}})
  assert(engine.setColourChoice(null))
  assert.equal(step('verse'),'edm-1')
  engine.setHold(true)
  assert(!engine.setColourChoice('edm-2'))
  engine.setHold(false)
  engine.stop()
  engine.configure({plan:buildRecipePlan(base)})
  assert(!engine.setColourChoice('edm-2'))
})
