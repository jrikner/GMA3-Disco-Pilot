import test from 'node:test'
import assert from 'node:assert/strict'
import { runLease } from './deskHarness.mjs'
import { contentLua } from '../src/ma3/reader.js'

const proof = `hashes=0 cost=0
  local function content(o,rest) hashes=hashes+1 for i=1,cost do spend(0.001) rest() end return o.digest or 'ok' end
  for _,n in ipairs({1,3,7}) do digests[n]='ok' end`

test('a live command never reads the sequence contents; the slow check still catches an edit', () => {
  runLease(`
    hashes=0
    for i=1,50 do play(1) DPLease.run('abc',7,'Goto Sequence 7 Cue 1',0) end
    assert(hashes==0,'hashed on a command')
    for i=1,4 do advance(now+3) DPLease.renew('abc') end
    assert(hashes>=6 and hashes<=13,hashes)
    assert(count('^FaderMaster Sequence 1 At 0')==0)
    pool.Sequences[7].digest='edited'
    for i=1,3 do pcall(DPLease.renew,'abc') advance(now+2) end
    assert(at('FaderMaster Sequence 1 At 0 Fade 1'),'an edit must release')`, { proof })
})

test('a slow content read is spread over timer slices and cannot hold back a strobe Off', () => {
  runLease(`
    cost=400
    longest=0 local slice=0
    function spend(d) now=now+d end
    local real=advance
    play(1) DPLease.renew('abc') advance(now+1.2) play(3,0.5) local start=now
    advance(now+1.5)
    local off=at('Off Sequence 3')
    assert(off and off-start<0.56,'late by '..tostring(off and off-start-0.5))`, { proof })
})

test('the digest is the same with and without resting', () => {
  runLease(`
    ${contentLua}
    local rests=0
    local child={GetClass=function() return 'Cue' end,PropertyCount=function() return 2 end,PropertyName=function(_,i) return 'P'..i end,Get=function(_,k) return {k,1.5,{a=2}} end,Children=function() return {} end}
    local top={GetClass=function() return 'Sequence' end,PropertyCount=function() return 1 end,PropertyName=function() return 'Name' end,Get=function() return 'DP' end,Children=function() return {child,child} end}
    assert(content(top)==content(top,function() rests=rests+1 end)) assert(rests==5,rests)`)
  assert.ok(true)
})
