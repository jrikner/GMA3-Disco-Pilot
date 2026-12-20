import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { recipeProblem } from '../src/ma3/recipePolicy.js'
import { readRange } from '../src/ma3/clobber.js'
import { generateLuaPlugin } from '../src/ma3/luaExport.js'
import { allocateBuild } from '../src/ma3/allocateBuild.js'
import { verificationTargets } from '../src/ma3/programGuard.js'
import { planTargets } from '../src/ma3/sendGate.js'
import { readProfile } from '../src/store/validateSetup.js'
import { buildPatch } from '../src/ma3/recommend.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'

const manualSequences = { colour:550, base:1, position:310, movement:102, dimmer:45, beam:801, strobe:9999, hit:51 }
const rig = {
  fixtureGroups:[{id:'ma-2',maGroupName:'West',attributes:{dimmer:true,rgb:true,pt:true,zoom:true}}],
  show:{seqStart:917, library:'compact', positionPreset:'2.1', sequenceMode:'manual', manualSequences},
}
const empty = {
  show:'Practice', preview:false, seqRange:[1,9999], seq:[],seqUsed:[],mat:[],matSize:1000,
  presets:[],presetPools:[1,2,4,21],color:[],pos:[{no:1,name:'Focus'}],
  groups:[{no:2,name:'West',n:8,t:[[1,8]]}],types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','Zoom','ColorRGB_R']}],
  speed:[1,2].map(no=>({no,name:'Speed'+no,fader:50,refs:0})),
}

test('each active role keeps arbitrary exact addresses in the build, export, verification, saved setup and playback',()=>{
  const plan=buildRecipePlan(rig)
  assert.deepEqual(plan.sequences,manualSequences)
  assert.equal(recipeProblem(plan),'')
  const targets=verificationTargets(plan)
  assert.deepEqual(readRange(targets),{seqFrom:1,seqTo:9999})
  const lua=generateLuaPlugin(parseScriptText(scriptToText(plan.script)))
  for(const {key,label} of plan.slots){
    const no=manualSequences[key]
    assert.equal(targets.sequences.find(t=>t.label===label).no,no)
    assert.equal(planTargets(plan).sequences.find(t=>t.label===label).no,no)
    assert.ok(lua.includes('Store Sequence '+no+' Cue '))
  }
  for(const exactSlots of [false,true]){
    const session={...rig,show:{...rig.show,exactSlots}}
    const result=allocateBuild(session,empty)
    assert.equal(result.result.status,'passed')
    const reopened=readProfile(JSON.parse(JSON.stringify({version:3,session:{...session,show:{...session.show,...result.changes}}})))
    assert.equal(reopened.show.seqStart,917)
    assert.deepEqual(buildRecipePlan(reopened).sequences,manualSequences)
    assert.deepEqual(allocateBuild(reopened,empty).targets,targets)
  }
})

test('playback, effect triggers and release send only to the assigned sequence IDs',()=>{
  const sent=[]
  const engine=createLightingEngine({send:cmd=>sent.push(cmd),random:()=>0.5})
  engine.configure({plan:buildRecipePlan(rig)})
  engine.start()
  try {
    engine.setManualBpm(128)
    engine.resync()
    engine.triggerDrop()
  } finally { engine.stop() }
  const used=sent.flatMap(cmd=>[...cmd.matchAll(/Sequence (\d+)/g)].map(m=>Number(m[1])))
  assert.deepEqual(new Set(used),new Set(Object.values(manualSequences)))
  assert.ok(sent.includes('On Sequence 1'))
  assert.ok(sent.some(c=>c.startsWith('Goto Sequence 550 Cue ')))
  for(const no of [51,9999]){
    assert.ok(sent.includes('On Sequence '+no))
    assert.ok(sent.lastIndexOf('Off Sequence '+no)>sent.indexOf('On Sequence '+no))
  }
})

test('manual sequence conflicts stop the check even if other pools can find free slots',()=>{
  const occupied={...empty,seqUsed:[102],seq:[{no:102,name:'House'}]}
  assert.throws(()=>allocateBuild(rig,occupied),/Sequence 102 already holds "House"/)
  assert.throws(()=>allocateBuild(rig,{...empty,seqRange:[2,9999]}),/Sequence 1 is outside/)
  const moved=allocateBuild(rig,{...empty,mat:[{no:917,name:'Reserved'}]})
  const addresses = targets => targets.sequences.map(({no,label})=>[no,label])
  assert.deepEqual(addresses(moved.targets),addresses(verificationTargets(buildRecipePlan(rig))))
  assert.deepEqual(moved.targets,verificationTargets(buildRecipePlan({...rig,show:{...rig.show,...moved.changes}})))
  assert.ok(!moved.targets.matricks.some(m=>m.no===917))
})

test('duplicates, bad addresses and invalid profiles cannot create a sendable script',()=>{
  for (const no of [0, -1, 10000, 50.5, '123', manualSequences.hit]) {
    const broken={...rig,show:{...rig.show,manualSequences:{...manualSequences,base:no}}}
    assert.deepEqual(buildRecipePlan(broken).script,[])
    assert.throws(()=>allocateBuild(broken,empty))
    if (no!==manualSequences.hit) assert.throws(()=>readProfile({session:broken}))
  }
  assert.throws(()=>readProfile({session:{...rig,show:{sequenceMode:'invalid'}}}))
})

test('inactive roles keep their choices, new roles get distinct suggestions and Auto keeps its own assignments',()=>{
  const paused={...rig,show:{...rig.show,buildPhasers:false,sequenceSlots:{colour:917,base:926}}}
  const plan=buildRecipePlan(paused)
  assert.equal(plan.sequences.dimmer,null)
  assert.equal(plan.sequences.hit,51)
  const checked=allocateBuild(paused,empty)
  const show={...paused.show,...checked.changes,buildPhasers:true}
  assert.deepEqual(buildRecipePlan({...rig,show}).sequences,manualSequences)
  const auto=buildRecipePlan({...rig,show:{...show,sequenceMode:'auto'}})
  assert.equal(auto.sequences.colour,917)
  assert.equal(auto.sequences.base,926)
  const added=buildRecipePlan({...rig,show:{...show,manualSequences:{base:917,hit:918}}})
  assert.equal(added.sequences.base,917)
  assert.equal(added.sequences.hit,918)
  assert.equal(recipeProblem(added),'')
  const imported=buildPatch({groups:[]},{groupNos:[],useNumbers:false},show)
  assert.deepEqual(imported.show.manualSequences,manualSequences)
  assert.equal(imported.show.sequenceMode,'manual')
})
