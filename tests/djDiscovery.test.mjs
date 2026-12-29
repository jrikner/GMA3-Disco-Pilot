import test from 'node:test'
import assert from 'node:assert/strict'
import { createReader } from '../electron/djLink.cjs'
import { buildBeat, buildKeepAlive, buildOnAir } from '../electron/djLinkPackets.cjs'
import { fresh, identity, matchDevice, selectLink } from '../src/djlink/liveDeck.js'
import { validSetup } from '../src/store/compareSetups.js'

const a = '10.0.0.1', b = '10.0.0.2', mac = '1234567890ab', other = 'aa1234567890'
const announce = (number, mac, kind=1) => buildKeepAlive({number, mac, kind})
const beat = (number=1, bpm=120) => buildBeat({number,bpm,beatInBar:1})
function fixture() {
  let state
  const reader = createReader({address:'10.0.0.10',netmask:'255.255.255.0'}, s => { state = s })
  return { send: (bytes,ip,now) => reader.receive(bytes[10]===6?50000:50001,bytes,ip,now),
    at: now => { reader.tick(now); return state } }
}

test('duplicate player numbers never replace a paired player or win automatic timing', () => {
  const {send,at} = fixture()
  send(announce(1,mac),a,0)
  send(beat(),a,100)
  const pair=identity(at(100).live)
  send(announce(1,other),b,150)
  send(beat(1,145),b,210)
  send(beat(),a,450)
  const state=at(500)
  assert.equal(state.devices.length,2)
  assert.equal(state.live,null)
  assert.equal(selectLink(state.devices,pair,null,null,500).live.bpm,120)
  assert.equal(selectLink(state.devices,pair,null,null,1450).live,null)
  assert.equal(selectLink(state.devices.filter(d=>d.address===b),pair,null,null,500).live,null)
})

test('replacing a MAC at one endpoint clears its beat and a paired sender may change IP', () => {
  const {send,at}=fixture()
  send(announce(1,mac),a,0)
  send(beat(),a,100)
  const pair=identity(at(100).live)
  send(announce(1,other),a,250)
  assert.equal(at(250).live,null)
  send(beat(),a,300)
  assert.equal(matchDevice(at(300).devices,pair),null)
  send(announce(1,mac),b,500)
  send(beat(1,130),b,700)
  assert.equal(selectLink(at(700).devices,pair,null,null,700).live.address,b)
})

test('one controller can host two players plus a mixer without usable MACs', () => {
  const {send,at}=fixture()
  for (const n of [1,2,33]) send(announce(n,null,n===33?3:1),a,0)
  send(beat(1),a,110)
  send(beat(2),a,220)
  send(buildOnAir({channels:[true,false,false,false]}),a,330)
  const state=at(330)
  assert.equal(state.devices.length,3)
  const two=identity(state.devices.find(d=>d.number===2))
  assert.equal(two.mac,null)
  assert.equal(state.live.number,1)
  assert.equal(selectLink(state.devices,two,null,null,400).live,null)
  assert.equal(selectLink(state.devices,'audio',null,null,400).live,null)
  send(beat(33),a,500)
  assert.equal(at(500).live.number,1)
})

test('mixer-only traffic yields a device, expires on-air flags independently, never supplies BPM', () => {
  const {send,at}=fixture()
  send(buildOnAir({channels:[true,false,false,false]}),a,0)
  send(beat(33),a,200)
  const mixer=at(200).devices[0]
  assert.equal(mixer.role,'mixer')
  assert.equal(at(200).live,null)
  send(buildOnAir({channels:[false,true,false,false]}),b,400)
  const devices=at(400).devices
  assert.match(selectLink(devices,'auto',null,null,400).blocked,/Pair one/)
  assert.equal(selectLink(devices,'auto',identity(mixer),null,400).channels[0],true)
  assert.equal(at(7000).channels[0],false)
  assert.equal(at(7400).channels,null)
  assert.equal(at(10400).devices.length,0)
})

test('duplicates do not advance the count, expired tempo disappears before discovery expiry', () => {
  const {send,at}=fixture()
  send(beat(),a,100)
  send(beat(),a,102)
  assert.equal(at(202).live.count,1)
  assert.equal(fresh(at(202).live,1100),false)
  assert.equal(at(1100).devices[0].effectiveBpm,null)
  assert.equal(at(1100).live,null)
  send(announce(1,mac,4),b,1300)
  send(beat(),b,1500)
  assert.equal(at(1500).live,null)
})

test('invalid saved setup rows cannot reach comparison or replace the active show', () => {
  const session={fixtureGroups:[{maGroupName:2}]}
  assert.equal(validSetup(session),true)
  for(const key of ['fixtureGroups','avoidColors','emphasizeColors','tonightContexts']) {
    assert.equal(validSetup({...session,[key]:[null]}),false)
  }
})

test('two DJ networks do not share mixer flags or timing and disconnect removes their devices', () => {
  const net1 = {address:'10.0.0.10',netmask:'255.255.255.0'}
  const net2 = {...net1,address:'10.0.1.10'}
  let state
  const reader = createReader([net1,net2], s => { state = s })
  reader.receive(50001,beat(),a,100)
  reader.receive(50001,buildOnAir({channels:[true,false,false,false]}),'10.0.1.3',240)
  assert.equal(state.live,null)
  assert.match(selectLink(state.devices,'auto',null,null,240).blocked,/multiple networks/)
  reader.updateNetworks([net1])
  reader.tick(400)
  assert.equal(state.devices.length,1)
  assert.equal(state.live.address,a)
  reader.updateNetworks([])
  reader.tick(500)
  assert.equal(state.devices.length,0)
  assert.equal(state.live,null)
})

test('R13-02 duplicate players ignore ambiguous mixer guidance even when a paired beat survives',()=>{
  const deck={role:'player',address:a,mac,number:2,at:1,bpm:120,multiplier:1}
  const mixer={role:'mixer',number:33,flagsAt:1,channels:[false,false,false,false]}
  const selected=selectLink([deck,{...deck,address:b,mac:other},mixer],identity(deck),null,null,200)
  assert.deepEqual(selected.conflicts,[2])
  assert.equal(selected.live.address,a)
  assert.equal(selected.live.ambiguous,true)
  assert.equal(selected.channels,null)
})

test('R13-05 software and unknown announcements cannot become tempo sources',()=>{
  for (const kind of [4,0,9]) {
    const {send,at}=fixture()
    send(announce(2,mac,kind),a,0)
    send(beat(2),a,110)
    assert.equal(at(150).live,null)
  }
})
test('BUG-045: a player that gets a new address keeps the tempo at once', () => {
  const {send,at}=fixture()
  send(announce(1,mac),a,0)
  send(beat(),a,100)
  assert.equal(at(100).live.address,a)
  send(announce(1,mac),b,400)
  send(beat(),b,500)
  const state=at(600)
  assert.deepEqual(state.devices.map(d=>d.address),[b])
  assert.equal(state.live.address,b)
})
