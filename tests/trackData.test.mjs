import { test } from 'node:test'
import assert from 'node:assert/strict'
import { updateTrack, trackView } from '../src/djlink/trackData.js'

const player = { number: 2, address: '10.0.0.2', role: 'player', mac: '101010101010', at: 100, multiplier: 1.25, bpm: 120 }
const data = { ...player, trackId: '2:USB:17', beat: 2, playing: true, title: 'Night drive', artist: 'Demo',
  grid: [30,500,980,1480,1900,2400].map((ms,i) => ({ms,beat: (i+2)%4+1})),
  phrases: [{beat:1,kind:'up'},{beat:5,kind:'chorus'}], endBeat: 6 }
const make = (patch, old) => updateTrack(old,{...data,...patch},player,100)
const view = patch => trackView(make(patch),player,101)

test('a pickup and changing tempo use actual one-based beat offsets and current pitch', () => {
  const v = view()
  assert.equal(v.point.beat,4)
  assert.equal(v.label,'Build')
  assert.equal(v.warning,'Possible drop in 3 beats · ~1.1 s')
  assert.match(view({beat:4}).warning,/1 beat · ~0.3 s/)
  assert.equal(view({beat:5}).label,'Chorus')
  assert.equal(view({beat:5}).warning,'')
})
test('metadata, grid and structure can arrive independently and only survive the same load', () => {
  const next = { ...player, beat:3, playing:true, trackId:data.trackId }
  const old = make()
  const merged = updateTrack(old,next,player,200)
  assert.equal(merged.grid,old.grid)
  assert.equal(merged.title,'Night drive')
  assert.equal(merged.artist,'Demo')
  assert.equal(updateTrack(merged,{...next,trackId:null},player,200),null)
  for (const [packet,deck] of [[{...next,trackId:'1:SD:17'},player],[next,{...player,mac:'222222222222'}]]) {
    const current = updateTrack(merged,packet,deck,250)
    assert.equal(current.title,undefined)
    assert.deepEqual(current.phrases,[])
    assert.deepEqual(current.grid,[])
  }
})
test('unknown analysis, chorus repeats, loops, pauses and reverse do not predict drops', () => {
  for (const patch of [{grid:null},{beat:0},{beat:42},{phrases:null},{endBeat:3},{playing:false},{looping:true},{reverse:true},
    {grid:[...data.grid,data.grid[0]]},{phrases:[...data.phrases,{beat:2,kind:'outro'}]},
    ...['verse','bridge','chorus','intro','other'].map(kind=>({phrases:[{beat:1,kind},data.phrases[1]]}))]) {
    assert.equal(view(patch).warning,'')
  }
})
test('a seek clears forecasts until the next moving beat and a stuck heartbeat does not refresh them', () => {
  const seek = make({beat:2},make({beat:6}))
  assert.equal(trackView(seek,player,110).warning,'')
  assert.equal(trackView(make({beat:2},seek),player,111).warning,'')
  assert.ok(trackView(make({beat:3},seek),player,112).warning)
  const stuck = updateTrack(make(),data,player,1100)
  assert.equal(trackView(stuck,{...player,at:1100},1100).warning,'')
})
test('wrong hardware, lost status or lost timing removes guidance', () => {
  const t = make()
  for (const patch of [{mac:'9999'},{number:3},{address:'10.0.0.1'}]) assert.equal(trackView(t,{...player,...patch},120),null)
  assert.equal(trackView(t,player,2700),null)
  assert.equal(trackView(t,player,95),null)
  assert.equal(trackView(t,player,901).warning,'')
})
test('look-ahead starts at 32 beats and ends before the chorus', () => {
  const grid = Array.from({length:40},(_,i)=>({ms:500*i,beat:i%4+1}))
  const phrases = [data.phrases[0],{beat:34,kind:'chorus'}]
  assert.equal(view({beat:1,grid,phrases,endBeat:40}).warning,'')
  assert.match(view({beat:2,grid,phrases,endBeat:40}).warning,/32 beats/)
  assert.equal(view({beat:34,grid,phrases,endBeat:40}).warning,'')
})

test('R13-03/07 a same-ID new medium drops analysis and rejects late results, then accepts a targeted retry',()=>{
  const initial=make({generationId:1,mediaId:'one'})
  const next={...player,trackId:data.trackId,mediaId:'two',generationId:2,beat:2,playing:true}
  const current=updateTrack(initial,{...next,analysisStatus:'No database'},player,200)
  assert.equal(current.title,undefined)
  assert.deepEqual(current.grid,[])
  assert.equal(trackView(current,player,200).warning,'')
  assert.equal(updateTrack(current,{...data,generationId:1},player,220),current)
  const partial=updateTrack(current,{...next,grid:data.grid,analysisStatus:'Partial'},player,260)
  assert.equal(partial.analysisStatus,'Partial')
  assert.equal(trackView(partial,player,260).warning,'')
  const complete=updateTrack(partial,{...data,...next,analysisStatus:'Ready'},player,310)
  assert.equal(complete.title,data.title)
  assert.ok(trackView(complete,player,310).warning)
  assert.equal(trackView(complete,{...player,ambiguous:true},310),null)
})
