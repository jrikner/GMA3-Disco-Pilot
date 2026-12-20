import test from 'node:test'
import assert from 'node:assert/strict'
import {programProblem} from '../src/ma3/programGuard.js'
import {buildShowPlan,scriptToText} from '../src/ma3/showPlan.js'

test('protected programming needs an exact read-back build and excludes custom routes',()=>{
  const session={fixtureGroups:[{maGroupName:'Truss',attributes:{pt:true,rgb:true,dimmer:true}},{maGroupName:'Key',hazard:true}]}
  const plan=buildShowPlan(session)
  assert.equal(plan.restricted,true)
  assert.ok(plan.script.length)
  assert.ok(programProblem(plan,session))
  const built={...session,builtAt:1,buildInventory:{protectedScript:scriptToText(plan.script)}}
  assert.equal(programProblem(plan,built),'')
  assert.ok(programProblem(plan,{...built,builtAt:null}))
  assert.ok(programProblem({...plan,script:[]},{...built,buildInventory:{protectedScript:''}}))
  assert.match(programProblem(plan,{...built,actions:{hit:'Go+ Sequence 1'}}),/custom/)
  assert.ok(programProblem(buildShowPlan({...built,show:{seqStart:101}}),built))
  assert.ok(programProblem({...plan,restricted:false},built))
  assert.ok(programProblem({...plan,script:[]},built))
})

import {recommendGroups} from '../src/ma3/recommend.js'
import {groupProblem,verificationTargets} from '../src/ma3/programGuard.js'
const rgb={name:'LED',attrs:['Dimmer','ColorRGB_R','ColorRGB_G','ColorRGB_B']}
const group=(name='Group 3')=>({no:44,name,n:10,t:[[1,10]]})
const dump={groups:[group()],types:[rgb,{name:'Other',attrs:['SafetyChannel']}]}
test('lookalike imported group labels never resolve as the wrong number',()=>{
  for (const name of ['Group 3','Group03','group  03','Group 3.2','GROUP 003','Group 3 ']) {
    assert.equal(recommendGroups({...dump,groups:[group(name)]})[0].maGroupName,'44')
    const plan=buildShowPlan({fixtureGroups:[{id:'ma-44',maGroupName:name,attributes:{rgb:true}}]})
    assert.equal(plan.restricted,true)
    assert.equal(plan.script.length,0)
  }
})
test('protected groups must still be identifiable, complete and free of hazards at verification',()=>{
  const session={fixtureGroups:[{id:'ma-44',maGroupName:'Truss',attributes:{rgb:true,pt:true,dimmer:true}},{maGroupName:'FX',hazard:true}]}
  const plan=buildShowPlan(session)
  assert.equal(groupProblem(plan,session,{...dump,groups:[group('Truss')]}),'')
  assert.equal(groupProblem(plan,session,{...dump,groups:[{...group('Truss'),n:1,t:[[1,1]]}]}),'')
  for(const groups of [[{...group('Truss'),t:[[3,10]]}],[{...group('Truss'),t:[[1,10],[1,0]]}],[],[group('Truss'),group('TRUSS')],[{...group('Truss'),no:54}],
    [{...group('Truss'),t:[[1,9],[2,1]]}],[{...group('Truss'),t:[[1,9]]}]]){
    assert.ok(groupProblem(plan,session,{...dump,groups}))
  }
  assert.ok(verificationTargets(plan).presets.length)
  assert.ok(verificationTargets(plan).matricks.length)
})

test('missing fixture types require a fresh read before protected playback', () => {
  const session = { fixtureGroups: [{ id: 'ma-44', maGroupName: 'Truss', attributes: { rgb: true } }, { maGroupName: 'FX', hazard: true }] }
  const plan = buildShowPlan(session)
  assert.equal(groupProblem(plan, session, { groups: [group('Truss')] }), 'Read fixture groups and types again.')
})
