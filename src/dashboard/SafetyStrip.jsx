import React from 'react'
import useStore from '../store/appState.js'
import {engine, output} from '../engine/show.js'
import styles from './Dashboard.module.css'

export default function SafetyStrip({close}) {
  const state=React.useSyncExternalStore(output.subscribe,output.getState)
  const black=useStore(s=>s.overrides.blackout)
  const mode=state.listening?'Listen Only':state.mode==='armed'?'Output armed':state.mode==='rehearsal'?'Rehearsal':'Disarmed'
  return <div className={styles.safetyStrip} role="group" aria-label="Playback safety">
    <strong>{mode}</strong>
    {!state.listening && <button className={styles.btnSmall} onClick={()=>{
      output.takeOver()
      engine.setListening(true)
      close()
      requestAnimationFrame(()=>document.querySelector('[data-output-status]')?.focus())
    }}>Take Over</button>}
    {state.mode==='armed' && <button className={styles.btnSmall} onClick={()=>output.disarm()}>DISARM</button>}
    <button className={styles.btnSmall} aria-pressed={black} style={{color:'var(--red)'}}
      onClick={()=>useStore.getState().setBlackout(!black)}>
      {black ? state.mode==='armed'?'End Blackout':'End preview blackout' : state.mode==='armed'?'Blackout':'Preview blackout'}
    </button>
    {black && <strong role="status">Blackout active</strong>}
    {state.listening && <small>Use the desk for output</small>}
  </div>
}
