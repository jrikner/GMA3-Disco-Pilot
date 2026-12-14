import React from 'react'
import styles from './Dashboard.module.css'

const profiles = [
  ['classic','Classic','Original genre response'],
  ['band','Band','Longer holds, gentler movement, no automatic flash or strobe'],
  ['dj','DJ','Rhythmic builds with room for a stronger drop'],
]

export function PerformanceSelector({ value, change, disabled }) {
  return <div className={styles.profileSwitch} role="group" aria-label="Performance type">
    {profiles.map(([type,name,hint]) => <button key={type} title={hint}
      aria-pressed={value === type} disabled={disabled}
      onClick={() => change(type)}>{name}</button>)}
  </div>
}

export default function PerformanceBar({ stage, control, live, change }) {
  const { listening, takeOver, resumePreview, held, armed, busy } = control
  const type = stage.performance.type
  const notice = stage.blackout ? 'Blackout selected' : stage.frozen ? 'Analysis frozen'
    : !live.isCapturing ? 'Audio stopped' : live.isSilent || live.noSignal ? 'Waiting for music'
    : stage.hold ? 'Composition held' : 'Following music'
  return <div className={styles.performanceBar} data-manual={listening}>
    <PerformanceSelector value={type} change={change} disabled={busy && !listening}/>
    <div className={styles.performanceNote}>
      {listening ? <>
        <strong>Listen Only</strong> · {notice} · Desk in control
        <small>Resume previews offline. Verify and ARM separately.</small>
      </> : <>
        <strong>{stage.performance.direction?.name || 'Follow genre'}</strong>
        {' · '}{profiles.find(([key]) => key === type)?.[2]}
        <small>{armed ? 'Take Over disarms and releases tracked effects. Ordinary looks can stay.' :
          'Dinner or speeches? Take Over keeps analysis running with playback disarmed.'}</small>
      </>}
    </div>
    {listening
      ? <button className={styles.handover} disabled={held} onClick={resumePreview}>Resume Preview</button>
      : <button className={styles.handover} onClick={takeOver}>Take Over</button>}
  </div>
}
