import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustmentRange, calibratedValue, normalizeCalibration, referenceValues, rigKey, setupCalibration } from '../src/engine/calibration.js'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { compareSetups } from '../src/store/compareSetups.js'
import { directions } from '../src/engine/direction.js'

const setup = { show:{positionPreset:'2.1'}, fixtureGroups: [{ maGroupName: 'Heads', fixtureType: 'Spot', attributes: { rgb:true, pt:true } }] }
const groove = { size: 45, rate: .75, depth: 30 }
const trained = { version: 1, rig: rigKey(setup), points: [null, groove, null] }
const saved = { ...setup, calibration: trained }

function rig(session = saved) {
  const commands = []
  const engine = createLightingEngine({
    now: () => 1000, random: () => .1, createSections: () => ({ update: f => f }),
    send: (cmd, action) => commands.push({cmd, action}),
    setTimer: () => null, clearTimer() {},
  })
  const plan = buildShowPlan(session)
  engine.configure({plan, fallbackGenre:'edm'})
  engine.setCalibration(setupCalibration(session))
  engine.start()
  const frame = (section = 'verse', buildProgress = 0) => {
    engine.onFrame({bpm:120,confidence:1,section,buildProgress,dropConfirmed:section === 'drop'})
    return engine.getState().layers
  }
  return { engine, frame, commands, plan }
}

test('teaching one reference predicts the rest without mutating defaults', () => {
  assert.deepEqual(referenceValues(trained.points,0),{size:30,rate:.375,depth:20})
  assert.deepEqual(referenceValues(trained.points,1),groove)
  assert.deepEqual(referenceValues(trained.points,2),{size:100,rate:2,depth:100})
  assert.equal(calibratedValue(trained.points,'size',80),73)
  assert.equal(calibratedValue(trained.points,'rate',0),0)
  assert.deepEqual(adjustmentRange(trained.points,0,'size'), [1,45])
  assert.deepEqual(adjustmentRange(trained.points,2,'rate'), [.75,4])
  assert.deepEqual(referenceValues(null,1), {size:60, rate:1, depth:60})
  for (const point of [{size:1,rate:.125,depth:1},{size:100,rate:4,depth:100}]) {
    const points = [null,null,point]
    assert(normalizeCalibration({...trained,points:points.map((_,i)=>referenceValues(points,i))}))
  }
})

test('old, corrupt and mismatched setups remain uncalibrated', () => {
  assert.equal(setupCalibration(setup), null)
  for (const bad of [{version:2}, {points:[groove]}, {points:[null,null,null]},
    {points:[groove,{...groove,size:20},null]}, ...[0,5,Infinity,NaN,'2'].map(rate=>({points:[null,{...groove,rate},null]}))]) {
    assert.equal(normalizeCalibration({...trained,...bad}),null)
  }
  const recovered = setupCalibration(JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(recovered,trained)
  assert(Object.isFrozen(recovered.points[1]))
  assert.equal(setupCalibration({...saved,fixtureGroups:[]}),null)
  assert.equal(setupCalibration({...saved,buildInventory:{show:'Other'}}),null)
  assert.match(compareSetups(setup,saved)[0][2], /Groove 45% .*0.75× .*30%/)
  assert.deepEqual(buildShowPlan(saved).script,buildShowPlan(setup).script)
})

test('levels and movement rate go through the existing masters, independent of tempo and strobe', () => {
  const {engine,frame,commands} = rig()
  const look = frame()
  assert.equal(look.movement.size,30)
  assert.equal(look.dimmer.intensity,20)
  assert.equal(look.movement.rate,.375)
  assert.equal(look.dimmer.rate,.5)
  assert(commands.some(c=>c.cmd.startsWith('FaderTemp Sequence 904 At 30 ')))
  assert(commands.some(c=>c.cmd.startsWith('FaderMaster Sequence 905 At 20 ')))
  assert(commands.some(c=>c.cmd==='Master 3.2 At BPM 11.3'))
  assert(commands.some(c=>c.cmd==='Master 3.1 At BPM 60'))
  commands.length=0
  for (let i=0;i<30;i++) frame()
  assert.deepEqual(commands,[])
  engine.setManualBpm(160)
  assert(commands.some(c=>c.cmd==='Master 3.2 At BPM 15'))
  assert.equal(engine.getState().bpm,160)
  assert.equal(frame('build',.5).movement.size,73)
  assert(!commands.some(c=>['on:hit','on:strobe'].includes(c.action)))
  engine.stop()
})

test('locks, holds, silence, limits and resets still take precedence over learned levels', () => {
  const {engine,frame,commands} = rig()
  frame()
  engine.setPerformance({locks:{movement:true}})
  engine.setCalibration(null)
  assert.equal(frame().movement.size,30)
  assert.equal(frame().dimmer.intensity,40)
  engine.setPerformance({locks:{movement:false}})
  assert.equal(frame().movement.size,40)
  engine.setHold(true)
  engine.setCalibration(trained)
  assert.equal(frame().movement.size,40)
  engine.setHold(false)
  assert.equal(frame().movement.size,30)
  engine.setPerformance({direction:directions[1],type:'band'})
  const build = frame('build',1)
  assert.equal(build.movement.size,25)
  assert.equal(build.movement.rate,.5)
  assert.equal(frame('breakdown').movement,null)
  assert.equal(frame('breakdown').dimmer.intensity,40)
  engine.setDisabled('movement',true)
  frame()
  assert.equal(engine.getState().active.movement,false)
  engine.setBlackout(true)
  commands.length = 0
  engine.setCalibration(null)
  engine.setCalibration(trained)
  assert.deepEqual(commands,[])
  engine.stop()
})

test('unsupported layers keep original rates and replacing the plan clears calibration', () => {
  const {engine,frame} = rig({...saved,show:{buildPhasers:false}})
  assert.equal(frame().movement.rate,.5)
  engine.configure({plan:buildShowPlan(setup)})
  assert.equal(frame().movement.size,40)
  engine.setCalibration(trained)
  assert.equal(frame().movement.size,30)
  engine.configure({plan:buildShowPlan(setup)})
  assert.equal(frame().movement.size,40)
  engine.stop()
})
