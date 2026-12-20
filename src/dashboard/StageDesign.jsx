import GeometryView, { GeometryEditor } from './GeometryView.jsx'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { normalizeStage, rehearsalScene, sampleBeam, PICTURES, resolveComposition, ROLES, PALETTES, PIGMENTS, resolvePalette } from '../engine/composition.js'
import styles from './StageDesign.module.css'

function MapEditor({ groups, selected, select, update, picked, pick }) {
  const drag = useRef(null)
  const position = selected.position
  const markers = groups.flatMap((g,index) => !g.position ? [] :
    (g.pins.length ? g.pins : [{...g.position,label:index+1}]).map(pin=>({...pin,group:g})))
  const current = markers.find(p=>p.group===selected && p.id===picked) ?? markers.find(p=>p.group===selected)
  const stack = current && markers.filter(p=>Math.hypot(p.x-current.x,p.y-current.y)<2)
  const rows = new Set(markers.map(p=>Math.round(p.y))).size
  const columns = new Set(markers.map(p=>Math.round(p.x))).size
  const gridGroups = groups.filter(g=>g.pins.length && g.pins.every(p=>p.source!=='MA patch'))
  const label = p => p.group.name + (p.id ? ' · '+p.id : '')
  function choose(p) {
    select(p.group.name)
    pick(p.id)
  }
  function move(e) {
    const start = drag.current
    if (start?.pointer !== e.pointerId) return
    const box = e.currentTarget.getBoundingClientRect()
    update(start.name, { position: {
      x: 100 * (e.clientX - box.left) / box.width + start.dx,
      y: 100 * (e.clientY - box.top) / box.height + start.dy,
    } })
  }
  return <>
    <div className={styles.mapScroll}>
      <div className={styles.map+' '+(gridGroups.length ? styles.gridMap : '')} style={{minWidth:Math.min(3600,columns*40+(gridGroups.length ? 112 : 32)),height:Math.max(190,Math.min(1400,rows*46+40))}}>
        <div className={styles.field}
          onPointerDown={e => {
            if (e.button !== 0 || !e.isPrimary || e.target.dataset.legend) return
            const pin = markers[e.target.dataset.marker]
            const group = pin?.group ?? selected
            const box = e.currentTarget.getBoundingClientRect()
            drag.current = {pointer:e.pointerId,name:group.name,
              dx:pin ? group.position.x-100*(e.clientX-box.left)/box.width : 0,
              dy:pin ? group.position.y-100*(e.clientY-box.top)/box.height : 0}
            if (pin) choose(pin)
            e.currentTarget.setPointerCapture(e.pointerId)
            if (!pin) move(e)
          }}
          onPointerMove={move} onLostPointerCapture={() => { drag.current = null }}>
          {gridGroups.map(g=><button type="button" className={styles.gridLabel}
            key={g.name} title={g.name} data-legend="true" aria-pressed={g===selected}
            style={{top:g.position.y+'%'}} onClick={()=>select(g.name)}>{g.name}</button>)}
          {markers.map((p,i) => <button key={JSON.stringify([p.group.name,p.id,i])} type="button" className={styles.pin}
            data-marker={i} data-group={p.group.name} data-cell={p.id} data-selected={p.group===selected}
            aria-pressed={p===current} aria-label={'Select '+label(p)}
            title={label(p)+(p.source?' · '+p.source+' '+p.coords.join(', '):'')}
            style={{ left: p.x + '%', top: p.y + '%' }} onClick={() => choose(p)}>{p.label}</button>)}
        </div>
      </div>
    </div>
    {current?.id && <div className={styles.row}>
      <label>Map fixture <select value={current.id} onChange={e=>pick(e.target.value)}>
        {selected.pins.map((p,i)=><option key={i} value={p.id}>{p.id}</option>)}
      </select></label>
      <strong>{current.source} · X {current.coords[0]} · Y {current.coords[1]} · Z {current.coords[2]}</strong>
    </div>}
    <div className={styles.row}>
      {stack?.length>1 && <label>Stack of {stack.length} <select value={current.id?label(current):selected.name}
        onChange={e=>choose(stack.find(p=>label(p)===e.target.value))}>
        {stack.map((p,i)=><option value={label(p)} key={i}>{label(p)}</option>)}</select></label>}
      {position && ['x', 'y'].map(axis => <label key={axis}>{axis === 'x' ? 'Right' : 'Downstage'} {position[axis]}%
        <input type="range" min="0" max="100" value={position[axis]} onChange={e =>
          update(selected.name, { position: { ...position, [axis]: Number(e.target.value) } })} />
      </label>)}
      <button type="button" onClick={() => update(selected.name, { position: position ? null : { x: 50, y: 50 } })}>
        {position ? 'Clear position' : 'Place at centre'}
      </button>
      {selected.home && <button type="button" onClick={()=>update(selected.name,{position:selected.home})}>Restore imported positions</button>}
    </div>
    <p>Upstage at top. Click to place a group or drag any of its markers to move the group. Side tags override the drawing.</p>
    {markers.some(p=>p.source==='MA grid') && <p>MA grid uses the selection grid within each group. Groups occupy separate rows where the patch has no usable 3D positions.</p>}
    {markers.some(p=>p.source==='Selection order') && <p>Selection order is illustrative. MA returned no usable coordinates for those fixtures.</p>}
  </>
}

function capabilities({ rgb, colorWheel, pt, zoom, iris, gobo, prism }) {
  return [rgb && 'RGB', colorWheel && 'Wheel', pt && 'Pan/tilt', zoom && 'Zoom', iris && 'Iris',
    gobo && 'Gobo', prism && 'Prism'].filter(Boolean).join(' · ') || 'No known colour or movement'
}

export default function StageDesign({ session, draft, edit, armed,second,setSecond }) {
  const [name, select] = useState('')
  const [picked,pick] = useState(null)
  const stage = normalizeStage(draft?.stage)
  const change = patch => edit({ stage: normalizeStage({ ...stage, ...patch }) })
  const { groups, notes, picture } = resolveComposition(session, stage, { second })
  const selected = groups.find(g => g.name === name) ?? groups[0]
  const previous = second ? resolvePalette(session, stage, { groups }) : null
  const palette = resolvePalette(session, stage, { groups }, { second, previous })
  function update(key, patch) {
    change({ groups: { ...stage.groups, [key]: { ...stage.groups[key], ...patch } } })
  }
  const options = groups.map((g, i) => <option key={g.name} value={g.name}>{i + 1} · {g.name}</option>)
  return <section className={styles.panel} aria-label="Stage design">
    <strong id="stage-map">Stage composition · draft {armed && '· armed'}</strong>
    <p>Imported fixtures appear on the map automatically. Open 3D rehearsal to preview. Creative notes change the illustration only. The listed position preset controls actual aim. Save to setup and rebuild in layers to program the first picture.</p>
    {!selected ? <p>Add named fixture groups to design a picture.</p> : <>
      <div className={styles.row}>
        <label>Picture <select value={stage.picture} onChange={e => change({ picture: e.target.value })}>
          {PICTURES.map(p => <option key={p}>{p}</option>)}
        </select></label>
        <label>Hero <select value={stage.hero} onChange={e => change({ hero: e.target.value })}>
          <option value="">Automatic</option>
          {stage.hero && !groups.some(g => g.name === stage.hero) && <option value={stage.hero}>Missing · {stage.hero}</option>}
          {options}
        </select></label>
        {(['Horizontal reveal', 'Floor to air', 'Foreground / background'].includes(stage.picture) || stage.palette === 'Warm to cool' || stage.audience === 'Warm to cool') &&
          <label><input type="checkbox" checked={second} onChange={e => setSecond(e.target.checked)} /> Second half</label>}
      </div>
      <label>Edit group <select value={selected.name} onChange={e => select(e.target.value)}>{options}</select></label>
      <div className={styles.row}>{ROLES.map(role => <label key={role}>
        <input type="checkbox" checked={selected.roles.includes(role)} onChange={e =>
          update(selected.name, { roles: e.target.checked ? [...selected.roles, role] : selected.roles.filter(r => r !== role) })} />
        {role}
      </label>)}</div>
      <p>{capabilities(selected.attributes)} · {selected.position ? 'Mapped' : 'Unknown position'} · Artist keys stay visible. Audience and special effects stay held.</p>
      <GeometryEditor picked={picked} setPicked={pick} key={selected.name} selected={selected} group={session.fixtureGroups.find(g=>String(g.maGroupName).trim()===selected.name)} update={update}/>
      <details open><summary>Stage map · {groups.filter(g => g.position).length} of {groups.length} groups placed · {groups.reduce((n,g)=>n+g.pins.length,0)} fixture placements</summary>
        <MapEditor {...{ groups, selected, select, update, picked, pick }} />
      </details>
      <details>
        <summary>Colour direction · {stage.palette} · {stage.saturation}%</summary>
        <div className={styles.row}>
          {['palette', 'audience'].map(key => <label key={key}>{key === 'palette' ? 'Stage' : 'Audience'}
            <select value={stage[key]} onChange={e => change({ [key]: e.target.value })}>
              {Object.keys(PALETTES).map(p => <option key={p}>{p}</option>)}
            </select>
          </label>)}
          <label>Saturation ceiling {stage.saturation}% <input type="range" min="1" max="100" value={stage.saturation}
            onChange={e => change({ saturation: Number(e.target.value) })} /></label>
          <label><input type="checkbox" checked={stage.noRainbow} onChange={e => change({ noRainbow: e.target.checked })} />
            No rainbow · family only</label>
          <label>Visible weight · {selected.name} · {selected.weight}
            <input type="range" min="1" max="100" value={selected.weight}
              onChange={e => update(selected.name, { weight: Number(e.target.value) })} />
          </label>
        </div>
        <div className={styles.row}>Exclude {PIGMENTS.map(c => <label key={c.key}>
          <input type="checkbox" checked={stage.excluded.includes(c.key)} onChange={e =>
            change({ excluded: e.target.checked ? [...stage.excluded, c.key] : stage.excluded.filter(key => key !== c.key) })} />
          {c.key}
        </label>)}</div>
        <p>Approximate 60 / 30 / 10 by visible weight. {palette.accent ? '' : 'No legal accent.'} Keys retain their skin tone.
          Wheels need mapped colour presets. Confirm actual colours on the rig.</p>
        <p>Audience study only · {palette.audience.map(c => c.key).join(' / ') || 'Hold'}</p>
      </details>
      <div role="status">{picture} · {groups.find(g => g.part === 'Hero')?.name ?? 'No hero'} {notes.join(' · ')}</div>
      <details open><summary>Composition and capabilities</summary>
        <div className={styles.list}>{palette.groups.map((g, i) => <div key={g.name}>
          <span>{i + 1} · {g.name}</span><span>{capabilities(g.attributes)}</span><strong>{g.part} · {g.blocked || g.protectedKey ? 'Held' : g.aims.join(', ') || 'No aim'}</strong>
          <span>{g.colour && <i className={styles.swatch} style={{ background: tint(g.colour) }} />}{g.reason}</span>
        </div>)}</div>
      </details>
    </>}
  </section>
}

function tint(c) {
  return 'hsl(' + c.h + ' ' + c.s + '% ' + c.l + '%)'
}

// A small perspective camera looking downstage from above the audience.
// Map units and phaser offsets are schematic. No fixture calibration is assumed.
function project({ x, y, z }, flat) {
  if (flat) return [32 + x * 4.16, 20 + y * 2.2]
  const scale = 300 / (360 - y)
  return [240 + (x - 50) * 3.6 * scale, 125 + (y - z * 1.33) * scale]
}

function Scene({ scene, phase, flat, low, blackout }) {
  const grid = [0, 25, 50, 75, 100]
  return <div>
    <svg viewBox="0 0 480 260" className={styles.scene} role="img" aria-label={scene.label + ' symbolic stage'}>
      <g fill="none" stroke="#29344d" strokeWidth="1">
        {grid.map(i => <path key={i} d={`M${project({ x: i, y: 0, z: 0 }, flat)}L${project({ x: i, y: 100, z: 0 }, flat)}
          M${project({ x: 0, y: i, z: 0 }, flat)}L${project({ x: 100, y: i, z: 0 }, flat)}`} />)}
      </g>
      {scene.points.map((point,index) => {
        const beam = sampleBeam(scene, point, phase)
        const [x, y] = project(point, flat)
        const [ex, ey] = project(beam, flat)
        const colour = point.colour ? tint(point.colour) : '#a6adc0'
        const r = beam.radius
        return <g key={index}>
          <title>{point.name} {point.cell} · {point.colour ? tint(point.colour) : 'Unknown colour'}</title>
          {!blackout && <g fill={colour} opacity={beam.level}>
            {low ? <line x1={x} y1={y} x2={ex} y2={ey} stroke={colour} strokeWidth="2" /> :
              <path d={`M${x - 2} ${y}L${ex - r} ${ey}h${2 * r}L${x + 2} ${y}Z`} opacity=".32" />}
            <ellipse cx={ex} cy={ey} rx={r} ry={flat ? r : r * .34} opacity=".82" />
          </g>}
          <circle cx={x} cy={y} r="4" fill={!blackout && point.active ? colour : '#222b3c'} stroke="#738099" />
        </g>
      })}
    </svg>
    <p>{blackout ? 'Blackout' : scene.label} · {scene.points.length} markers · {scene.unknown} unmapped groups</p>
  </div>
}

function Rehearsal({ session, performance, applied, layers, blackout, second }) {
  const [flat, setFlat] = useState(false)
  const [low, setLow] = useState(false)
  const [proposal, setProposal] = useState(false)
  const [phase, setPhase] = useState(0)
  const [playing, play] = useState(false)
  const [limited, setLimited] = useState(false)
  const [reduce, setReduce] = useState(false)
  const [a, capture] = useState(null)
  const [mode,setMode]=useState('schematic')
  const [origin,setOrigin]=useState('Draft')
  const [sample,showSample]=useState(false)
  const [studyAim,setStudyAim]=useState('')
  const references=Math.max(0,...(session.fixtureGroups||[]).filter(g=>g.attributes?.pt).map(g=>
    String(session.show?.groupPositions?.[g.maGroupName]??session.show?.positionPreset??'').split(/[\s,;]+/).filter(Boolean).length))
  const stageMap=origin==='Applied'?applied?.stage:origin==='Saved'?session.performance?.stage:performance?.stage
  const scene = useMemo(() => {
    if (sample) return demoScene()
    const index=studyAim!=='' && +studyAim<references ? +studyAim : null
    const result=rehearsalScene(session, stageMap, index==null?layers:{...layers,position:index}, { proposal, blackout,second })
    return {...result,source:origin+' map · '+(proposal?'proposed half '+(second?'B':'A'):'current layer decisions')+(index==null?'':' · study aim '+(index+1))}
  },[session,stageMap,layers,proposal,blackout,origin,second,sample,references,studyAim])
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    function change() {
      setReduce(media.matches)
      if (media.matches) play(false)
    }
    change()
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const measured=mode==='measured'
  const hasPoints = measured ? scene.fixtures.some(f=>f.geometry) : scene.points.length > 0
  const movement = scene.movers && scene.fixtures.some(p=>p.active && p.aim && p.attributes.motion!==false)
  const motion = movement || scene.dimmer || scene.beam?.steps
  const drawing = s => measured ? <GeometryView scene={s} phase={phase/100}/> : <Scene scene={s} {...view}/>
  useEffect(() => {
    if (!hasPoints || blackout || !motion) play(false)
    if (!playing || reduce || !hasPoints || blackout || !motion) return
    let frame
    let last
    function step(time) {
      last ??= time
      const elapsed = time - last
      if (elapsed > 220) {
        setLimited(true)
        setLow(true)
        play(false)
        return
      }
      if (elapsed >= (low ? 100 : 50)) {
        setPhase(p => (p + elapsed / 40) % 100)
        last = time
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [playing, reduce, low, hasPoints, blackout, motion])
  const view = { phase: phase / 100, flat, low, blackout }
  return <>
    <div className={styles.row}>
      <label>Map <select value={origin} onChange={e=>setOrigin(e.target.value)}>
        <option>Draft</option><option>Saved</option><option>Applied</option>
      </select></label>
      <label>View <select value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="schematic">Schematic</option><option value="measured">Calibrated 3D</option>
      </select></label>
      {!sample && references>0 && <label>Study aim <select value={studyAim} onChange={e=>setStudyAim(e.target.value)}>
        <option value="">Current or Base</option>
        {Array.from({length:references},(_,i)=><option key={i} value={i}>Position cue {i+1}</option>)}
      </select></label>}
      <button type="button" onClick={() => capture(scene)}>Capture A</button>
      <button type="button" onClick={()=>showSample(!sample)}>{sample?'Exit sample':'Offline sample'}</button>
      {a && <button type="button" onClick={() => capture(null)}>Clear A</button>}
      <label><input type="checkbox" checked={proposal} onChange={e => setProposal(e.target.checked)} /> Stage proposal</label>
      <label><input type="checkbox" checked={flat} onChange={e => setFlat(e.target.checked)} /> 2D plan</label>
      <label><input type="checkbox" checked={low} onChange={e => setLow(e.target.checked)} /> Low detail</label>
    </div>
    {!sample && !layers && !proposal && !studyAim && <p>No layer decision available. Select Stage proposal to inspect a draft.</p>}
    {!hasPoints && <p>Open the <a href="#stage-map">stage map</a> below to place groups or calibrate individual fixtures. Start with named groups in Fixtures.</p>}
    <p>{movement?'Movement · '+scene.movers.label:scene.dimmer?'Brightness only':scene.beam?.steps?'Zoom cycle':'Still · no active motion'} · {playing?'playing':'paused'}</p>
    <p>{scene.fixtures.map(p=>p.name+' · '+(p.held?'held':p.aim || 'no aim')).join(' / ')}</p>
    <div className={styles.compare}>
      {a && <div>A · captured · {a.source}{drawing(a)}</div>}
      <div>B · {scene.source}{drawing(scene)}</div>
    </div>
    <div className={styles.row}>
      <button type="button" disabled={reduce || !hasPoints || blackout || !motion} onClick={() => { setLimited(false); play(!playing) }}>
        {playing ? 'Pause cycle' : 'Play cycle'}
      </button>
      <label>Cycle phase <input type="range" min="0" max="100" value={Math.round(phase)}
        onChange={e => { play(false); setPhase(Number(e.target.value)) }} /> {Math.round(phase)}%</label>
      {reduce && 'Reduced motion · scrub manually'}
      {limited && 'Paused · frame budget exceeded'}
    </div>
    <p>{!measured && 'Schematic only. Approximate heights, symbolic angles and spread. '}Grey denotes unknown colour. Motion uses a shared four-second study cycle. No strobe simulation.</p>
  </>
}

class PreviewBoundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <p>Preview unavailable. Use the stage map to inspect positions.</p> : this.props.children
  }
}

export function StagePreview(props) {
  const [open, setOpen] = useState(false)
  return <section className={styles.panel} aria-label="Stage rehearsal">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'} 3D rehearsal</button>
    {open && <PreviewBoundary><Rehearsal {...props} /></PreviewBoundary>}
  </section>
}

function demoScene() {
  const groups = {},fixtureGroups=[]
  for(let i=0;i<4;i++) {
    const name='Sample '+(i+1)
    groups[name]={roles:['high'],position:{x:20+i*20,y:22},geometryPatch:null,
      geometry:{group:{x:i*3-4.5,y:-3,z:6,rx:0,ry:0,rz:0,minimum:8,maximum:30,zoom:30,panScale:1,tiltScale:.8,
        phase:i*45,targets:{'2.1':{pan:0,tilt:35}}}}}
    fixtureGroups.push({maGroupName:name,attributes:{pt:true,rgb:true,dimmer:true}})
  }
  return {...rehearsalScene({fixtureGroups,show:{positionPreset:'2.1'}},{groups},
    {movement:{form:'circle',size:80},colour:'cold-split'}),source:'Offline sample · synthetic measurements'}
}
