import test from "node:test"
import assert from 'node:assert/strict'
import {createLightingEngine} from '../src/engine/lightingEngine.js'
import {buildRecipePlan} from '../src/ma3/showPlan.js'
import {recipePlayback} from '../src/ma3/recipePlayback.js'
import {updateTrack,trackView} from '../src/djlink/trackData.js'
import {captureLook} from '../src/djlink/trackMemory.js'
import {frameStep} from '../src/dashboard/frameStep.js'
import {createGenrePipeline} from '../src/audio/genreHeuristics.js'
const session={name:'Offline',fixtureGroups:['Left','Right'].map(maGroupName=>({maGroupName,attributes:{dimmer:true,rgb:true,pt:true,zoom:true}})),show:{positionPreset:'2.1, 2.2',library:'compact'}}
function bench(setup=session,perf={},real=false){
 let t=0,commands=[]
 const plan=buildRecipePlan(setup),ok=recipePlayback(plan)
 const engine=createLightingEngine({now:()=>t,random:()=>.1, setTimer:f=>f,clearTimer:()=>{},...(!real?{createSections:()=>({update:f=>f})}:{}),
 send:(c,a)=>{assert(ok(c,a),c); commands.push([a,c])}})
 engine.configure({plan,fallbackGenre:'edm'});engine.setPerformance({type:'dj',...perf});engine.start()
 commands.length=0
 const get=()=>engine.getState()
 function step(guidance,audio={},dt=500){
 t+=dt
 const audioFrame={bpm:120,rms:.1,section:'verse',confidence:1,buildProgress:0,...audio}
 engine.onFrame(guidance===false?audioFrame:{source:'link',linkBeatId:t,beatInBar:(t/500-1)%4+1,bpm:120,guidance,audioFrame})
 return get()
 }
 return {get,commands,step,engine,plan}
}
const ctx={load:'load',song:'0'}
const phrase=(kind,remaining)=>({...ctx,kind,remaining})
import {memoryKey} from '../src/djlink/trackMemory.js'
import {compareRestraint} from '../src/engine/rehearsalTrace.js'
test('jumping two beats in 80ms suppresses advance moves until steady playback returns',()=>{
  const deck={role:'player',number:1,address:'192.0.2.1',at:10,bpm:120,multiplier:1}
  const packet={...deck,trackId:'1',playing:true,grid:Array.from({length:12},(_,i)=>({ms:i*500,beat:i%4+1})),
    phrases:[{kind:'up',beat:1},{kind:'chorus',beat:10}],endBeat:12}
  let track
  function move(beat,t){
    track=updateTrack(track,{...packet,beat},deck,t)
    return trackView(track,{...deck,at:t},t)
  }
  assert.ok(move(3,10).warning)
  assert.equal(move(5,90).guidance,null)
  assert.equal(move(5,160).warning,'')
  assert.ok(move(6,590).guidance)
})
test('metadata alone preserves audio variation and a saved intro preserves parked layers',()=>{
  const a=bench(), b=bench()
  for(let i=0;i<80;i++){
    a.step(null)
    b.step({...ctx,kind:'audio'})
  }
  assert.deepEqual(b.commands,a.commands)
  const look=captureLook(b.step(phrase('intro')))
  assert.ok(look && look.movement===null && look.dimmer===null)
  const layers=b.step({...phrase('chorus'),look}).layers
  assert.equal(layers.movement,null)
  assert.equal(layers.dimmer,null)
  assert.notEqual(memoryKey(session,'track'),memoryKey({...session,show:{...session.show,colorPresets:{blue:'4.1'}}},'track'))
})
test('zero phase excludes breakdown motion, automatic Rock retires in blackout, manual Rock remains',()=>{
  const y=bench(session,{night:[{level:0,density:0,effects:false}]})
  y.engine.setPhase(0)
  y.step(null)
  y.commands.length=0
  const dark=y.step(null,{section:'breakdown'}).layers
  for(const k of ['beam','movement','dimmer'])assert.equal(dark[k],null)
  assert.equal(y.commands.length,0)
  const z=bench(),pipeline=createGenrePipeline(),memo={}
  const proc=drums=>frameStep({bpm:120,rms:.2,section:'verse',drums},{memo,pipeline,applyGenre:g=>z.engine.onGenre(g),engine:z.engine})
  proc(true)
  z.engine.onGenre(pipeline.onModel({genre:'rock'}))
  assert.equal(z.get().genre,'rock')
  z.engine.setBlackout(true)
  z.commands.length=0
  for(let i=0;i<270;i++)proc(false)
  assert.deepEqual(z.commands,[])
  z.engine.setBlackout(false)
  assert.notEqual(z.get().genre,'rock')
  z.engine.lockGenre('rock')
  proc(false)
  assert.equal(z.get().genre,'rock')
})
test('Wada 002 skips duplicate effective palettes, sole avoided blue is not substituted',()=>{
  const show={...session.show,wada:{enabled:true,picks:{edm:2}}}
  const w=bench({...session,show})
  const signatures=[]
  for(const g of [phrase('verse'),{...phrase('chorus'),song:'1'},phrase('chorus')]){
    w.commands.length=0
    const state=w.step(g)
    signatures.push([w.plan.colourSignatures[state.layers.colour],w.commands.filter(([a])=>a.startsWith('colour:')).length])
  }
  assert.equal(signatures[0][0],signatures[1][0])
  assert.equal(signatures[1][1],0)
  assert.notEqual(signatures[1][0],signatures[2][0])
  assert.equal(signatures[2][1],1)
  const limited=buildRecipePlan({...session,show:{...show,colorMode:'presets',colorPresets:{blue:'4.1'}},avoidColors:[{h:230,s:100,l:50}]})
  assert.match(limited.warnings.join(' '),/No permitted colour/)
  assert.ok(!limited.sequences.colour)
})
test('temporary trim ownership survives mode changes but never reclaims a newer edit',()=>{
  const {engine}=bench()
  engine.setPerformance({trims:{density:95}})
  const v=engine.editVersions()
  engine.setPerformance({type:'band'})
  assert.equal(engine.editVersions().density,v.density)
  engine.setPerformance({trims:{density:60}})
  engine.setPerformance({trims:{density:95}})
  assert.notEqual(engine.editVersions().density,v.density)
  const plan=buildRecipePlan({fixtureGroups:[{maGroupName:'One',attributes:{pt:true,dimmer:false,strobe:false,flash:false}}],show:{positionPreset:'2.1'}})
  for(const row of compareRestraint({type:'classic'},plan))assert.equal(row.automaticHits+row.strobeStarts+row.manualHits,0)
})
