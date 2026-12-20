import {test} from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { verifyModelSet, verifyInventory, verifyByteMap } from '../scripts/candidateProof.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')
const graph=Buffer.from(JSON.stringify({modelTopology:{},weightsManifest:[{paths:['a.bin','b.bin']}]}))
const files={'maest-30s-pw/model.json':graph,'maest-30s-pw/a.bin':Buffer.from('a'),'maest-30s-pw/b.bin':Buffer.from('b')}
const lock=Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(v)]))
test('R12-05 reject missing, renamed, damaged, duplicate and unpinned model shards',()=>{
  const read=k=>files[k]
  assert.equal(verifyModelSet(lock,read),2)
  assert.throws(()=>verifyModelSet(lock,k=>k.endsWith('b.bin')?null:read(k)))
  assert.throws(()=>verifyModelSet(lock,k=>k.endsWith('b.bin')?Buffer.from('x'):read(k)))
  const partial={...lock}
  delete partial['maest-30s-pw/b.bin']
  assert.throws(()=>verifyModelSet(partial,read))
  const duplicate=Buffer.from(graph.toString().replace('b.bin','a.bin'))
  assert.throws(()=>verifyModelSet({...lock,'maest-30s-pw/model.json':sha(duplicate)},k=>k.endsWith('json')?duplicate:read(k)))
})
test('R12-06 R13-06 only pinned build, Java helper and exact inventory pass',()=>{
  assert.doesNotThrow(()=>verifyByteMap(lock,k=>files[k]))
  assert.throws(()=>verifyByteMap(lock,k=>Buffer.from(k)))
  assert.doesNotThrow(()=>verifyInventory(['bridge.jar','x.jar'],['x.jar','bridge.jar']))
  for (const candidate of [['bridge.jar'],['bridge.jar','x.jar','old.jar']]) {
    assert.throws(()=>verifyInventory(['bridge.jar','x.jar'],candidate))
  }
})
