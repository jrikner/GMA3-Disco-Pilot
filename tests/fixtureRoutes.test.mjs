import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPatch, recommend, recommendGroups } from '../src/ma3/recommend.js'
import { buildRecipePlan } from '../src/ma3/showPlan.js'
import { recipeLines, recipeProblem } from '../src/ma3/recipePolicy.js'
import { groupProblem } from '../src/ma3/programGuard.js'
import { rigKey, setupCalibration } from '../src/engine/calibration.js'
import { getFixtureProfile } from '../src/fixtures/gdtfService.js'

const attrs = ['Dimmer','Pan','Tilt','ColorRGB_R','ColorRGB_G','ColorRGB_B']
const member = (sf, fid = sf, ti = 1) => ({sf,fid:String(fid),ti,attrs:ti===1?attrs:['Dimmer'],grid:[0,0,0]})
const dump = () => ({
  show:'Test', pool:'Main', types:[{name:'Wash',mode:'Basic',attrs},{name:'Generic',mode:'1ch',attrs:['Dimmer']}],
  groups:['Rig','Key'].map((name,i)=>({name,no:i+1,n:1,t:[[1,1]],members:[member(i+1)]})),
  color:[],pos:[1,2].map(n=>({no:10+n,name:'Home '+n,m:'Selective',gr:[n],ty:[1],coverage:[[n,'Pan',4],[n,'Tilt',7]]})),
})
const patch = (data, old={}) => buildPatch(recommend(data, old.show, {}, old), {groupNos:[1,2],usePosition:true},old.show)
test('R06-01 minority generic device blocks the whole group',()=>{
  const data=dump()
  Object.assign(data.groups[0],{n:10,t:[[1,9],[2,1]],members:[...Array.from({length:9},(_,i)=>member(i+3)),member(12,12,2)]})
  assert.equal(recommendGroups(data)[0].recommended,false)
  assert.deepEqual(buildRecipePlan(patch(data)).groups,['Key'])
})
test('R06-02 held subfixture blocks overlapping parent',()=>{
  const data=dump()
  data.groups[1].members=[member(3,1)]
  const s=patch(data)
  s.fixtureGroups[1].protected=true
  assert.deepEqual(buildRecipePlan(s).groups,[])
})
test('R06-03 R05-05 clearing Dimmer excludes Base, Hit, dimmer, strobe while preserving colour',()=>{
  const s=patch(dump())
  s.fixtureGroups[0].attributes.dimmer=false
  const p=buildRecipePlan(s)
  assert.equal(recipeProblem(p),'')
  const lines=recipeLines(p.script)
  for(const key of ['base','hit','dimmer','strobe']) for(const cue of Object.values(lines[p.sequences[key]]??{}))
    assert.ok(!cue.some(line=>line.group==='Rig' && line.preset.startsWith('1.')))
  assert.ok(lines[p.sequences.colour][1].some(l=>l.group==='Rig'))
})
test('R06-04 R06-08 repatching same names suspends calibration and verify',()=>{
  const data=dump(), s=patch(data)
  s.calibration={version:1,rig:rigKey(s),points:[null,{size:45,rate:.75,depth:30},null]}
  assert.equal(setupCalibration(JSON.parse(JSON.stringify(s))).points[1].size,45)
  data.groups[0].members=[member(4)]
  assert.ok(groupProblem(buildRecipePlan(s),s,data))
  assert.equal(setupCalibration({...s,...patch(data,s)}),null)
})
test('R06-05 exact mode and separate axes',async()=>{
  const profile={id:'gdtf-share:Demo/Test',modes:[{name:'First',channels:['Tilt','Red','Iris']},{name:'Second',channels:['Pan','Tilt','Zoom']}]}
  assert.equal(await getFixtureProfile(profile,'typo'),null)
  const {capabilities:c}=await getFixtureProfile(profile,'First')
  assert.ok(!c.pt&&!c.rgb&&!c.zoom&&c.iris)
  assert.equal((await getFixtureProfile(profile,'Second')).capabilities.pt,true)
})
test('R05-03 R05-04 reject crossed selective references, no aim means no relative motion',()=>{
  const data=dump(),s=patch(data)
  const good=buildRecipePlan(s)
  assert.equal(groupProblem(good,s,data),'')
  s.show.groupPositions={Rig:'2.12', Key:'2.11'}
  assert.equal(buildRecipePlan(s).script.length,0)
  s.show.groupPositions={Rig:'', Key:''}
  assert.equal(buildRecipePlan(s).sequences.movement,null)
})
test('R01-06 R03-07 iris-only and blue-only do not offer unsupported looks',()=>{
  const p=buildRecipePlan({fixtureGroups:[{maGroupName:'Test',attributes:{dimmer:true,iris:true,colorWheel:true}}],show:{colorMode:'presets',colorPresets:{blue:'4.3'}}})
  assert.deepEqual(p.beams,['pin'])
  assert.equal(p.hasWhite,false)
  assert.ok(p.warnings.some(w=>w.includes('distinct colour')))
  assert.ok(!recipeLines(p.script)[p.sequences.hit][1].some(l=>l.preset==='4.3'))
})
import {denyAll, inspectSource, whiteSource, tickCapability} from '../src/fixtures/routes.js'
test('R06-06 effect correction never grants output, persists only across an identical patch',()=>{
 const data=dump()
 data.groups[0].name='Fire red'
 const s=patch(data)
 const g=s.fixtureGroups[0]
 assert.equal(g.hazard,true)
 g.effect=false
 assert.deepEqual(g.permissions,denyAll())
 assert.ok(!buildRecipePlan(s).routes.dimmer.includes('Fire red'))
 g.permissions.dimmer=true
 assert.ok(buildRecipePlan(s).routes.dimmer.includes('Fire red'))
 const same=patch(data,JSON.parse(JSON.stringify(s)))
 assert.equal(same.fixtureGroups[0].effect,false)
 data.types[0].mode='Second'
 const changed=patch(data,same)
 assert.equal(changed.fixtureGroups[0].reviewRequired,true)
 assert.equal(changed.fixtureGroups[0].effect,undefined)
 assert.ok(!buildRecipePlan(changed).groups.includes('Fire red'))
})
test('R05-01 R05-02 per-group override, none and inherited',()=>{
 const data=dump()
 data.pos.push({...data.pos[0],no:13,name:'Side'})
 const s=patch(data)
 assert.equal(s.show.groupPositions.Rig,'2.11, 2.13')
 assert.deepEqual(buildRecipePlan(s).sourceRefs.Rig,['2.11','2.13'])
 s.show.groupPositions.Rig=''
 assert.equal(buildRecipePlan(s).sourceRefs.Rig,undefined)
 delete s.show.groupPositions.Rig
 s.show.positionPreset='2.11'
 assert.deepEqual(buildRecipePlan(s).sourceRefs.Rig,['2.11'])
})
test('R05-07 recipe references refuse tracking, mixed, direct, command or modified parts',()=>{
 const data=dump()
 const part={part:0,direct:0,timing:'default',cooked:true,command:'',lines:[{group:1,preset:'2.11',matricks:0}]}
 data.seq=[{no:9,tracking:false,recipe:[{cue:6,parts:[part]}]}]
 const g=patch(data).fixtureGroups[0]
 assert.equal(inspectSource(data,9,6,g).preset,'2.11')
 for(const adverse of [{timing:'custom'},{cooked:false},{command:'Go'},{direct:1},{lines:[...part.lines,...part.lines]},{lines:[{...part.lines[0],matricks:5}]}]) {
   data.seq[0].recipe[0].parts=[{...part,...adverse}]
   assert.ok(inspectSource(data,9,6,g).error)
 }
 data.seq[0].recipe[0].parts=[part]
 data.seq[0].tracking=true
 assert.ok(inspectSource(data,9,6,g).error)
})
test('R03-07 actual white needs balanced recorded emitter data',()=>{
 const p={coverage:['R','G','B'].map(k=>[1,'ColorRGB_'+k,100])}
 assert.equal(whiteSource(p),true)
 p.coverage[0][2]=0
 assert.equal(whiteSource(p),false)
})
test('R06-02 independent subfixture IDs, ancestor lists and nested identifiers protect a shared parent',()=>{
 for (const [fid,ancestors] of [['1.2.3',[]],['31',['1','17']]]) {
   const data=dump()
   data.groups[1].members=[{...member(17,fid),ancestors}]
   const s=patch(data)
   s.fixtureGroups[1].protected=true
   assert.deepEqual(buildRecipePlan(s).groups,[])
   const changed=structuredClone(data)
   changed.groups[1].members[0].ancestors=['42']
   assert.ok(groupProblem(buildRecipePlan(s),s,changed))
 }
})
test('R06-02 incomplete protected ancestry blocks unresolved overlaps',()=>{
 const data=dump()
 data.groups[1].members[0].ancestryIncomplete=true
 const s=patch(data)
 s.fixtureGroups[1].protected=true
 assert.deepEqual(buildRecipePlan(s).groups,[])
})
test('R06-03 member masks cannot be bypassed by group capability edits',()=>{
 const data=dump()
 data.groups[0].members[0].attrs=attrs.filter(a=>a!=='Pan')
 const s=patch(data)
 s.fixtureGroups[0].attributes.pt=true
 s.show.groupPositions={Rig:'2.11',Key:'2.12'}
 const plan=buildRecipePlan(s)
 assert.deepEqual(plan.routes.movement,['Key'])
 assert.equal(recipeProblem(plan),'')
})
test('R05-07 refuse unmapped modifiers and invalid channel coverage',()=>{
 const data=dump()
 const part={part:0,direct:0,timing:'default',cooked:true,command:'',lines:[{group:1,preset:'2.11',matricks:0,fade:3}]}
 data.seq=[{no:9,tracking:false,recipe:[{cue:6,parts:[part]}]}]
 const g=patch(data).fixtureGroups[0]
 assert.ok(inspectSource(data,9,6,g).error)
 delete part.lines[0].fade
 data.pos[0].coverage.push([1,'Tilt',null])
 assert.ok(inspectSource(data,9,6,g).error)
})

test('un-ticking and re-ticking Dimmer builds the same light, a blocked group stays blocked, and no light is said clearly',()=>{
  const group={id:'one',maGroupName:'Heads',fixtureType:'Moving head',attributes:{dimmer:true,rgb:true,strobe:true}}
  const plan=g=>buildRecipePlan({fixtureGroups:[g],show:{}})
  const built=g=>Object.entries(plan(g).sequences).filter(([,no])=>no!=null).map(([k])=>k)
  const off=tickCapability(group,'dimmer',false),on=tickCapability(off,'dimmer',true)
  assert.deepEqual(built(on),built(group))
  assert.ok(built(group).includes('dimmer'))
  assert.ok(!built(off).includes('dimmer'))
  assert.match(plan(off).warnings[0],/^No light/)
  assert.ok(!plan(on).warnings.some(w=>/^No light/.test(w)))
  // Setups saved by the old boxes carry the stuck block.
  assert.deepEqual(built(tickCapability({...group,permissions:{dimmer:false}},'dimmer',true)),built(group))
  assert.equal(tickCapability({...group,permissions:denyAll()},'dimmer',true).permissions.dimmer,false)
})
