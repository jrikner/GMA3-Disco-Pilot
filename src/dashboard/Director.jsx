import React, { useEffect, useState } from 'react'
import { engine } from '../engine/show.js'
import { cueRun, cues, ratings, signatureEligible, suggestion } from '../engine/director.js'
import { recordEvent } from './recorder.js'
import PlaybackDetails from './PlaybackDetails.jsx'
import styles from './Dashboard.module.css'

const key = 'disco-pilot-director-v1'
function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (saved?.enabled) return {enabled:true,scores:ratings(saved.scores)}
  } catch { /* Optional, independent of recovery storage. */ }
  return {enabled:false,scores:ratings()}
}

export default function Director({enabled, mode, onChange}) {
  const [prefs,setPrefs] = useState(read)
  const [message,report] = useState('')
  const [active,setActive] = useState(cueRun.current) // still running after a visit to another screen
  const [now,tick] = useState(Date.now)
  const [name,rename] = useState('Final reveal')
  const [next,cooldown] = useState(0)
  const [choice,choose] = useState('Bigger')
  const [showSuggestion,compare] = useState(false)
  const running = cueRun
  const stage = engine.getState()
  const best = suggestion(prefs.scores)

  function end() {
    const cue = running.current
    if (!cue) return
    running.current = null
    const current = engine.getState()
    const edits=engine.editVersions()
    const untouched=k=>edits[k]===cue.edits[k]
    if (cue.hold && untouched('$hold') && current.hold) engine.setHold(false)
    if (!cue.hold) {
      const trims=Object.fromEntries(Object.keys(cue.before.trims).filter(k=>untouched(k) && current.performance.trims[k]===cue.applied.trims[k] &&
        cue.before.trims[k]!==cue.applied.trims[k]).map(k=>[k,cue.before.trims[k]]))
      const energy=untouched('$energy') && current.performance.energy===cue.applied.energy ? cue.before.energy : current.performance.energy
      engine.setPerformance({trims,energy})
    }
    setActive(null)
    onChange()
  }
  useEffect(() => {
    if (!active && next <= now) return
    const id = setInterval(() => tick(Date.now()),250)
    return () => clearInterval(id)
  },[active,next,next > now])
  useEffect(() => {
    if (active && (now >= active.until || stage.blackout || mode !== active.mode ||
        (active.hold && !stage.hold))) end()
  },[now,active,stage.blackout,mode,stage.performance,stage.hold])

  function start(label,signature=false) {
    const t = Date.now()
    const current = engine.getState()
    if (!enabled || current.blackout || current.frozen || running.current ||
        (signature && !signatureEligible(current,t,next))) return
    const hold = label === 'Hold this feeling'
    if (current.hold) return
    if (hold) engine.setHold(true)
    const applied = hold ? current.performance : engine.setPerformance({trims:cues[label], ...('energy' in cues[label] ? {energy:'balanced'} : {})})
    running.current = {label:signature ? name : label, before:current.performance, edits:engine.editVersions(), applied, hold, until:t+16000, mode}
    if (signature) cooldown(t+120000)
    tick(t)
    setActive(running.current)
    onChange()
    recordEvent({type:'decision',reason:running.current.label+' · 16 seconds'})
  }
  function save(enabled,scores) {
    setPrefs({enabled,scores})
    try {
      if (enabled) localStorage.setItem(key,JSON.stringify({enabled,scores}))
      else localStorage.removeItem(key)
      report('')
    } catch { report('Local preference storage unavailable') }
  }
  function rate(delta) {
    recordEvent({type:'feedback',reason:(delta > 0 ? 'Liked ' : 'Disliked ')+choice})
    if (prefs.enabled) save(true,{...prefs.scores,[choice]:prefs.scores[choice]+delta})
    else report('Rating added to Timeline.')
  }
  const hint = stage.blackout ? 'End Blackout before running a cue.'
    : !enabled ? 'Return to rehearsal or arm the show to run a cue.'
    : active ? 'Choose Undo to end this cue early.'
    : stage.frozen ? 'Resume Input to run a cue.'
    : stage.hold ? 'Release Hold to run a cue.'
    : 'Apply a temporary change for 16 seconds, then return to the previous settings.'
  return <>
    <PlaybackDetails title="Director cues" label={active ? <><span className={styles.cueName} title={active.label}>{active.label}</span><b>{Math.ceil((active.until-now)/1000)}s</b></> : 'Director cues'}>
      {active && <button className={styles.btnSmall} onClick={end}>Undo {active.label} · {Math.ceil((active.until-now)/1000)}s</button>}
      <p>{hint}</p>
      <select aria-label="Director cue" value={choice} onChange={e => choose(e.target.value)}>
        {Object.keys(cues).map(c => <option key={c}>{c}</option>)}
      </select>
      <button className={styles.btnSmall} disabled={!enabled || !!active || stage.hold || stage.blackout || stage.frozen} onClick={() => start(choice)}>Run 16s</button>
      <p>Locked layers stay unchanged. Some changes wait for the next musical phrase.</p>
      <label>Signature <input maxLength={36} value={name} onChange={e => rename(e.target.value)}/></label>
      <button className={styles.btnSmall} disabled={!enabled || !!active || !name.trim() || !signatureEligible(stage,now,next)}
        onClick={() => start(choice,true)}>Run selected cue at Peak</button>
      <p>{next > now ? Math.ceil((next-now)/1000)+'s until eligible' : stage.phase === 3 ? 'Available once every 2 minutes.' : 'Set Night phase to Peak to use a signature cue.'}</p>
      <label><input type="checkbox" checked={prefs.enabled} onChange={e => save(e.target.checked,prefs.scores)}/>Learn from ratings locally</label>
      <button className={styles.btnSmall} onClick={() => rate(1)}>Like</button>
      <button className={styles.btnSmall} onClick={() => rate(-1)}>Dislike</button>
      {prefs.enabled && <>
        <p>{choice} · score {prefs.scores[choice]}</p>
        {best && <><button className={styles.btnSmall} onClick={() => compare(!showSuggestion)}>Review {best} · score {prefs.scores[best]}</button>
          {showSuggestion && <div>
            {best === 'Hold this feeling' ? 'Keep composition while clock advances' :
              Object.entries(cues[best]).map(([k,v]) => k+' '+stage.performance.trims[k]+' → '+v).join(' · ')}
            <button className={styles.btnSmall} onClick={() => {choose(best);compare(false)}}>Select</button>
            <button className={styles.btnSmall} onClick={() => compare(false)}>Dismiss</button>
          </div>}</>}
        <button className={styles.btnSmall} onClick={async () => {
          try{
            const r=await window.electronAPI?.fileSave({defaultName:'director.json',content:JSON.stringify(prefs),fileType:'json'})
            report(r?.success?'Ratings saved to '+r.filePath:r?.canceled?'Save cancelled':(r?.error||'Save failed')+'. Retry Export ratings.')
          }catch(e){report(e.message+'. Retry Export ratings.')}
        }}>Export ratings</button>
        <button className={styles.btnSmall} onClick={() => save(false,ratings())}>Reset ratings</button>
      </>}
      <span role="status">{message}</span>
      {message.includes('unavailable') && <button onClick={()=>save(prefs.enabled,prefs.scores)}>Retry</button>}
    </PlaybackDetails>
  </>
}
