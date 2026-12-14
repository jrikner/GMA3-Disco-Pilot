import React, { useEffect, useMemo, useRef, useState } from 'react'
import { normalizeStage, rehearsalScene, sampleBeam, PICTURES, resolveComposition, ROLES, PALETTES, PIGMENTS, resolvePalette } from '../engine/composition.js'
import styles from './StageDesign.module.css'

function MapEditor({ groups, selected, select, update }) {
  const drag = useRef(null)
  const position = selected.position
  function move(e) {
    if (drag.current?.pointer !== e.pointerId) return
    const box = e.currentTarget.getBoundingClientRect()
    update(drag.current.name, { position: {
      x: 100 * (e.clientX - box.left) / box.width, y: 100 * (e.clientY - box.top) / box.height,
    } })
  }
  return <>
    <div className={styles.map}>
      <div className={styles.field}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return
          const name = e.target.dataset.group ?? selected.name
          drag.current = { pointer: e.pointerId, name }
          select(name)
          e.currentTarget.setPointerCapture(e.pointerId)
          if (!e.target.dataset.group) move(e)
        }}
        onPointerMove={move} onLostPointerCapture={() => { drag.current = null }}>
        {groups.map((g, i) => g.position && <button key={g.name} type="button" className={styles.pin}
          data-group={g.name} aria-pressed={g === selected} aria-label={'Select ' + g.name} title={g.name}
          style={{ left: g.position.x + '%', top: g.position.y + '%' }} onClick={() => select(g.name)}>{i + 1}</button>)}
      </div>
    </div>
    <div className={styles.row}>
      {position && ['x', 'y'].map(axis => <label key={axis}>{axis === 'x' ? 'Right' : 'Downstage'} {position[axis]}%
        <input type="range" min="0" max="100" value={position[axis]} onChange={e =>
          update(selected.name, { position: { ...position, [axis]: Number(e.target.value) } })} />
      </label>)}
      <button type="button" onClick={() => update(selected.name, { position: position ? null : { x: 50, y: 50 } })}>
        {position ? 'Clear position' : 'Place at centre'}
      </button>
    </div>
    <p>Upstage at top. Click to place, drag a marker or use the sliders. Side tags override the drawing.</p>
  </>
}

function capabilities({ rgb, colorWheel, pt, zoom, iris, gobo, prism }) {
  return [rgb && 'RGB', colorWheel && 'Wheel', pt && 'Pan/tilt', zoom && 'Zoom', iris && 'Iris',
    gobo && 'Gobo', prism && 'Prism'].filter(Boolean).join(' · ') || 'No known colour or movement'
}

export default function StageDesign({ session, draft, edit, armed }) {
  const [name, select] = useState('')
  const [second, setSecond] = useState(false)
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
    <strong>Stage composition · rehearsal only {armed && '· armed'}</strong>
    <p>New group assignments require new recipes and a verified rebuild. Build currently uses fixed groups for base and dimmer, colour-capable groups for colour and movers for movement. These proposals never change output.</p>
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
      <details><summary>Stage map · {groups.filter(g => g.position).length} of {groups.length} placed</summary>
        <MapEditor {...{ groups, selected, select, update }} />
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
          <span>{i + 1} · {g.name}</span><span>{capabilities(g.attributes)}</span><strong>{g.part}</strong>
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
  const limit = low ? 12 : 48
  const grid = [0, 25, 50, 75, 100]
  return <div>
    <svg viewBox="0 0 480 260" className={styles.scene} role="img" aria-label={scene.label + ' symbolic stage'}>
      <g fill="none" stroke="#29344d" strokeWidth="1">
        {grid.map(i => <path key={i} d={`M${project({ x: i, y: 0, z: 0 }, flat)}L${project({ x: i, y: 100, z: 0 }, flat)}
          M${project({ x: 0, y: i, z: 0 }, flat)}L${project({ x: 100, y: i, z: 0 }, flat)}`} />)}
      </g>
      {scene.points.slice(0, limit).map(point => {
        const beam = sampleBeam(scene, point, phase)
        const [x, y] = project(point, flat)
        const [ex, ey] = project(beam, flat)
        const colour = point.colour ? tint(point.colour) : '#a6adc0'
        const r = beam.radius
        return <g key={point.name}>
          <title>{point.name} · {point.colour ? tint(point.colour) : 'Unknown colour'}</title>
          {!blackout && <g fill={colour} opacity={beam.level}>
            {low ? <line x1={x} y1={y} x2={ex} y2={ey} stroke={colour} strokeWidth="2" /> :
              <path d={`M${x - 2} ${y}L${ex - r} ${ey}h${2 * r}L${x + 2} ${y}Z`} opacity=".32" />}
            <ellipse cx={ex} cy={ey} rx={r} ry={flat ? r : r * .34} opacity=".82" />
          </g>}
          <circle cx={x} cy={y} r="4" fill={!blackout && point.active ? colour : '#222b3c'} stroke="#738099" />
        </g>
      })}
    </svg>
    <p>{blackout ? 'Blackout' : scene.label} · {Math.min(limit, scene.points.length)} of {scene.points.length} mapped groups drawn · {scene.unknown} unknown</p>
  </div>
}

function Rehearsal({ session, performance, layers, blackout }) {
  const [flat, setFlat] = useState(false)
  const [low, setLow] = useState(false)
  const [proposal, setProposal] = useState(false)
  const [phase, setPhase] = useState(0)
  const [playing, play] = useState(false)
  const [limited, setLimited] = useState(false)
  const [reduce, setReduce] = useState(false)
  const [a, capture] = useState(null)
  const scene = useMemo(() => rehearsalScene(session, performance?.stage, layers, { proposal, blackout }),
    [session, performance?.stage, layers, proposal, blackout])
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
  const hasPoints = scene.points.length > 0
  useEffect(() => {
    if (!hasPoints || blackout) play(false)
    if (!playing || reduce || !hasPoints || blackout) return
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
  }, [playing, reduce, low, hasPoints, blackout])
  const view = { phase: phase / 100, flat, low, blackout }
  return <>
    <div className={styles.row}>
      <button type="button" onClick={() => capture(scene)}>Capture A</button>
      {a && <button type="button" onClick={() => capture(null)}>Clear A</button>}
      <label><input type="checkbox" checked={proposal} onChange={e => setProposal(e.target.checked)} /> Stage proposal</label>
      <label><input type="checkbox" checked={flat} onChange={e => setFlat(e.target.checked)} /> 2D plan</label>
      <label><input type="checkbox" checked={low} onChange={e => setLow(e.target.checked)} /> Low detail</label>
    </div>
    {!layers && !proposal && <p>No layer decision available. Select Stage proposal to inspect a draft.</p>}
    {!scene.points.length && <p>Place groups on the stage map to view them here.</p>}
    <div className={styles.compare}>
      {a && <div>A · captured<Scene scene={a} {...view} /></div>}
      <div>B · current<Scene scene={scene} {...view} /></div>
    </div>
    <div className={styles.row}>
      <button type="button" disabled={reduce || !hasPoints || blackout} onClick={() => { setLimited(false); play(!playing) }}>
        {playing ? 'Pause cycle' : 'Play cycle'}
      </button>
      <label>Cycle phase <input type="range" min="0" max="100" value={Math.round(phase)}
        onChange={e => { play(false); setPhase(Number(e.target.value)) }} /> {Math.round(phase)}%</label>
      {reduce && 'Reduced motion · scrub manually'}
      {limited && 'Paused · frame budget exceeded'}
    </div>
    <p>Approximate geometry and optics. Heights follow tags or use medium. Grey denotes unknown colour.
      Preset angles and fixture spread are symbolic. Motion uses a shared four-second cycle. No strobe simulation.</p>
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
