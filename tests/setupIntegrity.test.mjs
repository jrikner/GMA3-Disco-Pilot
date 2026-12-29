import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSetups, validSetup } from '../src/store/compareSetups.js'

const setup={name:'House',fixtureGroups:[{id:'one',maGroupName:'One',attributes:{dimmer:true}}],show:{colorPresets:{blue:'4.1'}}}
const seed = state => JSON.stringify({state:{session:setup,...state},version:3})
async function load(initial) {
  const values = new Map([['disco-pilot',initial]])
  const localStorage = { getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v) }
  globalThis.window={localStorage}
  const mod=await import('../src/store/appState.js?case='+crypto.randomUUID())
  return {values,localStorage,store:mod.default,state:mod.default.getState(),mod}
}

test('quarantines truncated, future and structurally damaged autosaves on navigation',async()=>{
  for (const raw of ['{',JSON.stringify({version:4,state:{session:setup}}),seed({session:{fixtureGroups:[null]}})]) {
    const {state,values,mod}=await load(raw)
    state.setScreen('wizard')
    state.updateSession({name:'Other'})
    assert.equal(values.get('disco-pilot'),raw)
    assert.equal(mod.getSaveStatus().readOnly,true)
  }
})
test('restores durable settings only, never persisted live control',async()=>{
  const {state}=await load(seed({osc:{host:'desk',port:8000,ready:true,reachable:true},screen:'dashboard',overrides:{blackout:true},live:{isCapturing:true}}))
  assert.equal(state.osc.ready,false)
  assert.equal(state.osc.host,'desk')
  assert.equal(state.screen,'home')
  assert.equal(state.live.isCapturing,false)
  assert.equal(state.overrides.blackout,false)
})
test('quota preserves last good save, meter stays usable, retry restores current draft',async()=>{
  const raw=seed({})
  const {state,values,localStorage,mod}=await load(raw)
  const set=localStorage.setItem
  localStorage.setItem=()=>{throw Error('quota')}
  state.updateSession({name:'Other'})
  state.updateLive({bpm:121})
  assert.equal(values.get('disco-pilot'),raw)
  assert.match(mod.getSaveStatus().error,/quota/)
  localStorage.setItem=set
  mod.retrySave()
  assert.equal(JSON.parse(values.get('disco-pilot')).state.session.name,'Other')
})
test('same-count routing and legacy build state changes expose values without raw commands',()=>{
  const changes=compareSetups(setup,{...setup,actions:{a:'SECRET'},builtAt:1,show:{colorPresets:{blue:'4.2'}}})
  assert.match(JSON.stringify(changes),/4\.1.*4\.2/)
  assert.doesNotMatch(JSON.stringify(changes),/SECRET/)
  assert.ok(changes.length>=3)
})
test('malformed group, palette, destination and performance copies are blocked',()=>{
  for(const delta of [{fixtureGroups:[...setup.fixtureGroups,...setup.fixtureGroups]}, {fixtureGroups:[{maGroupName:'Key',attributes:42}]},{show:{colorPresets:{red:[]}}},{show:{seqStart:0}},{performance:{night:[null]}}]) assert.equal(validSetup({...setup,...delta}),false)
})

import {readProfile} from '../src/store/validateSetup.js'
test('named current rows need real capabilities, legacy groups stay held and typed Frost reopens',()=>{
  const read=(attributes,version=3,liveLayoutNumber=0)=>readProfile({version,session:{fixtureGroups:[{maGroupName:'One',attributes}],show:{liveLayoutNumber}}})
  for (const bad of [undefined,{}, {note:true},{frostOpen:{low:true,set:1}}]) assert.throws(()=>read(bad),/Missing fixture/)
  assert.equal(read(undefined,2).fixtureGroups[0].reviewRequired,true)
  for(const frostOpen of [null,{set:1,low:false}]) assert.ok(read({dimmer:true,frostOpen}))
  assert.throws(()=>read({dimmer:true},3,1.5),/Invalid layout/)
})
test('BUG-047: damaged member fields are refused, and every member read from a desk is accepted', async () => {
  const { readProfile } = await import('../src/store/validateSetup.js')
  const good = { fid: '101', sf: 101, grid: [0,0,0], ti: 1, type: 'Wash', mode: 'Mode 1', attrs: ['Dimmer'], reason: '', unknown: false, effect: false,
    capabilities: { dimmer: true, frostOpen: { set: 2, low: true } } }
  const setup = (member, group = {}) => ({ version: 3, session: { name: 'x', fixtureGroups: [{ id: 'a', maGroupName: 'Wash', fixtureType: 'Wash',
    attributes: { dimmer: true }, evidence: { show: 's', pool: 1, no: 1, count: 1, members: [member] }, ...group }] } })
  assert.equal(readProfile(setup(good)).fixtureGroups[0].evidence.members.length, 1)
  for (const patch of [{ type: {} }, { fid: [1] }, { reason: { a: 1 } }, { capabilities: 'yes' }, { capabilities: { dimmer: 3 } }, { grid: 4 }, { attrs: null }])
    assert.throws(() => readProfile(setup({ ...good, ...patch })), /Invalid setup/, JSON.stringify(patch))
  assert.throws(() => readProfile(setup(good, { hazardReason: {} })), /Invalid setup/)
  assert.throws(() => readProfile(setup(good, { detected: { attributes: [] } })), /Invalid setup/)
})
test('BUG-055: replacing a setup lists at most 15 changes and says how many more there are', async () => {
  const { changeText } = await import('../src/store/compareSetups.js')
  const rows = Array.from({ length: 40 }, (_, i) => ['Row ' + i, 'a'.repeat(500), 'b'])
  const lines = changeText(rows).split('\n')
  assert.equal(lines.length, 16)
  assert.equal(lines.at(-1), '… and 25 more changes')
  assert.ok(lines[0].length < 80)
  assert.equal(changeText([['Name', 'A', 'B']]), 'Name · A → B')
})
test('BUG-047: members in the form the desk reader sends pass through the import and back from a saved file', async () => {
  const { recommendGroups } = await import('../src/ma3/recommend.js')
  const { readProfile } = await import('../src/store/validateSetup.js')
  const fs = await import('node:fs')
  const dump = JSON.parse(fs.readFileSync('tests/fixtures/show-dump.json', 'utf8'))
  // Every fixture type of the recorded show, plus a cell without an ID, an unknown type and empty lists.
  const member = (ti, i) => ({ sf: 100 + i, fid: String(i + 1), ti, attrs: dump.types[ti - 1]?.attrs ?? [], grid: [i, 0, 0], gridKnown: true,
    xyz: [0, 0, 0], ancestors: i % 2 ? ['1'] : [], ancestryIncomplete: false, patch: '1.001', incomplete: false })
  const members = dump.types.map((_, i) => member(i + 1, i))
  members.push({ ...member(9999, 500), fid: undefined, attrs: [], ancestryIncomplete: true })
  dump.groups = [...members.map((m, i) => ({ no: 1000 + i, name: 'One ' + i, n: 1, t: [[m.ti, 1]], members: [m] })),
    { no: 2000, name: 'All', n: members.length, t: members.map(m => [m.ti, 1]), members }]
  const fixtureGroups = recommendGroups(dump).map(r => ({ id: 'ma-' + r.no, fixtureType: r.fixtureType, maGroupName: r.maGroupName,
    attributes: { dimmer: false, ...r.attributes }, evidence: r.evidence, hazard: r.hazard, hazardReason: r.hazardReason,
    detected: { fixtureType: r.fixtureType, attributes: r.attributes } }))
  const saved = JSON.parse(JSON.stringify({ version: 3, session: { name: 'x', fixtureGroups } }))
  assert.equal(readProfile(saved).fixtureGroups.length, members.length + 1)
})
