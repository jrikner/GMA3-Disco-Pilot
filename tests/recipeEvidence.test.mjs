import test from 'node:test'
import assert from 'node:assert/strict'
import { scriptSegments, segmentComplete, verifyPart } from '../src/ma3/buildParts.js'
import { scriptTargets } from '../src/ma3/clobber.js'
import { captureInventory, inventoryProblems, inventoryRemoval } from '../src/ma3/buildInventory.js'
import { allocateBuild } from '../src/ma3/allocateBuild.js'
import { buildRecipePlan, scriptToText } from '../src/ma3/showPlan.js'
import { createOnlyCommands } from '../src/ma3/createOnly.js'

const commands=['Preview On','EditRecipe','ClearSelection','Reset Selection MAtricks','Group "Key"','At Preset 4.1','Store Sequence 901 Cue 2','Label Sequence 901 "DP Colour"','EditRecipe','Preview Off']
const part={commands,segments:scriptSegments(commands).segments}
const targets=scriptTargets(commands)
const seq={content:'abc',no:901,name:'DP Colour',cues:1,mats:0,lines:1,tracking:false,priority:'LTP',restart:'First Cue',overridden:'No',recipe:[{cue:2,parts:[{part:0,direct:0,command:'',timing:'default',cooked:true,lines:[{group:2,preset:'4.1',matricks:0}]}]}]}
const dump={preview:false,show:'Test',seqRange:[901,1200],seq:[seq],seqUsed:[901],groups:[{no:2,name:'Key'}],color:[{no:1,name:'blue'}]}
for (const [name,mutate] of Object.entries({
  surplus:s=>s.cues++, changed:s=>s.recipe[0].parts[0].lines[0].preset='4.2',
  modifier:s=>s.recipe[0].parts[0].lines[0].matricks=9,
  group:s=>s.recipe[0].parts[0].lines[0].group=3,
  timing:s=>s.recipe[0].parts[0].timing='timeout',
  missingCook:s=>delete s.recipe[0].parts[0].cooked,
  failedCook:s=>s.recipe[0].parts[0].cooked=false,
  restart:s=>s.restart='Current Cue', overridden:s=>s.overridden='Yes',
  priority:s=>s.priority='HTP',
  unexpected:s=>s.recipe[0].parts[0].delay=1,
  foreign:s=>s.recipe[0].parts[0].command='Go+', direct:s=>s.recipe[0].parts[0].direct++,
  number:s=>s.recipe[0].cue=1, part:s=>s.recipe[0].parts[0].part=1,
  unreadable:s=>delete s.recipe, tracking:s=>s.tracking=true,
})) test('recipe evidence before and after first capture rejects '+name,()=>{
  const saved=captureInventory('a','desk',dump,targets)
  assert.deepEqual(inventoryProblems(saved,'desk',dump,targets),[])
  const edited=structuredClone(dump)
  mutate(edited.seq[0])
  assert.equal(segmentComplete(part.segments[0],dump),true)
  assert.equal(segmentComplete(part.segments[0],edited),false)
  assert.ok(verifyPart(part,dump,edited).length)
  assert.throws(()=>captureInventory('b','desk',edited,targets),/Sequence 901/i)
  assert.ok(inventoryProblems(saved,'desk',edited,targets).length)
  assert.deepEqual(inventoryRemoval(saved,'desk',edited),[])
})
test('every command inside Preview has an atomic guard',()=>{
  const guard=createOnlyCommands('Test','build')
  for (const command of ['ClearSelection','Group 2','EditRecipe','At Preset 4.1','Reset Selection MAtricks','Off Group 2']) assert.match(guard(command),/Programmer\(\).*Preview.*Cmd\(/)
})
test('active allocation skips only occupied numbers and respects operator masters',()=>{
  const session={fixtureGroups:[{id:'ma-2',maGroupName:'Key',attributes:{dimmer:true}}],show:{buildPhasers:false,beatSpeedMaster:7,moveSpeedMaster:8,masterBindings:{beat:{no:7,name:'House'},move:{no:8,name:'Move'}}}}
  const desk={...dump,seq:[{no:902,name:'Busy'}],seqUsed:[902],presets:[],presetPools:[1,2,4,21],
    groups:[{no:2,name:'Key',n:1,t:[[1,1]]}],types:[{name:'Lamp',attrs:['Dimmer']}],
    speed:[{no:7,name:'House',refs:6,fader:12},{no:8,name:'Move',refs:9,fader:80},...([1,2].map(no=>({no,name:'Speed'+no,refs:0,fader:50})))]}
  const moved=allocateBuild(session,desk)
  const plan=buildRecipePlan({...session,show:{...session.show,...moved.changes}})
  assert.deepEqual(plan.speedMasters,{beat:7,move:8})
  assert.deepEqual(moved.targets.sequences.map(x=>x.no),[901,903])
  assert.doesNotMatch(scriptToText(plan.script),/Label Master/)
  assert.throws(()=>allocateBuild(session,{...desk,speed:desk.speed.slice(1)}),/master 7/i)
})
