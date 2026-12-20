import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan } from '../src/ma3/showPlan.js'
import { recipePlayback } from '../src/ma3/recipePlayback.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { directions } from '../src/engine/direction.js'
import { captureLook, memoryKey, songKey, readLooks, editLooks } from '../src/djlink/trackMemory.js'
import { trackView, updateTrack } from '../src/djlink/trackData.js'
import { GENRES } from '../src/ma3/commands.js'

const setup = { name:'Main',fixtureGroups:[{maGroupName:'Truss',attributes:{rgb:true,pt:true,dimmer:true,zoom:true}}],
  show:{library:'compact',positionPreset:'2.1, 2.2'} }
const plan = buildRecipePlan(setup)
const allowed = recipePlayback(plan)
const key = 'deck/song'
const saved = { colour:'gold-purple',movement:'drift',dimmer:'pulse',variant:'reverse' }
function rehearsal(type = 'dj') {
  const events = [], sent = []
  let t = 0
  const engine = createLightingEngine({now:()=>t, random:()=>0.1,
    createSections:()=>({update:frame=>frame}),setTimer:fn=>fn,clearTimer:()=>{},
    send:(command,action)=>{ assert(allowed(command,action), action+' '+command); sent.push(action) },
    onEvent:event=>events.push(event) })
  engine.configure({plan,fallbackGenre:'edm'})
  engine.setPerformance({type})
  engine.start()
  sent.length=0
  function step(kind,remaining=null,options={},audio={}) {
    t += 500
    engine.onFrame({source:'link',linkBeatId:t,beatInBar:(t/500-1)%4+1,bpm:120,
      guidance:kind && {kind,remaining,load:key,song:'0',...options},
      audioFrame:{bpm:120,rms:0.3,confidence:1,section:'verse',buildProgress:0,...audio}})
    return engine.getState()
  }
  return {step,engine,sent,events}
}
test('DJ builds on five thresholds, opens the chorus and leaves peaks to confirmed audio',()=>{
  const {step,sent,events}=rehearsal()
  const verse=step('verse')
  const [a,b,c,d,e]=[32,16,8,4,1].map(n=>step('up',n))
  assert.deepEqual([a,b,c,d,e].map(s=>s.program.name),['Prepare','Lift','Tighten','Pull back','Hold back'])
  assert.notEqual(verse.layers.colour,a.layers.colour)
  assert(a.layers.movement.size<b.layers.movement.size && b.layers.movement.size<c.layers.movement.size)
  assert(c.layers.dimmer.intensity>d.layers.dimmer.intensity)
  assert.equal(c.layers.dimmer.rate,0.5)
  assert.equal(c.layers.beam,plan.beams.includes('tight')?'tight':null)
  assert(!e.layers.movement && !e.layers.dimmer && e.active.base)
  const chorus=step('chorus')
  assert.equal(chorus.layers.colour,a.layers.colour)
  assert(chorus.layers.movement && !chorus.layers.strobe)
  step('chorus',null,{},{section:'drop',dropStrength:1,dropConfirmed:false})
  assert(!sent.some(a=>['on:hit','on:strobe','off:base'].includes(a)))
  step('up',2,{},{section:'build'})
  step('chorus',null,{},{section:'drop',dropConfirmed:true,dropStrength:1})
  step('chorus',null,{},{section:'drop',dropConfirmed:true,dropStrength:1})
  assert.equal(events.filter(x=>x.type==='drop').length,1)
  assert.equal(sent.filter(a=>a==='on:hit').length,1)
})
test('repeatable colour and chase, restrained intro and exit, no command flood across all genres',()=>{
  for (const genre of GENRES) {
    const {step,engine,sent}=rehearsal()
    engine.lockGenre(genre)
    for (const song of ['0','1']) {
      const phrase=kind=>step(kind,null,{song,load:song})
      for (const kind of ['intro','down','outro']) {
        const {layers}=phrase(kind)
        assert(!layers.movement && !layers.dimmer && !layers.strobe)
      }
      const chorus=phrase('chorus')
      const count=sent.length
      phrase('chorus')
      assert.equal(sent.length,count)
      phrase('bridge')
      assert.deepEqual(phrase('chorus').layers,chorus.layers)
      assert(!sent.some(a=>['on:hit','on:strobe','off:base'].includes(a)))
    }
  }
})
test('locks, direction, phase ceiling, manual control, silence and loss all take precedence',()=>{
  const {step,engine,sent}=rehearsal()
  const verse=step('verse')
  engine.setPerformance({locks:{colour:true,movement:true}})
  const peak=step('up',8)
  assert.deepEqual(peak.layers.movement,verse.layers.movement)
  assert.equal(peak.layers.colour,verse.layers.colour)
  engine.setPerformance({locks:{colour:false,movement:false},direction:directions[2]})
  engine.setPhase(0)
  const limited=step('up',8)
  assert(limited.layers.movement.size<=30 && limited.layers.dimmer.intensity<=30)
  assert.equal(limited.layers.colour,directions[2].colour)
  engine.setHold(true)
  assert.deepEqual(step('outro').layers,limited.layers)
  engine.setHold(false)
  engine.setManualBpm(128)
  assert.equal(step('up',8).program,null)
  engine.setManualBpm(null)
  assert.equal(step(null).program,null)
  assert.equal(step('up',8,{},{isSilent:true}).program,null)
  engine.setBlackout(true)
  sent.length=0
  assert.equal(step('up',8).program,null)
  assert.equal(sent.length,0)
  engine.setBlackout(false)
  engine.setListening(true)
  sent.length=0
  assert.equal(step('up',8).program,null)
  assert.equal(sent.length,0)
  for(const type of ['classic','band']) assert.equal(rehearsal(type).step('up',8).program,null)
})
test('approved track looks return on another load, Next Look overrides until the track changes',()=>{
  const {step,engine}=rehearsal()
  const recalled=step('verse',null,{look:saved})
  assert.deepEqual(captureLook(recalled),saved)
  engine.nextLook()
  assert(!step('verse',null,{look:saved}).program.recalled)
  const again=step('chorus',null,{load:'other/slot',look:saved})
  assert.deepEqual(captureLook(again),saved)
  assert.equal(again.layers.position,again.identity.position)
  assert(!step('verse',null,{look:{...saved,colour:'unknown'}}).program.recalled)
  assert.equal(step('verse',null,{customColours:true}).layers.colour,'edm-1')
})
test('persistent look keys survive deck changes and distinguish other edits and setups',()=>{
  const grid=[{ms:30,beat:1},{ms:510,beat:2}]
  const credit={title:'Sleepless',artist:'Test',grid}
  const id=songKey(credit)
  assert.equal(songKey({...credit,title:' sleepLESS ',trackId:'media2',number:4}),id)
  assert.notEqual(songKey({...credit,grid:grid.slice(1)}),id)
  assert.notEqual(songKey({...credit,artist:'Another artist'}),id)
  assert.equal(songKey({...credit,title:''}),null)
  const k=memoryKey(setup,id)
  assert.notEqual(memoryKey({...setup,name:'Side room'},id),k)
  assert.notEqual(memoryKey({...setup,fixtureGroups:[]},id),k)
  let data='invalid'
  const storage={getItem:()=>data,setItem:(_,value)=>{data=value}}
  assert.deepEqual(readLooks(storage),{})
  editLooks(storage,k,{...saved,command:'On Sequence 1',noFlash:false,position:999})
  assert.deepEqual(readLooks(storage)[k],saved)
  assert(!data.includes('Sleepless') && !data.includes('Sequence'))
  assert.throws(()=>editLooks(storage,k,{...saved,movement:'alien'}))
  editLooks(storage,k,null)
  assert.deepEqual(readLooks(storage),{})
})
test('transport guard discards invalid guidance on stale, loop, pause, reverse and seek',()=>{
  const deck={role:'player',address:'10.0.0.5',number:1,bpm:120,multiplier:1,at:1}
  const msg={...deck,trackId:'record',playing:true,beat:1,grid:[1,2,3,4].map(beat=>({beat,ms:beat*500})),
    phrases:[{kind:'up',beat:1},{kind:'chorus',beat:4}],endBeat:4}
  const old=updateTrack(null,msg,deck,1)
  assert.equal(trackView(old,deck,1).guidance.remaining,3)
  for (const patch of [{playing:false},{looping:true},{reverse:true},{beat:4},{grid:[]},{phrases:[]}]) {
    const track=updateTrack(old,{...msg,...patch},deck,10)
    assert.equal(trackView(track,deck,10).guidance,null)
  }
  assert.equal(trackView(old,deck,1050).guidance,null)
})
test('a saved palette can follow audio sections on a track without phrase analysis',()=>{
  const {step,engine}=rehearsal()
  const original=engine.getState().identity.colour
  assert.equal(step('audio').layers.colour,original)
  const look=step('audio',null,{look:saved},{section:'build',buildProgress:0.6})
  assert.equal(look.section,'build')
  assert.equal(look.layers.colour,saved.colour)
  assert.equal(look.layers.movement.form,saved.movement)
  assert(!look.inDrop)
})

test('independent movement and dimmer MAtricks round trip through capture, storage and emitted cues',()=>{
  const {step,sent}=rehearsal()
  const shown=step('verse',null,{look:saved})
  const split=captureLook({...shown,shownMatricks:{movement:'spread',dimmer:'unison'}})
  assert.deepEqual(split,{...saved,variant:'spread',dimmerVariant:'unison'})
  const db=new Map(),storage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}
  editLooks(storage,key,split)
  sent.length=0
  const next=step('verse',null,{load:'next',look:readLooks(storage)[key]})
  assert.deepEqual(captureLook(next),split)
  assert.ok(sent.includes('movement:drift:spread'),sent.join(','))
  assert.ok(sent.includes('dimmer:pulse:unison'),sent.join(','))
  assert.throws(()=>editLooks(storage,key,{...split,dimmerVariant:'unknown'}))
  assert.notEqual(memoryKey(setup,key),memoryKey({...setup,show:{...setup.show,library:'full'}},key))
})
