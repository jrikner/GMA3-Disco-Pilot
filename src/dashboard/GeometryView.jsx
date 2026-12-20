import React, { useEffect, useRef, useState } from 'react'
import { deriveGeometry, rigFields, validRig } from '../engine/geometry.js'
import { patchKey } from '../fixtures/routes.js'
import { hslToRgbPercent } from '../ma3/showPlan.js'
import styles from './StageDesign.module.css'

const fields={x:'X m',y:'Y m',z:'Z m',rx:'Mount X °',ry:'Mount Y °',rz:'Mount Z °',
  minimum:'Narrow °',maximum:'Wide °',zoom:'Base zoom %',panScale:'Pan °/unit',tiltScale:'Tilt °/unit',phase:'Phase °'}
export function GeometryEditor({selected,group,update,picked,setPicked}) {
  const id=selected.ids.includes(picked)?picked:selected.ids[0]
  const rig=selected.geometry?.[id] || {}
  function angles(ref) {
    const value=rig.targets?.[ref]
    return (value?.source??null)===selected.targets[ref] ? value : null
  }
  function edit(patch) {
    update(selected.name,{geometryPatch:patchKey(group),geometry:{...selected.geometry,[id]:{...rig,...patch}}})
  }
  function input(k,value,change) {
    return <label key={k}>{fields[k]||k+' °'} <input type="number" step="any" style={{width:85}} placeholder="?" value={Number.isFinite(value)?value:''}
      onChange={e=>change(e.target.value===''?null:e.target.valueAsNumber)}/></label>
  }
  return <details>
    <summary>Calibrate 3D · {selected.name} · {validRig(rig)?'Optics entered':'Unknown geometry'}</summary>
    <p>Enter measured metres and mounting rotations XYZ in degrees. Z points up. With zero rotation, the beam points down and positive tilt turns toward +Y. Use signed degrees per relative movement unit. Phase is an optional offset in the movement cycle.</p>
    <label>Fixture / cell <select value={id} onChange={e=>setPicked(e.target.value)}>
      {selected.ids.map(key=><option key={key}>{key}</option>)}
    </select></label>
    <div className={styles.row}>{[...rigFields,'phase'].map(k=>input(k,rig[k],v=>edit({[k]:v})))}</div>
    {selected.invalidAim && <p>Unverified aim. Review preset coverage in Fixtures before using these targets.</p>}
    {!selected.aims.length && <p>No approved preset. Choose a target in Fixtures → Routing and protection.</p>}
    {[...new Set(selected.aims)].map(ref=><div key={ref} className={styles.row}>
      <strong>Preset {ref}</strong>
      {rig.targets?.[ref] && !angles(ref) && <span>Source changed. Measure this target again.</span>}
      {['pan','tilt'].map(k=>input(k,angles(ref)?.[k],v=>edit({targets:{...rig.targets,[ref]:{...angles(ref),source:selected.targets[ref],[k]:v}}})))}
    </div>)}
    <button onClick={()=>update(selected.name,{geometry:{...selected.geometry,[id]:{}}})}>Clear this calibration</button>
    <p>Enter actual local pan and tilt for each approved preset. Save to setup to keep these measurements. Geometry never changes console data.</p>
  </details>
}

// Triangulate a cone bounded by rays independently intersecting the stage floor.
// GPU and CPU share world-space geometry and camera, including clipped footprints.
function mesh(beams) {
  const faces=[], segments=[]
  const edge=(a,b,c)=>segments.push([a,b,c])
  for (let i=-12;i<=12;i++) {
    edge([-12,i,0],[12,i,0],i?[.15,.22,.33,.6]:[.4,.75,.9,.85])
    edge([i,-12,0],[i,12,0],i?[.15,.22,.33,.6]:[.8,.4,.4,.85])
  }
  for(const b of beams) {
    const rgb=b.colour?hslToRgbPercent(b.colour).map(v=>v/100):[.55,.6,.7]
    const [x,y,z]=b.origin
    edge([x-.17,y,z],[x+.17,y,z],[1,1,1,1])
    edge([x,y,z-.17],[x,y,z+.17],[1,1,1,1])
    if (!b.level) continue
    for (let i=0;i<b.edge.length;i++) {
      const a=b.edge[i], c=b.edge[(i+1)%b.edge.length]
      faces.push([b.origin,a.point,c.point,[...rgb,b.level*.14]])
      if (a.landed&&c.landed&&b.landed) {
        faces.push([b.end,a.point,c.point,[...rgb,b.level*.6]])
        edge(a.point,c.point,[...rgb,b.level*.8])
      }
    }
    edge(b.origin,b.end,[...rgb,b.level*.55])
  }
  return {faces,segments}
}

function camera(azimuth, elevation, distance) {
  const a=azimuth*Math.PI/180,e=elevation*Math.PI/180
  const ca=Math.cos(a),sa=Math.sin(a),ce=Math.cos(e),se=Math.sin(e)
  return ([x,y,z])=>{
    const f=sa*x+ca*y, depth=distance+ce*f-se*(z-3)
    return [(ca*x-sa*y)*1.15,(se*f+ce*(z-3))*2.1,1.001*depth-.2,depth]
  }
}

function raster(gl) {
  const program=gl.createProgram()
  for (const [type,src] of [
    [gl.VERTEX_SHADER,'attribute vec4 point, tint; varying vec4 colour; void main(){gl_Position=point;colour=tint;}'],
    [gl.FRAGMENT_SHADER,'precision mediump float; varying vec4 colour; void main(){gl_FragColor=colour;}'],
  ]) {
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error('Shader unavailable')
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('GPU unavailable')
  gl.useProgram(program)
  const buffer=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
  for(const [offset,key] of [[0,'point'],[16,'tint']]) {
    const loc=gl.getAttribLocation(program,key)
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc,4,gl.FLOAT,false,32,offset)
  }
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE)
  return {
    draw({faces,segments},project) {
      gl.clearColor(.02,.034,.07,1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (const [mode,items] of [[gl.LINES,segments],[gl.TRIANGLES,faces]]) {
        const points=[]
        for (const item of items) for(let i=0;i<item.length-1;i++) points.push(...project(item[i]),...item.at(-1))
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.DYNAMIC_DRAW)
        gl.drawArrays(mode,0,points.length/8)
      }
    },
    close(){gl.deleteBuffer(buffer);gl.deleteProgram(program)},
  }
}

function cpu(canvas) {
  const ctx=canvas.getContext('2d')
  return {draw({faces,segments},project) {
    ctx.clearRect(0,0,960,520)
    ctx.globalCompositeOperation='lighter'
    for(const item of [...segments,...faces]) {
      const [r,g,b,a]=item.at(-1)
      ctx.fillStyle=ctx.strokeStyle='rgba('+[r*255,g*255,b*255,a].join(',')+')'
      const points=item.slice(0,-1).map(project)
      if(points.some(p=>p[3]<=.1)) continue
      ctx.beginPath()
      for(const [x,y,,d] of points) ctx.lineTo(480+480*x/d,260-260*y/d)
      if (points.length===2) ctx.stroke()
      else ctx.fill()
    }
  }}
}

export default function GeometryView({scene, phase}) {
  const canvas=useRef(null), renderer=useRef(null)
  const [fallback,setFallback]=useState(false)
  const [angle,orbit]=useState(25), [height,raise]=useState(22), [distance,dolly]=useState(25)
  const {beams,unknown}=deriveGeometry(scene,phase)
  useEffect(()=>{
    const target=canvas.current
    const lost=e=>{e.preventDefault();setFallback(true)}
    target.addEventListener('webglcontextlost',lost)
    try {renderer.current=fallback?cpu(target):raster(target.getContext('webgl',{antialias:true}))}
    catch {setFallback(true)}
    return ()=>{target.removeEventListener('webglcontextlost',lost);renderer.current?.close?.();renderer.current=null}
  },[fallback])
  useEffect(()=>renderer.current?.draw(mesh(beams),camera(angle,height,distance)))
  return <div>
    <canvas className={styles.scene} key={String(fallback)} ref={canvas} width="960" height="520" aria-label="Measured beam geometry"/>
    <div className={styles.row}>
      {[[angle,orbit,-180,180,'Orbit'],[height,raise,1,90,'Elevation'],[distance,dolly,5,120,'Distance']].map(([value,set,min,max,label])=>
        <label key={label} className={styles.cameraControl}><span>{label}</span> <input type="range" min={min} max={max} value={value} onChange={e=>set(+e.target.value)}/></label>)}
      <label><input type="checkbox" checked={fallback} onChange={e=>setFallback(e.target.checked)}/> CPU fallback</label>
    </div>
    <p>{fallback?'Canvas':'WebGL'} · 1 m grid · floor at Z 0 · rays clipped at 50 m. Linear zoom and iris model. No fixture collision or gobo simulation.</p>
    {unknown.length>0 && <p>Unknown calibration · {unknown.join(', ')}</p>}
    {beams.map(b=><p key={b.label}>{b.label} · {b.angle.toFixed(1)}° · {b.level?'':'off · '}{b.landed?'floor':'clipped'} {b.end.map(v=>v.toFixed(2)).join(', ')} m</p>)}
    <details><summary>Cross-check in grandMA3 3D</summary>
      <ol>
        <li>Use an isolated scratch show with physical output disconnected. Keep this app disarmed.</li>
        <li>In grandMA3 3D, select the listed fixture and cell. Compare the patch, XYZ, rotation and optical zoom range against the calibration.</li>
        <li>In Preview, inspect the displayed preset, then compare the Build sequence and cue references shown in Fixture routing. Confirm the correct member, recipe and MAtricks phase.</li>
        <li>Pause and scrub 0%, 25%, 50% and 75%. Compare each floor intersection against a known mark. Record the measured difference, then swap presets and repeat. Recalibrate on mismatch.</li>
      </ol>
    </details>
  </div>
}
