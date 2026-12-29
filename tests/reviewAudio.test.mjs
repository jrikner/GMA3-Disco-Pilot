import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
import patch from '../electron/dantePatch.cjs'
import audio from '../electron/danteAudio.cjs'
import {captureFailure} from '../src/audio/capture.js'
import {DANTE_INPUT, checkDanteLevel} from '../src/audio/dante.js'

test('R10-06 64× manual survives Auto activation, 16× Auto adaptation and a complete store restart', async t=>{
  const memory=new Map()
  globalThis.window={localStorage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}}
  t.after(()=>delete globalThis.window)
  const {default:before}=await import('../src/store/appState.js?gain-before')
  before.getState().setAudioDeviceId(DANTE_INPUT)
  before.getState().setAutoInputGain(false)
  before.getState().setInputGain(64)
  before.getState().setAutoInputGain(true)
  assert.equal(before.getState().inputGain,32)
  assert.equal(before.getState().manualInputGain,64)
  before.getState().setInputGain(16)
  const {default:after}=await import('../src/store/appState.js?gain-after')
  assert.equal(after.getState().inputGain,16)
  assert.equal(after.getState().manualInputGain,64)
  after.getState().setAutoInputGain(false)
  assert.equal(after.getState().inputGain,64)
})

const tx={kind:'unicast',address:'192.0.2.1',source:'192.0.2.2',device:'Desk',name:'House',channel:1,channels:2,sampleRate:48000,bits:24,fpp:[8,2],port:4455,dbcp:0x1004}
const rx={kind:'receiver',device:'Stage',address:tx.address,source:'192.0.2.3',rx:1,txLabel:'House',label:'Out 1'}
const route={...tx,receiver:rx}
async function simulate(t,fail=false){
  let label='House', streams=[tx,{...tx,name:'Talk',channel:2},rx]
  const stopped=[],started=[],alerts=[]
  const callback=new Map()
  const scans=[]
  const dependencies={
    './danteMeters.cjs':{},
    './dantePatch.cjs':{...patch,readReceivers:async()=>[],readPatch:async()=>[{rx:1,label:rx.label,txDevice:'Desk',txLabel:label}]},
    './danteDiscovery.cjs':{createDanteDiscovery:()=>({scan:async()=>{scans.push(1);return streams},stop(){}})},
    './danteAudio.cjs':{...audio,interfaces:()=>[tx],createDanteReceiver:({onLevel})=>({
      start:async r=>{started.push(r.channel);onLevel({a:.4,b:0,peak:.4,packets:16,health:'delivered'})},
      stop:async()=>{stopped.push(1);return {confirmed:!fail,reason:fail?'Release failed':'Released',source:tx.source,handle:'123456789abc'}}
    })}
  }
  const module={exports:{}}
  vm.runInNewContext(fs.readFileSync('electron/danteIpc.cjs','utf8'),{module,require:key=>dependencies[key],AbortController,clearTimeout,setTimeout})
  const ipc={},event={sender:{isDestroyed:()=>false,send:(_,id,value)=>callback.get(id)?.(value)}}
  const cleanup=module.exports.registerDante({on(){},handle:(key,handler)=>ipc[key.slice(6)]=(...args)=>handler(event,...args)},()=>true)
  t.after(()=>{cleanup();delete globalThis.window})
  globalThis.window={electronAPI:{
    danteStart:ipc.start,danteStop:ipc.stop,
    onDanteInput:(id,cb)=>{callback.set(id,cb);return ()=>callback.delete(id)}
  },dispatchEvent:event=>alerts.push(event.detail)}
  await ipc.scan('1',tx.address)
  return {scans,ipc,stopped,started,alerts,swap:()=>{streams=[{...tx,name:'Talk'},{...streams[1],name:'House'},rx]},repatch:()=>{label='Talk'},unplug:()=>{const was=streams;streams=[];return ()=>{streams=was}}}
}
test('R10-04 receiver repatched during muted scan discards the obsolete reading',async t=>{
  const s=await simulate(t)
  // Change the patch after acquisition, before starting the measurement timer.
  // A setImmediate can run after a short timer on a busy machine.
  const start=window.electronAPI.danteStart
  window.electronAPI.danteStart=async (...args)=>{
    const result=await start(...args)
    assert.equal(result.success,true)
    assert.equal(s.started.length,1)
    s.repatch()
    return result
  }
  const pending=checkDanteLevel(route,new AbortController().signal,()=>assert.fail('Unverified reading'),20)
  const result=await pending
  assert.equal(s.stopped.length,1)
  assert.match(result.error,/patch changed/i)
  assert.equal(result.peak,0)
})
test('R10-01 saved label swap and receiver change abort before connecting',async t=>{
  const s=await simulate(t)
  s.repatch()
  assert.match((await s.ipc.start('meter-1',route)).error,/patch changed/i)
  s.swap()
  assert.match((await s.ipc.start('analysis',tx)).error,/transmitter/i)
  assert.equal(s.started.length,0)
})
test('a level sweep confirms its device once, a started input always looks again',async t=>{
  const s=await simulate(t)
  const listed=s.scans.length
  for(let i=0;i<5;i++) assert.ok((await s.ipc.start('meter-'+i,tx)).success)
  assert.equal(s.scans.length-listed,1)
  assert.ok((await s.ipc.start('analysis',tx)).success)
  assert.equal(s.scans.length-listed,2)
  s.repatch()
  assert.match((await s.ipc.start('meter-rx',route)).error,/patch changed/i,'the receiver patch is still read every time')
})
test('R10-07 failed cleanup reports the exact stream independently of the muted result',async t=>{
  const s=await simulate(t,true)
  const result=await checkDanteLevel(route,new AbortController().signal,()=>{},5)
  assert.equal(s.stopped.length,1)
  assert.match(result.error,/Release failed/)
  assert.match(s.alerts[0],/192.0.2.2 123456789abc/)
})
test('R10-07 a superseded stream retains its cleanup failure without releasing its replacement',async t=>{
  const s=await simulate(t,true)
  assert.ok((await s.ipc.start('old',tx)).success)
  assert.ok((await s.ipc.start('new',tx)).success)
  const cleanup=await s.ipc.stop('old')
  assert.equal(cleanup.confirmed,false)
  assert.equal(cleanup.handle,'123456789abc')
  assert.equal(await s.ipc.stop('old'),undefined)
  assert.equal(s.stopped.length,1)
  await s.ipc.stop('new')
  assert.equal(s.stopped.length,2)
})
test('BUG-007 an absent transmitter is told apart from a changed one, so a reconnect may wait for it',async t=>{
  const s=await simulate(t)
  const plugIn=s.unplug()
  const gone=await s.ipc.start('analysis',tx)
  assert.equal(gone.missing,true)
  assert.equal(s.started.length,0)
  assert.equal(captureFailure({retry:false,missing:true,message:gone.error}).retry,false,'a first start still stops')
  assert.equal(captureFailure({retry:false,missing:true,message:gone.error},{reconnecting:true}).retry,true)
  plugIn()
  assert.ok((await s.ipc.start('analysis',tx)).success)
  s.swap()
  const changed=await s.ipc.start('analysis',tx)
  assert.equal(changed.missing,undefined)
  assert.equal(captureFailure({retry:false,message:changed.error},{reconnecting:true}).retry,false)
})
