import {detectorFrames,expectedDropTimesSec} from '../tests/dropReference.mjs'
import {rehearsalClock} from '../src/engine/rehearsalTrace.js'
import {createLightingEngine} from '../src/engine/lightingEngine.js'
import {buildRecipePlan} from '../src/ma3/showPlan.js'
import assert from 'node:assert/strict'
const clock=rehearsalClock()
const commands=[],events=[],frames=detectorFrames()
const engine=createLightingEngine({...clock,
  send:(command,action)=>commands.push({t:clock.now()/1000,action,command}),
  onEvent:e=>events.push({...e,t:clock.now()/1000})})
const plan=buildRecipePlan({fixtureGroups:[{maGroupName:'Reference',attributes:{dimmer:true,rgb:true,strobe:true,pt:true}}],show:{positionPreset:'2.1'}})
engine.configure({plan,fallbackGenre:'edm'})
engine.start()
for(const {t,frame} of frames){clock.advanceTo(t*1000);engine.onFrame(frame)}
clock.advanceTo(clock.now()+5000)
const actual=events.filter(e=>e.type==='drop' && e.auto).map(e=>e.t)
const manual=events.filter(e=>e.type==='drop' && !e.auto)
const remaining=actual.slice()
const tolerance=1
const matches=expectedDropTimesSec.map(label=>{
  const i=remaining.findIndex(t=>Math.abs(label-t)<=tolerance)
  if(i<0)return {label,missed:true}
  const [t]=remaining.splice(i,1)
  return {label,t,errorMs:Math.round((t-label)*1000)}
})
const missed=matches.filter(m=>m.missed).length
const effects=commands.filter(e=>/^(on|off):(hit|strobe)$/.test(e.action))
console.log(JSON.stringify({detector:'playback · audio frame to lighting engine',tolerance,frames:frames.length,matches,hits:matches.length-missed,missed,falseTriggers:remaining,manual,effects,sections:events.filter(e=>e.type==='sectionChanged').map(({section,t})=>({section,t})),totalCommands:commands.length,commands}))
assert.ok(frames.length>100 && commands.length>0 && expectedDropTimesSec.length>=3)
assert.equal(manual.length,0)
assert.equal(remaining.length,0)
// The labelled drops the section detector is known to miss in this one track. A change either way
// fails: more misses are a regression, fewer mean this number is out of date. Never tune to this track alone.
const KNOWN_MISSED=3
const recall=`Recall ${matches.length-missed} of ${matches.length} labelled drops`
if(missed!==KNOWN_MISSED){console.error(`${recall}. Expected ${KNOWN_MISSED} known misses, found ${missed}.`);process.exit(1)}
console.warn(`${recall}. KNOWN FAILURE: the section detector misses ${missed}.`)
