import Shortcuts from './Shortcuts.jsx'
import SafetyStrip from './SafetyStrip.jsx'
import DjLink from './DjLink.jsx'
import { PerformanceSelector } from './PerformanceBar.jsx'
import Preflight from './Preflight.jsx'
import StageDesign, { StagePreview } from './StageDesign.jsx'
import DirectionEditor from './DirectionEditor.jsx'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { engine } from '../engine/show.js'
import { addChange, cueRun, withoutCue } from '../engine/director.js'
import { mergePerformance, DEFAULT_PERFORMANCE } from '../engine/performance.js'
import useStore, { getSaveStatus } from '../store/appState.js'
import Calibration from './Calibration.jsx'
import LookAudition from './LookAudition.jsx'
import { describe, recordEvent, snapshot } from './recorder.js'
import styles from './OperatorTools.module.css'

function Performance({ stageTab, plan, session, showLocked, armed, compact, toggle }) {
  const stage = engine.getState()
  const exposure = stage.restraintStats.exposureMs
  const [second, setSecond] = useState(false)
  const [comparison, review] = useState(null)
  const [changes, setChanges] = useState({})
  const draft = useMemo(() => mergePerformance(stage.performance, changes), [stage.performance, changes])
  const [undo,setUndo]=useState(null)
  const [status, report] = useState('')
  function apply(save) {
    const before = engine.getState().performance
    const saved = session.performance
    const applied = engine.setPerformance(changes)
    if (save) useStore.getState().updateSession({performance:mergePerformance(withoutCue(applied, cueRun.current), changes)})
    setChanges({})
    setUndo({before,saved,save,applied})
    report(save && getSaveStatus().error ? 'Not saved. Applied for this run only.' : save ? 'Applied to setup draft. Save Setup updates the file.' : 'Applied for this run')
  }
  function revert() {
    if (JSON.stringify(engine.getState().performance)!==JSON.stringify(undo.applied)) return report('A newer live edit superseded this change.')
    engine.setPerformance(undo.before)
    if (undo.save) useStore.getState().updateSession({performance:undo.saved})
    setChanges({})
    setUndo(null)
    report('Previous settings restored')
  }
  function edit(patch) { setChanges(addChange(changes, patch)); report('Unapplied changes') }
  return <>
    <div hidden={stageTab}>
    <button className={styles.compact} aria-pressed={compact} onClick={toggle}>Compact dashboard</button>
    <h3>Live controls · current run</h3>
    <p>Apply changes playback immediately. Save to setup also updates the show draft. Use Save Setup to update the named file.</p>
    <h3>Performance type</h3>
    <PerformanceSelector value={draft.type} change={type => edit({type})}/>
    <p>Band holds longer and skips automatic flash and strobe. DJ reserves more movement for the drop. Genre and direction stay independent.</p>
    <h3>Response</h3>
    <div>{['restrained', 'balanced', 'aggressive'].map(energy =>
      <button key={energy} aria-pressed={draft.energy === energy} onClick={() => edit({ energy, trims:{energy:50} })}>{energy}</button>)}
      <label><input type="checkbox" checked={draft.avoidRepeats} onChange={e => edit({ avoidRepeats: e.target.checked })}/> Avoid repeats</label>
    </div>
    <div className={styles.trims}>
      {Object.entries(draft.trims).map(([key,value]) => <label key={key}>{key} {value}
        <input type="range" min="0" max="100" value={value}
          onChange={e => edit({trims:{[key]:+e.target.value}, ...(key === 'energy' ? {energy:'balanced'} : {})})}/>
      </label>)}
    </div>
    <details>
      <summary>Active levels and density limits</summary>
      <p>Effective trims · {Object.entries(stage.effectiveTrims ?? stage.performance.trims).map(([k,v]) => k+' '+v).join(' · ')}<br/>
      Movement {stage.active.movement ? stage.layers?.movement?.size : 'off'} · Dimmer {stage.active.dimmer ? stage.layers?.dimmer?.intensity : 'off'} · locks and mutes take priority</p>
    <p>Density removes beam below 40 and dimmer effects below 20. Group changes require Build. Density and variation wait for a musical boundary.</p>
    </details>
    <h3>Restraint</h3>
    {['off','moderate','high'].map(restraint => <button key={restraint} aria-pressed={draft.restraint === restraint}
      onClick={() => edit({ restraint })}>{restraint}</button>)}
    <label><input type="checkbox" checked={draft.noFlash} onChange={e => edit({ noFlash: e.target.checked })}/>No automatic flash</label>
    <label><input type="checkbox" checked={draft.noStrobe} onChange={e => edit({ noStrobe: e.target.checked })}/>No automatic strobe</label>
    <label>Strobe limit <select value={draft.strobeHz} onChange={e => edit({ strobeHz: +e.target.value })}>
      <option value="0">None</option>{[3,4,5,6,8,10,12].map(hz => <option key={hz} value={hz}>{hz} flashes per second</option>)}
    </select></label>
    <p>Logical exposure · White {Math.round(exposure.white)} ms · hits {Math.round(exposure.hit)} ms · strobe {Math.round(exposure.strobe)} ms · recovery {Math.ceil(stage.restraintStats.recoveryMs/1000)} s</p>
    <p>Creative limits only. Manual actions can still trigger effects.</p>
    <button disabled={armed} onClick={async () => {
      const { compareRestraint } = await import('../engine/rehearsalTrace.js')
      review({ draft, plan, rows: compareRestraint(draft,plan) })
    }}>Compare synthetic passage</button>
    {comparison?.draft === draft && comparison.plan===plan && <p>Current rig and design · automatic actions only · manual triggers excluded</p>}
    {comparison?.draft === draft && comparison.plan===plan && comparison.rows.map(r => <p key={r.restraint}><strong>{r.restraint}</strong> · {r.automaticHits} automatic {r.automaticHits === 1 ? 'hit' : 'hits'} · {r.strobeStarts} {r.strobeStarts === 1 ? 'strobe' : 'strobes'} ({r.strobeMs} ms) · longest hold {r.longestHoldMs} ms · {r.layerChanges} layer changes · queue peak {r.peakQueueDepth} · oldest {r.oldestDispatchMs} ms · {r.unresolvedEffects} unresolved effects<br/>{r.reasons.join(' · ')}</p>)}
    <DirectionEditor draft={draft} edit={edit}/>
    <details><summary>Phrase and night limits</summary>
      <label>Change on trusted audio phrases<select value={draft.phrase} onChange={e => edit({phrase:+e.target.value})}>
        <option value="0">Automatic</option>{[4,8,16,32].map(n => <option key={n} value={n}>{n} bars</option>)}
      </select></label>
      <p>Advance Night phase in Show controls. Limits affect unlocked layered movement and dimmer, density and new automatic flashes and strobes. Manual actions remain available.</p>
      {draft.night.map((p,i) => {
        const change = patch => edit({night:draft.night.map((item,k) => i === k ? {...p,...patch} : item)})
        return <div key={p.name}>{p.name} {['level','density'].map(key => <label key={key}>{key}
          <input type="number" min="0" max="100" value={p[key]} onChange={e => change({[key]:+e.target.value})}/></label>)}
          <label><input type="checkbox" checked={p.effects} onChange={e => change({effects:e.target.checked})}/>Allow automatic accents</label></div>
      })}
    </details>
    <h3>Hold layers</h3>
    <div>{Object.entries(draft.locks).map(([key, value]) => <label key={key}>
      <input type="checkbox" checked={value} onChange={e => edit({ locks: { [key]: e.target.checked } })}/> {key}
    </label>)}</div>
    <h3>Transition length in beats</h3>
    <div>{Object.entries(draft.fades).map(([key, value]) => <label key={key}>{key}
      <input type="number" step="0.5" min="0" max="32" value={value}
        onChange={e => edit({ fades: { [key]: Number(e.target.value) } })}/>
    </label>)}</div>
    <p>Layer holds take effect on Apply. Breakdowns can still park effects.</p>
    </div>
    <div hidden={!stageTab}>
    {stageTab && armed && <p>Stage preview is paused while output is armed. Take Over, then Resume Preview to study the rig offline.</p>}
    {stageTab && !armed && <StagePreview second={second} applied={stage.performance} session={session} performance={draft} layers={stage.layers && {...stage.layers,
      movement:stage.active.movement ? stage.layers.movement : null,
      dimmer:stage.active.dimmer ? stage.layers.dimmer : null,
      beam:stage.active.beam ? stage.layers.beam : null}} blackout={stage.blackout}/>}
    <StageDesign second={second} setSecond={setSecond} session={session} draft={draft} edit={edit} armed={armed}/>
    </div>
    <footer className={styles.apply}>
    <span role="status">{status}</span>
    <button onClick={() => edit(DEFAULT_PERFORMANCE)}>Reset draft</button>
    {undo && <button disabled={undo.save && (armed || showLocked)} onClick={revert}>Undo</button>}
    <button onClick={() => apply(false)}>{armed ? 'Apply live' : 'Apply'}</button>
    <button title={armed ? 'Disarm output before saving' : showLocked ? 'Unlock setup to save changes' : 'Apply these settings and save them in this setup'} disabled={armed || showLocked} onClick={() => apply(true)}>Save to setup</button>
    </footer>
  </>
}

function filterEvents(recording, filter) {
  if (filter === 'All events') return recording.events
  if (filter === 'Decisions') return recording.events.filter(e => e.type !== 'command')
  return recording.events.filter(e => e.type === filter.toLowerCase())
}

function Timeline() {
  const [recording, set] = useState(snapshot)
  const [filter, choose] = useState('All events')
  const data = React.useMemo(() => ({
    ...recording, events: filterEvents(recording, filter),
  }), [recording, filter])
  const [index, seek] = useState(data.events.length - 1)
  const [play, run] = useState(false)
  const [status, report] = useState('')
  const event = data.events[index]
  const frame = event && data.frames.findLast(f => f.at <= event.at)
  useEffect(() => {
    if (!play) return
    const next = data.events[index + 1]
    if (!next) { run(false); return }
    const timer = setTimeout(() => seek(index + 1), Math.max(0, next.at - event.at))
    return () => clearTimeout(timer)
  }, [play, data, index, event])
  function latest(next = filter) {
    const fresh = snapshot()
    set(fresh)
    choose(next)
    seek(filterEvents(fresh, next).length - 1)
    run(false)
    report('')
  }
  async function save() {
    try {
      const result = await window.electronAPI.fileSave({ defaultName: 'performance.json', fileType: 'json', content: JSON.stringify(recording) })
      report(result.success ? 'Saved' : 'Export cancelled')
    } catch (e) { report(e.message) }
  }
  return <>
    <p>Snapshot of recent decisions and command attempts. Replay only moves the cursor. Live output continues independently. Export includes all events, commands and meter values, no audio.</p>
    <select aria-label="Timeline filter" value={filter} onChange={e => {
      choose(e.target.value)
      run(false)
      seek(filterEvents(recording, e.target.value).length - 1)
    }}>
      {['All events', 'Decisions', 'Output', 'Feedback'].map(label => <option key={label}>{label}</option>)}
    </select>
    <button onClick={() => latest()}>Refresh snapshot</button>
    <button disabled={!event} onClick={() => { if (!play && index === data.events.length - 1) seek(0); run(!play) }}>{play ? 'Pause' : 'Replay'}</button>
    <button onClick={save}>Export JSON</button>
    {window.electronAPI?.logReveal && <button title="One text file per day with every command, decision and reply time" onClick={async () => {
      const result = await window.electronAPI.logReveal()
      report(result.success ? '' : result.error)
    }}>Show log file</button>} {status}
    {event ? <>
      <input type="range" aria-label="Review event" min="0" max={data.events.length - 1} value={index} onChange={e => { run(false); seek(Number(e.target.value)) }}/>
      <p>{frame && event.at - frame.at < 1000 ? [frame.source, frame.bpm ? frame.bpm.toFixed(2) + ' BPM' : 'no tempo', 'energy ' + (frame.energy?.toFixed(2) ?? '—')].join(' · ') : 'No nearby meter sample'}</p>
      {['Incorrect drop', 'Unwanted look'].map(reason => <button key={reason} onClick={() => {
        recordEvent({ type: 'feedback', reason, target: event.id }); latest('All events')
      }}>{reason}</button>)}
      {data.events.slice(Math.max(0, index - 7), index + 1).reverse().map(e =>
        <button className={styles.row} key={e.id} aria-pressed={e === event} onClick={() => { run(false); seek(data.events.indexOf(e)) }}>
          #{e.id} · {new Date(e.at).toLocaleTimeString()} · {describe(e)}
        </button>)}
    </> : <p>No matching events in this snapshot.</p>}
  </>
}

export default function OperatorTools({ tab, select, djTrigger, showLocked, lockShow, session, plan, calibration, control, compact, toggle, blackout }) {
  const ref = useRef()
  const trigger = useRef()
  const returnToHandover = useRef(false)
  const opener = useRef(null)
  const wasOpen = useRef(false)
  const black = useStore(s => s.overrides.blackout)
  useEffect(() => {
    if (tab && !ref.current.open) {
      opener.current = document.activeElement === djTrigger.current ? djTrigger.current : trigger.current
      ref.current.showModal()
    }
    if (tab) ref.current.scrollTop = 0
    if (!tab && wasOpen.current) {
      const target = control.listening && document.querySelector('[data-output-status]')
      ;(target || opener.current)?.focus()
      returnToHandover.current = false
    }
    wasOpen.current = Boolean(tab)
  }, [tab])
  useEffect(() => { if (control.held && !control.armed) select(null) }, [control.held, control.armed])
  return <>
    <button ref={trigger} className={styles.trigger} onClick={() => select(control.example ? 'Calibrate' : 'Design')}>{control.example ? 'Calibrate' : 'Tools'}</button>
    {tab && createPortal(<dialog className={styles.tools} aria-modal="true" aria-label="Operator tools" ref={ref} onCancel={() => select(null)}>
      <nav>
        <strong className={styles.mode} style={control.armed ? {background:'#ffce62',color:'#151515',padding:'5px'} : undefined}>{control.listening ? 'Listen Only' : control.armed ? 'Output armed' : control.state.mode === 'rehearsal' ? 'Rehearsal' : 'Output disarmed'} · {control.state.show || 'No verified show'}</strong>{!control.example && ['Design','Stage','Calibrate','Audition','System','Timeline','DJ Link'].map(t => <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>{t}</button>)}
        <span style={{ flex: 1 }}/>
        <SafetyStrip close={()=>select(null)}/>
        <button onClick={() => { ref.current.close(); select(null) }}>Close</button>
      </nav>
      {control.example && <p>Stage mapping is unavailable in this temporary example. Exit the example and open Tools → Stage in your own rehearsal to place groups or try the offline sample.</p>}
      {!control.example && <div hidden={tab !== 'Design' && tab !== 'Stage'}><Performance plan={plan} stageTab={tab === 'Stage'} showLocked={showLocked} session={session} armed={control.armed} compact={compact} toggle={toggle}/></div>}
      <Calibration visible={tab === 'Calibrate'} session={session} plan={plan} saved={calibration} control={control} showLocked={showLocked}/>
      {tab === 'System' && <Shortcuts/>}
      {tab === 'System' && <Preflight showLocked={showLocked} session={session} control={control}/> }
      {tab === 'System' && <button aria-pressed={showLocked} onClick={() => lockShow(!showLocked)}>{showLocked ? 'Unlock setup' : 'Lock setup'}</button>}
      {tab === 'Timeline' && <Timeline/>}
      {tab === 'DJ Link' && <DjLink/>}
      {tab === 'Audition' && <LookAudition session={session} armed={control.armed}/>}
    </dialog>, document.body)}
  </>
}
