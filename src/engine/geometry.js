import {sampleBeam} from './composition.js'

// Right handed metres. +Z is up, unrotated beam is down. Tilt about local X,
// pan about local Z, then mounted XYZ Euler rotations. Angles in degrees.
export const rigFields = ['x','y','z','rx','ry','rz','minimum','maximum','zoom','panScale','tiltScale']
const rad = n => n * Math.PI / 180
const turn = (a,b,degrees) => {
  const c=Math.cos(rad(degrees)), s=Math.sin(rad(degrees))
  return [a*c-b*s,a*s+b*c]
}
export function validRig(rig) {
  return rigFields.every(k=>Number.isFinite(rig?.[k]) && Math.abs(rig[k])<10000) &&
    (rig.phase==null || Number.isFinite(rig.phase)) &&
    rig.minimum>0 && rig.maximum>=rig.minimum && rig.maximum<179 && rig.zoom>=0 && rig.zoom<=100
}
export function beamGeometry(rig,preset,{pan=0,tilt=0,zoom=rig?.zoom,iris=100}={}) {
  const target=rig?.targets?.[preset]
  if (!validRig(rig) || zoom<0 || zoom>100 || iris<0 || iris>100 || ![target?.pan,target?.tilt,zoom,iris,pan,tilt].every(Number.isFinite)) return null
  const origin=[rig.x,rig.y,rig.z]
  function rotate(x,y,z) {
    ;[y,z]=turn(y,z,target.tilt+tilt*rig.tiltScale)
    ;[x,y]=turn(x,y,target.pan+pan*rig.panScale)
    ;[y,z]=turn(y,z,rig.rx)
    ;[z,x]=turn(z,x,rig.ry)
    ;[x,y]=turn(x,y,rig.rz)
    return [x,y,z]
  }
  const direction=rotate(0,0,-1)
  const angle=rig.minimum+(rig.maximum-rig.minimum)*zoom/100
  const spread=Math.tan(rad(angle/2))*Math.max(0,iris/100)
  function project(ray) {
    const floor=ray[2]<-1e-6 ? -rig.z/ray[2] : Infinity
    const distance=floor>0 ? Math.min(floor,50) : 50
    return {point:origin.map((v,i)=>v+distance*ray[i]),distance,landed:distance===floor}
  }
  const {point:end,distance,landed}=project(direction)
  const edge=Array.from({length:32},(_,i)=>{
    const a=2*Math.PI*i/32
    return project(rotate(spread*Math.cos(a),spread*Math.sin(a),-1))
  })
  return {origin,direction,end,landed,angle,radius:distance*spread,edge}
}
export function deriveGeometry(scene,phase) {
  const unknown=[], beams=[]
  for (const point of scene.fixtures || scene.points) {
    if (point.held) continue
    for (const id of point.ids || ['group']) {
      const rig=point.geometry?.[id]
      const values=sampleBeam(scene,point,((phase+(rig?.phase||0)/360)%1+1)%1)
      const key=rig?.targets?.[point.aim]?.source
      const current=(key??null)===(point.targetKey??null)
      const optical=current && beamGeometry(rig,point.aim,{
        pan:values.pan,tilt:values.tilt,
        zoom:point.attributes.zoom && scene.beam ? values.zoom : rig?.zoom,
        iris:values.iris,
      })
      const label=point.name+' / '+id+' · '+(point.aim || 'no aim')
      if (!optical) unknown.push(label)
      else beams.push({...optical,label,level:values.level,colour:point.colour})
    }
  }
  return {unknown,beams}
}
