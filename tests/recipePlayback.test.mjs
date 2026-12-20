import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecipePlan,buildShowPlan } from '../src/ma3/showPlan.js'
import { recipePlayback } from '../src/ma3/recipePlayback.js'
import { programProblem } from '../src/ma3/programGuard.js'
import { rehearsalTrace } from '../src/engine/rehearsalTrace.js'

const session={ fixtureGroups:[{maGroupName:'Truss',attributes:{rgb:true,pt:true,dimmer:true,zoom:true}}],show:{looks:'cues',positionPreset:'2.1, 2.2'} }
test('old shows cannot use direct cue playback, arbitrary commands or an unbuilt recipe',()=>{
  const direct=buildShowPlan(session)
  assert.equal(direct.mode,'layers')
  assert.ok(programProblem(direct,session))
  assert.equal(recipePlayback({...direct,mode:'cues'})('On Sequence 902','on:base'),false)
  const plan=buildRecipePlan(session)
  assert.equal(plan.mode,'layers')
  assert.ok(programProblem(plan,session))
  const allowed=recipePlayback(plan)
  assert.equal(allowed('On Sequence 902','on:base'),true)
  assert.equal(allowed('On Sequence 908','on:hit'),true)
  for(const cmd of ['On Sequence 908','Goto Sequence 907 Cue 1','FaderMaster Sequence 908 At 100',
    'Group 1 At 100','At Preset 1.901','Goto Sequence 901 Cue 99999','On Sequence 999',
    'On Sequence 902; Go+ Sequence 7','Master 3.16 At BPM 128','FaderTemp Sequence 901 At 50',
    'Off Sequence 908\nOn Sequence 908','Store Sequence 901 Cue 1']) assert.equal(allowed(cmd,'custom'),false,cmd)
})
test('every layered dispatch uses a compiled recipe or its playback controls',()=>{
  for(const library of ['compact','full']) {
    const plan=buildRecipePlan({...session,show:{...session.show,library}})
    const allowed=recipePlayback(plan)
    const {dispatched}=rehearsalTrace({plan})
    assert.ok(dispatched.length>20)
    for(const {command,action} of dispatched) assert.ok(allowed(command,action),action+' '+command)
  }
})
test('the optional layout can post status but cannot use its display channel for commands',async()=>{
  const {statusCommand,tileStates}=await import('../src/ma3/liveLayout.js')
  const allow=recipePlayback(buildRecipePlan(session))
  const status=statusCommand(tileStates({bpm:128,genre:'rock',running:true}),[],{full:true,host:'127.0.0.1'})
  assert.ok(!allow(status,'layout'))
  const {panel}=await import('../src/ma3/layoutProtocol.js')
  assert.ok(allow(panel('a'.repeat(32),'hello '+'b'.repeat(32)+' 127.0.0.1 9124'),'layout'))
  assert.ok(!allow(status,'custom'))
  for(const cmd of ['Plugin DiscoPilot "build 1 11 3"',status+'; On Sequence 908','Plugin DiscoPilot "s 1.1." On Sequence 908 "'])assert.ok(!allow(cmd,'layout'))
})
