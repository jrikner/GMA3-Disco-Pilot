import test from 'node:test'
import assert from 'node:assert/strict'
import {automaticEffects} from '../src/dashboard/automaticEffects.js'
test('the operator sees separate automatic permissions and manual controls',()=>{
  const read=(performance={},disabled={},detect=true,layer=true)=>automaticEffects({performance,phase:0},detect,disabled,layer)
  const off={flash:false,strobe:false}
  assert.deepEqual(read({type:'band'}),off)
  assert.deepEqual(read({night:[{effects:false}]}),off)
  assert.deepEqual(read({}, {}, false),off)
  assert.deepEqual(read({type:'dj'}),{flash:true,strobe:true})
  assert.deepEqual(read({noFlash:true}),{flash:false,strobe:true})
  assert.deepEqual(read({noStrobe:true}),{flash:true,strobe:false})
  assert.deepEqual(read({}, {strobe:true}),{flash:true,strobe:false})
  assert.deepEqual(read({}, {},true,false),{flash:true,strobe:false})
})
