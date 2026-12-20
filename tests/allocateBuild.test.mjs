import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { allocateBuild } from '../src/ma3/allocateBuild.js'
import { createOnlyCommands } from '../src/ma3/createOnly.js'
import { buildRecipePlan, scriptToText, parseScriptText } from '../src/ma3/showPlan.js'
import { checkTargets, scriptProblems } from '../src/ma3/clobber.js'
import { verificationTargets, programProblem } from '../src/ma3/programGuard.js'
import { recipeLines, recipeProblem } from '../src/ma3/recipePolicy.js'
import { readerSource } from '../src/ma3/reader.js'
import { splitParts } from '../src/ma3/buildParts.js'

const setup = {
  fixtureGroups: [{id:'ma-2', maGroupName:'Aura', attributes:{rgb:true,pt:true,dimmer:true}}],
  show: {seqStart:970, positionPreset:'2.1', library:'compact', beatSpeedMaster:12, moveSpeedMaster:13},
}
const empty = {
  show:'Practice', preview:false, seqRange:[901,1200], seq:[], seqUsed:[], mat:[], matSize:9999,
  presets:[], presetPools:[1,2,4,21], color:[], pos:[{no:1,name:'Focus'}],
  groups:[{no:2,name:'Aura',n:8,t:[[1,8]]}], types:[{name:'Wash',attrs:['Dimmer','Pan','Tilt','ColorRGB_R']}],
  speed:Array.from({length:16},(_,i)=>({no:i+1,name:'Speed'+(i+1),fader:50,refs:0})),
}

test('an empty console pool has capacity, and occupied compact MAtricks move to the next vacant slots', () => {
  assert.match(readerSource(), /pool:MaxCount\(\)/)
  const initial=allocateBuild(setup,empty)
  assert.deepEqual(initial.moves,[])
  const taken={...empty,mat:initial.targets.matricks.map(t=>({no:t.no,name:t.label}))}
  const moved=allocateBuild(setup,taken)
  assert.deepEqual(moved.targets.matricks.map(m=>m.no),[972,975,976,977])
  assert.deepEqual(moved.targets.sequences.map(s=>s.no),initial.targets.sequences.map(s=>s.no))
  assert.deepEqual(moved.targets.presets,initial.targets.presets)
  const next={...setup,show:{...setup.show,...moved.changes}}
  const plan=buildRecipePlan(next)
  assert.equal(recipeProblem(plan),'')
  const cues=recipeLines(plan.script)[plan.sequences.movement]
  assert.deepEqual([101,102,104,105].map(n=>cues[n][0].matricks),[972,975,976,977])
  assert.deepEqual(allocateBuild(next,taken).moves,[])
  assert.equal(checkTargets(taken,initial.targets).status,'failed')
  assert.equal(moved.result.status,'passed')
})

test('switching a checked Compact build at 917 to Full never stores MAtricks 919 twice', () => {
  const compact = { ...setup, show: { ...setup.show, seqStart:917 } }
  const taken = { ...empty, mat: [917,918,920,921].map(no=>({no,name:'In use'})) }
  const previous = allocateBuild(compact, taken).changes
  assert.equal(previous.matricksSlots.spread, 919)
  const next = { ...setup, show: { ...compact.show, ...previous, library:'full' } }
  const plan = buildRecipePlan(next)
  assert.equal(recipeProblem(plan),'')
  assert.equal(new Set(Object.values(plan.matricks)).size,9)
  assert.equal(plan.matricks.spread,919)
  const checked = allocateBuild(next,taken)
  assert.equal(checked.result.status,'passed')
  const regenerated = buildRecipePlan({ ...next, show: { ...next.show, ...checked.changes } })
  assert.equal(recipeProblem(regenerated),'')
  assert.deepEqual(verificationTargets(regenerated),checked.targets)
})

test('preserves free requested slots and relocates old DP labels, occupied presets and active masters',()=>{
  const desk={...empty,seq:[{no:970,name:'DP Colour'}],seqUsed:[970],
    presets:[{pool:4,no:985,name:'DP RGB 0/0/0 mix'}],
    speed:empty.speed.map(m=>m.no===12?{...m,name:'DP Beat'}:m)}
  const moved=allocateBuild(setup,desk)
  assert.equal(moved.result.status,'passed')
  assert.equal(moved.changes.seqStart,971)
  assert.equal(moved.changes.presetStarts[4],986)
  assert.equal(moved.changes.presetStarts[1],970)
  assert.equal(moved.changes.moveSpeedMaster,13)
  assert.equal(moved.changes.beatSpeedMaster,14)
  assert.equal(checkTargets({...desk,mat:[{no:970,name:'DP MAtricks Phase spread'}]},moved.targets).status,'failed')
})

test('missing data, exhausted capacity and Preview never release a build',()=>{
  for (const change of [{preview:true},{matSize:0},{matSize:973},{mat:undefined},{speed:[]},{seqRange:[901,976]},{presetPools:[]}]){
    const tryPlan=()=>allocateBuild(setup,{...empty,...change})
    assert.throws(tryPlan)
  }
})
test('new scripts never overwrite, older signed recipe records remain comparable for playback only',()=>{
  const plan=buildRecipePlan(setup)
  const text=scriptToText(plan.script)
  assert.doesNotMatch(text,/\/Overwrite/i)
  const legacy=text.replace(/^(Store (?:Sequence \d+ Cue \d+|MAtricks \d+|Preset \d+\.\d+ \/(?:Global|Universal)))/gm,'$1 /Overwrite')
  assert.ok(scriptProblems(parseScriptText(legacy)).length)
  const record=protectedScript=>({builtAt:1,buildInventory:{protectedScript}})
  assert.equal(programProblem(plan,record(legacy)),'')
  assert.ok(programProblem(plan,record(legacy.replace('Aura','Other'))))
})
const lua = !spawnSync('lua',['-v']).error
test('destination guards refuse races, including same-name replacements and late cues', {skip:!lua}, () => {
  const commands=['Store MAtricks 970','Label MAtricks 970 "DP Test"','Store Sequence 972 Cue 1','Label Sequence 972 "DP Name"','Store Sequence 972 Cue 2']
  const wire=commands.map(createOnlyCommands('Practice','local-test')).map(c=>c.slice(5,-1))
  const script=`
local d={MAtricks={},Sequences={}}
function DataPool() return d end
function Programmer() return {Parent=function()return {Name='Preview'} end} end
function Root()return {ManetSocket={Showfile='Practice'}} end
local cues={}
function ObjectList(q)return {cues[q]} end
local writes={}
function Cmd(c)
  table.insert(writes,c)
  if c=='Store MAtricks 970' then d.MAtricks[970]={} end
  if c=='Store Sequence 972 Cue 1' then d.Sequences[972]={} end
  if c:match('^Store Sequence') then cues[c:sub(7)]={} end
  return 'OK'
end
local steps={${wire.map(c=>'function() '+c+' end').join(',')}}
d.MAtricks[970]={Name='DP Test'}
assert(not pcall(steps[1]) and not pcall(steps[2]) and #writes==0)
d.MAtricks[970]=nil
steps[1]()
d.MAtricks[970]={Name='DP Test'}
assert(not pcall(steps[2]) and #writes==1)
d.MAtricks[970]=nil
for i=1,4 do steps[i]() end
assert(writes[3]=='Label MAtricks 970 "DP Test"')
cues['Sequence 972 Cue 2']={}
assert(not pcall(steps[5]) and #writes==5)
`
  execFileSync('lua',['-'],{input:script})
})
test('all generated guard commands fit on the OSC command line and compile on the desk Lua grammar', {skip:!lua},()=>{
  const commands=parseScriptText(scriptToText(buildRecipePlan(setup).script))
  const protect=createOnlyCommands("Event's 2", 'example')
  const luaLines=splitParts(commands).parts.flatMap(p=>p.commands.map(protect)).filter(c=>c.startsWith('Lua "'))
  assert.ok(luaLines.length>200)
  assert.ok(luaLines.every(c=>!c.slice(5,-1).includes('"')&&c.length<1200))
  execFileSync('lua',['-'],{input:luaLines.map(c=>'assert(load([==['+c.slice(5,-1)+']==]))').join('\n')})
})
