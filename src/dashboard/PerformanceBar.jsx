import React from 'react'
import { useCurrentTrack } from './useTracks.js'
import styles from './Dashboard.module.css'

const profiles = [
  ['classic','Classic','Respond to the detected or selected genre'],
  ['band','Band','Longer holds, gentler movement, no automatic flash or strobe'],
  ['dj','DJ','Rhythmic builds with stronger drops'],
]

export function PerformanceSelector({ value, change, disabled }) {
  return <div className={styles.profileSwitch} role="group" aria-label="Performance type">
    {profiles.map(([type,name,hint]) => <button key={type} title={hint}
      aria-pressed={value === type} disabled={disabled}
      onClick={() => change(type)}>{name}</button>)}
  </div>
}

export default function PerformanceBar({ armLine, stage, control, live, starting, change, lockedGenre, manualBpm, children }) {
  const { listening, takeOver, resumePreview, held, armed, busy } = control
  const track = useCurrentTrack()
  const showTrack = track?.playing && live.source === 'link' && live.isCapturing && !manualBpm &&
    !listening && !stage.blackout && !stage.white && !stage.frozen && !stage.hold && !live.noSignal && !live.isSilent
  const type = stage.performance.type
  const title = listening ? 'Listen Only' : stage.blackout ? 'Blackout' : stage.white ? 'All White'
    : stage.frozen ? 'Input frozen' : stage.hold ? 'Look held'
    : lockedGenre ? 'Manual genre' : starting ? 'Starting audio…' : !live.isCapturing ? 'Audio stopped'
    : live.isSilent || live.noSignal ? 'Waiting for music' : 'Following music'
  const detail = listening ? 'Use the desk for output. Resume returns to offline rehearsal.'
    : stage.blackout ? armed ? 'End Blackout restores the look.' : 'Output is disarmed. Check the desk for actual levels.'
    : stage.white ? 'Select End All White to release the white look.'
    : stage.frozen ? 'Music updates are paused. Manual controls still work.'
    : stage.hold ? 'Look changes paused. The beat continues.'
    : stage.program && !stage.inDrop ? [stage.program.name, stage.program.recalled ? 'Saved look' : 'Phrase lighting'].join(' · ')
    : stage.performance.direction?.name ? `${stage.performance.direction.name} · Restraint ${stage.performance.restraint}`
    : null
  return <div className={styles.performanceBar} data-manual={listening}>
    <PerformanceSelector value={type} change={change} disabled={busy && !listening}/>
    <div className={styles.performanceNote} data-output-status="" tabIndex={-1}>
      <strong>{title}</strong>
      {manualBpm && !listening && <span> · Manual tempo</span>}
      {armLine ? <small title={armLine}><b>ARM sends</b> · {armLine}</small> : detail && <small>{detail}</small>}
    </div>
    {showTrack && <div className={styles.nowPlaying}>
      <strong>P{track.number} · {track.title || 'Untitled track'}{track.artist && ' — ' + track.artist}</strong>
      <small data-warning={!!track.warning}>{track.warning || [track.state, track.label, track.upcoming].filter(Boolean).join(' · ') ||
        (track.beat ? 'Beat ' + track.beat : 'Position unavailable')}</small>
    </div>}
    {children}
    {listening
      ? <button key="resume" data-handover className={styles.handover} disabled={held} onClick={resumePreview}>Resume Preview</button>
      : <button key="take" data-handover className={styles.handover}
          title="Switch to manual desk control. Release all Disco Pilot playback over one second."
          onClick={e=>{ takeOver(); if(e.detail) document.querySelector('[data-output-status]')?.focus() }}>Take Over</button>}
  </div>
}
