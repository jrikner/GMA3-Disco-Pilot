import test from 'node:test'
import assert from 'node:assert/strict'
import {buildRecipePlan,parseScriptText,scriptToText} from '../src/ma3/showPlan.js'
import {createOnlyCommands} from '../src/ma3/createOnly.js'
import {expectedRecipes} from '../src/ma3/recipeEvidence.js'
import {splitParts} from '../src/ma3/buildParts.js'
test('64 long group names retain all position routes and fit guarded UDP messages',()=>{
  const fixtureGroups=Array.from({length:64},(_,i)=>({id:String(i),maGroupName:'West balcony wash extended '+i,attributes:{dimmer:true,rgb:true,pt:true,zoom:true}}))
  const plan=buildRecipePlan({fixtureGroups,show:{positionPreset:'2.1, 2.2'}})
  const commands=parseScriptText(scriptToText(plan.script))
  const parts=splitParts(commands).parts
  assert.ok(parts.length>1)
  for(const part of parts){
    const guard=createOnlyCommands('Offline house show',crypto.randomUUID(),{user:'Programming',profile:'Dedicated'})
    for(const c of part.commands) assert.ok(Buffer.byteLength(guard(c))<=1200)
  }
  const positions=expectedRecipes(commands).get(plan.sequences.position)
  assert.equal(positions.length,2)
  positions.forEach((cue,i)=>assert.deepEqual(cue.parts[0].lines,fixtureGroups.map(g=>({
    group:g.maGroupName,preset:'2.'+(i+1),matricks:0
  }))))
})
