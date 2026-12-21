import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
import {parsePage,resolvePatch} from '../electron/dantePatch.cjs'
import {frame,subscription} from '../electron/danteMeters.cjs'
import {levelLabel} from '../src/audio/dante.js'

test('RX page keeps receiver number, receiver label, source device and source label distinct',()=>{
  const b=Buffer.alloc(48)
  ;[0x27ff,48,1,0x3000,1,257,1,0,0,32,35,39].forEach((v,i)=>b.writeUInt16BE(v,2*i))
  b.write('23\0QL1\0Out 1\0',32)
  assert.deepEqual(parsePage(b,1),{rows:[{rx:1,label:'Out 1',txDevice:'QL1',txLabel:'23'}],more:false})
  assert.throws(()=>parsePage(b,2))
  assert.throws(()=>parsePage(b.subarray(0,40),1))
  b.writeUInt16BE(10,18)
  assert.throws(()=>parsePage(b,1))
  b.writeUInt16BE(48,18)
  assert.throws(()=>parsePage(b,1))
})
test('RX uses advertised label or alias on the exact interface and device only',()=>{
  const tx={address:'10.0.0.3',name:'House',aliases:['23'],channel:23,device:'QL1'}
  const match=channels=>resolvePatch({address:tx.address},[{txDevice:'QL1',txLabel:'23'}],channels)[0].tx
  assert.equal(match([tx,{...tx,address:'10.1.1.4'},{...tx,device:'Other'}]),tx)
  assert.equal(match([tx,{...tx,channel:8}]),null)
  assert.equal(match([{...tx,aliases:[]}]),null)
  assert.equal(match([{...tx,reason:'Unavailable'}]),null)
})
test('Live TX and RX levels validate identity, counts and silence codes',()=>{
  const id='0001020304050607'
  for(const v of [1,2,3]){
    const b=Buffer.alloc(v===3?34:31)
    b.writeUInt16BE(65535)
    b.writeUInt16BE(b.length,2)
    b.write(id,8,'hex')
    b.write('Audinate',16)
    b[24]=v
    b[v===3?27:25]=2
    b[v===3?29:26]=2
    b.set([1,111,254,255],b.length-4)
    assert.deepEqual(frame(b,id),{tx:[-0,-55],rx:[-Infinity,null]})
    assert.equal(frame(b,id+'00'),undefined)
    b[v===3?29:26]=3
    assert.equal(frame(b,id),undefined)
  }
})
test('Meter release keeps client ID and clears destination',()=>{
  const {message,release}=subscription({address:'10.1.1.2',device:'Stage'},5555)
  assert.equal(message.readUInt16BE(2),message.length)
  assert.equal(message.readUInt16BE(4),1)
  assert.equal(release.readUInt16BE(4),0)
  assert.ok(message.subarray(6,-16).equals(release.subarray(6,-16)))
  assert.ok(release.subarray(-16).equals(Buffer.alloc(16)))
})
test('Monitoring separates missing, digital silence and weak audio',()=>{
  assert.equal(levelLabel({packets:10,interval:0}),'No packets')
  assert.equal(levelLabel({packets:10,peak:0}),'Digital silence')
  assert.equal(levelLabel({packets:10,peak:0.00002}),'Near noise floor')
  assert.equal(levelLabel({packets:10,peak:0.001}),'Very quiet')
})
test('Playback trim and limiter apply to rendered samples only',()=>{
  let Output,report
  vm.runInNewContext(fs.readFileSync('public/worklets/dante-input.js','utf8'),{
    sampleRate:48000,AudioWorkletProcessor:class{port={postMessage:s=>{report=s}}},
    registerProcessor:(name,cls)=>{if(name==='dante-monitor-output')Output=cls},
  })
  const node=new Output()
  const samples=new Float32Array(4800).fill(0.5)
  const output=new Float32Array(4800)
  node.port.onmessage({data:42})
  node.process([[samples]],[[output]])
  assert.ok(samples.every(x=>x===0.5))
  assert.ok(output.every(x=>Math.abs(x)<0.791))
  assert.ok(report.limited && report.peak>0.78 && report.rms>0.75)
  samples.fill(0)
  node.process([[samples]],[[output]])
  assert.equal(report.peak,0)
})

test('Muted checks release exactly their own stream on timeout and cancellation',async()=>{
  const {checkDanteLevel}=await import('../src/audio/dante.js')
  let pending, stopped, detached
  globalThis.window={electronAPI:{
    onDanteInput(id,cb){pending=id;cb({level:{a:0.1,b:0,peak:0.1,packets:25}});return ()=>{detached=id}},
    async danteStart(id){assert.equal(id,pending);return {success:true}},
    async danteStop(id){stopped=id},
  }}
  try {
    for(const cancel of [true,false]){
      const job=new AbortController()
      const check=checkDanteLevel({},job.signal,()=>{},5)
      if(cancel)job.abort()
      const result=await check
      assert.equal(result.error,cancel?'Cancelled':undefined)
      assert.equal(result.packets,25)
      assert.match(pending,/^meter-/)
      assert.equal(detached,pending)
      assert.equal(stopped,pending)
    }
  } finally {delete globalThis.window}
})
test('BUG-046: a lost patch request is asked once more', async () => {
  const { readPatch } = await import('../electron/dantePatch.cjs')
  const { EventEmitter } = await import('node:events')
  const reply=Buffer.alloc(48)
  ;[0x27ff,48,1,0x3000,1,257,1,0,0,32,35,39].forEach((v,i)=>reply.writeUInt16BE(v,2*i))
  reply.write('23\0QL1\0Out 1\0',32)
  let asked=0
  const socket=Object.assign(new EventEmitter(),{
    bind:(_,__,cb)=>cb(), close(){},
    send(){ if(++asked===2)setImmediate(()=>socket.emit('message',reply,{address:'10.0.0.9',port:4440})) },
  })
  const rows=await readPatch({address:'10.0.0.3',source:'10.0.0.9'},undefined,()=>socket)
  assert.equal(asked,2)
  assert.equal(rows[0].txLabel,'23')
})
