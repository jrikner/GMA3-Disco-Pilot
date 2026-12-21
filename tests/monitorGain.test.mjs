import test from 'node:test'
import assert from 'node:assert/strict'
import {clampInputGain,danteGainTarget,loudGainTarget,MIN_INPUT_GAIN} from '../src/audio/inputGain.js'
import {DANTE_INPUT} from '../src/audio/dante.js'
const levels=(peak,rms,interval=500,n=30)=>Array(n).fill({peak,rms,interval})

test('Dante has extended gain while switching to the local input restores the original ceiling',()=>{
  assert.equal(clampInputGain(100,DANTE_INPUT),64)
  assert.equal(clampInputGain(64,'mic'),8)
  assert.equal(clampInputGain(64,null),8)
  assert.equal(clampInputGain(NaN,DANTE_INPUT),1)
})
test('Raw silence, long pauses, dropped packets and low noise never raise auto gain',()=>{
  for(const window of [levels(0,0),levels(0.00005,0.00002),levels(0.1,0.05,0),levels(0.012,0.002,500,10),[...levels(0,0,500,20),...levels(0.01,0.002,500,10)]]){
    assert.equal(danteGainTarget(window,8),8)
  }
})
test('Sustained low audio can raise auto gain in bounded steps and transients cap the boost',()=>{
  assert.equal(danteGainTarget(levels(0.004,0.001),8),16)
  assert.equal(danteGainTarget(levels(0.004,0.001),16),32)
  assert.equal(danteGainTarget(levels(0.004,0.001),32),32)
  assert.equal(danteGainTarget(levels(0.1,0.001),8),8)
  assert.equal(danteGainTarget(levels(0.5,0.08),8),1.3)
})

test('R10-06 Auto caps 64 manual at 32 and freezes on any sparse interval',()=>{
  assert.equal(danteGainTarget([],64),32)
  assert.equal(danteGainTarget(levels(.003,.001),64),32)
  assert.equal(danteGainTarget([...levels(.003,.001),{health:'incomplete',interval:1,rms:.003,peak:.5}],8),8)
})

test('loud Mac audio comes down until it no longer clips, also when listening started that loud',()=>{
  const source=0.6 // peak before the gain
  let gain=4
  for(let i=0;i<4 && source*gain>=0.92;i++) gain=loudGainTarget(source*gain,gain)
  assert.ok(Math.abs(source*gain-0.65)<0.01,gain)
  // The meter may not see above full scale: every step still helps.
  gain=8
  let steps=0
  while(source*gain>=0.92 && steps<9) { gain=loudGainTarget(Math.min(1,source*gain),gain); steps++ }
  assert.ok(steps<=5 && gain>1,steps+' '+gain)
  assert.equal(loudGainTarget(1,MIN_INPUT_GAIN),MIN_INPUT_GAIN)
})
