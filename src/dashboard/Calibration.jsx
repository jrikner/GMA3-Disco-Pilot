import React, { useEffect, useState } from 'react'
import { adjustmentRange, normalizeCalibration, references, referenceValues, rigKey } from '../engine/calibration.js'
import { DIMMER_POOL, MOVEMENT_POOL } from '../engine/looks.js'
import { getOutputState } from '../engine/show.js'
import useStore, { getSaveStatus } from '../store/appState.js'
import { Stage } from './LookAudition.jsx'
import styles from './Calibration.module.css'

const empty = [null, null, null]
const rates = [.125, .25, .375, .5, .75, 1, 1.5, 2, 3, 4]
const controls = [
  ['size', 'Movement size', 'Smaller', 'Bigger'],
  ['rate', 'Movement speed', 'Slower', 'Faster'],
  ['depth', 'Dimmer depth', 'Softer', 'Deeper'],
]
const valueText = (key, n) => n + (key === 'rate' ? '×' : '%')

function Preview({ session, movement, dimmer, before, after }) {
  const [bpm, setBpm] = useState(120)
  const [seconds, seek] = useState(1)
  const [playing, play] = useState(false)
  const [shape, choose] = useState('circle')
  const form = movement && MOVEMENT_POOL.find(m => m.id === shape)
  const layers = { movement: form, dimmer: dimmer && DIMMER_POOL.find(d => d.id === 'swell') }
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      const delta = now - last
      last = now
      if (delta > 250) play(false)
      else seek(t => t + delta / 1000)
    }, 50)
    return () => clearInterval(timer)
  }, [playing])

  const bars = seconds * bpm / 240
  return <>
    <div className={styles.pair}>
      {[before, after].map((point, i) => <div key={i}>
        <header><strong>{i ? 'Draft' : 'Saved'}</strong>
          {movement && <span>{+(240 * (form.measure ?? 2) / (bpm * point.rate)).toFixed(2)} s / cycle</span>}
        </header>
        <Stage session={session} layers={layers} size={point.size} depth={point.depth}
          phase={bars * point.rate / (form.measure ?? 2)} dimmerPhase={bars}/>
      </div>)}
    </div>
    <div className={styles.transport}>
      <button onClick={() => play(!playing)}>{playing ? 'Pause' : 'Play preview'}</button>
      <input aria-label="Preview time" type="range" min="0" max="16" step=".05" value={seconds % 16}
        onChange={e => { play(false); seek(+e.target.value) }}/>
      {movement && <select aria-label="Preview shape" value={shape} onChange={e => choose(e.target.value)}>
        {MOVEMENT_POOL.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>}
      <select aria-label="Preview tempo" value={bpm} onChange={e => setBpm(+e.target.value)}>
        {[60, 80, 100, 120, 128, 140, 160, 180].map(n => <option key={n} value={n}>{n} BPM</option>)}
      </select>
    </div>
  </>
}

function adjust(key, value, direction) {
  if (key !== 'rate') return value + direction * 5
  return direction < 0 ? rates.findLast(n => n < value) ?? value : rates.find(n => n > value) ?? value
}

export default function Calibration({ visible, session, plan, saved, control, showLocked }) {
  const [index, select] = useState(1)
  const [history, setHistory] = useState([])
  const binding=rigKey(session)
  useEffect(()=>{setHistory([]);report('')},[binding])
  const [status, report] = useState('')
  if (!visible) return null
  const movement = plan.sequences.movement != null
  const dimmer = plan.sequences.dimmer != null
  if (plan.mode !== 'layers') return <p>Calibration needs layered looks. The 24-cue layout keeps its programmed effects.</p>
  if (!plan.groups.length || (!movement && !dimmer)) return <p>Calibration needs a fixture group and layered phasers. Check the rig in Setup.</p>
  if (!control.rehearsal || control.busy || control.held) return <p>Return to Rehearsal to calibrate this setup offline.</p>

  const original = saved?.points ?? empty
  const points = history.at(-1) ?? original
  const before = referenceValues(original, index)
  const after = referenceValues(points, index)
  const inactive = Boolean(session.calibration && !saved)
  const dirty = JSON.stringify(original) !== JSON.stringify(points) || (inactive && history.length > 0)
  const count = points.filter(Boolean).length
  function edit(next) {
    setHistory([...history.slice(-39), next])
    report('')
  }
  function teach(point) {
    edit(points.map((p, i) => i === index ? point : p))
  }
  function save() {
    if (showLocked || getOutputState().mode !== 'rehearsal' || useStore.getState().session !== session) return
    const calibration = count ? {version: 1, rig: rigKey(session), points} : null
    try {
      useStore.getState().updateSession({calibration})
      setHistory([])
      report(control.example ? 'Applied to example' : getSaveStatus().error ? 'Not saved. Applied for this run only.' : count ? 'Saved to current setup' : 'Defaults restored')
    } catch {
      report('Storage unavailable. Changes may only last this run.')
    }
  }

  return <section className={styles.panel} aria-label="Show calibration">
    <div className={styles.heading}>
      <strong>{session.name || 'Current setup'}</strong>
      <span>Offline · {count} of 3 taught</span>
    </div>
    <p>Adjust a reference to teach it, or keep its current values. Disco Pilot estimates the rest. {control.example ? 'Changes last until you exit the example.' : 'Save when ready.'}</p>
    {inactive && <p data-status="warning">Rig changed or calibration unreadable. Defaults are active. Teach this rig or reset to clear the old settings.</p>}
    {inactive && normalizeCalibration(session.calibration) && <details>
      <summary>Review suspended calibration</summary>
      {session.calibration.points.map((point,i)=>point && <p key={i}>{references[i].name} · {point.size}% · {point.rate}× · {point.depth}% depth</p>)}
      <button onClick={()=>edit(session.calibration.points)}>Preview on this rig</button>
    </details>}
    {!movement && <p>Dimmer only · no movement layer in this setup.</p>}
    <div className={styles.steps}>
      {references.map(({name}, i) => {
        const ref = referenceValues(points, i)
        return <button key={name} onClick={() => select(i)} aria-pressed={i === index} aria-label={name}>
          <strong>{name}</strong> · {points[i] ? 'Taught' : count ? 'Estimated' : 'Default'}
          <span>{movement && `${ref.size}% · ${ref.rate}×`}{movement && dimmer && ' · '}{dimmer && `${ref.depth}% depth`}</span>
        </button>
      })}
    </div>
    <div className={styles.work}>
      <div>
        <Preview session={session} movement={movement} dimmer={dimmer} before={before} after={after}/>
        <p>Illustrative, before trims and limits. {movement && 'At 1× a circle takes two bars. '}Preview settings stay here.</p>
      </div>
      <div className={styles.adjust}>
        {controls.map(([key, title, less, more]) => {
          if (key === 'depth' ? !dimmer : !movement) return null
          const [min, max] = adjustmentRange(points, index, key)
          const value = after[key]
          const change = step => teach({...after, [key]: Math.min(max, Math.max(min, adjust(key, value, step)))})
          return <div key={key} role="group" aria-label={title}>
            <header>{title}<span>{valueText(key, before[key])} → <strong>{valueText(key, value)}</strong></span></header>
            <div className={styles.buttons}>
              <button disabled={value <= min} onClick={() => change(-1)}>{less}</button>
              <button disabled={value >= max} onClick={() => change(1)}>{more}</button>
            </div>
          </div>
        })}
      </div>
    </div>
    <div className={styles.footer}>
      <button onClick={() => teach(points[index] ? null : after)}>{points[index] ? 'Forget' : 'Keep'} {references[index].name}</button>
      <button disabled={!history.length} onClick={() => { setHistory(history.slice(0,-1)); report('') }}>Undo</button>
      <button disabled={!count && (!inactive || dirty)} onClick={() => edit(empty)}>Reset calibration</button>
      <span role="status">{showLocked ? 'Setup locked' : status || (dirty ? 'Unsaved changes' : '')}</span>
      <button className={styles.save} disabled={!dirty || showLocked} onClick={save}>{control.example ? 'Apply to example' : 'Save calibration'}</button>
    </div>
    <p>Each taught reference limits its neighbours. Forget one to widen the range. {!control.example && 'Use Save Setup to update a named copy.'}</p>
  </section>
}
