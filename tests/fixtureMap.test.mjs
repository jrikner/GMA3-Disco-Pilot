import test from 'node:test'
import assert from 'node:assert/strict'
import {fixtureMap,importStage,movePins} from '../src/engine/fixtureMap.js'
import {rehearsalScene,normalizeStage,resolveComposition} from '../src/engine/composition.js'
import {deriveGeometry} from '../src/engine/geometry.js'
import {normalizeSetup} from '../src/store/validateSetup.js'
import {buildReaderCommands,readerSource} from '../src/ma3/reader.js'

function group(name,n,offset=0) {
  const members=Array.from({length:n},(_,i)=>({sf:offset+i+1,fid:String(offset+101+i),type:'Wash',mode:'Basic',attrs:['Dimmer'],grid:[i%8,Math.floor(i/8),0],gridKnown:true,xyz:[0,0,0]}))
  return {id:name,maGroupName:name,attributes:{dimmer:true},evidence:{members,count:n}}
}

test('fixture import bypasses large cue trees and programmer snapshots, full inspection still verifies them',()=>{
  const light=readerSource({fixturesOnly:true})
  assert.doesNotMatch(light,/recipeEvidence|DPProgramSnapshot|fingerprint|GetProgPhaser|\bs:Children\(|\bCmd\b|:Set\(/)
  assert.match(light,/push\(seqUsed, i\)/)
  assert.match(readerSource(),/entry.recipe=recipeEvidence\(s\)/)
  for(const fixturesOnly of [true,false]){
    const cmds=buildReaderCommands({token:'t'+'a'.repeat(32),host:'127.0.0.1',fixturesOnly})
    assert.ok(cmds.every(c=>c.length<1500))
    assert.equal(cmds.slice(1,-1).map(c=>c.match(/\[==\[(.*)\]==\]/)[1]).join(''),readerSource({fixturesOnly}))
  }
})

test('all 56 memberships survive across independent grids, overlapping IDs, save and rehearsal',()=>{
  const fixtures=[group('A',16),group('B',14,100),group('C',6,200),group('D',4,300),group('E',16)]
  fixtures[4].evidence.members.reverse().forEach((m,i)=>m.grid=[i,0,0])
  const prior={groups:{A:{roles:['high'],position:{x:1,y:1}}}}
  const stage=normalizeStage(importStage(prior,fixtures))
  const session=normalizeSetup(JSON.parse(JSON.stringify({performance:{stage},fixtureGroups:fixtures})))
  assert.deepEqual(stage.groups.A.roles,['high'])
  assert.deepEqual(prior.groups.A.position,{x:1,y:1})
  const scene=rehearsalScene(session,session.performance.stage,{})
  assert.equal(scene.points.length,56)
  assert.equal(scene.unknown,0)
  assert.equal(scene.fixtures.length,5)
  assert.equal(new Set(scene.points.map(p=>[p.x,p.y].join())).size,56)
  const [a,e]=scene.points.filter(p=>p.cell==='101/1')
  assert.notEqual(a.x,e.x)
  assert.notEqual(a.y,e.y)
  assert.equal(deriveGeometry(scene,0).beams.length,0)
  assert.equal(deriveGeometry(scene,0).unknown.length,56)
  stage.groups.A.position=null
  assert.equal(rehearsalScene(session,stage,{}).points.length,40)
})

test('MA patch shares one frame, upstage is up, and manual dragging preserves separation',()=>{
  const fixtures=[group('A',2),group('B',1,5)]
  fixtures[0].evidence.members[0].xyz=[-2,-1,6]
  fixtures[0].evidence.members[1].xyz=[0,3,6]
  fixtures[1].evidence.members[0].xyz=[2,2,6]
  const map=fixtureMap(fixtures)
  const [a,b]=map.get('A'), [c]=map.get('B')
  assert.equal(a.source,'MA patch')
  assert.ok(a.x<b.x && b.x<c.x && a.y>c.y && c.y>b.y)
  const [start,end]=movePins(map.get('A'),{x:100,y:0})
  assert.equal(end.x-start.x,b.x-a.x)
  assert.ok(end.x<=100 && end.y>=0)
  const next=importStage(null,fixtures)
  assert.equal(resolveComposition({fixtureGroups:fixtures},next).groups[0].pins[0].x,a.x)
})

test('missing coordinates disclose fallback, same patch coordinates preserve stacks, manual groups stay manual',()=>{
  const g=group('Examples',2)
  for(const m of g.evidence.members) m.gridKnown=false
  assert.ok(fixtureMap([g]).get('Examples').every(p=>p.source==='Selection order'))
  for(const m of g.evidence.members) m.xyz=[1,1,1]
  assert.equal(new Set(fixtureMap([g]).get('Examples').map(p=>p.x)).size,1)
  assert.equal(importStage(null,[{maGroupName:'Manual'}]),null)
})
