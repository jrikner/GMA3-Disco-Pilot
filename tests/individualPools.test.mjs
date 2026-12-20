import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { allocateBuild } from '../src/ma3/allocateBuild.js'
import { allocateReviewed } from '../src/ma3/replaceBuild.js'
import { recipeProblem } from '../src/ma3/recipePolicy.js'
import { generateLuaPlugin } from '../src/ma3/luaExport.js'
import { verificationTargets } from '../src/ma3/programGuard.js'
import { buildPatch } from '../src/ma3/recommend.js'
import { readProfile } from '../src/store/validateSetup.js'
import { rehearsalScene } from '../src/engine/composition.js'
import { wadaPlan } from '../src/ma3/colourPlan.js'

const stageProgram={picture:'DJ frame',groups:{West:{roles:['left']},East:{roles:['right']},Singer:{roles:['artist key']}}}
const wada={enabled:true,useWithStage:true,picks:{edm:2}}
const rig=(settings={})=>({
  fixtureGroups:['West','East','Singer'].map((maGroupName,i)=>({
    id:'ma-'+(i+1),maGroupName,attributes:{dimmer:true,rgb:true,pt:true,zoom:true}})),
  show:{seqStart:917,presetStarts:{1:932},library:'full',positionPreset:'2.1',stageProgram,wada,...settings}
})
const manual={
  presetMode:'manual',manualPresets:{'1:full':57,'1:pulse':9999,'2:pan':57,'21:tight':2,'4:23/68/100':42,'4:100/63/11':43},
  matricksMode:'manual',manualMatricks:{spread:28,unison:1000,half:2,reverse:1}
}
const dump={
  show:'Studio',preview:false,seqRange:[1,9999],seq:[],seqUsed:[],mat:[],matSize:1000,
  presets:[],presetPools:[1,2,4,21],color:[],pos:[{no:1,name:'Focus'}],
  groups:rig().fixtureGroups.map(({maGroupName:name},i)=>({no:i+1,name,n:1,t:[[1,1]]})),
  types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','Zoom','ColorRGB_R','ColorRGB_G','ColorRGB_B']}],
  speed:[1,2].map(no=>({no,name:'Speed'+no,fader:50,refs:0})),
}

test('sparse assignments survive save, check, script, Lua and exact recipe references',()=>{
  const session=rig(manual)
  const plan=buildRecipePlan(session)
  assert.equal(recipeProblem(plan),'')
  const targets=verificationTargets(plan)
  const text=scriptToText(plan.script)
  const lua=generateLuaPlugin(parseScriptText(text))
  assert.equal(new Set(plan.presets.map(p=>p.id)).size,plan.presets.length)
  for(const [id,no] of Object.entries(manual.manualPresets)){
    const ref=id.split(':')[0]+'.'+no
    assert.equal(plan.presets.find(p=>p.id===id).ref,ref)
    assert.ok(targets.presets.some(p=>p.no===ref))
    assert.ok(lua.includes('Store Preset '+ref+' '))
    assert.ok(text.includes('At Preset '+ref+'\n'))
  }
  for(const [id,no] of Object.entries(manual.manualMatricks)){
    assert.equal(plan.matricks[id],no)
    assert.ok(targets.matricks.some(m=>m.no===no))
    assert.ok(lua.includes('Store MAtricks '+no))
  }
  for(const exactSlots of [false,true]){
    const checked=allocateBuild(rig({...manual,exactSlots}),dump)
    const show={...session.show,...checked.changes}
    const saved=readProfile(JSON.parse(JSON.stringify({version:3,session:{...session,show}})))
    assert.equal(scriptToText(buildRecipePlan(saved).script),text)
  }
})

test('individual numbers stay bound to the same effect or RGB mix across library and import changes',()=>{
  const compact=rig({...manual,library:'compact',wada:{...wada,picks:{edm:10}}})
  const checked=allocateBuild(compact,dump)
  const show={...compact.show,...checked.changes,library:'full',wada}
  const restored=buildPatch({groups:[]},{groupNos:[],useNumbers:false},show).show
  const p=buildRecipePlan(rig(restored))
  assert.equal(p.matricks.half,2)
  assert.equal(p.presets.find(x=>x.id==='4:23/68/100').ref,'4.42')
  assert.equal(recipeProblem(p),'')
  const auto=buildRecipePlan(rig({...restored,matricksMode:'auto',presetMode:'auto'}))
  assert.equal(auto.matricks.spread,917)
  assert.equal(auto.presets[0].ref,'1.932')
})

test('duplicate numbers, invalid input and actual overlaps with operator sources cannot be sent',()=>{
  for (const [field,id] of [['manualPresets','1:full'],['manualMatricks','spread']]) {
    for(const n of [0,-1,'32',9.5,10000]){
      const session=rig({...manual,[field]:{[id]:n}})
      assert.throws(()=>readProfile({session}))
      assert.equal(buildRecipePlan(session).script.length,0)
    }
  }
  for(const patch of [{manualPresets:{'1:full':42,'1:pulse':42}}, {manualMatricks:{spread:12,half:12}},
    {manualPresets:{'2:pan':1}}]){
    const session=rig({...manual,...patch})
    const p=buildRecipePlan(session)
    assert.equal(p.script.length,0)
    assert.match(p.warnings.at(-1),/assigned|existing recipe source/)
    assert.ok(p.presets.length>0)
    assert.throws(()=>allocateBuild(session,dump))
  }
})

function conflicts(fn) {
  let error
  try {fn()} catch(e){error=e}
  assert.ok(error?.conflicts,error?.message)
  return error.conflicts
}

test('DP Full#4 and 11 occupied dimmer slots are kept until the operator explicitly accepts a new plan',()=>{
  const session=rig({exactSlots:true})
  const before=buildRecipePlan(session)
  const occupied={...dump,seqRange:[901,1200],
    presets:Array.from({length:12},(_,i)=>({pool:1,no:932+i,name:i?'House '+i:'DP Full#4'}))}
  const snapshot=structuredClone({session,occupied})
  const {moves,changes,switches}=conflicts(()=>allocateBuild(session,occupied))
  assert.deepEqual({session,occupied},snapshot)
  assert.equal(moves.length,12)
  assert.deepEqual(moves[0],{type:'Preset',address:'1.932',name:'DP Full#4',to:'1.944'})
  assert.equal(moves.at(-1).to,'1.955')
  assert.deepEqual(switches,['Presets'])
  const edited=rig({...session.show,...changes})
  const checked=allocateBuild(edited,occupied)
  assert.equal(checked.result.status,'passed')
  const updatedRefs=new Map(moves.map(m=>[m.address,m.to]))
  const expected=JSON.parse(JSON.stringify(verificationTargets(before).sequences),
    (key,value)=>key==='preset' ? updatedRefs.get(value) ?? value : value)
  assert.deepEqual(checked.targets.sequences,expected)
  assert.deepEqual(checked.targets.matricks,verificationTargets(before).matricks)
  assert.deepEqual(buildRecipePlan(edited).presets.filter(p=>!p.ref.startsWith('1.')),before.presets.filter(p=>!p.ref.startsWith('1.')))
  assert.throws(()=>allocateBuild(edited,{...occupied,presets:[...occupied.presets,{pool:1,no:944,name:'Late edit'}]}),/Late edit/)
})

test('free suggestions respect manual numbers, preset sources, MAtricks capacity and approved selections',()=>{
  const session=rig({...manual,sequenceMode:'manual',manualSequences:{colour:18,base:19},positionPreset:'2.58'})
  const occupied={...dump,pos:[{no:58,name:'Focus'}],seq:[{no:18,name:'House'}],seqUsed:[18],
    mat:[{no:1000,name:'House'}],presets:[{pool:2,no:57,name:'House'},{pool:1,no:57,name:'DP Full'}]}
  const {moves,changes,switches}=conflicts(()=>allocateBuild(session,occupied))
  assert.deepEqual(switches,[])
  assert.equal(moves.length,4)
  assert.equal(changes.manualSequences.colour,20)
  assert.equal(changes.manualMatricks.unison,3)
  assert.equal(changes.manualPresets['2:pan'],59)
  assert.equal(changes.manualPresets['1:full'],58)
  assert.equal(allocateBuild(rig({...session.show,...changes}),occupied).result.status,'passed')
  const selected=[{key:'presets:1.57',kind:'presets',no:'1.57',after:'DP Full'}]
  const remaining=conflicts(()=>allocateReviewed(session,occupied,selected))
  assert.equal(remaining.moves.length,3)
  assert.equal(remaining.changes.manualPresets['1:full'],57)
})

test('unknown, incomplete and full ranges cannot yield unchecked suggestions',()=>{
  const session=rig({...manual,manualMatricks:{spread:1,unison:2,reverse:3,half:4,wings2:5,blocks2:6,groups2:7,shuffle:8,wings4:9}})
  const occupied={...dump,matSize:9,mat:[{no:1,name:'House'}]}
  assert.equal(conflicts(()=>allocateBuild(session,occupied)).changes,null)
  for (const patch of [{preview:true},{matSize:null},{seqRange:[]},{presetPools:[1]}]) {
    assert.throws(()=>allocateBuild(session,{...occupied,...patch}),e=>!e.conflicts)
  }
})

test('Wada on the saved stage matches rehearsal and holds artist keys, with exclusions and saturation enforced',()=>{
  const session=rig(manual)
  const p=buildRecipePlan(session)
  const script=scriptToText(p.script)
  assert.match(script,/Group "West"\nAt Preset 4.42\nGroup "East"\nAt Preset 4.43\nStore Sequence 917 Cue 4\nLabel Sequence 917 Cue 4 "Wada 002/)
  assert.doesNotMatch(script,/Singer/)
  const scene=rehearsalScene(session,stageProgram,{colour:'edm-1'})
  assert.deepEqual(scene.fixtures.filter(f=>f.active).map(f=>f.colour.hex),['#12354e','#f99d1b'])
  assert.ok(scene.fixtures.find(f=>f.name==='Singer').held)
  const excluded=rig({stageProgram:{...stageProgram,excluded:['orange']}})
  assert.equal(wadaPlan(excluded).choices[1].blocked,true)
  assert.notEqual(wadaPlan(excluded).slots['edm-1'].number,2)
  const capped=rig({stageProgram:{...stageProgram,saturation:35}})
  assert.ok(wadaPlan(capped).slots['edm-1'].colors.every(c=>c.s<=35))
  const mapped=rig({colorMode:'presets',colorPresets:{orange:'4.9',blue:'4.7',purple:'4.8'}})
  assert.deepEqual(wadaPlan(mapped).slots['edm-1'].colors.map(c=>c.key),['blue','orange'])
  assert.doesNotMatch(scriptToText(buildRecipePlan(mapped).script),/At Preset 4\.8\b/)
})
