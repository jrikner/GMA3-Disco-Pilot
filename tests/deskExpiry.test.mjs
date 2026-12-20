import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { leaseSource } from '../src/ma3/deskExpiry.js'
import { luaChunks } from '../src/ma3/deskRequest.js'
test('desk loses app, expires short hit before steady release, ignores late starts and replaced handles',()=>{
  const source=leaseSource('abc',[1,3,7],'show')
  const chunks=luaChunks(source,'test')
  assert.ok(chunks.every(x=>x.length<1200))
  const run=spawnSync('lua',['-'],{input:`
  local clock=0 local events={} local pending={}
  package.preload.socket=function() return {gettime=function() return clock end} end
  function Timer(f,dt,n) table.insert(pending,{clock+dt,f}) end
  function Cmd(c) table.insert(events,c) return 'OK' end
  local s={Sequences={{},{},{},{},{},{},{}}}
  for _,o in pairs(s.Sequences) do o.HasActivePlayback=function() return false end end
  local current=s function DataPool() return current end
  function Root() return {ManetSocket={Showfile='show'}} end
  local programmer='Normal'
  function Programmer() return {Parent=function() return {Name=programmer} end} end
  function advance(t)
    while #pending>0 do table.sort(pending,function(a,b)return a[1]<b[1]end)
    if pending[1][1]>t then break end local e=table.remove(pending,1) clock=e[1] e[2]() end clock=t end
  local function install() ${source} end
  install()
  local function play(n,t) DPLease.run('abc',n,'On Sequence '..n,t) end
  play(1,0) play(3,0.2) play(7,0)
  s.Sequences[7]={}
  advance(0.21) assert(events[4]=='Off Sequence 3')
  advance(6.6) assert(events[5]=='FaderMaster Sequence 1 At 0 Fade 1')
  play(1,0) assert(#events==5)
  advance(7.2) assert(not pcall(install)) advance(7.6) assert(events[6]=='Off Sequence 1')
  advance(9) install() play(1,0) play(3,0.25) DPLease.stop('abc')
  assert(events[9]=='FaderMaster Sequence 1 At 0 Fade 1' or events[10]=='FaderMaster Sequence 1 At 0 Fade 1')
  advance(11) assert(#events==12)
  install() play(1,0) programmer='Preview' DPLease.stop('abc')
  advance(23) assert(#events==13)
  programmer='Normal' assert(not pcall(install)) advance(23.3)
  assert(events[14]=='FaderMaster Sequence 1 At 0 Fade 1')
  advance(24.4) assert(events[15]=='Off Sequence 1')
  DPLease.check('abc') install() play(1,0)
  current={Sequences={{}}} advance(32)
  assert(#events==16 and not pcall(install))
  current=s advance(33.4)
  assert(events[17]=='FaderMaster Sequence 1 At 0 Fade 1' and events[18]=='Off Sequence 1')
  DPLease.check('abc') install() DPLease.stop('abc')
  current={Sequences={{},{},{},{},{},{},{}}} install()
  `,encoding:'utf8'})
  assert.equal(run.status,0,run.stderr)
})
import {playbackProof,expiry} from '../src/ma3/deskExpiry.js'
test('ownership and dependency proof are checked in the same lease installation, with no free master commands',()=>{
  const inventory={id:'build1',targets:{sequences:[{no:901,content:'f123'}],speedMasters:[],presets:[{no:'4.12',content:'b456'}]},masterBindings:[{no:4,name:'House'}]}
  const proof=playbackProof(inventory,{sequences:{base:901}})
  const source=leaseSource('newLease',[901],'Test',proof)
  assert.ok(luaChunks(source,'test').every(c=>c.length<1200))
  const run=spawnSync('lua',['-'],{input:`
  assert(load([==[${source}]==]))
  local pool={No=1,Sequences={[901]={}}}
  function DataPool() return pool end
  function Root() return {ManetSocket={Showfile='Test'}} end
  function Programmer() return {Parent=function() return {Name='Normal'} end} end
  function HandleToStr() return 'changed' end function GetObject() return {} end
  function GlobalVars() return {} end function GetVar() return 'build1|original|b456' end
  package.preload.socket=function() return {gettime=function() return 0 end} end
  local ok,msg=pcall(function() ${source} end)
  assert(not ok and msg:match('Preset 4.12 ownership changed'),msg)
  assert(not DPLease)
  `,encoding:'utf8'})
  assert.equal(run.status,0,run.stderr)
  assert.throws(()=>expiry.wrap('Master 3.4 At BPM 140'),/lease/)
})
