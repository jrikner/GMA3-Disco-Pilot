import {buildRecipePlan,scriptToText} from '../../src/ma3/showPlan.js'
import {captureInventory,reserveSlots} from '../../src/ma3/buildInventory.js'
import {recipeLines,recipeProblem} from '../../src/ma3/recipePolicy.js'
import {verificationTargets} from '../../src/ma3/programGuard.js'
import assert from 'node:assert/strict'

// Stand-in for a completed local Build. The wizard test builds from scratch.
export function recipeFixture(session,show) {
  const plan=buildRecipePlan(session)
  assert.equal(recipeProblem(plan),'')
  const rows=recipeLines(plan.script)
  const targets=verificationTargets(plan)
  const names=list=>list.map(({no,label})=>({no,name:label}))
  const seq=names(targets.sequences).map(s=>{
    const cues=Object.values(rows[s.no])
    return {...s,cues:cues.length,lines:cues.flat().length,mats:cues.flat().filter(l=>l.matricks).length}
  })
  const dump={
    v:1,show,preview:false,seqRange:[901,1200],seqUsed:seq.map(s=>s.no),seq,
    speed:names(targets.speedMasters).map(m=>({...m,refs:0,fader:50})),
    mat:names(targets.matricks),matSize:1000,presetPools:[1,2,3,4,21],
    presets:names(targets.presets).map(p=>{const [pool,no]=p.no.split('.').map(Number);return {pool,no,name:p.name,d:1,users:[]}}),
    groups:plan.groups.map((name,i)=>({name,no:i+1,n:1,t:[[1,1]]})),
    types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','ColorRGB_R','ColorRGB_G','ColorRGB_B']}],pos:[],color:[],
  }
  const endpoint='127.0.0.1:8000'
  const inventory=captureInventory('test-build',endpoint,dump,targets)
  const storage={}
  reserveSlots({getItem:key=>storage[key],setItem:(key,value)=>{storage[key]=value}},inventory.id,endpoint,show,targets)
  session.buildInventory={...inventory,protectedScript:scriptToText(plan.script)}
  session.builtAt=1
  session.builtLibrary='full'
  return {dump,storage}
}
