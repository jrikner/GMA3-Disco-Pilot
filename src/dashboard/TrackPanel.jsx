import React, { useState } from 'react'
import { endpoint } from '../djlink/liveDeck.js'
import { phraseNames, trackView } from '../djlink/trackData.js'
import { memoryKey, captureLook } from '../djlink/trackMemory.js'
import useStore from '../store/appState.js'
import { engine } from '../engine/show.js'
import { useTracks, storeTrackLook } from './useTracks.js'
import styles from './DjLink.module.css'

function Structure({ track }) {
  const { beat, grid, endBeat, phrases } = track
  const length = grid.length || (phrases.length && endBeat)
  if (!length) return null
  // Keep the underlying beat boundaries for prediction, but label contiguous
  // phrases of the same kind just once on the overview.
  const sections = phrases.filter((p, i) => p.kind !== phrases[i - 1]?.kind)
  const percent = beats => 100 * beats / length + '%'
  return <div className={styles.timeline} aria-label="Track structure">
    {sections.map((p, i) => {
      const end = sections[i+1]?.beat || Math.min(endBeat + 1, length + 1)
      const title = phraseNames[p.kind] + ' · Beat ' + p.beat
      return <span key={p.beat} data-kind={p.kind} title={title}
        style={{ left: percent(p.beat - 1), width: percent(end - p.beat) }}>
        {end - p.beat >= length * .1 && phraseNames[p.kind]}
      </span>
    })}
    {beat && beat <= length && <i style={{ left: percent(beat - 1) }}/>}
  </div>
}

function TrackLook({ track }) {
  const session = useStore(s => s.session)
  const example = useStore(s => s.beforeExample)
  const key = memoryKey(session, track.song)
  const saved = useTracks(s => s.looks[key])
  const previous = useTracks(s=>!saved && track.song && Object.entries(s.looks).find(([id])=>id.endsWith('/'+track.song))?.[1])
  const [problem, setProblem] = useState('')
  const stage = engine.getState()
  const capture = () => {
    const current = engine.getState()
    if (current.program?.load !== track.playingGrid?.load || current.program?.song !== track.song) return null
    return captureLook(current)
  }
  function change(forget) {
    try {
      const look = !forget && capture()
      if (!forget && !look) return
      storeTrackLook(key, forget ? null : look)
      engine.useSavedLook()
      setProblem('')
    } catch { setProblem('Could not update track memory on this Mac.') }
  }
  if (example || !key) return null
  const active = stage.program?.recalled && stage.program.load === track.playingGrid?.load
  const describe = look => [
    look.colour,
    look.movement ? look.movement+' · '+look.variant : 'movement parked',
    look.dimmer ? look.dimmer+' · '+(look.dimmerVariant ?? look.variant) : 'chase parked',
  ].join(', ')
  return <div className={styles.row}>
    <div className={styles.trackDetail}>
      <strong>{saved ? active ? 'Saved look active' : 'Look saved' : 'Track memory'}</strong>
      <small>{saved ? describe(saved) : 'Save colour, motion and chase for this track on this Mac.'}</small>
      {previous && <small role="status">Earlier mapping · {describe(previous)}. Review the current stage and choose Remember Look to save it for this setup. Automatic recall is paused.</small>}
      {problem && <small role="alert" className={styles.problem}>{problem}</small>}
    </div>
    {saved && <button onClick={() => change(true)}>Forget Look</button>}
    <button disabled={!capture()} onClick={() => change(false)}>{saved ? 'Update Look' : 'Remember Look'}</button>
  </div>
}

export default function TrackPanel({ available, devices, selected, following }) {
  const { status, tracks, error, toggle, number, follow, reserved, retry } = useTracks()
  const dj = engine.getState().performance.type === 'dj'
  const enabled = status !== 'off'
  // The app switches this off until it has been tested against real players (electron/main.cjs).
  const untested = window.electronAPI?.trackData === false
  const ready = status === 'ready'
  const conflicts=useStore(s=>s.djState.conflicts || null)
  const rows = devices.filter(d=>!conflicts?.includes(d.number)).map(d => trackView(tracks[endpoint(d)], d, Date.now())).filter(Boolean)
  const hint = untested ? 'Not available yet. It joins the DJ network as a player and has not been tested against real players. Beats and tempo work without it.'
    : !available ? 'Select the network connected to your players above.'
    : !enabled ? 'Passive beats only. Active reads require a reserved number and isolated conflict qualification.'
    : status === 'starting' ? 'Joining the DJ network…' : !ready ? 'Disconnecting…'
    : 'Virtual player ' + number + (rows.length ? ' · Audio confirms drops.' : ' · Waiting for a rekordbox track.')
  return <section className={styles.group} aria-label="Track data">
    <div className={styles.row}>
      <div className={styles.trackDetail}>
        <strong>Track data</strong>
        <small role="status">{hint}</small>
        {error && <small role="alert" className={styles.problem}>{error}</small>}
      </div>
      <label>Reserved number
        <select value={reserved} disabled={enabled || untested} onChange={e=>useTracks.setState({reserved:Number(e.target.value)})}>
          {[1,2,3,4].map(n=><option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <button disabled={!toggle || (!enabled && (!available || untested)) || status === 'stopping'}
        onClick={() => toggle(!enabled)}>{enabled ? 'Stop Track Data' : 'Start Track Data'}</button>
    </div>
    {available && !untested && <div className={styles.row}>
      <div className={styles.trackDetail}>
        <strong>Phrase lighting</strong>
        <small>{!dj ? 'Select DJ on playback to follow track sections.' : follow
          ? 'Shapes colour, movement and chases from the beat grid and phrases.'
          : 'Show predictions only. Audio controls the lighting.'}</small>
      </div>
      <div className={styles.segment} role="group" aria-label="Phrase lighting">
        <button aria-pressed={!follow || !dj} disabled={!dj} onClick={() => useTracks.setState({follow:false})}>Warnings only</button>
        <button aria-pressed={follow && dj} disabled={!dj} onClick={() => useTracks.setState({follow:true})}>Follow phrases</button>
      </div>
    </div>}
    {rows.map(t => {
      const live = selected && endpoint(selected) === t.key && following
      const position = t.beat && (!t.grid.length || t.point) ? 'Beat ' + t.beat +
        (t.grid.length ? ' of ' + t.grid.length + ' · ' + t.point.beat + '/4' : '') : 'Position unavailable'
      return <div key={t.key} className={styles.track}>
        <div className={styles.row}>
          <div className={styles.trackDetail}>
            <strong>Player {t.number} · {t.title || 'Untitled track'}{t.artist && ' — ' + t.artist}</strong>
            <small>{[t.state, t.analysisStatus, position, t.label, !t.grid.length && 'No grid', !t.phrases.length && 'No phrase analysis'].filter(Boolean).join(' · ')}</small>
          </div>
          {retry && ['Unavailable','Partial','Failed','No database'].includes(t.analysisStatus) &&
            <button onClick={()=>retry(t)}>Retry analysis</button>}
          {live && (t.warning || t.upcoming) && <strong className={t.warning ? styles.warning : ''}>{t.warning || t.upcoming}</strong>}
        </div>
        <Structure track={t}/>
        {live && dj && follow && <TrackLook key={t.song || t.trackId} track={t}/>}
      </div>
    })}
  </section>
}
