import test from 'node:test'
import assert from 'node:assert/strict'
import { beamGeometry, deriveGeometry, validRig } from '../src/engine/geometry.js'
import { rehearsalScene } from '../src/engine/composition.js'
const fixture={x:2,y:4,z:6,rx:0,ry:0,rz:0,minimum:10,maximum:30,zoom:50,panScale:1,tiltScale:1,targets:{'2.1':{pan:0,tilt:45},'2.2':{pan:90,tilt:45}}}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,actual+' vs '+expected)
test('R07-01 rotated optics, calibrated aim, zoom and motion match independent coordinates',()=>{
 const a=beamGeometry(fixture,'2.1')
 near(a.end[0],2);near(a.end[1],10);near(a.end[2],0)
 near(a.angle,20)
 const b=beamGeometry(fixture,'2.2',{zoom:100})
 near(b.end[0],-4);near(b.end[1],4);near(b.angle,30)
 const c=beamGeometry({...fixture,rz:90},'2.1')
 near(c.end[0],-4);near(c.end[1],4)
 const d=beamGeometry(fixture,'2.1',{tilt:-45})
 near(d.end[1],4);near(d.radius,6*Math.tan(Math.PI/18))
 assert.equal(beamGeometry(fixture,'2.99'),null)
 assert.equal(validRig({...fixture,rx:undefined}),false)
})
test('R06-07 R07-02 R07-04 proposal half and hazard exclusions match drawing',()=>{
 const session={fixtureGroups:['Left','Right','Held'].map(maGroupName=>({maGroupName,hazard:maGroupName==='Held',attributes:{rgb:true,pt:true}})),show:{positionPreset:'2.1'}}
 const stage={picture:'Horizontal reveal',groups:Object.fromEntries(session.fixtureGroups.map(({maGroupName},i)=>[maGroupName,{position:{x:i*15,y:25},roles:[i===1?'right':'left']}]))}
 for (const second of [false,true]) {
   const scene=rehearsalScene(session,stage,{}, {proposal:true,second})
   assert.deepEqual(scene.points.filter(p=>p.active).map(p=>p.name),[second?'Right':'Left'])
   assert.equal(scene.points[2].held,true)
   assert.ok(deriveGeometry(scene,0).unknown.length)
 }
})
test('R07-01 compare ray intersections at independent cycle times including negative phase and stale targets',()=>{
 const phaseRig={...fixture,phase:-450}
 const point={name:'Mover',active:true,geometry:{group:phaseRig},aim:'2.1',attributes:{pt:true,zoom:true}}
 const scene={points:[point],size:100,intensity:100,movers:{steps:[{Pan:-45},{Pan:45}]}}
 for(const [t,x,y] of [[0,2,10],[.25,2+Math.sqrt(18),4+Math.sqrt(18)],[.5,2,10],[.75,2-Math.sqrt(18),4+Math.sqrt(18)]]) {
   const ray=deriveGeometry(scene,t).beams[0]
   near(ray.end[0],x);near(ray.end[1],y)
 }
 assert.equal(validRig({...fixture,phase:'missing'}),false)
 assert.equal(beamGeometry(fixture,'2.1',{zoom:120}),null)
})
